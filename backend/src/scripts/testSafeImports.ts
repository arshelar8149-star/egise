import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import mongoose from "mongoose";

async function verifySafeImports(): Promise<void> {
  console.info("\n=== VERIFYING MODULE IMPORT SAFETY & DIRECT-EXECUTION GUARDS ===\n");

  // 1. Initial State Checks
  assert.equal(
    mongoose.connection.readyState,
    0,
    "Mongoose must initially be disconnected (0)",
  );

  const coldStorageDir = path.resolve(process.cwd(), "backups", "cold_storage");
  const initialFiles = fs.existsSync(coldStorageDir) ? fs.readdirSync(coldStorageDir) : [];

  // 2. Import modules
  console.info("[Import 1/4] Importing generateSyntheticRestoreFixtures...");
  const synModule = await import("./generateSyntheticRestoreFixtures.js");
  assert.equal(
    typeof synModule.generateSyntheticFixtures,
    "function",
    "generateSyntheticFixtures must be exported as a function",
  );

  console.info("[Import 2/4] Importing verifyStagingMigration...");
  const migModule = await import("./verifyStagingMigration.js");
  assert.equal(
    typeof migModule.verifyStagingMigration,
    "function",
    "verifyStagingMigration must be exported as a function",
  );

  console.info("[Import 3/4] Importing testDrugLookupCompatibility...");
  const lookupModule = await import("./testDrugLookupCompatibility.js");
  assert.equal(
    typeof lookupModule.runDrugLookupCompatibilityTests,
    "function",
    "runDrugLookupCompatibilityTests must be exported as a function",
  );

  console.info("[Import 4/4] Importing testTwosidesBidirectional...");
  const twosidesModule = await import("./testTwosidesBidirectional.js");
  assert.equal(
    typeof twosidesModule.runBidirectionalTwosidesTests,
    "function",
    "runBidirectionalTwosidesTests must be exported as a function",
  );

  // 3. Post-Import State Assertions
  assert.equal(
    mongoose.connection.readyState,
    0,
    `MongoDB connection state must remain 0 (disconnected). Actual state: ${mongoose.connection.readyState}`,
  );
  console.info("  ✓ Database Isolation: Zero MongoDB connections established during imports.");

  const currentFiles = fs.existsSync(coldStorageDir) ? fs.readdirSync(coldStorageDir) : [];
  assert.deepEqual(
    currentFiles,
    initialFiles,
    "Cold storage filesystem must remain completely untouched during imports.",
  );
  console.info("  ✓ Filesystem Isolation: Zero synthetic backup files or artifacts generated.");

  console.info("\n==================================================================");
  console.info("ALL DIRECT-EXECUTION GUARDS VERIFIED: MODULES ARE 100% IMPORT-SAFE!");
  console.info("==================================================================\n");
}

verifySafeImports().catch((err) => {
  console.error("\n[IMPORT SAFETY FAILURE]:", err);
  process.exit(1);
});
