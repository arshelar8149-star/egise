import assert from "node:assert/strict";
import {
  sortPair,
  createNamePairKey,
  evaluateMedicationPair,
  type DDInterRecord,
} from "../routes/interactionRoutes.js";
import {
  buildInteractionExplanation,
  type DailyMedRecord,
} from "../services/interactionExplanationService.js";
import { ALL_ANSWER_KEYS } from "../services/evidenceCategoryTypes.js";

console.log("\n==================================================================");
console.log("AEGIS PHASE 3: EXACT NINE-QUESTION STRUCTURE & ISOLATION REGRESSION TESTS");
console.log("==================================================================\n");

// -----------------------------------------------------------------------------
// Test Suite 1: Canonical Exactly Nine Final Questions Verification
// -----------------------------------------------------------------------------
console.log("[Test 1/7] Verifying answers object contains exactly nine canonical questions (Q1–Q9)...");

const mockDdinter: DDInterRecord = {
  _id: "dd-simva-amio",
  ddinterIdA: "D101",
  drugA: "Simvastatin",
  ddinterIdB: "D102",
  drugB: "Amiodarone",
  level: "Major",
  sourceName: "DDInter",
  sourceVersion: "2.0",
  isActive: true,
};

const fullDailyMedFixture: DailyMedRecord[] = [
  {
    ingredientRxNormCui: "198211",
    ingredientName: "Simvastatin",
    labelTitle: "Simvastatin USP",
    setId: "set-simva",
    publishedDate: "2024-01-01",
    source: {
      sourceName: "DailyMed",
      sourceUrl: "https://dailymed.nlm.nih.gov/dailymed/drugInfo.cfm?setid=set-simva",
      retrievedAt: new Date(),
    },
    sections: [
      {
        title: "7 Drug Interactions",
        text: [
          "Concomitant use of Simvastatin and Amiodarone increases risk of myopathy and rhabdomyolysis.",
          "Amiodarone inhibits CYP3A4 metabolism of Simvastatin.",
          "Simvastatin and Amiodarone coadministration may cause acute renal failure.",
          "This is a pharmacokinetic interaction between Simvastatin and Amiodarone.",
          "Monitor creatine kinase and symptoms of muscle toxicity closely when Simvastatin and Amiodarone are used together.",
          "For patients taking Simvastatin with Amiodarone, do not exceed 20 mg once daily.",
          "Patients taking Simvastatin and Amiodarone should promptly report unexplained muscle pain, tenderness, or weakness.",
          "Patients with renal impairment who take Simvastatin and Amiodarone have increased risk of rhabdomyolysis.",
        ].join(" "),
      },
    ],
  },
];

const explanation = buildInteractionExplanation(
  "198211",
  "833528",
  mockDdinter,
  fullDailyMedFixture,
  new Map([
    ["198211", "Simvastatin"],
    ["833528", "Amiodarone"],
  ]),
);

// 1a. Exactly nine keys in answers
const answerKeys = Object.keys(explanation.answers);
assert.equal(answerKeys.length, 9, "Answers must contain exactly 9 questions");
assert.deepEqual(
  answerKeys.sort(),
  [...ALL_ANSWER_KEYS].sort(),
  "Answer keys must strictly match canonical ALL_ANSWER_KEYS",
);

// 1b. Obsolete questions must be absent
assert.equal(
  (explanation.answers as Record<string, unknown>).onset,
  undefined,
  "Obsolete onset question must be completely absent from answers",
);
assert.equal(
  (explanation.answers as Record<string, unknown>).drugLevelEffect,
  undefined,
  "Obsolete drugLevelEffect question must be completely absent from answers",
);
assert.equal(
  (explanation.answers as Record<string, unknown>).warningSymptoms,
  undefined,
  "Separate warningSymptoms question must be completely absent from answers (merged into Q5)",
);

// 1c. Q1 direct answer verification
assert.equal(
  explanation.answers.isInteraction.answer,
  "Yes, there is an interaction between Simvastatin and Amiodarone.",
  "Q1 must directly answer 'Yes, there is an interaction between [Drug A] and [Drug B].'",
);

