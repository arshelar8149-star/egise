import assert from "node:assert/strict";
import fs from "node:fs";
import readline from "node:readline";
import zlib from "node:zlib";
import { performance, monitorEventLoopDelay } from "node:perf_hooks";
import express from "express";
import mongoose from "mongoose";
import { EJSON } from "bson";
import { DailyMedEvidenceModel } from "../models/dailyMedEvidence.js";
import interactionRouter, {
  clearDailyMedRawCache,
  clearDDInterQueryCache,
  fetchFreshDailyMedEvidence,
  getDailyMedRawCacheStats,
  MAX_DAILYMED_RAW_CACHE_ENTRIES,
  MAX_INTERACTION_INGREDIENT_PAIRS,
} from "../routes/interactionRoutes.js";
import {
  clearDailyMedSegmentationCache,
  getDailyMedSegmentationCacheStats,
} from "../services/evidenceCategoryEngine.js";
import {
  clearRxNormResolutionCache,
  loadAuiToCuiDictionaries,
} from "../services/rxNormResolutionService.js";
import { ALL_ANSWER_KEYS } from "../services/evidenceCategoryTypes.js";
import {
  DDINTER_B_INDEX_NAME,
  DDINTER_PAIR_INDEX_NAME,
  runDDInterNormalizedMigration,
} from "./migrateDDInterNormalizedFields.js";

const TEST_DB_NAME = "drug_interaction_p27d4_test";
const TEST_URI = `mongodb://127.0.0.1:27017/${TEST_DB_NAME}`;
const BACKUP_DIR = "E:\\EGISE Project Backup";
const TS = "20261219_154814";

const COLLECTIONS_TO_SEED = [
  { src: "drugs_staging", dest: "drugs" },
  { src: "rxnormingredients_staging", dest: "rxnormingredients" },
  { src: "rxnormdrugingredients_staging", dest: "rxnormdrugingredients" },
  { src: "dailymedevidence_staging", dest: "dailymedevidence" },
  { src: "ddinterinteractions", dest: "ddinterinteractions" },
  { src: "drugpairsummaries", dest: "drugpairsummaries" },
  { src: "clinicalinteractionexplanations", dest: "clinicalinteractionexplanations" },
];

const BENCH_NAMES = [
  "simvastatin", "amiodarone", "warfarin", "verapamil", "amlodipine",
  "aspirin", "clopidogrel", "metformin", "atorvastatin", "lisinopril",
  "digoxin", "furosemide", "hydrochlorothiazide", "glimepiride", "betamethasone",
  "carisoprodol", "mebendazole", "vitamin B12", "ibuprofen", "gemfibrozil",
];

async function seedCollection(
  db: mongoose.mongo.Db,
  srcName: string,
  destName: string,
): Promise<number> {
  const gzPath = `${BACKUP_DIR}\\${srcName}_backup_${TS}.ndjson.gz`;
  const idxPath = `${BACKUP_DIR}\\${srcName}_backup_${TS}.indexes.json`;
  const col = db.collection(destName);

  const rl = readline.createInterface({
    input: fs.createReadStream(gzPath).pipe(zlib.createGunzip()),
    crlfDelay: Infinity,
  });

  let batch: Record<string, unknown>[] = [];
  let count = 0;
  for await (const line of rl) {
    if (!line.trim()) continue;
    batch.push(EJSON.parse(line, { relaxed: true }) as Record<string, unknown>);
    if (batch.length >= 5000) {
      await col.insertMany(batch, { ordered: false });
      count += batch.length;
      batch = [];
    }
  }
  if (batch.length > 0) {
    await col.insertMany(batch, { ordered: false });
    count += batch.length;
  }

  const idxRaw = JSON.parse(fs.readFileSync(idxPath, "utf8")) as
    | Array<{ name: string; key: Record<string, number>; unique?: boolean; sparse?: boolean; weights?: Record<string, number> }>
    | { indexes: Array<{ name: string; key: Record<string, number>; unique?: boolean; sparse?: boolean; weights?: Record<string, number> }> };
  const idxList = Array.isArray(idxRaw) ? idxRaw : idxRaw.indexes;
  for (const idx of idxList) {
    if (idx.name === "_id_") continue;
    await col.createIndex(idx.key, {
      name: idx.name,
      ...(idx.unique ? { unique: true } : {}),
      ...(idx.sparse ? { sparse: true } : {}),
      ...(idx.weights ? { weights: idx.weights } : {}),
    });
  }
  return count;
}

