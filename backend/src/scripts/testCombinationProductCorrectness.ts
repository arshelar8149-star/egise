import assert from "node:assert/strict";
import {
  sortPair,
  createNamePairKey,
  evaluateMedicationPair,
  type DDInterRecord,
} from "../routes/interactionRoutes.js";
import { NOT_ESTABLISHED } from "../services/interactionExplanationService.js";

console.log("\n==================================================================");
console.log("AEGIS PHASE 3B.1: COMBINATION PRODUCT & PAIR SORTING REGRESSION TESTS");
console.log("==================================================================\n");

// -----------------------------------------------------------------------------
// Test Suite 1: sortPair Deterministic String Ordering & Invariance
// -----------------------------------------------------------------------------
console.log("[Test 1/5] Verifying sortPair deterministic string comparison and ordering invariance...");

// 1a. Numeric strings with different prefixes
const numPairForward = sortPair("36567", "703");
const numPairReverse = sortPair("703", "36567");
assert.deepEqual(numPairForward, numPairReverse, "Reversing numeric arguments must yield the identical tuple");
assert.deepEqual(numPairForward, ["36567", "703"], "36567 is lexicographically <= 703 ('3' < '7')");

// 1b. Ordering invariance across arbitrary numeric strings
const numOrder1 = sortPair("198211", "833528");
const numOrder2 = sortPair("833528", "198211");
assert.deepEqual(numOrder1, numOrder2, "Reversing 198211 and 833528 must produce the same pair key");

// 1c. Non-numeric identifiers (AUIs / custom alphanumeric IDs)
const nonNum1 = sortPair("RXAUI_BETA", "RXAUI_ALPHA");
const nonNum2 = sortPair("RXAUI_ALPHA", "RXAUI_BETA");
assert.deepEqual(nonNum1, ["RXAUI_ALPHA", "RXAUI_BETA"], "Non-numeric strings must sort deterministically");
assert.deepEqual(nonNum1, nonNum2, "Reversing non-numeric arguments must produce identical tuple");

// 1d. Identical identifiers
assert.deepEqual(sortPair("SAME_ID", "SAME_ID"), ["SAME_ID", "SAME_ID"]);

// 1e. createNamePairKey symmetry
const keyA = createNamePairKey("Amiodarone Hydrochloride", "Simvastatin");
const keyB = createNamePairKey("Simvastatin", "Amiodarone Hydrochloride");
assert.equal(keyA, keyB, "createNamePairKey must be strictly commutative");
console.log("  ✓ Test 1 Passed: sortPair and createNamePairKey are 100% deterministic and commutative.");

// -----------------------------------------------------------------------------
// Test Suite 2: DDInter State Contamination Prevention in Combination Products
// -----------------------------------------------------------------------------
console.log("\n[Test 2/5] Verifying that DDInter match on Pair A does NOT leak to Pair B...");

const mockDdinterMap = new Map<string, DDInterRecord>();
const ddinterMajor: DDInterRecord = {
  _id: "dd-major-1",
  ddinterIdA: "DD1",
  drugA: "Amlodipine",
  ddinterIdB: "DD2",
  drugB: "Simvastatin",
  level: "Major",
  sourceName: "DDInter",
  sourceVersion: "2.0",
  isActive: true,
};
mockDdinterMap.set(createNamePairKey("Amlodipine", "Simvastatin"), ddinterMajor);

const ingredientNames = new Map<string, string>([
  ["CUI_AMLODIPINE", "Amlodipine"],
  ["CUI_ATORVASTATIN", "Atorvastatin"],
  ["CUI_SIMVASTATIN", "Simvastatin"],
]);

// Combination medication (Amlodipine + Atorvastatin) vs single medication (Simvastatin)
const comboResult = evaluateMedicationPair({
  firstMedication: "MED_COMBO_CADUET",
  secondMedication: "MED_SIMVASTATIN",
  firstIngredients: ["CUI_AMLODIPINE", "CUI_ATORVASTATIN"],
  secondIngredients: ["CUI_SIMVASTATIN"],
  interactions: [],
  clinicalExplanations: [],
  ddinterByPairKey: mockDdinterMap,
  dailyMedEvidence: [],
  ingredientNames,
});

assert.ok(comboResult.ingredientPairResults, "ingredientPairResults must be defined");
assert.equal(comboResult.ingredientPairResults.length, 2, "Must evaluate exactly 2 ingredient pairs");

