import assert from "node:assert/strict";
import { buildInteractionExplanation } from "../services/interactionExplanationService.js";
import { ALL_ANSWER_KEYS, buildFallbackAnswer } from "../services/evidenceCategoryTypes.js";

const ddinter = {
  ddinterIdA: "DDInter1263", drugA: "Naltrexone",
  ddinterIdB: "DDInter1", drugB: "Abacavir",
  level: "Moderate" as const, sourceName: "DDInter", sourceVersion: "2.0", isActive: true,
};

const noLabels = buildInteractionExplanation("12253336", "1078446", ddinter, []);
assert.equal(noLabels.answers.isInteraction.answer, "Yes, there is an interaction between Naltrexone and Abacavir.");
assert.equal(noLabels.answers.severity.answer, "Moderate");
assert.equal(noLabels.answers.severity.evidence[0]?.sourceVersion, "2.0");
assert.match(noLabels.answers.severity.evidence[0]?.sourceSection ?? "", /DDInter1263.*DDInter1/);

const reversedLabels = buildInteractionExplanation(
  "1078446",
  "12253336",
  ddinter,
  [],
  new Map([
    ["12253336", "Naltrexone"],
    ["1078446", "Abacavir"],
  ]),
);
assert.equal(reversedLabels.answers.isInteraction.answer, "Yes, there is an interaction between Abacavir and Naltrexone.");

// Exactly nine canonical questions (Q1–Q9) must exist
assert.equal(Object.keys(noLabels.answers).length, 9, "Answers must contain exactly 9 questions");
assert.deepEqual(Object.keys(noLabels.answers).sort(), [...ALL_ANSWER_KEYS].sort());

// Obsolete questions must be absent from answers
assert.equal((noLabels.answers as Record<string, unknown>).onset, undefined);
assert.equal((noLabels.answers as Record<string, unknown>).drugLevelEffect, undefined);
assert.equal((noLabels.answers as Record<string, unknown>).warningSymptoms, undefined);

for (const key of ["mainEffect", "whyItHappens", "symptomsAndEffects", "interactionType", "monitoring", "whatToDo", "patientFactors"] as const) {
  assert.equal(noLabels.answers[key].isFallback, true, `${key} must be marked as informational fallback`);
  assert.equal(noLabels.answers[key].evidenceScope, "not_reported", `${key} must remain evidence-limited`);
  assert.equal(noLabels.answers[key].evidence.length, 0, `${key} fallback must cite zero evidence`);
  assert.equal(
    noLabels.answers[key].answer,
    buildFallbackAnswer(key, {
      firstName: "Naltrexone",
      secondName: "Abacavir",
      hasInteraction: true,
      hasSeverity: true,
      hasManagement: false,
    }),
  );
}

const dailymed = buildInteractionExplanation("1", "2", undefined, [
  {
    ingredientRxNormCui: "1", ingredientName: "Drug A", setId: "set-a", labelTitle: "Drug A label", publishedDate: "20250101",
    source: { sourceName: "DailyMed", sourceUrl: "https://example.test/set-a", retrievedAt: new Date() },
    sections: [{ title: "7 Drug Interactions", text: "Co-administration with Drug B increased plasma concentration by 25%. With Drug B, monitor patients for dizziness." }],
  },
  {
    ingredientRxNormCui: "2", ingredientName: "Drug B", setId: "set-b", labelTitle: "Drug B label", publishedDate: "20250102",
    source: { sourceName: "DailyMed", sourceUrl: "https://example.test/set-b", retrievedAt: new Date() },
    sections: [],
  },
]);
assert.equal(dailymed.answers.mainEffect.isFallback, true);
assert.equal(dailymed.answers.mainEffect.evidence.length, 0);
assert.match(dailymed.answers.monitoring.answer, /monitor patients for dizziness/i);
assert.equal((dailymed.answers as Record<string, unknown>).drugLevelEffect, undefined);
assert.equal((dailymed.answers as Record<string, unknown>).onset, undefined);

const unrelatedLabelText = buildInteractionExplanation("1", "2", undefined, [
  {
    ingredientRxNormCui: "1", ingredientName: "Drug A", setId: "set-c", labelTitle: "Drug A label",
    sections: [{ title: "7 Drug Interactions", text: "Monitor patients for dizziness. This section contains unrelated label information and should not be returned in full." }],
  },
  { ingredientRxNormCui: "2", ingredientName: "Drug B", setId: "set-d", labelTitle: "Drug B label", sections: [] },
]);
assert.equal(unrelatedLabelText.answers.monitoring.isFallback, true);
assert.equal(unrelatedLabelText.answers.monitoring.evidence.length, 0);
assert.ok(!unrelatedLabelText.answers.mainEffect.answer.includes("unrelated label information"));

