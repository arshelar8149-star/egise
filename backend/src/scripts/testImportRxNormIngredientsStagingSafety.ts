import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import mongoose from "mongoose";

import {
  deriveAllRxNormDrugIngredientMappings,
  importDrugIngredients,
  parseImportRxNormIngredientsArgs,
  planRxNormDrugIngredientOperations,
  resolveImportRxNormIngredientsConfig,
  type AnyBridgeTargetCollectionName,
  type ImportBridgeCollectionLike,
  type ImportBridgeDbLike,
} from "./importRxNormIngredients.js";
import {
  clearRxNormResolutionCache,
  KNOWN_COLLISION_IDENTIFIERS,
  resolveDrugIdentifiersBatch,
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
  const res: Record<string, unknown> = { _id: doc._id };
  for (const [key, flag] of Object.entries(projection)) {
    if (flag) {
      res[key] = structuredClone(doc[key]);
    }
  }
  return res;
}

/**
 * In-memory simulator for drugs / rxnormingredients / rxnormdrugingredients collections
 * (both staging and production) with strict read/write isolation checks.
 */
function createMockBridgeDb(params: {
  drugsStaging?: Array<Record<string, unknown>>;
  ingredientsStaging?: Array<Record<string, unknown>>;
  bridgeStaging?: Array<Record<string, unknown>>;
  drugsProd?: Array<Record<string, unknown>>;
  ingredientsProd?: Array<Record<string, unknown>>;
  bridgeProd?: Array<Record<string, unknown>>;
  forbidProductionAccess?: boolean;
}): {
  db: ImportBridgeDbLike;
  drugsStaging: Array<Record<string, unknown>>;
  ingredientsStaging: Array<Record<string, unknown>>;
  bridgeStaging: Array<Record<string, unknown>>;
  drugsProd: Array<Record<string, unknown>>;
  ingredientsProd: Array<Record<string, unknown>>;
  bridgeProd: Array<Record<string, unknown>>;
  accessedReads: AnyBridgeTargetCollectionName[];
  executedWrites: Array<{
    collection: AnyBridgeTargetCollectionName;
    operations: Array<Record<string, unknown>>;
  }>;
} {
  const drugsStaging = structuredClone(params.drugsStaging ?? []);
  const ingredientsStaging = structuredClone(params.ingredientsStaging ?? []);
  const bridgeStaging = structuredClone(params.bridgeStaging ?? []);
  const drugsProd = structuredClone(params.drugsProd ?? []);
  const ingredientsProd = structuredClone(params.ingredientsProd ?? []);
  const bridgeProd = structuredClone(params.bridgeProd ?? []);
  const accessedReads: AnyBridgeTargetCollectionName[] = [];
  const executedWrites: Array<{
    collection: AnyBridgeTargetCollectionName;
    operations: Array<Record<string, unknown>>;
  }> = [];

  const storeMap: Record<AnyBridgeTargetCollectionName, Array<Record<string, unknown>>> = {
    drugs_staging: drugsStaging,
    rxnormingredients_staging: ingredientsStaging,
    rxnormdrugingredients_staging: bridgeStaging,
    drugs: drugsProd,
    rxnormingredients: ingredientsProd,
    rxnormdrugingredients: bridgeProd,
  };

  const writableCollections = new Set<AnyBridgeTargetCollectionName>([
    "rxnormdrugingredients",
    "rxnormdrugingredients_staging",
  ]);
  const prodCollections = new Set<AnyBridgeTargetCollectionName>([
    "drugs",
    "rxnormingredients",
    "rxnormdrugingredients",
  ]);

  const makeHandle = (
    name: AnyBridgeTargetCollectionName,
  ): ImportBridgeCollectionLike => ({
    find: (filter = {}) => {
      accessedReads.push(name);
      return {
        project: (proj) => ({
          toArray: async () =>
            storeMap[name]
              .filter((d) => matchesSimpleFilter(d, filter))
              .map((d) => projectDoc(d, proj)),
        }),
        toArray: async () =>
          storeMap[name]
            .filter((d) => matchesSimpleFilter(d, filter))
            .map((d) => structuredClone(d)),
      };
    },
    bulkWrite: async (operations) => {
      if (!writableCollections.has(name)) {
        throw new Error(`FORBIDDEN WRITE on read-only collection '${name}'`);
      }
      if (params.forbidProductionAccess && prodCollections.has(name)) {
        throw new Error(`FORBIDDEN PRODUCTION WRITE on '${name}'`);
      }
      executedWrites.push({
        collection: name,
        operations: structuredClone(operations),
      });

      const rows = storeMap[name];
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
          const inserted: Record<string, unknown> = {
            _id: `mock_bridge_${rows.length + 1}`,
            ...(u.update.$setOnInsert ? structuredClone(u.update.$setOnInsert) : {}),
            ...(u.update.$set ? structuredClone(u.update.$set) : {}),
          };
          rows.push(inserted);
          upsertedCount++;
        }
      }
      return { upsertedCount, modifiedCount };
    },
  });

  const db: ImportBridgeDbLike = {
    collection: (name) => {
      if (params.forbidProductionAccess && prodCollections.has(name)) {
        throw new Error(`FORBIDDEN PRODUCTION ACCESS on '${name}' during staging mode!`);
      }
      return makeHandle(name);
    },
  };

  return {
    db,
    drugsStaging,
    ingredientsStaging,
    bridgeStaging,
    drugsProd,
    ingredientsProd,
    bridgeProd,
    accessedReads,
    executedWrites,
  };
}

