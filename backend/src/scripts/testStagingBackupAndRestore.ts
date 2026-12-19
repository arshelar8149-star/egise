import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import zlib from "node:zlib";
import mongoose from "mongoose";
import {
  ALL_BACKUP_COLLECTIONS,
  MIGRATION_COLLECTIONS,
  STAGING_MIGRATION_COLLECTIONS,
  REPRESENTATIVE_VECTORS,
  checkSourceCollectionsExist,
  computeFileSha256,
  parseArgs,
  resolveBackupTargetCollections,
  resolveCreateIndexKeySpec,
  runMigrationBackup,
  verifyGzipArchiveIntegrity,
  type BackupCollectionName,
  type BackupOptions,
  type BackupRecoveryManifest,
} from "./backupMigrationCollections.js";
import {
  findArchiveFiles,
  parseRestoreArgs,
  runMigrationRestore,
  validateArchiveChecksum,
  validateIsolatedTestTarget,
} from "./restoreMigrationCollections.js";

function getNestedValue(doc: Record<string, any>, fieldPath: string): unknown {
  const parts = fieldPath.split(".");
  let current: any = doc;
  for (const part of parts) {
    if (current == null || typeof current !== "object") {
      return undefined;
    }
    current = current[part];
  }
  return current;
}

function matchesSimpleCondition(doc: Record<string, any>, key: string, expected: unknown): boolean {
  if (key === "$or" && Array.isArray(expected)) {
    return expected.some((branch) => matchesFilter(doc, branch as Record<string, unknown>));
  }
  if (key === "$and" && Array.isArray(expected)) {
    return expected.every((branch) => matchesFilter(doc, branch as Record<string, unknown>));
  }
  if (key === "$text" && expected !== null && typeof expected === "object") {
    const search = String((expected as Record<string, unknown>).$search ?? "").toLowerCase().trim();
    if (!search) return false;
    const textBlob = JSON.stringify(doc).toLowerCase();
    return search.split(/\s+/).some((token) => textBlob.includes(token));
  }
  const actual = getNestedValue(doc, key);
  if (expected instanceof RegExp) {
    return Array.isArray(actual)
      ? actual.some((item) => typeof item === "string" && expected.test(item))
      : typeof actual === "string" && expected.test(actual);
  }
  if (expected !== null && typeof expected === "object" && !Array.isArray(expected)) {
    const ops = expected as Record<string, unknown>;
    if ("$regex" in ops) {
      const pattern = ops.$regex instanceof RegExp
        ? ops.$regex
        : new RegExp(String(ops.$regex), typeof ops.$options === "string" ? ops.$options : undefined);
      return Array.isArray(actual)
        ? actual.some((item) => typeof item === "string" && pattern.test(item))
        : typeof actual === "string" && pattern.test(actual);
    }
    if ("$in" in ops && Array.isArray(ops.$in)) {
      return Array.isArray(actual)
        ? actual.some((item) => ops.$in && (ops.$in as unknown[]).includes(item))
        : (ops.$in as unknown[]).includes(actual);
    }
    if ("$exists" in ops) {
      return ops.$exists ? actual !== undefined : actual === undefined;
    }
  }
  if (Array.isArray(actual)) {
    return actual.includes(expected);
  }
  return actual === expected;
}

function matchesFilter(doc: Record<string, any>, filter?: Record<string, unknown>): boolean {
  if (!filter || Object.keys(filter).length === 0) {
    return true;
  }
  return Object.entries(filter).every(([key, value]) => matchesSimpleCondition(doc, key, value));
}

function cloneJsonSafe<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

interface MockCollectionOptions {
  docs?: Array<Record<string, any>>;
  indexes?: Array<Record<string, any>>;
}