// Long sentence (> 220 chars) and Q5 combined symptoms + warnings test
const longSentenceText = "The risk of myopathy and severe muscle breakdown, including rhabdomyolysis, is significantly increased by concomitant administration of Drug Y with Drug X, resulting in elevated systemic drug exposure due to hepatic enzyme inhibition and impaired clearance pathways in vulnerable populations.";
assert.ok(longSentenceText.length > 220, "Test sentence exceeds 220 characters");

const longSentenceExplanation = buildInteractionExplanation("X", "Y", undefined, [
  {
    ingredientRxNormCui: "X", ingredientName: "Drug X", setId: "set-x", labelTitle: "Drug X label", publishedDate: "20250601",
    source: { sourceName: "DailyMed", sourceUrl: "https://example.test/set-x", retrievedAt: new Date() },
    sections: [
      { title: "7 Drug Interactions", text: longSentenceText },
      { title: "5.1 Warnings and Precautions", text: "Instruct patients taking Drug Y with Drug X to promptly report any unexplained muscle pain, tenderness, or weakness. Patients taking Drug X and Drug Y with renal impairment may have increased risk." },
      { title: "2.3 Dosage and Administration", text: "Patients taking Drug Y: Do not exceed 20 mg once daily." },
    ],
  },
  { ingredientRxNormCui: "Y", ingredientName: "Drug Y", setId: "set-y", labelTitle: "Drug Y label", sections: [] },
]);

assert.match(longSentenceExplanation.answers.mainEffect.answer, /The risk of myopathy and severe muscle breakdown/i);
assert.match(longSentenceExplanation.answers.whatToDo.answer, /Do not exceed 20 mg once daily/i);
// Q5 combines symptoms and warning signs
assert.match(longSentenceExplanation.answers.symptomsAndEffects.answer, /promptly report any unexplained muscle pain/i);
assert.match(longSentenceExplanation.answers.patientFactors.answer, /renal impairment/i);
assert.equal((longSentenceExplanation.answers as Record<string, unknown>).onset, undefined);
assert.equal((longSentenceExplanation.answers as Record<string, unknown>).warningSymptoms, undefined);

const genericCategories = buildInteractionExplanation("A", "B", undefined, [
  {
    ingredientRxNormCui: "A", ingredientName: "Drug A", setId: "set-generic", labelTitle: "Drug A label",
    sections: [{
      title: "7 Drug Interactions",
      text: [
        "Concomitant use of Drug A and Drug B increases Drug A exposure by 25%.",
        "Drug B inhibits CYP2C9 metabolism of Drug A.",
        "Concomitant use of Drug A with Drug B may cause bleeding.",
        "An INR increase may occur within 3 days of adding Drug B to Drug A.",
        "This is a pharmacokinetic interaction between Drug A and Drug B.",
        "Monitor INR closely when Drug A and Drug B are used together.",
        "With Drug A and Drug B together, reduce Drug A dose by 50%.",
        "Patients taking Drug A and Drug B should promptly report unusual bleeding.",
        "Patients with renal impairment who take Drug A and Drug B may have increased adverse effects.",
      ].join(" "),
    }],
  },
  { ingredientRxNormCui: "B", ingredientName: "Drug B", setId: "set-generic-b", labelTitle: "Drug B label", sections: [] },
]);

// Verify all 7 DailyMed categories are populated
for (const key of ["mainEffect", "whyItHappens", "symptomsAndEffects", "interactionType", "monitoring", "whatToDo", "patientFactors"] as const) {
  assert.equal(genericCategories.answers[key].isFallback, false, `${key} should be selected from explicit pair-specific evidence`);
  assert.ok(genericCategories.answers[key].evidence.length > 0, `${key} must cite its evidence`);
}

// Q5 contains symptom-specific warning signs and does NOT copy the generic main-effect sentence
assert.match(genericCategories.answers.symptomsAndEffects.answer, /promptly report unusual bleeding/i);
assert.notEqual(genericCategories.answers.symptomsAndEffects.answer, genericCategories.answers.mainEffect.answer);
assert.ok(genericCategories.answers.symptomsAndEffects.evidence.length >= 1);

