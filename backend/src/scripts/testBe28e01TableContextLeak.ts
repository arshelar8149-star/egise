import assert from "node:assert/strict";
import {
  cleanClinicalText,
  clearDailyMedSegmentationCache,
  isTableDump,
  segmentClinicalStatements,
} from "../services/evidenceCategoryEngine.js";
import {
  buildInteractionExplanation,
} from "../services/interactionExplanationService.js";

console.log("=== BE-28E-01: DailyMed Table Context Isolation & Fragment Guard Tests ===");
clearDailyMedSegmentationCache();

// 1. Table row isolation: context MUST NOT bleed onto unrelated drug rows
const simBleedSection =
  "Patients taking Amiodarone, Amlodipine, or Ranolazine. Do not exceed simvastatin 20 mg daily. " +
  "Combination therapy with gemfibrozil increases simvastatin exposure. " +
  "Simvastatin may be used concomitantly with bile acid sequestrants. " +
  "Patients taking Verapamil or Diltiazem. The dose of simvastatin tablets should not exceed 10 mg/day.";
const seg1 = segmentClinicalStatements(simBleedSection, "2.5 Dosage Modifications");
const gemfibrozilStmt = seg1.find((s) => /gemfibrozil/i.test(s.text));
const bileAcidStmt = seg1.find((s) => /bile acid sequestrants/i.test(s.text));
const verapamilDoseStmt = seg1.find((s) => /10 mg\/day/i.test(s.text));
assert.ok(gemfibrozilStmt && !gemfibrozilStmt.context, "Gemfibrozil row must NOT inherit Amiodarone context");
assert.ok(bileAcidStmt && !bileAcidStmt.context, "Bile acid row must NOT inherit Amiodarone context");
assert.ok(
  verapamilDoseStmt && (!verapamilDoseStmt.context || !/amiodarone/i.test(verapamilDoseStmt.context)),
  "Verapamil 10 mg/day row must NOT inherit Amiodarone context",
);
const amioDoseStmt = seg1.find((s) => /20 mg daily/i.test(s.text));
assert.ok(
  amioDoseStmt?.context && /amiodarone/i.test(amioDoseStmt.context),
  "Paired Amiodarone recommendation row MUST retain its own Amiodarone context",
);

// 2. Table boundary handling (Clinical Impact / Intervention / Table N / newline reset)
const boundaryText =
  "Patients taking Amiodarone.\n" +
  "Clinical Impact: Increased risk of myopathy with cyclosporine.\n" +
  "Table 2: Separate dosing table.\n" +
  "Do not exceed 10 mg daily with lomitapide.";
const seg2 = segmentClinicalStatements(boundaryText, "7 DRUG INTERACTIONS");
const cyclosporineStmt = seg2.find((s) => /cyclosporine/i.test(s.text));
const lomitapideStmt = seg2.find((s) => /lomitapide/i.test(s.text));
assert.equal(cyclosporineStmt?.context, undefined, "Clinical Impact boundary must reset prior context");
assert.equal(lomitapideStmt?.context, undefined, "Table boundary must reset prior context");

// 3. Context reset on self-contained "In patients taking..." sentence (no slicing off "In ")
const atorvRaw =
  "Intervention: 2.5 [see Dosage and Administration ()] " +
  "In patients taking clarithromycin or itraconazole, do not exceed atorvastatin calcium 20 mg. " +
  "Consider the risk/benefit of concomitant use of other azole antifungals.";
const atorvExp = buildInteractionExplanation(
  "83367",
  "21212",
  {
    ddinterIdA: "DDInter133",
    drugA: "Atorvastatin",
    ddinterIdB: "DDInter393",
    drugB: "Clarithromycin",
    level: "Major",
    sourceName: "DDInter",
    sourceVersion: "2.0",
    isActive: true,
  } as never,
  [
    {
      ingredientRxNormCui: "83367",
      ingredientName: "atorvastatin",
      setId: "test-atorv-1",
      publishedDate: "Sep 24, 2026",
      labelTitle: "Atorvastatin SPL",
      sections: [
        {
          title: "7.1 Drug Interactions that may Increase the Risk of Myopathy",
          text: atorvRaw,
        },
      ],
    },
  ],
  new Map([
    ["83367", "atorvastatin"],
    ["21212", "clarithromycin"],
  ]),
);
assert.equal(
  atorvExp.answers.whatToDo.answer,
  "In patients taking clarithromycin or itraconazole, do not exceed atorvastatin calcium 20 mg.",
  "Q8 must preserve leading 'In ' without slicing at 'patients taking'",
);

// 4. Malformed XML handling (does not crash; strips tags cleanly; preserves < / > clinical numbers)
const malformedXml =
  "<table><tr><td>Drug A</td><td>10</td><td>20</td></tr></table> " +
  "Concomitant use of Drug Alpha and Drug Beta increases risk of muscle pain when creatine kinase > 10 times ULN.";
const segXml = segmentClinicalStatements(malformedXml, "5.1 Warnings");
assert.ok(
  segXml.some((s) => /muscle pain/i.test(s.text) && /> 10 times ULN/.test(s.text)),
  "Valid prose with '>' comparison must be preserved after malformed XML table rejection",
);
assert.equal(isTableDump("<table><tr><td>A</td><td></td></tr></table>"), true);