function createMockCollection(name: string, options: MockCollectionOptions = {}) {
  const docs: Array<Record<string, any>> = (options.docs ?? []).map((d) => cloneJsonSafe(d));
  const indexes: Array<Record<string, any>> = (
    options.indexes ?? [{ v: 2, key: { _id: 1 }, name: "_id_" }]
  ).map((idx) => cloneJsonSafe(idx));

  return {
    name,
    collectionName: name,
    countDocuments: async (filter?: Record<string, unknown>) =>
      docs.filter((d) => matchesFilter(d, filter)).length,
    indexes: async () => indexes.map((idx) => cloneJsonSafe(idx)),
    listIndexes: () => ({
      toArray: async () => indexes.map((idx) => cloneJsonSafe(idx)),
    }),
    find: (filter?: Record<string, unknown>) => {
      let result = docs.filter((d) => matchesFilter(d, filter)).map((d) => cloneJsonSafe(d));
      const cursor = {
        sort: (sortSpec: Record<string, 1 | -1>) => {
          const [[sortField, dir] = ["_id", 1]] = Object.entries(sortSpec);
          result = [...result].sort((a, b) => {
            const va = String(getNestedValue(a, sortField) ?? "");
            const vb = String(getNestedValue(b, sortField) ?? "");
            return dir === -1 ? vb.localeCompare(va) : va.localeCompare(vb);
          });
          return cursor;
        },
        limit: (n: number) => {
          result = result.slice(0, n);
          return cursor;
        },
        batchSize: (_n: number) => cursor,
        toArray: async () => result.map((d) => cloneJsonSafe(d)),
        async *[Symbol.asyncIterator]() {
          for (const item of result) {
            yield cloneJsonSafe(item);
          }
        },
      };
      return cursor;
    },
    findOne: async (filter?: Record<string, unknown>) => {
      const found = docs.find((d) => matchesFilter(d, filter));
      return found ? cloneJsonSafe(found) : null;
    },
    insertMany: async (batch: Array<Record<string, any>>) => {
      for (const item of batch) {
        docs.push(cloneJsonSafe(item));
      }
      return { insertedCount: batch.length };
    },
    createIndex: async (keySpec: Record<string, unknown>, idxOpts: Record<string, unknown> = {}) => {
      const hasText = Object.values(keySpec).some((val) => val === "text");
      let storedKey = cloneJsonSafe(keySpec);
      const storedSpec: Record<string, any> = {
        v: 2,
        ...cloneJsonSafe(idxOpts),
        key: storedKey,
      };
      if (hasText) {
        storedKey = { _fts: "text", _ftsx: 1 };
        storedSpec.key = storedKey;
        if (!storedSpec.weights) {
          const derivedWeights: Record<string, number> = {};
          for (const [k, v] of Object.entries(keySpec)) {
            if (v === "text") {
              derivedWeights[k] = 1;
            }
          }
          storedSpec.weights = derivedWeights;
        }
      }
      if (!storedSpec.name) {
        storedSpec.name = Object.entries(keySpec)
          .map(([k, v]) => `${k}_${v}`)
          .join("_");
      }
      const existingIdx = indexes.findIndex((i) => i.name === storedSpec.name);
      if (existingIdx >= 0) {
        indexes[existingIdx] = storedSpec;
      } else {
        indexes.push(storedSpec);
      }
      return storedSpec.name as string;
    },
    drop: async () => {
      docs.length = 0;
      indexes.splice(0, indexes.length, { v: 2, key: { _id: 1 }, name: "_id_" });
      return true;
    },
    _docs: docs,
    _indexes: indexes,
  };
}

function createMockDb(initialCollections: Record<string, ReturnType<typeof createMockCollection>>) {
  const collections: Record<string, ReturnType<typeof createMockCollection>> = {
    ...initialCollections,
  };

  return {
    listCollections: () => ({
      toArray: async () => Object.keys(collections).map((name) => ({ name })),
    }),
    collection: (name: string) => {
      if (!collections[name]) {
        collections[name] = createMockCollection(name);
      }
      return collections[name];
    },
    dropCollection: async (name: string) => {
      delete collections[name];
      return true;
    },
    _collections: collections,
  };
}

