import assert from "node:assert/strict";
import mongoose from "mongoose";
import { DDInterInteractionModel } from "../models/ddinterInteraction.js";
import {
  createNamePairKey,
  fetchBatchedDDInterInteractions,
  getDDInterAliasPairKeys,
  getDDInterNameLookupCandidates,
} from "../routes/interactionRoutes.js";
import { buildInteractionExplanation } from "../services/interactionExplanationService.js";

async function run() {
  console.log("=== CLIN-01: Aspirin <-> Acetylsalicylic Acid DDInter Tests ===");

  // 1. Exact alias expansion (bidirectional, no unrelated expansion)
  assert.deepEqual(
    getDDInterNameLookupCandidates("aspirin"),
    ["aspirin", "acetylsalicylic acid"],
  );
  assert.deepEqual(
    getDDInterNameLookupCandidates("Acetylsalicylic acid"),
    ["acetylsalicylic acid", "aspirin"],
  );
  assert.deepEqual(getDDInterNameLookupCandidates("warfarin"), ["warfarin"]);
  assert.deepEqual(getDDInterNameLookupCandidates("simvastatin"), ["simvastatin"]);
  assert.deepEqual(getDDInterNameLookupCandidates("ibuprofen"), ["ibuprofen"]);

  // 2. Alias pair keys preserve deterministic ordering and deduplicate
  const keysForward = getDDInterAliasPairKeys("warfarin", "aspirin");
  const keysReverse = getDDInterAliasPairKeys("aspirin", "warfarin");
  assert.deepEqual(keysForward, keysReverse);
  assert.deepEqual(keysForward, [
    createNamePairKey("warfarin", "aspirin"),
    createNamePairKey("warfarin", "acetylsalicylic acid"),
  ]);
  assert.deepEqual(getDDInterAliasPairKeys("aspirin", "acetylsalicylic acid"), []);
  assert.deepEqual(getDDInterAliasPairKeys("simvastatin", "amiodarone"), [
    createNamePairKey("simvastatin", "amiodarone"),
  ]);

  // 3. No false-positive matches on partial/unrelated names
  assert.deepEqual(getDDInterNameLookupCandidates("aspirin-like"), ["aspirin-like"]);
  assert.deepEqual(getDDInterNameLookupCandidates("salicylic acid"), ["salicylic acid"]);
  assert.deepEqual(getDDInterNameLookupCandidates("salsalate"), ["salsalate"]);

  // 4. Batched DDInter query expands aspirin -> acetylsalicylic acid in indexed and regex modes
  const capturedQueries: Array<Record<string, unknown>> = [];
  const warfarinAsaRecord = {
    ddinterIdA: "DDInter1951",
    drugA: "Warfarin",
    drugANormalized: "warfarin",
    ddinterIdB: "DDInter20",
    drugB: "Acetylsalicylic acid",
    drugBNormalized: "acetylsalicylic acid",
    level: "Major",
    sourceName: "DDInter",
    sourceVersion: "2.0",
    isActive: true,
  };

  const originalFind = DDInterInteractionModel.find;
  (DDInterInteractionModel as unknown as { find: typeof originalFind }).find = ((
    query: Record<string, unknown>,
  ) => {
    capturedQueries.push(query);
    return {
      select: () => ({
        lean: async () => [warfarinAsaRecord],
      }),
    };
  }) as unknown as typeof originalFind;

  try {
    // Indexed normalized mode
    const indexedRows = await fetchBatchedDDInterInteractions(
      [{ firstName: "warfarin", secondName: "aspirin" }],
      { dbKey: "test", hasNormalizedFields: true, hasNormalizedIndex: true, hasPopulatedCuis: false, checkedAtMs: Date.now() },
    );
    assert.equal(indexedRows.length, 1);
    const orIndexed = capturedQueries[0].$or as Array<Record<string, unknown>>;
    assert.ok(
      orIndexed.some(
        (c) => c.drugANormalized === "warfarin" && c.drugBNormalized === "acetylsalicylic acid",
      ),
      "Indexed query must include warfarin + acetylsalicylic acid",
    );
    assert.ok(
      orIndexed.some(
        (c) => c.drugANormalized === "acetylsalicylic acid" && c.drugBNormalized === "warfarin",
      ),
      "Indexed query must include bidirectional acetylsalicylic acid + warfarin",
    );

    // Self-pair across alias should produce zero DB queries
    const selfAliasRows = await fetchBatchedDDInterInteractions(
      [{ firstName: "aspirin", secondName: "acetylsalicylic acid" }],
      { dbKey: "test", hasNormalizedFields: true, hasNormalizedIndex: true, hasPopulatedCuis: false, checkedAtMs: Date.now() },
    );
    assert.equal(selfAliasRows.length, 0);
    assert.equal(capturedQueries.length, 1);

    // Legacy regex fallback mode
    await fetchBatchedDDInterInteractions(
      [{ firstName: "aspirin", secondName: "warfarin" }],
      { dbKey: "test", hasNormalizedFields: false, hasNormalizedIndex: false, hasPopulatedCuis: false, checkedAtMs: Date.now() },
    );
    assert.equal(capturedQueries.length, 2);
    const orRegex = capturedQueries[1].$or as Array<Record<string, unknown>>;
    assert.ok(
      orRegex.some((c) => JSON.stringify(c).includes("acetylsalicylic")),
      "Regex fallback must include acetylsalicylic acid",
    );
  } finally {
    (DDInterInteractionModel as unknown as { find: typeof originalFind }).find = originalFind;
  }

  // 5. Original DDInter source names & IDs preserved when generating explanation
  const exp = buildInteractionExplanation(
    "11289",
    "1191",
    warfarinAsaRecord as never,
    [],
    new Map([
      ["11289", "warfarin"],
      ["1191", "aspirin"],
    ]),
  );
  assert.equal(exp.answers.isInteraction.answer, "Yes, there is an interaction between warfarin and aspirin.");
  assert.equal(exp.answers.severity.answer, "Major");
  assert.ok(
    exp.evidenceSources.some((s) => s.includes("DDInter1951 / DDInter20")),
    "Must cite original DDInter1951 / DDInter20 identifiers",
  );
  assert.equal(warfarinAsaRecord.drugB, "Acetylsalicylic acid");

  // 6. Read-only live Atlas check: verify Warfarin+Aspirin resolves DDInter1951/DDInter20 Major
  //    and unrelated pairs remain intact (only runs when MONGODB_URI is set)
  if (process.env.RUN_READONLY_ATLAS_TEST === "true" && process.env.MONGODB_URI) {
    await mongoose.connect(process.env.MONGODB_URI, { autoIndex: false });
    try {
      const rows = await fetchBatchedDDInterInteractions([
        { firstName: "warfarin", secondName: "aspirin" },
        { firstName: "simvastatin", secondName: "amiodarone" },
        { firstName: "atorvastatin", secondName: "clarithromycin" },
        { firstName: "ibuprofen", secondName: "naproxen" },
        { firstName: "colchicine", secondName: "clarithromycin" },
      ]);
      const byPair = new Map<string, typeof rows[number]>();
      for (const r of rows) {
        byPair.set(createNamePairKey(r.drugA, r.drugB), r);
      }
      const wa = byPair.get(createNamePairKey("warfarin", "acetylsalicylic acid"));
      assert.ok(wa, "Must find Warfarin + Acetylsalicylic acid in DDInter");
      assert.equal(wa.ddinterIdA, "DDInter1951");
      assert.equal(wa.ddinterIdB, "DDInter20");
      assert.equal(wa.drugB, "Acetylsalicylic acid");
      assert.equal(wa.level, "Major");
      assert.equal(byPair.get(createNamePairKey("simvastatin", "amiodarone"))?.level, "Major");
      assert.equal(byPair.get(createNamePairKey("atorvastatin", "clarithromycin"))?.level, "Major");
      assert.equal(byPair.get(createNamePairKey("ibuprofen", "naproxen"))?.level, "Moderate");
      assert.equal(byPair.get(createNamePairKey("colchicine", "clarithromycin"))?.level, "Major");
      console.log("  ✓ Live read-only Atlas verification passed (5/5 pairs exact)");
    } finally {
      await mongoose.disconnect();
    }
  }

  console.log("  ✓ All CLIN-01 unit & mock assertions passed.");
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
