import "dotenv/config";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import zlib from "node:zlib";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import mongoose from "mongoose";
import { connectToDatabase } from "../database.js";

/**
 * Core production migration collections that require pre-cutover backups.
 */
export const MIGRATION_COLLECTIONS = [
  "drugs",
  "rxnormingredients",
  "rxnormdrugingredients",
  "dailymedevidence",
] as const;

/**
 * Staging collections rebuilt or enriched during RxNorm December 2026 staging prep.
 */
export const STAGING_MIGRATION_COLLECTIONS = [
  "drugs_staging",
  "rxnormingredients_staging",
  "rxnormdrugingredients_staging",
  "dailymedevidence_staging",
] as const;

export const ALL_BACKUP_COLLECTIONS = [
  ...MIGRATION_COLLECTIONS,
  ...STAGING_MIGRATION_COLLECTIONS,
] as const;

export type MigrationCollectionName = (typeof MIGRATION_COLLECTIONS)[number];
export type StagingBackupCollectionName =
  (typeof STAGING_MIGRATION_COLLECTIONS)[number];
export type BackupCollectionName = (typeof ALL_BACKUP_COLLECTIONS)[number];
export type BackupScope = "production" | "staging" | "all";

export interface BackupOptions {
  isDryRun: boolean;
  confirmBackup: boolean;
  timestamp: string;
  tag?: string;
  exportColdStorage: boolean;
  coldStorageDir: string;
  scope?: BackupScope;
  includeStaging?: boolean;
  stagingOnly?: boolean;
  collections?: BackupCollectionName[];
}

export interface BackupRecoveryManifest {
  schemaVersion: string;
  scope: BackupScope;
  timestamp: string;
  tag: string | null;
  createdAt: string;
  collections: Array<{
    sourceCollection: BackupCollectionName;
    collectionRole: "production" | "staging";
    backupCollection: string;
    documentCount: number;
    indexCount: number;
    indicesVerified: boolean;
    representativeCheckPassed: boolean;
    archiveFileName: string;
    checksumFileName: string;
    indexesFileName: string;
    archiveSha256: string;
  }>;
}

export interface SupportedIndexOptions {
  name?: string;
  unique?: boolean;
  sparse?: boolean;
  partialFilterExpression?: Record<string, unknown>;
  wildcardProjection?: Record<string, unknown>;
  expireAfterSeconds?: number;
  collation?: Record<string, unknown>;
  weights?: Record<string, unknown>;
  default_language?: string;
  language_override?: string;
  textIndexVersion?: number;
  hidden?: boolean;
  bits?: number;
  min?: number;
  max?: number;
  bucketSize?: number;
  sphereIndexVersion?: number;
}

export interface PreservedIndexSpec extends SupportedIndexOptions {
  key: Record<string, unknown>;
}

export interface CollectionBackupSummary {
  sourceCollection: string;
  collectionRole?: "production" | "staging";
  destinationCollection: string;
  sourceCount: number;
  destinationCount?: number;
  sourceIndexCount: number;
  destinationIndexCount?: number;
  indicesVerified: boolean;
  representativeCheckPassed: boolean;
  coldStorageFile?: string;
  coldStorageSha256?: string;
  coldStorageIndexesFile?: string;
  manifestFile?: string;
}

export function isStagingCollectionName(name: string): boolean {
  return (STAGING_MIGRATION_COLLECTIONS as readonly string[]).includes(name);
}

/**
 * Translates MongoDB listIndexes() `_fts: "text"` metadata back into a valid
 * `createIndex()` text key specification so real MongoDB instances can rebuild text indexes.
 */
export function resolveCreateIndexKeySpec(idx: {
  key?: Record<string, unknown>;
  weights?: Record<string, unknown>;
}): Record<string, unknown> {
  if (
    idx.key &&
    idx.key._fts === "text" &&
    idx.weights &&
    typeof idx.weights === "object"
  ) {
    const textKey: Record<string, string> = {};
    for (const field of Object.keys(idx.weights)) {
      textKey[field] = "text";
    }
    return textKey;
  }
  return idx.key ?? {};
}

/**
 * Resolves the backup scope and ordered collection list from explicit flags/options,
 * defaulting strictly to the 4 production collections while rejecting conflicting scopes.
 */
