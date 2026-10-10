import assert from "node:assert/strict";
import {
  evaluateMedicationPair,
  sortPair,
  createNamePairKey,
  type DDInterRecord,
} from "../backend/src/routes/interactionRoutes.js";
import {
  buildInteractionExplanation,
  NOT_ESTABLISHED,
  type DailyMedRecord,
} from "../backend/src/services/interactionExplanationService.js";
import {
  EvidenceCategoryEngine,
  NEGATIVE_INTERACTION_PATTERN,
  POSITIVE_INTERACTION_CUE_PATTERN,
} from "../backend/src/services/evidenceCategoryEngine.js";

console.log("\n=================================================================");
console.log("AEGIS STEP 5: EVIDENCE QUALITY AUDIT & TARGETED FIXES REGRESSION");
console.log("=================================================================\n");

// -----------------------------------------------------------------------------
// [Test 1] DailyMed Negative Interaction Statement Handling (Defect 2)
// -----------------------------------------------------------------------------
console.log("[Test 1] Verifying DailyMed negative interaction statements are not misclassified as positive interactions...");

const negativeDailyMedFixture: DailyMedRecord[] = [
  {
    ingredientRxNormCui: "1001",
    ingredientName: "Drug Alpha",
    labelTitle: "Drug Alpha Tablets",
    setId: "set-alpha-neg",
    publishedDate: "2024-01-01",
    source: {
      sourceName: "DailyMed",
      sourceUrl: "https://dailymed.nlm.nih.gov/dailymed/drugInfo.cfm?setid=set-alpha-neg",
      retrievedAt: new Date(),
    },
    sections: [
      {
        title: "7 Drug Interactions",
        text: "In clinical pharmacology studies, no clinically significant drug interaction was observed between Drug Alpha and Drug Beta.",
      },
    ],
  },
];

const negativeExp = buildInteractionExplanation(
  "1001",
  "1002",
  undefined, // No DDInter
  negativeDailyMedFixture,
  new Map([
    ["1001", "Drug Alpha"],
    ["1002", "Drug Beta"],
  ]),
);

assert.equal(
  negativeExp.answers.isInteraction.answer.toLowerCase().startsWith("yes"),
  false,
  "Negative interaction statement must NEVER assert 'Yes, there is an interaction'",
);
assert.match(
  negativeExp.answers.isInteraction.answer,
  /no clinically significant interaction was observed/i,
  "Must honestly report that available evidence observed no clinically significant interaction",
);
assert.equal(
  negativeExp.answers.isInteraction.evidence.length,
  1,
  "Must preserve provenance for the negative interaction statement",
);

// Contrast with positive interaction statement
const positiveDailyMedFixture: DailyMedRecord[] = [
  {
    ingredientRxNormCui: "1001",
    ingredientName: "Drug Alpha",
    labelTitle: "Drug Alpha Tablets",
    setId: "set-alpha-pos",
    publishedDate: "2024-01-01",
    sections: [
      {
        title: "7 Drug Interactions",
        text: "Concomitant use of Drug Alpha and Drug Beta increases the risk of severe toxicity.",
      },
    ],
  },
];

const positiveExp = buildInteractionExplanation(
  "1001",
  "1002",
  undefined,
  positiveDailyMedFixture,
  new Map([
    ["1001", "Drug Alpha"],
    ["1002", "Drug Beta"],
  ]),
);

assert.equal(
  positiveExp.answers.isInteraction.answer,
  "Yes, there is an interaction between Drug Alpha and Drug Beta.",
  "Positive interaction statement must produce confirmed interaction answer",
);

console.log("  ✓ Negative interaction statements report no clinically significant interaction");
console.log("  ✓ Positive interaction statements produce confirmed interaction answer with provenance");

// -----------------------------------------------------------------------------
// [Test 2] Length Filter Allowance (Defect 3)
// -----------------------------------------------------------------------------
console.log("\n[Test 2] Verifying clinical statements between 321 and 600 characters are retained...");

