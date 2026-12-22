import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import mongoose from "mongoose";

import {
  deriveActiveRxNormIngredients,
  importRxNormIngredientCatalog,
  parseImportRxNormIngredientCatalogArgs,
  planRxNormIngredientCatalogOperations,
  resolveImportRxNormIngredientCatalogConfig,
  type ImportIngredientsCollectionLike,
  type ImportIngredientsDbLike,
  type IngredientTargetCollectionName,
} from "./importRxNormIngredientCatalog.js";
import {
  clearRxNormResolutionCache,
  KNOWN_COLLISION_IDENTIFIERS,
  resolveCanonicalIngredientIdentifier,
  type RxNormStoreAdapter,
} from "../services/rxNormResolutionService.js";
import { resolveRxNormRrfDir } from "../services/rxNormRrfBrandService.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const BACKEND_ROOT = path.resolve(__dirname, "../..");

function matchesSimpleFilter(
  doc: Record<string, unknown>,
  filter: Record<string, unknown> = {},
): boolean {
  for (const [key, val] of Object.entries(filter)) {
    if (doc[key] !== val) return false;
  }
  return true;
}

function projectDoc(
  doc: Record<string, unknown>,
  projection?: Record<string, unknown>,
): Record<string, unknown> {
  if (!projection) return structuredClone(doc);
  const out: Record<string, unknown> = { _id: doc._id };
  for (const [key, flag] of Object.entries(projection)) {
    if (flag) {
      out[key] = structuredClone(doc[key]);
    }
  }
  return out;
}

/**
 * Isolated in-memory collection simulator for rxnormingredients & rxnormingredients_staging.
 */
function createMockIngredientDb(params: {
  initialStagingDocs?: Array<Record<string, unknown>>;
  initialProdDocs?: Array<Record<string, unknown>>;
  forbidProductionAccess?: boolean;
}): {
  db: ImportIngredientsDbLike;
  stagingDocs: Array<Record<string, unknown>>;
  prodDocs: Array<Record<string, unknown>>;
  accessedCollections: IngredientTargetCollectionName[];
  stagingBulkWrites: Array<Array<Record<string, unknown>>>;
  prodBulkWrites: Array<Array<Record<string, unknown>>>;
} {
  const stagingDocs = structuredClone(params.initialStagingDocs ?? []);
  const prodDocs = structuredClone(params.initialProdDocs ?? []);
  const accessedCollections: IngredientTargetCollectionName[] = [];
  const stagingBulkWrites: Array<Array<Record<string, unknown>>> = [];
  const prodBulkWrites: Array<Array<Record<string, unknown>>> = [];

  const makeCol = (
    _name: IngredientTargetCollectionName,
    rows: Array<Record<string, unknown>>,
    writeLog: Array<Array<Record<string, unknown>>>,
  ): ImportIngredientsCollectionLike => ({
    find: (filter = {}) => ({
      project: (proj) => ({
        toArray: async () =>
          rows.filter((d) => matchesSimpleFilter(d, filter)).map((d) => projectDoc(d, proj)),
      }),
      toArray: async () =>
        rows.filter((d) => matchesSimpleFilter(d, filter)).map((d) => structuredClone(d)),
    }),
    bulkWrite: async (operations) => {
      writeLog.push(structuredClone(operations));
      let upsertedCount = 0;
      const modifiedCount = 0;
      for (const op of operations) {
        const u = op.updateOne as {
          filter: Record<string, unknown>;
          update: {
            $setOnInsert?: Record<string, unknown>;
            $set?: Record<string, unknown>;
          };
          upsert?: boolean;
        };
        const idx = rows.findIndex((r) => matchesSimpleFilter(r, u.filter));
        if (idx === -1 && u.upsert) {
          rows.push({
            _id: `mock_ing_${rows.length + 1}`,
            ...(u.update.$setOnInsert ? structuredClone(u.update.$setOnInsert) : {}),
            ...(u.update.$set ? structuredClone(u.update.$set) : {}),
          });
          upsertedCount++;
        }
      }
      return { upsertedCount, modifiedCount };
    },
  });

  const db: ImportIngredientsDbLike = {
    collection: (name) => {
      accessedCollections.push(name);
      if (name === "rxnormingredients") {
        if (params.forbidProductionAccess) {
          throw new Error("TEST FAILURE: Production 'rxnormingredients' must never be accessed in staging mode!");
        }
        return makeCol("rxnormingredients", prodDocs, prodBulkWrites);
      }
      if (name === "rxnormingredients_staging") {
        return makeCol("rxnormingredients_staging", stagingDocs, stagingBulkWrites);
      }
      throw new Error(`Unexpected collection access: ${name}`);
    },
  };

  return {
    db,
    stagingDocs,
    prodDocs,
    accessedCollections,
    stagingBulkWrites,
    prodBulkWrites,
  };
}

