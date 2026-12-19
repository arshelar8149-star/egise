import "dotenv/config";

import assert from "node:assert/strict";
import express from "express";
import mongoose from "mongoose";

import { connectToDatabase } from "../database.js";
import drugRouter from "../routes/drugRoutes.js";
import {
  ALLOWED_CLASS_SOURCES,
  ALLOWED_CLASS_TYPES,
  NLM_ATTRIBUTION_TEXT,
} from "../models/drugClassification.js";
import {
  fetchDrugClassificationsForIngredients,
  normalizeAndPrioritizeDrugClassifications,
  type DrugClassificationItem,
  type RawDrugClassificationRow,
  type ResolvedIngredient,
} from "../services/drugInformationService.js";

const PRIORITY_RANK: Record<string, number> = {
  EPC: 0,
  VA: 1,
  MOA: 2,
  PE: 3,
};

function assertValidClassificationItems(
  label: string,
  items: Awaited<ReturnType<typeof fetchDrugClassificationsForIngredients>>,
) {
  const allowedSources = new Set<string>(ALLOWED_CLASS_SOURCES);
  const allowedTypes = new Set<string>(ALLOWED_CLASS_TYPES);
  for (const item of items) {
    assert.ok(item.className && !/^unknown\b/i.test(item.className), `${label}: placeholder leaked: ${item.className}`);
    assert.ok(item.classType && allowedTypes.has(item.classType), `${label}: invalid classType: ${item.classType}`);
    assert.ok(item.sourceName && allowedSources.has(item.sourceName), `${label}: unapproved source: ${item.sourceName}`);
    assert.ok(item.rela && !/^ci_/i.test(item.rela), `${label}: ci_* rela leaked: ${item.rela}`);
    assert.ok(item.system, `${label}: missing system label`);
    assert.ok(item.code, `${label}: missing code`);
    assert.ok(item.attribution?.includes("National Library of Medicine"), `${label}: missing NLM attribution`);
  }
}

async function resolveStage3IngredientsReadOnly(
  db: mongoose.mongo.Db,
  identifier: string,
  conceptType: "SCD" | "SBD",
): Promise<ResolvedIngredient[]> {
  let scdCui = identifier;
  if (conceptType === "SBD") {
    const parent = await db.collection("drugs_staging").findOne(
      { "brandProducts.sbdRxNormCui": identifier },
      { projection: { _id: 0, rxNormCui: 1 } },
    );
    assert.ok(parent?.rxNormCui, `SBD ${identifier} must resolve to a parent SCD in drugs_staging`);
    scdCui = String(parent.rxNormCui);
  }
  const rows = await db
    .collection("rxnormdrugingredients_staging")
    .find({ drugRxNormCui: scdCui, isActive: true })
    .project({ _id: 0, ingredientRxNormCui: 1, ingredientName: 1 })
    .toArray();
  return rows.map((r) => ({
    rxNormCui: String(r.ingredientRxNormCui),
    ingredientName: String(r.ingredientName),
    canonicalResolved: true,
    resolutionNamespace: "rxcui" as const,
  }));
}