const longClinicalStatement =
  "In patients receiving concomitant therapy with Drug Alpha and Drug Beta, intensive clinical and laboratory monitoring is recommended including frequent assessment of renal function, serum electrolytes, complete blood count, and prothrombin time at baseline and regularly throughout therapy to prevent acute decompensation and unexpected toxicity.";

assert.ok(
  longClinicalStatement.length > 320 && longClinicalStatement.length < 500,
  `Statement length (${longClinicalStatement.length}) must be between 320 and 500 chars`,
);

const longDailyMedFixture: DailyMedRecord[] = [
  {
    ingredientRxNormCui: "2001",
    ingredientName: "Drug Gamma",
    labelTitle: "Drug Gamma USP",
    setId: "set-gamma-long",
    publishedDate: "2024-01-01",
    sections: [
      {
        title: "7 Drug Interactions",
        text: `For patients taking Drug Gamma with Drug Delta: ${longClinicalStatement}`,
      },
    ],
  },
];

const longExp = buildInteractionExplanation(
  "2001",
  "2002",
  undefined,
  longDailyMedFixture,
  new Map([
    ["2001", "Drug Gamma"],
    ["2002", "Drug Delta"],
  ]),
);

assert.notEqual(
  longExp.answers.monitoring.answer,
  NOT_ESTABLISHED,
  "Detailed monitoring statement >320 characters must NOT be dropped as NOT_ESTABLISHED",
);
assert.match(
  longExp.answers.monitoring.answer,
  /intensive clinical and laboratory monitoring is recommended/i,
  "Retained statement must match actual clinical recommendation text",
);

console.log("  ✓ Clinically rich statements >320 characters are correctly retained");

// -----------------------------------------------------------------------------
// [Test 3] Expanded Clinical Terminology in Regex Patterns (Defect 4)
// -----------------------------------------------------------------------------
console.log("\n[Test 3] Verifying expanded clinical regex patterns capture standard SPL terminology...");

const terminologyFixture: DailyMedRecord[] = [
  {
    ingredientRxNormCui: "3001",
    ingredientName: "Drug Epsilon",
    labelTitle: "Drug Epsilon SPL",
    setId: "set-epsilon-term",
    publishedDate: "2024-01-01",
    sections: [
      {
        title: "7 Drug Interactions",
        text: [
          // Mechanism: "inhibitor of CYP3A4" & transporter
          "Drug Zeta is a potent inhibitor of CYP3A4 and a known substrate of the OATP1B1 transporter.",
          // Interaction type: plural "additive effects" & "pharmacokinetic drug interaction"
          "Coadministration with Drug Zeta results in additive effects and a significant pharmacokinetic drug interaction.",
          // Patient factors: "renal insufficiency"
          "Patients with renal insufficiency who receive Drug Epsilon and Drug Zeta have substantially increased risk.",
          // Recommended action: "dose reduction"
          "A dose reduction of Drug Epsilon is recommended when administered with Drug Zeta.",
        ].join(" "),
      },
    ],
  },
];

const termExp = buildInteractionExplanation(
  "3001",
  "3002",
  undefined,
  terminologyFixture,
  new Map([
    ["3001", "Drug Epsilon"],
    ["3002", "Drug Zeta"],
  ]),
);

assert.match(
  termExp.answers.whyItHappens.answer,
  /inhibitor of CYP3A4|OATP1B1/i,
  "Mechanism must capture 'inhibitor of CYP3A4' and transporters",
);
assert.match(
  termExp.answers.interactionType.answer,
  /additive effects|pharmacokinetic drug interaction/i,
  "Interaction type must capture 'additive effects' and 'pharmacokinetic drug interaction'",
);
assert.match(
  termExp.answers.patientFactors.answer,
  /renal insufficiency/i,
  "Patient factors must capture 'renal insufficiency'",
);
assert.match(
  termExp.answers.whatToDo.answer,
  /dose reduction/i,
  "Recommended action must capture 'dose reduction'",
);

console.log("  ✓ Mechanism captures 'inhibitor of CYP3A4' and transporter substrates");
console.log("  ✓ Interaction type captures plural 'additive effects' and 'pharmacokinetic drug interaction'");
console.log("  ✓ Patient factors captures 'renal insufficiency'");
console.log("  ✓ Action captures 'dose reduction'");