function writeConsoFixture(consoPath: string): void {
  const mkRow = (cui: string, aui: string, tty: string, name: string, suppress = "N") =>
    `${cui}|ENG||||||${aui}||||RXNORM|${tty}||${name}||${suppress}|`;

  const lines = [
    // Active existing IN (unchanged)
    mkRow("36567", "12250576", "IN", "simvastatin"),
    // Active existing IN in Dec with a re-minted AUI in fixture to test preservation
    mkRow("1347", "99991347", "IN", "beclomethasone"),
    // New Dec active INs (clofazimine, neladalkib)
    mkRow("2592", "12250451", "IN", "clofazimine"),
    mkRow("2756696", "13094769", "IN", "neladalkib"),
    // Suppressed IN (must NOT be imported as active)
    mkRow("999001", "888001", "IN", "obsolete ingredient", "O"),
    // Synonym row for same CUI 2592 (lower TTY priority; activeInsByCui must keep unique 2592 IN once)
    mkRow("2592", "12250452", "SY", "Clofazimine Synonym"),
    // All IN-side collision concepts
    mkRow("1306194", "12254116", "IN", "Chamaemelum nobile flower extract"),
    mkRow("259320", "1306194", "IN", "plant stanol ester"),
    mkRow("1311572", "4661862", "IN", "decyl glucoside"),
    mkRow("1425220", "5469742", "IN", "ceteth-2"),
    mkRow("2605801", "12750451", "IN", "anisyl acetate"),
    mkRow("18603", "2180558", "IN", "azelastine"),
    mkRow("194279", "1085767", "IN", "palivizumab"),
    mkRow("274771", "2467167", "IN", "nelarabine"),
    mkRow("6205", "197395", "IN", "Lactobacillus acidophilus"),
    mkRow("28068", "430551", "IN", "oxaceprol"),
    mkRow("195085", "1087281", "IN", "efavirenz"),
    // Non-IN SCD/SBD collision concepts (must NEVER enter rxnormingredients_staging!)
    mkRow("1442128", "12332620", "SCD", "diclofenac 35 MG Oral Capsule"),
    mkRow("1665497", "12333427", "SCD", "50 ML levofloxacin 5 MG/ML Injection"),
    mkRow("1665190", "12361453", "SBD", "1 ML lorazepam 2 MG/ML Injection [Ativan]"),
    mkRow("1666622", "12333449", "SCD", "5 ML baclofen 2 MG/ML Injection"),
    mkRow("2534247", "12620243", "SCD", "tivozanib 1.34 MG Oral Capsule"),
    mkRow("2180558", "12367372", "SBD", "colchicine 0.6 MG/ML Oral Solution [Gloperba]"),
    mkRow("2756711", "13094787", "SBD", "neladalkib 50 MG Oral Tablet [Nelkarmi]"),
    mkRow("2534244", "12620236", "SBD", "tivozanib 0.89 MG Oral Capsule [Fotivda]"),
  ];

  fs.writeFileSync(consoPath, `${lines.join("\n")}\n`, "utf8");
}

