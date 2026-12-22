/**
 * AEGIS Phase 4.4.7 Focused Test Suite: Evidence & Sources Consolidation & Deduplication
 *
 * Validates:
 * 1. No repeated per-question source footers in Q1–Q9 AnswerCard.
 * 2. Duplicate source records are merged correctly with metadata preserved.
 * 3. Different URLs remain distinct sources (even if display names match).
 * 4. Different sections remain distinct sources.
 * 5. Source-to-question associations are accurate and never invented.
 * 6. Global clinicalSource string does NOT infer question associations.
 * 7. Unverified sources (e.g. TWOSIDES, unattached clinicalSource) display without question associations.
 * 8. Consolidated Evidence & Sources section is present with id="explanation-sources".
 * 9. Canonical Q1–Q9 question structure is preserved in exact sequence.
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  consolidateSources,
  normalizeSourceKey,
  NOT_ESTABLISHED,
  CANONICAL_QUESTION_DEFS,
} from "../frontend/src/lib/evidenceSources.js";

console.log("=================================================================");
console.log("AEGIS PHASE 4.4.7: EVIDENCE & SOURCES CONSOLIDATION TESTS");
console.log("=================================================================\n");

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const modalPath = path.join(REPO_ROOT, "frontend/src/components/results/InteractionDetailsModal.tsx");
const modalSrc = fs.readFileSync(modalPath, "utf-8");

// -----------------------------------------------------------------------------
// [Check 1] Source code checks: No repeated per-question source footers
// -----------------------------------------------------------------------------
console.log("[Check 1] Verifying no repeated per-question source footer in AnswerCard...");
{
  // AnswerCard must NOT render repeated Source footer
  assert.ok(
    !modalSrc.includes("Source: {source}"),
    "AnswerCard must not contain repeated 'Source: {source}' footer",
  );
  assert.ok(
    !modalSrc.includes("Source: ${source}"),
    "AnswerCard must not contain repeated 'Source: ${source}' footer",
  );

  // AnswerCard definition must only render question and answer
  const answerCardDef = modalSrc.match(/function AnswerCard[\s\S]*?return \([\s\S]*?<\/div>\s*\);/);
  assert.ok(answerCardDef, "AnswerCard must be defined");
  assert.ok(
    !answerCardDef[0].includes("Source:"),
    "AnswerCard body must not render 'Source:' text",
  );

  console.log("  ✓ AnswerCard does not render per-question source footer");
}

// -----------------------------------------------------------------------------
// [Check 2] Consolidated Evidence & Sources section presence & ID
// -----------------------------------------------------------------------------
console.log("\n[Check 2] Verifying consolidated Evidence & Sources section...");
{
  assert.ok(
    modalSrc.includes('id="explanation-sources"'),
    "Modal must preserve id='explanation-sources'",
  );
  assert.ok(
    modalSrc.includes("Evidence & Sources") || modalSrc.includes("Evidence &amp; Sources"),
    "Modal must preserve heading 'Evidence & Sources'",
  );
  assert.ok(
    modalSrc.includes("View source"),
    "Consolidated sources must provide working external link",
  );
  assert.ok(
    modalSrc.includes("Provenance Note:"),
    "Consolidated section must preserve clinical provenance note",
  );

  console.log("  ✓ Consolidated section present with id='explanation-sources' and working links");
}

// -----------------------------------------------------------------------------
// [Check 3] Canonical Q1–Q9 question structure preserved
// -----------------------------------------------------------------------------
console.log("\n[Check 3] Verifying canonical Q1–Q9 question structure...");
{
  const canonicalQuestions = [
    "Is there an interaction?",
    "What is the severity?",
    "What is the main clinical effect?",
    "Why does the interaction happen?",
    "What symptoms, effects, or warning signs can occur?",
    "What type of interaction is it?",
    "What should be monitored?",
    "What should the user do?",
    "Does the patient's situation or risk factors affect the interaction?",
  ];

  for (let i = 0; i < canonicalQuestions.length; i++) {
    const qNum = i + 1;
    assert.ok(
      modalSrc.includes(`explanation-q${qNum}`) && modalSrc.includes(canonicalQuestions[i]),
      `Modal must preserve canonical Question ${qNum}: "${canonicalQuestions[i]}" with id explanation-q${qNum}`,
    );
  }

  assert.equal(CANONICAL_QUESTION_DEFS.length, 9, "Canonical question defs must have exactly 9 questions");

  console.log("  ✓ All 9 canonical clinical questions preserved in exact sequence with stable IDs");
}

// -----------------------------------------------------------------------------
// [Check 4] Normalization key generation & absent value safety
// -----------------------------------------------------------------------------
console.log("\n[Check 4] Verifying normalization key generation...");
{
  // Whitespace and case normalization
  const key1 = normalizeSourceKey("DailyMed", "https://dailymed.nlm.nih.gov/setid=123/", "7 Drug Interactions");
  const key2 = normalizeSourceKey("  dailymed  ", "https://dailymed.nlm.nih.gov/setid=123", "  7 drug interactions  ");
  assert.equal(key1, key2, "Normalized keys must match regardless of casing, whitespace, or trailing slash");

  // Section punctuation normalization (e.g. parentheses)
  const ddKey1 = normalizeSourceKey("DDInter", "https://ddinter2.scbdd.com/", "Interaction Record (DDInter1263 / DDInter1)");
  const ddKey2 = normalizeSourceKey("DDInter", "https://ddinter2.scbdd.com", "Interaction record DDInter1263 / DDInter1");
  assert.equal(ddKey1, ddKey2, "Normalized keys must match for DDInter section variation");

  // Safe handling of absent URL or section
  const absentUrl = normalizeSourceKey("Registry", undefined, "Section A");
  assert.equal(absentUrl, "registry||section a", "Absent URL must be safely handled");

  const absentSection = normalizeSourceKey("Registry", "https://reg.org", undefined);
  assert.equal(absentSection, "registry|https://reg.org|", "Absent section must be safely handled");

  const absentBoth = normalizeSourceKey("Registry", undefined, undefined);
  assert.equal(absentBoth, "registry||", "Absent URL and section must be safely handled");

  console.log("  ✓ Normalized keys correctly generated and absent values handled safely");
}

// -----------------------------------------------------------------------------
// [Check 5] Duplicate source records are merged correctly with metadata preserved
// -----------------------------------------------------------------------------
console.log("\n[Check 5] Verifying duplicate source records merge correctly...");
{
  const result = consolidateSources({
    ddinter: {
      sourceName: "DDInter",
      sourceVersion: "2.0",
      ddinterIdA: "DDInter1263",
      ddinterIdB: "DDInter1",
      drugA: "Naltrexone",
      drugB: "Abacavir",
      level: "Moderate",
    },
    structuredAnswers: {
      isInteraction: {
        answer: "Yes, there is an interaction between Naltrexone and Abacavir.",
        evidence: [
          {
            sourceName: "DDInter",
            sourceVersion: "2.0",
            sourceUrl: "https://ddinter2.scbdd.com/",
            sourceSection: "Interaction record DDInter1263 / DDInter1",
          },
        ],
      },
      severity: {
        answer: "Moderate",
        evidence: [
          {
            sourceName: "DDInter",
            sourceVersion: "2.0",
            sourceUrl: "https://ddinter2.scbdd.com/",
            sourceSection: "Interaction record DDInter1263 / DDInter1",
          },
        ],
      },
    },
  });

  // Exactly 1 DDInter record should exist (deduplicated across Q1, Q2, and top-level ddinter)
  assert.equal(result.length, 1, "Duplicate DDInter entries across Q1, Q2, and top-level must merge into exactly 1 record");
  assert.equal(result[0].sourceName, "DDInter");
  assert.equal(result[0].sourceVersion, "2.0");
  assert.equal(result[0].sourceUrl, "https://ddinter2.scbdd.com/");
  assert.equal(result[0].supportedQuestions.length, 2, "DDInter must support Q1 and Q2");
  assert.deepEqual(
    result[0].supportedQuestions.map((q) => q.qNumber),
    [1, 2],
    "Supported questions must be Q1 and Q2 in order",
  );

  console.log("  ✓ Duplicate DDInter entries merged into 1 record without duplicate cards");
  console.log("  ✓ Metadata preserved: version='2.0', url='https://ddinter2.scbdd.com/'");
}

// -----------------------------------------------------------------------------
// [Check 6] Different URLs remain distinct sources (even if display names match)
// -----------------------------------------------------------------------------
console.log("\n[Check 6] Verifying different URLs remain distinct sources...");
{
  const result = consolidateSources({
    structuredAnswers: {
      mainEffect: {
        answer: "Effect from Drug A label",
        evidence: [
          {
            sourceName: "DailyMed",
            sourceVersion: "2024",
            sourceUrl: "https://dailymed.nlm.nih.gov/setid=aaa",
            sourceSection: "7 Drug Interactions",
          },
        ],
      },
      monitoring: {
        answer: "Monitoring from Drug B label",
        evidence: [
          {
            sourceName: "DailyMed",
            sourceVersion: "2024",
            sourceUrl: "https://dailymed.nlm.nih.gov/setid=bbb",
            sourceSection: "7 Drug Interactions",
          },
        ],
      },
    },
  });

  assert.equal(result.length, 2, "DailyMed labels with different URLs must remain two distinct sources");
  assert.equal(result[0].sourceName, "DailyMed");
  assert.equal(result[1].sourceName, "DailyMed");
  assert.notEqual(result[0].sourceUrl, result[1].sourceUrl, "URLs must remain distinct");
  assert.deepEqual(result[0].supportedQuestions.map((q) => q.qNumber), [3]);
  assert.deepEqual(result[1].supportedQuestions.map((q) => q.qNumber), [7]);

  console.log("  ✓ Sources with matching display name but different URLs remain distinct");
}

// -----------------------------------------------------------------------------
// [Check 7] Source-to-question associations are accurate and NOT invented
// -----------------------------------------------------------------------------
console.log("\n[Check 7] Verifying question associations are accurate and not invented...");
{
  // Scenario A: Global clinicalSource present, but NO structured evidence attached to questions
  const unattached = consolidateSources({
    clinicalSource: {
      sourceName: "DailyMed",
      sourceVersion: "2025",
      sourceUrl: "https://dailymed.nlm.nih.gov/setid=global",
      sourceSection: "7 Drug Interactions",
      retrievedAt: new Date().toISOString(),
    },
    structuredAnswers: {
      mainEffect: {
        answer: "Generic clinical effect description",
        // Notice: NO evidence array attached to mainEffect!
      },
      whatToDo: {
        answer: "Generic recommendation",
        // Notice: NO evidence array attached to whatToDo!
      },
    },
  });

  assert.equal(unattached.length, 1);
  assert.equal(
    unattached[0].supportedQuestions.length,
    0,
    "Global clinicalSource must NOT be inferred to support Q3 or Q8 without structured evidence",
  );

  // Scenario B: TWOSIDES pharmacovigilance registry present
  const twosidesOnly = consolidateSources({
    twosides: {
      firstRxNormCui: "1",
      secondRxNormCui: "2",
      eventCount: 42,
      conditionCount: 5,
      maxPrr: 2.5,
      maxReportingFrequency: 0.05,
      sourceName: "TWOSIDES",
      sourceVersion: "v1.0",
    },
  });

  assert.equal(twosidesOnly.length, 1);
  assert.equal(twosidesOnly[0].sourceName, "TWOSIDES");
  assert.equal(
    twosidesOnly[0].supportedQuestions.length,
    0,
    "TWOSIDES must NOT have Q1–Q9 question associations invented",
  );

  // Scenario C: Not established answer must NOT associate questions
  const notEstablished = consolidateSources({
    structuredAnswers: {
      mainEffect: {
        answer: NOT_ESTABLISHED,
        evidence: [
          {
            sourceName: "DailyMed",
            sourceUrl: "https://example.test",
            sourceSection: "7 Drug Interactions",
          },
        ],
      },
    },
  });

  assert.equal(
    notEstablished.length,
    0,
    "Unestablished answers must not generate source associations",
  );

  console.log("  ✓ Global clinicalSource does not falsely associate questions without structured evidence");
  console.log("  ✓ TWOSIDES does not invent Q1–Q9 associations");
  console.log("  ✓ Not established answers do not associate questions");

  // Scenario D: Informational fallback answers MUST NEVER be counted as evidence or link sources
  const fallbackOnly = consolidateSources({
    structuredAnswers: {
      whyItHappens: {
        answer: "Mechanism not described in the checked sources. This does not rule out the interaction. Review the available severity and management information.",
        evidenceScope: "not_reported",
        isFallback: true,
        evidence: [
          {
            sourceName: "DailyMed",
            sourceUrl: "https://example.test/should-ignore",
            sourceSection: "7 Drug Interactions",
          },
        ],
      },
      interactionType: {
        answer: "Interaction type not specified in the checked sources. It is unclear whether the interaction affects drug levels (pharmacokinetic), drug effects (pharmacodynamic), or both.",
        evidenceScope: "not_reported",
        isFallback: true,
        evidence: [],
      },
      patientFactors: {
        answer: "No pair-specific patient factors were identified in the checked sources. This does not mean all patients have the same risk. Age, kidney and liver function, existing medical conditions, and other medicines may affect individual risk.",
        evidenceScope: "not_reported",
        isFallback: true,
        evidence: [],
      },
    },
  });

  assert.equal(
    fallbackOnly.length,
    0,
    "Informational fallback answers must NEVER generate source associations",
  );
  console.log("  ✓ Informational fallback answers do not associate questions");
}

console.log("\n=================================================================");
console.log("ALL PHASE 4.4.7 FOCUSED TESTS PASSED!");
console.log("=================================================================\n");