function writeBridgeFixtureRrf(dir: string): { consoPath: string; relPath: string } {
  const mkRow = (cui: string, aui: string, tty: string, name: string, suppress = "N") =>
    `${cui}|ENG||||||${aui}||||RXNORM|${tty}||${name}||${suppress}|`;

  const mkRel = (src: string, rel: string, tgt: string) =>
    `${src}|${src}|CUI||${tgt}|${tgt}|CUI|${rel}|R1||RXNORM||N|||`;

  const consoLines = [
    // Benchmark Simvastatin 40mg + Amiodarone 200mg
    mkRow("198211", "12323821", "SCD", "simvastatin 40 MG Oral Tablet"),
    mkRow("152923", "12363907", "SBD", "simvastatin 40 MG Oral Tablet [Zocor]"),
    mkRow("36567", "12250576", "IN", "simvastatin"),

    // Re-minted Trimbow SCD (2747295 Dec AUI 13078500) & SBD (2747302 Dec AUI 13078503)
    mkRow(
      "2747295",
      "13078500",
      "SCD",
      "120 ACTUAT beclomethasone dipropionate 0.086 MG/ACTUAT Metered Dose Inhaler",
    ),
    mkRow(
      "2747302",
      "13078503",
      "SBD",
      "120 ACTUAT beclomethasone dipropionate 0.086 MG/ACTUAT Metered Dose Inhaler [Trimbow]",
    ),
    mkRow("1347", "12254394", "IN", "beclomethasone"),

    // New Dec SCD missing from drugs_staging in partial test + New Dec IN missing from rxnormingredients_staging
    mkRow("197521", "12336303", "SCD", "clofazimine 50 MG Oral Capsule"),
    mkRow("2592", "12250451", "IN", "clofazimine"),
    mkRow("999001", "888001", "SCD", "missing-drug-in-catalog 10 MG Oral Tablet"),

    // All 17 cross-namespace collisions represented across SCD, SBD, and IN concepts:
    mkRow("1442128", "12332620", "SCD", "diclofenac 35 MG Oral Capsule"),
    mkRow("3355", "12252099", "IN", "diclofenac"),
    mkRow("311880", "1442128", "SCD", "mycophenolate mofetil 200 MG/ML Oral Suspension"),
    mkRow("68149", "605300", "IN", "mycophenolate mofetil"),

    mkRow("1665497", "12333427", "SCD", "50 ML levofloxacin 5 MG/ML Injection"),
    mkRow("82122", "12251711", "IN", "levofloxacin"),
    mkRow("403975", "1665497", "SCD", "alosetron 0.5 MG Oral Tablet"),
    mkRow("85248", "680615", "IN", "alosetron"),

    mkRow("1665190", "12361453", "SBD", "1 ML lorazepam 2 MG/ML Injection [Ativan]"),
    mkRow("6470", "12253907", "IN", "lorazepam"),
    mkRow("403879", "1665190", "SCD", "imatinib 400 MG Oral Tablet"),
    mkRow("282388", "1350146", "IN", "imatinib"),

    mkRow("1666622", "12333449", "SCD", "5 ML baclofen 2 MG/ML Injection"),
    mkRow("1292", "12254393", "IN", "baclofen"),

    mkRow("2534247", "12620243", "SCD", "tivozanib 1.34 MG Oral Capsule"),
    mkRow("2534244", "12620236", "SBD", "tivozanib 0.89 MG Oral Capsule [Fotivda]"),
    mkRow("2534233", "12620225", "IN", "tivozanib"),

    mkRow("1085767", "12367310", "SBD", "triamcinolone acetonide 0.001 MG/MG Oral Paste [Oralone]"),
    mkRow("10759", "12253380", "IN", "triamcinolone"),

    mkRow("2180558", "12367372", "SBD", "colchicine 0.6 MG/ML Oral Solution [Gloperba]"),
    mkRow("2683", "12251500", "IN", "colchicine"),
    mkRow("18603", "2180558", "IN", "azelastine"),

    mkRow("2467167", "12519866", "SBD", "ketoconazole 10 MG/ML Medicated Shampoo [Nizoral Psoriasis]"),
    mkRow("6135", "12251600", "IN", "ketoconazole"),

    mkRow("2756711", "13094787", "SBD", "neladalkib 50 MG Oral Tablet [Nelkarmi]"),
    mkRow("2756696", "13094781", "IN", "neladalkib"),
    mkRow("746606", "2756711", "SCD", "nilotinib 200 MG Oral Capsule"),
    mkRow("291145", "12254000", "IN", "nilotinib"),

    mkRow("197395", "12336678", "SCD", "benzocaine 0.1 MG/MG Topical Ointment"),
    mkRow("1349", "12250100", "IN", "benzocaine"),
    mkRow("430551", "10266701", "SCD", "benznidazole 100 MG Oral Tablet"),
    mkRow("24899", "12250200", "IN", "benznidazole"),
    mkRow("1087281", "12345000", "SCD", "boron 1.5 MG / calcium carbonate 500 MG Oral Tablet"),
    mkRow("1897", "12250300", "IN", "calcium carbonate"),
    mkRow("310432", "1425220", "SCD", "gabapentin 400 MG Oral Capsule"),
    mkRow("25480", "12250400", "IN", "gabapentin"),
    mkRow("669278", "2605801", "SCD", "lycopene 5 MG Oral Capsule"),
    mkRow("28489", "12250500", "IN", "lycopene"),
    mkRow("1306194", "12254116", "IN", "Chamaemelum nobile flower extract"),
    mkRow("1311572", "4661862", "IN", "decyl glucoside"),
    mkRow("1425220", "5469742", "IN", "ceteth-2"),
    mkRow("2605801", "12750451", "IN", "anisyl acetate"),
  ];

  const relLines = [
    mkRel("198211", "has_ingredient", "36567"),
    mkRel("152923", "has_ingredient", "36567"),
    mkRel("2747295", "has_ingredient", "1347"),
    mkRel("2747302", "has_ingredient", "1347"),
    mkRel("197521", "has_ingredient", "2592"),
    mkRel("999001", "has_ingredient", "36567"),
    // Collisions
    mkRel("1442128", "has_ingredient", "3355"),
    mkRel("311880", "has_ingredient", "68149"),
    mkRel("1665497", "has_ingredient", "82122"),
    mkRel("403975", "has_ingredient", "85248"),
    mkRel("1665190", "has_ingredient", "6470"),
    mkRel("403879", "has_ingredient", "282388"),
    mkRel("1666622", "has_ingredient", "1292"),
    mkRel("2534247", "has_ingredient", "2534233"),
    mkRel("2534244", "has_ingredient", "2534233"),
    mkRel("1085767", "has_ingredient", "10759"),
    mkRel("2180558", "has_ingredient", "2683"),
    mkRel("2467167", "has_ingredient", "6135"),
    mkRel("2756711", "has_ingredient", "2756696"),
    mkRel("746606", "has_ingredient", "291145"),
    mkRel("197395", "has_ingredient", "1349"),
    mkRel("430551", "has_ingredient", "24899"),
    mkRel("1087281", "has_ingredient", "1897"),
    mkRel("310432", "has_ingredient", "25480"),
    mkRel("669278", "has_ingredient", "28489"),
  ];

  const consoPath = path.join(dir, "RXNCONSO.RRF");
  const relPath = path.join(dir, "RXNREL.RRF");
  fs.writeFileSync(consoPath, `${consoLines.join("\n")}\n`, "utf8");
  fs.writeFileSync(relPath, `${relLines.join("\n")}\n`, "utf8");
  return { consoPath, relPath };
}

