import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";
import zlib from "node:zlib";
import { performance } from "node:perf_hooks";
import mongoose from "mongoose";
import { EJSON } from "bson";
import { DDInterInteractionModel } from "../models/ddinterInteraction.js";
import {
  clearDDInterQueryCache,
  fetchBatchedDDInterInteractions,
  getDDInterActiveNormalizedNames,
  getDDInterQueryCapabilities,
  normalizeName,
  sortPair,
  type CandidateNamePair,
} from "../routes/interactionRoutes.js";
import {
  assertProductionWriteAuthorized,
  DDINTER_B_INDEX_NAME,
  DDINTER_COLLECTION,
  DDINTER_PAIR_INDEX_NAME,
  parseDDInterMigrationArgs,
  runDDInterNormalizedMigration,
} from "./migrateDDInterNormalizedFields.js";

const TEST_URI =
  process.env.TEST_MONGO_URI ??
  "mongodb://127.0.0.1:27017/drug_interaction_ddinter_test";
const TEST_DB_NAME = "drug_interaction_ddinter_test";
const BACKUP_GZ =
  "E:\\EGISE Project Backup\\ddinterinteractions_backup_20261219_154814.ndjson.gz";
const BACKUP_IDX =
  "E:\\EGISE Project Backup\\ddinterinteractions_backup_20261219_154814.indexes.json";

const BENCH_NAMES = [
  "simvastatin", "amiodarone", "warfarin", "verapamil", "gemfibrozil",
  "amlodipine", "metformin", "ibuprofen", "aspirin", "lisinopril",
  "atorvastatin", "omeprazole", "clopidogrel", "metoprolol", "losartan",
  "furosemide", "levothyroxine", "azithromycin", "ciprofloxacin", "prednisone",
];

function makePairs(names: string[]): CandidateNamePair[] {
  const pairs: CandidateNamePair[] = [];
  for (let i = 0; i < names.length; i++) {
    for (let j = i + 1; j < names.length; j++) {
      pairs.push({
        firstName: names[i],
        secondName: names[j],
        firstCanonicalRxNormCui: `9000${i}`,
        secondCanonicalRxNormCui: `9000${j}`,
      });
    }
  }
  return pairs;
}

function sortedIds(docs: Array<{ _id: unknown }>): string[] {
  return docs.map((d) => String(d._id)).sort();
}

function testSafetyGuards(): void {
  const def = parseDDInterMigrationArgs([]);
  assert.equal(def.apply, false, "Default must be dry-run");
  assert.equal(def.rollback, false);
  assert.equal(def.confirmProduction, false);

  assert.throws(
    () => parseDDInterMigrationArgs(["--batch-size", "0"]),
    /Invalid --batch-size/,
  );
  assert.throws(
    () => parseDDInterMigrationArgs(["--unknown-flag"]),
    /Unsupported argument/,
  );

  // Production write safety gate checks
  assert.doesNotThrow(() =>
    assertProductionWriteAuthorized("drug_interaction_platform", {
      apply: false,
      confirmProduction: false,
    }, {}),
  );
  assert.throws(
    () =>
      assertProductionWriteAuthorized("drug_interaction_platform", {
        apply: true,
        confirmProduction: false,
      }, {}),
    /Refusing to write to production/,
  );
  assert.throws(
    () =>
      assertProductionWriteAuthorized("drug_interaction_platform", {
        apply: true,
        confirmProduction: true,
      }, {}),
    /RUN_PRODUCTION_MIGRATION=true/,
  );
  assert.doesNotThrow(() =>
    assertProductionWriteAuthorized("drug_interaction_platform", {
      apply: true,
      confirmProduction: true,
    }, { RUN_PRODUCTION_MIGRATION: "true" }),
  );
  assert.doesNotThrow(() =>
    assertProductionWriteAuthorized(TEST_DB_NAME, {
      apply: true,
      confirmProduction: false,
    }, {}),
  );
  console.log("PASS [1/8] CLI & production write safety guards");
}

