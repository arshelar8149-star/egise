import assert from "node:assert/strict";
import { buildInteractionExplanation, NOT_ESTABLISHED } from "../services/interactionExplanationService.js";

const ddinter = {
  ddinterIdA: "DDInter1263", drugA: "Naltrexone",
  ddinterIdB: "DDInter1", drugB: "Abacavir",
  level: "Moderate" as const, sourceName: "DDInter", sourceVersion: "2.0", isActive: true,
};

const noLabels = buildInteractionExplanation("12253336", "1078446", ddinter, []);
assert.equal(noLabels.answers.isInteraction.answer, "DDInter records an interaction between Naltrexone and Abacavir.");
assert.equal(noLabels.answers.severity.answer, "Moderate");
assert.equal(noLabels.answers.severity.evidence[0]?.sourceVersion, "2.0");
assert.match(noLabels.answers.severity.evidence[0]?.sourceSection ?? "", /DDInter1263.*DDInter1/);
for (const key of ["mainEffect", "whyItHappens", "symptomsAndEffects", "onset", "interactionType", "drugLevelEffect", "monitoring", "whatToDo", "warningSymptoms", "patientFactors"] as const) {
  assert.equal(noLabels.answers[key].answer, NOT_ESTABLISHED, `${key} must remain evidence-limited`);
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
assert.equal(dailymed.answers.mainEffect.answer, NOT_ESTABLISHED);
assert.match(dailymed.answers.drugLevelEffect.answer, /plasma concentration by 25%/);
assert.match(dailymed.answers.monitoring.answer, /monitor patients for dizziness/i);
assert.equal(dailymed.answers.drugLevelEffect.evidence[0]?.sourceUrl, "https://example.test/set-a");
assert.equal(dailymed.answers.onset.answer, NOT_ESTABLISHED);

const unrelatedLabelText = buildInteractionExplanation("1", "2", undefined, [
  {
    ingredientRxNormCui: "1", ingredientName: "Drug A", setId: "set-c", labelTitle: "Drug A label",
    sections: [{ title: "7 Drug Interactions", text: "Monitor patients for dizziness. This section contains unrelated label information and should not be returned in full." }],
  },
  { ingredientRxNormCui: "2", ingredientName: "Drug B", setId: "set-d", labelTitle: "Drug B label", sections: [] },
]);
assert.equal(unrelatedLabelText.answers.monitoring.answer, NOT_ESTABLISHED);
assert.ok(!unrelatedLabelText.answers.mainEffect.answer.includes("unrelated label information"));

// Long sentence (> 220 chars) and evidence category test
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
assert.match(longSentenceExplanation.answers.warningSymptoms.answer, /promptly report any unexplained muscle pain/i);
assert.match(longSentenceExplanation.answers.patientFactors.answer, /renal impairment/i);
assert.equal(longSentenceExplanation.answers.onset.answer, NOT_ESTABLISHED);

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
for (const key of ["mainEffect", "whyItHappens", "symptomsAndEffects", "onset", "interactionType", "drugLevelEffect", "monitoring", "whatToDo", "warningSymptoms", "patientFactors"] as const) {
  assert.notEqual(genericCategories.answers[key].answer, NOT_ESTABLISHED, `${key} should be selected from explicit pair-specific evidence`);
  assert.ok(genericCategories.answers[key].evidence.length > 0, `${key} must cite its evidence`);
}
assert.match(genericCategories.answers.mainEffect.answer, /(?:increases Drug A exposure by 25%|may cause bleeding)/);
assert.match(genericCategories.answers.whyItHappens.answer, /inhibits CYP2C9 metabolism of Drug A/);
assert.match(genericCategories.answers.onset.answer, /within 3 days/);
assert.match(genericCategories.answers.whatToDo.answer, /reduce Drug A dose by 50%/);

console.info("Interaction explanation evidence checks passed.");