// 1d. Drug names are correctly substituted and remain grammatically correct when order is reversed
const explanationReversed = buildInteractionExplanation(
  "833528",
  "198211",
  mockDdinter,
  fullDailyMedFixture,
  new Map([
    ["198211", "Simvastatin"],
    ["833528", "Amiodarone"],
  ]),
);
assert.equal(
  explanationReversed.answers.isInteraction.answer,
  "Yes, there is an interaction between Amiodarone and Simvastatin.",
  "Reversed input order must produce grammatically correct answer with substituted drug names in order",
);

// 1e. Without resolvedIngredientNames map, drug names still resolve correctly
const explanationDirectNamesReversed = buildInteractionExplanation(
  "Amiodarone",
  "Simvastatin",
  mockDdinter,
  [],
);
assert.equal(
  explanationDirectNamesReversed.answers.isInteraction.answer,
  "Yes, there is an interaction between Amiodarone and Simvastatin.",
  "Direct drug names in reversed order without map must resolve accurately",
);

console.log("  ✓ Test 1 Passed: Exactly nine canonical questions verified; Q1 directly answers interaction existence with correct name substitution in both orders.");

// -----------------------------------------------------------------------------
// Test Suite 2: Q5 Combines Symptoms, Effects, and Warning Signs
// -----------------------------------------------------------------------------
console.log("\n[Test 2/7] Verifying Q5 combines symptoms, effects, and warning signs...");

const q5Answer = explanation.answers.symptomsAndEffects;
assert.ok(q5Answer, "Q5 (symptomsAndEffects) must exist");
assert.equal(q5Answer.isFallback, false);

// Q5 must contain both the symptom/adverse effect finding AND the warning sign instruction
assert.match(
  q5Answer.answer,
  /acute renal failure|myopathy|rhabdomyolysis/i,
  "Q5 must include symptoms and clinical effects",
);
assert.match(
  q5Answer.answer,
  /promptly report/i,
  "Q5 must include warning signs / reporting instructions",
);
assert.ok(
  q5Answer.evidence.length >= 1,
  "Q5 must preserve source evidence provenance",
);

console.log("  ✓ Test 2 Passed: Q5 successfully combines symptoms, clinical effects, and warning signs.");

// -----------------------------------------------------------------------------
// Test Suite 3: Pharmacovigilance (PV) is Separate From Q1–Q9
// -----------------------------------------------------------------------------
console.log("\n[Test 3/7] Verifying Pharmacovigilance (TWOSIDES) is separate from Q1–Q9...");

const mockTwosidesSignal = {
  firstRxNormCui: "198211",
  secondRxNormCui: "833528",
  eventCount: 2450,
  conditionCount: 34,
  maxPrr: 6.2,
  maxReportingFrequency: 0.15,
  sourceName: "TWOSIDES",
  sourceVersion: "v2.0",
};

const ddinterLookup = new Map<string, DDInterRecord>();
ddinterLookup.set(createNamePairKey("Simvastatin", "Amiodarone"), mockDdinter);

const medPairEvaluation = evaluateMedicationPair({
  firstMedication: "MED_SIMVA",
  secondMedication: "MED_AMIO",
  firstIngredients: ["198211"],
  secondIngredients: ["833528"],
  interactions: [mockTwosidesSignal],
  clinicalExplanations: [],
  ddinterByPairKey: ddinterLookup,
  dailyMedEvidence: fullDailyMedFixture,
  ingredientNames: new Map([
    ["198211", "Simvastatin"],
    ["833528", "Amiodarone"],
  ]),
});

// PV evidence is on pairResult.interaction, NOT in answers
assert.ok(medPairEvaluation.interaction, "PV signal must be accessible on interaction field");
assert.equal(
  (medPairEvaluation.interaction as typeof mockTwosidesSignal).eventCount,
  2450,
);
assert.equal(
  (medPairEvaluation.clinicalExplanation as typeof explanation).answers.hasOwnProperty("pharmacovigilance"),
  false,
  "Pharmacovigilance must NOT be a question in answers",
);
assert.equal(
  (medPairEvaluation.clinicalExplanation as typeof explanation).answers.hasOwnProperty("twosides"),
  false,
  "TWOSIDES must NOT be a question in answers",
);