function buildSampleStagingAndProdCollections() {
  const drugsIndexes = [
    { v: 2, key: { _id: 1 }, name: "_id_" },
    { v: 2, key: { rxNormCui: 1 }, name: "rxNormCui_1", unique: true, sparse: true },
    { v: 2, key: { rxAui: 1 }, name: "rxAui_1", sparse: true },
    { v: 2, key: { normalizedName: 1 }, name: "normalizedName_1" },
    { v: 2, key: { brandNames: 1 }, name: "brandNames_1" },
    { v: 2, key: { "brandProducts.normalizedBrandName": 1 }, name: "brandProducts.normalizedBrandName_1" },
    { v: 2, key: { "brandProducts.sbdRxNormCui": 1 }, name: "brandProducts.sbdRxNormCui_1" },
    {
      v: 2,
      key: { _fts: "text", _ftsx: 1 },
      name: "displayName_text_genericName_text_synonyms_text",
      weights: { displayName: 1, genericName: 1, synonyms: 1 },
      default_language: "english",
      language_override: "language",
      textIndexVersion: 3,
    },
  ];

  const ingredientIndexes = [
    { v: 2, key: { _id: 1 }, name: "_id_" },
    { v: 2, key: { rxNormCui: 1 }, name: "rxNormCui_1", unique: true },
    { v: 2, key: { rxAui: 1 }, name: "rxAui_1", sparse: true },
    { v: 2, key: { normalizedName: 1 }, name: "normalizedName_1" },
  ];

  const bridgeIndexes = [
    { v: 2, key: { _id: 1 }, name: "_id_" },
    { v: 2, key: { drugRxNormCui: 1, ingredientRxNormCui: 1 }, name: "drugRxNormCui_1_ingredientRxNormCui_1", unique: true },
    { v: 2, key: { drugRxNormCui: 1 }, name: "drugRxNormCui_1" },
    { v: 2, key: { ingredientRxNormCui: 1 }, name: "ingredientRxNormCui_1" },
    { v: 2, key: { drugRxAui: 1 }, name: "drugRxAui_1" },
    { v: 2, key: { ingredientRxAui: 1 }, name: "ingredientRxAui_1" },
    { v: 2, key: { drugRxAui: 1, isActive: 1 }, name: "drugRxAui_1_isActive_1" },
    { v: 2, key: { ingredientRxAui: 1, isActive: 1 }, name: "ingredientRxAui_1_isActive_1" },
  ];

  const dailyMedIndexes = [
    { v: 2, key: { _id: 1 }, name: "_id_" },
    { v: 2, key: { ingredientRxNormCui: 1 }, name: "ingredientRxNormCui_1" },
  ];

  const sampleDrugDocs = [
    {
      _id: "drug_stage3_simvastatin",
      rxNormCui: "198211",
      rxAui: "12323821",
      displayName: "simvastatin 40 MG Oral Tablet",
      genericName: "simvastatin",
      normalizedName: "simvastatin 40 mg oral tablet",
      brandNames: ["Zocor"],
      brandProducts: [
        {
          brandName: "Zocor",
          normalizedBrandName: "zocor",
          sbdRxNormCui: "198212",
          sbdName: "simvastatin 40 MG Oral Tablet [Zocor]",
        },
      ],
      sourceVersion: "2026-08-03",
    },
    {
      _id: "drug_stage0_legacy",
      rxNormCui: "12323821",
      rxAui: "12323821",
      displayName: "Legacy Stage 0 RxAUI Drug",
      genericName: "legacy drug",
      normalizedName: "legacy stage 0 rxaui drug",
      brandNames: [],
    },
  ];

  const sampleIngredientDocs = [
    {
      _id: "in_stage3_simvastatin",
      rxNormCui: "36567",
      rxAui: "12250576",
      ingredientName: "simvastatin",
      normalizedName: "simvastatin",
      sourceVersion: "2026-08-03",
    },
  ];

  const sampleBridgeDocs = [
    {
      _id: "bridge_stage3_simvastatin",
      drugRxNormCui: "198211",
      ingredientRxNormCui: "36567",
      drugName: "simvastatin 40 MG Oral Tablet",
      ingredientName: "simvastatin",
      drugRxAui: "12323821",
      ingredientRxAui: "12250576",
      mappingMethod: "rxnrel_precise_or_has_ingredient",
      isActive: true,
    },
  ];

  const sampleDailyMedDocs = [
    {
      _id: "dm_simvastatin",
      ingredientRxNormCui: "36567",
      ingredientName: "simvastatin",
      setId: "sample-set-id-simvastatin",
      title: "ZOCOR (simvastatin) tablet",
    },
  ];

  return {
    drugs: createMockCollection("drugs", { docs: sampleDrugDocs, indexes: drugsIndexes }),
    rxnormingredients: createMockCollection("rxnormingredients", { docs: sampleIngredientDocs, indexes: ingredientIndexes }),
    rxnormdrugingredients: createMockCollection("rxnormdrugingredients", { docs: sampleBridgeDocs, indexes: bridgeIndexes }),
    dailymedevidence: createMockCollection("dailymedevidence", { docs: sampleDailyMedDocs, indexes: dailyMedIndexes }),
    drugs_staging: createMockCollection("drugs_staging", { docs: sampleDrugDocs, indexes: drugsIndexes }),
    rxnormingredients_staging: createMockCollection("rxnormingredients_staging", {
      docs: sampleIngredientDocs,
      indexes: ingredientIndexes,
    }),
    rxnormdrugingredients_staging: createMockCollection("rxnormdrugingredients_staging", {
      docs: sampleBridgeDocs,
      indexes: bridgeIndexes,
    }),
    dailymedevidence_staging: createMockCollection("dailymedevidence_staging", {
      docs: sampleDailyMedDocs,
      indexes: dailyMedIndexes,
    }),
  };
}

