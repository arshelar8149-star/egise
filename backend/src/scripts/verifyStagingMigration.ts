import "dotenv/config";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import mongoose from "mongoose";
import { connectToDatabase } from "../database.js";
import { loadAuiToCuiDictionaries } from "../services/rxNormResolutionService.js";
import {
  RXNORM_SOURCE_VERSION,
  parseRxNormConsoFile,
  resolveRxNormRrfDir,
} from "../services/rxNormRrfBrandService.js";
import {
  STAGING_INDEX_SPECS,
  type StagingCollectionName,
  type StagingIndexSpec,
} from "./stageRxNormMigration.js";

export type StagingVerificationPhase =
  | "stage3_baseline_parity"
  | "dec2026_enrichment";

export type IndexDescriptor = {
  name?: string;
  key?: Record<string, unknown>;
  unique?: boolean;
  sparse?: boolean;
  weights?: Record<string, unknown>;
};

export type VerifyCollectionLike = {
  countDocuments: (filter?: Record<string, unknown>) => Promise<number>;
  find: (
    filter?: Record<string, unknown>,
    options?: Record<string, unknown>,
  ) => {
    project?: (proj: Record<string, unknown>) => { toArray: () => Promise<Array<Record<string, unknown>>> };
    toArray: () => Promise<Array<Record<string, unknown>>>;
  };
  findOne: (filter: Record<string, unknown>) => Promise<Record<string, unknown> | null>;
  distinct: (field: string) => Promise<unknown[]>;
  aggregate: (pipeline: Array<Record<string, unknown>>) => {
    toArray: () => Promise<Array<Record<string, unknown>>>;
  };
  indexes: () => Promise<IndexDescriptor[]>;
};

export type VerifyStagingDbLike = {
  collection: (name: string) => VerifyCollectionLike;
};

export type VerifyStagingOptions = {
  dbOverride?: VerifyStagingDbLike;
  phase?: StagingVerificationPhase;
  auiToCuiOverride?: Map<string, string>;
  activeDecCuisOverride?: {
    activeScds: Set<string>;
    activeIns: Set<string>;
  };
};

function keysMatchInOrder(
  actualKey: Record<string, unknown> | undefined,
  expectedKey: Record<string, 1 | "text">,
): boolean {
  if (!actualKey) return false;
  const actualEntries = Object.entries(actualKey);
  const expectedEntries = Object.entries(expectedKey);
  if (actualEntries.length !== expectedEntries.length) {
    return false;
  }
  return expectedEntries.every(
    ([k, v], idx) => actualEntries[idx]?.[0] === k && actualEntries[idx]?.[1] === v,
  );
}

/**
 * Validates that a collection's actual MongoDB indexes include every required
 * schema index with matching unique and sparse constraints. Throws on mismatch.
 */
export function assertCollectionIndexesMatch(
  collectionName: StagingCollectionName,
  actualIndexes: IndexDescriptor[],
  specs: StagingIndexSpec[] = STAGING_INDEX_SPECS[collectionName],
): void {
  for (const spec of specs) {
    let matched: IndexDescriptor | undefined;

    if (spec.textFields && spec.textFields.length > 0) {
      matched = actualIndexes.find(
        (idx) =>
          idx.key?._fts === "text" &&
          spec.textFields!.every((field) => field in (idx.weights ?? {})),
      );
    } else {
      matched = actualIndexes.find((idx) => keysMatchInOrder(idx.key, spec.key));
    }

    assert.ok(
      matched,
      `Missing required index "${spec.name}" (${JSON.stringify(spec.key)}) on ${collectionName}.`,
    );

    const expectedUnique = Boolean(spec.options?.unique);
    const actualUnique = Boolean(matched.unique);
    assert.equal(
      actualUnique,
      expectedUnique,
      `Index "${spec.name}" on ${collectionName} unique constraint mismatch: expected unique=${expectedUnique}, got unique=${actualUnique}.`,
    );

    const expectedSparse = Boolean(spec.options?.sparse);
    const actualSparse = Boolean(matched.sparse);
    assert.equal(
      actualSparse,
      expectedSparse,
      `Index "${spec.name}" on ${collectionName} sparse option mismatch: expected sparse=${expectedSparse}, got sparse=${actualSparse}.`,
    );
  }
}

export function detectVerificationPhase(params: {
  requestedPhase?: StagingVerificationPhase;
  prodCounts: { drugs: number; ingredients: number; mappings: number };
  stagingCounts: { drugs: number; ingredients: number; mappings: number };
  hasDecVersionInStaging: boolean;
  hasPopulatedBrandsInStaging: boolean;
}): { phase: StagingVerificationPhase; reason: string } {
  if (params.requestedPhase) {
    return {
      phase: params.requestedPhase,
      reason: `explicitly requested (${params.requestedPhase})`,
    };
  }

  if (
    params.hasDecVersionInStaging ||
    params.hasPopulatedBrandsInStaging ||
    params.stagingCounts.drugs > params.prodCounts.drugs ||
    params.stagingCounts.ingredients > params.prodCounts.ingredients ||
    params.stagingCounts.mappings > params.prodCounts.mappings
  ) {
    return {
      phase: "dec2026_enrichment",
      reason: "detected December enrichment markers (expanded counts, brand backfill, or 2026-12-07 metadata)",
    };
  }

  return {
    phase: "stage3_baseline_parity",
    reason: "auto-detected Stage 3 baseline parity state (pre-December enrichment)",
  };
}