async function main(): Promise<void> {
  console.log("=== Phase 18: Read-Time Drug Classification Integration Tests ===\n");

  // [1/4] Pure unit tests: filtering, deduplication, priority order
  console.log("[1/4] Testing pure filtering, deduplication & EPC -> VA -> MOA -> PE ordering...");
  const sampleRows: RawDrugClassificationRow[] = [
    { ingredientRxNormCui: "36567", ingredientName: "simvastatin", classCode: "PE1", className: "Decreased Cholesterol Synthesis", classType: "PE", sourceName: "MEDRT", rela: "has_pe", sourceVersion: "2026-12-07" },
    { ingredientRxNormCui: "36567", ingredientName: "simvastatin", classCode: "PE_UNK", className: "Unknown Physiological Effect", classType: "PE", sourceName: "MEDRT", rela: "has_pe" },
    { ingredientRxNormCui: "36567", ingredientName: "simvastatin", classCode: "MOA_CI", className: "Contraindicated MOA", classType: "MOA", sourceName: "MEDRT", rela: "ci_moa" },
    { ingredientRxNormCui: "36567", ingredientName: "simvastatin", classCode: "MOA1", className: "HMG-CoA Reductase Inhibitors", classType: "MOA", sourceName: "MEDRT", rela: "has_moa" },
    { ingredientRxNormCui: "36567", ingredientName: "simvastatin", classCode: "VA1", className: "ANTILIPEMIC AGENTS", classType: "VA", sourceName: "VA", rela: "has_VAClass_extended" },
    { ingredientRxNormCui: "36567", ingredientName: "simvastatin", classCode: "VA1", className: "ANTILIPEMIC AGENTS", classType: "VA", sourceName: "VA", rela: "has_VAClass" },
    { ingredientRxNormCui: "36567", ingredientName: "simvastatin", classCode: "EPC1", className: "HMG-CoA Reductase Inhibitor", classType: "EPC", sourceName: "DAILYMED", rela: "has_epc" },
    { ingredientRxNormCui: "36567", ingredientName: "simvastatin", classCode: "EPC1", className: "HMG-CoA Reductase Inhibitor", classType: "EPC", sourceName: "FDASPL", rela: "has_epc" },
    { ingredientRxNormCui: "36567", ingredientName: "simvastatin", classCode: "D001", className: "Hyperlipidemias", classType: "DISEASE", sourceName: "MEDRT", rela: "may_treat" },
    { ingredientRxNormCui: "36567", ingredientName: "simvastatin", classCode: "C001", className: "Statins", classType: "CHEM", sourceName: "MEDRT", rela: "has_chemical_structure" },
    { ingredientRxNormCui: "36567", ingredientName: "simvastatin", classCode: "C10AA", className: "HMG CoA reductase inhibitors", classType: "ATC1-4", sourceName: "ATC", rela: "" },
    { ingredientRxNormCui: "36567", ingredientName: "simvastatin", classCode: "999", className: "SNOMED Entry", classType: "EPC", sourceName: "SNOMEDCT", rela: "has_epc" },
    { ingredientRxNormCui: "36567", ingredientName: "simvastatin", classCode: "OFF", className: "Inactive Entry", classType: "EPC", sourceName: "FDASPL", rela: "has_epc", isActive: false },
  ];
  const normalized = normalizeAndPrioritizeDrugClassifications(sampleRows, [
    { rxNormCui: "36567", ingredientName: "simvastatin", canonicalResolved: true },
  ]);
  assert.deepEqual(
    normalized.map((i) => i.classType),
    ["EPC", "VA", "MOA", "PE"],
    "Must order strictly EPC -> VA -> MOA -> PE and drop all excluded rows",
  );
  assert.equal(normalized[0].sourceName, "FDASPL", "FDASPL must outrank DAILYMED on duplicate EPC");
  assert.equal(normalized[0].system, "FDA EPC");
  assert.equal(normalized[1].rela, "has_VAClass", "has_VAClass must outrank has_VAClass_extended");
  assert.equal(normalized[1].system, "VA Class");
  assertValidClassificationItems("unit", normalized);
  console.log("  ✓ Filtering, deduplication, source preference, and priority ordering passed.");

  // [2/4] Canonical-only safety: never join legacy RxAUI
  console.log("[2/4] Testing canonical-only join guard (skips unresolved RxAUIs)...");
  let findCalled = false;
  const skipped = await fetchDrugClassificationsForIngredients(
    [{ rxNormCui: "12250300", ingredientName: "legacy-only", canonicalResolved: false }],
    {
      findDocsFn: async () => {
        findCalled = true;
        return [];
      },
    },
  );
  assert.equal(findCalled, false, "Must never query drugclassifications_staging with non-canonical RxAUI");
  assert.deepEqual(skipped, []);
  console.log("  ✓ Unresolved RxAUI guard passed.");

  // [3/4] Live read-only Atlas verification across all 9 required drugs + 3-ingredient Trimbow
  console.log("[3/4] Testing live read-only join against drugclassifications_staging (all 9+ targets)...");
  await connectToDatabase();
  const db = mongoose.connection.db!;
  try {
    const targets: Array<{
      label: string;
      id: string;
      conceptType: "SCD" | "SBD";
      expectMapped: boolean;
      minIngredients?: number;
      expectEpcSubstring?: string;
    }> = [
      { label: "Simvastatin", id: "198211", conceptType: "SCD", expectMapped: true, expectEpcSubstring: "HMG-CoA" },
      { label: "Warfarin", id: "855332", conceptType: "SCD", expectMapped: true, expectEpcSubstring: "Vitamin K Antagonist" },
      { label: "Metformin", id: "861007", conceptType: "SCD", expectMapped: true, expectEpcSubstring: "Biguanide" },
      { label: "Lipitor (atorvastatin)", id: "617314", conceptType: "SBD", expectMapped: true, expectEpcSubstring: "HMG-CoA" },
      { label: "Advil (ibuprofen)", id: "731535", conceptType: "SBD", expectMapped: true, expectEpcSubstring: "Nonsteroidal" },
      { label: "Gloperba (colchicine)", id: "2180558", conceptType: "SBD", expectMapped: true, expectEpcSubstring: "Alkaloid" },
      { label: "Nelkarmi (neladalkib)", id: "2756711", conceptType: "SBD", expectMapped: false },
      { label: "Amoxicillin/clavulanate", id: "562508", conceptType: "SCD", expectMapped: true, minIngredients: 2, expectEpcSubstring: "Penicillin" },
      { label: "3-ingredient combo (APAP/diphenhydramine/PSE)", id: "1291711", conceptType: "SCD", expectMapped: true, minIngredients: 3, expectEpcSubstring: "Histamine-1" },
      { label: "3-ingredient combo (Trimbow)", id: "2747295", conceptType: "SCD", expectMapped: true, minIngredients: 3, expectEpcSubstring: "Corticosteroid" },
    ];

    for (const t of targets) {
      const ings = await resolveStage3IngredientsReadOnly(db, t.id, t.conceptType);
      assert.ok(ings.length > 0, `${t.label}: expected >= 1 active ingredient`);
      if (t.minIngredients) {
        assert.equal(ings.length, t.minIngredients, `${t.label}: expected ${t.minIngredients} ingredients`);
      }

      const items = await fetchDrugClassificationsForIngredients(ings);
      assertValidClassificationItems(t.label, items);

      if (!t.expectMapped) {
        assert.equal(items.length, 0, `${t.label}: must remain unmapped (Classification Not Available)`);
        console.log(`  ✓ ${t.label}: 0 classes (preserves "Classification Not Available")`);
        continue;
      }

      assert.ok(items.length > 0, `${t.label}: expected verified classifications`);
      if (t.expectEpcSubstring) {
        assert.ok(
          items.some((i) => i.classType === "EPC" && i.className.toLowerCase().includes(t.expectEpcSubstring!.toLowerCase())),
          `${t.label}: expected EPC containing '${t.expectEpcSubstring}'`,
        );
      }

      // Check EPC -> VA -> MOA -> PE ordering inside each ingredient
      const seenByIng = new Map<string, number>();
      for (const item of items) {
        const key = item.ingredientRxNormCui ?? "";
        const rank = PRIORITY_RANK[item.classType ?? ""] ?? 99;
        const prev = seenByIng.get(key) ?? -1;
        assert.ok(rank >= prev, `${t.label}: priority order violated for ${key} (${item.classType})`);
        seenByIng.set(key, rank);
      }

      if (t.minIngredients && t.minIngredients > 1) {
        assert.equal(
          seenByIng.size,
          t.minIngredients,
          `${t.label}: expected classifications for ALL ${t.minIngredients} ingredients`,
        );
      }

      const topSample = items.slice(0, 2).map((i) => `${i.system}: ${i.className} [${i.code}] (${i.sourceName})`).join(" | ");
      console.log(`  ✓ ${t.label}: ${items.length} classes across ${seenByIng.size} ing(s) -> ${topSample}`);
    }

    // [4/4] End-to-end read-only Express route GET /api/drugs/:id (against current Stage 0 prod drugs + staging classifications)
    console.log("[4/4] Testing live read-only GET /api/drugs/:id Express route...");
    const app = express();
    app.use("/api/drugs", drugRouter);
    const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
      const s = app.listen(0, "127.0.0.1", () => resolve(s));
    });
    try {
      const addr = server.address() as { port: number };
      const simRes = await fetch(`http://127.0.0.1:${addr.port}/api/drugs/198211?namespace=rxcui`);
      assert.equal(simRes.status, 200, "Stage 0 drug lookup for simvastatin 198211 via rxcui must return 200");
      const simJson = (await simRes.json()) as {
        classifications?: DrugClassificationItem[];
        classificationAttribution?: string;
      };
      assert.ok((simJson.classifications?.length ?? 0) > 0, "Expected hydrated classifications from drugclassifications_staging");
      assert.equal(simJson.classifications?.[0]?.classType, "EPC", "First hydrated classification must be EPC");
      assert.equal(simJson.classificationAttribution, NLM_ATTRIBUTION_TEXT);
      assertValidClassificationItems("HTTP:simvastatin", simJson.classifications ?? []);
      console.log(
        `  ✓ HTTP GET /api/drugs/198211?namespace=rxcui -> 200, ${simJson.classifications?.length} classes, first=${simJson.classifications?.[0]?.className} [${simJson.classifications?.[0]?.code}] (${simJson.classifications?.[0]?.sourceName})`,
      );
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  } finally {
    await mongoose.disconnect();
  }

  console.log("\n=== ALL PHASE 18 READ-TIME CLASSIFICATION TESTS PASSED ===");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