// Find Pair A (Amlodipine + Simvastatin)
const pairA = comboResult.ingredientPairResults.find(
  (p) =>
    (p.firstIngredientRxNormCui === "CUI_AMLODIPINE" && p.secondIngredientRxNormCui === "CUI_SIMVASTATIN") ||
    (p.firstIngredientRxNormCui === "CUI_SIMVASTATIN" && p.secondIngredientRxNormCui === "CUI_AMLODIPINE"),
);
assert.ok(pairA, "Pair A (Amlodipine + Simvastatin) must exist in ingredientPairResults");
assert.ok(pairA.ddinterInteraction, "Pair A must have its DDInter match");
assert.equal(pairA.ddinterInteraction?.level, "Major");

const expA = pairA.clinicalExplanation as { answers: { severity: { answer: string }; isInteraction: { answer: string } } };
assert.equal(expA.answers.severity.answer, "Major", "Pair A explanation severity must reflect Major");

// Find Pair B (Atorvastatin + Simvastatin - has NO DDInter match)
const pairB = comboResult.ingredientPairResults.find(
  (p) =>
    (p.firstIngredientRxNormCui === "CUI_ATORVASTATIN" && p.secondIngredientRxNormCui === "CUI_SIMVASTATIN") ||
    (p.firstIngredientRxNormCui === "CUI_SIMVASTATIN" && p.secondIngredientRxNormCui === "CUI_ATORVASTATIN"),
);
assert.ok(pairB, "Pair B (Atorvastatin + Simvastatin) must exist in ingredientPairResults");
assert.equal(pairB.ddinterInteraction, undefined, "Pair B must NOT inherit Pair A's DDInter match!");

const expB = pairB.clinicalExplanation as { answers: { severity: { answer: string }; isInteraction: { answer: string } } };
assert.equal(expB.answers.severity.answer, NOT_ESTABLISHED, "Pair B must NOT inherit Pair A's severity!");
assert.equal(expB.answers.isInteraction.answer, NOT_ESTABLISHED, "Pair B must remain NOT_ESTABLISHED for interaction");

console.log("  ✓ Test 2 Passed: Pair B strictly isolated from Pair A DDInter match (no state contamination).");

// -----------------------------------------------------------------------------
// Test Suite 3: Distinct Explanations Preservation (No Overwrite)
// -----------------------------------------------------------------------------
console.log("\n[Test 3/5] Verifying that distinct explanations are preserved without overwriting...");

const mockMultiDdinterMap = new Map<string, DDInterRecord>();
const ddinterIng1: DDInterRecord = {
  _id: "dd-1",
  ddinterIdA: "D1",
  drugA: "DrugAlpha",
  ddinterIdB: "D3",
  drugB: "DrugTarget",
  level: "Major",
  sourceName: "DDInter",
  sourceVersion: "2.0",
  isActive: true,
};
const ddinterIng2: DDInterRecord = {
  _id: "dd-2",
  ddinterIdA: "D2",
  drugA: "DrugBeta",
  ddinterIdB: "D3",
  drugB: "DrugTarget",
  level: "Minor",
  sourceName: "DDInter",
  sourceVersion: "2.0",
  isActive: true,
};
mockMultiDdinterMap.set(createNamePairKey("DrugAlpha", "DrugTarget"), ddinterIng1);
mockMultiDdinterMap.set(createNamePairKey("DrugBeta", "DrugTarget"), ddinterIng2);

const multiNames = new Map<string, string>([
  ["CUI_ALPHA", "DrugAlpha"],
  ["CUI_BETA", "DrugBeta"],
  ["CUI_TARGET", "DrugTarget"],
]);

const multiResult = evaluateMedicationPair({
  firstMedication: "MED_COMBO_ALPHA_BETA",
  secondMedication: "MED_TARGET",
  firstIngredients: ["CUI_ALPHA", "CUI_BETA"],
  secondIngredients: ["CUI_TARGET"],
  interactions: [],
  clinicalExplanations: [],
  ddinterByPairKey: mockMultiDdinterMap,
  dailyMedEvidence: [],
  ingredientNames: multiNames,
});

assert.equal(multiResult.ingredientPairResults?.length, 2);