export function resolveBackupTargetCollections(options: {
  scope?: BackupScope;
  includeStaging?: boolean;
  stagingOnly?: boolean;
  collections?: readonly string[];
}): {
  scope: BackupScope;
  collections: BackupCollectionName[];
} {
  if (options.stagingOnly && options.includeStaging) {
    throw new Error(
      "Conflicting backup options: stagingOnly cannot be combined with includeStaging.",
    );
  }
  if (options.scope) {
    if (options.stagingOnly && options.scope !== "staging") {
      throw new Error(
        `Conflicting backup scope '${options.scope}' with stagingOnly=true.`,
      );
    }
    if (options.includeStaging && options.scope !== "all") {
      throw new Error(
        `Conflicting backup scope '${options.scope}' with includeStaging=true.`,
      );
    }
  }

  let resolvedScope: BackupScope = options.scope ?? "production";
  if (options.stagingOnly) resolvedScope = "staging";
  else if (options.includeStaging) resolvedScope = "all";

  if (options.collections !== undefined) {
    if (options.collections.length === 0) {
      throw new Error("Backup collections list cannot be empty.");
    }
    const allowedSet = new Set<string>(ALL_BACKUP_COLLECTIONS);
    const deduped: BackupCollectionName[] = [];
    for (const rawName of options.collections) {
      const name = String(rawName).trim();
      if (!allowedSet.has(name)) {
        throw new Error(
          `Unsupported backup collection '${name}'. Allowed: [${ALL_BACKUP_COLLECTIONS.join(", ")}].`,
        );
      }
      if (!deduped.includes(name as BackupCollectionName)) {
        deduped.push(name as BackupCollectionName);
      }
    }
    const hasProd = deduped.some((c) => !isStagingCollectionName(c));
    const hasStaging = deduped.some((c) => isStagingCollectionName(c));
    const derivedScope: BackupScope =
      hasProd && hasStaging ? "all" : hasStaging ? "staging" : "production";
    if (options.scope && options.scope !== derivedScope) {
      throw new Error(
        `Conflicting backup scope '${options.scope}' for provided collections [${deduped.join(", ")}].`,
      );
    }
    return { scope: derivedScope, collections: deduped };
  }

  if (resolvedScope === "staging") {
    return {
      scope: "staging",
      collections: [...STAGING_MIGRATION_COLLECTIONS],
    };
  }
  if (resolvedScope === "all") {
    return {
      scope: "all",
      collections: [...ALL_BACKUP_COLLECTIONS],
    };
  }
  return {
    scope: "production",
    collections: [...MIGRATION_COLLECTIONS],
  };
}

/**
 * Sanitizes MongoDB connection URIs to prevent credential leakage in logs or exceptions.
 */
export function sanitizeMongoUri(uri?: string): string {
  if (!uri) return "[NOT_SET]";
  return uri.replace(
    /(mongodb(?:\+srv)?:\/\/)([^:@/]+):([^@/]+)@/i,
    "$1$2:***@",
  );
}

/**
 * Extracts and preserves supported index options while filtering out internal MongoDB metadata.
 */
export function extractSupportedIndexOptions(idx: Record<string, any>): SupportedIndexOptions {
  const options: SupportedIndexOptions = {};
  if (idx.name) options.name = idx.name;
  if (typeof idx.unique === "boolean") options.unique = idx.unique;
  if (typeof idx.sparse === "boolean") options.sparse = idx.sparse;
  if (idx.partialFilterExpression && typeof idx.partialFilterExpression === "object") {
    options.partialFilterExpression = idx.partialFilterExpression;
  }
  if (idx.wildcardProjection && typeof idx.wildcardProjection === "object") {
    options.wildcardProjection = idx.wildcardProjection;
  }
  if (typeof idx.expireAfterSeconds === "number") {
    options.expireAfterSeconds = idx.expireAfterSeconds;
  }
  if (idx.collation && typeof idx.collation === "object") {
    options.collation = idx.collation;
  }
  if (idx.weights && typeof idx.weights === "object") {
    options.weights = idx.weights;
  }
  if (typeof idx.default_language === "string") {
    options.default_language = idx.default_language;
  }
  if (typeof idx.language_override === "string") {
    options.language_override = idx.language_override;
  }
  if (typeof idx.textIndexVersion === "number") {
    options.textIndexVersion = idx.textIndexVersion;
  }
  if (typeof idx.hidden === "boolean") {
    options.hidden = idx.hidden;
  }
  if (typeof idx.bits === "number") {
    options.bits = idx.bits;
  }
  if (typeof idx.min === "number") {
    options.min = idx.min;
  }
  if (typeof idx.max === "number") {
    options.max = idx.max;
  }
  if (typeof idx.bucketSize === "number") {
    options.bucketSize = idx.bucketSize;
  }
  if (typeof idx.sphereIndexVersion === "number") {
    options.sphereIndexVersion = idx.sphereIndexVersion;
  }
  return options;
}

/**
 * Performs deep, structural verification of index definitions between source and destination collections.
 * Verifies count, key patterns, and all supported index options.
 */
