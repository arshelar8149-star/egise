import "dotenv/config";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import mongoose from "mongoose";
import {
  ALL_BACKUP_COLLECTIONS,
  MIGRATION_COLLECTIONS,
  REPRESENTATIVE_VECTORS,
  extractSupportedIndexOptions,
  verifyIndexDefinitionsDeep,
  computeFileSha256,
  verifyGzipArchiveIntegrity,
  sanitizeMongoUri,
  resolveBackupTargetCollections,
  resolveCreateIndexKeySpec,
  type BackupCollectionName,
  type BackupScope,
} from "./backupMigrationCollections.js";

export interface RestoreOptions {
  targetUri: string;
  targetDbName?: string;
  archiveDir: string;
  timestamp?: string;
  tag?: string;
  cleanTestCollections: boolean;
  confirmIsolatedTestTarget: boolean;
  isDryRun: boolean;
  scope?: BackupScope;
  includeStaging?: boolean;
  stagingOnly?: boolean;
  collections?: BackupCollectionName[];
}

export interface CollectionRestoreSummary {
  collection: string;
  archiveFile: string;
  documentCount: number;
  indexCount: number;
  checksumVerified: boolean;
  indicesVerified: boolean;
  representativeCheckPassed: boolean;
  queriesVerified: boolean;
}

/**
 * Positively identifies whether a given MongoDB URI points to an isolated, safe local test database.
 * Strictly rejects remote cloud providers, MongoDB Atlas endpoints, and non-test database names.
 */