async function seedIsolatedDatabase(): Promise<number> {
  if (!fs.existsSync(BACKUP_GZ) || !fs.existsSync(BACKUP_IDX)) {
    throw new Error(`Missing verified backup files at ${BACKUP_GZ}`);
  }
  assert.ok(
    TEST_URI.startsWith("mongodb://127.0.0.1:27017/") &&
      TEST_URI.includes(TEST_DB_NAME),
    "Refusing to run test against non-isolated MongoDB URI",
  );

  const db = mongoose.connection.db!;
  assert.equal(db.databaseName, TEST_DB_NAME);
  await db.dropDatabase();

  const col = db.collection(DDINTER_COLLECTION);
  const gunzip = zlib.createGunzip();
  const rl = readline.createInterface({
    input: fs.createReadStream(BACKUP_GZ).pipe(gunzip),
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

  const idxRaw = JSON.parse(fs.readFileSync(BACKUP_IDX, "utf8")) as
    | Array<{ name: string; key: Record<string, number>; unique?: boolean; sparse?: boolean }>
    | { indexes: Array<{ name: string; key: Record<string, number>; unique?: boolean; sparse?: boolean }> };
  const idxList = Array.isArray(idxRaw) ? idxRaw : idxRaw.indexes;
  for (const idx of idxList) {
    if (idx.name === "_id_") continue;
    await col.createIndex(idx.key, {
      name: idx.name,
      ...(idx.unique ? { unique: true } : {}),
      ...(idx.sparse ? { sparse: true } : {}),
    });
  }

  console.log(`PASS [2/8] Seeded isolated ${TEST_DB_NAME}.${DDINTER_COLLECTION} (${count} docs, ${idxList.length} original indexes)`);
  return count;
}

async function run(): Promise<void> {
  testSafetyGuards();

  await mongoose.connect(TEST_URI, {
    maxPoolSize: 5,
    autoIndex: false, // Test explicit index creation via migration script
    serverSelectionTimeoutMS: 10_000,
  });

  try {
    const db = mongoose.connection.db!;
    const col = db.collection(DDINTER_COLLECTION);
    const totalSeeded = await seedIsolatedDatabase();
    assert.equal(totalSeeded, 159_645);

    // 3. Unmigrated fallback verification + baseline timings
    clearDDInterQueryCache();
    const unmigCaps = await getDDInterQueryCapabilities();
    assert.equal(unmigCaps.hasNormalizedFields, false);
    assert.equal(unmigCaps.hasNormalizedIndex, false);
    assert.equal(unmigCaps.hasPopulatedCuis, false);

    const legacyResultsByN = new Map<number, string[]>();
    const beforeTimings: Array<{ n: number; pairs: number; ms: number; hits: number }> = [];
    for (const n of [2, 5, 10, 15, 20]) {
      const pairs = makePairs(BENCH_NAMES.slice(0, n));
      const t0 = performance.now();
      const res = await fetchBatchedDDInterInteractions(pairs, unmigCaps);
      const ms = performance.now() - t0;
      legacyResultsByN.set(n, sortedIds(res));
      beforeTimings.push({ n, pairs: pairs.length, ms: Number(ms.toFixed(1)), hits: res.length });
    }

    const legacyNameSetT0 = performance.now();
    const legacyNameSet = await getDDInterActiveNormalizedNames(unmigCaps);
    const legacyNameSetMs = performance.now() - legacyNameSetT0;
    assert.equal(legacyNameSet.size, 1944);
    console.log(`PASS [3/8] Unmigrated regex fallback + cached name set (${legacyNameSet.size} names, ${legacyNameSetMs.toFixed(1)}ms)`);

    // 4. Migration dry-run (0 writes)
    const dryRes = await runDDInterNormalizedMigration({
      uri: TEST_URI,
      dbName: TEST_DB_NAME,
      apply: false,
      rollback: false,
      confirmProduction: false,
      batchSize: 2000,
    });
    assert.equal(dryRes.mode, "dry-run");
    assert.equal(dryRes.toUpdate, 159_645);
    assert.equal(dryRes.updatedCount, 0);
    assert.equal(dryRes.createdIndexes.length, 0);
    assert.equal(dryRes.auditBefore.rawNameCollisions.length, 0);
    assert.equal(dryRes.auditBefore.pairCollisions, 0);
    assert.equal(dryRes.auditBefore.severityConflicts, 0);
    assert.equal(dryRes.auditBefore.multiIdCollisions.length, 1);
    assert.equal(await col.countDocuments({ drugANormalized: { $exists: true } }), 0);
    console.log("PASS [4/8] Migration dry-run verified (0 writes, 0 normalization collisions, 1 pre-existing CSV quote id-collision noted)");

    // 5. Migration --apply + idempotency + explain check
    const applyRes = await runDDInterNormalizedMigration({
      uri: TEST_URI,
      dbName: TEST_DB_NAME,
      apply: true,
      rollback: false,
      confirmProduction: false,
      batchSize: 2000,
    });
    assert.equal(applyRes.updatedCount, 159_645);
    assert.deepEqual(
      applyRes.createdIndexes.sort(),
      [DDINTER_B_INDEX_NAME, DDINTER_PAIR_INDEX_NAME].sort(),
    );
    assert.equal(applyRes.missingNormalizedAfter, 0);
    assert.notEqual(applyRes.explainStageAfter, "COLLSCAN");
    assert.ok(
      (applyRes.explainKeysExaminedAfter ?? Infinity) < 100,
      `Expected tiny keysExamined, got ${applyRes.explainKeysExaminedAfter}`,
    );

    const idempRes = await runDDInterNormalizedMigration({
      uri: TEST_URI,
      dbName: TEST_DB_NAME,
      apply: true,
      rollback: false,
      confirmProduction: false,
      batchSize: 2000,
    });
    assert.equal(idempRes.toUpdate, 0);
    assert.equal(idempRes.updatedCount, 0);
    assert.equal(idempRes.createdIndexes.length, 0);

    // Verify exact severity distribution preserved
    assert.deepEqual(applyRes.auditBefore.levels, {
      Moderate: 95946,
      Major: 26677,
      Minor: 6793,
      Unknown: 30229,
    });
    console.log(
      `PASS [5/8] Migration applied & idempotent (explain stage=${applyRes.explainStageAfter}, docs=${applyRes.explainDocsExaminedAfter}, keys=${applyRes.explainKeysExaminedAfter})`,
    );

    // 6. Half-migrated guard test (must fall back safely if 1 doc is missing normalized field)
    const sampleDoc = await col.findOne({ isActive: true });
    assert.ok(sampleDoc);
    await col.updateOne({ _id: sampleDoc._id }, { $unset: { drugANormalized: "" } });
    clearDDInterQueryCache();
    const halfCaps = await getDDInterQueryCapabilities();
    assert.equal(halfCaps.hasNormalizedFields, false, "Half-migrated DB must fall back to regex");
    await col.updateOne(
      { _id: sampleDoc._id },
      { $set: { drugANormalized: normalizeName(String(sampleDoc.drugA)) } },
    );
    clearDDInterQueryCache();
    const migCaps = await getDDInterQueryCapabilities();
    assert.equal(migCaps.hasNormalizedFields, true);
    assert.equal(migCaps.hasNormalizedIndex, true);
    assert.equal(migCaps.hasPopulatedCuis, false);
    console.log("PASS [6/8] Half-migrated safety guard verified (auto-fallback triggered, then fast path enabled)");

    // 7. Full equivalence + bidirectional + whitespace/case + combo stress benchmark
    const afterTimings: Array<{ n: number; pairs: number; ms: number; hits: number }> = [];
    for (const n of [2, 5, 10, 15, 20]) {
      const pairs = makePairs(BENCH_NAMES.slice(0, n));
      const t0 = performance.now();
      const res = await fetchBatchedDDInterInteractions(pairs, migCaps);
      const ms = performance.now() - t0;
      assert.deepEqual(
        sortedIds(res),
        legacyResultsByN.get(n),
        `Result mismatch for N=${n} between legacy regex and indexed equality!`,
      );
      afterTimings.push({ n, pairs: pairs.length, ms: Number(ms.toFixed(1)), hits: res.length });
    }

    // Bidirectional, whitespace, casing, dedupe, self-pair, and CSV-quote collision edge cases
    const edgeForward = await fetchBatchedDDInterInteractions(
      [
        { firstName: "  SiMvAsTaTiN  ", secondName: "AMIODARONE" },
        { firstName: "simvastatin", secondName: "  amiodarone " }, // duplicate
        { firstName: "simvastatin", secondName: "simvastatin" }, // self-pair
      ],
      migCaps,
    );
    const edgeReverse = await fetchBatchedDDInterInteractions(
      [{ firstName: "amiodarone", secondName: "simvastatin" }],
      migCaps,
    );
    assert.equal(edgeForward.length, 1);
    assert.equal(edgeForward[0].level, "Major");
    assert.deepEqual(sortedIds(edgeForward), sortedIds(edgeReverse));

    // Pre-existing quote artifact check
    const sodiumResLegacy = await fetchBatchedDDInterInteractions(
      [{ firstName: '"Sodium phosphate', secondName: "warfarin" }],
      unmigCaps,
    );
    const sodiumResIndexed = await fetchBatchedDDInterInteractions(
      [{ firstName: '"sodium phosphate', secondName: "  WARFARIN " }],
      migCaps,
    );
    assert.deepEqual(sortedIds(sodiumResIndexed), sortedIds(sodiumResLegacy));

    // Cached name set check (second call is pure memory O(1))
    const nameSetLoadT0 = performance.now();
    const migratedNameSet = await getDDInterActiveNormalizedNames(migCaps);
    const nameSetLoadMs = performance.now() - nameSetLoadT0;
    const lookupT0 = performance.now();
    for (const nm of [...BENCH_NAMES, "nonexistent_drug_xyz"]) {
      migratedNameSet.has(normalizeName(nm));
    }
    const lookup21Ms = performance.now() - lookupT0;
    assert.equal(migratedNameSet.size, 1944);
    assert.equal(migratedNameSet.has("simvastatin"), true);
    assert.equal(migratedNameSet.has("nonexistent_drug_xyz"), false);

    // 506-pair combo stress test (23 + 22 distinct ingredients)
    const comboA = BENCH_NAMES.slice(0, 20).concat(["digoxin", "diltiazem", "spironolactone"]);
    const comboB = [
      "hydrochlorothiazide", "gabapentin", "sertraline", "fluoxetine", "escitalopram",
      "alprazolam", "tramadol", "oxycodone", "morphine", "acetaminophen",
      "naproxen", "diclofenac", "celecoxib", "ketoconazole", "itraconazole",
      "erythromycin", "clarithromycin", "rifampin", "phenytoin", "carbamazepine",
      "fluconazole", "cyclosporine",
    ];
    const comboPairs: CandidateNamePair[] = [];
    for (const a of comboA) {
      for (const b of comboB) {
        comboPairs.push({ firstName: a, secondName: b });
      }
    }
    assert.equal(comboPairs.length, 506);
    const tCombo0 = performance.now();
    const comboRes = await fetchBatchedDDInterInteractions(comboPairs, migCaps);
    const comboMs = performance.now() - tCombo0;

    // Explain 25-pair indexed chunk
    const p25 = makePairs(BENCH_NAMES.slice(0, 8)).slice(0, 25);
    const ex25 = await col
      .find({
        isActive: true,
        $or: p25.flatMap((p) => {
          const [a, b] = sortPair(normalizeName(p.firstName), normalizeName(p.secondName));
          return [
            { drugANormalized: a, drugBNormalized: b },
            { drugANormalized: b, drugBNormalized: a },
          ];
        }),
      })
      .explain("executionStats");

    // Verify dead CUI branch is omitted when hasPopulatedCuis === false
    let capturedQuery: Record<string, unknown> | null = null;
    const origFind = DDInterInteractionModel.find.bind(DDInterInteractionModel);
    DDInterInteractionModel.find = ((filter: Record<string, unknown>) => {
      capturedQuery = filter;
      return origFind(filter);
    }) as typeof DDInterInteractionModel.find;
    try {
      await fetchBatchedDDInterInteractions(
        [{ firstName: "simvastatin", secondName: "amiodarone", firstCanonicalRxNormCui: "36567", secondCanonicalRxNormCui: "703" }],
        migCaps,
      );
      const qStr = JSON.stringify(capturedQuery);
      assert.equal(qStr.includes("firstDrugRxNormCui"), false, "Dead CUI branch must be omitted when unpopulated");
      assert.equal(qStr.includes("$regex"), false, "Regex must not be used on migrated DB");

      await fetchBatchedDDInterInteractions(
        [{ firstName: "simvastatin", secondName: "amiodarone", firstCanonicalRxNormCui: "36567", secondCanonicalRxNormCui: "703" }],
        { ...migCaps, hasPopulatedCuis: true },
      );
      const qStrCui = JSON.stringify(capturedQuery);
      assert.equal(qStrCui.includes("firstDrugRxNormCui"), true, "CUI branch must be kept when CUIs exist");
    } finally {
      DDInterInteractionModel.find = origFind;
    }

    console.log(
      `PASS [7/8] 100% equivalence, edge cases, dead-CUI gating & benchmarks verified (25-pair explain: stage=${ex25.queryPlanner?.winningPlan?.stage}, docs=${ex25.executionStats?.totalDocsExamined}, keys=${ex25.executionStats?.totalKeysExamined}, ms=${ex25.executionStats?.executionTimeMillis})`,
    );
    console.log(`BENCH_BEFORE_REGEX=${JSON.stringify(beforeTimings)}`);
    console.log(`BENCH_AFTER_INDEXED=${JSON.stringify(afterTimings)}`);
    console.log(`BENCH_COMBO_506_INDEXED=${JSON.stringify({ pairs: 506, ms: Number(comboMs.toFixed(1)), hits: comboRes.length })}`);
    console.log(`BENCH_NAMESET=${JSON.stringify({ coldDistinctNormalizedMs: Number(nameSetLoadMs.toFixed(1)), lookup21InMemMs: Number(lookup21Ms.toFixed(3)) })}`);

    // 8. Rollback dry-run + apply verification
    const rbDry = await runDDInterNormalizedMigration({
      uri: TEST_URI,
      dbName: TEST_DB_NAME,
      apply: false,
      rollback: true,
      confirmProduction: false,
      batchSize: 2000,
    });
    assert.equal(rbDry.mode, "rollback-dry-run");
    assert.equal(rbDry.droppedIndexes.length, 0);
    assert.equal(await col.countDocuments({ drugANormalized: { $exists: true } }), 159_645);

    const rbApply = await runDDInterNormalizedMigration({
      uri: TEST_URI,
      dbName: TEST_DB_NAME,
      apply: true,
      rollback: true,
      confirmProduction: false,
      batchSize: 2000,
    });
    assert.equal(rbApply.unsetCount, 159_645);
    assert.deepEqual(
      rbApply.droppedIndexes.sort(),
      [DDINTER_B_INDEX_NAME, DDINTER_PAIR_INDEX_NAME].sort(),
    );
    assert.equal(await col.countDocuments(), 159_645);
    assert.equal(await col.countDocuments({ drugANormalized: { $exists: true } }), 0);
    assert.equal((await col.listIndexes().toArray()).length, 9);
    console.log("PASS [8/8] Rollback dry-run & apply restored exact 159,645 docs & 9 original indexes");
  } finally {
    await mongoose.connection.db?.dropDatabase().catch(() => undefined);
    await mongoose.disconnect();
  }
}

run()
  .then(() => {
    console.log("ALL PHASE 27D-2 TESTS PASSED");
    process.exit(0);
  })
  .catch((err) => {
    console.error("PHASE 27D-2 TEST FAILED:", err);
    process.exit(1);
  });