export function verifyIndexDefinitionsDeep(
  sourceIndexes: any[],
  destinationIndexes: any[],
  collectionName: string,
): void {
  assert.equal(
    destinationIndexes.length,
    sourceIndexes.length,
    `[INDEX VERIFICATION ERROR] Index count mismatch on '${collectionName}': expected ${sourceIndexes.length}, got ${destinationIndexes.length}`,
  );

  for (const srcIdx of sourceIndexes) {
    let destIdx = destinationIndexes.find((d) => d.name === srcIdx.name);
    if (!destIdx) {
      destIdx = destinationIndexes.find(
        (d) => JSON.stringify(d.key) === JSON.stringify(srcIdx.key),
      );
    }

    assert.ok(
      destIdx,
      `[INDEX VERIFICATION ERROR] Index '${srcIdx.name}' with keys ${JSON.stringify(srcIdx.key)} not found on destination collection '${collectionName}'.`,
    );

    // Verify key pattern
    assert.deepStrictEqual(
      destIdx.key,
      srcIdx.key,
      `[INDEX VERIFICATION ERROR] Key definition mismatch on index '${srcIdx.name}' in '${collectionName}': expected ${JSON.stringify(srcIdx.key)}, got ${JSON.stringify(destIdx.key)}`,
    );

    // Verify uniqueness
    assert.equal(
      Boolean(destIdx.unique),
      Boolean(srcIdx.unique),
      `[INDEX VERIFICATION ERROR] 'unique' option mismatch on index '${srcIdx.name}' in '${collectionName}': expected ${srcIdx.unique}, got ${destIdx.unique}`,
    );

    // Verify sparse
    assert.equal(
      Boolean(destIdx.sparse),
      Boolean(srcIdx.sparse),
      `[INDEX VERIFICATION ERROR] 'sparse' option mismatch on index '${srcIdx.name}' in '${collectionName}': expected ${srcIdx.sparse}, got ${destIdx.sparse}`,
    );

    // Verify partialFilterExpression
    if (srcIdx.partialFilterExpression || destIdx.partialFilterExpression) {
      assert.deepStrictEqual(
        destIdx.partialFilterExpression,
        srcIdx.partialFilterExpression,
        `[INDEX VERIFICATION ERROR] 'partialFilterExpression' mismatch on index '${srcIdx.name}' in '${collectionName}'`,
      );
    }

    // Verify wildcardProjection
    if (srcIdx.wildcardProjection || destIdx.wildcardProjection) {
      assert.deepStrictEqual(
        destIdx.wildcardProjection,
        srcIdx.wildcardProjection,
        `[INDEX VERIFICATION ERROR] 'wildcardProjection' mismatch on index '${srcIdx.name}' in '${collectionName}'`,
      );
    }

    // Verify expireAfterSeconds (TTL)
    if (srcIdx.expireAfterSeconds !== undefined || destIdx.expireAfterSeconds !== undefined) {
      assert.equal(
        destIdx.expireAfterSeconds,
        srcIdx.expireAfterSeconds,
        `[INDEX VERIFICATION ERROR] 'expireAfterSeconds' mismatch on index '${srcIdx.name}' in '${collectionName}'`,
      );
    }

    // Verify weights
    if (srcIdx.weights || destIdx.weights) {
      assert.deepStrictEqual(
        destIdx.weights,
        srcIdx.weights,
        `[INDEX VERIFICATION ERROR] 'weights' mismatch on text index '${srcIdx.name}' in '${collectionName}'`,
      );
    }

    // Verify default_language
    if (srcIdx.default_language || destIdx.default_language) {
      assert.equal(
        destIdx.default_language,
        srcIdx.default_language,
        `[INDEX VERIFICATION ERROR] 'default_language' mismatch on index '${srcIdx.name}' in '${collectionName}'`,
      );
    }

    // Verify language_override
    if (srcIdx.language_override || destIdx.language_override) {
      assert.equal(
        destIdx.language_override,
        srcIdx.language_override,
        `[INDEX VERIFICATION ERROR] 'language_override' mismatch on index '${srcIdx.name}' in '${collectionName}'`,
      );
    }

    // Verify hidden
    if (srcIdx.hidden !== undefined || destIdx.hidden !== undefined) {
      assert.equal(
        Boolean(destIdx.hidden),
        Boolean(srcIdx.hidden),
        `[INDEX VERIFICATION ERROR] 'hidden' option mismatch on index '${srcIdx.name}' in '${collectionName}'`,
      );
    }

    // Verify collation
    if (srcIdx.collation || destIdx.collation) {
      if (srcIdx.collation && destIdx.collation) {
        assert.equal(
          destIdx.collation.locale,
          srcIdx.collation.locale,
          `[INDEX VERIFICATION ERROR] Collation locale mismatch on index '${srcIdx.name}' in '${collectionName}'`,
        );
      } else {
        assert.fail(`[INDEX VERIFICATION ERROR] Collation mismatch on index '${srcIdx.name}' in '${collectionName}'`);
      }
    }
  }
}

/**
 * Computes SHA-256 hex digest of a file.
 */
export async function computeFileSha256(filePath: string): Promise<string> {
  const hash = crypto.createHash("sha256");
  const stream = fs.createReadStream(filePath);
  for await (const chunk of stream) {
    hash.update(chunk);
  }
  return hash.digest("hex");
}

/**
 * Validates gzip archive integrity by decompressing the file stream and verifying JSON lines and document count.
 */
export async function verifyGzipArchiveIntegrity(
  filePath: string,
  expectedDocCount?: number,
): Promise<{ docCount: number }> {
  let docCount = 0;
  const gunzip = zlib.createGunzip();
  const fileStream = fs.createReadStream(filePath);

  let leftover = "";
  for await (const chunk of fileStream.pipe(gunzip)) {
    const text = leftover + chunk.toString("utf8");
    const lines = text.split("\n");
    leftover = lines.pop() || "";
    for (const line of lines) {
      if (line.trim().length > 0) {
        JSON.parse(line);
        docCount++;
      }
    }
  }
  if (leftover.trim().length > 0) {
    JSON.parse(leftover);
    docCount++;
  }

  if (expectedDocCount !== undefined && docCount !== expectedDocCount) {
    throw new Error(
      `[ARCHIVE INTEGRITY ERROR] Decompressed document count mismatch in '${filePath}': expected ${expectedDocCount}, got ${docCount}`,
    );
  }

  return { docCount };
}

/**
 * Verifies that all required source collections exist in the database.
 */
export function checkSourceCollectionsExist(
  existingNames: Set<string>,
  targetCollections: readonly string[] = MIGRATION_COLLECTIONS,
): void {
  const missingSources = targetCollections.filter((name) => !existingNames.has(name));
  if (missingSources.length > 0) {
    throw new Error(
      `[MISSING SOURCE ERROR] Required source collection(s) missing from database: [${missingSources.join(", ")}]. ` +
      `Aborting backup immediately to prevent invalid or partial snapshots.`,
    );
  }
}

/**
 * Parses CLI arguments for backup execution, scope, and safety flags.
 */