async function runTests(): Promise<void> {
  console.info("\n=== Task 3H: Active RxNorm IN Catalog Importer Safety Test Suite ===\n");
  assert.equal(mongoose.connection.readyState, 0, "Tests must start with disconnected mongoose");

  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "egise-import-ing-cat-test-"));
  try {
    const consoPath = path.join(tempDir, "RXNCONSO.RRF");
    writeConsoFixture(consoPath);

    // -------------------------------------------------------------------------
    // 1. CLI target parsing, dry-run default, --apply gating & conflict rejection
    // -------------------------------------------------------------------------
    console.info("[1/7] Testing CLI target selection, dry-run default & conflict rejection...");
    assert.deepEqual(parseImportRxNormIngredientCatalogArgs([]), {
      helpRequested: false,
      staging: false,
      collectionName: undefined,
      apply: false,
      dryRun: true,
    });

    const stgOnly = parseImportRxNormIngredientCatalogArgs(["--staging"]);
    assert.equal(stgOnly.staging, true);
    assert.equal(stgOnly.apply, false);
    assert.equal(stgOnly.dryRun, true);

    const stgApply = parseImportRxNormIngredientCatalogArgs(["--staging", "--apply"]);
    assert.equal(stgApply.staging, true);
    assert.equal(stgApply.apply, true);
    assert.equal(stgApply.dryRun, false);

    assert.throws(
      () => parseImportRxNormIngredientCatalogArgs(["--apply", "--dry-run"]),
      /Conflicting mode flags/i,
    );
    assert.throws(
      () => parseImportRxNormIngredientCatalogArgs(["--staging", "--production"]),
      /Conflicting target flags/i,
    );
    assert.throws(
      () =>
        parseImportRxNormIngredientCatalogArgs([
          "--staging",
          "--collection",
          "rxnormingredients",
        ]),
      /Conflicting target options/i,
    );
    assert.throws(
      () => parseImportRxNormIngredientCatalogArgs(["--collection", "drugs_staging"]),
      /Unsupported target collection/i,
    );
    assert.throws(
      () => parseImportRxNormIngredientCatalogArgs(["--staging=false"]),
      /Unsupported or ambiguous argument/i,
    );

    assert.throws(
      () =>
        resolveImportRxNormIngredientCatalogConfig({
          staging: true,
          apply: true,
          dryRun: true,
        }),
      /Conflicting mode options/i,
    );
    assert.throws(
      () =>
        resolveImportRxNormIngredientCatalogConfig({
          staging: true,
          dryRun: false,
        }),
      /explicit apply=true/i,
    );
    assert.throws(
      () =>
        resolveImportRxNormIngredientCatalogConfig({
          apply: true,
          runProductionImporterEnv: "",
        }),
      /Refusing production write to 'rxnormingredients' without RUN_PRODUCTION_IMPORTER="true"/i,
    );

    const cfgStgWithProdEnv = resolveImportRxNormIngredientCatalogConfig({
      staging: true,
      apply: true,
      runProductionImporterEnv: "true",
    });
    assert.equal(cfgStgWithProdEnv.targetCollection, "rxnormingredients_staging");
    assert.equal(cfgStgWithProdEnv.dryRunOnly, false);
    console.info("  ✓ Target selection & CLI/config conflict guards passed.");

    // -------------------------------------------------------------------------
    // 2. Dry-run default + strict production isolation
    // -------------------------------------------------------------------------
    console.info("[2/7] Testing dry-run default & production read/write prevention...");
    const auiToCuiFixture = new Map<string, string>([
      ["12250576", "36567"],
      ["12254394", "1347"],
      ["99991347", "1347"],
      ["12250451", "2592"],
      ["13094769", "2756696"],
      ["12254116", "1306194"],
      ["1306194", "259320"],
      ["4661862", "1311572"],
      ["5469742", "1425220"],
      ["12750451", "2605801"],
      ["2180558", "18603"],
      ["1085767", "194279"],
      ["2467167", "274771"],
      ["197395", "6205"],
      ["430551", "28068"],
      ["1087281", "195085"],
    ]);

    const dryMock = createMockIngredientDb({
      initialStagingDocs: [
        {
          _id: "ing_simva",
          rxNormCui: "36567",
          rxAui: "12250576",
          ingredientName: "simvastatin",
          normalizedName: "simvastatin",
          sourceName: "RxNorm",
          sourceVersion: "2026-08-03",
          isActive: true,
        },
      ],
      initialProdDocs: [{ _id: "prod_ing", rxNormCui: "12250576", ingredientName: "simvastatin" }],
      forbidProductionAccess: true,
    });

    const dryReport = await importRxNormIngredientCatalog({
      staging: true,
      consoPath,
      sourceVersion: "2026-12-07",
      dbOverride: dryMock.db,
      auiToCuiOverride: auiToCuiFixture,
      runProductionImporterEnv: "true", // Must still stay dry-run without apply: true
    });
    assert.equal(dryReport.targetCollection, "rxnormingredients_staging");
    assert.equal(dryReport.dryRunOnly, true);
    assert.equal(dryReport.writesExecuted, false);
    assert.equal(dryReport.actualWritesExecutedCount, 0);
    assert.equal(dryMock.stagingBulkWrites.length, 0);
    assert.equal(dryMock.prodBulkWrites.length, 0);
    assert.deepEqual(dryMock.accessedCollections, ["rxnormingredients_staging"]);
    console.info("  ✓ Dry-run executed 0 writes and never touched production.");

    // -------------------------------------------------------------------------
    // 3. Staging apply: preservation, retired retention, metadata & new inserts
    // -------------------------------------------------------------------------
    console.info("[3/7] Testing --staging --apply, existing/retired retention & legacy rxAui preservation...");
    const applyMock = createMockIngredientDb({
      initialStagingDocs: [
        {
          _id: "ing_simva",
          rxNormCui: "36567",
          rxAui: "12250576",
          ingredientName: "simvastatin",
          normalizedName: "simvastatin",
          sourceName: "RxNorm",
          sourceVersion: "2026-08-03",
          isActive: true,
          createdAt: new Date("2026-09-27T06:09:04.502Z"),
        },
        // Existing IN whose RRF AUI changed in fixture -> must retain legacy rxAui 12254394!
        {
          _id: "ing_beclo",
          rxNormCui: "1347",
          rxAui: "12254394",
          ingredientName: "beclomethasone",
          normalizedName: "beclomethasone",
          sourceName: "RxNorm",
          sourceVersion: "2026-08-03",
          isActive: true,
        },
        // Retired Aug IN absent from Dec release -> must be retained without deletion!
        {
          _id: "ing_retired_3752",
          rxNormCui: "3752",
          rxAui: "12252108",
          ingredientName: "edrophonium",
          normalizedName: "edrophonium",
          sourceName: "RxNorm",
          sourceVersion: "2026-08-03",
          isActive: true,
        },
        // Existing AUI-side collision IN (azelastine rxAui=2180558)
        {
          _id: "ing_azel",
          rxNormCui: "18603",
          rxAui: "2180558",
          ingredientName: "azelastine",
          normalizedName: "azelastine",
          sourceName: "RxNorm",
          sourceVersion: "2026-08-03",
          isActive: true,
        },
      ],
      forbidProductionAccess: true,
    });

    const applyReport = await importRxNormIngredientCatalog({
      staging: true,
      apply: true,
      consoPath,
      sourceVersion: "2026-12-07",
      dbOverride: applyMock.db,
      auiToCuiOverride: auiToCuiFixture,
      runProductionImporterEnv: "true", // Even when true, --staging only writes to rxnormingredients_staging
    });

    assert.equal(applyReport.targetMode, "staging");
    assert.equal(applyReport.targetCollection, "rxnormingredients_staging");
    assert.equal(applyReport.writesExecuted, true);
    assert.equal(applyReport.discoveredActiveInCount, 15);
    assert.equal(applyReport.existingCatalogCount, 4);
    assert.equal(applyReport.matchedExistingCount, 3); // 36567, 1347, 18603
    assert.equal(applyReport.retiredRetainedCount, 1); // 3752 retained untouched
    assert.equal(applyReport.newConceptsToInsertCount, 12); // 15 - 3 = 12
    assert.equal(applyReport.projectedCatalogCount, 16); // 4 + 12 = 16
    assert.equal(applyReport.preservedLegacyRxAuiCount, 3);
    assert.equal(applyReport.remintedAuiExistingCount, 1); // 1347 kept 12254394 instead of 99991347
    assert.equal(applyReport.actualWritesExecutedCount, 12);
    assert.equal(applyReport.skippedCount, 3);
    assert.equal(applyReport.unresolvedCount, 0);
    assert.equal(applyReport.ambiguousCount, 0);

    // Check existing & retired records untouched
    const simvaDoc = applyMock.stagingDocs.find((d) => d.rxNormCui === "36567");
    const becloDoc = applyMock.stagingDocs.find((d) => d.rxNormCui === "1347");
    const retiredDoc = applyMock.stagingDocs.find((d) => d.rxNormCui === "3752");
    assert.equal(simvaDoc?.sourceVersion, "2026-08-03");
    assert.equal(becloDoc?.rxAui, "12254394", "Legacy rxAui must not be overwritten");
    assert.ok(retiredDoc && retiredDoc.ingredientName === "edrophonium", "Retired concept must be retained");

    // Check new Dec concepts have consistent metadata
    const neladalkib = applyMock.stagingDocs.find((d) => d.rxNormCui === "2756696");
    assert.ok(neladalkib);
    assert.equal(neladalkib.rxAui, "13094769");
    assert.equal(neladalkib.ingredientName, "neladalkib");
    assert.equal(neladalkib.normalizedName, "neladalkib");
    assert.equal(neladalkib.sourceName, "RxNorm");
    assert.equal(neladalkib.sourceVersion, "2026-12-07");
    assert.equal(neladalkib.isActive, true);

    // Check $setOnInsert only and zero $set
    for (const op of applyMock.stagingBulkWrites[0]) {
      const u = op.updateOne as { update: { $set?: unknown; $setOnInsert?: unknown }; upsert?: boolean };
      assert.equal(u.upsert, true);
      assert.equal(u.update.$set, undefined);
      assert.ok(u.update.$setOnInsert);
    }

    // Re-running is idempotent: 0 writes, 0 duplicate CUIs
    const secondReport = await importRxNormIngredientCatalog({
      staging: true,
      apply: true,
      consoPath,
      sourceVersion: "2026-12-07",
      dbOverride: applyMock.db,
      auiToCuiOverride: auiToCuiFixture,
    });
    assert.equal(secondReport.newConceptsToInsertCount, 0);
    assert.equal(secondReport.writesExecuted, false);
    assert.equal(applyMock.stagingDocs.length, 16);
    console.info("  ✓ Preservation, retired retention, metadata consistency & idempotency verified.");

    // -------------------------------------------------------------------------
    // 4. All 17 collision boundaries, unresolved/ambiguous & duplicate detection
    // -------------------------------------------------------------------------
    console.info("[4/7] Testing all 17 collision boundaries, duplicate prevention, ambiguous/unresolved & Stage-0 guard...");
    const insertedCuis = new Set(applyMock.stagingDocs.map((d) => String(d.rxNormCui)));
    for (const nonInCollision of ["1442128", "1665497", "1665190", "1666622", "2534247", "2180558", "2756711", "2534244"]) {
      assert.equal(
        insertedCuis.has(nonInCollision),
        false,
        `Non-IN collision CUI '${nonInCollision}' must never enter rxnormingredients_staging`,
      );
    }
    assert.equal(insertedCuis.has("999001"), false, "Suppressed IN must never enter staging");
    assert.ok(insertedCuis.has("1306194") && insertedCuis.has("259320"));

    // End-to-end collision resolution with rxNormResolutionService for 1306194 & 2180558
    clearRxNormResolutionCache();
    const store: RxNormStoreAdapter = {
      detectStage: async () => "stage3_canonical_rxcui",
      findDrugsByField: async () => [],
      findMappingsByField: async () => [],
      findIngredientsByField: async (field, values) =>
        applyMock.stagingDocs.filter((d) => values.includes(String(d[field] ?? ""))),
    };
    const chamomileCui = await resolveCanonicalIngredientIdentifier(
      { identifier: "1306194", namespace: "rxcui", source: "rxnorm_cui_explicit" },
      { storeOverride: store, auiToCuiOverride: auiToCuiFixture },
    );
    const plantStanolAui = await resolveCanonicalIngredientIdentifier(
      { identifier: "1306194", namespace: "rxaui", source: "rxnorm_aui_explicit" },
      { storeOverride: store, auiToCuiOverride: auiToCuiFixture },
    );
    const unknown1306194 = await resolveCanonicalIngredientIdentifier(
      { identifier: "1306194", namespace: "unknown", source: "api_request" },
      { storeOverride: store, auiToCuiOverride: auiToCuiFixture },
    );
    assert.equal(chamomileCui.canonicalIngredientRxNormCui, "1306194");
    assert.equal(plantStanolAui.canonicalIngredientRxNormCui, "259320");
    assert.equal(unknown1306194.status, "ambiguous_namespace_collision");

    // Test duplicate CUI, ambiguous AUI conflict, corrupted same-doc collision & missing required field
    const { conso, activeIngredients } = deriveActiveRxNormIngredients(consoPath);
    const corruptedPlan = planRxNormIngredientCatalogOperations({
      conso,
      activeIngredients: [
        ...activeIngredients,
        { ...activeIngredients[0] }, // duplicate CUI
        { cui: "", rxNormCui: "", aui: "123", tty: "IN", name: "missing cui", suppress: "N" }, // unresolved
        { cui: "1442128", rxNormCui: "1442128", aui: "12332620", tty: "SCD", name: "diclofenac 35 MG Oral Capsule", suppress: "N" }, // ambiguous non-IN
      ],
      existingDocs: [
        {
          _id: "bad_1306194",
          rxNormCui: "1306194",
          rxAui: "1306194", // corrupted dual collision
          ingredientName: "corrupted",
        },
      ],
      sourceVersion: "2026-12-07",
      auiToCui: new Map([...auiToCuiFixture, ["12250451", "999999"]]), // conflicting CUI for 2592 AUI
    });
    assert.equal(corruptedPlan.skippedDuplicateCount, 1);
    assert.equal(corruptedPlan.unresolvedCount, 1);
    assert.equal(corruptedPlan.ambiguousCount, 3); // 1306194 dual collision + 1442128 non-IN + 2592 AUI conflict

    // Stage 0 target blocks --apply
    const stage0Mock = createMockIngredientDb({
      initialStagingDocs: [
        { _id: "s0_ing", rxNormCui: "12250576", ingredientName: "simvastatin" },
      ],
    });
    await assert.rejects(
      () =>
        importRxNormIngredientCatalog({
          staging: true,
          apply: true,
          consoPath,
          dbOverride: stage0Mock.db,
          auiToCuiOverride: auiToCuiFixture,
        }),
      /un-canonicalized Stage 0/i,
    );
    assert.equal(stage0Mock.stagingBulkWrites.length, 0);
    console.info("  ✓ Collisions, duplicates, unresolved/ambiguous accounting & Stage-0 guard passed.");

    // -------------------------------------------------------------------------
    // 5. Real December 7, 2026 RRF full reconciliation (5,904 active INs)
    // -------------------------------------------------------------------------
    const realRrfDir = resolveRxNormRrfDir();
    const realConso = path.join(realRrfDir, "RXNCONSO.RRF");
    if (fs.existsSync(realConso)) {
      console.info("[5/7] Reconciling real Dec 7, 2026 active IN release (5,904 INs)...");
      const { conso: decConso, activeIngredients: decIns } =
        deriveActiveRxNormIngredients(realConso);
      assert.equal(decIns.length, 5904, "Dec 7, 2026 release must contain 5,904 active INs");
      assert.ok(decIns.some((i) => i.cui === "2756696" && i.name === "neladalkib"));

      // Simulate baseline 5,839 Stage-3 catalog containing 5,795 active matched + 44 retired
      const matched5795 = decIns.filter((i) => i.cui !== "2756696").slice(0, 5795);
      // Verify 109 left when simulating 5,795 matched + 44 retired
      const simBaselineDocs: Array<Record<string, unknown>> = matched5795.map((i, idx) => ({
        _id: `sim_ing_${idx}`,
        rxNormCui: i.cui,
        rxAui: i.aui,
        ingredientName: i.name,
        normalizedName: i.name.toLowerCase(),
        sourceName: "RxNorm",
        sourceVersion: "2026-08-03",
        isActive: true,
      }));
      for (let r = 0; r < 44; r++) {
        simBaselineDocs.push({
          _id: `sim_retired_${r}`,
          rxNormCui: `88880${r}`,
          rxAui: `77770${r}`,
          ingredientName: `retired ing ${r}`,
          normalizedName: `retired ing ${r}`,
          sourceName: "RxNorm",
          sourceVersion: "2026-08-03",
          isActive: true,
        });
      }

      const fullPlan = planRxNormIngredientCatalogOperations({
        conso: decConso,
        activeIngredients: decIns,
        existingDocs: simBaselineDocs,
        sourceVersion: "2026-12-07",
        auiToCui: new Map(),
      });
      assert.equal(decIns.length, 5904);
      assert.equal(simBaselineDocs.length, 5839);
      assert.equal(fullPlan.matchedExistingCount, 5795);
      assert.equal(fullPlan.newConceptsToInsertCount, 109);
      assert.equal(fullPlan.retiredRetainedCount, 44);
      assert.equal(fullPlan.projectedCatalogCount, 5948);
      assert.equal(fullPlan.unresolvedCount, 0);
      assert.equal(fullPlan.ambiguousCount, 0);
      assert.equal(KNOWN_COLLISION_IDENTIFIERS.length, 17);
      console.info(
        "  ✓ Full Dec 7 reconciliation passed (5,904 active INs; 5,839 existing -> +109 new, 44 retired retained = 5,948).",
      );
    } else {
      console.info("[5/7] Skipping local Dec 7 RRF reconciliation (RRF missing).");
    }

    // -------------------------------------------------------------------------
    // 6. Production target write requires both --apply and RUN_PRODUCTION_IMPORTER=true
    // -------------------------------------------------------------------------
    console.info("[6/7] Testing production gating & --staging isolation under RUN_PRODUCTION_IMPORTER=true...");
    const prodAllowedMock = createMockIngredientDb({ initialProdDocs: [] });
    const prodWriteReport = await importRxNormIngredientCatalog({
      apply: true,
      consoPath,
      sourceVersion: "2026-12-07",
      dbOverride: prodAllowedMock.db,
      auiToCuiOverride: auiToCuiFixture,
      runProductionImporterEnv: "true",
    });
    assert.equal(prodWriteReport.targetCollection, "rxnormingredients");
    assert.equal(prodWriteReport.writesExecuted, true);
    assert.equal(prodAllowedMock.stagingBulkWrites.length, 0);
    assert.equal(prodAllowedMock.prodBulkWrites.length, 1);
    console.info("  ✓ Production write gating verified.");

    // -------------------------------------------------------------------------
    // 7. Subprocess CLI refusal tests
    // -------------------------------------------------------------------------
    console.info("[7/7] Testing CLI subprocess fail-closed guards...");
    const tsxCliPath = path.join(BACKEND_ROOT, "node_modules", "tsx", "dist", "cli.mjs");
    const assertCliFails = (
      args: string[],
      envOverrides?: Record<string, string | undefined>,
    ) => {
      let failed = false;
      try {
        execFileSync(
          process.execPath,
          [tsxCliPath, "src/scripts/importRxNormIngredientCatalog.ts", ...args],
          {
            cwd: BACKEND_ROOT,
            stdio: "pipe",
            env: {
              ...process.env,
              ...envOverrides,
            },
          },
        );
      } catch (err: unknown) {
        failed = true;
        const execErr = err as { status?: number };
        assert.notEqual(execErr.status, 0);
      }
      assert.ok(failed, `CLI invocation [${args.join(" ")}] must fail closed`);
    };

    assertCliFails(["--apply", "--dry-run"]);
    assertCliFails(["--staging", "--production"]);
    assertCliFails(["--staging", "--collection", "rxnormingredients"]);
    assertCliFails(["--collection", "drugs"]);
    assertCliFails(["--apply"], { RUN_PRODUCTION_IMPORTER: "" });
    console.info("  ✓ CLI safety refusals passed.");

    assert.equal(mongoose.connection.readyState, 0, "Tests must finish without connecting mongoose");
    console.info("\n=== ALL TASK 3H ACTIVE INGREDIENT IMPORTER SAFETY TESTS PASSED ===\n");
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
}

runTests().catch((err) => {
  console.error("\n❌ Task 3H tests FAILED:", err);
  process.exit(1);
});
