import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  DAILYMED_EVIDENCE_V2_STAGING_COLLECTION,
  DailyMedEvidenceV2StagingModel,
} from "../models/dailyMedEvidenceV2Staging.js";
import {
  DRUG_INTERACTION_TABLE_STAGING_COLLECTION,
  DrugInteractionTableStagingModel,
  type DrugInteractionTableStaging,
} from "../models/drugInteractionTableStaging.js";
import {
  classifyInteractionTable,
  extractDosageModificationSubsection25,
  getLabelRouteGroup,
  makeDdinterPairKey,
  parseHtmlInteractionTables,
  parseXmlInteractionTables,
  REPACKAGER_TITLE_RE,
  scoreCanonicalLabelCandidate,
} from "../services/interactionTableParser.js";
import {
  assertStagingWriteSafety,
  buildOpenFdaSections,
  buildTwoTierIngredientIndex,
  deduplicateTableRows,
  extractOrganicSaltBase,
  normalizeExactHydrateKey,
  resolveTwoTierIngredient,
  streamOpenFdaJsonFile,
} from "./importOpenFdaAndDailyMedStaging.js";

async function main() {
  console.log("=== Phase 8.2 Evidence Acquisition Pipeline Tests ===");

  // 1. Dry-run & staging safety gates
  console.log("\n[1/7] Checking dry-run and staging-only safety gates...");
  assert.deepEqual(
    assertStagingWriteSafety({ staging: false, apply: false }, [DAILYMED_EVIDENCE_V2_STAGING_COLLECTION]),
    { shouldWrite: false },
  );
  assert.throws(
    () => assertStagingWriteSafety({ staging: false, apply: true }, [DAILYMED_EVIDENCE_V2_STAGING_COLLECTION]),
    /requires explicit --staging/i,
  );
  assert.throws(
    () => assertStagingWriteSafety({ staging: true, apply: true }, ["dailymedevidence"]),
    /non-staging collection/i,
  );
  assert.deepEqual(
    assertStagingWriteSafety({ staging: true, apply: true }, [
      DAILYMED_EVIDENCE_V2_STAGING_COLLECTION,
      DRUG_INTERACTION_TABLE_STAGING_COLLECTION,
    ]),
    { shouldWrite: true },
  );
  assert.equal(DailyMedEvidenceV2StagingModel.collection.collectionName, "dailymedevidence_v2_staging");
  assert.equal(DrugInteractionTableStagingModel.collection.collectionName, "druginteractiontables_staging");
  assert.equal(DailyMedEvidenceV2StagingModel.schema.get("autoIndex"), false);
  assert.equal(DrugInteractionTableStagingModel.schema.get("autoIndex"), false);
  console.log("  ✓ Safety gates enforce dry-run default and *_staging targets only");

  // 2. Streaming openFDA JSON parser (handles escaped braces, quotes, unicode, nested objects)
  console.log("\n[2/7] Checking zero-dependency streaming openFDA JSON parser...");
  const tmpFile = path.join(os.tmpdir(), `aegis_test_openfda_${Date.now()}.json`);
  const payload = JSON.stringify({
    meta: { results: { total: 2 } },
    results: [
      {
        set_id: "s-1",
        drug_interactions: ['Text with {braces} and "quotes" and ± symbol'],
        openfda: { rxcui: ["855332"] },
      },
      {
        set_id: "s-2",
        openfda: { rxcui: ["312961"], substance_name: ["SIMVASTATIN"] },
      },
    ],
  });
  fs.writeFileSync(tmpFile, payload, "utf8");
  try {
    const records: Array<Record<string, any>> = [];
    const res = await streamOpenFdaJsonFile(tmpFile, (rec) => records.push(rec));
    assert.equal(res.count, 2);
    assert.equal(res.parseErrors, 0);
    assert.equal(records[0].set_id, "s-1");
    assert.equal(records[0].drug_interactions[0], 'Text with {braces} and "quotes" and ± symbol');
    assert.equal(records[1].set_id, "s-2");
  } finally {
    fs.rmSync(tmpFile, { force: true });
  }
  console.log("  ✓ Streaming JSON parser handles nested objects, braces in strings, and unicode");

  // 3. Dedicated HTML table parser accepts real interaction tables, rejects PK tables (AUC/Cmax/ng/mL/t1/2), validates exact pair keys
  console.log("\n[3/7] Checking HTML interaction vs PK table filtering + exact pair check...");
  const ddDict = new Set(["aspirin", "ibuprofen", "amiodarone", "clarithromycin", "fluconazole", "rifampin", "simvastatin"]);
  const ddPairs = new Set([
    makeDdinterPairKey("warfarin", "fluconazole"),
    makeDdinterPairKey("warfarin", "rifampin"),
  ]);
  const validCypTable = `<table><tr><td colspan="3">Table 2: Examples of CYP450 Interactions with Warfarin</td></tr><tr><th>Enzyme</th><th>Inhibitors</th><th>Inducers</th></tr><tr><td>CYP2C9</td><td>fluconazole, amiodarone</td><td>rifampin</td></tr></table>`;
  const validImpactTable = `<table><tr><th>Drug Class / Interacting Agent</th><th>Clinical Impact</th><th>Intervention</th></tr><tr><td>Strong CYP3A4 inhibitors (e.g., clarithromycin)</td><td>Increased risk of myopathy</td><td>Contraindicated with simvastatin</td></tr></table>`;
  const rejectedPkTable = `<table><tr><td colspan="3">Pediatric Pharmacokinetic Parameters (mean &#xB1; SD)</td></tr><tr><th>Drug</th><th>AUC</th><th>Half-life (h)</th></tr><tr><td>clarithromycin</td><td>12.4 &#xB1; 3.1</td><td>5.2</td></tr></table>`;
  const rejectedConcTable = `<table><tr><th>Coadministered Drug</th><th>Cmax (ng/mL)</th><th>AUC0-inf</th></tr><tr><td>fluconazole</td><td>450 ng/mL</td><td>1200</td></tr></table>`;
  const parsed = parseHtmlInteractionTables(
    [validCypTable, validImpactTable, rejectedPkTable, rejectedConcTable],
    "warfarin",
    ddDict,
    { ddinterPairKeys: ddPairs, sourceSection: "7" },
  );
  assert.equal(parsed.tablesInspected, 4);
  assert.equal(parsed.tablesAccepted, 2, "Genuine CYP + Clinical Impact tables must be accepted");
  assert.equal(parsed.tablesRejectedPkOrIrrelevant, 2, "Both PK parameter tables (AUC/Cmax/ng/mL/half-life) MUST be rejected");
  assert.equal(parsed.rows.find((r) => r.partnerNameNormalized === "fluconazole")?.matchedDdinterPair, true);
  assert.equal(parsed.rows.find((r) => r.partnerNameNormalized === "clarithromycin")?.matchedDdinterPair, false);
  assert.ok(parsed.rows.every((r) => r.tableRef.startsWith("html_table_")));
  console.log("  ✓ HTML interaction tables parsed, PK/AUC/Cmax/ng/mL tables rejected, exact DDInter pairs checked");

  // 4. Dedicated SPL XML table parser (strips <sup>/<sub>, <content>, ignores <tfoot> & PK tables in other sections)
  console.log("\n[4/7] Checking DailyMed SPL XML interaction table parser...");
  const sampleSplXml = `
    <document>
      <component><structuredBody>
        <component><section><title>12.3 Pharmacokinetics</title><text>
          <table><thead><tr><th>Drug</th><th>AUC</th><th>Cmax (mcg/mL)</th></tr></thead>
          <tbody><tr><td>aspirin</td><td>20.1</td><td>4.5 mcg/mL</td></tr></tbody></table>
        </text></section></component>
        <component><section><title>7.1 Clinically Significant Drug Interactions</title><text>
          <table>
            <caption>Table 1: Clinically Important Interactions with Warfarin</caption>
            <colgroup><col/><col/><col/></colgroup>
            <thead><tr><th>Concomitant Drug</th><th>Clinical Impact</th><th>Intervention</th></tr></thead>
            <tfoot><tr><td>Note: rifampin excluded in footnote</td></tr></tfoot>
            <tbody>
              <tr><td><content styleCode="bold">fluconazole</content> (CYP2C9)</td><td>Increased INR and bleeding<sup>a</sup></td><td>Monitor INR closely</td></tr>
            </tbody>
          </table>
        </text></section></component>
      </structuredBody></component>
    </document>`;
  const xmlRes = parseXmlInteractionTables(sampleSplXml, "warfarin", ddDict, { ddinterPairKeys: ddPairs });
  assert.equal(xmlRes.tablesInspected, 1, "Only Section 7 tables should be inspected (ignoring Section 12.3 PK)");
  assert.equal(xmlRes.tablesAccepted, 1);
  assert.equal(xmlRes.rows.length, 1, "Footnote-only rifampin must NOT become an interaction row");
  assert.equal(xmlRes.rows[0].partnerNameNormalized, "fluconazole");
  assert.equal(xmlRes.rows[0].matchedDdinterPair, true);
  assert.equal(xmlRes.rows[0].sourceSection, "7.1");
  assert.equal(xmlRes.rows[0].tableRef, "xml_table_1");
  console.log("  ✓ SPL XML parser scopes to Section 7, ignores <tfoot> & Section 12.3 PK tables");

  // 5. Honest Section 2.5 extraction & intra-batch table-row deduplication
  console.log("\n[5/7] Checking Section 2.5 extraction and intra-batch table deduplication...");
  const fullSec2 = "2.1 Recommended Dosage Take once daily.\n2.5 Dosage Modifications for Drug Interactions Reduce dose by 50% with strong CYP3A4 inhibitors.\n2.6 Administration Swallow whole.";
  const sub25 = extractDosageModificationSubsection25(fullSec2);
  assert.ok(sub25 && /Reduce dose by 50%/i.test(sub25) && !/2\.6 Administration/i.test(sub25));
  assert.equal(extractDosageModificationSubsection25("2.1 Recommended Dosage Take once daily."), undefined);

  const dupRows: DrugInteractionTableStaging[] = [
    {
      ingredientRxNormCui: "11289",
      ingredientName: "warfarin",
      partnerName: "fluconazole",
      partnerNameNormalized: "fluconazole",
      matchedDdinter: true,
      matchedDdinterPair: true,
      columnHeaders: ["Drug"],
      rawRowText: "fluconazole",
      sourceName: "openFDA",
      sourceVersion: "2026-12-18",
      sourceUrl: "https://example.org",
      setId: "abc",
      licenseCategory: "cc0_public_domain",
      retrievedAt: new Date(),
    },
    {
      ingredientRxNormCui: "11289",
      ingredientName: "warfarin",
      partnerName: "fluconazole",
      partnerNameNormalized: "fluconazole",
      matchedDdinter: true,
      matchedDdinterPair: true,
      effectOrImpact: "Increased INR",
      interventionOrRecommendation: "Monitor closely",
      columnHeaders: ["Drug", "Impact", "Intervention"],
      rawRowText: "fluconazole | Increased INR | Monitor closely",
      sourceName: "openFDA",
      sourceVersion: "2026-12-18",
      sourceUrl: "https://example.org",
      setId: "abc",
      licenseCategory: "cc0_public_domain",
      retrievedAt: new Date(),
    },
  ];
  const deduped = deduplicateTableRows(dupRows);
  assert.equal(deduped.rows.length, 1);
  assert.equal(deduped.duplicatesRemoved, 1);
  assert.equal(deduped.rows[0].effectOrImpact, "Increased INR", "Richer row must win deduplication");
  console.log("  ✓ Section 2.5 extraction honest; intra-batch dedup prevents E11000 & keeps richer row");

  // 6. Canonical label ranking (systemic + non-repackager + single-ingredient + table richness)
  console.log("\n[6/7] Checking canonical label quality ranking...");
  const systemicPlr = scoreCanonicalLabelCandidate({
    isCombination: false,
    isRepackager: false,
    productType: "RX",
    route: "oral",
    hasDrugInteractions: true,
    drugInteractionsLength: 8500,
    hasDrugInteractionTable: true,
    hasMechanismOfAction: true,
    hasPharmacokinetics: true,
    hasBoxedWarning: true,
    hasWarnings: true,
    hasSpecificPopulations: true,
    effectiveTime: "20261101",
  });
  const topicalSame = scoreCanonicalLabelCandidate({
    isCombination: false,
    isRepackager: false,
    productType: "RX",
    route: "topical",
    hasDrugInteractions: true,
    drugInteractionsLength: 8500,
    hasDrugInteractionTable: true,
    hasMechanismOfAction: true,
    hasPharmacokinetics: true,
    hasBoxedWarning: true,
    hasWarnings: true,
    hasSpecificPopulations: true,
    effectiveTime: "20261101",
  });
  const repackagerEmpty = scoreCanonicalLabelCandidate({
    isCombination: false,
    isRepackager: true,
    productType: "RX",
    route: "oral",
    hasDrugInteractions: false,
    drugInteractionsLength: 0,
    hasDrugInteractionTable: false,
    hasMechanismOfAction: false,
    hasPharmacokinetics: false,
    hasBoxedWarning: false,
    hasWarnings: true,
    hasSpecificPopulations: false,
    effectiveTime: "20261201",
  });
  assert.ok(systemicPlr > topicalSame, "Systemic oral label must outrank otherwise identical topical label");
  assert.ok(systemicPlr > repackagerEmpty, "Systemic PLR must beat empty repackager even if repackager is newer");
  assert.equal(getLabelRouteGroup("oral"), "oral_systemic");
  assert.equal(getLabelRouteGroup("ophthalmic"), "ophthalmic");
  assert.notEqual(getLabelRouteGroup("oral"), getLabelRouteGroup("ophthalmic"));
  console.log("  ✓ Systemic route preference, repackager penalty, and route-group separation verified");

  // 7. Public-domain licensing enums check
  console.log("\n[7/8] Checking license enum strictly permits public-domain sources only...");
  const allowedLicenses = (DailyMedEvidenceV2StagingModel.schema.path("licenseCategory") as { enumValues?: string[] }).enumValues ?? [];
  assert.deepEqual([...allowedLicenses].sort(), ["cc0_public_domain", "us_public_domain"]);
  console.log("  ✓ Public-domain licensing enums verified");

  // 8. Phase 8.3 polish checks (repackager typo, two-tier salt resolver across all 52 affected ingredients, OTC sections, table recovery)
  console.log("\n[8/8] Checking Phase 8.3 corrections (repackager, 52-ingredient two-tier salts, OTC, 180-table recovery)...");
  assert.ok(REPACKAGER_TITLE_RE.test("SIMVASTATIN [Proficient Rx LP]"), "Proficient Rx LP must be detected as repackager");
  assert.ok(REPACKAGER_TITLE_RE.test("TEST [PROFFICIENT]"), "Legacy PROFFICIENT spelling still detected");

  // Two-tier exact-first organic salt resolver: all 52 affected ingredients + organic salts + cross-salt guards
  const salt52Fixtures: ReadonlyArray<[string, string]> = [
    ["2837", "copper"], ["1897", "calcium carbonate"], ["2839", "copper gluconate"],
    ["1908", "calcium gluconate"], ["1901", "calcium chloride"], ["6448", "lithium"],
    ["6582", "magnesium oxide"], ["6585", "magnesium sulfate"], ["4141", "ethyl chloride"],
    ["6579", "magnesium chloride"], ["17609", "aluminum acetate"], ["17621", "aluminum sulfate"],
    ["21837", "cupric oxide"], ["9789", "silver nitrate"], ["9863", "sodium chloride"],
    ["24947", "ferrous sulfate"], ["24941", "ferrous fumarate"], ["7442", "nitric oxide"],
    ["8591", "potassium chloride"], ["11423", "zinc oxide"], ["21833", "cupric chloride"],
    ["21579", "copper sulfate"], ["21009", "chromic chloride"], ["21842", "cuprous oxide"],
    ["24942", "ferrous gluconate"], ["7486", "nitrous oxide"], ["34316", "potassium nitrate"],
    ["114202", "lactate"], ["52403", "manganese gluconate"], ["29268", "manganese sulfate"],
    ["56476", "sodium gluconate"], ["29155", "magnesium carbonate"], ["29261", "manganese chloride"],
    ["52105", "lithium citrate"], ["47622", "calcium lactate"], ["52358", "magnesium gluconate"],
    ["214688", "magnesium lactate"], ["58300", "zinc gluconate"], ["52356", "magnesium citrate"],
    ["89903", "potassium gluconate"], ["42351", "lithium carbonate"], ["58295", "zinc acetate"],
    ["39954", "zinc sulfate"], ["36676", "sodium bicarbonate"], ["39937", "zinc chloride"],
    ["46241", "aluminum chloride"], ["34296", "potassium bicarbonate"], ["234416", "lanthanum carbonate"],
    ["236911", "zinc citrate"], ["314718", "magnesium acetate"], ["261435", "sodium ferric gluconate complex"],
    ["223779", "potassium bitartrate"],
  ];
  const testCatalog = new Map<string, { cui: string; norm: string }>([
    ...salt52Fixtures.map(([cui, norm]): [string, { cui: string; norm: string }] => [cui, { cui, norm }]),
    ["9880", { cui: "9880", norm: "sodium hydroxide" }],
    ["55018", { cui: "55018", norm: "dibasic potassium phosphate" }],
    ["1546450", { cui: "1546450", norm: "radium" }],
    ["1722365", { cui: "1722365", norm: "cobimetinib" }],
    ["2288236", { cui: "2288236", norm: "ozanimod" }],
    ["2754996", { cui: "2754996", norm: "centanafadine" }],
    ["62372", { cui: "62372", norm: "hyaluronate" }],
    ["155080", { cui: "155080", norm: "methacholine" }],
    ["6809", { cui: "6809", norm: "metformin" }],
    ["83367", { cui: "83367", norm: "atorvastatin" }],
    ["3264", { cui: "3264", norm: "dexamethasone" }],
    ["233603", { cui: "233603", norm: "dextromethorphan" }],
  ]);
  const saltIdx = buildTwoTierIngredientIndex(testCatalog);
  for (const [cui, norm] of salt52Fixtures) {
    assert.ok(normalizeExactHydrateKey(norm).length > 0, `${norm} must never normalize to empty`);
    const resolved = resolveTwoTierIngredient(norm, saltIdx);
    assert.equal(resolved?.cui, cui, `${norm} must resolve to exact self RxCUI ${cui}`);
    assert.equal(resolved?.tier, "tier1_exact");
    assert.equal(extractOrganicSaltBase(norm), null, `Inorganic/covalent/gas ${norm} must NOT undergo Tier 2 stripping`);
  }
  // Cross-salt / inorganic / homeopathic false matches MUST stay blocked
  assert.equal(resolveTwoTierIngredient("CALCIUM HYDROXIDE", saltIdx), null);
  assert.equal(resolveTwoTierIngredient("ANHYDROUS DIBASIC CALCIUM PHOSPHATE", saltIdx), null);
  assert.equal(resolveTwoTierIngredient("RADIUM BROMIDE", saltIdx), null);
  assert.equal(resolveTwoTierIngredient("SODIUM CARBONATE", saltIdx), null);
  assert.equal(resolveTwoTierIngredient("CALCIUM FLUORIDE", saltIdx), null);
  assert.equal(resolveTwoTierIngredient("FERRIC SULFATE", saltIdx), null);
  // Valid organic pharmaceutical salts MUST resolve cleanly via Tier 2 -> Tier 1 base
  assert.equal(resolveTwoTierIngredient("COBIMETINIB FUMARATE", saltIdx)?.cui, "1722365");
  assert.equal(resolveTwoTierIngredient("OZANIMOD HYDROCHLORIDE", saltIdx)?.cui, "2288236");
  assert.equal(resolveTwoTierIngredient("CENTANAFADINE HYDROCHLORIDE", saltIdx)?.cui, "2754996");
  assert.equal(resolveTwoTierIngredient("SODIUM HYALURONATE", saltIdx)?.cui, "62372");
  assert.equal(resolveTwoTierIngredient("METHACHOLINE CHLORIDE", saltIdx)?.cui, "155080");
  assert.equal(resolveTwoTierIngredient("METFORMIN HCL", saltIdx)?.cui, "6809");
  assert.equal(resolveTwoTierIngredient("ATORVASTATIN CALCIUM", saltIdx)?.cui, "83367");
  assert.equal(resolveTwoTierIngredient("DEXAMETHASONE SODIUM PHOSPHATE", saltIdx)?.cui, "3264");
  assert.equal(resolveTwoTierIngredient("DEXTROMETHORPHAN HYDROBROMIDE MONOHYDRATE", saltIdx)?.cui, "233603");

  const otcSections = buildOpenFdaSections({
    do_not_use: ["Do not use if you are allergic to aspirin."],
    ask_doctor_or_pharmacist: ["Ask a doctor or pharmacist before use if you are taking a blood thinning drug (warfarin)."],
  });
  assert.ok(otcSections.some((s) => s.sectionKey === "4_otc" && /allergic to aspirin/i.test(s.text)));
  assert.ok(otcSections.some((s) => s.sectionKey === "7_otc" && /warfarin/i.test(s.text)));

  const rxSections = buildOpenFdaSections({
    contraindications: ["Known hypersensitivity."],
    drug_interactions: ["Concomitant warfarin increases bleeding risk."],
    do_not_use: ["Should not override RX contraindications"],
    ask_doctor_or_pharmacist: ["Should not override RX drug_interactions"],
  });
  assert.ok(!rxSections.some((s) => s.sectionKey === "4_otc" || s.sectionKey === "7_otc"));

  const descInteractionTbl = `<table><tr><th>Drug</th><th>Description of Interaction</th></tr><tr><td>warfarin</td><td>Increased anticoagulant effect and bleeding risk</td></tr></table>`;
  const headerlessPlrTbl = `<table><tr><td colspan="2">Table 3 Clinically Significant Drug Interactions with Meloxicam</td></tr><tr><td>Clinical Impact:</td><td>Increased risk of bleeding when combined with anticoagulants</td></tr><tr><td>Intervention:</td><td>Monitor for signs of bleeding</td></tr><tr><td>Examples:</td><td>warfarin, aspirin</td></tr></table>`;
  const negativeCaptionTbl = `<table><tr><td colspan="2">Table 2: Oral drugs that can be administered concomitantly with ferric citrate</td></tr><tr><td>Amlodipine, Aspirin</td><td>Warfarin</td></tr></table>`;
  const p83TblRes = parseHtmlInteractionTables(
    [descInteractionTbl, headerlessPlrTbl, negativeCaptionTbl],
    "meloxicam",
    new Set(["warfarin", "aspirin", "amlodipine"]),
  );
  assert.equal(p83TblRes.tablesInspected, 3);
  assert.equal(p83TblRes.tablesAccepted, 2, "Description of Interaction and validated headerless PLR table must be accepted");
  assert.equal(p83TblRes.tablesRejectedPkOrIrrelevant, 1, "Negative concomitantly table must stay rejected");
  assert.ok(p83TblRes.rows.some((r) => r.partnerNameNormalized === "warfarin" && /Increased (?:anticoagulant|risk of bleeding)/i.test(r.effectOrImpact ?? "")));
  assert.ok(p83TblRes.rows.some((r) => r.partnerNameNormalized === "aspirin" && /Monitor for signs of bleeding/i.test(r.interventionOrRecommendation ?? "")));

  // Portable FDA PLR heading recovery + strict PK/Lab negative checks
  assert.equal(classifyInteractionTable("Table 3. Effects of Other Drugs on Metoclopramide", [], [["Antipsychotics"], ["Clinical Impact", "Potential for additive effects"]]).valid, true);
  assert.equal(classifyInteractionTable("Table 4Clinically Relevant Interactions with JARDIANCE", [], [["Diuretics"], ["Clinical Impact", "Increased urine volume"]]).valid, true);
  assert.equal(classifyInteractionTable("Table 11: Drugs That are Affected by and Affecting Ciprofloxacin", ["Drug(s)", "Recommendation", "Comments"], [["Warfarin", "Monitor INR", ""]]).valid, true);
  assert.equal(classifyInteractionTable("I nteractions that Augment the Pressor Effect", [], [["C linical Impact:", "Serious postpartum hypertension with oxytocic drugs"]]).valid, true);
  assert.equal(classifyInteractionTable("•", [], [["Clinical Impact:", "Increased exposure"], ["Prevention or Management:", "Avoid concomitant use"]]).valid, true);
  assert.equal(classifyInteractionTable("Table 10: Drug Interactions that Affect NERLYNX", [], [["Clinical Impact", "May decrease neratinib AUC"], ["AUC=Area Under Curve; Cmax=Maximum Concentration", ""]]).valid, true);
  // Strict negative rejections MUST remain rejected
  assert.equal(classifyInteractionTable("", ["Co-administered drug", "Dosing regimen of co-administered drug", "Study population (n)", "Effect on rifabutin"], [["ANTIRETROVIRALS"]]).valid, false);
  assert.equal(classifyInteractionTable("", ["Laboratory Tests", "Effect of Salicylates"], [["Uric acid", "Decreased"]]).valid, false);
  assert.equal(classifyInteractionTable("Table 5: Effect of Coadministered Drug on Plasma Metformin Systemic Exposure", ["Coadministered Drug", "Geometric Mean Ratio"], [["cimetidine", "1.50"]]).valid, false);

  // Full 180-table source-fixture check when local investigation JSON is present
  const rejFixturePath = "C:\\Users\\arshe\\.gemini\\antigravity\\brain\\61b00df7-8c0f-4296-af53-251389678855\\scratch\\phase83_180_rejected_tables.json";
  if (fs.existsSync(rejFixturePath)) {
    const rejData = JSON.parse(fs.readFileSync(rejFixturePath, "utf8")) as {
      allNewlyRejected: Array<{ ingredient: string; caption: string; p82Headers: string[]; p83Headers: string[]; sampleRows: string[][] }>;
    };
    let recovered180 = 0;
    let keptRejected180 = 0;
    const unexpectedRejects: string[] = [];
    for (const item of rejData.allNewlyRejected) {
      // Faithfully reconstruct headers vs stacked body rows as extractCaptionAndHeaders() delivers them:
      // P8.2 placed stacked row 0 (e.g. ["Clinical Impact:", "..."]) into p82Headers; real <td> header rows
      // like ["Interaction Drug","Interaction"] or ["Drug","Type of Interaction","Effect**"] become headers.
      const isTrueHeaderRow =
        item.p82Headers.length >= 2 &&
        item.p82Headers.some((h) => /^(?:interaction\s+drug|drug(?:\(s\)|\s+or\s+drug\s+class)?|concomitant|co-?administered|laboratory\s+tests?)$/i.test(h.trim()));
      const headers = item.p83Headers.length > 0 ? item.p83Headers : isTrueHeaderRow ? item.p82Headers : [];
      const rows = item.p83Headers.length === 0 && !isTrueHeaderRow && item.p82Headers.length > 0
        ? [item.p82Headers, ...item.sampleRows]
        : item.sampleRows;
      const res = classifyInteractionTable(item.caption, headers, rows);
      if (res.valid) recovered180++;
      else {
        keptRejected180++;
        const isExpectedReject =
          (item.ingredient === "rifabutin" && item.p82Headers.some((h) => /study\s+population/i.test(h))) ||
          (item.ingredient === "salicylic acid" && item.p82Headers.some((h) => /laboratory\s+tests/i.test(h))) ||
          (item.ingredient === "digoxin" && /^NA\s*=\s*Not\s+available/i.test(item.caption));
        if (!isExpectedReject) unexpectedRejects.push(`${item.ingredient}|${item.caption}|${res.reason}`);
      }
    }
    console.log(`  ✓ 180-table fixture replay: recovered=${recovered180}, keptRejected=${keptRejected180}, unexpected=${unexpectedRejects.length}`);
    assert.deepEqual(unexpectedRejects, [], `Unexpectedly rejected genuine FDA PLR tables: ${unexpectedRejects.join("; ")}`);
    assert.ok(keptRejected180 >= 3, "Rifabutin PK-study (2) and salicylic acid Lab Tests (1) must stay rejected");
  }
  console.log("  ✓ Phase 8.3 repackager, 52-salt two-tier resolver, OTC sections, and table recovery checks passed");

  console.log("\nALL PHASE 8.2 + 8.3 EVIDENCE PIPELINE TESTS PASSED!");
}

main().catch((err) => {
  console.error("TEST FAILED:", err);
  process.exit(1);
});