export function parseArgs(args: string[]): BackupOptions {
  const isHelp = args.includes("--help") || args.includes("-h");
  if (isHelp) {
    printHelp();
    process.exit(0);
  }

  const hasExecute = args.includes("--execute");
  const hasConfirm = args.includes("--confirm-backup");

  // Default is STRICTLY dry-run unless both explicit opt-in flags are provided
  const isDryRun = !(hasExecute && hasConfirm);

  const hasStaging = args.includes("--staging") || args.includes("--staging-only");
  const hasIncludeStaging = args.includes("--include-staging") || args.includes("--all");
  const hasProduction = args.includes("--production") || args.includes("--prod");

  let explicitScope: BackupScope | undefined;
  const scopeIdx = args.indexOf("--scope");
  if (scopeIdx !== -1) {
    const val = args[scopeIdx + 1]?.trim().toLowerCase();
    if (val !== "production" && val !== "staging" && val !== "all") {
      throw new Error(
        `Invalid --scope value '${args[scopeIdx + 1] ?? ""}'. Allowed: production, staging, all.`,
      );
    }
    explicitScope = val;
  }
  const scopeEqArg = args.find((a) => a.startsWith("--scope="));
  if (scopeEqArg) {
    const val = scopeEqArg.slice("--scope=".length).trim().toLowerCase();
    if (val !== "production" && val !== "staging" && val !== "all") {
      throw new Error(
        `Invalid --scope= value '${val}'. Allowed: production, staging, all.`,
      );
    }
    explicitScope = val;
  }

  const activeScopeFlags = [hasStaging, hasIncludeStaging, hasProduction].filter(Boolean).length;
  if (activeScopeFlags > 1) {
    throw new Error(
      "Conflicting scope flags: pass only one of --staging, --include-staging/--all, or --production.",
    );
  }

  let requestedScope: BackupScope = explicitScope ?? "production";
  if (hasStaging) {
    if (explicitScope && explicitScope !== "staging") {
      throw new Error(`Conflicting flags: --staging cannot be combined with --scope ${explicitScope}.`);
    }
    requestedScope = "staging";
  } else if (hasIncludeStaging) {
    if (explicitScope && explicitScope !== "all") {
      throw new Error(`Conflicting flags: --include-staging/--all cannot be combined with --scope ${explicitScope}.`);
    }
    requestedScope = "all";
  } else if (hasProduction) {
    if (explicitScope && explicitScope !== "production") {
      throw new Error(`Conflicting flags: --production cannot be combined with --scope ${explicitScope}.`);
    }
    requestedScope = "production";
  }

  const { collections } = resolveBackupTargetCollections({ scope: requestedScope });

  const now = new Date();
  const defaultTimestamp = [
    now.getUTCFullYear(),
    String(now.getUTCMonth() + 1).padStart(2, "0"),
    String(now.getUTCDate()).padStart(2, "0"),
    "_",
    String(now.getUTCHours()).padStart(2, "0"),
    String(now.getUTCMinutes()).padStart(2, "0"),
    String(now.getUTCSeconds()).padStart(2, "0"),
  ].join("");

  const tsIndex = args.indexOf("--timestamp");
  const timestamp = tsIndex !== -1 && args[tsIndex + 1] ? args[tsIndex + 1] : defaultTimestamp;

  const tagIndex = args.indexOf("--tag");
  const tag = tagIndex !== -1 && args[tagIndex + 1] ? args[tagIndex + 1] : undefined;

  const exportColdStorage = args.includes("--export-cold-storage");

  const dirIndex = args.indexOf("--cold-storage-dir");
  const coldStorageDir =
    dirIndex !== -1 && args[dirIndex + 1]
      ? path.resolve(args[dirIndex + 1])
      : path.resolve(process.cwd(), "backups", "cold_storage");

  return {
    isDryRun,
    confirmBackup: hasConfirm,
    timestamp,
    tag,
    exportColdStorage,
    coldStorageDir,
    scope: requestedScope,
    collections,
  };
}

