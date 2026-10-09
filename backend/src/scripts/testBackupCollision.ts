import assert from "node:assert/strict";
import { parseArgs, sanitizeMongoUri } from "./backupMigrationCollections.js";

function testBackupLogic(): void {
  console.info("Testing backup script CLI argument parsing and safety sanitization...");

  // 1. Test CLI argument defaults
  const defaultOpts = parseArgs([]);
  assert.equal(defaultOpts.isDryRun, true, "Must default to dry-run mode when no flags passed.");
  assert.equal(defaultOpts.confirmBackup, false, "confirmBackup must be false by default.");
  assert.ok(defaultOpts.timestamp.length > 0, "Must generate default timestamp.");

  // 2. Test execution flag requires BOTH --execute and --confirm-backup
  const execOnlyOpts = parseArgs(["--execute"]);
  assert.equal(execOnlyOpts.isDryRun, true, "Must remain dry-run if --confirm-backup is omitted.");

  const confirmOnlyOpts = parseArgs(["--confirm-backup"]);
  assert.equal(confirmOnlyOpts.isDryRun, true, "Must remain dry-run if --execute is omitted.");

  const fullOptIn = parseArgs(["--execute", "--confirm-backup"]);
  assert.equal(fullOptIn.isDryRun, false, "Must enable execution only when BOTH flags are provided.");
  assert.equal(fullOptIn.confirmBackup, true);

  // 3. Test URI masking
  const testUri = "mongodb+srv://admin_user:SuperSecretPassword123@cluster0.mongodb.net/drug_interaction_platform?retryWrites=true";
  const masked = sanitizeMongoUri(testUri);
  assert.ok(!masked.includes("SuperSecretPassword123"), "Masked URI must not contain password.");
  assert.ok(masked.includes("admin_user:***@cluster0.mongodb.net"), "Masked URI must mask credentials.");

  console.info("✓ Backup script safety, dry-run defaults, and credential sanitization tests PASSED.");
}

testBackupLogic();