assert.match(genericCategories.answers.mainEffect.answer, /(?:increases Drug A exposure by 25%|may cause bleeding)/);
assert.match(genericCategories.answers.whyItHappens.answer, /inhibits CYP2C9 metabolism of Drug A/);
assert.match(genericCategories.answers.whatToDo.answer, /reduce Drug A dose by 50%/);

// Obsolete questions must NOT exist
assert.equal((genericCategories.answers as Record<string, unknown>).onset, undefined);
assert.equal((genericCategories.answers as Record<string, unknown>).drugLevelEffect, undefined);
assert.equal((genericCategories.answers as Record<string, unknown>).warningSymptoms, undefined);

// ---------------------------------------------------------------------------
// Regression test: Generic clinical-effect statement is NOT reused as symptom answer
// ---------------------------------------------------------------------------
const genericEffectOnly = buildInteractionExplanation("1", "2", undefined, [
  {
    ingredientRxNormCui: "1",
    ingredientName: "Drug Alpha",
    setId: "set-generic-effect-only",
    labelTitle: "Drug Alpha Label",
    sections: [
      {
        title: "7 Drug Interactions",
        text: "Concomitant use of Drug Alpha and Drug Beta increases the risk of severe toxicity.",
      },
    ],
  },
  { ingredientRxNormCui: "2", ingredientName: "Drug Beta", setId: "set-b", labelTitle: "Drug Beta Label", sections: [] },
]);

assert.match(genericEffectOnly.answers.mainEffect.answer, /increases the risk of severe toxicity/i);
assert.equal(
  genericEffectOnly.answers.symptomsAndEffects.isFallback,
  true,
  "Generic clinical-effect statement must not be reused as a symptom-specific answer when symptom evidence is missing",
);
assert.equal(genericEffectOnly.answers.symptomsAndEffects.evidence.length, 0);

// ---------------------------------------------------------------------------
// TASK 3 REGRESSION TESTS: Q3 vs Q5 Deduplication & Distinct Evidence Preservation
// ---------------------------------------------------------------------------

// 1. Exact duplicate answers: Label has only one statement matching Q3 & Q5
const exactDuplicateExplanation = buildInteractionExplanation("1", "2", undefined, [
  {
    ingredientRxNormCui: "1",
    ingredientName: "Drug Alpha",
    setId: "set-exact-dup",
    labelTitle: "Drug Alpha Label",
    sections: [
      {
        title: "7 Drug Interactions",
        text: "Concomitant use of Drug Alpha and Drug Beta increases the risk of severe toxicity.",
      },
    ],
  },
  { ingredientRxNormCui: "2", ingredientName: "Drug Beta", setId: "set-b", labelTitle: "Drug Beta Label", sections: [] },
]);
assert.match(exactDuplicateExplanation.answers.mainEffect.answer, /increases the risk of severe toxicity/i);
assert.equal(
  exactDuplicateExplanation.answers.symptomsAndEffects.isFallback,
  true,
  "Case 1: Exact duplicate must NOT be reused in Q5 (Q5 must use informational fallback)",
);
assert.equal(exactDuplicateExplanation.answers.symptomsAndEffects.evidence.length, 0);

// 2. Duplicate wording with punctuation or context-prefix differences
const prefixDuplicateExplanation = buildInteractionExplanation("1", "2", undefined, [
  {
    ingredientRxNormCui: "1",
    ingredientName: "Drug Alpha",
    setId: "set-prefix-dup",
    labelTitle: "Drug Alpha Label",
    sections: [
      {
        title: "7 Drug Interactions",
        text: "Table 1: Concomitant use increases the risk of severe bleeding. Coadministration with Drug Beta increases the risk of severe bleeding",
      },
    ],
  },
  { ingredientRxNormCui: "2", ingredientName: "Drug Beta", setId: "set-b", labelTitle: "Drug Beta Label", sections: [] },
]);
assert.match(prefixDuplicateExplanation.answers.mainEffect.answer, /increases the risk of severe bleeding/i);
assert.equal(
  prefixDuplicateExplanation.answers.symptomsAndEffects.isFallback,
  true,
  "Case 2: Duplicate with prefix or punctuation differences must NOT duplicate into Q5",
);
assert.equal(prefixDuplicateExplanation.answers.symptomsAndEffects.evidence.length, 0);