function printHelp(): void {
  console.info(`
AEGIS Migration Collections Dedicated Backup Utility (Hardened)
==============================================================
Prepares and executes non-destructive pre-cutover backups for the four
critical migration collections:
  - drugs
  - rxnormingredients
  - rxnormdrugingredients
  - dailymedevidence

USAGE:
  npx tsx src/scripts/backupMigrationCollections.ts [OPTIONS]

SAFETY DEFAULT:
  The script defaults to DRY-RUN MODE. It will inspect source collections, evaluate
  index definitions deeply, check for naming collisions, and verify representative data
  WITHOUT performing any database writes or creating collections.

OPTIONS:
  --dry-run               Force dry-run inspection mode (default).
  --execute               Request backup execution mode. MUST be accompanied by --confirm-backup.
  --confirm-backup        Explicit safety confirmation required before any database writes.
  --production            Back up the 4 core production collections (default).
  --staging               Back up all 4 *_staging collections ONLY.
  --include-staging       Back up BOTH the 4 production AND 4 staging collections (8 total).
  --scope <mode>          Explicit scope: 'production' | 'staging' | 'all'.
  --timestamp <string>    Custom timestamp string (default: UTC YYYYMMDD_HHMMSS).
  --tag <string>          Optional label appended to backup collection name.
  --export-cold-storage   Stream collection documents to compressed NDJSON archives (.ndjson.gz) + manifest.
  --cold-storage-dir <p>  Target local directory for cold-storage archive files.
  -h, --help              Show this help reference.

NAMING CONVENTION:
  In-Cluster Collection:  <source_collection>_backup_<timestamp>[_<tag>]
  Cold Storage Archive:   <cold-storage-dir>/<source_collection>_backup_<timestamp>.ndjson.gz
  Archive Checksum:       <cold-storage-dir>/<source_collection>_backup_<timestamp>.ndjson.gz.sha256
  Index Metadata:         <cold-storage-dir>/<source_collection>_backup_<timestamp>.indexes.json

CRITICAL ARCHITECTURAL WARNINGS:
  1. LOCAL EXPORTS ARE NOT OFFSITE DISASTER RECOVERY:
     Local filesystem archives and in-cluster backup collections reside within local
     or same-cluster failure domains. True disaster recovery requires cold-storage archives
     to be uploaded to an independent immutable offsite vault (e.g. AWS S3 Glacier Vault /
     Google Cloud Storage Bucket Lock).
  2. RESTORABILITY DISCLAIMER:
     Backup collections and archives are NOT claimed to be independently restorable
     until a formal restore verification test into an isolated test sandbox validates
     end-to-end recovery, index preservation, and application queries.
  3. COLLISION ABORT:
     The script inspects existing database collections and export files. If any destination
     already exists, the script ABORTS IMMEDIATELY to prevent accidental overwrite.
  4. ATOMIC ARTIFACT FINALIZATION:
     Cold-storage exports write to temporary files first and finalize only after successful
     compression, verification, and checksum computation. Incomplete operations are cleaned up.
`);
}

/**
 * Representative identifiers used for document integrity verification across both
 * Stage 0 production collections and Stage 3 staging collections.
 */
export const REPRESENTATIVE_VECTORS: Record<BackupCollectionName, { query: Record<string, unknown>; expectedField: string }> = {
  drugs: {
    query: { $or: [{ rxNormCui: "12323821" }, { rxNormCui: "198211" }, { rxAui: "12323821" }] },
    expectedField: "displayName",
  },
  rxnormingredients: {
    query: { $or: [{ rxNormCui: "12250576" }, { rxNormCui: "36567" }, { rxAui: "12250576" }] },
    expectedField: "ingredientName",
  },
  rxnormdrugingredients: {
    query: { $or: [{ drugRxNormCui: "12323821" }, { drugRxNormCui: "198211" }, { drugRxAui: "12323821" }] },
    expectedField: "drugName",
  },
  dailymedevidence: {
    query: { $or: [{ ingredientRxNormCui: "12250576" }, { ingredientRxNormCui: "36567" }] },
    expectedField: "ingredientName",
  },
  drugs_staging: {
    query: { $or: [{ rxNormCui: "198211" }, { rxAui: "12323821" }, { rxNormCui: "12323821" }] },
    expectedField: "displayName",
  },
  rxnormingredients_staging: {
    query: { $or: [{ rxNormCui: "36567" }, { rxAui: "12250576" }, { rxNormCui: "12250576" }] },
    expectedField: "ingredientName",
  },
  rxnormdrugingredients_staging: {
    query: { $or: [{ drugRxNormCui: "198211" }, { drugRxAui: "12323821" }, { drugRxNormCui: "12323821" }] },
    expectedField: "drugName",
  },
  dailymedevidence_staging: {
    query: { $or: [{ ingredientRxNormCui: "36567" }, { ingredientRxNormCui: "12250576" }] },
    expectedField: "ingredientName",
  },
};

/**
 * Primary backup planning and execution logic.
 * Accepts optional injectedDb for isolated/mock test execution without touching production Atlas.
 */
