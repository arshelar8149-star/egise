import assert from "node:assert/strict";
import { DailyMedEvidenceModel } from "../models/dailyMedEvidence.js";
import {
  clearDailyMedRawCache,
  estimateDailyMedRawDocBytes,
  fetchFreshDailyMedEvidence,
  getDailyMedRawCacheStats,
  MAX_DAILYMED_RAW_CACHE_BYTES,
  MAX_DAILYMED_RAW_CACHE_ENTRIES,
} from "../routes/interactionRoutes.js";
import {
  clearClassPhraseRegexCache,
  findMatchingClassTerm,
  getClassPhraseRegexCacheStats,
  MAX_CLASS_PHRASE_REGEX_CACHE_ENTRIES,
  type ClassMatchTerm,
} from "../services/evidenceClassMatcher.js";

type MockDoc = {
  _id: string;
  ingredientRxNormCui: string;
  ingredientName: string;
  setId: string;
  labelTitle: string;
  publishedDate: string;
  sections: Array<{ title: string; text: string }>;
  source: { sourceName: string };
  updatedAt: Date;
};

function makeDoc(idx: number, textBytes = 256): MockDoc {
  return {
    _id: `dm-${idx}`,
    ingredientRxNormCui: `cui-${idx}`,
    ingredientName: `ingredient-${idx}`,
    setId: `set-${idx}`,
    labelTitle: `Label ${idx}`,
    publishedDate: "2026-12-01",
    sections: [
      {
        title: "Drug Interactions",
        text: "x".repeat(Math.max(1, textBytes)),
      },
    ],
    source: { sourceName: "DailyMed" },
    updatedAt: new Date("2026-12-01T00:00:00.000Z"),
  };
}

function makeMockFind(store: Map<string, MockDoc>, stats: { payloadFetches: number }) {
  return function mockFind(query: Record<string, unknown>) {
    const isIdQuery = "_id" in query;
    const keys = isIdQuery
      ? ((query._id as { $in: string[] }).$in ?? [])
      : ((query.ingredientRxNormCui as { $in: string[] }).$in ?? []);
    if (isIdQuery) {
      stats.payloadFetches++;
    }
    return {
      select: (proj: string) => ({
        lean: async () => {
          const rows = isIdQuery
            ? keys.map((k) => store.get(k)).filter((d): d is MockDoc => Boolean(d))
            : [...store.values()].filter((d) => keys.includes(d.ingredientRxNormCui));
          if (proj.includes("sections")) {
            return rows;
          }
          return rows.map(({ _id, ingredientRxNormCui, setId, publishedDate, updatedAt }) => ({
            _id,
            ingredientRxNormCui,
            setId,
            publishedDate,
            updatedAt,
          }));
        },
      }),
    };
  };
}