const resAlpha = multiResult.ingredientPairResults?.find(
  (p) => p.firstIngredientName === "DrugAlpha" || p.secondIngredientName === "DrugAlpha",
);
const resBeta = multiResult.ingredientPairResults?.find(
  (p) => p.firstIngredientName === "DrugBeta" || p.secondIngredientName === "DrugBeta",
);

assert.ok(resAlpha && resBeta);
assert.equal(resAlpha.ddinterInteraction?.level, "Major");
assert.equal(resBeta.ddinterInteraction?.level, "Minor");

const expAlpha = resAlpha.clinicalExplanation as { answers: { severity: { answer: string } } };
const expBeta = resBeta.clinicalExplanation as { answers: { severity: { answer: string } } };
assert.equal(expAlpha.answers.severity.answer, "Major", "DrugAlpha explanation must be preserved");
assert.equal(expBeta.answers.severity.answer, "Minor", "DrugBeta explanation must be preserved");

console.log("  ✓ Test 3 Passed: Both ingredient explanations preserved simultaneously without overwriting.");

// -----------------------------------------------------------------------------
// Test Suite 4: Single-Ingredient Medication Pair Backward Compatibility
// -----------------------------------------------------------------------------
console.log("\n[Test 4/5] Verifying single-ingredient medication pair retains existing response contract...");

const singleNames = new Map<string, string>([
  ["198211", "Simvastatin"],
  ["833528", "Amiodarone"],
]);

const singleDdinterMap = new Map<string, DDInterRecord>();
const simvaAmioDdinter: DDInterRecord = {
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
singleDdinterMap.set(createNamePairKey("Simvastatin", "Amiodarone"), simvaAmioDdinter);

const mockTwosides = [
  {
    firstRxNormCui: "198211",
    secondRxNormCui: "833528",
    eventCount: 1868,
    conditionCount: 22,
    maxPrr: 5.4,
    maxReportingFrequency: 0.12,
    sourceName: "TWOSIDES",
    sourceVersion: "nSIDES TWOSIDES",
  },
];

const singleResult = evaluateMedicationPair({
  firstMedication: "MED_SIMVASTATIN_SINGLE",
  secondMedication: "MED_AMIODARONE_SINGLE",
  firstIngredients: ["198211"],
  secondIngredients: ["833528"],
  interactions: mockTwosides,
  clinicalExplanations: [],
  ddinterByPairKey: singleDdinterMap,
  dailyMedEvidence: [],
  ingredientNames: singleNames,
});

assert.equal(singleResult.firstMedicationRxNormCui, "MED_SIMVASTATIN_SINGLE");
assert.equal(singleResult.secondMedicationRxNormCui, "MED_AMIODARONE_SINGLE");
assert.deepEqual(singleResult.firstMedicationIngredients, ["198211"]);
assert.deepEqual(singleResult.secondMedicationIngredients, ["833528"]);
assert.equal((singleResult.interaction as { eventCount: number })?.eventCount, 1868);
assert.equal(singleResult.ddinterInteraction?.level, "Major");
assert.ok(singleResult.clinicalExplanation, "Top-level clinicalExplanation must be populated");
assert.equal(singleResult.ingredientPairResults?.length, 1, "Single ingredient pair has exactly 1 entry");

console.log("  ✓ Test 4 Passed: Single-ingredient pair matches existing response contract 100%.");

// -----------------------------------------------------------------------------
// Test Suite 5: Combination Product Preserves Evidence-to-Ingredient-Pair Association
// -----------------------------------------------------------------------------
console.log("\n[Test 5/5] Verifying combination product preserves evidence-to-ingredient-pair association...");

assert.equal(comboResult.firstMedicationIngredients.length, 2);
assert.equal(comboResult.secondMedicationIngredients.length, 1);
assert.equal(comboResult.ddinterInteraction?.level, "Major", "Representative top-level inherits the documented interaction");

// Check that pairA and pairB carry their explicit ingredient identifiers
assert.equal(pairA.firstIngredientName, "Amlodipine");
assert.equal(pairA.secondIngredientName, "Simvastatin");
assert.equal(pairB.firstIngredientName, "Atorvastatin");
assert.equal(pairB.secondIngredientName, "Simvastatin");

console.log("  ✓ Test 5 Passed: Evidence-to-ingredient-pair association fully preserved.");

console.log("\n==================================================================");
console.log("ALL 5 PHASE 3B.1 REGRESSION TEST SUITES PASSED SUCCESSFULLY!");
console.log("==================================================================\n");
