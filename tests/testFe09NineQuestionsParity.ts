import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  buildCanonicalNineQuestions,
  CANONICAL_QUESTION_DEFS,
} from "../frontend/src/lib/evidenceSources.ts";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function readRepoFile(relPath: string): string {
  return fs.readFileSync(path.join(REPO_ROOT, relPath), "utf8");
}

function main() {
  console.log("=== FE-09: Nine-Question (Q1–Q9) Consistency Tests ===");

  const expectedKeys = [
    "isInteraction",
    "severity",
    "mainEffect",
    "whyItHappens",
    "symptomsAndEffects",
    "interactionType",
    "monitoring",
    "whatToDo",
    "patientFactors",
  ];

  assert.deepEqual(
    CANONICAL_QUESTION_DEFS.map((d) => d.key),
    expectedKeys,
    "CANONICAL_QUESTION_DEFS must expose exact Q1–Q9 keys in order",
  );
  assert.deepEqual(
    CANONICAL_QUESTION_DEFS.map((d) => d.qNumber),
    [1, 2, 3, 4, 5, 6, 7, 8, 9],
  );

  // Build from complete structured answers
  const full = buildCanonicalNineQuestions({
    firstName: "Warfarin",
    secondName: "Aspirin",
    ddinter: {
      ddinterIdA: "DD1",
      drugA: "Warfarin",
      ddinterIdB: "DD2",
      drugB: "Acetylsalicylic acid",
      level: "Major",
      sourceName: "DDInter",
      sourceVersion: "2.0",
    },
    clinicalExplanation: {
      firstIngredientRxNormCui: "11289",
      secondIngredientRxNormCui: "1191",
      whatMayHappen: "Increased bleeding risk",
      whyItMatters: "Additive antiplatelet and anticoagulant effects",
      whatToWatchFor: ["Unusual bruising or dark stools"],
      recommendedAction: "Monitor INR closely.",
      clinicalSource: {
        sourceName: "FDA DailyMed",
        sourceVersion: "2026-12",
        sourceUrl: "https://dailymed.nlm.nih.gov/dailymed/",
        sourceSection: "Drug Interactions",
        retrievedAt: "2026-12-20T00:00:00Z",
      },
      answers: {
        isInteraction: { answer: "Yes, warfarin interacts with aspirin." },
        severity: { answer: "Major." },
        mainEffect: { answer: "Increased bleeding risk." },
        whyItHappens: { answer: "Additive hemostatic impairment." },
        symptomsAndEffects: {
          answer: "Bruising, GI bleeding; seek medical attention for melena or severe bleeding.",
        },
        interactionType: { answer: "Pharmacodynamic." },
        monitoring: { answer: "INR and hemoglobin." },
        whatToDo: { answer: "Avoid unless clinically indicated and monitored." },
        patientFactors: { answer: "Higher risk in older adults or prior GI bleed." },
      },
    },
  });

  assert.equal(full.length, 9, "Must always produce exactly 9 questions");
  assert.deepEqual(
    full.map((q) => q.key),
    expectedKeys,
  );
  assert.deepEqual(
    full.map((q) => q.question),
    CANONICAL_QUESTION_DEFS.map((d) => `${d.qNumber}. ${d.label}`),
  );
  assert.ok(full[4].answer.includes("Bruising") && full[4].answer.includes("seek medical attention"));
  assert.equal(full[1].tone, "critical");
  for (const item of full) {
    assert.ok(!("evidence" in item), "Question view items must not carry per-question source footers");
    assert.ok(!("evidenceSource" in item), "Question view items must not carry per-question source footers");
  }

  // Fallback path: duplicate mainEffect filtered out of Q5 symptoms
  const deduped = buildCanonicalNineQuestions({
    firstName: "Drug A",
    secondName: "Drug B",
    clinicalExplanation: {
      firstIngredientRxNormCui: "1",
      secondIngredientRxNormCui: "2",
      whatMayHappen: "Increased risk of hypotension",
      whyItMatters: "Mechanism note",
      whatToWatchFor: ["Increased risk of hypotension"],
      recommendedAction: "Monitor blood pressure.",
      clinicalSource: {
        sourceName: "FDA DailyMed",
        sourceVersion: "2026-12",
        sourceUrl: "https://dailymed.nlm.nih.gov/dailymed/",
        sourceSection: "Drug Interactions",
        retrievedAt: "2026-12-20T00:00:00Z",
      },
    },
  });
  assert.equal(deduped.length, 9);
  assert.equal(deduped[4].isFallback, true, "Duplicate main effect must not leak into Q5");
  assert.equal(deduped[5].isFallback, true);
  assert.equal(deduped[6].isFallback, true);
  assert.equal(deduped[8].isFallback, true);
  assert.match(deduped[5].answer, /^Interaction type not specified in the checked sources\./);
  assert.match(deduped[8].answer, /^No pair-specific patient factors were identified in the checked sources\./);

  // Unmapped drug state
  const unmapped = buildCanonicalNineQuestions({
    firstName: "Unknown A",
    secondName: "Unknown B",
    isUnmapped: true,
  });
  assert.equal(unmapped.length, 9);
  assert.ok(unmapped[0].answer.includes("Active ingredients could not be resolved"));
  for (let i = 1; i < 9; i++) {
    assert.equal(unmapped[i].isFallback, true);
    assert.equal(unmapped[i].scope, "not_reported");
  }

  // Static parity checks on ReportPage, EvidenceCenterPage, DashboardPage, and App wiring
  const reportSrc = readRepoFile("frontend/src/pages/ReportPage.tsx");
  const evidenceSrc = readRepoFile("frontend/src/pages/EvidenceCenterPage.tsx");
  const dashboardSrc = readRepoFile("frontend/src/pages/DashboardPage.tsx");
  const appSrc = readRepoFile("frontend/src/App.tsx");
  const modalSrc = readRepoFile("frontend/src/components/results/InteractionDetailsModal.tsx");

  assert.ok(reportSrc.includes("buildCanonicalNineQuestions("), "ReportPage must use buildCanonicalNineQuestions");
  assert.ok(!reportSrc.includes("clinicalExplanation.whatMayHappen"), "ReportPage must not render legacy whatMayHappen block");
  assert.ok(!reportSrc.includes("clinicalExplanation.recommendedAction"), "ReportPage must not render legacy recommendedAction block");
  assert.ok(reportSrc.includes("Evidence &amp; Sources"), "ReportPage must render consolidated Evidence & Sources section");
  assert.ok(reportSrc.includes("safeHttpUrl(src.sourceUrl)"), "ReportPage must render safe clickable source URLs");
  assert.ok(reportSrc.includes("does not establish causality"), "ReportPage must include TWOSIDES non-causality caveat");
  assert.ok(reportSrc.includes("duplicateIngredients"), "ReportPage must support duplicateIngredients");
  assert.ok(reportSrc.includes("getMedicationSelectionKey("), "ReportPage must preserve FE-05 selection keys");
  assert.ok(appSrc.includes("duplicateIngredients={duplicateIngredients}"), "App.tsx must pass duplicateIngredients to ReportPage");

  assert.ok(evidenceSrc.includes("CANONICAL_QUESTION_DEFS"), "EvidenceCenterPage must render Q1–Q9 from CANONICAL_QUESTION_DEFS");
  assert.ok(!evidenceSrc.includes("What may happen:"), "EvidenceCenterPage must remove legacy 4-field What may happen bullet");
  assert.ok(evidenceSrc.includes("FDA DailyMed"), "EvidenceCenterPage must document FDA DailyMed");
  assert.ok(evidenceSrc.includes("NLM RxClass"), "EvidenceCenterPage must document NLM RxClass");
  assert.ok(evidenceSrc.includes("Duplicate Active Ingredient"), "EvidenceCenterPage must document duplicate ingredient check");

  assert.ok(!/12-Factor|12-factor/i.test(dashboardSrc), "DashboardPage must remove stale 12-Factor copy");
  assert.ok(dashboardSrc.includes("9-Question Interaction Guidance"), "DashboardPage must display 9-Question copy");

  // Confirm modal still has exact same 9 question strings
  for (const def of CANONICAL_QUESTION_DEFS) {
    assert.ok(
      modalSrc.includes(`${def.qNumber}. ${def.label}`),
      `InteractionDetailsModal missing exact label for Q${def.qNumber}`,
    );
  }

  console.log("  ✓ All FE-09 Q1–Q9 parity assertions passed.");
}

main();