// PV-only pair must NOT produce a confirmed interaction claim in Q1 or severity in Q2
const pvOnlyEvaluation = evaluateMedicationPair({
  firstMedication: "MED_PV_A",
  secondMedication: "MED_PV_B",
  firstIngredients: ["101"],
  secondIngredients: ["202"],
  interactions: [{
    firstRxNormCui: "101",
    secondRxNormCui: "202",
    eventCount: 500,
    sourceName: "TWOSIDES",
    sourceVersion: "v2.0",
  }],
  clinicalExplanations: [],
  ddinterByPairKey: new Map(),
  dailyMedEvidence: [],
  ingredientNames: new Map([
    ["101", "Drug PV-A"],
    ["202", "Drug PV-B"],
  ]),
});
const pvClinicalExp = pvOnlyEvaluation.clinicalExplanation as typeof explanation;
assert.ok(pvClinicalExp, "Clinical explanation object exists for PV-only pair");
assert.equal(
  pvClinicalExp.answers.isInteraction.isFallback,
  true,
  "PV-only signal must remain fallback in Q1 and not claim confirmed interaction",
);
assert.equal(
  pvClinicalExp.answers.severity.isFallback,
  true,
  "PV-only signal must remain fallback for clinical severity in Q2",
);
assert.equal(
  pvClinicalExp.answers.isInteraction.answer.toLowerCase().startsWith("yes"),
  false,
  "PV-only evidence must not assert 'Yes' for Q1",
);

console.log("  ✓ Test 3 Passed: PV evidence is strictly isolated in its own section; PV-only signals never assert confirmed clinical interactions.");

// -----------------------------------------------------------------------------
// Test Suite 4: Representative Pair Severity Prioritization
// -----------------------------------------------------------------------------
console.log("\n[Test 4/7] Verifying representative pair picks highest clinical severity...");

const ddinterMapCombo = new Map<string, DDInterRecord>();
const ddinterMinor: DDInterRecord = {
  _id: "dd-minor",
  ddinterIdA: "D1",
  drugA: "IngredientMinor",
  ddinterIdB: "D3",
  drugB: "TargetDrug",
  level: "Minor",
  sourceName: "DDInter",
  sourceVersion: "2.0",
  isActive: true,
};
const ddinterMajor2: DDInterRecord = {
  _id: "dd-major",
  ddinterIdA: "D2",
  drugA: "IngredientMajor",
  ddinterIdB: "D3",
  drugB: "TargetDrug",
  level: "Major",
  sourceName: "DDInter",
  sourceVersion: "2.0",
  isActive: true,
};

ddinterMapCombo.set(createNamePairKey("IngredientMinor", "TargetDrug"), ddinterMinor);
ddinterMapCombo.set(createNamePairKey("IngredientMajor", "TargetDrug"), ddinterMajor2);

// Combination drug with [IngredientMinor, IngredientMajor] vs TargetDrug
const comboEvaluation = evaluateMedicationPair({
  firstMedication: "MED_COMBO",
  secondMedication: "MED_TARGET",
  // IngredientMinor comes first in order
  firstIngredients: ["CUI_MINOR", "CUI_MAJOR"],
  secondIngredients: ["CUI_TARGET"],
  interactions: [],
  clinicalExplanations: [],
  ddinterByPairKey: ddinterMapCombo,
  dailyMedEvidence: [],
  ingredientNames: new Map([
    ["CUI_MINOR", "IngredientMinor"],
    ["CUI_MAJOR", "IngredientMajor"],
    ["CUI_TARGET", "TargetDrug"],
  ]),
});

// Top-level representative pair MUST pick Major (not Minor) despite Minor appearing first
assert.equal(
  comboEvaluation.ddinterInteraction?.level,
  "Major",
  "Top-level summary must pick Major severity to prevent contradicting constituent findings",
);
assert.equal(
  comboEvaluation.ingredientPairResults?.length,
  2,
  "Both constituent pairs must be preserved in ingredientPairResults",
);

console.log("  ✓ Test 4 Passed: Representative pair correctly prioritizes Major severity over Minor.");

