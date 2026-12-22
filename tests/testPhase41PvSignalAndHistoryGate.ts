import {
  buildHistoryPayload,
  getHistoryRecordDisplaySeverity,
  getHistorySeverityBreakdown,
} from "../frontend/src/lib/historyPayload.js";
import { InteractionHistoryModel } from "../backend/src/models/interactionHistory.js";
import type {
  AnalysisResponse,
  HistoryPairSeverity,
  HistoryRecord,
  Medication,
} from "../frontend/src/types/index.js";
import mongoose from "../backend/node_modules/mongoose/index.js";

async function runPhase41GateTests(): Promise<void> {
  console.log("=================================================================");
  console.log("PHASE 4.1: PV SIGNAL TYPE SAFETY & HISTORY COMPATIBILITY TESTS");
  console.log("=================================================================");

  let passed = 0;
  let total = 0;

  function assert(condition: boolean, message: string) {
    total++;
    if (!condition) {
      console.error(`❌ FAIL: ${message}`);
      throw new Error(`Assertion failed: ${message}`);
    }
    passed++;
    console.log(`  ✓ ${message}`);
  }

  // Sample medications
  const medA: Medication = {
    name: "Omeprazole 20 MG Oral Capsule",
    classification: "RxNorm Clinical Drug",
    rxNormCui: "198053",
    genericName: "Omeprazole",
    dosageForm: "Oral Capsule",
  };

  const medB: Medication = {
    name: "Clopidogrel 75 MG Oral Tablet",
    classification: "RxNorm Clinical Drug",
    rxNormCui: "309362",
    genericName: "Clopidogrel",
    dosageForm: "Oral Tablet",
  };

  const medC: Medication = {
    name: "Aspirin 81 MG Oral Tablet",
    classification: "RxNorm Clinical Drug",
    rxNormCui: "243670",
    genericName: "Aspirin",
    dosageForm: "Oral Tablet",
  };

  // ---------------------------------------------------------------------------
  // TEST 1: TWOSIDES PV-only pair payload construction
  // ---------------------------------------------------------------------------
  console.log("\n[Test 1] Verifying buildHistoryPayload with TWOSIDES PV-only pair...");
  const pvOnlyAnalysis: AnalysisResponse = {
    selectedScdIds: [medA.rxNormCui, medB.rxNormCui],
    ingredientIds: ["1", "2"],
    checkedPairs: 1,
    interactions: [
      {
        firstRxNormCui: medA.rxNormCui,
        secondRxNormCui: medB.rxNormCui,
        eventCount: 240,
        conditionCount: 8,
        maxPrr: 3.2,
        maxReportingFrequency: 0.04,
        sourceName: "TWOSIDES",
        sourceVersion: "v1",
      },
    ],
    pairResults: [
      {
        firstMedicationRxNormCui: medA.rxNormCui,
        secondMedicationRxNormCui: medB.rxNormCui,
        firstMedicationIngredients: ["1"],
        secondMedicationIngredients: ["2"],
        interaction: {
          firstRxNormCui: medA.rxNormCui,
          secondRxNormCui: medB.rxNormCui,
          eventCount: 240,
          conditionCount: 8,
          maxPrr: 3.2,
          maxReportingFrequency: 0.04,
          sourceName: "TWOSIDES",
          sourceVersion: "v1",
        },
        // No ddinterInteraction
      },
    ],
  };

  const pvPayload = buildHistoryPayload([medA, medB], pvOnlyAnalysis);

  assert(
    pvPayload.summaryPairs?.[0]?.severity === "PV Signal",
    "Pair summary severity is explicitly typed 'PV Signal'",
  );
  assert(
    pvPayload.severityCounts.major === 0 &&
      pvPayload.severityCounts.moderate === 0 &&
      pvPayload.severityCounts.minor === 0,
    "PV-only pair does NOT increment Major, Moderate, or Minor counters",
  );
  assert(
    pvPayload.severityCounts.unknown === 1,
    "PV-only pair increments unknown counter in severityCounts (persisted schema)",
  );
  assert(
    pvPayload.highestSeverity === "Unknown",
    "Persisted highestSeverity is 'Unknown' (strictly valid in backend enum)",
  );
  assert(
    typeof pvPayload.summaryPairs?.[0]?.mechanismSnippet === "string" &&
      pvPayload.summaryPairs[0].mechanismSnippet.includes("Post-marketing adverse event reporting signal") &&
      pvPayload.summaryPairs[0].mechanismSnippet.includes("does not establish causation or clinical interaction"),
    "Mechanism snippet explicitly clarifies signal association and does not claim clinical causation",
  );

  // ---------------------------------------------------------------------------
  // TEST 2: Multi-drug combo: Major DDInter + PV Signal
  // ---------------------------------------------------------------------------
  console.log("\n[Test 2] Verifying multi-drug regimen with Major DDInter and PV Signal...");
  const multiAnalysis: AnalysisResponse = {
    selectedScdIds: [medA.rxNormCui, medB.rxNormCui, medC.rxNormCui],
    ingredientIds: ["1", "2", "3"],
    checkedPairs: 3,
    interactions: [],
    pairResults: [
      {
        // Pair A-B: Major DDInter
        firstMedicationRxNormCui: medA.rxNormCui,
        secondMedicationRxNormCui: medB.rxNormCui,
        firstMedicationIngredients: ["1"],
        secondMedicationIngredients: ["2"],
        ddinterInteraction: {
          ddinterIdA: "DD1",
          drugA: "Omeprazole",
          ddinterIdB: "DD2",
          drugB: "Clopidogrel",
          level: "Major",
          sourceName: "DDInter",
          sourceVersion: "v1",
        },
      },
      {
        // Pair A-C: TWOSIDES PV Signal only
        firstMedicationRxNormCui: medA.rxNormCui,
        secondMedicationRxNormCui: medC.rxNormCui,
        firstMedicationIngredients: ["1"],
        secondMedicationIngredients: ["3"],
        interaction: {
          firstRxNormCui: medA.rxNormCui,
          secondRxNormCui: medC.rxNormCui,
          eventCount: 95,
          conditionCount: 4,
          maxPrr: 2.1,
          maxReportingFrequency: 0.02,
          sourceName: "TWOSIDES",
          sourceVersion: "v1",
        },
      },
      {
        // Pair B-C: None
        firstMedicationRxNormCui: medB.rxNormCui,
        secondMedicationRxNormCui: medC.rxNormCui,
        firstMedicationIngredients: ["2"],
        secondMedicationIngredients: ["3"],
      },
    ],
  };

  const multiPayload = buildHistoryPayload([medA, medB, medC], multiAnalysis);

  assert(
    multiPayload.highestSeverity === "Major",
    "Preserves 'Major' highestSeverity when classified Major pair exists alongside PV signal",
  );
  assert(
    multiPayload.severityCounts.major === 1 &&
      multiPayload.severityCounts.unknown === 1 &&
      multiPayload.severityCounts.none === 1,
    "Counters accurately reflect 1 Major, 1 Unknown (PV), and 1 None",
  );
  const abSummary = multiPayload.summaryPairs?.find(
    (p) => (p.drugA === medA.name && p.drugB === medB.name) || (p.drugA === medB.name && p.drugB === medA.name),
  );
  const acSummary = multiPayload.summaryPairs?.find(
    (p) => (p.drugA === medA.name && p.drugB === medC.name) || (p.drugA === medC.name && p.drugB === medA.name),
  );
  assert(abSummary?.severity === "Major", "Major pair summary severity is 'Major'");
  assert(acSummary?.severity === "PV Signal", "PV pair summary severity is 'PV Signal'");

  // ---------------------------------------------------------------------------
  // TEST 3: Derived Card Display Severity (getHistoryRecordDisplaySeverity)
  // ---------------------------------------------------------------------------
  console.log("\n[Test 3] Verifying getHistoryRecordDisplaySeverity...");

  // PV-only record
  const pvDisplay = getHistoryRecordDisplaySeverity({
    highestSeverity: "Unknown",
    severityCounts: { major: 0, moderate: 0, minor: 0, unknown: 1, none: 0 },
    summaryPairs: [{ severity: "PV Signal" }],
  });
  assert(pvDisplay === "PV Signal", "PV-only record derives display severity 'PV Signal'");

  // Major + PV record
  const majorPvDisplay = getHistoryRecordDisplaySeverity({
    highestSeverity: "Major",
    severityCounts: { major: 1, moderate: 0, minor: 0, unknown: 1, none: 0 },
    summaryPairs: [{ severity: "Major" }, { severity: "PV Signal" }],
  });
  assert(majorPvDisplay === "Major", "Major + PV record preserves clinical display severity 'Major'");

  // Moderate + PV record
  const modPvDisplay = getHistoryRecordDisplaySeverity({
    highestSeverity: "Moderate",
    severityCounts: { major: 0, moderate: 1, minor: 0, unknown: 1, none: 0 },
    summaryPairs: [{ severity: "Moderate" }, { severity: "PV Signal" }],
  });
  assert(modPvDisplay === "Moderate", "Moderate + PV record preserves clinical display severity 'Moderate'");

  // Minor + PV record
  const minorPvDisplay = getHistoryRecordDisplaySeverity({
    highestSeverity: "Minor",
    severityCounts: { major: 0, moderate: 0, minor: 1, unknown: 1, none: 0 },
    summaryPairs: [{ severity: "Minor" }, { severity: "PV Signal" }],
  });
  assert(minorPvDisplay === "Minor", "Minor + PV record preserves clinical display severity 'Minor'");

  // DDInter Unknown without PV signals
  const unknownOnlyDisplay = getHistoryRecordDisplaySeverity({
    highestSeverity: "Unknown",
    severityCounts: { major: 0, moderate: 0, minor: 0, unknown: 1, none: 0 },
    summaryPairs: [{ severity: "Unknown" }],
  });
  assert(unknownOnlyDisplay === "Unknown", "True unclassified record derives display severity 'Unknown'");

  // None record
  const noneDisplay = getHistoryRecordDisplaySeverity({
    highestSeverity: "None",
    severityCounts: { major: 0, moderate: 0, minor: 0, unknown: 0, none: 1 },
    summaryPairs: [{ severity: "None" }],
  });
  assert(noneDisplay === "None", "None record derives display severity 'None'");

  // Legacy record without summaryPairs
  const legacyUnknownDisplay = getHistoryRecordDisplaySeverity({
    highestSeverity: "Unknown",
    severityCounts: { major: 0, moderate: 0, minor: 0, unknown: 1, none: 0 },
  });
  assert(
    legacyUnknownDisplay === "Unknown",
    "Legacy record without summaryPairs safely defaults to persisted 'Unknown'",
  );

  // Legacy record with unexpected string
  const legacyCorruptDisplay = getHistoryRecordDisplaySeverity({
    highestSeverity: "None",
    severityCounts: { major: 0, moderate: 0, minor: 0, unknown: 0, none: 1 },
    summaryPairs: [{ severity: "legacy-unexpected-value" }],
  });
  assert(
    legacyCorruptDisplay === "None",
    "Corrupt or unexpected legacy values do not mislabel as clinical interactions",
  );

  // ---------------------------------------------------------------------------
  // TEST 4: Aggregate Severity Breakdown (getHistorySeverityBreakdown)
  // ---------------------------------------------------------------------------
  console.log("\n[Test 4] Verifying getHistorySeverityBreakdown...");

  const modernBreakdown = getHistorySeverityBreakdown({
    severityCounts: { major: 1, moderate: 0, minor: 0, unknown: 3, none: 1 },
    summaryPairs: [
      { severity: "Major" },
      { severity: "PV Signal" },
      { severity: "PV Signal" },
      { severity: "Unknown" },
      { severity: "None" },
    ],
  });
  assert(
    modernBreakdown.classifiedCount === 1 &&
      modernBreakdown.pvCount === 2 &&
      modernBreakdown.unclassifiedCount === 1 &&
      modernBreakdown.hasDistinctPvCounts === true,
    "Modern record with summaryPairs accurately partitions 2 PV signals and 1 unclassified pair",
  );

  const legacyBreakdown = getHistorySeverityBreakdown({
    severityCounts: { major: 0, moderate: 0, minor: 0, unknown: 4, none: 0 },
  });
  assert(
    legacyBreakdown.hasDistinctPvCounts === false &&
      legacyBreakdown.unclassifiedCount === 4 &&
      legacyBreakdown.pvCount === 0,
    "Legacy record without summaryPairs honestly flags hasDistinctPvCounts=false and reports 4 composite unclassified",
  );

  // ---------------------------------------------------------------------------
  // TEST 5: Backend Mongoose Schema Validation
  // ---------------------------------------------------------------------------
  console.log("\n[Test 5] Verifying Mongoose Schema validation for interaction history...");

  const validDoc = new InteractionHistoryModel({
    userId: new mongoose.Types.ObjectId(),
    medications: [{ rxNormCui: "100", name: "Drug A" }],
    pairCount: 1,
    highestSeverity: "Unknown", // Persisted enum compliant
    severityCounts: { major: 0, moderate: 0, minor: 0, unknown: 1, none: 0 },
    summaryPairs: [
      {
        drugA: "Drug A",
        drugB: "Drug B",
        severity: "PV Signal", // Stored in summaryPairs
        mechanismSnippet: "Adverse event reporting signal",
      },
    ],
  });

  const validErr = validDoc.validateSync();
  assert(validErr === undefined, "Mongoose schema validates doc with summaryPairs severity='PV Signal' with 0 errors");

  // Attempt to store 'PV Signal' in highestSeverity should fail schema validation
  const invalidDoc = new InteractionHistoryModel({
    userId: new mongoose.Types.ObjectId(),
    medications: [{ rxNormCui: "100", name: "Drug A" }],
    pairCount: 1,
    highestSeverity: "PV Signal" as any, // Schema requires ["Major", "Moderate", "Minor", "None", "Unknown"]
    severityCounts: { major: 0, moderate: 0, minor: 0, unknown: 1, none: 0 },
  });

  const invalidErr = invalidDoc.validateSync();
  assert(
    invalidErr !== undefined && Boolean(invalidErr.errors["highestSeverity"]),
    "Mongoose schema strictly rejects 'PV Signal' in highestSeverity (preserving persisted enum contract)",
  );

  // Legacy doc without summaryPairs validates cleanly
  const legacyDoc = new InteractionHistoryModel({
    userId: new mongoose.Types.ObjectId(),
    medications: [{ rxNormCui: "100", name: "Drug A" }],
    pairCount: 0,
    highestSeverity: "None",
    severityCounts: { major: 0, moderate: 0, minor: 0, unknown: 0, none: 0 },
  });
  const legacyErr = legacyDoc.validateSync();
  assert(legacyErr === undefined, "Legacy document without summaryPairs validates cleanly (backward compatible)");

  // ---------------------------------------------------------------------------
  // SUMMARY
  // ---------------------------------------------------------------------------
  console.log("\n=================================================================");
  console.log(`ALL PHASE 4.1 AUTOMATED TESTS PASSED: ${passed}/${total} assertions`);
  console.log("=================================================================\n");
}

void runPhase41GateTests();
