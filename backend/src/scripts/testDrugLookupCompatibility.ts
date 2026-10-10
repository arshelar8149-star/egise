import "dotenv/config";
import assert from "node:assert/strict";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import express from "express";
import mongoose from "mongoose";
import { connectToDatabase } from "../database.js";
import { DrugModel } from "../models/drug.js";
import drugRouter from "../routes/drugRoutes.js";

interface DrugDetailsResponse {
  displayName: string;
  genericName?: string;
  brandNames: string[];
  synonyms: string[];
  rxNormCui?: string;
  rxAui?: string;
  dosageForm?: string;
  dosageFormCategory?: string;
  route?: string;
  strength?: string;
  sourceIdentifiers: Array<{
    sourceName: string;
    identifier: string;
    sourceVersion?: string;
    sourceUrl?: string;
  }>;
  sourceMetadata: Array<{
    sourceName: string;
    sourceVersion?: string;
    retrievedAt: string;
    sourceLastUpdatedAt?: string;
  }>;
  isActive?: boolean;
}

interface ErrorResponse {
  message: string;
}

export async function runDrugLookupCompatibilityTests(): Promise<void> {
  console.info("\n=== AEGIS TASK 1: BACKWARD-COMPATIBLE DRUG LOOKUP VERIFICATION SUITE ===\n");

  await connectToDatabase();
  const db = mongoose.connection.db;
  if (!db) {
    throw new Error("MongoDB database connection not available.");
  }

  // --------------------------------------------------------------------------
  // Phase 1: Verify Index Safety on $or Query
  // --------------------------------------------------------------------------
  console.info("[Check 1/5] Verifying index coverage and query plan safety...");
  const drugsCol = db.collection("drugs");
  const indexes = await drugsCol.listIndexes().toArray();
  const indexKeys = indexes.map((idx) => Object.keys(idx.key ?? {}).join(","));
  console.info(`  Available indexes on 'drugs': [${indexKeys.join(" | ")}]`);

  const hasRxNormCuiIndex = indexes.some((idx) => idx.key && "rxNormCui" in idx.key);
  const hasRxAuiIndex = indexes.some((idx) => idx.key && "rxAui" in idx.key);

  assert.ok(hasRxNormCuiIndex, "Index on 'rxNormCui' must exist on 'drugs' collection.");
  console.info("  ✓ Index on 'rxNormCui' confirmed.");

  // Also inspect drugs_staging indexes if present
  const existingCollections = await db.listCollections().toArray();
  const stagingExists = existingCollections.some((c) => c.name === "drugs_staging");
  if (stagingExists) {
    const stagingIndexes = await db.collection("drugs_staging").listIndexes().toArray();
    const hasStagingCui = stagingIndexes.some((idx) => idx.key && "rxNormCui" in idx.key);
    const hasStagingAui = stagingIndexes.some((idx) => idx.key && "rxAui" in idx.key);
    assert.ok(hasStagingCui, "Index on 'rxNormCui' must exist on 'drugs_staging'.");
    assert.ok(hasStagingAui, "Index on 'rxAui' must exist on 'drugs_staging'.");
    console.info("  ✓ Staging indexes for both rxNormCui and rxAui confirmed.");
  }

  // Verify explain plan for $or query: must NOT perform a collection scan (COLLSCAN)
  const explainResult = (await drugsCol
    .find({ $or: [{ rxNormCui: "12323821" }, { rxAui: "12323821" }] })
    .explain("executionStats")) as Record<string, unknown>;

  const queryPlanner = (explainResult.queryPlanner ?? {}) as Record<string, unknown>;
  const winningPlan = (queryPlanner.winningPlan ?? {}) as Record<string, unknown>;
  const planStage = JSON.stringify(winningPlan);

  console.info(`  Query plan stage: ${winningPlan.stage ?? "COMPLEX"}`);
  assert.ok(
    !planStage.includes('"stage":"COLLSCAN"'),
    "Query planner must not fall back to unindexed COLLSCAN for $or lookup.",
  );
  console.info("  ✓ Query planner utilizes indexed scan path; COLLSCAN avoided.");

  // --------------------------------------------------------------------------
  // Phase 2: Start Isolated Express HTTP Server
  // --------------------------------------------------------------------------
  const app = express();
  app.use(express.json());
  app.use("/api/drugs", drugRouter);

  const server = http.createServer(app);
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve());
  });

  const address = server.address() as { port: number };
  const port = address.port;
  const baseUrl = `http://127.0.0.1:${port}/api/drugs`;
  console.info(`  Test HTTP server running at ${baseUrl}`);

  try {
    // ------------------------------------------------------------------------
    // Test 2: Legacy RxAUI lookup (Simvastatin 40 MG Oral Tablet: 12323821)
    // ------------------------------------------------------------------------
    console.info("\n[Check 2/5] Testing legacy RxAUI lookup (/api/drugs/12323821)...");
    const legacyRes = await fetch(`${baseUrl}/12323821`);
    assert.equal(legacyRes.status, 200, "Legacy RxAUI lookup must return HTTP 200 OK.");
    const legacyData = (await legacyRes.json()) as DrugDetailsResponse;

    assert.ok(legacyData.displayName, "Response must include displayName.");
    assert.match(legacyData.displayName, /Simvastatin/i, "Must resolve Simvastatin by RxAUI.");
    assert.ok(Array.isArray(legacyData.brandNames), "brandNames must be an array.");
    assert.ok(Array.isArray(legacyData.synonyms), "synonyms must be an array.");
    assert.ok(Array.isArray(legacyData.sourceIdentifiers), "sourceIdentifiers must be an array.");
    assert.ok(Array.isArray(legacyData.sourceMetadata), "sourceMetadata must be an array.");
    assert.equal(legacyData.dosageForm, "Tablet", "Must resolve correct dosage form.");
    assert.equal(legacyData.route, "Oral", "Must resolve correct route.");
    assert.equal(legacyData.strength, "40 MG", "Must resolve correct strength.");
    console.info(`  ✓ Legacy RxAUI resolved correctly: "${legacyData.displayName}"`);

    // ------------------------------------------------------------------------
    // Test 3: Canonical RxNorm CUI lookup simulation and staging verification
    // ------------------------------------------------------------------------
    console.info("\n[Check 3/5] Testing canonical RxNorm CUI lookup support...");
    if (stagingExists) {
      const stagingSimva = await db.collection("drugs_staging").findOne({ rxNormCui: "198211" });
      assert.ok(stagingSimva, "Simvastatin must exist in staging with canonical rxNormCui: 198211");
      assert.equal(stagingSimva.rxAui, "12323821", "Staging doc must preserve rxAui: 12323821");

      // Verify that the exact dual-lookup query successfully matches both identifiers
      const matchByCanonical = await db.collection("drugs_staging").findOne({
        $or: [{ rxNormCui: "198211" }, { rxAui: "198211" }],
      });
      const matchByLegacy = await db.collection("drugs_staging").findOne({
        $or: [{ rxNormCui: "12323821" }, { rxAui: "12323821" }],
      });
      assert.ok(matchByCanonical, "Dual lookup matches canonical CUI in staged dataset.");
      assert.ok(matchByLegacy, "Dual lookup matches legacy AUI in staged dataset.");
      assert.equal(
        matchByCanonical._id.toString(),
        matchByLegacy._id.toString(),
        "Both lookups must resolve the exact same medication document.",
      );
      console.info("  ✓ Both canonical RxNorm CUI (198211) and legacy RxAUI (12323821) resolve identical document.");
    }

    // ------------------------------------------------------------------------
    // Test 4: Unknown identifier lookup (404 Not Found)
    // ------------------------------------------------------------------------
    console.info("\n[Check 4/5] Testing unknown identifier lookup (/api/drugs/UNKNOWN_NONEXISTENT_99999)...");
    const unknownRes = await fetch(`${baseUrl}/UNKNOWN_NONEXISTENT_99999`);
    assert.equal(unknownRes.status, 404, "Unknown identifier must return HTTP 404 Not Found.");
    const unknownData = (await unknownRes.json()) as ErrorResponse;
    assert.equal(
      unknownData.message,
      "Medication was not found in the indexed AEGIS RxNorm data.",
      "Must return specific 404 error message.",
    );
    console.info(`  ✓ Unknown identifier returned HTTP 404 with message: "${unknownData.message}"`);

    // ------------------------------------------------------------------------
    // Test 5: Empty / Whitespace identifier (400 Bad Request)
    // ------------------------------------------------------------------------
    console.info("\n[Check 5/5] Testing empty/whitespace identifier lookup (/api/drugs/%20%20)...");
    const emptyRes = await fetch(`${baseUrl}/%20%20`);
    assert.equal(emptyRes.status, 400, "Whitespace identifier must return HTTP 400 Bad Request.");
    const emptyData = (await emptyRes.json()) as ErrorResponse;
    assert.equal(emptyData.message, "RxNorm CUI is required.", "Must return expected 400 validation message.");
    console.info(`  ✓ Whitespace identifier returned HTTP 400 with message: "${emptyData.message}"`);

  } finally {
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
    await mongoose.disconnect();
  }

  console.info("\n==================================================================");
  console.info("ALL DRUG LOOKUP BACKWARD-COMPATIBILITY CHECKS PASSED SUCCESSFULLY!");
  console.info("==================================================================\n");
}

const isMain =
  Boolean(process.argv[1]) &&
  ((() => {
    try {
      const currentPath = fileURLToPath(import.meta.url).toLowerCase();
      const entryPath = path.resolve(process.argv[1]).toLowerCase();
      const stripExt = (p: string) => p.replace(/\.[cm]?[jt]sx?$/, "");
      return currentPath === entryPath || stripExt(currentPath) === stripExt(entryPath);
    } catch {
      return false;
    }
  })() ||
    import.meta.url.endsWith(path.basename(process.argv[1])));

if (isMain) {
  void runDrugLookupCompatibilityTests().catch((error) => {
    console.error("Test execution failed:", error);
    process.exitCode = 1;
  });
}