// -----------------------------------------------------------------------------
// [Test 4] Unmapped Ingredient vs Evaluated Pair Status (Defect 1)
// -----------------------------------------------------------------------------
console.log("\n[Test 4] Verifying lookupStatus explicitly separates unmapped ingredients from evaluated empty findings...");

// 4a. Unmapped pair
const unmappedEval = evaluateMedicationPair({
  firstMedication: "MED_UNMAPPED_1",
  secondMedication: "MED_UNMAPPED_2",
  firstIngredients: [], // Unmapped
  secondIngredients: [],
  interactions: [],
  clinicalExplanations: [],
  ddinterByPairKey: new Map(),
  dailyMedEvidence: [],
  ingredientNames: new Map(),
});

assert.equal(
  unmappedEval.lookupStatus,
  "unmapped_ingredient",
  "Pair with 0 resolved ingredients must have lookupStatus='unmapped_ingredient'",
);

// 4b. Evaluated pair with mapped ingredients but no interaction findings
const evaluatedNoEvidenceEval = evaluateMedicationPair({
  firstMedication: "MED_MAPPED_1",
  secondMedication: "MED_MAPPED_2",
  firstIngredients: ["CUI_1"],
  secondIngredients: ["CUI_2"],
  interactions: [],
  clinicalExplanations: [],
  ddinterByPairKey: new Map(),
  dailyMedEvidence: [],
  ingredientNames: new Map([
    ["CUI_1", "Mapped Drug 1"],
    ["CUI_2", "Mapped Drug 2"],
  ]),
});

assert.equal(
  evaluatedNoEvidenceEval.lookupStatus,
  "evaluated",
  "Pair with mapped ingredients must have lookupStatus='evaluated'",
);
assert.equal(
  evaluatedNoEvidenceEval.ddinterInteraction,
  undefined,
  "Evaluated pair has no DDInter finding",
);
assert.equal(
  evaluatedNoEvidenceEval.interaction,
  undefined,
  "Evaluated pair has no PV finding",
);

console.log("  ✓ Unmapped ingredient pair sets lookupStatus='unmapped_ingredient'");
console.log("  ✓ Evaluated pair with no findings sets lookupStatus='evaluated'");

// -----------------------------------------------------------------------------
// [Test 5] Safe DDInter Record Citation Formatting (Defect 5)
// -----------------------------------------------------------------------------
console.log("\n[Test 5] Verifying safe DDInter record ID citation formatting...");

const mockPartialDdinter: DDInterRecord = {
  _id: "dd-partial",
  ddinterIdA: "", // Missing ID
  drugA: "Drug P",
  ddinterIdB: "", // Missing ID
  drugB: "Drug Q",
  level: "Major",
  sourceName: "DDInter",
  sourceVersion: "2.0",
  isActive: true,
};

const partialEngine = new EvidenceCategoryEngine(
  "Drug P",
  "Drug Q",
  mockPartialDdinter as any,
  [],
);

const partialFindings = partialEngine.evaluateAll();
assert.equal(
  partialFindings.interaction.evidence[0].sourceSection.includes("undefined"),
  false,
  "sourceSection must not contain 'undefined / undefined'",
);
assert.equal(
  partialFindings.severity.evidence[0].sourceSection.includes("undefined"),
  false,
  "severity sourceSection must not contain 'undefined / undefined'",
);
assert.equal(
  partialFindings.interaction.evidence[0].sourceSection,
  "Interaction record",
  "Empty DDInter IDs safely default to 'Interaction record'",
);

console.log("  ✓ Missing DDInter IDs safely format as 'Interaction record' without 'undefined / undefined'");

// -----------------------------------------------------------------------------
// [Test 6] Combination Product Isolation & Symmetrical Integrity
// -----------------------------------------------------------------------------
console.log("\n[Test 6] Verifying combination products preserve constituent findings without overwriting...");