async function runDailyMedCacheUnitTests(db: mongoose.mongo.Db): Promise<void> {
  clearDailyMedRawCache();
  const col = db.collection("dailymedevidence");
  const sampleMeta = await col
    .find({ ingredientName: "simvastatin" })
    .project({ ingredientRxNormCui: 1 })
    .limit(1)
    .toArray();
  assert.equal(sampleMeta.length, 1);
  const targetCui = String(sampleMeta[0].ingredientRxNormCui);

  // 1. Cold fetch
  const coldDocs = await fetchFreshDailyMedEvidence([targetCui]);
  assert.equal(coldDocs.length, 35);
  let stats = getDailyMedRawCacheStats();
  assert.equal(stats.misses, 35);
  assert.equal(stats.hits, 0);

  // 2. Warm fetch (0 misses, 35 hits)
  const warmDocs = await fetchFreshDailyMedEvidence([targetCui]);
  assert.equal(warmDocs.length, 35);
  stats = getDailyMedRawCacheStats();
  assert.equal(stats.misses, 35);
  assert.equal(stats.hits, 35);

  // 3. Single-doc update invalidates ONLY that 1 doc
  const oneDoc = warmDocs[0];
  const origUpdatedAt = oneDoc.updatedAt;
  await col.updateOne(
    { _id: oneDoc._id as mongoose.mongo.ObjectId },
    { $set: { updatedAt: new Date(Date.now() + 60_000) } },
  );
  const afterUpdateDocs = await fetchFreshDailyMedEvidence([targetCui]);
  assert.equal(afterUpdateDocs.length, 35);
  stats = getDailyMedRawCacheStats();
  assert.equal(stats.invalidations, 1);
  assert.equal(stats.misses, 36);
  assert.equal(stats.hits, 69);

  // Restore original updatedAt
  await col.updateOne(
    { _id: oneDoc._id as mongoose.mongo.ObjectId },
    { $set: { updatedAt: origUpdatedAt } },
  );

  // 4. Deletion removes doc immediately (never serves stale deleted doc)
  const deletedDoc = await col.findOne({ _id: oneDoc._id as mongoose.mongo.ObjectId });
  await col.deleteOne({ _id: oneDoc._id as mongoose.mongo.ObjectId });
  const afterDeleteDocs = await fetchFreshDailyMedEvidence([targetCui]);
  assert.equal(afterDeleteDocs.length, 34);
  assert.equal(
    afterDeleteDocs.some((d) => String(d._id) === String(oneDoc._id)),
    false,
  );
  if (deletedDoc) await col.insertOne(deletedDoc);

  // 5. LRU bound check (MAX_DAILYMED_RAW_CACHE_ENTRIES = 256)
  clearDailyMedRawCache();
  const origFind = DailyMedEvidenceModel.find.bind(DailyMedEvidenceModel);
  const fakeDocs = Array.from({ length: 270 }, (_, i) => ({
    _id: `fake-${i}`,
    ingredientRxNormCui: "FAKECUI",
    setId: `fake-set-${i}`,
    publishedDate: "2026-01-01",
    updatedAt: "2026-01-01T00:00:00.000Z",
    sections: [{ title: "T", text: "X" }],
  }));
  DailyMedEvidenceModel.find = ((query: Record<string, unknown>) => {
    const isMeta = "ingredientRxNormCui" in query;
    const rows = isMeta
      ? fakeDocs.map(({ sections: _s, ...m }) => m)
      : fakeDocs.filter((d) => ((query._id as { $in: string[] }).$in || []).includes(d._id));
    return {
      select: () => ({
        lean: async () => rows,
      }),
    };
  }) as unknown as typeof DailyMedEvidenceModel.find;
  try {
    await fetchFreshDailyMedEvidence(["FAKECUI"]);
    const lruStats = getDailyMedRawCacheStats();
    assert.equal(lruStats.size, MAX_DAILYMED_RAW_CACHE_ENTRIES);
    assert.equal(lruStats.evictions, 14);
  } finally {
    DailyMedEvidenceModel.find = origFind;
  }

  console.log("PASS [1/5] Metadata-validated DailyMed cache (cold/warm/invalidate/delete/LRU-256)");
}