// -----------------------------------------------------------------------------
// Test Suite 5: Pair-Order Symmetry & Bidirectional Matching
// -----------------------------------------------------------------------------
console.log("\n[Test 5/7] Verifying pair-order symmetry and bidirectional DDInter matching...");

const keyForward = createNamePairKey("Warfarin Sodium", "Aspirin");
const keyReverse = createNamePairKey("Aspirin", "Warfarin Sodium");
assert.equal(keyForward, keyReverse, "createNamePairKey must be strictly commutative");

const sortForward = sortPair("855332", "1191");
const sortReverse = sortPair("1191", "855332");
assert.deepEqual(sortForward, sortReverse, "sortPair must yield identical tuple regardless of order");

console.log("  ✓ Test 5 Passed: Pair-order symmetry and commutativity verified 100%.");

// -----------------------------------------------------------------------------
// Test Suite 6: Missing Mappings and Incomplete Ingredient Resolution Safety
// -----------------------------------------------------------------------------
console.log("\n[Test 6/7] Verifying unmapped medications and missing evidence handle gracefully...");

const emptyEvaluation = evaluateMedicationPair({
  firstMedication: "MED_UNMAPPED_A",
  secondMedication: "MED_UNMAPPED_B",
  firstIngredients: [], // No resolved ingredients
  secondIngredients: [],
  interactions: [],
  clinicalExplanations: [],
  ddinterByPairKey: new Map(),
  dailyMedEvidence: [],
  ingredientNames: new Map(),
});

assert.equal(emptyEvaluation.ingredientPairResults?.length, 0);
assert.equal(emptyEvaluation.ddinterInteraction, undefined);
assert.equal(emptyEvaluation.clinicalExplanation, undefined);
assert.equal(emptyEvaluation.interaction, undefined);

// Explanation with zero evidence
const noEvidenceExplanation = buildInteractionExplanation(
  "999991",
  "999992",
  undefined,
  [],
  new Map(),
);

for (const key of ALL_ANSWER_KEYS) {
  assert.equal(
    noEvidenceExplanation.answers[key].isFallback,
    true,
    `${key} must be marked as informational fallback when no evidence exists`,
  );
  assert.equal(noEvidenceExplanation.answers[key].evidenceScope, "not_reported");
  assert.deepEqual(noEvidenceExplanation.answers[key].evidence, []);
}

assert.match(
  noEvidenceExplanation.answers.isInteraction.answer,
  /does not prove that no interaction exists/i,
  "Missing evidence must explicitly communicate uncertainty rather than claiming safety",
);
assert.doesNotMatch(
  noEvidenceExplanation.answers.isInteraction.answer,
  /^\s*(?:yes|no[,.\s]+(?:there is )?no interaction)/i,
  "Missing evidence must not claim confident 'Yes' or 'No interaction'",
);

console.log("  ✓ Test 6 Passed: Unmapped medications and empty evidence handled safely; missing evidence never produces false 'No interaction' certainty.");

// -----------------------------------------------------------------------------
// Test Suite 7: Offline Execution Guard (Zero Live Network Calls)
// -----------------------------------------------------------------------------
console.log("\n[Test 7/7] Verifying zero live network calls during evaluation...");

const originalFetch = globalThis.fetch;
let attemptedFetch = false;

globalThis.fetch = async () => {
  attemptedFetch = true;
  throw new Error("Prohibited network call in offline evaluation");
};

try {
  evaluateMedicationPair({
    firstMedication: "MED_1",
    secondMedication: "MED_2",
    firstIngredients: ["101"],
    secondIngredients: ["202"],
    interactions: [],
    clinicalExplanations: [],
    ddinterByPairKey: new Map(),
    dailyMedEvidence: [],
    ingredientNames: new Map(),
  });
  assert.equal(attemptedFetch, false, "Zero live HTTP calls made during interaction check");
  console.log("  ✓ Test 7 Passed: Offline execution confirmed with zero network dependencies.");
} finally {
  globalThis.fetch = originalFetch;
}

console.log("\n==================================================================");
console.log("ALL 7 PHASE 3 REGRESSION TEST SUITES PASSED SUCCESSFULLY!");
console.log("==================================================================\n");
