import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import mongoose from "mongoose";

const BACKEND_ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../..",
);
import { DailyMedEvidenceModel } from "../models/dailyMedEvidence.js";
import {
  getDDInterSeverityRank,
  indexDDInterRecordsByPairKey,
  createNamePairKey,
  shouldReplaceDDInterRecord,
} from "../routes/interactionRoutes.js";
import {
  clearDrugInfoDailyMedCache,
  extractDailyMedEvidenceForIngredients,
  getDrugInfoDailyMedCacheSize,
} from "../services/drugInformationService.js";
import {
  resolveDrugIdentifiersBatch,
  type RxNormStoreAdapter,
} from "../services/rxNormResolutionService.js";
import {
  isCombinationProductMinConcept,
  mapRxClassPayloadForIngredient,
} from "./importDrugClassifications.js";

async function run() {
  console.log("=== Wave 2B Clinical Evidence Remediation Tests ===");

  // ---------------------------------------------------------------------------
  // 1. BE-28D-01: ddinterByPairKey highest-severity & deterministic tie-breaking
  // ---------------------------------------------------------------------------
  assert.equal(getDDInterSeverityRank("Major"), 4);
  assert.equal(getDDInterSeverityRank("Moderate"), 3);
  assert.equal(getDDInterSeverityRank("Minor"), 2);
  assert.equal(getDDInterSeverityRank("Unknown"), 1);
  assert.equal(getDDInterSeverityRank(undefined), 0);

  const recMinor = {
    ddinterIdA: "DDInter100",
    drugA: "DrugA",
    drugANormalized: "druga",
    ddinterIdB: "DDInter200",
    drugB: "DrugB",
    drugBNormalized: "drugb",
    level: "Minor",
    sourceName: "DDInter",
    sourceVersion: "2.0",
    isActive: true,
  };
  const recMajor = {
    ddinterIdA: "DDInter999",
    drugA: "DrugA",
    drugANormalized: "druga",
    ddinterIdB: "DDInter888",
    drugB: "DrugB",
    drugBNormalized: "drugb",
    level: "Major",
    sourceName: "DDInter",
    sourceVersion: "2.0",
    isActive: true,
  };
  const recMajorTieBetter = {
    ...recMajor,
    ddinterIdA: "DDInter101",
    ddinterIdB: "DDInter200",
  };
  assert.equal(shouldReplaceDDInterRecord(recMinor as never, recMajor as never), true);
  assert.equal(shouldReplaceDDInterRecord(recMajor as never, recMinor as never), false);
  assert.equal(
    shouldReplaceDDInterRecord(recMajor as never, recMajorTieBetter as never),
    true,
  );

  // Order invariance: Minor -> Major and Major -> Minor both keep Major
  const idx1 = indexDDInterRecordsByPairKey([recMinor, recMajor] as never);
  const idx2 = indexDDInterRecordsByPairKey([recMajor, recMinor] as never);
  const pk = createNamePairKey("druga", "drugb");
  assert.equal(idx1.ddinterByPairKey.get(pk)?.level, "Major");
  assert.equal(idx2.ddinterByPairKey.get(pk)?.level, "Major");
  // Tie invariance: equal severity always keeps smaller ID pair regardless of input order
  const tie1 = indexDDInterRecordsByPairKey([recMajor, recMajorTieBetter] as never);
  const tie2 = indexDDInterRecordsByPairKey([recMajorTieBetter, recMajor] as never);
  assert.equal(tie1.ddinterByPairKey.get(pk)?.ddinterIdA, "DDInter101");
  assert.equal(tie2.ddinterByPairKey.get(pk)?.ddinterIdA, "DDInter101");
  console.log("  ✓ BE-28D-01 passed (highest severity + deterministic tie-break)");

  // ---------------------------------------------------------------------------
  // 2. BE-28C-04: tightened expectedName stopword matching + url_param collision guard
  // ---------------------------------------------------------------------------
  const fakeStore: RxNormStoreAdapter = {
    detectStage: async () => "stage3_canonical_rxcui",
    findDrugsByField: async (field, ids) =>
      field === "rxAui" && ids.includes("2180558")
        ? [
            {
              _id: "id-azelastine",
              rxNormCui: "197395",
              rxAui: "2180558",
              displayName: "azelastine 0.1% Nasal Spray",
              brandNames: ["Astelin"],
            },
          ]
        : [],
    findDrugsByBrandSbd: async (ids, field) =>
      field === "sbdRxNormCui" && ids.includes("2180558")
        ? [
            {
              _id: "id-gloperba",
              rxNormCui: "2118892",
              displayName: "colchicine 0.12 MG/ML Oral Solution",
              brandNames: ["Gloperba"],
              brandProducts: [
                {
                  sbdRxNormCui: "2180558",
                  brandName: "Gloperba",
                  normalizedBrandName: "gloperba",
                },
              ],
            },
          ]
        : [],
    findMappingsByField: async (field, ids) =>
      field === "drugRxNormCui" && (ids.includes("2180558") || ids.includes("2118892"))
        ? [
            {
              drugRxNormCui: "2180558",
              drugRxAui: "12345678",
              ingredientRxNormCui: "2683",
              ingredientRxAui: "12253274",
              drugName: "colchicine 0.12 MG/ML Oral Solution",
              ingredientName: "colchicine",
              isActive: true,
            },
            {
              drugRxNormCui: "2118892",
              drugRxAui: "12345679",
              ingredientRxNormCui: "2683",
              ingredientRxAui: "12253274",
              drugName: "colchicine 0.12 MG/ML Oral Solution",
              ingredientName: "colchicine",
              isActive: true,
            },
          ]
        : [],
    findIngredientsByField: async (field, ids) =>
      field === "rxNormCui" && ids.includes("2683")
        ? [{ rxNormCui: "2683", ingredientName: "colchicine", isActive: true }]
        : [],
  };

  // Generic stopwords MUST NOT silently disambiguate a colliding identifier
  for (const genericExpected of ["oral", "solution", "acid", "tablet", "sodium", "hydrochloride"]) {
    const res = await resolveDrugIdentifiersBatch(
      [{ identifier: "2180558", namespace: "unknown", source: "url_param", expectedName: genericExpected }],
      { storeOverride: fakeStore, stageOverride: "stage3_canonical_rxcui" },
    );
    assert.equal(
      res.entries[0].status,
      "ambiguous_namespace_collision",
      `Generic token '${genericExpected}' MUST NOT disambiguate collision 2180558`,
    );
  }
  // Distinctive real brand/drug name MUST still disambiguate
  const goodDisamb = await resolveDrugIdentifiersBatch(
    [{ identifier: "2180558", namespace: "unknown", source: "history_record", expectedName: "Gloperba" }],
    { storeOverride: fakeStore, stageOverride: "stage3_canonical_rxcui" },
  );
  assert.equal(goodDisamb.entries[0].status, "resolved");
  assert.equal(goodDisamb.entries[0].resolvedNamespace, "rxcui");
  // Negative check: verify drugRoutes.ts sanitizes untrusted query source=rxnorm_catalog
  const drugRoutesSource = fs.readFileSync(
    path.join(BACKEND_ROOT, "src/routes/drugRoutes.ts"),
    "utf8",
  );
  assert.match(
    drugRoutesSource,
    /rawRequestedSource\s*===\s*"rxnorm_catalog"\s*\?\s*"url_param"/,
    "drugRoutes.ts must downgrade untrusted client source=rxnorm_catalog to url_param",
  );
  console.log("  ✓ BE-28C-04 passed (stopword collision rejection + client source guard)");

  // ---------------------------------------------------------------------------
  // 3. BE-28C-01: combo-product minConcept exclusion verified on real cached RxClass JSON
  // ---------------------------------------------------------------------------
  assert.equal(isCombinationProductMinConcept({ name: "ibuprofen 400 MG / oxycodone hydrochloride 5 MG Oral Tablet", tty: "SCD" }), true);
  assert.equal(isCombinationProductMinConcept({ name: "amlodipine 2.5 MG / atorvastatin 40 MG Oral Tablet", tty: "SCD" }), true);
  assert.equal(isCombinationProductMinConcept({ name: "sample pack", tty: "BPCK" }), true);
  assert.equal(isCombinationProductMinConcept({ name: "sample pack", tty: "GPCK" }), true);
  assert.equal(isCombinationProductMinConcept({ name: "ibuprofen 200 MG Oral Tablet", tty: "SCD" }), false);
  assert.equal(isCombinationProductMinConcept({ name: "simvastatin", tty: "IN" }), false);

  const cacheDir = path.join(BACKEND_ROOT, "backups/rxclass_cache");
  if (fs.existsSync(cacheDir)) {
    const loadMapped = (cui: string, name: string) => {
      const raw = JSON.parse(fs.readFileSync(path.join(cacheDir, `in_${cui}.json`), "utf8"));
      const payload = raw?.payload ?? raw;
      return mapRxClassPayloadForIngredient({
        ingredientRxNormCui: cui,
        ingredientName: name,
        payload,
        sourceVersion: "2026-12-07",
        apiVersion: "3.1",
        retrievedAt: new Date("2026-12-20T00:00:00.000Z"),
      });
    };
    const ibu = loadMapped("5640", "ibuprofen");
    const ibuNames = new Set(ibu.records.map((r) => r.className));
    assert.ok(!ibuNames.has("OPIOID ANALGESICS"), "Ibuprofen must NOT inherit OPIOID ANALGESICS from oxycodone combo");
    assert.ok(!ibuNames.has("COLD REMEDIES,OTHER"), "Ibuprofen must NOT inherit COLD REMEDIES,OTHER");
    assert.ok(!ibuNames.has("CNS MEDICATIONS,OTHER"), "Ibuprofen must NOT inherit CNS MEDICATIONS,OTHER");
    assert.ok(ibuNames.has("Nonsteroidal Anti-inflammatory Drug"));
    assert.ok(ibuNames.has("Cyclooxygenase Inhibitors"));
    assert.ok(ibu.excludedByComboProductCount > 0);

    const atorv = loadMapped("83367", "atorvastatin");
    const atorvNames = new Set(atorv.records.map((r) => r.className));
    assert.ok(!atorvNames.has("CALCIUM CHANNEL BLOCKERS"), "Atorvastatin must NOT inherit CCB from amlodipine combo");
    assert.ok(atorvNames.has("HMG-CoA Reductase Inhibitor"));
    assert.ok(atorvNames.has("ANTILIPEMIC AGENTS"));

    const sim = loadMapped("36567", "simvastatin");
    assert.ok(sim.records.some((r) => r.className === "HMG-CoA Reductase Inhibitor"));
    assert.ok(sim.records.some((r) => r.className === "ANTILIPEMIC AGENTS"));

    const amio = loadMapped("703", "amiodarone");
    assert.equal(amio.excludedByComboProductCount, 0);
    const col = loadMapped("2683", "colchicine");
    assert.ok(col.records.some((r) => r.className === "ANTIGOUT AGENTS"));
    console.log(
      `  ✓ BE-28C-01 passed (ibu combo dropped=${ibu.excludedByComboProductCount}, atorv combo dropped=${atorv.excludedByComboProductCount}, valid classes preserved)`,
    );
  }

  // ---------------------------------------------------------------------------
  // 4. BE-28C-02: metadata-validated cache, O(n) dedupe, invalidation & originalText kept
  // ---------------------------------------------------------------------------
  clearDrugInfoDailyMedCache();
  let fullSectionFetchCount = 0;
  let currentUpdatedAt = new Date("2026-12-01T00:00:00.000Z");
  const mockDocs = [
    {
      _id: "dm-1",
      ingredientRxNormCui: "36567",
      ingredientName: "simvastatin",
      labelTitle: "Simvastatin SPL 1",
      setId: "set-sim-1",
      publishedDate: "2026-12-01",
      updatedAt: currentUpdatedAt,
      sections: [
        { title: "5.1 Myopathy", text: "Simvastatin occasionally causes myopathy manifested as muscle pain." },
        { title: "6 ADVERSE REACTIONS", text: "Most common adverse reactions include headache, nausea, and myalgia." },
      ],
      source: { sourceName: "DailyMed", sourceUrl: "https://dailymed.nlm.nih.gov/set-sim-1" },
    },
  ];
  const origDmFind = DailyMedEvidenceModel.find;
  (DailyMedEvidenceModel as unknown as { find: typeof origDmFind }).find = (() => ({
    select: (fields: string) => ({
      lean: async () => {
        if (fields.includes("sections")) {
          fullSectionFetchCount++;
          return mockDocs;
        }
        return mockDocs.map((d) => ({
          _id: d._id,
          ingredientRxNormCui: d.ingredientRxNormCui,
          setId: d.setId,
          publishedDate: d.publishedDate,
          updatedAt: currentUpdatedAt,
        }));
      },
    }),
  })) as unknown as typeof origDmFind;

  try {
    const ingArg = [{ rxNormCui: "36567", ingredientName: "simvastatin", canonicalResolved: true }];
    const first = await extractDailyMedEvidenceForIngredients(ingArg, { stageOverride: "stage3_canonical_rxcui" });
    const second = await extractDailyMedEvidenceForIngredients(ingArg, { stageOverride: "stage3_canonical_rxcui" });
    assert.equal(fullSectionFetchCount, 1, "Second call with unchanged metadata must hit cache without fetching sections");
    assert.equal(getDrugInfoDailyMedCacheSize(), 1);
    assert.ok(first.precautions[0].originalText, "originalText must remain preserved");
    assert.deepEqual(first, second, "Cached and cold outputs must match identically");

    // Mutate version metadata -> must invalidate immediately
    currentUpdatedAt = new Date("2026-12-20T00:00:00.000Z");
    await extractDailyMedEvidenceForIngredients(ingArg, { stageOverride: "stage3_canonical_rxcui" });
    assert.equal(fullSectionFetchCount, 2, "Metadata change must invalidate cache immediately");
    console.log("  ✓ BE-28C-02 mock cache hit/invalidation & originalText preservation passed");
  } finally {
    (DailyMedEvidenceModel as unknown as { find: typeof origDmFind }).find = origDmFind;
    clearDrugInfoDailyMedCache();
  }

  // Optional live read-only Atlas benchmark for simvastatin (35 docs / ~2.46 MB)
  if (process.env.RUN_READONLY_ATLAS_TEST === "true" && process.env.MONGODB_URI) {
    await mongoose.connect(process.env.MONGODB_URI, { autoIndex: false });
    try {
      clearDrugInfoDailyMedCache();
      const simIng = [{ rxNormCui: "36567", ingredientName: "simvastatin", rxAui: "12250576", canonicalResolved: true }];
      const tCold = Date.now();
      const cold = await extractDailyMedEvidenceForIngredients(simIng, { stageOverride: "stage3_canonical_rxcui" });
      const coldMs = Date.now() - tCold;

      const tWarm = Date.now();
      const warm = await extractDailyMedEvidenceForIngredients(simIng, { stageOverride: "stage3_canonical_rxcui" });
      const warmMs = Date.now() - tWarm;

      assert.deepEqual(warm, cold, "Warm cache output must match cold Atlas extraction byte-for-byte");
      assert.ok(cold.precautions.length > 0 && cold.sideEffects.length > 0);
      console.log(
        `  ✓ BE-28C-02 live Atlas simvastatin benchmark: cold=${coldMs}ms, warm=${warmMs}ms, precautions=${cold.precautions.length}, sideEffects=${cold.sideEffects.length}`,
      );
    } finally {
      await mongoose.disconnect();
      clearDrugInfoDailyMedCache();
    }
  }

  console.log("  ✓ All Wave 2B backend remediation assertions passed.");
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