async function run(): Promise<void> {
  assert.ok(
    TEST_URI.startsWith("mongodb://127.0.0.1:27017/") &&
      TEST_URI.includes(TEST_DB_NAME),
  );

  // Warm AUI dictionary before timing
  const tWarmAui = performance.now();
  loadAuiToCuiDictionaries();
  const warmAuiMs = performance.now() - tWarmAui;
  console.log(`STARTUP_AUI_WARM_MS=${warmAuiMs.toFixed(1)}`);

  await mongoose.connect(TEST_URI, {
    autoIndex: false,
    maxPoolSize: 8,
    serverSelectionTimeoutMS: 10_000,
  });

  const app = express();
  app.use(express.json({ limit: "100kb" }));
  app.use("/api/interactions", interactionRouter);
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", resolve));
  const port = (server.address() as { port: number }).port;
  const baseUrl = `http://127.0.0.1:${port}/api/interactions/check`;

  try {
    const db = mongoose.connection.db!;
    await db.dropDatabase();
    for (const item of COLLECTIONS_TO_SEED) {
      await seedCollection(db, item.src, item.dest);
    }

    // Apply DDInter normalized migration inside the ISOLATED test DB (mirrors post-27D-2 prod target)
    const migRes = await runDDInterNormalizedMigration({
      uri: TEST_URI,
      dbName: TEST_DB_NAME,
      apply: true,
      rollback: false,
      confirmProduction: false,
      batchSize: 5000,
    });
    assert.equal(migRes.missingNormalizedAfter, 0);
    assert.deepEqual(
      migRes.createdIndexes.sort(),
      [DDINTER_B_INDEX_NAME, DDINTER_PAIR_INDEX_NAME].sort(),
    );
    clearRxNormResolutionCache();
    clearDDInterQueryCache();

    // 1. Metadata-validated DailyMed cache unit tests
    await runDailyMedCacheUnitTests(db);

    // Pick 20 real Stage 3 SCDs matching BENCH_NAMES
    const picked: Array<{ rxNormCui: string; name: string }> = [];
    const seenDrug = new Set<string>();
    for (const ingName of BENCH_NAMES) {
      const m = await db.collection("rxnormdrugingredients").findOne({
        ingredientName: { $regex: `^${ingName}$`, $options: "i" },
        isActive: true,
      });
      if (m && !seenDrug.has(String(m.drugRxNormCui))) {
        seenDrug.add(String(m.drugRxNormCui));
        picked.push({ rxNormCui: String(m.drugRxNormCui), name: String(m.drugName) });
      }
    }
    assert.equal(picked.length, 20, `Expected 20 picked Stage 3 SCDs, got ${picked.length}`);

    const postJson = async (body: unknown) => {
      const resp = await fetch(baseUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const text = await resp.text();
      return { status: resp.status, bytes: Buffer.byteLength(text, "utf8"), json: JSON.parse(text) };
    };

    const runBench = async (n: number, label: string) => {
      const meds = picked.slice(0, n);
      const eld = monitorEventLoopDelay({ resolution: 10 });
      eld.enable();
      const cpuBefore = process.cpuUsage();
      const heapBefore = process.memoryUsage().heapUsed;
      const t0 = performance.now();

      const res = await postJson({
        rxNormCuis: meds.map((m) => m.rxNormCui),
        medications: meds.map((m) => ({
          rxNormCui: m.rxNormCui,
          identifierNamespace: "rxcui",
          identifierSource: "rxnorm_catalog",
          name: m.name,
          conceptType: "SCD",
        })),
      });

      const wallMs = performance.now() - t0;
      const cpuDelta = process.cpuUsage(cpuBefore);
      const heapAfter = process.memoryUsage().heapUsed;
      eld.disable();
      assert.equal(res.status, 200, `${label} failed with ${res.status}: ${JSON.stringify(res.json)}`);
      assert.equal(res.json.checkedPairs, (n * (n - 1)) / 2);

      // Verify exact Q1-Q9 structure and combined Q5 on every pair with an explanation
      for (const pr of res.json.pairResults) {
        if (pr.clinicalExplanation?.answers) {
          const keys = Object.keys(pr.clinicalExplanation.answers).sort();
          assert.deepEqual(keys, [...ALL_ANSWER_KEYS].sort());
          assert.equal("onset" in pr.clinicalExplanation.answers, false);
          assert.equal("drugLevelEffect" in pr.clinicalExplanation.answers, false);
        }
      }

      return {
        label,
        n,
        pairs: res.json.checkedPairs,
        wallMs: Number(wallMs.toFixed(1)),
        cpuUserMs: Number((cpuDelta.user / 1000).toFixed(1)),
        cpuSysMs: Number((cpuDelta.system / 1000).toFixed(1)),
        heapDeltaMB: Number(((heapAfter - heapBefore) / (1024 * 1024)).toFixed(2)),
        eldMaxMs: Number((eld.max / 1e6).toFixed(1)),
        respBytes: res.bytes,
        dmDocs: res.json.dailyMedEvidence.length,
        ddinterHits: res.json.ddinterInteractions.length,
        twosidesHits: res.json.interactions.length,
        json: res.json,
      };
    };

    // 2. Cold benchmarks (fresh caches)
    const coldResults = [];
    for (const n of [2, 5, 10, 15, 20]) {
      clearDailyMedRawCache();
      clearDailyMedSegmentationCache();
      clearDDInterQueryCache();
      clearRxNormResolutionCache();
      const r = await runBench(n, `COLD_N${n}`);
      const { json: _j, ...summary } = r;
      coldResults.push(summary);
    }

    // 3. Warm benchmarks (caches populated)
    const warmResults = [];
    let warmN20Json: Record<string, unknown> | null = null;
    for (const n of [2, 5, 10, 15, 20]) {
      const r = await runBench(n, `WARM_N${n}`);
      if (n === 20) warmN20Json = r.json;
      const { json: _j, ...summary } = r;
      warmResults.push(summary);
    }
    const rawCacheAfterWarm = getDailyMedRawCacheStats();
    const segCacheAfterWarm = getDailyMedSegmentationCacheStats();
    console.log("PASS [2/5] Cold & warm N2/N5/N10/N15/N20 HTTP benchmarks completed");
    console.log("COLD_BENCH=" + JSON.stringify(coldResults));
    console.log("WARM_BENCH=" + JSON.stringify(warmResults));
    console.log("CACHE_STATS_RAW=" + JSON.stringify(rawCacheAfterWarm));
    console.log("CACHE_STATS_SEG=" + JSON.stringify(segCacheAfterWarm));

    // 4. Verify core clinical benchmarks on N=20 response (simvastatin + amiodarone/warfarin/verapamil/amlodipine)
    assert.ok(warmN20Json);
    const pairResults = warmN20Json.pairResults as Array<{
      ddinterInteraction?: { drugA: string; drugB: string; level: string };
      interaction?: { firstRxNormCui: string; secondRxNormCui: string; eventCount: number };
      clinicalExplanation?: { answers: Record<string, { answer: string }> };
    }>;
    const simAmio = pairResults.find(
      (p) =>
        p.ddinterInteraction &&
        [p.ddinterInteraction.drugA.toLowerCase(), p.ddinterInteraction.drugB.toLowerCase()]
          .sort()
          .join("|") === "amiodarone|simvastatin",
    );
    assert.ok(simAmio, "simvastatin + amiodarone pair must exist");
    assert.equal(simAmio.ddinterInteraction?.level, "Major");
    assert.equal(simAmio.interaction?.eventCount, 1868);
    assert.equal(
      (simAmio.clinicalExplanation?.answers.symptomsAndEffects as { isFallback?: boolean } | undefined)?.isFallback,
      true,
    );
    assert.match(
      simAmio.clinicalExplanation?.answers.symptomsAndEffects.answer ?? "",
      /^Specific symptoms, effects, or warning signs for this pair were not described in the checked sources\./,
    );

    const simWarf = pairResults.find(
      (p) =>
        p.ddinterInteraction &&
        [p.ddinterInteraction.drugA.toLowerCase(), p.ddinterInteraction.drugB.toLowerCase()]
          .sort()
          .join("|") === "simvastatin|warfarin",
    );
    assert.ok(simWarf);
    assert.equal(simWarf.ddinterInteraction?.level, "Minor");
    assert.equal(simWarf.interaction?.eventCount, 3373);

    const simAmlo = pairResults.find(
      (p) =>
        p.ddinterInteraction &&
        [p.ddinterInteraction.drugA.toLowerCase(), p.ddinterInteraction.drugB.toLowerCase()]
          .sort()
          .join("|") === "amlodipine|simvastatin",
    );
    assert.ok(simAmlo);
    assert.equal(simAmlo.interaction, undefined);

    // 5. Combination-product expanded pair guard test:
    //    Pneumovax 23 (1658470, 23 ings) + Trophamine 10% (1189640, 22 ings) -> 506 pairs > 400!
    const extremeCombo = await postJson({
      rxNormCuis: ["1658470", "1189640"],
      medications: [
        { rxNormCui: "1658470", identifierNamespace: "rxcui", identifierSource: "rxnorm_catalog", conceptType: "SCD" },
        { rxNormCui: "1189640", identifierNamespace: "rxcui", identifierSource: "rxnorm_catalog", conceptType: "SCD" },
      ],
    });
    assert.equal(extremeCombo.status, 400);
    assert.equal(extremeCombo.json.code, "MAX_INGREDIENT_PAIRS_EXCEEDED");
    assert.equal(extremeCombo.json.maxIngredientPairs, MAX_INTERACTION_INGREDIENT_PAIRS);
    assert.ok(
      extremeCombo.json.expandedIngredientPairs > MAX_INTERACTION_INGREDIENT_PAIRS,
      `Expected > ${MAX_INTERACTION_INGREDIENT_PAIRS} expanded pairs, got ${extremeCombo.json.expandedIngredientPairs}`,
    );
    assert.ok(
      String(extremeCombo.json.message).includes("no pairs were skipped"),
      "Error message must explain honestly that no pairs were silently discarded",
    );

    // Valid realistic combo product (amoxicillin/clavulanate + ibuprofen) must succeed
    const comboHit = await db.collection("rxnormdrugingredients").aggregate([
      { $match: { isActive: true } },
      { $group: { _id: "$drugRxNormCui", ingCount: { $sum: 1 }, drugName: { $first: "$drugName" } } },
      { $match: { ingCount: 3 } },
      { $limit: 1 },
    ]).toArray();
    assert.equal(comboHit.length, 1);
    const validComboRes = await postJson({
      rxNormCuis: [String(comboHit[0]._id), picked[0].rxNormCui],
      medications: [
        { rxNormCui: String(comboHit[0]._id), identifierNamespace: "rxcui", identifierSource: "rxnorm_catalog", conceptType: "SCD" },
        { rxNormCui: picked[0].rxNormCui, identifierNamespace: "rxcui", identifierSource: "rxnorm_catalog", conceptType: "SCD" },
      ],
    });
    assert.equal(validComboRes.status, 200);
    assert.equal(validComboRes.json.checkedPairs, 1);
    assert.equal(validComboRes.json.pairResults[0].ingredientPairResults.length, 3);

    console.log("PASS [3/5] Core clinical benchmarks (DDInter, TWOSIDES, Q1-Q9, strict Q5) verified");
    console.log("PASS [4/5] Extreme combo guard (HTTP 400 MAX_INGREDIENT_PAIRS_EXCEEDED, no silent drops) & 3-ing combo PASS");
    console.log(`EXTREME_COMBO_GUARD=${JSON.stringify({ status: extremeCombo.status, expandedPairs: extremeCombo.json.expandedIngredientPairs, uniqueIngs: extremeCombo.json.uniqueIngredientCount })}`);

    // Confirm duplicate-ingredient + 17 collision protection intact (Gloperba 2180558 vs azelastine)
    const ambigRes = await postJson({
      rxNormCuis: ["2180558", picked[0].rxNormCui],
    });
    assert.equal(ambigRes.status, 200);
    assert.equal(ambigRes.json.mappingDiagnostics.ambiguousIdentifiers.length, 1);
    assert.equal(ambigRes.json.mappingDiagnostics.ambiguousIdentifiers[0].identifier, "2180558");
    console.log("PASS [5/5] Collision protection (2180558 unknown namespace) verified");
  } finally {
    server.close();
    await dbCleanupSafe();
  }
}

async function dbCleanupSafe(): Promise<void> {
  try {
    await mongoose.connection.db?.dropDatabase();
  } finally {
    await mongoose.disconnect();
  }
}

run()
  .then(() => {
    console.log("ALL PHASE 27D-4 TESTS PASSED");
    process.exit(0);
  })
  .catch((err) => {
    console.error("PHASE 27D-4 TEST FAILED:", err);
    process.exit(1);
  });
