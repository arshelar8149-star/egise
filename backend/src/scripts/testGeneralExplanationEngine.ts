import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import "dotenv/config";
import mongoose from "mongoose";
import { getDDInterNameLookupCandidates } from "../routes/interactionRoutes.js";
import {
  extractDailyMedSections,
  labelTitleMatchesIngredient,
} from "../services/dailymedService.js";
import {
  clearDailyMedSegmentationCache,
} from "../services/evidenceCategoryEngine.js";
import { ALL_ANSWER_KEYS, type DailyMedRecord } from "../services/evidenceCategoryTypes.js";
import { buildClassMatchTerms, type RxClassEntry } from "../services/evidenceClassMatcher.js";
import { buildInteractionExplanation } from "../services/interactionExplanationService.js";

async function main() {
  console.log("=== General Scalable Explanation Engine Regression Suite ===");
  clearDailyMedSegmentationCache();

  // 1. Licensing & stopword guard in evidenceClassMatcher
  console.log("\n[1/5] Checking RxClass licensing, ci_*, Unknown*, and stopword guards...");
  const terms = buildClassMatchTerms([
    { className: "Nonsteroidal Anti-inflammatory Drug", classType: "EPC", sourceName: "FDASPL", rela: "has_epc", isActive: true },
    { className: "Unknown Cellular or Molecular Interaction", classType: "MOA", sourceName: "MEDRT", rela: "has_moa", isActive: true },
    { className: "Adrenergic beta-Antagonists", classType: "MOA", sourceName: "MEDRT", rela: "ci_moa", isActive: true },
    { className: "SNOMED forbidden class", classType: "EPC", sourceName: "SNOMEDCT", rela: "has_epc", isActive: true },
    { className: "WHO ATC forbidden class", classType: "EPC", sourceName: "ATC", rela: "has_epc", isActive: true },
    { className: "Drug", classType: "VA", sourceName: "VA", rela: "has_vaclass", isActive: true },
    { className: "ANTI-INFLAMMATORY,TOPICAL", classType: "VA", sourceName: "VA", rela: "has_vaclass", isActive: true },
  ]);
  assert.ok(terms.some((t) => t.phrase === "nsaid" || t.phrase === "nsaids"));
  assert.ok(!terms.some((t) => /unknown/i.test(t.phrase)));
  assert.ok(!terms.some((t) => /beta-antagonist/i.test(t.phrase)));
  assert.ok(!terms.some((t) => /snomed|who atc/i.test(t.phrase)));
  assert.ok(!terms.some((t) => t.phrase === "drug"));
  assert.ok(!terms.some((t) => t.phrase === "anti-inflammatory"), "Comma-qualified VA corticosteroid class must NOT truncate to bare 'anti-inflammatory'");
  console.log("  ✓ Approved public-domain class terms kept; forbidden/ci_*/Unknown/stopwords excluded");

  // 2. Class-level match must NOT assert Q1="Yes" when neither DDInter nor exact-pair DailyMed exists
  console.log("\n[2/5] Checking drug_class never fabricates Q1 interaction confirmation...");
  const syntheticDm: DailyMedRecord[] = [
    {
      ingredientRxNormCui: "100",
      ingredientName: "Drug One",
      labelTitle: "DRUG ONE TABLET",
      setId: "syn-1",
      publishedDate: "2026-01-01",
      sections: [
        {
          title: "7.3 Drugs that Increase Bleeding Risk",
          text: "Because bleeding risk is increased when these drugs are used concomitantly with Drug One, closely monitor patients. Table 3: NSAIDs ibuprofen, naproxen.",
        },
      ],
    },
  ];
  const classOnlyNoDd = buildInteractionExplanation(
    "100",
    "200",
    undefined,
    syntheticDm,
    new Map([["100", "Drug One"], ["200", "Drug Two"]]),
    {
      drugBClasses: [{ className: "Nonsteroidal Anti-inflammatory Drug", classType: "EPC", sourceName: "FDASPL", rela: "has_epc", isActive: true }],
    },
  );
  assert.equal(classOnlyNoDd.answers.isInteraction.isFallback, true, "drug_class alone must NOT claim Q1=Yes");
  assert.equal(classOnlyNoDd.answers.isInteraction.evidenceScope, "not_reported");
  assert.equal(classOnlyNoDd.answers.isInteraction.evidence.length, 0);
  assert.match(classOnlyNoDd.answers.isInteraction.answer, /No confirmed interaction was found in the checked sources/i);
  assert.equal(classOnlyNoDd.answers.mainEffect.evidenceScope, "drug_class");
  assert.match(classOnlyNoDd.answers.mainEffect.answer, /bleeding risk is increased/i);
  assert.match(classOnlyNoDd.answers.mainEffect.evidenceSource ?? "", /class match/i);
  console.log("  ✓ drug_class provides transparent Q3-Q9 class context without fabricating Q1");

  // 3. Combo-label partner-section isolation guard (synthetic)
  console.log("\n[3/5] Checking combination-label partner isolation...");
  const comboDm: DailyMedRecord[] = [
    {
      ingredientRxNormCui: "6809",
      ingredientName: "metformin",
      labelTitle: "GLIPIZIDE AND METFORMIN HYDROCHLORIDE TABLET",
      setId: "syn-combo",
      publishedDate: "2026-01-01",
      sections: [
        {
          title: "Glipizide",
          text: "Patients taking warfarin should be closely monitored for hypoglycemia.",
        },
        {
          title: "12.3 Pharmacokinetics",
          text: "Warfarin (25 mg) exposure increased 7% with partner component.",
        },
      ],
    },
  ];
  const comboRes = buildInteractionExplanation(
    "11289",
    "6809",
    undefined,
    comboDm,
    new Map([["11289", "warfarin"], ["6809", "metformin"]]),
  );
  assert.equal(comboRes.answers.monitoring.isFallback, true, "Partner-only [Glipizide] section must NOT leak to metformin+warfarin");
  assert.equal(comboRes.answers.monitoring.evidence.length, 0);
  assert.equal(comboRes.answers.isInteraction.isFallback, true, "Combo 12.3 PK table must NOT leak to metformin+warfarin");
  assert.equal(comboRes.answers.isInteraction.evidence.length, 0);
  console.log("  ✓ Combo-label partner sections isolated cleanly");

  // 3b. Warnings section (5.x) must require interaction context for drug_class matches
  //     (reject therapeutic-treatment mentions like "corticosteroid therapy may be necessary to treat...")
  const warnSectionDm: DailyMedRecord[] = [
    {
      ingredientRxNormCui: "703",
      ingredientName: "Drug Alpha",
      labelTitle: "DRUG ALPHA TABLET",
      setId: "syn-warn",
      publishedDate: "2026-01-01",
      sections: [
        {
          title: "5.6 Endocrine Abnormalities",
          text: "Temporary corticosteroid therapy may be necessary to treat the symptoms of this reaction.",
        },
        {
          title: "WARNING: METABOLIC ACIDOSIS",
          text: "Risk factors include renal impairment and concomitant use of certain drugs (e.g., carbonic anhydrase inhibitors).",
        },
      ],
    },
  ];
  const txMentionRes = buildInteractionExplanation(
    "703",
    "5492",
    undefined,
    warnSectionDm,
    new Map([["703", "Drug Alpha"], ["5492", "Drug Beta"]]),
    {
      drugBClasses: [{ className: "Corticosteroid", classType: "EPC", sourceName: "FDASPL", rela: "has_epc", isActive: true }],
    },
  );
  assert.equal(txMentionRes.answers.mainEffect.isFallback, true, "Treatment mention in 5.x must NOT match as drug_class interaction");
  assert.equal(txMentionRes.answers.symptomsAndEffects.isFallback, true, "Treatment mention in 5.x must NOT match Q5 as drug_class interaction");
  const boxedClassRes = buildInteractionExplanation(
    "703",
    "167",
    undefined,
    warnSectionDm,
    new Map([["703", "Drug Alpha"], ["167", "Drug Gamma"]]),
    {
      drugBClasses: [{ className: "Carbonic Anhydrase Inhibitors", classType: "MOA", sourceName: "MEDRT", rela: "has_moa", isActive: true }],
    },
  );
  assert.equal(boxedClassRes.answers.patientFactors.evidenceScope, "drug_class", "Boxed warning with 'concomitant use' MUST retain drug_class match");
  assert.equal(boxedClassRes.answers.isInteraction.isFallback, true, "drug_class alone must still NOT claim Q1=Yes");
  console.log("  ✓ 5.x/Boxed drug_class interaction-context guard verified");

  // 3c. Omnibus 7.x sections (e.g. "7.1 Drug/Drug Interactions") must NEVER attach
  //     unrelated drug bullets (e.g. potassium-sparing diuretics / aliskiren) via sec7 lead match.
  const omnibusDm: DailyMedRecord[] = [
    {
      ingredientRxNormCui: "17767",
      ingredientName: "amlodipine",
      labelTitle: "AMLODIPINE AND BENAZEPRIL CAPSULE",
      setId: "syn-omnibus",
      publishedDate: "2026-01-01",
      sections: [
        {
          title: "7.1 Drug/Drug Interactions",
          text: "Potassium-sparing diuretics can increase serum potassium. Simvastatin: Coadministration of simvastatin with amlodipine increases the systemic exposure of simvastatin. Avoid use of aliskiren in patients with renal impairment.",
        },
      ],
    },
  ];
  const omnibusRes = buildInteractionExplanation(
    "17767",
    "36567",
    undefined,
    omnibusDm,
    new Map([["17767", "amlodipine"], ["36567", "simvastatin"]]),
  );
  assert.doesNotMatch(omnibusRes.answers.mainEffect.answer, /potassium/i, "Unrelated potassium-sparing bullet must NOT leak to amlodipine+simvastatin");
  assert.doesNotMatch(omnibusRes.answers.patientFactors.answer, /aliskiren/i, "Unrelated aliskiren bullet must NOT leak to amlodipine+simvastatin");
  console.log("  ✓ Omnibus 7.1 Drug/Drug Interactions cross-bullet leakage blocked");

  // 3d. Phase 4-6 XML extraction, INN<->USAN label matching, and UI badge/report/filter guards
  const xmlSample = `<document><component><section><title>5.6 Endocrine</title><text>
    <paragraph>Thyroxine (T<content>4</content>) converts to T<sub>3</sub>.</paragraph>
    <list><item>Monitor heart rate.</item><item>Check serum potassium.</item></list>
    <table><tbody><tr><td>Drug X</td><td>20 mg</td></tr></tbody></table>
  </text></section></component></document>`;
  const parsedSecs = extractDailyMedSections(xmlSample);
  assert.equal(parsedSecs.length, 1);
  assert.ok(parsedSecs[0].text.includes("T3"), "Subscript <sub> must stay joined without splitting token");
  assert.ok(parsedSecs[0].text.includes("• Monitor heart rate."), "List <item> must preserve bullet boundary");
  assert.ok(parsedSecs[0].text.includes("Drug X | 20 mg"), "Multi-cell <tr> must preserve cell delimiter");
  assert.equal(labelTitleMatchesIngredient("ACETYLSALICYLIC ACID TABLET", "aspirin", getDDInterNameLookupCandidates("aspirin")), true);

  const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
  const modalSrc = fs.readFileSync(path.join(repoRoot, "frontend/src/components/results/InteractionDetailsModal.tsx"), "utf8");
  assert.ok(modalSrc.includes("scope={item.scope}"), "RC-03: AnswerCard must receive scope prop");
  assert.ok(modalSrc.includes("matchedClassName={item.matchedClassName}"), "RC-03: AnswerCard must receive matchedClassName prop");
  assert.ok(modalSrc.includes("isFallback={item.isFallback}"), "RC-03: AnswerCard must receive isFallback prop");
  const reportSrc = fs.readFileSync(path.join(repoRoot, "frontend/src/pages/ReportPage.tsx"), "utf8");
  assert.ok(reportSrc.includes("Constituent Ingredient Pairs"), "RC-11: ReportPage must render constituent combination pairs");
  const resultsSrc = fs.readFileSync(path.join(repoRoot, "frontend/src/pages/ResultsPage.tsx"), "utf8");
  assert.ok(resultsSrc.includes("hasClinicalAnswers"), "RC-13: ResultsPage EVIDENCE_NOT_AVAILABLE filter must account for DailyMed/RxClass answers");
  console.log("  ✓ Phase 4-6 XML structure, alias label match, and RC-03/RC-11/RC-13 guards verified");

  // 4. Live read-only Atlas multi-pair generalization sweep
  if (!process.env.MONGODB_URI) {
    console.log("\n[SKIP] MONGODB_URI not set; skipping live read-only Atlas sweep.");
    return;
  }

  await mongoose.connect(process.env.MONGODB_URI, {
    autoIndex: false,
    autoCreate: false,
    readPreference: "secondaryPreferred",
  });
  const db = mongoose.connection.db!;
  try {
    const cuis = ["11289", "1191", "5640", "7258", "32968", "36437", "6809", "36567", "703", "21212", "17767"];
    const [dmDocs, clsDocs, ddDocs] = await Promise.all([
      db.collection("dailymedevidence").find({ ingredientRxNormCui: { $in: cuis } }).sort({ ingredientRxNormCui: 1, setId: 1 }).toArray(),
      db.collection("drugclassifications").find({ ingredientRxNormCui: { $in: cuis }, isActive: true }).toArray(),
      db.collection("ddinterinteractions").find({
        $or: [
          { drugANormalized: "warfarin" },
          { drugBNormalized: "warfarin" },
          { drugANormalized: "simvastatin", drugBNormalized: { $in: ["amiodarone", "amlodipine", "clarithromycin"] } },
          { drugBNormalized: "simvastatin", drugANormalized: { $in: ["amiodarone", "amlodipine", "clarithromycin"] } },
        ],
      }).toArray(),
    ]);

    const clsByCui = new Map<string, RxClassEntry[]>();
    for (const c of clsDocs) {
      const cui = String(c.ingredientRxNormCui);
      const list = clsByCui.get(cui) ?? [];
      list.push(c as unknown as RxClassEntry);
      clsByCui.set(cui, list);
    }

    const dmFor = (a: string, b: string) =>
      dmDocs.filter((d) => d.ingredientRxNormCui === a || d.ingredientRxNormCui === b) as unknown as DailyMedRecord[];
    const ddFor = (aNorm: string, bNorm: string) => {
      const aTerms = new Set(getDDInterNameLookupCandidates(aNorm));
      const bTerms = new Set(getDDInterNameLookupCandidates(bNorm));
      return ddDocs.find(
        (d) => (aTerms.has(d.drugANormalized) && bTerms.has(d.drugBNormalized)) || (aTerms.has(d.drugBNormalized) && bTerms.has(d.drugANormalized)),
      );
    };
    const runPair = (cuiA: string, nameA: string, cuiB: string, nameB: string) =>
      buildInteractionExplanation(
        cuiA,
        cuiB,
        ddFor(nameA, nameB) as never,
        dmFor(cuiA, cuiB),
        new Map([[cuiA, nameA], [cuiB, nameB]]),
        {
          aliasesA: getDDInterNameLookupCandidates(nameA),
          aliasesB: getDDInterNameLookupCandidates(nameB),
          drugAClasses: clsByCui.get(cuiA),
          drugBClasses: clsByCui.get(cuiB),
        },
      );

    console.log("\n[4/5] Checking multi-pair generalization on live read-only Atlas data...");
    // Warfarin + Aspirin (must continue passing!)
    const wa = runPair("11289", "warfarin", "1191", "aspirin");
    assert.equal(Object.keys(wa.answers).length, 9);
    assert.equal(wa.answers.severity.answer, "Major");
    assert.match(wa.answers.mainEffect.answer, /bleeding risk is increased/i);
    assert.equal(wa.answers.mainEffect.evidenceScope, "exact_pair");
    assert.match(wa.answers.symptomsAndEffects.answer, /aspirin plus warfarin/i);
    assert.match(wa.answers.whatToDo.answer, /^Advise patients to not take or discontinue/i);
    assert.equal(wa.answers.patientFactors.isFallback, true);
    assert.equal(wa.answers.patientFactors.evidence.length, 0);
    assert.equal(
      wa.answers.whyItHappens.answer,
      "Mechanism not described in the checked sources. This does not rule out the interaction. Review the available severity and management information.",
    );

    // Warfarin + Ibuprofen (exact-pair via Table 3 listing ibuprofen!)
    const wi = runPair("11289", "warfarin", "5640", "ibuprofen");
    assert.equal(wi.answers.isInteraction.answer, "Yes, there is an interaction between warfarin and ibuprofen.");
    assert.match(wi.answers.mainEffect.answer, /bleeding risk is increased/i);
    assert.match(wi.answers.monitoring.answer, /closely monitor/i);

    // Warfarin + Naproxen
    const wn = runPair("11289", "warfarin", "7258", "naproxen");
    assert.match(wn.answers.mainEffect.answer, /bleeding risk is increased/i);
    assert.match(wn.answers.monitoring.answer, /closely monitor/i);

    // Warfarin + Sertraline
    const ws = runPair("11289", "warfarin", "36437", "sertraline");
    assert.match(ws.answers.mainEffect.answer, /bleeding risk is increased/i);
    assert.match(ws.answers.monitoring.answer, /closely monitor/i);

    // Warfarin + Clopidogrel
    const wc = runPair("11289", "warfarin", "32968", "clopidogrel");
    assert.match(wc.answers.mainEffect.answer, /bleeding risk is increased/i);
    assert.match(wc.answers.monitoring.answer, /closely monitor/i);

    // Warfarin + Metformin (no false leak from Glipizide/Dapagliflozin combo labels!)
    const wm = runPair("11289", "warfarin", "6809", "metformin");
    assert.equal(wm.answers.isInteraction.answer, "Yes, there is an interaction between warfarin and metformin.");
    assert.equal(wm.answers.severity.answer, "Moderate");
    assert.equal(wm.answers.mainEffect.isFallback, true);
    assert.equal(wm.answers.monitoring.isFallback, true);
    assert.equal(wm.answers.whatToDo.isFallback, true);
    // Q4 on Warfarin+Metformin has severity (Moderate) but NO management guidance -> must NOT imply management exists!
    assert.equal(
      wm.answers.whyItHappens.answer,
      "Mechanism not described in the checked sources. This does not rule out the interaction. Review the available severity information; management guidance was not found in the checked sources.",
    );
    assert.equal(
      wm.answers.interactionType.answer,
      "Interaction type not specified in the checked sources. It is unclear whether the interaction affects drug levels (pharmacokinetic), drug effects (pharmacodynamic), or both.",
    );
    assert.equal(
      wm.answers.patientFactors.answer,
      "No pair-specific patient factors were identified in the checked sources. This does not mean all patients have the same risk. Age, kidney and liver function, existing medical conditions, and other medicines may affect individual risk.",
    );

    // Simvastatin + Amiodarone / Amlodipine / Clarithromycin
    const sa = runPair("36567", "simvastatin", "703", "amiodarone");
    assert.equal(sa.answers.severity.answer, "Major");
    assert.match(sa.answers.mainEffect.answer, /myopathy|rhabdomyolysis/i);

    const sc = runPair("36567", "simvastatin", "21212", "clarithromycin");
    assert.equal(sc.answers.severity.answer, "Major");
    assert.equal(sc.answers.mainEffect.isFallback, false);
    assert.ok(sc.answers.mainEffect.evidence.length > 0);

    console.log("  ✓ All 8 distinct drug pairs verified (Warfarin+Aspirin/Ibuprofen/Naproxen/Sertraline/Clopidogrel/Metformin, Simvastatin+Amiodarone/Clarithromycin)");

    console.log("\n[5/5] Verifying exact Q1-Q9 structure across all tested pairs...");
    for (const exp of [wa, wi, wn, ws, wc, wm, sa, sc]) {
      assert.deepEqual(Object.keys(exp.answers), ALL_ANSWER_KEYS);
    }
    console.log("  ✓ Exact 9-question canonical structure preserved across every pair");
  } finally {
    await mongoose.disconnect();
    clearDailyMedSegmentationCache();
  }

  console.log("\nALL GENERAL EXPLANATION ENGINE REGRESSION TESTS PASSED!");
}

main().catch((err) => {
  console.error("TEST FAILED:", err);
  process.exit(1);
});