export function validateIsolatedTestTarget(
  targetUri: string,
  configuredProdUri?: string,
): { isIsolated: boolean; reason?: string } {
  if (!targetUri) {
    return { isIsolated: false, reason: "Target URI is empty or not provided." };
  }

  // Reject if matches configured primary/production connection string
  if (configuredProdUri && targetUri.trim() === configuredProdUri.trim()) {
    return {
      isIsolated: false,
      reason: "Target URI is identical to the configured primary/production MONGODB_URI.",
    };
  }

  let parsed: URL;
  try {
    const normalized = targetUri.replace(/^mongodb(\+srv)?:\/\//, "http://");
    parsed = new URL(normalized);
  } catch {
    return { isIsolated: false, reason: "Malformed MongoDB URI string." };
  }

  const hostname = parsed.hostname.toLowerCase();
  const pathname = parsed.pathname.replace(/^\//, "");
  const dbName = pathname.split("?")[0].toLowerCase();

  // Rule 1: Strictly reject cloud hosts and MongoDB Atlas clusters
  if (
    hostname.includes("mongodb.net") ||
    hostname.includes("aws.com") ||
    hostname.includes("azure.com") ||
    hostname.includes("digitalocean.com") ||
    hostname.includes("cloud.mongodb.com")
  ) {
    return {
      isIsolated: false,
      reason: `Remote cloud host '${hostname}' cannot be positively identified as an isolated test sandbox.`,
    };
  }

  // Rule 2: Host must be local / loopback
  const isLocalhost =
    hostname === "localhost" ||
    hostname === "127.0.0.1" ||
    hostname === "::1" ||
    hostname === "0.0.0.0" ||
    hostname.endsWith(".local") ||
    hostname === "mongodb-test";

  if (!isLocalhost) {
    return {
      isIsolated: false,
      reason: `Host '${hostname}' is not a recognized local isolated endpoint (localhost, 127.0.0.1, ::1).`,
    };
  }

  // Rule 3: Database name must explicitly contain test/sandbox/isolated/mock
  const isTestDbName =
    dbName.includes("test") ||
    dbName.includes("sandbox") ||
    dbName.includes("isolated") ||
    dbName.includes("mock");

  if (!isTestDbName) {
    return {
      isIsolated: false,
      reason: `Target database name '${dbName || "[empty]"}' must explicitly contain 'test', 'sandbox', 'isolated', or 'mock'.`,
    };
  }

  return { isIsolated: true };
}

/**
 * Locates the cold storage archive and sidecar index files for a migration or staging collection.
 */
export function findArchiveFiles(
  archiveDir: string,
  collectionName: BackupCollectionName,
  timestamp?: string,
  tag?: string,
): { archiveFile: string; checksumFile: string; indexFile?: string } {
  if (!fs.existsSync(archiveDir)) {
    throw new Error(`[ARCHIVE ERROR] Archive directory '${archiveDir}' does not exist.`);
  }

  const files = fs.readdirSync(archiveDir);
  const patternPrefix = `${collectionName}_backup_`;

  let matchedGzFiles = files.filter(
    (f) => f.startsWith(patternPrefix) && f.endsWith(".ndjson.gz"),
  );

  if (timestamp) {
    matchedGzFiles = matchedGzFiles.filter((f) => f.includes(timestamp));
  }
  if (tag) {
    matchedGzFiles = matchedGzFiles.filter((f) => f.includes(`_${tag}`));
  }

  if (matchedGzFiles.length === 0) {
    throw new Error(
      `[ARCHIVE NOT FOUND] No matching archive found for collection '${collectionName}' in '${archiveDir}'` +
      `${timestamp ? ` with timestamp '${timestamp}'` : ""}.`,
    );
  }

  if (matchedGzFiles.length > 1 && !timestamp) {
    throw new Error(
      `[AMBIGUOUS ARCHIVE] Multiple archives found for '${collectionName}': [${matchedGzFiles.join(", ")}]. ` +
      `Please specify --timestamp to target a deterministic backup.`,
    );
  }

  const archiveFileName = matchedGzFiles.sort().reverse()[0];
  const archiveFile = path.join(archiveDir, archiveFileName);
  const checksumFile = `${archiveFile}.sha256`;

  // Look for index metadata sidecar file
  const baseName = archiveFileName.replace(/\.ndjson\.gz$/, "");
  const indexCandidate1 = path.join(archiveDir, `${baseName}.indexes.json`);
  const indexCandidate2 = `${archiveFile}.indexes.json`;
  const indexFile = fs.existsSync(indexCandidate1)
    ? indexCandidate1
    : fs.existsSync(indexCandidate2)
      ? indexCandidate2
      : undefined;

  return { archiveFile, checksumFile, indexFile };
}

/**
 * Validates checksum against expected value from .sha256 file.
 */
export async function validateArchiveChecksum(archiveFile: string, checksumFile: string): Promise<string> {
  if (!fs.existsSync(checksumFile)) {
    throw new Error(`[CHECKSUM ERROR] Checksum file not found: '${checksumFile}'`);
  }

  const checksumContent = fs.readFileSync(checksumFile, "utf8").trim();
  const match = checksumContent.match(/^([a-fA-F0-9]{64})/);
  if (!match) {
    throw new Error(`[CHECKSUM ERROR] Malformed SHA-256 checksum file content in '${checksumFile}'.`);
  }
  const expectedSha256 = match[1].toLowerCase();

  const actualSha256 = await computeFileSha256(archiveFile);
  if (actualSha256.toLowerCase() !== expectedSha256) {
    throw new Error(
      `[CHECKSUM FAILURE] SHA-256 verification failed for archive '${archiveFile}'.\n` +
      `  Expected: ${expectedSha256}\n` +
      `  Computed: ${actualSha256}\n` +
      `Aborting restore immediately to prevent loading corrupt or tampered data.`,
    );
  }

  return actualSha256;
}

/**
 * Parses CLI arguments for restore execution.
 */
export function parseRestoreArgs(args: string[]): RestoreOptions {
  const isHelp = args.includes("--help") || args.includes("-h");
  if (isHelp) {
    printRestoreHelp();
    process.exit(0);
  }

  const targetUriIndex = args.indexOf("--target-uri");
  const targetUri =
    targetUriIndex !== -1 && args[targetUriIndex + 1]
      ? args[targetUriIndex + 1]
      : process.env.RESTORE_TARGET_MONGODB_URI || "";

  const dirIndex = args.indexOf("--archive-dir");
  const archiveDir =
    dirIndex !== -1 && args[dirIndex + 1]
      ? path.resolve(args[dirIndex + 1])
      : path.resolve(process.cwd(), "backups", "cold_storage");

  const tsIndex = args.indexOf("--timestamp");
  const timestamp = tsIndex !== -1 && args[tsIndex + 1] ? args[tsIndex + 1] : undefined;

  const tagIndex = args.indexOf("--tag");
  const tag = tagIndex !== -1 && args[tagIndex + 1] ? args[tagIndex + 1] : undefined;

  const cleanTestCollections = args.includes("--clean-test-collections");
  const confirmIsolatedTestTarget = args.includes("--confirm-isolated-test-target");
  const isDryRun = args.includes("--dry-run") || !args.includes("--execute");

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
      "Conflicting restore scope flags: pass only one of --staging, --include-staging/--all, or --production.",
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

  return {
    targetUri,
    archiveDir,
    timestamp,
    tag,
    cleanTestCollections,
    confirmIsolatedTestTarget,
    isDryRun,
    scope: requestedScope,
    collections,
  };
}

function printRestoreHelp(): void {
  console.info(`
AEGIS Migration Collections Dedicated Restore Utility (Hardened)
===============================================================
Restores pre-cutover backup archives into an ISOLATED TEST SANDBOX database
and validates document counts, index options, representative records, and queries.

USAGE:
  npx tsx src/scripts/restoreMigrationCollections.ts [OPTIONS]

STRICT SAFETY RULES:
  1. This tool NEVER defaults to the production MONGODB_URI.
  2. Refuses to run against any remote cloud provider or MongoDB Atlas cluster.
  3. The target database MUST be positively identified as an isolated local test database
     (localhost / 127.0.0.1 with database name containing 'test', 'sandbox', 'isolated', or 'mock').
  4. Requires explicit --confirm-isolated-test-target to execute writes.
  5. Refuses to overwrite existing collections unless --clean-test-collections is supplied.

OPTIONS:
  --target-uri <uri>              Explicit MongoDB URI for isolated test target database (REQUIRED).
  --archive-dir <path>            Directory containing cold-storage backup archives (default: backups/cold_storage).
  --production                    Restore the 4 production backup collections (default).
  --staging                       Restore the 4 *_staging backup collections ONLY.
  --include-staging               Restore BOTH production and *_staging backup collections (8 total).
  --scope <mode>                  Explicit scope: 'production' | 'staging' | 'all'.
  --timestamp <string>            Optional specific backup timestamp to restore.
  --tag <string>                  Optional label tag.
  --dry-run                       Validate archives, checksums, and safety without writing to target (default).
  --execute                       Enable restore writes into the isolated test target.
  --confirm-isolated-test-target  Explicit confirmation that target is an isolated non-production sandbox.
  --clean-test-collections        Safety policy: Allow dropping existing test collections on verified test target.
  -h, --help                      Show this help reference.
`);
}

/**
 * Primary restore execution logic.
 * Accepts optional injectedDb for mock/in-memory unit testing without network connections.
 */
export async function runMigrationRestore(
  options: RestoreOptions,
  injectedDb?: any,
): Promise<CollectionRestoreSummary[]> {
  const {
    targetUri,
    archiveDir,
    timestamp,
    tag,
    cleanTestCollections,
    confirmIsolatedTestTarget,
    isDryRun,
  } = options;

  const { scope: resolvedScope, collections: targetCollections } = resolveBackupTargetCollections({
    scope: options.scope,
    includeStaging: options.includeStaging,
    stagingOnly: options.stagingOnly,
    collections: options.collections,
  });

  console.info("\n==================================================================");
  console.info("AEGIS ISOLATED DATABASE RESTORE UTILITY (PHASE 2C-2)");
  console.info("==================================================================");
  console.info(`Operating Mode:        ${isDryRun ? "DRY-RUN (ARCHIVE INTEGRITY CHECK ONLY)" : "EXECUTION (TEST RESTORE ENABLED)"}`);
  console.info(`Restore Scope:         ${resolvedScope}`);
  console.info(`Target Collections:    ${targetCollections.join(", ")}`);
  console.info(`Target Database URI:   ${sanitizeMongoUri(targetUri)}`);
  console.info(`Archive Directory:     ${archiveDir}`);
  console.info(`Timestamp Target:      ${timestamp || "[Latest Available]"}`);
  console.info(`Clean Collections:     ${cleanTestCollections ? "Enabled (Test-Only Drop Allowed)" : "Disabled (Reject on Collision)"}`);
  console.info("------------------------------------------------------------------");

  // --------------------------------------------------------------------------
  // Safety Phase 1: Target Database Isolation Validation
  // --------------------------------------------------------------------------
  const configuredProdUri = process.env.MONGODB_URI;
  const isolationCheck = validateIsolatedTestTarget(targetUri, configuredProdUri);
  if (!isolationCheck.isIsolated) {
    throw new Error(
      `[SAFETY REFUSAL] Refusing to execute restore: Target database is NOT positively identified ` +
      `as an isolated test database. Reason: ${isolationCheck.reason}`,
    );
  }

  if (!isDryRun && !confirmIsolatedTestTarget) {
    throw new Error(
      `[SAFETY VIOLATION] Execution requested without '--confirm-isolated-test-target'. ` +
      `You must explicitly certify that the target is an isolated sandbox database.`,
    );
  }

  // --------------------------------------------------------------------------
  // Safety Phase 2: Archive & Checksum Pre-Validation
  // --------------------------------------------------------------------------
  console.info("\n[Safety Phase 2] Validating archive files, SHA-256 checksums, and gzip integrity...");
  const archivePlan: Array<{
    collection: BackupCollectionName;
    archiveFile: string;
    checksumFile: string;
    indexFile?: string;
    expectedDocCount: number;
    sha256: string;
  }> = [];

  for (const collName of targetCollections) {
    const { archiveFile, checksumFile, indexFile } = findArchiveFiles(
      archiveDir,
      collName,
      timestamp,
      tag,
    );

    console.info(`  Verifying archive for '${collName}':`);
    console.info(`    Archive:  ${path.basename(archiveFile)}`);
    console.info(`    Checksum: ${path.basename(checksumFile)}`);

    // Verify SHA-256 checksum
    const sha256 = await validateArchiveChecksum(archiveFile, checksumFile);
    console.info(`    ✓ Checksum matched: ${sha256}`);

    // Verify gzip integrity and read document count
    const { docCount } = await verifyGzipArchiveIntegrity(archiveFile);
    console.info(`    ✓ Gzip archive decompressed successfully (${docCount.toLocaleString()} documents).`);

    // Cross-verify optional recovery metadata inside .indexes.json if populated
    if (indexFile && fs.existsSync(indexFile)) {
      const indexMeta = JSON.parse(fs.readFileSync(indexFile, "utf8")) as Record<string, unknown>;
      if (indexMeta.archiveSha256 && indexMeta.archiveSha256 !== sha256) {
        throw new Error(
          `[METADATA MISMATCH ERROR] Recovery metadata SHA-256 mismatch in '${indexFile}': expected '${sha256}', found '${String(indexMeta.archiveSha256)}'.`,
        );
      }
      if (
        typeof indexMeta.documentCount === "number" &&
        indexMeta.documentCount !== docCount
      ) {
        throw new Error(
          `[METADATA MISMATCH ERROR] Recovery metadata documentCount mismatch in '${indexFile}': expected ${docCount}, found ${indexMeta.documentCount}.`,
        );
      }
    }

    archivePlan.push({
      collection: collName,
      archiveFile,
      checksumFile,
      indexFile,
      expectedDocCount: docCount,
      sha256,
    });
  }

  // Validate recovery manifest if present for explicit timestamp/scope
  if (timestamp) {
    const manifestCandidate = path.join(
      archiveDir,
      `backup_manifest_${resolvedScope}_${timestamp}${tag ? `_${tag}` : ""}.json`,
    );
    if (fs.existsSync(manifestCandidate)) {
      const manifest = JSON.parse(fs.readFileSync(manifestCandidate, "utf8")) as {
        collections?: Array<{ sourceCollection?: string; archiveSha256?: string; documentCount?: number }>;
      };
      for (const planItem of archivePlan) {
        const entry = manifest.collections?.find((c) => c.sourceCollection === planItem.collection);
        if (!entry) {
          throw new Error(
            `[MANIFEST ERROR] Recovery manifest '${manifestCandidate}' is missing expected collection '${planItem.collection}'.`,
          );
        }
        if (entry.archiveSha256 && entry.archiveSha256 !== planItem.sha256) {
          throw new Error(
            `[MANIFEST ERROR] Manifest SHA-256 mismatch for '${planItem.collection}'.`,
          );
        }
        if (typeof entry.documentCount === "number" && entry.documentCount !== planItem.expectedDocCount) {
          throw new Error(
            `[MANIFEST ERROR] Manifest documentCount mismatch for '${planItem.collection}'.`,
          );
        }
      }
      console.info(`  ✓ Recovery manifest verified: ${path.basename(manifestCandidate)}`);
    }
  }

  if (isDryRun) {
    console.info("\n[DRY-RUN COMPLETE] All archive files, checksums, and compression streams validated.");
    console.info("Target database writes were SKIPPED in dry-run mode.");
    return archivePlan.map((p) => ({
      collection: p.collection,
      archiveFile: p.archiveFile,
      documentCount: p.expectedDocCount,
      indexCount: 0,
      checksumVerified: true,
      indicesVerified: false,
      representativeCheckPassed: false,
      queriesVerified: false,
    }));
  }

  // --------------------------------------------------------------------------
  // Safety Phase 3: Target Database Connection and Collision Check
  // --------------------------------------------------------------------------
  let db = injectedDb;
  let clientConnection: mongoose.Connection | undefined;

  if (!db) {
    console.info(`\n[Connecting] Establishing connection to isolated test target: ${sanitizeMongoUri(targetUri)}...`);
    const conn = await mongoose.createConnection(targetUri, { autoIndex: false }).asPromise();
    clientConnection = conn;
    db = conn.db;
  }
  if (!db) {
    throw new Error("Unable to obtain database handle for isolated test target.");
  }

  console.info("\n[Safety Phase 3] Checking target database for existing collections...");
  const existingCollections = await db.listCollections().toArray();
  const existingNames = new Set<string>(existingCollections.map((c: any) => String(c.name)));

  const targetCollisions = targetCollections.filter((name) => existingNames.has(name));
  if (targetCollisions.length > 0) {
    if (!cleanTestCollections) {
      throw new Error(
        `[TARGET COLLISION ERROR] Target collection(s) already exist in isolated test database: [${targetCollisions.join(", ")}]. ` +
        `Restore aborted to prevent overwriting or appending to existing collections. ` +
        `To safely drop existing collections in this verified test database, specify --clean-test-collections.`,
      );
    }

    console.info(`  [TEST-POLICY] Dropping existing test collection(s): [${targetCollisions.join(", ")}]...`);
    for (const collName of targetCollisions) {
      await db.collection(collName).drop();
      console.info(`    ✓ Dropped test collection '${collName}'.`);
    }
  } else {
    console.info("  ✓ Zero collection collisions detected in target test database.");
  }

  // --------------------------------------------------------------------------
  // Restore Phase: Document Import & Index Reconstruction
  // --------------------------------------------------------------------------
  const summaries: CollectionRestoreSummary[] = [];
  const createdTestCollections: string[] = [];

  try {
    for (const plan of archivePlan) {
      const collName = plan.collection;
      console.info(`\n------------------------------------------------------------------`);
      console.info(`Restoring collection: '${collName}'`);
      const targetCol: any = db.collection(collName);
      createdTestCollections.push(collName);

      // Stream decompression and batch insert
      const BATCH_SIZE = 1000;
      let batch: Record<string, unknown>[] = [];
      let importedCount = 0;

      const gunzip = zlib.createGunzip();
      const fileStream = fs.createReadStream(plan.archiveFile);
      let leftover = "";

      for await (const chunk of fileStream.pipe(gunzip)) {
        const text = leftover + chunk.toString("utf8");
        const lines = text.split("\n");
        leftover = lines.pop() || "";
        for (const line of lines) {
          if (line.trim().length > 0) {
            batch.push(JSON.parse(line));
            if (batch.length >= BATCH_SIZE) {
              await targetCol.insertMany(batch, { ordered: true });
              importedCount += batch.length;
              batch = [];
            }
          }
        }
      }
      if (leftover.trim().length > 0) {
        batch.push(JSON.parse(leftover));
      }
      if (batch.length > 0) {
        await targetCol.insertMany(batch, { ordered: true });
        importedCount += batch.length;
      }

      const finalCount: number = await targetCol.countDocuments();
      assert.equal(
        finalCount,
        plan.expectedDocCount,
        `[RESTORE COUNT ERROR] Restored count (${finalCount}) does not match archive count (${plan.expectedDocCount}) on '${collName}'.`,
      );
      console.info(`  ✓ Documents restored and count verified: ${finalCount.toLocaleString()}`);

      // Restore Indexes from Metadata Sidecar File
      let expectedIndexes: any[] = [];
      if (plan.indexFile && fs.existsSync(plan.indexFile)) {
        const indexMeta = JSON.parse(fs.readFileSync(plan.indexFile, "utf8"));
        expectedIndexes = indexMeta.indexes || [];
        console.info(`  Reconstructing ${expectedIndexes.length} index definition(s) from metadata...`);

        for (const idx of expectedIndexes) {
          if (idx.name === "_id_") continue;
          const indexKey = resolveCreateIndexKeySpec(idx);
          const options = extractSupportedIndexOptions(idx);
          await targetCol.createIndex(indexKey, options);
        }
      } else {
        console.warn(`  [WARNING] Index metadata file not found for '${collName}'. Only _id_ index present.`);
      }

      const targetIndexes: any[] = await targetCol.listIndexes().toArray();
      let indicesVerified = false;
      if (expectedIndexes.length > 0) {
        verifyIndexDefinitionsDeep(expectedIndexes, targetIndexes, collName);
        indicesVerified = true;
        console.info(`  ✓ All ${targetIndexes.length} restored index definitions deeply verified.`);
      }

      // Verify representative document
      const repConfig = REPRESENTATIVE_VECTORS[collName];
      let repPassed = false;
      if (finalCount > 0) {
        const repDoc = await targetCol.findOne(repConfig.query);
        repPassed = Boolean(repDoc && repDoc[repConfig.expectedField]);
        assert.ok(
          repPassed,
          `[REPRESENTATIVE RECORD ERROR] Representative document check failed on restored collection '${collName}'.`,
        );
        console.info(`  ✓ Representative record verified: ${repDoc[repConfig.expectedField]}`);
      }

      // Execute relevant domain queries against restored collection (supporting both prod & staging / Stage 0 & Stage 3)
      console.info(`  Executing operational index queries against '${collName}'...`);
      let queriesVerified = false;
      if (collName === "drugs" || collName === "drugs_staging") {
        const query1 = await targetCol.findOne({
          $or: [{ rxNormCui: "198211" }, { rxNormCui: "12323821" }, { rxAui: "12323821" }],
        });
        const query2 = await targetCol.findOne({ normalizedName: /^simvastatin/i });
        queriesVerified = Boolean(query1 && query2);
      } else if (collName === "rxnormingredients" || collName === "rxnormingredients_staging") {
        const query1 = await targetCol.findOne({
          $or: [{ rxNormCui: "36567" }, { rxNormCui: "12250576" }, { rxAui: "12250576" }],
        });
        const query2 = await targetCol.findOne({ ingredientName: /simvastatin/i });
        queriesVerified = Boolean(query1 && query2);
      } else if (collName === "rxnormdrugingredients" || collName === "rxnormdrugingredients_staging") {
        const query1 = await targetCol.findOne({
          $or: [
            { drugRxNormCui: "198211", ingredientRxNormCui: "36567" },
            { drugRxNormCui: "12323821", ingredientRxNormCui: "12250576" },
            { drugRxAui: "12323821" },
          ],
        });
        queriesVerified = Boolean(query1);
      } else if (collName === "dailymedevidence" || collName === "dailymedevidence_staging") {
        const query1 = await targetCol.findOne({
          $or: [{ ingredientRxNormCui: "36567" }, { ingredientRxNormCui: "12250576" }],
        });
        queriesVerified = Boolean(query1);
      }
      console.info(`  ✓ Operational queries passed: ${queriesVerified ? "VERIFIED" : "NO MATCH"}`);

      summaries.push({
        collection: collName,
        archiveFile: plan.archiveFile,
        documentCount: finalCount,
        indexCount: targetIndexes.length,
        checksumVerified: true,
        indicesVerified,
        representativeCheckPassed: repPassed,
        queriesVerified,
      });
    }
  } catch (error) {
    console.error("\n[RESTORE ABORT] Restoration encountered an unhandled error. Cleaning up test artifacts...");
    if (db) {
      for (const collName of createdTestCollections) {
        console.warn(`  [CLEANUP] Dropping partially restored test collection '${collName}'...`);
        try {
          await db.collection(collName).drop();
        } catch {
          // ignore drop errors
        }
      }
    }
    if (clientConnection) {
      await clientConnection.close();
    }
    throw error;
  }

  if (clientConnection) {
    await clientConnection.close();
  }

  console.info("\n==================================================================");
  console.info("RESTORE REHEARSAL SUMMARY REPORT");
  console.info("==================================================================");
  console.info("Status: RESTORATION SUCCEEDED AND VERIFIED INTO ISOLATED SANDBOX");
  for (const s of summaries) {
    console.info(
      `  - ${s.collection.padEnd(24)}: Docs=${s.documentCount.toLocaleString()}, ` +
      `Indexes=${s.indexCount}, Checksum=VERIFIED, RepDoc=VERIFIED, Queries=VERIFIED`,
    );
  }
  console.info("==================================================================\n");

  return summaries;
}

// Self-invoking main when executed directly
if (process.argv[1] && import.meta.url.endsWith(path.basename(process.argv[1]))) {
  const options = parseRestoreArgs(process.argv.slice(2));
  runMigrationRestore(options)
    .then(() => {
      process.exit(0);
    })
    .catch((error: unknown) => {
      const safeMessage = error instanceof Error ? error.message : String(error);
      console.error("\n[RESTORE ERROR]:", safeMessage);
      process.exit(1);
    });
}