async function runTests(): Promise<void> {
  console.log("=== Batch 2: Cache Memory Bounds & LRU Eviction Tests ===");

  const originalFind = DailyMedEvidenceModel.find;
  const store = new Map<string, MockDoc>();
  const mockStats = { payloadFetches: 0 };

  try {
    (DailyMedEvidenceModel as unknown as Record<string, unknown>).find = makeMockFind(
      store,
      mockStats,
    );

    // 1. Reuse & version invalidation
    clearDailyMedRawCache();
    store.clear();
    mockStats.payloadFetches = 0;

    const d1 = makeDoc(1, 2048);
    store.set(d1._id, d1);

    const first = await fetchFreshDailyMedEvidence([d1.ingredientRxNormCui]);
    assert.equal(first.length, 1);
    assert.equal(mockStats.payloadFetches, 1);
    let dmStats = getDailyMedRawCacheStats();
    assert.equal(dmStats.size, 1);
    assert.equal(dmStats.misses, 1);
    assert.equal(dmStats.hits, 0);
    assert.equal(dmStats.estimatedBytes, estimateDailyMedRawDocBytes(d1));

    const second = await fetchFreshDailyMedEvidence([d1.ingredientRxNormCui]);
    assert.equal(second.length, 1);
    assert.equal(mockStats.payloadFetches, 1, "Warm cache hit must skip full payload fetch");
    dmStats = getDailyMedRawCacheStats();
    assert.equal(dmStats.hits, 1);

    // Version update invalidates old entry and updates byte accounting cleanly
    const d1Updated = {
      ...d1,
      updatedAt: new Date("2026-12-15T00:00:00.000Z"),
      sections: [{ title: "Drug Interactions", text: "y".repeat(2048) }],
    };
    store.set(d1._id, d1Updated);
    const third = await fetchFreshDailyMedEvidence([d1.ingredientRxNormCui]);
    assert.equal(third.length, 1);
    assert.equal(mockStats.payloadFetches, 2);
    dmStats = getDailyMedRawCacheStats();
    assert.equal(dmStats.size, 1);
    assert.equal(dmStats.invalidations, 1);
    assert.equal(dmStats.estimatedBytes, estimateDailyMedRawDocBytes(d1Updated));
    console.log("  ✓ Test 1 Passed: dailyMedRawCache reuse, invalidation, and byte tracking accurate.");

    // 2. Entry-count LRU bound
    clearDailyMedRawCache();
    store.clear();
    mockStats.payloadFetches = 0;

    const totalDocs = MAX_DAILYMED_RAW_CACHE_ENTRIES + 20;
    for (let i = 0; i < totalDocs; i++) {
      const doc = makeDoc(i, 512);
      store.set(doc._id, doc);
      await fetchFreshDailyMedEvidence([doc.ingredientRxNormCui]);
    }
    dmStats = getDailyMedRawCacheStats();
    assert.equal(dmStats.size, MAX_DAILYMED_RAW_CACHE_ENTRIES);
    assert.equal(dmStats.evictions, 20);
    assert.ok(dmStats.estimatedBytes <= MAX_DAILYMED_RAW_CACHE_BYTES);

    // Oldest doc (0) should have been evicted -> miss; newest doc should hit
    const hitsBefore = dmStats.hits;
    const missesBefore = dmStats.misses;
    await fetchFreshDailyMedEvidence([`cui-${totalDocs - 1}`]);
    assert.equal(getDailyMedRawCacheStats().hits, hitsBefore + 1, "Newest entry must remain cached");
    await fetchFreshDailyMedEvidence(["cui-0"]);
    assert.equal(getDailyMedRawCacheStats().misses, missesBefore + 1, "Oldest entry must be evicted");
    console.log(`  ✓ Test 2 Passed: dailyMedRawCache bounded to ${MAX_DAILYMED_RAW_CACHE_ENTRIES} entries with LRU eviction.`);

    // 3. Byte-budget LRU bound & oversized outlier skip
    clearDailyMedRawCache();
    store.clear();
    mockStats.payloadFetches = 0;

    // Each doc ~2 MiB UTF-16 estimate (1,048,576 chars)
    const largeDocs = 8; // ~16 MiB total > 12 MiB cap
    for (let i = 0; i < largeDocs; i++) {
      const doc = makeDoc(100 + i, 2 * 1024 * 1024);
      store.set(doc._id, doc);
      await fetchFreshDailyMedEvidence([doc.ingredientRxNormCui]);
    }
    dmStats = getDailyMedRawCacheStats();
    assert.ok(
      dmStats.estimatedBytes <= MAX_DAILYMED_RAW_CACHE_BYTES,
      `Estimated bytes (${dmStats.estimatedBytes}) must not exceed cap (${MAX_DAILYMED_RAW_CACHE_BYTES})`,
    );
    assert.ok(dmStats.size < largeDocs, "Byte budget must evict older large docs");
    assert.ok(dmStats.evictions > 0);

    // Pathological single doc > 12 MiB is returned without flushing warm entries
    const sizeBeforeOutlier = dmStats.size;
    const outlier = makeDoc(999, MAX_DAILYMED_RAW_CACHE_BYTES + 4096);
    store.set(outlier._id, outlier);
    const outlierResult = await fetchFreshDailyMedEvidence([outlier.ingredientRxNormCui]);
    assert.equal(outlierResult.length, 1, "Oversized document must still be returned to caller");
    assert.equal(
      getDailyMedRawCacheStats().size,
      sizeBeforeOutlier,
      "Oversized document must not be cached or wipe existing warm entries",
    );
    // 3b. Verify ASCII vs multi-byte non-ASCII UTF-8 byte estimation accuracy
    const asciiDoc = makeDoc(701, 1000);
    const nonAsciiDoc: MockDoc = {
      ...makeDoc(702, 1),
      sections: [{ title: "Drug Interactions", text: "µg ≥ 100 💊".repeat(100) }],
    };
    const asciiEst = estimateDailyMedRawDocBytes(asciiDoc);
    const nonAsciiEst = estimateDailyMedRawDocBytes(nonAsciiDoc);
    const expectedNonAsciiDiff =
      Buffer.byteLength(nonAsciiDoc.sections[0].text, "utf8") -
      Buffer.byteLength(asciiDoc.sections[0].text, "utf8");
    assert.equal(
      nonAsciiEst - asciiEst,
      expectedNonAsciiDiff,
      "Estimator must count exact UTF-8 bytes for multi-byte non-ASCII characters",
    );
    assert.ok(
      Buffer.byteLength(nonAsciiDoc.sections[0].text, "utf8") >
        nonAsciiDoc.sections[0].text.length,
      "Non-ASCII fixture must contain multi-byte UTF-8 characters",
    );
    console.log(
      `  ✓ Test 3 Passed: dailyMedRawCache UTF-8 byte cap (${MAX_DAILYMED_RAW_CACHE_BYTES} bytes), ASCII/non-ASCII accuracy, and oversized doc guard enforced.`,
    );

    // 4. classPhraseRegexCache bounded LRU & correctness
    clearClassPhraseRegexCache();
    const totalTerms = MAX_CLASS_PHRASE_REGEX_CACHE_ENTRIES + 88;
    const terms: ClassMatchTerm[] = Array.from({ length: totalTerms }, (_, i) => ({
      phrase: `sample class term ${i}`,
      displayClassName: `Sample Class Term ${i}`,
      classType: "EPC",
      sourceName: "FDASPL",
    }));

    for (let i = 0; i < totalTerms; i++) {
      const hit = findMatchingClassTerm(`mentions sample class term ${i} interaction`, [terms[i]]);
      assert.equal(hit?.phrase, terms[i].phrase);
    }

    let clsStats = getClassPhraseRegexCacheStats();
    assert.equal(clsStats.size, MAX_CLASS_PHRASE_REGEX_CACHE_ENTRIES);
    assert.equal(clsStats.misses, totalTerms);
    assert.equal(clsStats.evictions, 88);

    // Warm MRU hit increases hits without evicting
    const hitWarm = findMatchingClassTerm(
      `mentions sample class term ${totalTerms - 1} interaction`,
      [terms[totalTerms - 1]],
    );
    assert.equal(hitWarm?.phrase, terms[totalTerms - 1].phrase);
    clsStats = getClassPhraseRegexCacheStats();
    assert.equal(clsStats.hits, 1);
    assert.equal(clsStats.size, MAX_CLASS_PHRASE_REGEX_CACHE_ENTRIES);

    // Evicted oldest phrase misses and evicts next oldest
    const hitOldest = findMatchingClassTerm("mentions sample class term 0 interaction", [terms[0]]);
    assert.equal(hitOldest?.phrase, terms[0].phrase);
    clsStats = getClassPhraseRegexCacheStats();
    assert.equal(clsStats.misses, totalTerms + 1);
    assert.equal(clsStats.evictions, 89);
    assert.equal(clsStats.size, MAX_CLASS_PHRASE_REGEX_CACHE_ENTRIES);

    // Hyphenated and word-boundary matching preserved (without altering existing matching semantics)
    const hyphenTerm: ClassMatchTerm = {
      phrase: "beta-blocker",
      displayClassName: "Beta-Blocker",
      classType: "EPC",
      sourceName: "FDASPL",
    };
    assert.equal(
      findMatchingClassTerm("concurrent beta-blocker therapy", [hyphenTerm])?.phrase,
      "beta-blocker",
    );
    assert.equal(
      findMatchingClassTerm("alphabeta-blockers", [hyphenTerm]),
      undefined,
      "Word boundary protection must remain intact",
    );
    console.log(
      `  ✓ Test 4 Passed: classPhraseRegexCache bounded to ${MAX_CLASS_PHRASE_REGEX_CACHE_ENTRIES} entries with LRU eviction and boundary matching intact.`,
    );
  } finally {
    (DailyMedEvidenceModel as unknown as Record<string, unknown>).find = originalFind;
    clearDailyMedRawCache();
    clearClassPhraseRegexCache();
  }

  console.log("\nALL CACHE MEMORY BOUND TESTS PASSED!");
}

runTests().catch((err) => {
  console.error("Cache memory bound test failed:", err);
  process.exit(1);
});