// 3. A duplicated main effect alongside a distinct warning that must remain
const dupEffectWithDistinctWarning = buildInteractionExplanation("1", "2", undefined, [
  {
    ingredientRxNormCui: "1",
    ingredientName: "Drug Alpha",
    setId: "set-dup-with-warning",
    labelTitle: "Drug Alpha Label",
    sections: [
      {
        title: "7 Drug Interactions",
        text: "Concomitant use of Drug Alpha with Drug Beta increases the risk of myopathy and rhabdomyolysis.",
      },
      {
        title: "5.1 Warnings and Precautions",
        text: "Instruct patients taking Drug Alpha and Drug Beta to promptly report any unexplained muscle pain, tenderness, or weakness.",
      },
    ],
  },
  { ingredientRxNormCui: "2", ingredientName: "Drug Beta", setId: "set-b", labelTitle: "Drug Beta Label", sections: [] },
]);
assert.match(dupEffectWithDistinctWarning.answers.mainEffect.answer, /increases the risk of myopathy and rhabdomyolysis/i);
assert.match(
  dupEffectWithDistinctWarning.answers.symptomsAndEffects.answer,
  /promptly report any unexplained muscle pain/i,
  "Case 3: Duplicated main effect must be dropped while distinct warning instruction in Q5 is preserved",
);
assert.ok(
  !dupEffectWithDistinctWarning.answers.symptomsAndEffects.answer.includes("increases the risk of myopathy"),
  "Case 3: Q5 must not parrot the duplicated main effect statement when presenting distinct warnings",
);

// 4. Similar wording with genuinely distinct clinical meaning that must not be suppressed
const distinctClinicalMeanings = buildInteractionExplanation("1", "2", undefined, [
  {
    ingredientRxNormCui: "1",
    ingredientName: "Drug Alpha",
    setId: "set-distinct-meaning",
    labelTitle: "Drug Alpha Label",
    sections: [
      {
        title: "7 Drug Interactions",
        text: "Concomitant use of Drug Alpha and Drug Beta increases the risk of myopathy and rhabdomyolysis. Drug Alpha and Drug Beta coadministration may cause acute renal failure.",
      },
    ],
  },
  { ingredientRxNormCui: "2", ingredientName: "Drug Beta", setId: "set-b", labelTitle: "Drug Beta Label", sections: [] },
]);
assert.equal(
  distinctClinicalMeanings.answers.mainEffect.isFallback,
  false,
  "Case 4: Q3 must establish the main clinical effect",
);
assert.equal(
  distinctClinicalMeanings.answers.symptomsAndEffects.isFallback,
  false,
  "Case 4: Q5 must establish the distinct clinical outcome (e.g. acute renal failure or myopathy)",
);
assert.notEqual(
  distinctClinicalMeanings.answers.mainEffect.answer,
  distinctClinicalMeanings.answers.symptomsAndEffects.answer,
  "Case 4: Genuinely distinct clinical outcomes must both be preserved without suppression",
);

// 5. Missing symptom and warning evidence
const missingEvidenceExplanation = buildInteractionExplanation("1", "2", undefined, []);
assert.equal(missingEvidenceExplanation.answers.mainEffect.isFallback, true);
assert.equal(missingEvidenceExplanation.answers.symptomsAndEffects.isFallback, true);
assert.equal(missingEvidenceExplanation.answers.symptomsAndEffects.evidence.length, 0);
assert.equal(missingEvidenceExplanation.evidenceSources.length, 0);
assert.equal(
  missingEvidenceExplanation.answers.whyItHappens.answer,
  "Mechanism not described in the checked sources. This does not rule out the interaction. Severity and management guidance were also not found in the checked sources.",
);
assert.equal(
  missingEvidenceExplanation.answers.interactionType.answer,
  "Interaction type not specified in the checked sources. It is unclear whether the interaction affects drug levels (pharmacokinetic), drug effects (pharmacodynamic), or both.",
);
assert.equal(
  missingEvidenceExplanation.answers.patientFactors.answer,
  "No pair-specific patient factors were identified in the checked sources. This does not mean all patients have the same risk. Age, kidney and liver function, existing medical conditions, and other medicines may affect individual risk.",
);

// 6. Preservation of all nine canonical questions
assert.equal(Object.keys(dupEffectWithDistinctWarning.answers).length, 9);
assert.deepEqual(Object.keys(dupEffectWithDistinctWarning.answers).sort(), [...ALL_ANSWER_KEYS].sort());

console.info("Interaction explanation evidence checks passed.");