async function runTests(): Promise<void> {
  assert.equal(
    mongoose.connection.readyState,
    0,
    "Tests must start with disconnected mongoose state (no Atlas connection).",
  );

  console.info("==================================================================");
  console.info("AEGIS PHASE 3: STAGING BACKUP & RESTORE TEST SUITE");
  console.info("==================================================================");

  // 1. Scope & CLI flag parsing
  console.info("\n[Test 1] Scope selection and conflicting flag guards...");
  {
    const defaultBackupOpts = parseArgs([]);
    assert.equal(defaultBackupOpts.scope, "production");
    assert.equal(defaultBackupOpts.isDryRun, true);
    assert.equal(defaultBackupOpts.confirmBackup, false);
    assert.deepStrictEqual(
      resolveBackupTargetCollections(defaultBackupOpts).collections,
      [...MIGRATION_COLLECTIONS],
    );

    const stagingBackupOpts = parseArgs(["--staging"]);
    assert.equal(stagingBackupOpts.scope, "staging");
    assert.deepStrictEqual(
      resolveBackupTargetCollections(stagingBackupOpts).collections,
      [...STAGING_MIGRATION_COLLECTIONS],
    );
    assert.deepStrictEqual(
      resolveBackupTargetCollections({ stagingOnly: true }).collections,
      [...STAGING_MIGRATION_COLLECTIONS],
    );

    const includeStagingOpts = parseArgs(["--include-staging"]);
    assert.equal(includeStagingOpts.scope, "all");
    assert.deepStrictEqual(
      resolveBackupTargetCollections(includeStagingOpts).collections,
      [...ALL_BACKUP_COLLECTIONS],
    );
    assert.deepStrictEqual(
      resolveBackupTargetCollections({ includeStaging: true }).collections,
      [...ALL_BACKUP_COLLECTIONS],
    );

    const scopeArgOpts = parseArgs(["--scope", "staging"]);
    assert.equal(scopeArgOpts.scope, "staging");

    assert.throws(() => parseArgs(["--staging", "--include-staging"]), /Conflicting/i);
    assert.throws(() => parseArgs(["--staging", "--production"]), /Conflicting/i);
    assert.throws(() => parseArgs(["--scope", "all", "--staging"]), /Conflicting/i);
    assert.throws(() => parseArgs(["--scope", "invalid"]), /Invalid --scope/i);

    const defaultRestore = parseRestoreArgs([]);
    assert.equal(defaultRestore.scope, "production");
    assert.equal(defaultRestore.isDryRun, true);
    assert.equal(defaultRestore.targetUri, "");

    const stagingRestore = parseRestoreArgs(["--staging", "--target-uri", "mongodb://127.0.0.1:27017/restore_test"]);
    assert.equal(stagingRestore.scope, "staging");
    assert.throws(() => parseRestoreArgs(["--staging", "--all"]), /Conflicting/i);

    // Verify CLI subprocess rejects conflicting arguments cleanly without connecting to MongoDB
    const backendDir = path.resolve(import.meta.dirname, "../..");
    const tsxCli = path.join(backendDir, "node_modules", "tsx", "dist", "cli.mjs");
    const conflictRun = spawnSync(
      process.execPath,
      [tsxCli, "src/scripts/backupMigrationCollections.ts", "--staging", "--production"],
      { cwd: backendDir, encoding: "utf8" },
    );
    assert.notEqual(conflictRun.status, 0, "Subprocess must exit non-zero on conflicting scope flags.");
    assert.match(conflictRun.stderr + conflictRun.stdout, /Conflicting/i);
    console.info("  ✓ Test 1 Passed: Scope defaults, options, and CLI conflict rejection verified.");
  }

  // 2. Dry-run mode creates 0 backup collections and 0 files for staging and all scopes
  console.info("\n[Test 2] Dry-run enforcement for --staging and --include-staging...");
  {
    const mockDb = createMockDb(buildSampleStagingAndProdCollections());
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "egise_staging_dryrun_"));
    try {
      const stagingDry = await runMigrationBackup(
        {
          isDryRun: true,
          confirmBackup: false,
          timestamp: "20261213_100000",
          exportColdStorage: true,
          coldStorageDir: tempDir,
          scope: "staging",
          stagingOnly: true,
        },
        mockDb as any,
      );
      assert.equal(stagingDry.length, 4);
      assert.ok(stagingDry.every((s) => STAGING_MIGRATION_COLLECTIONS.includes(s.sourceCollection as any)));
      assert.equal(Object.keys(mockDb._collections).length, 8, "Dry-run must not create in-cluster backup collections.");
      assert.equal(fs.readdirSync(tempDir).length, 0, "Dry-run must not write cold storage files.");

      const allDry = await runMigrationBackup(
        {
          isDryRun: true,
          confirmBackup: false,
          timestamp: "20261213_100001",
          exportColdStorage: true,
          coldStorageDir: tempDir,
          scope: "all",
          includeStaging: true,
        },
        mockDb as any,
      );
      assert.equal(allDry.length, 8);
      assert.equal(Object.keys(mockDb._collections).length, 8);
      assert.equal(fs.readdirSync(tempDir).length, 0);
      console.info("  ✓ Test 2 Passed: Dry-run makes zero database or filesystem writes.");
    } finally {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  }

  // 3. Text index key spec translator + full staging backup (in-cluster + cold storage + metadata + manifest)
  console.info("\n[Test 3] Full staging backup, text index conversion, checksums, and recovery metadata...");
  {
    const translated = resolveCreateIndexKeySpec({
      key: { _fts: "text", _ftsx: 1 },
      weights: { displayName: 1, genericName: 1, synonyms: 1 },
    });
    assert.deepStrictEqual(translated, { displayName: "text", genericName: "text", synonyms: "text" });
    assert.deepStrictEqual(
      resolveCreateIndexKeySpec({ key: { rxNormCui: 1 } }),
      { rxNormCui: 1 },
    );

    const mockDb = createMockDb(buildSampleStagingAndProdCollections());
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "egise_staging_exec_"));
    const timestamp = "20261213_110000";
    try {
      const summaries = await runMigrationBackup(
        {
          isDryRun: false,
          confirmBackup: true,
          timestamp,
          exportColdStorage: true,
          coldStorageDir: tempDir,
          scope: "staging",
          stagingOnly: true,
        },
        mockDb as any,
      );

      assert.equal(summaries.length, 4);
      for (const coll of STAGING_MIGRATION_COLLECTIONS) {
        const expectedBackupColl = `${coll}_backup_${timestamp}`;
        assert.ok(mockDb._collections[expectedBackupColl], `Missing in-cluster staging backup ${expectedBackupColl}`);

        const ndjsonGz = path.join(tempDir, `${coll}_backup_${timestamp}.ndjson.gz`);
        const shaFile = `${ndjsonGz}.sha256`;
        const idxFile = path.join(tempDir, `${coll}_backup_${timestamp}.indexes.json`);

        assert.ok(fs.existsSync(ndjsonGz), `Missing ${ndjsonGz}`);
        assert.ok(fs.existsSync(shaFile), `Missing ${shaFile}`);
        assert.ok(fs.existsSync(idxFile), `Missing ${idxFile}`);

        const expectedSha = await computeFileSha256(ndjsonGz);
        const shaLine = fs.readFileSync(shaFile, "utf8").trim();
        assert.ok(shaLine.startsWith(expectedSha), "Checksum file must contain matching SHA-256.");
        await verifyGzipArchiveIntegrity(ndjsonGz, summaries.find((s) => s.sourceCollection === coll)!.sourceCount);

        const idxMetadata = JSON.parse(fs.readFileSync(idxFile, "utf8"));
        assert.equal(idxMetadata.collectionRole, "staging");
        assert.equal(idxMetadata.backupScope, "staging");
        assert.equal(idxMetadata.timestamp, timestamp);
        assert.equal(idxMetadata.archiveSha256, expectedSha);
        assert.equal(idxMetadata.representativeCheckPassed, true);
        assert.equal(idxMetadata.documentCount, mockDb._collections[coll]._docs.length);
        assert.equal(idxMetadata.indexCount, mockDb._collections[coll]._indexes.length);
      }

      // Ensure production backup collections were NOT created
      for (const prodColl of MIGRATION_COLLECTIONS) {
        assert.equal(
          mockDb._collections[`${prodColl}_backup_${timestamp}`],
          undefined,
          `Production backup must not be created during --staging backup (${prodColl})`,
        );
      }

      const manifestPath = path.join(tempDir, `backup_manifest_staging_${timestamp}.json`);
      assert.ok(fs.existsSync(manifestPath), "Staging backup manifest must be written.");
      const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8")) as BackupRecoveryManifest;
      assert.equal(manifest.scope, "staging");
      assert.equal(manifest.timestamp, timestamp);
      assert.equal(manifest.collections.length, 4);
      assert.ok(manifest.collections.every((c) => c.collectionRole === "staging" && c.archiveSha256.length === 64));

      // Verify staging archive lookup is completely disjoint from production prefix lookup
      assert.throws(() => findArchiveFiles(tempDir, "drugs", timestamp), /\[ARCHIVE NOT FOUND\]/);
      assert.ok(findArchiveFiles(tempDir, "drugs_staging", timestamp));

      console.info("  ✓ Test 3 Passed: Staging backup exports documents, checksums, indexes, and recovery manifest.");
    } finally {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  }

  // 4. Combined --include-staging backup exports all 8 collections without prefix collisions
  console.info("\n[Test 4] Combined production + staging backup (--include-staging)...");
  {
    const mockDb = createMockDb(buildSampleStagingAndProdCollections());
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "egise_all_exec_"));
    const timestamp = "20261213_120000";
    try {
      const summaries = await runMigrationBackup(
        {
          isDryRun: false,
          confirmBackup: true,
          timestamp,
          exportColdStorage: true,
          coldStorageDir: tempDir,
          scope: "all",
          includeStaging: true,
        },
        mockDb as any,
      );
      assert.equal(summaries.length, 8);
      for (const coll of ALL_BACKUP_COLLECTIONS) {
        assert.ok(mockDb._collections[`${coll}_backup_${timestamp}`], `Missing combined backup ${coll}`);
        assert.ok(findArchiveFiles(tempDir, coll as BackupCollectionName, timestamp), `Missing archive files for ${coll}`);
      }
      const allManifestPath = path.join(tempDir, `backup_manifest_all_${timestamp}.json`);
      assert.ok(fs.existsSync(allManifestPath));
      const allManifest = JSON.parse(fs.readFileSync(allManifestPath, "utf8")) as BackupRecoveryManifest;
      assert.equal(allManifest.scope, "all");
      assert.equal(allManifest.collections.length, 8);
      console.info("  ✓ Test 4 Passed: Combined backup backs up all 8 collections cleanly without collisions.");
    } finally {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  }

  // 5. Collision & missing-source protection for staging collections
  console.info("\n[Test 5] Collision protections and missing-source fail-fast for staging...");
  {
    const completeStaging = new Set<string>(STAGING_MIGRATION_COLLECTIONS);
    assert.doesNotThrow(() => checkSourceCollectionsExist(completeStaging, STAGING_MIGRATION_COLLECTIONS));

    const missingBridge = new Set<string>(["drugs_staging", "rxnormingredients_staging", "dailymedevidence_staging"]);
    assert.throws(
      () => checkSourceCollectionsExist(missingBridge, STAGING_MIGRATION_COLLECTIONS),
      /\[MISSING SOURCE ERROR\].*rxnormdrugingredients_staging/s,
    );

    const mockWithCollision = createMockDb({
      ...buildSampleStagingAndProdCollections(),
      drugs_staging_backup_20261213_130000: createMockCollection("drugs_staging_backup_20261213_130000"),
    });
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "egise_staging_collision_"));
    try {
      await assert.rejects(
        () =>
          runMigrationBackup(
            {
              isDryRun: true,
              confirmBackup: false,
              timestamp: "20261213_130000",
              exportColdStorage: false,
              coldStorageDir: tempDir,
              scope: "staging",
              stagingOnly: true,
            },
            mockWithCollision as any,
          ),
        /\[COLLISION ERROR\].*drugs_staging_backup_20261213_130000/s,
      );

      // Cold storage manifest/file collision check
      const cleanMock = createMockDb(buildSampleStagingAndProdCollections());
      fs.writeFileSync(path.join(tempDir, "backup_manifest_staging_20261213_130001.json"), "{}");
      await assert.rejects(
        () =>
          runMigrationBackup(
            {
              isDryRun: false,
              confirmBackup: true,
              timestamp: "20261213_130001",
              exportColdStorage: true,
              coldStorageDir: tempDir,
              scope: "staging",
              stagingOnly: true,
            },
            cleanMock as any,
          ),
        /\[COLLISION ERROR\].*backup_manifest_staging_20261213_130001\.json/s,
      );
      console.info("  ✓ Test 5 Passed: Missing staging collection and in-cluster/cold-storage collisions fail fast.");
    } finally {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  }

  // 6. Isolated restore round-trip + checksum/metadata tamper detection + Atlas URI blocking
  console.info("\n[Test 6] Staging restore recovery, sandbox URI isolation, and tamper detection...");
  {
    assert.equal(
      validateIsolatedTestTarget("mongodb+srv://cluster0.example.mongodb.net/drug_interaction_restore_test").isIsolated,
      false,
    );
    assert.equal(
      validateIsolatedTestTarget("mongodb://127.0.0.1:27017/drug_interaction_platform").isIsolated,
      false,
    );
    assert.equal(
      validateIsolatedTestTarget(
        "mongodb://127.0.0.1:27017/drug_interaction_restore_test",
        "mongodb://127.0.0.1:27017/drug_interaction_restore_test",
      ).isIsolated,
      false,
    );
    assert.equal(
      validateIsolatedTestTarget("mongodb://127.0.0.1:27017/drug_interaction_restore_test").isIsolated,
      true,
    );

    const sourceDb = createMockDb(buildSampleStagingAndProdCollections());
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "egise_staging_restore_"));
    const timestamp = "20261213_140000";
    try {
      await runMigrationBackup(
        {
          isDryRun: false,
          confirmBackup: true,
          timestamp,
          exportColdStorage: true,
          coldStorageDir: tempDir,
          scope: "staging",
          stagingOnly: true,
        },
        sourceDb as any,
      );

      // 6a. Successful round-trip restore into isolated test DB
      const sandboxDb = createMockDb({});
      const restoreSummaries = await runMigrationRestore(
        {
          targetUri: "mongodb://127.0.0.1:27017/drug_interaction_restore_test",
          confirmIsolatedTestTarget: true,
          archiveDir: tempDir,
          timestamp,
          isDryRun: false,
          cleanTestCollections: true,
          scope: "staging",
          stagingOnly: true,
        },
        sandboxDb as any,
      );

      assert.equal(restoreSummaries.length, 4);
      for (const s of restoreSummaries) {
        assert.ok(STAGING_MIGRATION_COLLECTIONS.includes(s.collection as any));
        assert.equal(s.checksumVerified, true, `${s.collection} checksum must pass`);
        assert.equal(s.indicesVerified, true, `${s.collection} indexes must pass`);
        assert.equal(s.representativeCheckPassed, true, `${s.collection} rep doc must pass`);
        assert.equal(s.queriesVerified, true, `${s.collection} operational queries must pass`);
        assert.equal(
          sandboxDb._collections[s.collection]._docs.length,
          sourceDb._collections[s.collection]._docs.length,
        );
      }

      // Confirm text index key translation + weights survived restore
      const restoredDrugIndexes = sandboxDb._collections.drugs_staging._indexes;
      const restoredTextIdx = restoredDrugIndexes.find((i) => i.name === "displayName_text_genericName_text_synonyms_text");
      assert.ok(restoredTextIdx, "Text index must exist on restored drugs_staging");
      assert.deepStrictEqual(restoredTextIdx.weights, { displayName: 1, genericName: 1, synonyms: 1 });

      // Confirm no prod collections created in sandbox
      for (const prodColl of MIGRATION_COLLECTIONS) {
        assert.equal(sandboxDb._collections[prodColl], undefined);
      }

      // Confirm restore collision error if target exists and cleanTestCollections=false
      await assert.rejects(
        () =>
          runMigrationRestore(
            {
              targetUri: "mongodb://127.0.0.1:27017/drug_interaction_restore_test",
              confirmIsolatedTestTarget: true,
              archiveDir: tempDir,
              timestamp,
              isDryRun: false,
              cleanTestCollections: false,
              scope: "staging",
              stagingOnly: true,
            },
            sandboxDb as any,
          ),
        /\[TARGET COLLISION ERROR\]/,
      );

      // 6b. Checksum tamper rejection
      const archivePath = path.join(tempDir, `drugs_staging_backup_${timestamp}.ndjson.gz`);
      const shaPath = `${archivePath}.sha256`;
      const originalShaContent = fs.readFileSync(shaPath, "utf8");
      fs.writeFileSync(shaPath, `${"f".repeat(64)}  ${path.basename(archivePath)}\n`);
      await assert.rejects(
        () => validateArchiveChecksum(archivePath, shaPath),
        /\[CHECKSUM FAILURE\]/,
      );
      fs.writeFileSync(shaPath, originalShaContent);

      // 6c. .indexes.json metadata archiveSha256 mismatch rejection
      const idxPath = path.join(tempDir, `drugs_staging_backup_${timestamp}.indexes.json`);
      const originalIdxJson = fs.readFileSync(idxPath, "utf8");
      const tamperedIdx = JSON.parse(originalIdxJson);
      tamperedIdx.archiveSha256 = "0".repeat(64);
      fs.writeFileSync(idxPath, JSON.stringify(tamperedIdx, null, 2));
      await assert.rejects(
        () =>
          runMigrationRestore(
            {
              targetUri: "mongodb://127.0.0.1:27017/drug_interaction_restore_test",
              confirmIsolatedTestTarget: true,
              archiveDir: tempDir,
              timestamp,
              isDryRun: false,
              cleanTestCollections: true,
              scope: "staging",
              stagingOnly: true,
            },
            createMockDb({}) as any,
          ),
        /\[METADATA MISMATCH ERROR\].*SHA-256 mismatch/i,
      );
      fs.writeFileSync(idxPath, originalIdxJson);

      // 6d. Recovery manifest archiveSha256 mismatch rejection
      const manifestPath = path.join(tempDir, `backup_manifest_staging_${timestamp}.json`);
      const tamperedManifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
      tamperedManifest.collections[0].archiveSha256 = "1".repeat(64);
      fs.writeFileSync(manifestPath, JSON.stringify(tamperedManifest, null, 2));
      await assert.rejects(
        () =>
          runMigrationRestore(
            {
              targetUri: "mongodb://127.0.0.1:27017/drug_interaction_restore_test",
              confirmIsolatedTestTarget: true,
              archiveDir: tempDir,
              timestamp,
              isDryRun: false,
              cleanTestCollections: true,
              scope: "staging",
              stagingOnly: true,
            },
            createMockDb({}) as any,
          ),
        /\[MANIFEST.*ERROR\].*SHA-256/i,
      );

      // Verify REPRESENTATIVE_VECTORS contains entries for all 8 collections
      for (const coll of ALL_BACKUP_COLLECTIONS) {
        assert.ok(REPRESENTATIVE_VECTORS[coll], `Missing REPRESENTATIVE_VECTORS entry for ${coll}`);
      }

      // Verify corrupt gzip rejection
      const corruptGz = path.join(tempDir, "corrupt_staging.ndjson.gz");
      fs.writeFileSync(corruptGz, Buffer.concat([zlib.gzipSync(Buffer.from("{}\n")), Buffer.from("corrupt-tail")]));
      await assert.rejects(() => verifyGzipArchiveIntegrity(corruptGz, 1), /./);

      console.info("  ✓ Test 6 Passed: Staging restore recovery, URI isolation, and tamper checks passed.");
    } finally {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  }

  assert.equal(
    mongoose.connection.readyState,
    0,
    "Tests must finish with disconnected mongoose state (no Atlas connections made).",
  );
  console.info("\n==================================================================");
  console.info("ALL STAGING BACKUP & RESTORE TESTS PASSED (6/6)");
  console.info("==================================================================");
}

runTests().catch((err) => {
  console.error("[TEST FAILURE]:", err);
  process.exit(1);
});