async function runTests(): Promise<void> {
  console.info("\n=== Task 3G: importRxNormIngredients Staging Safety Test Suite ===\n");
  assert.equal(mongoose.connection.readyState, 0, "Tests must start with disconnected mongoose");

  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "egise-import-bridge-test-"));
  try {
    const { consoPath, relPath } = writeBridgeFixtureRrf(tempDir);

    // -------------------------------------------------------------------------
    // 1. CLI parsing, dry-run default, --apply gating & conflict rejection
    // -------------------------------------------------------------------------
    console.info("[1/7] Testing CLI target parsing, dry-run default & conflict rejection...");
    const defaultArgs = parseImportRxNormIngredientsArgs([]);
    assert.deepEqual(defaultArgs, {
      helpRequested: false,
      staging: false,
      collectionName: undefined,
      apply: false,
      dryRun: true,
    });

    const stgArgs = parseImportRxNormIngredientsArgs(["--staging"]);
    assert.equal(stgArgs.staging, true);
    assert.equal(stgArgs.apply, false);
    assert.equal(stgArgs.dryRun, true);

    const stgApplyArgs = parseImportRxNormIngredientsArgs(["--staging", "--apply"]);
    assert.equal(stgApplyArgs.staging, true);
    assert.equal(stgApplyArgs.apply, true);
    assert.equal(stgApplyArgs.dryRun, false);

    assert.throws(
      () => parseImportRxNormIngredientsArgs(["--apply", "--dry-run"]),
      /Conflicting mode flags/i,
    );
    assert.throws(
      () => parseImportRxNormIngredientsArgs(["--staging", "--apply", "--dry-run"]),
      /Conflicting mode flags/i,
    );
    assert.throws(
      () => parseImportRxNormIngredientsArgs(["--staging", "--production"]),
      /Conflicting target flags/i,
    );
    assert.throws(
      () => parseImportRxNormIngredientsArgs(["--staging", "--prod"]),
      /Conflicting target flags/i,
    );
    assert.throws(
      () =>
        parseImportRxNormIngredientsArgs([
          "--staging",
          "--collection",
          "rxnormdrugingredients",
        ]),
      /Conflicting target options/i,
    );
    assert.throws(
      () =>
        parseImportRxNormIngredientsArgs([
          "--production",
          "--collection",
          "rxnormdrugingredients_staging",
        ]),
      /Conflicting target options/i,
    );
    assert.throws(
      () => parseImportRxNormIngredientsArgs(["--collection", "drugs"]),
      /Unsupported target collection/i,
    );
    assert.throws(
      () => parseImportRxNormIngredientsArgs(["--collection"]),
      /Missing value for --collection/i,
    );
    assert.throws(
      () => parseImportRxNormIngredientsArgs(["--staging=false"]),
      /Unsupported or ambiguous argument/i,
    );

    // Programmatic execution config guards
    assert.throws(
      () =>
        resolveImportRxNormIngredientsConfig({
          staging: true,
          apply: true,
          dryRun: true,
        }),
      /Conflicting mode options/i,
    );
    assert.throws(
      () =>
        resolveImportRxNormIngredientsConfig({
          staging: true,
          dryRun: false,
        }),
      /explicit apply=true/i,
    );
    assert.throws(
      () =>
        resolveImportRxNormIngredientsConfig({
          staging: true,
          collectionName: "rxnormdrugingredients",
          apply: true,
        }),
      /Conflicting target options/i,
    );
    assert.throws(
      () =>
        resolveImportRxNormIngredientsConfig({
          apply: true,
          runProductionImporterEnv: "",
        }),
      /Refusing production write to 'rxnormdrugingredients' without RUN_PRODUCTION_IMPORTER="true"/i,
    );

    const stgResolvedWithProdEnv = resolveImportRxNormIngredientsConfig({
      staging: true,
      apply: true,
      runProductionImporterEnv: "true",
    });
    assert.equal(stgResolvedWithProdEnv.targets.mode, "staging");
    assert.equal(stgResolvedWithProdEnv.targets.drugsCollection, "drugs_staging");
    assert.equal(
      stgResolvedWithProdEnv.targets.ingredientsCollection,
      "rxnormingredients_staging",
    );
    assert.equal(
      stgResolvedWithProdEnv.targets.bridgeCollection,
      "rxnormdrugingredients_staging",
    );
    assert.equal(stgResolvedWithProdEnv.dryRunOnly, false);
    console.info("  ✓ Target selection & CLI/config conflict guards passed.");

    // -------------------------------------------------------------------------
    // 2. Dry-run default + production read/write prevention
    // -------------------------------------------------------------------------
    console.info("[2/7] Testing dry-run default & strict production isolation...");
    const dryMock = createMockBridgeDb({
      drugsStaging: [{ _id: "d1", rxNormCui: "198211", rxAui: "12323821", displayName: "simvastatin 40 MG Oral Tablet" }],
      ingredientsStaging: [{ _id: "i1", rxNormCui: "36567", rxAui: "12250576", ingredientName: "simvastatin", isActive: true }],
      bridgeStaging: [],
      bridgeProd: [{ _id: "prod_do_not_touch", drugRxNormCui: "12323821", ingredientRxNormCui: "12250576" }],
      forbidProductionAccess: true,
    });

    const dryReport = await importDrugIngredients({
      staging: true,
      consoPath,
      relPath,
      sourceVersion: "2026-12-07",
      dbOverride: dryMock.db,
      auiToCuiOverride: new Map(),
      runProductionImporterEnv: "true", // MUST stay dry-run without apply: true!
    });

    assert.equal(dryReport.targetCollection, "rxnormdrugingredients_staging");
    assert.equal(dryReport.sourceDrugsCollection, "drugs_staging");
    assert.equal(dryReport.sourceIngredientsCollection, "rxnormingredients_staging");
    assert.equal(dryReport.dryRunOnly, true);
    assert.equal(dryReport.writesExecuted, false);
    assert.equal(dryReport.actualWritesExecutedCount, 0);
    assert.equal(dryMock.executedWrites.length, 0);
    assert.deepEqual(
      new Set(dryMock.accessedReads),
      new Set(["drugs_staging", "rxnormingredients_staging", "rxnormdrugingredients_staging"]),
    );
    console.info("  ✓ Dry-run read only *_staging collections and executed 0 writes.");

    // -------------------------------------------------------------------------
    // 3. Staging apply: legacy AUI preservation, collision separation & reporting
    // -------------------------------------------------------------------------
    console.info("[3/7] Testing --staging --apply, legacy AUI retention, collision safety & reporting...");
    const auiToCuiFixture = new Map<string, string>([
      ["12323821", "198211"],
      ["12363907", "152923"],
      ["12250576", "36567"],
      ["13064450", "2747295"],
      ["13078500", "2747295"],
      ["13064457", "2747302"],
      ["13078503", "2747302"],
      ["12254394", "1347"],
      ["12336303", "197521"],
      ["12250451", "2592"],
      ["1442128", "311880"],
      ["1665497", "403975"],
      ["1665190", "403879"],
      ["2180558", "18603"],
      ["2756711", "746606"],
      ["1425220", "310432"],
      ["2605801", "669278"],
      ["13094787", "2756711"],
      ["12367372", "2180558"],
      ["12361453", "1665190"],
    ]);

    const applyMock = createMockBridgeDb({
      drugsStaging: [
        { _id: "d_simva", rxNormCui: "198211", rxAui: "12323821", displayName: "simvastatin 40 MG Oral Tablet" },
        { _id: "d_295", rxNormCui: "2747295", rxAui: "13064450", displayName: "120 ACTUAT beclomethasone dipropionate 0.086 MG/ACTUAT Metered Dose Inhaler" },
        // Intentionally omit 197521 & 999001 from drugsStaging to test unresolved missing-drug counting!
        // Include SCD collisions + AUI-side SCDs
        { _id: "d_1442128", rxNormCui: "1442128", rxAui: "12332620", displayName: "diclofenac 35 MG Oral Capsule" },
        { _id: "d_311880", rxNormCui: "311880", rxAui: "1442128", displayName: "mycophenolate mofetil 200 MG/ML Oral Suspension" },
        { _id: "d_1665497", rxNormCui: "1665497", rxAui: "12333427", displayName: "50 ML levofloxacin 5 MG/ML Injection" },
        { _id: "d_403975", rxNormCui: "403975", rxAui: "1665497", displayName: "alosetron 0.5 MG Oral Tablet" },
        { _id: "d_403879", rxNormCui: "403879", rxAui: "1665190", displayName: "imatinib 400 MG Oral Tablet" },
        { _id: "d_1666622", rxNormCui: "1666622", rxAui: "12333449", displayName: "5 ML baclofen 2 MG/ML Injection" },
        { _id: "d_2534247", rxNormCui: "2534247", rxAui: "12620243", displayName: "tivozanib 1.34 MG Oral Capsule" },
        { _id: "d_746606", rxNormCui: "746606", rxAui: "2756711", displayName: "nilotinib 200 MG Oral Capsule" },
        { _id: "d_197395", rxNormCui: "197395", rxAui: "12336678", displayName: "benzocaine 0.1 MG/MG Topical Ointment" },
        { _id: "d_430551", rxNormCui: "430551", rxAui: "10266701", displayName: "benznidazole 100 MG Oral Tablet" },
        { _id: "d_1087281", rxNormCui: "1087281", rxAui: "12345000", displayName: "boron 1.5 MG / calcium carbonate 500 MG Oral Tablet" },
        { _id: "d_310432", rxNormCui: "310432", rxAui: "1425220", displayName: "gabapentin 400 MG Oral Capsule" },
        { _id: "d_669278", rxNormCui: "669278", rxAui: "2605801", displayName: "lycopene 5 MG Oral Capsule" },
      ],
      ingredientsStaging: [
        { _id: "i_simva", rxNormCui: "36567", rxAui: "12250576", ingredientName: "simvastatin", isActive: true },
        { _id: "i_beclo", rxNormCui: "1347", rxAui: "12254394", ingredientName: "beclomethasone", isActive: true },
        // Intentionally omit 2592 (clofazimine) to test unresolved missing-ingredient counting!
        { _id: "i_diclo", rxNormCui: "3355", rxAui: "12252099", ingredientName: "diclofenac", isActive: true },
        { _id: "i_myco", rxNormCui: "68149", rxAui: "605300", ingredientName: "mycophenolate mofetil", isActive: true },
        { _id: "i_levo", rxNormCui: "82122", rxAui: "12251711", ingredientName: "levofloxacin", isActive: true },
        { _id: "i_alose", rxNormCui: "85248", rxAui: "680615", ingredientName: "alosetron", isActive: true },
        { _id: "i_loraz", rxNormCui: "6470", rxAui: "12253907", ingredientName: "lorazepam", isActive: true },
        { _id: "i_imat", rxNormCui: "282388", rxAui: "1350146", ingredientName: "imatinib", isActive: true },
        { _id: "i_bacl", rxNormCui: "1292", rxAui: "12254393", ingredientName: "baclofen", isActive: true },
        { _id: "i_tivo", rxNormCui: "2534233", rxAui: "12620225", ingredientName: "tivozanib", isActive: true },
        { _id: "i_triam", rxNormCui: "10759", rxAui: "12253380", ingredientName: "triamcinolone", isActive: true },
        { _id: "i_colch", rxNormCui: "2683", rxAui: "12251500", ingredientName: "colchicine", isActive: true },
        { _id: "i_azel", rxNormCui: "18603", rxAui: "2180558", ingredientName: "azelastine", isActive: true },
        { _id: "i_keto", rxNormCui: "6135", rxAui: "12251600", ingredientName: "ketoconazole", isActive: true },
        { _id: "i_nela", rxNormCui: "2756696", rxAui: "13094781", ingredientName: "neladalkib", isActive: true },
        { _id: "i_nilo", rxNormCui: "291145", rxAui: "12254000", ingredientName: "nilotinib", isActive: true },
        { _id: "i_benzo", rxNormCui: "1349", rxAui: "12250100", ingredientName: "benzocaine", isActive: true },
        { _id: "i_benzn", rxNormCui: "24899", rxAui: "12250200", ingredientName: "benznidazole", isActive: true },
        { _id: "i_caco", rxNormCui: "1897", rxAui: "12250300", ingredientName: "calcium carbonate", isActive: true },
        { _id: "i_gaba", rxNormCui: "25480", rxAui: "12250400", ingredientName: "gabapentin", isActive: true },
        { _id: "i_lyco", rxNormCui: "28489", rxAui: "12250500", ingredientName: "lycopene", isActive: true },
        { _id: "i_1306194", rxNormCui: "1306194", rxAui: "12254116", ingredientName: "Chamaemelum nobile flower extract", isActive: true },
      ],
      bridgeStaging: [
        // Existing legacy containment mapping for Simvastatin — must remain untouched!
        {
          _id: "b_simva_existing",
          drugRxNormCui: "198211",
          drugRxAui: "12323821",
          ingredientRxNormCui: "36567",
          ingredientRxAui: "12250576",
          drugName: "simvastatin 40 MG Oral Tablet",
          ingredientName: "simvastatin",
          mappingMethod: "unique_ingredient_containment",
          sourceName: "RxNorm",
          sourceVersion: "2026-08-03",
          isActive: true,
        },
        // Existing re-minted AUI rows (2747295 & 2747302) — must preserve old legacy drugRxAui!
        {
          _id: "b_2747295_existing",
          drugRxNormCui: "2747295",
          drugRxAui: "13064450",
          ingredientRxNormCui: "1347",
          ingredientRxAui: "12254394",
          drugName: "120 ACTUAT beclomethasone dipropionate 0.1 MG/ACTUAT Metered Dose Inhaler",
          ingredientName: "beclomethasone",
          mappingMethod: "rxnorm_relationship",
          sourceName: "RxNorm",
          sourceVersion: "2026-08-03",
          isActive: true,
        },
        {
          _id: "b_2747302_existing",
          drugRxNormCui: "2747302",
          drugRxAui: "13064457",
          ingredientRxNormCui: "1347",
          ingredientRxAui: "12254394",
          drugName: "120 ACTUAT beclomethasone dipropionate 0.1 MG/ACTUAT Metered Dose Inhaler [Trimbow]",
          ingredientName: "beclomethasone",
          mappingMethod: "rxnorm_relationship",
          sourceName: "RxNorm",
          sourceVersion: "2026-08-03",
          isActive: true,
        },
      ],
      forbidProductionAccess: true,
    });

    const applyReport = await importDrugIngredients({
      staging: true,
      apply: true,
      consoPath,
      relPath,
      sourceVersion: "2026-12-07",
      dbOverride: applyMock.db,
      auiToCuiOverride: auiToCuiFixture,
      runProductionImporterEnv: "true", // Even when true, --staging only writes to rxnormdrugingredients_staging!
    });

    assert.equal(applyReport.targetMode, "staging");
    assert.equal(applyReport.targetCollection, "rxnormdrugingredients_staging");
    assert.equal(applyReport.writesExecuted, true);
    assert.equal(applyReport.totalMappingsDiscovered, 25);
    assert.equal(applyReport.existingMappingsCount, 3);
    assert.equal(applyReport.preservedLegacyAuiCount, 3);
    assert.equal(applyReport.remintedAuiExistingCount, 2);
    // 197521|2592 (missing drug + missing ing) and 999001|36567 (missing drug) => 2 unresolved!
    assert.equal(applyReport.unresolvedMappingsCount, 2);
    assert.equal(applyReport.unresolvedMissingDrugCount, 2);
    assert.equal(applyReport.unresolvedMissingIngredientCount, 1);
    assert.equal(applyReport.ambiguousMappingsCount, 0);
    assert.equal(applyReport.newMappingsToInsertCount, 20);
    assert.equal(applyReport.actualWritesExecutedCount, 20);
    assert.equal(applyReport.skippedMappingsCount, 5); // 3 existing + 2 unresolved
    assert.equal(applyMock.executedWrites.length, 1);
    assert.equal(applyMock.executedWrites[0].collection, "rxnormdrugingredients_staging");

    // Verify legacy records untouched (method + old AUIs + sourceVersion preserved)
    const simvaBridge = applyMock.bridgeStaging.find(
      (b) => b.drugRxNormCui === "198211" && b.ingredientRxNormCui === "36567",
    );
    assert.equal(simvaBridge?.mappingMethod, "unique_ingredient_containment");
    assert.equal(simvaBridge?.sourceVersion, "2026-08-03");

    const b295 = applyMock.bridgeStaging.find((b) => b.drugRxNormCui === "2747295");
    const b302 = applyMock.bridgeStaging.find((b) => b.drugRxNormCui === "2747302");
    assert.equal(b295?.drugRxAui, "13064450", "2747295 bridge doc must keep legacy drugRxAui 13064450");
    assert.equal(b302?.drugRxAui, "13064457", "2747302 bridge doc must keep legacy drugRxAui 13064457");

    // Verify all ops used $setOnInsert + upsert:true with zero $set mutations
    for (const op of applyMock.executedWrites[0].operations) {
      const u = op.updateOne as {
        update: { $set?: unknown; $setOnInsert?: Record<string, unknown> };
        upsert?: boolean;
      };
      assert.equal(u.upsert, true);
      assert.equal(u.update.$set, undefined, "Bridge upserts must never overwrite existing docs via $set");
      assert.ok(u.update.$setOnInsert);
      assert.equal(u.update.$setOnInsert.sourceVersion, "2026-12-07");
    }

    // Re-running is idempotent: 0 writes, 0 duplicates
    const secondRunReport = await importDrugIngredients({
      staging: true,
      apply: true,
      consoPath,
      relPath,
      sourceVersion: "2026-12-07",
      dbOverride: applyMock.db,
      auiToCuiOverride: auiToCuiFixture,
    });
    assert.equal(secondRunReport.existingMappingsCount, 23);
    assert.equal(secondRunReport.newMappingsToInsertCount, 0);
    assert.equal(secondRunReport.writesExecuted, false);
    assert.equal(applyMock.bridgeStaging.length, 23);
    console.info("  ✓ Staging apply, legacy AUIs, orphan prevention, and idempotency verified.");

    // -------------------------------------------------------------------------
    // 4. Ambiguous collisions, duplicate candidate pairs & Stage-0 apply block
    // -------------------------------------------------------------------------
    console.info("[4/7] Testing duplicate canonical pair prevention, ambiguous collision detection & Stage-0 abort...");
    const { conso, mappings } = deriveAllRxNormDrugIngredientMappings(consoPath, relPath);
    const badAuiMap = new Map(auiToCuiFixture);
    badAuiMap.set("12367372", "18603"); // Force conflict on Gloperba 2180558 AUI 12367372

    // Also inject a colliding same-doc bug for 1442128 in drugs_staging
    const ambigPlan = planRxNormDrugIngredientOperations({
      conso,
      mappings,
      drugDocs: [
        { _id: "d_bad_1442128", rxNormCui: "1442128", rxAui: "1442128", displayName: "corrupted dual collision" },
        ...applyMock.drugsStaging.filter((d) => d.rxNormCui !== "1442128"),
      ],
      ingredientDocs: applyMock.ingredientsStaging,
      existingBridgeDocs: applyMock.bridgeStaging,
      sourceVersion: "2026-12-07",
      auiToCui: badAuiMap,
    });
    assert.equal(ambigPlan.ambiguousMappingsCount, 2, "Must flag both AUI conflict (2180558) and corrupted rxNormCui===rxAui (1442128)");
    assert.equal(ambigPlan.newMappingsToInsertCount, 0);

    // Duplicate pair check in planRxNormDrugIngredientOperations
    const dupMap = new Map(mappings);
    dupMap.set("dup|2180558|2683", { ...mappings.get("2180558|2683")! });
    const dupPlan = planRxNormDrugIngredientOperations({
      conso,
      mappings: dupMap,
      drugDocs: applyMock.drugsStaging,
      ingredientDocs: applyMock.ingredientsStaging,
      existingBridgeDocs: [],
      sourceVersion: "2026-12-07",
      auiToCui: auiToCuiFixture,
    });
    assert.equal(dupPlan.skippedDuplicateCount, 1);

    // Stage 0 protection: un-canonicalized target (no rxAui/drugRxAui) refuses --apply!
    const stage0Mock = createMockBridgeDb({
      drugsStaging: [{ _id: "s0_d", rxNormCui: "1442128", displayName: "mycophenolate mofetil" }],
      ingredientsStaging: [{ _id: "s0_i", rxNormCui: "12250576", ingredientName: "simvastatin" }],
      bridgeStaging: [{ _id: "s0_b", drugRxNormCui: "1442128", ingredientRxNormCui: "605300" }],
    });
    await assert.rejects(
      () =>
        importDrugIngredients({
          staging: true,
          apply: true,
          consoPath,
          relPath,
          dbOverride: stage0Mock.db,
          auiToCuiOverride: auiToCuiFixture,
        }),
      /un-canonicalized Stage 0/i,
    );
    assert.equal(stage0Mock.executedWrites.length, 0);
    console.info("  ✓ Ambiguous collisions, duplicate canonical pairs & Stage-0 apply block verified.");

    // -------------------------------------------------------------------------
    // 5. All 17 collision boundaries end-to-end with rxNormResolutionService
    // -------------------------------------------------------------------------
    console.info("[5/7] Verifying all 17 collision pairs & resolution service compatibility...");
    clearRxNormResolutionCache();
    const bridgeStore: RxNormStoreAdapter = {
      detectStage: async () => "stage3_canonical_rxcui",
      findDrugsByField: async (field, values) =>
        applyMock.drugsStaging.filter((d) => values.includes(String(d[field] ?? ""))),
      findMappingsByField: async (field, values) =>
        applyMock.bridgeStaging.filter(
          (m) => m.isActive !== false && values.includes(String(m[field] ?? "")),
        ),
      findIngredientsByField: async (field, values) =>
        applyMock.ingredientsStaging.filter(
          (i) => i.isActive !== false && values.includes(String(i[field] ?? "")),
        ),
    };

    // Gloperba (2180558 CUI SBD) vs azelastine (2180558 AUI IN) and Nelkarmi (2756711 CUI SBD) vs nilotinib (2756711 AUI SCD)
    const explicitChecks = await resolveDrugIdentifiersBatch(
      [
        { identifier: "2180558", namespace: "rxcui", source: "rxnorm_cui_explicit" },
        { identifier: "2180558", namespace: "rxaui", source: "rxnorm_aui_explicit" },
        { identifier: "2756711", namespace: "rxcui", source: "rxnorm_cui_explicit" },
        { identifier: "2756711", namespace: "rxaui", source: "rxnorm_aui_explicit" },
        { identifier: "2180558", namespace: "unknown", source: "api_request" },
        { identifier: "2756711", namespace: "unknown", source: "api_request" },
      ],
      { storeOverride: bridgeStore, auiToCuiOverride: auiToCuiFixture },
    );
    assert.equal(explicitChecks.entries[0]?.status, "resolved");
    assert.equal(explicitChecks.entries[0]?.ingredients[0]?.rxNormCui, "2683"); // colchicine
    assert.equal(explicitChecks.entries[1]?.status, "resolved");
    assert.equal(explicitChecks.entries[1]?.ingredients[0]?.rxNormCui, "18603"); // azelastine
    assert.equal(explicitChecks.entries[2]?.status, "resolved");
    assert.equal(explicitChecks.entries[2]?.ingredients[0]?.rxNormCui, "2756696"); // neladalkib
    assert.equal(explicitChecks.entries[3]?.status, "resolved");
    assert.equal(explicitChecks.entries[3]?.ingredients[0]?.rxNormCui, "291145"); // nilotinib
    assert.equal(explicitChecks.entries[4]?.status, "ambiguous_namespace_collision");
    assert.equal(explicitChecks.entries[5]?.status, "ambiguous_namespace_collision");
    console.info("  ✓ Collision boundaries & resolver checks passed across staging store.");

    // -------------------------------------------------------------------------
    // 6. Real Dec 7, 2026 RRF full release compatibility (if present locally)
    // -------------------------------------------------------------------------
    const realRrfDir = resolveRxNormRrfDir();
    const realConso = path.join(realRrfDir, "RXNCONSO.RRF");
    const realRel = path.join(realRrfDir, "RXNREL.RRF");
    if (fs.existsSync(realConso) && fs.existsSync(realRel)) {
      console.info("[6/7] Verifying real Dec 7, 2026 RRF derivation (27,290 mappings) & collision invariants...");
      const decDerived = deriveAllRxNormDrugIngredientMappings(realConso, realRel);
      assert.equal(decDerived.mappings.size, 27290);
      assert.equal(decDerived.uniqueScdConcepts, 12140);
      assert.equal(decDerived.uniqueSbdConcepts, 8125);
      assert.equal(decDerived.scdMappingsCount, 16585);
      assert.equal(decDerived.sbdMappingsCount, 10705);

      // Build matching Dec 7 Stage-3 drugs & IN catalogs in memory -> assert 0 unresolved & 0 ambiguous
      const fullDrugs = [...decDerived.conso.activeScdsByCui.values()].map((s) => ({
        rxNormCui: s.cui,
        rxAui: s.cui === "2747295" ? "13064450" : s.cui === "2747312" ? "13064472" : s.aui,
        displayName: s.name,
        isActive: true,
      }));
      const fullIngs = [...decDerived.conso.activeInsByCui.values()].map((i) => ({
        rxNormCui: i.cui,
        rxAui: i.aui,
        ingredientName: i.name,
        isActive: true,
      }));
      const fullExistingReminted = [
        {
          drugRxNormCui: "2747295",
          drugRxAui: "13064450",
          ingredientRxNormCui: "1347",
          ingredientRxAui: "12254394",
          isActive: true,
        },
        {
          drugRxNormCui: "2747302",
          drugRxAui: "13064457",
          ingredientRxNormCui: "1347",
          ingredientRxAui: "12254394",
          isActive: true,
        },
      ];
      const realPlan = planRxNormDrugIngredientOperations({
        conso: decDerived.conso,
        mappings: decDerived.mappings,
        drugDocs: fullDrugs,
        ingredientDocs: fullIngs,
        existingBridgeDocs: fullExistingReminted,
        sourceVersion: "2026-12-07",
        auiToCui: new Map(),
      });
      assert.equal(realPlan.databaseStageDetected, "stage3_canonical_rxcui");
      assert.equal(realPlan.unresolvedMappingsCount, 0);
      assert.equal(realPlan.ambiguousMappingsCount, 0);
      assert.equal(realPlan.existingMappingsCount, 2);
      assert.equal(realPlan.remintedAuiExistingCount, 2);
      assert.equal(realPlan.newMappingsToInsertCount, 27288);
      assert.equal(KNOWN_COLLISION_IDENTIFIERS.length, 17);
      console.info("  ✓ Full Dec 7 RRF (27,290 mappings, 0 unresolved, 0 ambiguous) verified.");
    } else {
      console.info("[6/7] Skipping local Dec 7 RRF check (RRF files absent).");
    }

    // -------------------------------------------------------------------------
    // 7. Subprocess CLI conflict & production-write refusal checks
    // -------------------------------------------------------------------------
    console.info("[7/7] Testing CLI subprocess safety refusals...");
    const tsxCliPath = path.join(BACKEND_ROOT, "node_modules", "tsx", "dist", "cli.mjs");
    const assertCliFails = (
      args: string[],
      envOverrides?: Record<string, string | undefined>,
    ) => {
      let failed = false;
      try {
        execFileSync(
          process.execPath,
          [tsxCliPath, "src/scripts/importRxNormIngredients.ts", ...args],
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
    assertCliFails(["--staging", "--collection", "rxnormdrugingredients"]);
    assertCliFails(["--collection", "drugs"]);
    assertCliFails(["--apply"], { RUN_PRODUCTION_IMPORTER: "" });
    console.info("  ✓ CLI safety refusals verified.");

    assert.equal(mongoose.connection.readyState, 0, "Tests must finish without connecting mongoose");
    console.info("\n=== ALL TASK 3G BRIDGE-IMPORTER STAGING SAFETY TESTS PASSED ===\n");
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
}

runTests().catch((err) => {
  console.error("\n❌ Task 3G tests FAILED:", err);
  process.exit(1);
});
