import assert from "node:assert/strict";
import "dotenv/config";
import mongoose from "mongoose";
import {
  cleanClinicalText,
  clearDailyMedSegmentationCache,
} from "../services/evidenceCategoryEngine.js";
import {
  buildInteractionExplanation,
  type DailyMedRecord,
} from "../services/interactionExplanationService.js";

async function main() {
  console.log("=== Warfarin + Aspirin Q1-Q9 Audit Fix Regression Tests ===");
  clearDailyMedSegmentationCache();

  // 1. Artifact cleaning unit checks
  console.log("\n[1/4] Checking leading inline ref artifact cleaning & clinical count preservation...");
  assert.equal(
    cleanClinicalText("7 [see Drug Interactions ()] Not take or discontinue any other drug, including salicylates (e.g., aspirin)."),
    "Not take or discontinue any other drug, including salicylates (e.g., aspirin).",
  );
  assert.equal(
    cleanClinicalText("5 Patients experienced severe muscle pain or dark urine."),
    "5 Patients experienced severe muscle pain or dark urine.",
  );
  console.log("  ✓ Inline '[see ...]' number stripped; real clinical count preserved");

  // 2. Live read-only Warfarin + Aspirin DailyMed extraction check
  if (!process.env.MONGODB_URI) {
    console.log("\n[SKIP] MONGODB_URI not set; skipping read-only Atlas verification.");
    return;
  }

  await mongoose.connect(process.env.MONGODB_URI, {
    autoIndex: false,
    autoCreate: false,
    readPreference: "secondaryPreferred",
  });
  const db = mongoose.connection.db!;

  try {
    const dmDocs = (await db
      .collection("dailymedevidence")
      .find({ ingredientRxNormCui: { $in: ["11289", "1191", "6809"] } })
      .sort({ ingredientRxNormCui: 1, setId: 1 })
      .toArray()) as unknown as DailyMedRecord[];

    const ddinterWA = await db.collection("ddinterinteractions").findOne({
      drugANormalized: "warfarin",
      drugBNormalized: "acetylsalicylic acid",
    });
    assert.ok(ddinterWA, "DDInter Warfarin + Acetylsalicylic acid record must exist");

    const waExp = buildInteractionExplanation(
      "11289",
      "1191",
      ddinterWA as never,
      dmDocs.filter((d) => d.ingredientRxNormCui === "11289" || d.ingredientRxNormCui === "1191"),
      new Map([
        ["11289", "warfarin"],
        ["1191", "aspirin"],
      ]),
    );

    console.log("\n[2/4] Verifying Warfarin + Aspirin Q1-Q9 answers...");
    const answerKeys = Object.keys(waExp.answers);
    assert.equal(answerKeys.length, 9, `Must expose exactly 9 answers, got ${answerKeys.length}`);
    assert.deepEqual(answerKeys, [
      "isInteraction",
      "severity",
      "mainEffect",
      "whyItHappens",
      "symptomsAndEffects",
      "interactionType",
      "monitoring",
      "whatToDo",
      "patientFactors",
    ]);

    // Q1 & Q2
    assert.equal(waExp.answers.isInteraction.answer, "Yes, there is an interaction between warfarin and aspirin.");
    assert.equal(waExp.answers.severity.answer, "Major");

    // Q3: 7.3 Drugs that Increase Bleeding Risk
    assert.match(waExp.answers.mainEffect.answer, /bleeding risk is increased/i);
    assert.match(waExp.answers.mainEffect.answer, /aspirin/i);
    assert.match(waExp.answers.mainEffect.evidenceSource ?? "", /7\.3 Drugs that Increase Bleeding Risk/i);

    // Q4 & Q6: legitimately missing -> exact mandated fallback wording (with severity + management available)
    assert.equal(waExp.answers.whyItHappens.isFallback, true);
    assert.equal(
      waExp.answers.whyItHappens.answer,
      "Mechanism not described in the checked sources. This does not rule out the interaction. Review the available severity and management information.",
    );
    assert.equal(waExp.answers.interactionType.isFallback, true);
    assert.equal(
      waExp.answers.interactionType.answer,
      "Interaction type not specified in the checked sources. It is unclear whether the interaction affects drug levels (pharmacokinetic), drug effects (pharmacodynamic), or both.",
    );

    // Q5: Accurate WARIS II combined-therapy sentence, NOT monotherapy comparison
    assert.doesNotMatch(waExp.answers.symptomsAndEffects.answer, /four times as many/i);
    assert.match(waExp.answers.symptomsAndEffects.answer, /aspirin plus warfarin/i);
    assert.match(waExp.answers.symptomsAndEffects.answer, /minor bleeding episodes/i);
    assert.match(waExp.answers.symptomsAndEffects.evidenceSource ?? "", /14\.3 Myocardial Infarction/i);

    // Q7: 7.3 monitoring instruction
    assert.match(waExp.answers.monitoring.answer, /closely monitor/i);
    assert.match(waExp.answers.monitoring.answer, /aspirin/i);
    assert.match(waExp.answers.monitoring.evidenceSource ?? "", /7\.3 Drugs that Increase Bleeding Risk/i);

    // Q8: Clean artifact-free counseling instruction preserving source meaning and "e.g."
    assert.doesNotMatch(waExp.answers.whatToDo.answer, /^\d+\s+/);
    assert.doesNotMatch(waExp.answers.whatToDo.answer, /\(eg\.,/i);
    assert.match(waExp.answers.whatToDo.answer, /^Advise patients to not take or discontinue/i);
    assert.match(waExp.answers.whatToDo.answer, /\(e\.g\., aspirin/i);
    assert.match(waExp.answers.whatToDo.evidenceSource ?? "", /17 PATIENT COUNSELING INFORMATION/i);

    // Q9: False-positive 2.2 indication line rejected -> exact mandated Q9 fallback
    assert.equal(waExp.answers.patientFactors.isFallback, true);
    assert.equal(
      waExp.answers.patientFactors.answer,
      "No pair-specific patient factors were identified in the checked sources. This does not mean all patients have the same risk. Age, kidney and liver function, existing medical conditions, and other medicines may affect individual risk.",
    );
    assert.equal(waExp.answers.patientFactors.evidence.length, 0);

    // Consolidated Evidence & Sources matches cited evidence only
    assert.ok(waExp.evidenceSources.length > 0);
    assert.ok(!waExp.evidenceSources.some((s) => /2\.2 Recommended Target INR/i.test(s)));
    console.log("  ✓ Q1-Q9 verified accurately with zero false positives or artifacts");

    // 3. Cross-pair isolation guard: Warfarin + Metformin (NOT in Table 3) must NOT inherit 7.3 lead sentence
    console.log("\n[3/4] Verifying cross-pair isolation (Warfarin + Metformin)...");
    const wmExp = buildInteractionExplanation(
      "11289",
      "6809",
      undefined,
      dmDocs.filter((d) => d.ingredientRxNormCui === "11289" || d.ingredientRxNormCui === "6809"),
      new Map([
        ["11289", "warfarin"],
        ["6809", "metformin"],
      ]),
    );
    assert.doesNotMatch(wmExp.answers.mainEffect.answer, /Drugs that increase bleeding risk/i);
    assert.doesNotMatch(wmExp.answers.monitoring.answer, /Drugs that increase bleeding risk/i);
    console.log("  ✓ Unlisted drug (metformin) did NOT inherit Section 7.3 bleeding-risk prose");

    console.log("\n[4/4] Printing final Warfarin + Aspirin Q1-Q9 output summary...");
    for (const [k, v] of Object.entries(waExp.answers)) {
      console.log(`  ${k}: ${v.answer}${v.evidenceSource ? ` [${v.evidenceSource}]` : ""}`);
    }
    console.log("  evidenceSources:", waExp.evidenceSources);
  } finally {
    await mongoose.disconnect();
    clearDailyMedSegmentationCache();
  }

  console.log("\nALL WARFARIN + ASPIRIN REGRESSION TESTS PASSED!");
}

main().catch((err) => {
  console.error("TEST FAILED:", err);
  process.exit(1);
});