function parsePhaseFromArgv(argv: string[]): StagingVerificationPhase | undefined {
  const idx = argv.indexOf("--phase");
  if (idx === -1 || !argv[idx + 1]) return undefined;
  const raw = argv[idx + 1].trim().toLowerCase();
  if (raw === "baseline" || raw === "stage3" || raw === "stage3_baseline_parity") {
    return "stage3_baseline_parity";
  }
  if (raw === "dec2026" || raw === "enrichment" || raw === "dec2026_enrichment") {
    return "dec2026_enrichment";
  }
  throw new Error(
    `Unsupported --phase value "${argv[idx + 1]}". Use "baseline" or "dec2026".`,
  );
}

export async function verifyStagingMigration(
  options: VerifyStagingOptions = {},
): Promise<{ phase: StagingVerificationPhase }> {
  let db: VerifyStagingDbLike;
  if (options.dbOverride) {
    db = options.dbOverride;
  } else {
    await connectToDatabase();
    if (!mongoose.connection.db) {
      throw new Error("MongoDB connection handle not available.");
    }
    db = mongoose.connection.db as unknown as VerifyStagingDbLike;
  }

  const prodDrugsCol = db.collection("drugs");
  const prodIngCol = db.collection("rxnormingredients");
  const prodDrugIngCol = db.collection("rxnormdrugingredients");
  const prodDailyCol = db.collection("dailymedevidence");

  const stagingDrugsCol = db.collection("drugs_staging");
  const stagingIngCol = db.collection("rxnormingredients_staging");
  const stagingDrugIngCol = db.collection("rxnormdrugingredients_staging");
  const stagingDailyCol = db.collection("dailymedevidence_staging");

  const dpsCol = db.collection("drugpairsummaries");
  const ddiCol = db.collection("ddinterinteractions");
  const cieCol = db.collection("clinicalinteractionexplanations");

  // Capture initial production counts cleanly (used in Check 2 & Check 10 without hardcoded totals)
  const [
    prodDrugCount,
    stagingDrugCount,
    prodIngCount,
    stagingIngCount,
    prodDrugIngCount,
    stagingDrugIngCount,
    prodDailyCount,
    stagingDailyCount,
    initialDpsCount,
    initialDdiCount,
    initialCieCount,
    decDrugVersionCount,
    decIngVersionCount,
    decMapVersionCount,
    brandedStagingDrugsCount,
  ] = await Promise.all([
    prodDrugsCol.countDocuments(),
    stagingDrugsCol.countDocuments(),
    prodIngCol.countDocuments(),
    stagingIngCol.countDocuments(),
    prodDrugIngCol.countDocuments(),
    stagingDrugIngCol.countDocuments(),
    prodDailyCol.countDocuments(),
    stagingDailyCol.countDocuments(),
    dpsCol.countDocuments(),
    ddiCol.countDocuments(),
    cieCol.countDocuments(),
    stagingDrugsCol.countDocuments({
      "sourceIdentifiers.sourceVersion": RXNORM_SOURCE_VERSION,
    }),
    stagingIngCol.countDocuments({ sourceVersion: RXNORM_SOURCE_VERSION }),
    stagingDrugIngCol.countDocuments({ sourceVersion: RXNORM_SOURCE_VERSION }),
    stagingDrugsCol.countDocuments({ "brandNames.0": { $exists: true } }),
  ]);

  const { phase, reason: phaseReason } = detectVerificationPhase({
    requestedPhase: options.phase,
    prodCounts: {
      drugs: prodDrugCount,
      ingredients: prodIngCount,
      mappings: prodDrugIngCount,
    },
    stagingCounts: {
      drugs: stagingDrugCount,
      ingredients: stagingIngCount,
      mappings: stagingDrugIngCount,
    },
    hasDecVersionInStaging:
      decDrugVersionCount > 0 || decIngVersionCount > 0 || decMapVersionCount > 0,
    hasPopulatedBrandsInStaging: brandedStagingDrugsCount > 0,
  });

  console.info("\n=== AEGIS/EGISE AUTOMATED STAGING VERIFICATION ===");
  console.info(`Validated Phase: ${phase} (${phaseReason})\n`);

  // --------------------------------------------------------------------------
  // Check 1: Source mappings, representative identifiers, and all 17 collisions
  // --------------------------------------------------------------------------
  console.info(`[Check 1/10] [${phase}] Verifying representative drug, ingredient, and all 17 collision boundaries...`);
  const representativeScds = [
    { name: "Simvastatin 40 MG Oral Tablet", canonicalCui: "198211", oldAui: "12323821" },
    { name: "amiodarone hydrochloride 200 MG Oral Tablet", canonicalCui: "833528", oldAui: "12342459" },
    { name: "24 HR verapamil hydrochloride 100 MG Extended Release Oral Capsule", canonicalCui: "897584", oldAui: "12347465" },
    { name: "gemfibrozil 600 MG Oral Tablet", canonicalCui: "310459", oldAui: "12325587" },
    { name: "warfarin sodium 1 MG Oral Tablet", canonicalCui: "855288", oldAui: "12330755" },
    { name: "amlodipine 5 MG Oral Tablet", canonicalCui: "197361", oldAui: "12324179" },
  ];

  for (const rep of representativeScds) {
    const doc = await stagingDrugsCol.findOne({ rxNormCui: rep.canonicalCui });
    assert.ok(doc, `SCD ${rep.name} (canonical CUI ${rep.canonicalCui}) must exist in drugs_staging`);
    assert.equal(doc.rxAui, rep.oldAui, `Traceability rxAui must match ${rep.oldAui}`);
  }

  const representativeIngredients = [
    { name: "simvastatin", canonicalCui: "36567", oldAui: "12250576" },
    { name: "amiodarone", canonicalCui: "703", oldAui: "12250428" },
    { name: "verapamil", canonicalCui: "11170", oldAui: "12253982" },
    { name: "gemfibrozil", canonicalCui: "4719", oldAui: "12252132" },
    { name: "warfarin", canonicalCui: "11289", oldAui: "12253984" },
    { name: "amlodipine", canonicalCui: "17767", oldAui: "12253390" },
    { name: "aspirin", canonicalCui: "1191", oldAui: "12250966" },
    { name: "sildenafil", canonicalCui: "136411", oldAui: "932295" },
  ];

  for (const ing of representativeIngredients) {
    const doc = await stagingIngCol.findOne({ rxNormCui: ing.canonicalCui });
    assert.ok(doc, `Ingredient ${ing.name} (canonical CUI ${ing.canonicalCui}) must exist in rxnormingredients_staging`);
    assert.equal(doc.rxAui, ing.oldAui, `Ingredient rxAui must match ${ing.oldAui}`);
  }

  // Verify all 17 cross-namespace collision boundaries remain cleanly separated in staging
  const drugCollisions = [
    { id: "1442128", expectedCuiName: /diclofenac/i, expectedAuiName: /mycophenolate mofetil/i },
    { id: "1665497", expectedCuiName: /levofloxacin/i, expectedAuiName: /alosetron/i },
  ];
  for (const col of drugCollisions) {
    const asCui = await stagingDrugsCol.findOne({ rxNormCui: col.id });
    const asAui = await stagingDrugsCol.findOne({ rxAui: col.id });
    assert.ok(asCui && asAui, `Collision ID ${col.id} must exist in both rxNormCui and rxAui namespaces in drugs_staging`);
    assert.notEqual(String(asCui._id), String(asAui._id), `Collision ID ${col.id} must resolve to two distinct drug documents`);
    assert.match(String(asCui.displayName), col.expectedCuiName);
    assert.match(String(asAui.displayName), col.expectedAuiName);
  }
  const ingCollisionCui = await stagingIngCol.findOne({ rxNormCui: "1306194" });
  const ingCollisionAui = await stagingIngCol.findOne({ rxAui: "1306194" });
  assert.ok(ingCollisionCui && ingCollisionAui, "Collision ID 1306194 must exist in both rxNormCui and rxAui namespaces in rxnormingredients_staging");
  assert.notEqual(String(ingCollisionCui._id), String(ingCollisionAui._id));
  assert.match(String(ingCollisionCui.ingredientName), /Chamaemelum nobile/i);
  assert.match(String(ingCollisionAui.ingredientName), /plant stanol ester/i);

  const allowOptionalDecSbds = phase === "stage3_baseline_parity";
  const stagingCollisionMatrix: Array<{
    id: string;
    cuiTarget?: { collection: "drugs" | "ingredients" | "mappings"; pattern: RegExp; optional?: boolean };
    auiTarget?: { collection: "drugs" | "ingredients" | "mappings"; pattern: RegExp; optional?: boolean };
  }> = [
    { id: "1665190", cuiTarget: { collection: "mappings", pattern: /Ativan/i }, auiTarget: { collection: "drugs", pattern: /imatinib/i } },
    { id: "1666622", cuiTarget: { collection: "drugs", pattern: /baclofen/i }, auiTarget: { collection: "mappings", pattern: /Emend/i } },
    { id: "2534247", cuiTarget: { collection: "drugs", pattern: /tivozanib/i }, auiTarget: { collection: "mappings", pattern: /Chantix/i } },
    { id: "2534244", cuiTarget: { collection: "mappings", pattern: /Fotivda/i }, auiTarget: { collection: "mappings", pattern: /Chantix/i } },
    { id: "1085767", cuiTarget: { collection: "mappings", pattern: /Oralone/i }, auiTarget: { collection: "ingredients", pattern: /palivizumab/i } },
    { id: "2467167", cuiTarget: { collection: "mappings", pattern: /Nizoral Psoriasis/i }, auiTarget: { collection: "ingredients", pattern: /nelarabine/i } },
    { id: "1311572", cuiTarget: { collection: "ingredients", pattern: /decyl glucoside/i }, auiTarget: { collection: "mappings", pattern: /Priftin/i } },
    { id: "197395", cuiTarget: { collection: "drugs", pattern: /benzocaine/i }, auiTarget: { collection: "ingredients", pattern: /Lactobacillus acidophilus/i } },
    { id: "430551", cuiTarget: { collection: "drugs", pattern: /benznidazole/i }, auiTarget: { collection: "ingredients", pattern: /oxaceprol/i } },
    { id: "1087281", cuiTarget: { collection: "drugs", pattern: /boron.*calcium carbonate/i }, auiTarget: { collection: "ingredients", pattern: /efavirenz/i } },
    { id: "1425220", cuiTarget: { collection: "ingredients", pattern: /ceteth-2/i }, auiTarget: { collection: "drugs", pattern: /gabapentin/i } },
    { id: "2605801", cuiTarget: { collection: "ingredients", pattern: /anisyl acetate/i }, auiTarget: { collection: "drugs", pattern: /lycopene/i } },
    // 2180558 (Gloperba) & 2756711 (Nelkarmi) CUI sides are optional only before Dec 2026 enrichment; required after enrichment
    { id: "2180558", cuiTarget: { collection: "mappings", pattern: /Gloperba/i, optional: allowOptionalDecSbds }, auiTarget: { collection: "ingredients", pattern: /azelastine/i } },
    { id: "2756711", cuiTarget: { collection: "mappings", pattern: /Nelkarmi/i, optional: allowOptionalDecSbds }, auiTarget: { collection: "drugs", pattern: /nilotinib/i } },
  ];

  const findTargetName = async (
    id: string,
    ns: "cui" | "aui",
    collection: "drugs" | "ingredients" | "mappings",
  ): Promise<string | null> => {
    if (collection === "drugs") {
      const doc = await stagingDrugsCol.findOne(ns === "cui" ? { rxNormCui: id } : { rxAui: id });
      return doc ? String(doc.displayName ?? "") : null;
    }
    if (collection === "ingredients") {
      const doc = await stagingIngCol.findOne(ns === "cui" ? { rxNormCui: id } : { rxAui: id });
      return doc ? String(doc.ingredientName ?? "") : null;
    }
    const doc = await stagingDrugIngCol.findOne(ns === "cui" ? { drugRxNormCui: id } : { drugRxAui: id });
    return doc ? String(doc.drugName ?? "") : null;
  };

  for (const entry of stagingCollisionMatrix) {
    if (entry.cuiTarget) {
      const name = await findTargetName(entry.id, "cui", entry.cuiTarget.collection);
      if (name !== null) {
        assert.match(name, entry.cuiTarget.pattern, `Collision ${entry.id} CUI side must match expected concept`);
        if (entry.auiTarget) {
          assert.doesNotMatch(name, entry.auiTarget.pattern, `Collision ${entry.id} AUI concept leaked into CUI ${entry.cuiTarget.collection}`);
        }
      } else {
        assert.ok(entry.cuiTarget.optional, `Collision ${entry.id} CUI side missing in staging ${entry.cuiTarget.collection}`);
      }
      if (entry.auiTarget && entry.auiTarget.collection !== entry.cuiTarget.collection) {
        const cross = await findTargetName(entry.id, "cui", entry.auiTarget.collection);
        if (cross !== null) {
          assert.doesNotMatch(cross, entry.auiTarget.pattern, `Collision ${entry.id} AUI concept leaked into CUI ${entry.auiTarget.collection}`);
        }
        if (entry.cuiTarget.collection === "mappings" && entry.auiTarget.collection === "drugs") {
          assert.equal(cross, null, `SBD CUI ${entry.id} must not pollute drugs_staging.rxNormCui`);
        }
      }
    }
    if (entry.auiTarget) {
      const name = await findTargetName(entry.id, "aui", entry.auiTarget.collection);
      assert.ok(name !== null, `Collision ${entry.id} AUI side missing in staging ${entry.auiTarget.collection}`);
      assert.match(name, entry.auiTarget.pattern, `Collision ${entry.id} AUI side must match expected concept`);
      if (entry.cuiTarget) {
        assert.doesNotMatch(name, entry.cuiTarget.pattern, `Collision ${entry.id} CUI concept leaked into AUI ${entry.auiTarget.collection}`);
      }
      if (entry.cuiTarget && entry.cuiTarget.collection !== entry.auiTarget.collection) {
        const cross = await findTargetName(entry.id, "aui", entry.cuiTarget.collection);
        if (cross !== null) {
          assert.doesNotMatch(cross, entry.cuiTarget.pattern, `Collision ${entry.id} CUI concept leaked into AUI ${entry.cuiTarget.collection}`);
        }
        if (entry.auiTarget.collection === "mappings" && entry.cuiTarget.collection === "drugs") {
          assert.equal(cross, null, `SBD AUI ${entry.id} must not pollute drugs_staging.rxAui`);
        }
      }
    }
  }

  console.info("  ✓ Check 1 Passed: Representative SCDs, ingredients, and all 17 collision boundaries verified with traceability.");

  // --------------------------------------------------------------------------
  // Check 2: Phase-aware counts, uniqueness, and active production coverage
  // --------------------------------------------------------------------------
  console.info(`[Check 2/10] [${phase}] Verifying uniqueness, phase-appropriate counts, and active production coverage...`);

  const uniqueDrugCuis = await stagingDrugsCol.distinct("rxNormCui");
  assert.equal(uniqueDrugCuis.length, stagingDrugCount, "All drugs_staging rxNormCui values must be unique (0 collisions)");

  const uniqueIngCuis = await stagingIngCol.distinct("rxNormCui");
  assert.equal(uniqueIngCuis.length, stagingIngCount, "All rxnormingredients_staging rxNormCui values must be unique (0 collisions)");

  const stagingDrugCuiSet = new Set(uniqueDrugCuis.map((v) => String(v ?? "").trim()).filter(Boolean));
  const stagingIngCuiSet = new Set(uniqueIngCuis.map((v) => String(v ?? "").trim()).filter(Boolean));

  const { auiToCui } = loadAuiToCuiDictionaries(options.auiToCuiOverride);
  const prodDrugs = await prodDrugsCol.find({}).toArray();
  const prodIngs = await prodIngCol.find({}).toArray();

  if (phase === "stage3_baseline_parity") {
    assert.equal(stagingDrugCount, prodDrugCount, "Baseline parity: drugs_staging count must match production drugs count");
    assert.equal(stagingIngCount, prodIngCount, "Baseline parity: rxnormingredients_staging count must match production count");
    assert.equal(stagingDrugIngCount, prodDrugIngCount, "Baseline parity: rxnormdrugingredients_staging count must match production count");
    assert.equal(stagingDailyCount, prodDailyCount, "Baseline parity: dailymedevidence_staging count must match production dailymedevidence count");

    // Verify 100% of production drug & ingredient canonical CUIs exist in staging
    const missingProdDrugs = prodDrugs.filter((d) => {
      const can = auiToCui.get(String(d.rxNormCui ?? "").trim()) ?? String(d.rxNormCui ?? "").trim();
      return !stagingDrugCuiSet.has(can);
    });
    const missingProdIngs = prodIngs.filter((i) => {
      const can = auiToCui.get(String(i.rxNormCui ?? "").trim()) ?? String(i.rxNormCui ?? "").trim();
      return !stagingIngCuiSet.has(can);
    });
    assert.equal(missingProdDrugs.length, 0, `Baseline parity lost ${missingProdDrugs.length} production drugs in drugs_staging`);
    assert.equal(missingProdIngs.length, 0, `Baseline parity lost ${missingProdIngs.length} production ingredients in rxnormingredients_staging`);

    console.info(
      `  ✓ Check 2 Passed [${phase}]: Exact parity & uniqueness confirmed (drugs: ${stagingDrugCount}, ingredients: ${stagingIngCount}, relationships: ${stagingDrugIngCount}, dailymed: ${stagingDailyCount}).`,
    );
  } else {
    // dec2026_enrichment: counts are not expected to equal prod; verify active prod coverage & Dec enrichment
    let activeDecScds = options.activeDecCuisOverride?.activeScds;
    let activeDecIns = options.activeDecCuisOverride?.activeIns;
    if (!activeDecScds || !activeDecIns) {
      const consoPath = path.join(resolveRxNormRrfDir(), "RXNCONSO.RRF");
      if (fs.existsSync(consoPath)) {
        const parsedConso = parseRxNormConsoFile(consoPath);
        activeDecScds = new Set(parsedConso.activeScdsByCui.keys());
        activeDecIns = new Set(parsedConso.activeInsByCui.keys());
      }
    }

    const activeProdDrugCuis = new Set<string>();
    let retiredProdDrugsSkipped = 0;
    for (const d of prodDrugs) {
      const can = auiToCui.get(String(d.rxNormCui ?? "").trim()) ?? String(d.rxNormCui ?? "").trim();
      if (activeDecScds && !activeDecScds.has(can)) {
        retiredProdDrugsSkipped++;
        continue;
      }
      if (can) activeProdDrugCuis.add(can);
    }

    const activeProdIngCuis = new Set<string>();
    let retiredProdIngsSkipped = 0;
    for (const i of prodIngs) {
      if (i.isActive === false) continue;
      const can = auiToCui.get(String(i.rxNormCui ?? "").trim()) ?? String(i.rxNormCui ?? "").trim();
      if (activeDecIns && !activeDecIns.has(can)) {
        retiredProdIngsSkipped++;
        continue;
      }
      if (can) activeProdIngCuis.add(can);
    }

    const missingActiveProdDrugs = [...activeProdDrugCuis].filter((cui) => !stagingDrugCuiSet.has(cui));
    const missingActiveProdIngs = [...activeProdIngCuis].filter((cui) => !stagingIngCuiSet.has(cui));

    assert.equal(
      missingActiveProdDrugs.length,
      0,
      `December enrichment dropped ${missingActiveProdDrugs.length} active production SCD(s) from drugs_staging (e.g. ${missingActiveProdDrugs.slice(0, 5).join(", ")})`,
    );
    assert.equal(
      missingActiveProdIngs.length,
      0,
      `December enrichment dropped ${missingActiveProdIngs.length} active production ingredient(s) from rxnormingredients_staging (e.g. ${missingActiveProdIngs.slice(0, 5).join(", ")})`,
    );

    // Ensure DailyMed staging covers every canonical (ingredientCui, setId) in live dailymedevidence
    const prodDailyDocs = await prodDailyCol.find({}).toArray();
    const stagingDailyDocs = await stagingDailyCol.find({}).toArray();
    const stagingDailyPairSet = new Set(
      stagingDailyDocs.map((d) => `${String(d.ingredientRxNormCui ?? "").trim()}:::${String(d.setId ?? "").trim()}`),
    );
    const missingDailyPairs = prodDailyDocs.filter((p) => {
      const rawIng = String(p.ingredientRxNormCui ?? "").trim();
      const canIng = auiToCui.get(rawIng) ?? rawIng;
      return !stagingDailyPairSet.has(`${canIng}:::${String(p.setId ?? "").trim()}`);
    });
    assert.equal(
      missingDailyPairs.length,
      0,
      `December enrichment is missing ${missingDailyPairs.length} live dailymedevidence record(s) in dailymedevidence_staging`,
    );

    assert.ok(
      stagingDrugCount > 0 && stagingIngCount > 0 && stagingDrugIngCount > 0,
      "Staging collections must be non-empty in dec2026_enrichment phase",
    );

    console.info(
      `  ✓ Check 2 Passed [${phase}]: Active production coverage preserved (${activeProdDrugCuis.size}/${activeProdDrugCuis.size} active SCDs, ${activeProdIngCuis.size}/${activeProdIngCuis.size} active INs; ${retiredProdDrugsSkipped} retired SCDs / ${retiredProdIngsSkipped} retired INs excluded); staging totals: drugs=${stagingDrugCount}, ingredients=${stagingIngCount}, relationships=${stagingDrugIngCount}, dailymed=${stagingDailyCount}.`,
    );
  }

  // --------------------------------------------------------------------------
  // Check 3: Referential integrity across drug-ingredient relationships
  // --------------------------------------------------------------------------
  console.info(`[Check 3/10] [${phase}] Verifying referential integrity (SCD vs SBD handling)...`);

  const orphanIngs = await stagingDrugIngCol.aggregate([
    {
      $lookup: {
        from: "rxnormingredients_staging",
        localField: "ingredientRxNormCui",
        foreignField: "rxNormCui",
        as: "matchedIng",
      },
    },
    { $match: { matchedIng: { $size: 0 } } },
    { $limit: 1 },
  ]).toArray();
  assert.equal(orphanIngs.length, 0, "No orphan ingredientRxNormCui in rxnormdrugingredients_staging");

  const allStagingDrugIngs = await stagingDrugIngCol.find({}).toArray();
  const scdRelationships = allStagingDrugIngs.filter((rel) => !/\[.+\]$/.test(String(rel.drugName ?? "")));
  const sbdRelationships = allStagingDrugIngs.filter((rel) => /\[.+\]$/.test(String(rel.drugName ?? "")));

  assert.equal(
    scdRelationships.length + sbdRelationships.length,
    allStagingDrugIngs.length,
    "Every relationship must be classified as either SCD (clinical) or SBD (branded)",
  );

  const orphanScdDrugs = scdRelationships.filter(
    (rel) => !stagingDrugCuiSet.has(String(rel.drugRxNormCui ?? "")),
  );
  assert.equal(
    orphanScdDrugs.length,
    0,
    `All SCD drug relationships must resolve to drugs_staging (found ${orphanScdDrugs.length} missing SCDs)`,
  );

  const sbdInDrugsStaging = sbdRelationships.filter((rel) =>
    stagingDrugCuiSet.has(String(rel.drugRxNormCui ?? "")),
  );
  assert.equal(
    sbdInDrugsStaging.length,
    0,
    "drugs_staging must not contain branded SBD concepts unless SBD scope is expanded",
  );

  console.info(
    `  ✓ Check 3 Passed: 100% ingredient & SCD resolution (${allStagingDrugIngs.length.toLocaleString()} mappings: ${scdRelationships.length.toLocaleString()} SCD, ${sbdRelationships.length.toLocaleString()} SBD cleanly separated).`,
  );

  // --------------------------------------------------------------------------
  // Check 4: DailyMed records map to ingredients and preserve label evidence
  // --------------------------------------------------------------------------
  console.info(`[Check 4/10] [${phase}] Verifying DailyMed evidence referential integrity and content...`);
  const orphanDaily = await stagingDailyCol.aggregate([
    {
      $lookup: {
        from: "rxnormingredients_staging",
        localField: "ingredientRxNormCui",
        foreignField: "rxNormCui",
        as: "matchedIng",
      },
    },
    { $match: { matchedIng: { $size: 0 } } },
    { $limit: 1 },
  ]).toArray();
  assert.equal(orphanDaily.length, 0, "No orphan ingredientRxNormCui in dailymedevidence_staging");

  const emptyDailyLabels = await stagingDailyCol.countDocuments({
    $or: [{ sections: { $size: 0 } }, { labelTitle: { $exists: false } }],
  });
  assert.equal(emptyDailyLabels, 0, "All dailymedevidence_staging documents must have label sections and titles");
  console.info(`  ✓ Check 4 Passed: All ${stagingDailyCount} DailyMed staging records link to canonical ingredients with preserved section text (prod holds ${prodDailyCount} records).`);

  // --------------------------------------------------------------------------
  // Check 5: Existing clinical explanation records match staging ingredients
  // --------------------------------------------------------------------------
  console.info(`[Check 5/10] [${phase}] Verifying clinical interaction explanations match canonical staging ingredients...`);
  const explanations = await cieCol.find({}).toArray();
  assert.ok(explanations.length >= 1, "Expected at least 1 clinical interaction explanation record");

  for (const exp of explanations) {
    const firstIng = await stagingIngCol.findOne({ rxNormCui: exp.firstIngredientRxNormCui });
    const secondIng = await stagingIngCol.findOne({ rxNormCui: exp.secondIngredientRxNormCui });
    assert.ok(firstIng, `First ingredient CUI ${exp.firstIngredientRxNormCui} must exist in rxnormingredients_staging`);
    assert.ok(secondIng, `Second ingredient CUI ${exp.secondIngredientRxNormCui} must exist in rxnormingredients_staging`);
  }

  const benchmarkExplanation = await cieCol.findOne({
    $or: [
      { firstIngredientRxNormCui: "1191", secondIngredientRxNormCui: "136411" },
      { firstIngredientRxNormCui: "136411", secondIngredientRxNormCui: "1191" },
    ],
  });
  assert.ok(benchmarkExplanation, "Benchmark aspirin (1191) + sildenafil (136411) clinical explanation must resolve");
  console.info(`  ✓ Check 5 Passed: All ${explanations.length} clinical explanation record(s) (including benchmark aspirin + sildenafil) resolve against canonical ingredients.`);

  // --------------------------------------------------------------------------
  // Check 6: TWOSIDES lookups for verified representative pairs
  // --------------------------------------------------------------------------
  console.info(`[Check 6/10] [${phase}] Verifying TWOSIDES pharmacovigilance benchmark lookups...`);
  const simvaCui = "36567";
  const queryBidirectional = async (cuiA: string, cuiB: string) => {
    return dpsCol.findOne({
      $or: [
        { firstRxNormCui: cuiA, secondRxNormCui: cuiB },
        { firstRxNormCui: cuiB, secondRxNormCui: cuiA },
      ],
    });
  };

  const amioPair = await queryBidirectional(simvaCui, "703");
  assert.ok(amioPair, "Simvastatin + Amiodarone must resolve in TWOSIDES drugpairsummaries");
  assert.equal(amioPair.eventCount, 1868, "Simvastatin + Amiodarone eventCount must equal 1868");

  const veraPair = await queryBidirectional(simvaCui, "11170");
  assert.ok(veraPair, "Simvastatin + Verapamil must resolve in TWOSIDES drugpairsummaries");
  assert.equal(veraPair.eventCount, 1556, "Simvastatin + Verapamil eventCount must equal 1556");

  const gemPair = await queryBidirectional(simvaCui, "4719");
  assert.ok(gemPair, "Simvastatin + Gemfibrozil must resolve in TWOSIDES drugpairsummaries");
  assert.equal(gemPair.eventCount, 1301, "Simvastatin + Gemfibrozil eventCount must equal 1301");

  const warfPair = await queryBidirectional(simvaCui, "11289");
  assert.ok(warfPair, "Simvastatin + Warfarin must resolve in TWOSIDES drugpairsummaries");
  assert.equal(warfPair.eventCount, 3373, "Simvastatin + Warfarin eventCount must equal 3373");

  const amlodPair = await queryBidirectional(simvaCui, "17767");
  assert.equal(amlodPair, null, "Simvastatin + Amlodipine is verified as ABSENT in TWOSIDES drugpairsummaries");
  console.info("  ✓ Check 6 Passed: TWOSIDES matches all 4 positive benchmark pairs (1868, 1556, 1301, 3373) and confirms absence of Amlodipine.");

  // --------------------------------------------------------------------------
  // Check 7: DDInter interaction lookups remain consistent
  // --------------------------------------------------------------------------
  console.info(`[Check 7/10] [${phase}] Verifying DDInter lookups for 5 benchmark pairs...`);
  const testPairs = [
    { a: "Simvastatin", b: "Amiodarone", expectedLevel: "Major" },
    { a: "Simvastatin", b: "Verapamil", expectedLevel: "Major" },
    { a: "Simvastatin", b: "Gemfibrozil", expectedLevel: "Major" },
    { a: "Simvastatin", b: "Warfarin", expectedLevel: "Minor" },
    { a: "Simvastatin", b: "Amlodipine", expectedLevel: "Major" },
  ];

  for (const p of testPairs) {
    const doc = await ddiCol.findOne({
      $or: [
        { drugA: new RegExp(`^${p.a}$`, "i"), drugB: new RegExp(`^${p.b}$`, "i") },
        { drugA: new RegExp(`^${p.b}$`, "i"), drugB: new RegExp(`^${p.a}$`, "i") },
      ],
      isActive: true,
    });
    assert.ok(doc, `DDInter record for ${p.a} + ${p.b} must exist`);
    assert.equal(doc.level, p.expectedLevel, `DDInter level for ${p.a} + ${p.b} must equal ${p.expectedLevel}`);
  }
  console.info("  ✓ Check 7 Passed: All 5 DDInter benchmark interactions verified.");

  // --------------------------------------------------------------------------
  // Check 8: Strict schema-aligned index parity on ALL staging collections
  // --------------------------------------------------------------------------
  console.info(`[Check 8/10] [${phase}] Verifying all required drug, ingredient, bridge, and DailyMed staging indexes (fail-fast)...`);
  const [drugIndexes, ingIndexes, drugIngIndexes, dailyIndexes] = await Promise.all([
    stagingDrugsCol.indexes(),
    stagingIngCol.indexes(),
    stagingDrugIngCol.indexes(),
    stagingDailyCol.indexes(),
  ]);

  assertCollectionIndexesMatch("drugs_staging", drugIndexes);
  assertCollectionIndexesMatch("rxnormingredients_staging", ingIndexes);
  assertCollectionIndexesMatch("rxnormdrugingredients_staging", drugIngIndexes);
  assertCollectionIndexesMatch("dailymedevidence_staging", dailyIndexes);

  console.info(
    `  ✓ Check 8 Passed: All required indexes verified (${STAGING_INDEX_SPECS.drugs_staging.length} drugs, ${STAGING_INDEX_SPECS.rxnormingredients_staging.length} ingredients, ${STAGING_INDEX_SPECS.rxnormdrugingredients_staging.length} bridge, ${STAGING_INDEX_SPECS.dailymedevidence_staging.length} DailyMed).`,
  );

  // --------------------------------------------------------------------------
  // Check 9: End-to-End Resolution Workflow Simulation
  // --------------------------------------------------------------------------
  console.info(`[Check 9/10] [${phase}] Simulating interaction resolution workflow on staging data...`);
  const selectedScdIds = ["198211", "833528"]; // Simvastatin 40mg + Amiodarone 200mg
  const mappings = await stagingDrugIngCol
    .find({ drugRxNormCui: { $in: selectedScdIds }, isActive: true })
    .toArray();

  const ingIds = [...new Set(mappings.map((m) => String(m.ingredientRxNormCui ?? "")))];
  assert.deepEqual(ingIds.sort(), ["36567", "703"].sort(), "Resolved ingredients must be canonical Simvastatin and Amiodarone");

  const twosidesForward = await queryBidirectional("703", "36567");
  const twosidesReverse = await queryBidirectional("36567", "703");
  assert.ok(twosidesForward && twosidesReverse);
  assert.equal(String(twosidesForward._id), String(twosidesReverse._id), "Both orientations must resolve to the identical record");
  assert.equal(twosidesForward.eventCount, 1868);

  const nonExistentForward = await queryBidirectional("36567", "17767");
  const nonExistentReverse = await queryBidirectional("17767", "36567");
  assert.equal(nonExistentForward, null);
  assert.equal(nonExistentReverse, null);

  const ddinterMatch = await ddiCol.findOne({
    $or: [
      { drugA: /^simvastatin$/i, drugB: /^amiodarone$/i },
      { drugA: /^amiodarone$/i, drugB: /^simvastatin$/i },
    ],
    isActive: true,
  });
  assert.ok(ddinterMatch, "DDInter must be found for resolved ingredient names");
  console.info("  ✓ Check 9 Passed: Simulated API resolution correlates SCD -> Ingredient -> TWOSIDES + DDInter cleanly.");

  // --------------------------------------------------------------------------
  // Check 10: Production database remained completely untouched during verification
  // --------------------------------------------------------------------------
  console.info(`[Check 10/10] [${phase}] Verifying production collections remained completely untouched...`);
  const prodCheckCounts = await Promise.all([
    prodDrugsCol.countDocuments(),
    prodIngCol.countDocuments(),
    prodDrugIngCol.countDocuments(),
    prodDailyCol.countDocuments(),
    dpsCol.countDocuments(),
    ddiCol.countDocuments(),
    cieCol.countDocuments(),
  ]);

  assert.equal(prodCheckCounts[0], prodDrugCount, "Production drugs count must be unchanged");
  assert.equal(prodCheckCounts[1], prodIngCount, "Production rxnormingredients count must be unchanged");
  assert.equal(prodCheckCounts[2], prodDrugIngCount, "Production rxnormdrugingredients count must be unchanged");
  assert.equal(prodCheckCounts[3], prodDailyCount, "Production dailymedevidence count must be unchanged");
  assert.equal(prodCheckCounts[4], initialDpsCount, "Production drugpairsummaries count must be unchanged");
  assert.equal(prodCheckCounts[5], initialDdiCount, "Production ddinterinteractions count must be unchanged");
  assert.equal(prodCheckCounts[6], initialCieCount, "Production clinicalinteractionexplanations count must be unchanged");
  assert.ok(initialDpsCount > 0 && initialDdiCount > 0 && initialCieCount > 0, "Core evidence collections must be non-empty");
  console.info(`  ✓ Check 10 Passed [${phase}]: Production database unchanged (drugs=${prodCheckCounts[0]}, ingredients=${prodCheckCounts[1]}, bridge=${prodCheckCounts[2]}, dailymed=${prodCheckCounts[3]}, dps=${prodCheckCounts[4]}, ddinter=${prodCheckCounts[5]}, explanations=${prodCheckCounts[6]}).`);

  console.info("\n=======================================================");
  console.info(`ALL 10 VERIFICATION CHECKS PASSED [${phase}]!`);
  console.info("=======================================================\n");

  return { phase };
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
  let requestedPhase: StagingVerificationPhase | undefined;
  try {
    requestedPhase = parsePhaseFromArgv(process.argv.slice(2));
  } catch (error) {
    console.error("\n❌ Invalid verification arguments:", error);
    process.exit(1);
  }

  verifyStagingMigration({ phase: requestedPhase })
    .catch((error) => {
      console.error("\n❌ Verification FAILED:", error);
      process.exitCode = 1;
    })
    .finally(async () => {
      if (mongoose.connection.readyState !== 0) {
        await mongoose.disconnect();
      }
    });
}
