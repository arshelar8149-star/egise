import assert from "node:assert/strict";
import {
  clearDailyMedSegmentationCache,
  computeDailyMedRecordFingerprint,
  extractEvidenceUnits,
  getDailyMedSegmentationCacheStats,
  textMentionsDrug,
} from "../services/evidenceCategoryEngine.js";
import {
  buildInteractionExplanation,
} from "../services/interactionExplanationService.js";
import { ALL_ANSWER_KEYS } from "../services/evidenceCategoryTypes.js";
import type { DailyMedRecord } from "../services/evidenceCategoryTypes.js";

function makeRecord(overrides: Partial<DailyMedRecord> = {}): DailyMedRecord {
  return {
    ingredientRxNormCui: "36567",
    ingredientName: "simvastatin",
    setId: "set-sim-1",
    labelTitle: "SIMVASTATIN tablet",
    publishedDate: "2026-01-15",
    source: {
      sourceName: "DailyMed",
      sourceUrl: "https://dailymed.nlm.nih.gov/dailymed/drugInfo.cfm?setid=set-sim-1",
      retrievedAt: new Date("2026-01-15T00:00:00Z"),
    },
    sections: [
      {
        title: "7 DRUG INTERACTIONS",
        text: "Concomitant use of simvastatin with amiodarone increases the risk of myopathy. Do not exceed simvastatin 20 mg daily with amiodarone.",
      },
      {
        title: "5 WARNINGS AND PRECAUTIONS",
        text: "General own-drug muscle warning: advise patients to promptly report any unexplained muscle pain, tenderness, or weakness.",
      },
    ],
    ...overrides,
  };
}

function testCacheHitMissAndShallowClone(): void {
  clearDailyMedSegmentationCache();
  const rec = makeRecord();

  const exp1 = buildInteractionExplanation("36567", "703", undefined, [rec], new Map([["36567", "simvastatin"], ["703", "amiodarone"]]));
  let stats = getDailyMedSegmentationCacheStats();
  assert.equal(stats.size, 1);
  assert.equal(stats.misses, 1);
  assert.equal(stats.hits, 0);
  assert.equal(stats.invalidations, 0);

  // Shallow clone (matches interactionRoutes.ts spreading behavior) with a different partner drug must HIT
  const shallowClone: DailyMedRecord = { ...rec };
  buildInteractionExplanation("36567", "11289", undefined, [shallowClone], new Map([["36567", "simvastatin"], ["11289", "warfarin"]]));
  stats = getDailyMedSegmentationCacheStats();
  assert.equal(stats.size, 1);
  assert.equal(stats.misses, 1);
  assert.equal(stats.hits, 1);
  assert.equal(stats.invalidations, 0);

  // Verify exact 9-key canonical structure and no legacy keys
  assert.deepEqual(Object.keys(exp1.answers).sort(), [...ALL_ANSWER_KEYS].sort());
  assert.equal(Object.keys(exp1.answers).length, 9);
  assert.equal("onset" in exp1.answers, false);
  assert.equal("drugLevelEffect" in exp1.answers, false);
  assert.equal("warningSymptoms" in exp1.answers, false);

  // General own-drug precaution without naming amiodarone must NOT leak into Q5
  assert.equal(exp1.answers.symptomsAndEffects.isFallback, true);
  assert.equal(exp1.answers.symptomsAndEffects.evidence.length, 0);
  assert.ok(exp1.answers.mainEffect.answer.includes("myopathy"));
  console.log("PASS [1/6] Cache hit/miss, shallow-clone reuse & strict Q1-Q9/Q5 pair filtering");
}

function testCacheInvalidationOnAnyChange(): void {
  clearDailyMedSegmentationCache();
  const base = makeRecord();
  const fpBase = computeDailyMedRecordFingerprint(base);
  extractEvidenceUnits([base], "simvastatin", "amiodarone");

  // Single-character section text mutation
  const textEdited = makeRecord({
    sections: [
      {
        title: "7 DRUG INTERACTIONS",
        text: "Concomitant use of simvastatin with verapamil increases the risk of rhabdomyolysis.",
      },
    ],
  });
  assert.notEqual(computeDailyMedRecordFingerprint(textEdited), fpBase);
  const resText = extractEvidenceUnits([textEdited], "simvastatin", "verapamil");
  assert.equal(resText.directUnits.length, 1);
  assert.ok(resText.directUnits[0].text.includes("rhabdomyolysis"));
  let stats = getDailyMedSegmentationCacheStats();
  assert.equal(stats.invalidations, 1);

  // Section title mutation
  const titleEdited = makeRecord({
    sections: [
      {
        title: "7.1 INTERACTION WITH VERAPAMIL",
        text: "Monitor patients closely for adverse effects.",
      },
    ],
  });
  extractEvidenceUnits([titleEdited], "simvastatin", "verapamil");
  stats = getDailyMedSegmentationCacheStats();
  assert.equal(stats.invalidations, 2);

  // publishedDate version change
  const dateEdited = makeRecord({ publishedDate: "2026-12-07" });
  const resDate = extractEvidenceUnits([dateEdited], "simvastatin", "amiodarone");
  assert.equal(resDate.directUnits[0].sourceVersion, "SPL 2026-12-07");
  stats = getDailyMedSegmentationCacheStats();
  assert.equal(stats.invalidations, 3);

  // source URL change
  const urlEdited = makeRecord({
    publishedDate: "2026-12-07",
    source: {
      sourceName: "DailyMed",
      sourceUrl: "https://example.org/updated",
      retrievedAt: new Date("2026-12-07T00:00:00Z"),
    },
  });
  const resUrl = extractEvidenceUnits([urlEdited], "simvastatin", "amiodarone");
  assert.equal(resUrl.directUnits[0].sourceUrl, "https://example.org/updated");
  stats = getDailyMedSegmentationCacheStats();
  assert.equal(stats.invalidations, 4);

  // ingredientName change
  const ingEdited = makeRecord({
    publishedDate: "2026-12-07",
    source: {
      sourceName: "DailyMed",
      sourceUrl: "https://example.org/updated",
      retrievedAt: new Date("2026-12-07T00:00:00Z"),
    },
    ingredientName: "simvastatin sodium",
  });
  extractEvidenceUnits([ingEdited], "simvastatin", "amiodarone");
  stats = getDailyMedSegmentationCacheStats();
  assert.equal(stats.invalidations, 5);

  console.log("PASS [2/6] Content/version/title/source/ingredient invalidation verified");
}