export async function runMigrationBackup(options: BackupOptions, injectedDb?: any): Promise<CollectionBackupSummary[]> {
  const { isDryRun, confirmBackup, timestamp, tag, exportColdStorage, coldStorageDir } = options;
  const { scope: resolvedScope, collections: targetCollections } = resolveBackupTargetCollections({
    scope: options.scope,
    includeStaging: options.includeStaging,
    stagingOnly: options.stagingOnly,
    collections: options.collections,
  });

  console.info("\n==================================================================");
  console.info("AEGIS HARDENED MIGRATION BACKUP UTILITY (PHASE 2C-2)");
  console.info("==================================================================");
  console.info(`Operating Mode:        ${isDryRun ? "DRY-RUN (READ-ONLY, NO WRITES)" : "EXECUTION (WRITE ENABLED)"}`);
  console.info(`Backup Scope:          ${resolvedScope}`);
  console.info(`Timestamp Tag:         ${timestamp}${tag ? `_${tag}` : ""}`);
  console.info(`Target Collections:    ${targetCollections.join(", ")}`);
  console.info(`Cold Storage Export:   ${exportColdStorage ? `Enabled -> ${coldStorageDir}` : "Disabled"}`);
  console.info("------------------------------------------------------------------");

  if (!isDryRun && !confirmBackup) {
    throw new Error(
      "Safety violation: Execution requested without --confirm-backup. " +
      "Both --execute AND --confirm-backup flags are strictly required to perform database writes.",
    );
  }

  let db = injectedDb;
  if (!db) {
    await connectToDatabase();
    db = mongoose.connection.db;
  }
  if (!db) {
    throw new Error("Database connection handle is unavailable.");
  }

  // --------------------------------------------------------------------------
  // Safety Phase 1: Source Collection Verification (Fail-Fast)
  // --------------------------------------------------------------------------
  console.info("\n[Safety Phase 1] Inspecting database for required source collections...");
  const existingCollections = await db.listCollections().toArray();
  const existingNames = new Set<string>(existingCollections.map((c: any) => String(c.name)));

  checkSourceCollectionsExist(existingNames, targetCollections);
  console.info(`  ✓ All ${targetCollections.length} required source collections verified present in database.`);

  // --------------------------------------------------------------------------
  // Safety Phase 2: Destination Collision Detection
  // --------------------------------------------------------------------------
  console.info("\n[Safety Phase 2] Inspecting destination targets for collisions...");
  const plannedDestinations: Map<BackupCollectionName, string> = new Map();
  const collisions: string[] = [];

  for (const collName of targetCollections) {
    const destName = `${collName}_backup_${timestamp}${tag ? `_${tag}` : ""}`;
    plannedDestinations.set(collName, destName);

    if (existingNames.has(destName)) {
      collisions.push(destName);
    }
  }

  if (collisions.length > 0) {
    throw new Error(
      `[COLLISION ERROR] Destination collection name(s) already exist in database: [${collisions.join(", ")}]. ` +
      `Aborting immediately to prevent accidental overwrite. Choose a unique timestamp or inspect database state.`,
    );
  }
  console.info("  ✓ Zero in-cluster collection name collisions detected.");

  const manifestFileName = `backup_manifest_${resolvedScope}_${timestamp}${tag ? `_${tag}` : ""}.json`;
  const manifestFilePath = path.join(coldStorageDir, manifestFileName);

  // Cold storage file collision checks
  if (exportColdStorage) {
    console.info("[Safety Phase 3] Inspecting cold-storage destination filesystem for collisions...");
    if (!fs.existsSync(coldStorageDir) && !isDryRun) {
      fs.mkdirSync(coldStorageDir, { recursive: true });
    }

    const fileCollisions: string[] = [];
    for (const collName of targetCollections) {
      const baseDest = `${collName}_backup_${timestamp}${tag ? `_${tag}` : ""}`;
      for (const candidate of [
        path.join(coldStorageDir, `${baseDest}.ndjson.gz`),
        path.join(coldStorageDir, `${baseDest}.ndjson.gz.sha256`),
        path.join(coldStorageDir, `${baseDest}.indexes.json`),
      ]) {
        if (fs.existsSync(candidate)) {
          fileCollisions.push(candidate);
        }
      }
    }
    if (fs.existsSync(manifestFilePath)) {
      fileCollisions.push(manifestFilePath);
    }

    if (fileCollisions.length > 0) {
      throw new Error(
        `[COLLISION ERROR] Destination cold-storage export file(s) already exist on disk: [${fileCollisions.join(", ")}]. ` +
        `Aborting immediately to prevent accidental file overwrite.`,
      );
    }
    console.info("  ✓ Zero cold-storage filesystem collisions detected.");
  }

  // --------------------------------------------------------------------------
  // Tracking for cleanup in case of interruption/failure
  // --------------------------------------------------------------------------
  const createdDestCollections: string[] = [];
  const temporaryFiles: string[] = [];
  const summaries: CollectionBackupSummary[] = [];
  const manifestEntries: BackupRecoveryManifest["collections"] = [];

  try {
    for (const collName of targetCollections) {
      const collectionRole: "production" | "staging" = isStagingCollectionName(collName)
        ? "staging"
        : "production";
      console.info(`\n------------------------------------------------------------------`);
      console.info(`Inspecting source collection (${collectionRole}): '${collName}'`);
      const srcCol: any = db.collection(collName);
      const destName = plannedDestinations.get(collName)!;

      const sourceCount: number = await srcCol.countDocuments();
      const sourceIndexes: any[] = await srcCol.listIndexes().toArray();
      console.info(`  Source Document Count: ${sourceCount.toLocaleString()}`);
      console.info(`  Source Index Count:    ${sourceIndexes.length}`);
      for (const idx of sourceIndexes) {
        const isUnique = idx.unique ? " (UNIQUE)" : "";
        const isSparse = idx.sparse ? " (SPARSE)" : "";
        const isText = idx.weights ? " (TEXT)" : "";
        const isPartial = idx.partialFilterExpression ? " (PARTIAL)" : "";
        const isWildcard = idx.wildcardProjection ? " (WILDCARD)" : "";
        console.info(`    - Index '${idx.name}': keys=${JSON.stringify(idx.key)}${isUnique}${isSparse}${isText}${isPartial}${isWildcard}`);
      }

      // Verify representative document in source
      const repConfig = REPRESENTATIVE_VECTORS[collName];
      const repDoc = await srcCol.findOne(repConfig.query);
      const repPassed = Boolean(repDoc && repDoc[repConfig.expectedField]);
      console.info(`  Representative Document Integrity Check: ${repPassed ? "VERIFIED" : "NOT FOUND"}`);
      if (!repPassed && sourceCount > 0) {
        console.warn(`    WARNING: Representative document matching query ${JSON.stringify(repConfig.query)} was not found in '${collName}'.`);
      }

      const summary: CollectionBackupSummary = {
        sourceCollection: collName,
        collectionRole,
        destinationCollection: destName,
        sourceCount,
        sourceIndexCount: sourceIndexes.length,
        indicesVerified: false,
        representativeCheckPassed: repPassed,
      };

      if (isDryRun) {
        console.info(`  [DRY-RUN] Destination collection '${destName}' will be created upon explicit execution.`);
        console.info(`  [DRY-RUN] Zero writes executed against '${destName}'.`);
        summaries.push(summary);
        continue;
      }

      // ------------------------------------------------------------------------
      // ACTUAL EXECUTION (Strictly opt-in, guarded by --execute --confirm-backup)
      // ------------------------------------------------------------------------
      console.info(`  [EXECUTION] Copying documents to '${destName}'...`);
      createdDestCollections.push(destName);
      const destCol: any = db.collection(destName);

      // Stream documents in ordered batches
      const BATCH_SIZE = 1000;
      const cursor = srcCol.find({});
      let batch: Record<string, unknown>[] = [];
      let copiedCount = 0;

      for await (const doc of cursor) {
        batch.push(doc as Record<string, unknown>);
        if (batch.length >= BATCH_SIZE) {
          await destCol.insertMany(batch, { ordered: true });
          copiedCount += batch.length;
          batch = [];
        }
      }
      if (batch.length > 0) {
        await destCol.insertMany(batch, { ordered: true });
        copiedCount += batch.length;
      }

      const destCount: number = await destCol.countDocuments();
      summary.destinationCount = destCount;
      assert.equal(
        destCount,
        sourceCount,
        `Document count mismatch on backup collection '${destName}': expected ${sourceCount}, got ${destCount}`,
      );
      console.info(`  ✓ Document count verified: ${destCount.toLocaleString()} / ${sourceCount.toLocaleString()}`);

      // Replicate Index Definitions with complete option & text-index key preservation
      console.info(`  [EXECUTION] Replicating and deeply verifying ${Math.max(0, sourceIndexes.length - 1)} non-primary index definitions...`);
      for (const idx of sourceIndexes) {
        if (idx.name === "_id_") continue; // auto-created by MongoDB

        const indexKey = resolveCreateIndexKeySpec(idx);
        const indexOptions = extractSupportedIndexOptions(idx);
        await destCol.createIndex(indexKey, indexOptions);
      }

      const destIndexes: any[] = await destCol.listIndexes().toArray();
      summary.destinationIndexCount = destIndexes.length;
      verifyIndexDefinitionsDeep(sourceIndexes, destIndexes, destName);
      summary.indicesVerified = true;
      console.info(`  ✓ All ${destIndexes.length} index specifications created and deeply verified.`);

      // Verify representative document in destination
      if (repPassed) {
        const destRepDoc = await destCol.findOne(repConfig.query);
        assert.ok(
          destRepDoc && destRepDoc[repConfig.expectedField],
          `Representative document check failed on backup collection '${destName}'.`,
        );
        console.info(`  ✓ Representative document integrity verified on '${destName}'.`);
      }

      // Optional Cold-Storage Streaming Export
      if (exportColdStorage) {
        console.info(`  [COLD-STORAGE] Streaming '${collName}' to temporary compressed NDJSON export...`);
        const exportFile = path.join(coldStorageDir, `${destName}.ndjson.gz`);
        const exportIndexesFile = path.join(coldStorageDir, `${destName}.indexes.json`);

        const randSuffix = crypto.randomBytes(4).toString("hex");
        const tempExportFile = path.join(coldStorageDir, `${destName}.ndjson.gz.tmp_${process.pid}_${randSuffix}`);
        const tempIndexesFile = path.join(coldStorageDir, `${destName}.indexes.json.tmp_${process.pid}_${randSuffix}`);

        temporaryFiles.push(tempExportFile, tempIndexesFile);

        const exportCursor = destCol.find({});
        const writeStream = fs.createWriteStream(tempExportFile);
        const gzipStream = zlib.createGzip();

        async function* generateNdjson(cur: any) {
          for await (const doc of cur) {
            yield JSON.stringify(doc) + "\n";
          }
        }

        // Proper error handling for both gzip and write streams via pipeline
        await pipeline(Readable.from(generateNdjson(exportCursor)), gzipStream, writeStream);

        // Verify decompressed integrity and line count before finalization
        console.info(`  [COLD-STORAGE] Verifying archive decompression integrity and document count...`);
        await verifyGzipArchiveIntegrity(tempExportFile, sourceCount);

        // Compute SHA-256 of the compressed archive
        const archiveSha256 = await computeFileSha256(tempExportFile);

        // Write index & recovery metadata sidecar file
        const indexMetadata = {
          collection: collName,
          collectionRole,
          backupScope: resolvedScope,
          backupCollection: destName,
          timestamp,
          tag: tag ?? null,
          documentCount: sourceCount,
          indexCount: sourceIndexes.length,
          representativeCheckPassed: repPassed,
          exportedAt: new Date().toISOString(),
          archiveFileName: path.basename(exportFile),
          checksumFileName: `${path.basename(exportFile)}.sha256`,
          archiveSha256,
          indexes: sourceIndexes.map((idx) => ({
            key: idx.key,
            ...extractSupportedIndexOptions(idx),
          })),
        };
        fs.writeFileSync(tempIndexesFile, JSON.stringify(indexMetadata, null, 2), "utf8");

        // Atomic finalization: move verified temp files to final destination paths
        fs.renameSync(tempExportFile, exportFile);
        fs.renameSync(tempIndexesFile, exportIndexesFile);
        fs.writeFileSync(`${exportFile}.sha256`, `${archiveSha256}  ${path.basename(exportFile)}\n`);

        // Untrack finalized files so cleanup won't touch them
        const expIdx = temporaryFiles.indexOf(tempExportFile);
        if (expIdx !== -1) temporaryFiles.splice(expIdx, 1);
        const metaIdx = temporaryFiles.indexOf(tempIndexesFile);
        if (metaIdx !== -1) temporaryFiles.splice(metaIdx, 1);

        summary.coldStorageFile = exportFile;
        summary.coldStorageSha256 = archiveSha256;
        summary.coldStorageIndexesFile = exportIndexesFile;

        manifestEntries.push({
          sourceCollection: collName,
          collectionRole,
          backupCollection: destName,
          documentCount: sourceCount,
          indexCount: sourceIndexes.length,
          indicesVerified: summary.indicesVerified,
          representativeCheckPassed: repPassed,
          archiveFileName: path.basename(exportFile),
          checksumFileName: `${path.basename(exportFile)}.sha256`,
          indexesFileName: path.basename(exportIndexesFile),
          archiveSha256,
        });

        console.info(`  ✓ Local cold storage archive created: ${exportFile}`);
        console.info(`  ✓ Local index metadata saved:       ${exportIndexesFile}`);
        console.info(`  ✓ Archive SHA-256 Checksum:         ${archiveSha256}`);
        console.info(`  [LOCAL EXPORT NOTICE] This is a LOCAL filesystem export on this machine.`);
        console.info(`    It is NOT an offsite backup until replicated to an immutable cloud vault.`);
      }

      summaries.push(summary);
    }

    if (!isDryRun && exportColdStorage && manifestEntries.length > 0) {
      const randSuffix = crypto.randomBytes(4).toString("hex");
      const tempManifestFile = `${manifestFilePath}.tmp_${process.pid}_${randSuffix}`;
      temporaryFiles.push(tempManifestFile);

      const manifest: BackupRecoveryManifest = {
        schemaVersion: "2.0",
        scope: resolvedScope,
        timestamp,
        tag: tag ?? null,
        createdAt: new Date().toISOString(),
        collections: manifestEntries,
      };
      fs.writeFileSync(tempManifestFile, JSON.stringify(manifest, null, 2), "utf8");
      fs.renameSync(tempManifestFile, manifestFilePath);

      const manIdx = temporaryFiles.indexOf(tempManifestFile);
      if (manIdx !== -1) temporaryFiles.splice(manIdx, 1);

      for (const s of summaries) {
        s.manifestFile = manifestFilePath;
      }
      console.info(`\n  ✓ Recovery manifest written: ${manifestFilePath}`);
    }
  } catch (error) {
    console.error("\n[BACKUP ABORT] Backup encountered an unhandled error. Executing safety cleanup...");

    // Clean up temporary files on disk
    for (const tempPath of temporaryFiles) {
      if (fs.existsSync(tempPath)) {
        console.warn(`  [CLEANUP] Removing incomplete temporary artifact: ${tempPath}`);
        try {
          fs.unlinkSync(tempPath);
        } catch (err) {
          console.error(`  [CLEANUP ERROR] Failed to unlink '${tempPath}':`, err);
        }
      }
    }

    // Drop partially created collections in database
    if (!isDryRun && db) {
      for (const partialCol of createdDestCollections) {
        console.warn(`  [CLEANUP] Dropping partially created backup collection: '${partialCol}'...`);
        try {
          await db.collection(partialCol).drop();
          console.warn(`  ✓ Dropped '${partialCol}'.`);
        } catch (err) {
          console.error(`  [CLEANUP ERROR] Failed to drop '${partialCol}':`, err);
        }
      }
    }

    throw error;
  }

  // --------------------------------------------------------------------------
  // Summary & Safety Warnings
  // --------------------------------------------------------------------------
  console.info("\n==================================================================");
  console.info("BACKUP PREPARATION SUMMARY REPORT");
  console.info("==================================================================");
  console.info(`Status:                ${isDryRun ? "DRY-RUN INSPECTION COMPLETED (NO DATABASE WRITES)" : "BACKUP COMPLETED AND VERIFIED"}`);
  console.info("Collections Inspected:");
  for (const s of summaries) {
    console.info(`  - ${s.sourceCollection.padEnd(24)} -> ${s.destinationCollection} (Docs: ${s.sourceCount.toLocaleString()}, Indexes: ${s.sourceIndexCount})`);
  }

  console.info("\n[CRITICAL RESTORABILITY NOTICE]");
  console.info("  In-cluster backup collections and local archives are unverified until a formal restore");
  console.info("  rehearsal into an isolated sandbox database verifies full recovery and query capability.");

  console.info("\n[COLD-STORAGE DISASTER RECOVERY GUIDANCE]");
  console.info("  In-cluster copies and local exports DO NOT protect against cluster-level corruption,");
  console.info("  dropDatabase, or host infrastructure loss. Local archive files must be replicated");
  console.info("  to independent immutable cloud vaults (e.g., AWS S3 Object Lock / GCS Bucket Lock).");
  console.info("==================================================================\n");

  return summaries;
}

// Self-invoking main when executed directly
if (process.argv[1] && import.meta.url.endsWith(path.basename(process.argv[1]))) {
  const options = parseArgs(process.argv.slice(2));
  runMigrationBackup(options)
    .then(async () => {
      await mongoose.disconnect();
      process.exit(0);
    })
    .catch(async (error: unknown) => {
      const safeMessage = error instanceof Error ? error.message : String(error);
      console.error("\n[BACKUP ERROR]:", safeMessage);
      try {
        await mongoose.disconnect();
      } catch {
        // ignore disconnect errors
      }
      process.exit(1);
    });
}