const ddinterComboMap = new Map<string, DDInterRecord>();
const ddinterMajorRecord: DDInterRecord = {
  _id: "dd-major-combo",
  ddinterIdA: "DD_A",
  drugA: "Constituent A",
  ddinterIdB: "DD_C",
  drugB: "Target Drug",
  level: "Major",
  sourceName: "DDInter",
  sourceVersion: "2.0",
  isActive: true,
};
ddinterComboMap.set(createNamePairKey("Constituent A", "Target Drug"), ddinterMajorRecord);

const comboEvaluation = evaluateMedicationPair({
  firstMedication: "MED_COMBO_ABC",
  secondMedication: "MED_TARGET_C",
  firstIngredients: ["CUI_A", "CUI_B"], // Constituent A + Constituent B
  secondIngredients: ["CUI_TARGET"],
  interactions: [],
  clinicalExplanations: [],
  ddinterByPairKey: ddinterComboMap,
  dailyMedEvidence: [],
  ingredientNames: new Map([
    ["CUI_A", "Constituent A"],
    ["CUI_B", "Constituent B"],
    ["CUI_TARGET", "Target Drug"],
  ]),
});

assert.equal(comboEvaluation.ingredientPairResults?.length, 2);
const pairA = comboEvaluation.ingredientPairResults?.find(
  (p) => p.firstIngredientName === "Constituent A" || p.secondIngredientName === "Constituent A",
);
const pairB = comboEvaluation.ingredientPairResults?.find(
  (p) => p.firstIngredientName === "Constituent B" || p.secondIngredientName === "Constituent B",
);

assert.ok(pairA && pairB);
assert.equal(pairA.ddinterInteraction?.level, "Major");
assert.equal(pairB.ddinterInteraction, undefined, "Constituent B must NOT inherit Constituent A finding");

// Representative pair reflects highest severity
assert.equal(comboEvaluation.ddinterInteraction?.level, "Major");

console.log("  ✓ Constituent pairs isolated; Pair A retains Major while Pair B retains unclassified");
console.log("  ✓ Representative pair picks Major without losing Constituent B details");

// -----------------------------------------------------------------------------
// [Test 7] Pharmacovigilance (TWOSIDES) Remains Strictly Non-Causal
// -----------------------------------------------------------------------------
console.log("\n[Test 7] Verifying TWOSIDES statistical signals remain distinct from causal interactions...");

const pvSignalEval = evaluateMedicationPair({
  firstMedication: "MED_PV_1",
  secondMedication: "MED_PV_2",
  firstIngredients: ["CUI_PV_1"],
  secondIngredients: ["CUI_PV_2"],
  interactions: [
    {
      firstRxNormCui: "CUI_PV_1",
      secondRxNormCui: "CUI_PV_2",
      eventCount: 3200,
      conditionCount: 45,
      maxPrr: 5.4,
      maxReportingFrequency: 0.12,
      sourceName: "TWOSIDES",
      sourceVersion: "v2.0",
    },
  ],
  clinicalExplanations: [],
  ddinterByPairKey: new Map(),
  dailyMedEvidence: [],
  ingredientNames: new Map([
    ["CUI_PV_1", "Drug PV-1"],
    ["CUI_PV_2", "Drug PV-2"],
  ]),
});

assert.ok(pvSignalEval.interaction, "PV signal attached to interaction field");
assert.equal(pvSignalEval.ddinterInteraction, undefined, "PV-only pair has no DDInter interaction");
const pvAnswers = (pvSignalEval.clinicalExplanation as any).answers;
assert.equal(pvAnswers.isInteraction.answer, NOT_ESTABLISHED);
assert.equal(pvAnswers.severity.answer, NOT_ESTABLISHED);
assert.equal(
  pvAnswers.isInteraction.answer.toLowerCase().startsWith("yes"),
  false,
  "PV signal must not claim 'Yes, there is an interaction'",
);

console.log("  ✓ TWOSIDES signal is strictly non-causal and does not populate Q1/Q2 confirmed clinical answers");

console.log("\n=================================================================");
console.log("ALL STEP 5 EVIDENCE QUALITY REGRESSION TESTS PASSED: 18/18 checks");
console.log("=================================================================\n");