function testMultiIngredientSharedSetIdAndLruEviction(): void {
  clearDailyMedSegmentationCache();
  const sharedA = makeRecord({ ingredientRxNormCui: "100", ingredientName: "simvastatin", setId: "shared-set" });
  const sharedB = makeRecord({ ingredientRxNormCui: "200", ingredientName: "ezetimibe", setId: "shared-set" });

  extractEvidenceUnits([sharedA, sharedB], "simvastatin", "amiodarone");
  let stats = getDailyMedSegmentationCacheStats();
  assert.equal(stats.size, 2, "Shared setId across two ingredientRxNormCuis must stay distinct");
  assert.equal(stats.invalidations, 0);

  // Trigger bounded LRU eviction (>256 entries)
  clearDailyMedSegmentationCache();
  for (let i = 0; i < 270; i++) {
    extractEvidenceUnits(
      [makeRecord({ ingredientRxNormCui: `C${i}`, setId: `set-${i}` })],
      "simvastatin",
      "amiodarone",
    );
  }
  stats = getDailyMedSegmentationCacheStats();
  assert.equal(stats.size, stats.maxEntries);
  assert.equal(stats.size, 256);
  assert.equal(stats.evictions, 14);
  console.log("PASS [3/6] Multi-ingredient shared setId isolation & bounded LRU eviction (256 max) verified");
}

function testBackwardCompatibleExtractEvidenceUnits(): void {
  clearDailyMedSegmentationCache();
  const rec = makeRecord();
  const extracted = extractEvidenceUnits([rec], "simvastatin", "amiodarone");
  assert.ok(extracted.allUnits.length > extracted.directUnits.length);
  assert.ok(extracted.directUnits.every((u) => u.mentionsOtherDrug));
  assert.ok(extracted.allUnits.some((u) => !u.mentionsOtherDrug));
  console.log("PASS [4/6] extractEvidenceUnits() full backward compatibility verified");
}

function testCompiledDrugMatcherEquivalence(): void {
  clearDailyMedSegmentationCache();
  assert.equal(textMentionsDrug("Use with warfarin sodium tablets.", "warfarin"), true);
  assert.equal(textMentionsDrug("Vitamin  B12 deficiency", "vitamin B12"), true);
  assert.equal(textMentionsDrug("Avoid simvastatinase inhibitor", "simvastatin"), false);
  assert.equal(textMentionsDrug("Compound drug (alpha)+ tested", "drug (alpha)+"), false); // \b around '+'
  assert.equal(textMentionsDrug("No match here", "amiodarone"), false);
  assert.equal(textMentionsDrug("", "warfarin"), false);
  console.log("PASS [5/6] Precompiled drug matcher word-boundary & salt-normalization equivalence verified");
}

function testNoEvidenceFallbackAndClear(): void {
  clearDailyMedSegmentationCache();
  const exp = buildInteractionExplanation("111", "222", undefined, [], new Map([["111", "drugA"], ["222", "drugB"]]));
  for (const key of ALL_ANSWER_KEYS) {
    assert.equal(exp.answers[key].isFallback, true);
    assert.equal(exp.answers[key].evidenceScope, "not_reported");
    assert.equal(exp.answers[key].evidence.length, 0);
  }
  assert.equal(exp.evidenceSources.length, 0);
  clearDailyMedSegmentationCache();
  const stats = getDailyMedSegmentationCacheStats();
  assert.equal(stats.size, 0);
  assert.equal(stats.hits, 0);
  assert.equal(stats.misses, 0);
  assert.equal(stats.invalidations, 0);
  console.log("PASS [6/6] No-evidence fallback & cache reset verified");
}

testCacheHitMissAndShallowClone();
testCacheInvalidationOnAnyChange();
testMultiIngredientSharedSetIdAndLruEviction();
testBackwardCompatibleExtractEvidenceUnits();
testCompiledDrugMatcherEquivalence();
testNoEvidenceFallbackAndClear();
console.log("ALL PHASE 27D-3 CACHE & CORRECTNESS TESTS PASSED");