// 5. Empty cells & pipe-delimited tables
const pipeTable = "| Aspirin (N=1206) | | Warfarin (N=1216) | |";
assert.equal(isTableDump(pipeTable), true, "Pipe-delimited table with empty cells must be rejected");
assert.equal(
  segmentClinicalStatements(pipeTable, "14.3 Myocardial Infarction").length,
  0,
  "Pipe-delimited table must not emit prose statements",
);

// 6. Long table content (>900 chars with repeated Clinical Impact/Intervention labels)
const longTable =
  "Clinical Impact: Foo bar baz. Intervention: Limit dose. " +
  "Examples: Drug X, Drug Y. ".repeat(40);
assert.equal(isTableDump(longTable), true, "Long multi-label table must be rejected");

// 7. Q5 output: Warfarin + Aspirin clinical-trial bleeding table MUST NOT enter Q5; genuine symptoms MUST stay
const warfTrialTable =
  "Treatment Group Event Aspirin (N = 1206) Warfarin (N = 1216) Aspirin plus Warfarin (N = 1208) " +
  "Rate Ratio (95% CI) p -value No. of Events a Major Bleeding 8 33 28 b 3.35(ND) ND c 4(ND) ND " +
  "The rate ratio is for aspirin plus warfarin as compared with aspirin.";
const warfCounseling =
  "Drug Interactions (7) [see] Not take or discontinue any other drug, including salicylates " +
  "(e.g., aspirin and topical analgesics), other over-the-counter drugs, and botanical (herbal) products except on advice of your physician.";
const warfValidSymptom =
  "Patients taking warfarin and aspirin should report unusual bleeding, dark brown urine, or severe headache immediately.";

const warfTableOnlyExp = buildInteractionExplanation(
  "11289",
  "1191",
  {
    ddinterIdA: "DDInter1951",
    drugA: "Warfarin",
    ddinterIdB: "DDInter20",
    drugB: "Acetylsalicylic acid",
    level: "Major",
    sourceName: "DDInter",
    sourceVersion: "2.0",
    isActive: true,
  } as never,
  [
    {
      ingredientRxNormCui: "11289",
      ingredientName: "warfarin",
      setId: "test-warf-1",
      publishedDate: "Aug 12, 2026",
      labelTitle: "Warfarin SPL",
      sections: [
        { title: "14.3 Myocardial Infarction", text: warfTrialTable },
        { title: "17 PATIENT COUNSELING INFORMATION", text: warfCounseling },
      ],
    },
  ],
  new Map([
    ["11289", "warfarin"],
    ["1191", "aspirin"],
  ]),
);
assert.equal(warfTableOnlyExp.answers.symptomsAndEffects.isFallback, true, "Q5 must NOT emit flattened clinical-trial table rows");
assert.equal(warfTableOnlyExp.answers.symptomsAndEffects.evidence.length, 0);
assert.equal(warfTableOnlyExp.answers.whatToDo.isFallback, true, "Q8 must NOT emit headless 'Not take or discontinue...' fragment");
assert.equal(warfTableOnlyExp.answers.whatToDo.evidence.length, 0);
assert.equal(warfTableOnlyExp.answers.severity.answer, "Major");

// Valid symptom & warning sign MUST still pass through Q5
const warfWithSymptomExp = buildInteractionExplanation(
  "11289",
  "1191",
  undefined,
  [
    {
      ingredientRxNormCui: "11289",
      ingredientName: "warfarin",
      setId: "test-warf-2",
      publishedDate: "Aug 12, 2026",
      labelTitle: "Warfarin SPL",
      sections: [
        { title: "14.3 Myocardial Infarction", text: warfTrialTable },
        { title: "17 PATIENT COUNSELING INFORMATION", text: warfValidSymptom },
      ],
    },
  ],
  new Map([
    ["11289", "warfarin"],
    ["1191", "aspirin"],
  ]),
);
assert.match(
  warfWithSymptomExp.answers.symptomsAndEffects.answer,
  /unusual bleeding.*dark brown urine/i,
  "Valid patient symptom and warning signs MUST be preserved in Q5",
);
assert.ok(
  warfWithSymptomExp.evidenceSources.some((s) => s.includes("17 PATIENT COUNSELING INFORMATION")),
  "Consolidated Evidence & Sources must stay intact",
);

// 9. Option 4 Task 1.2: cleanClinicalText strips dotted SPL subsection numbers, NOT leading counts
assert.equal(
  cleanClinicalText("2.5 In patients taking clarithromycin, do not exceed 20 mg."),
  "In patients taking clarithromycin, do not exceed 20 mg.",
  "Dotted SPL subsection prefix '2.5 ' must be removed",
);
assert.equal(
  cleanClinicalText("Intervention: 2.5 In patients taking clarithromycin, do not exceed 20 mg."),
  "In patients taking clarithromycin, do not exceed 20 mg.",
  "Intervention + subsection prefix must be removed cleanly",
);
assert.equal(
  cleanClinicalText("5 Patients experienced severe muscle pain or dark urine."),
  "5 Patients experienced severe muscle pain or dark urine.",
  "Valid leading clinical integer count must NOT be stripped",
);

console.log("  ✓ All 9 BE-28E-01 & Option 4 Task 1.2 regression assertions passed.");
