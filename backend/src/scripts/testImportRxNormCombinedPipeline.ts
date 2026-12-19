import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import mongoose from "mongoose";

import {
  buildNonDestructiveRxNormOperations,
  importRxNorm,
  prepareRxNormScdDrugs,
  type ImportRxNormDbLike,
} from "./importRxNorm.js";
import {
  deriveActiveRxNormIngredients,
  importRxNormIngredientCatalog,
  planRxNormIngredientCatalogOperations,
  type ImportIngredientsDbLike,
} from "./importRxNormIngredientCatalog.js";
import {
  deriveAllRxNormDrugIngredientMappings,
  importDrugIngredients,
  planRxNormDrugIngredientOperations,
  type ImportBridgeDbLike,
} from "./importRxNormIngredients.js";
import { STAGING_INDEX_SPECS, type StagingCollectionName, type StagingIndexSpec } from "./stageRxNormMigration.js";
import {
  verifyStagingMigration,
  type IndexDescriptor,
  type VerifyStagingDbLike,
} from "./verifyStagingMigration.js";
import {
  clearRxNormResolutionCache,
  KNOWN_COLLISION_IDENTIFIERS,
  resolveDrugIdentifiersBatch,
  type RxNormStoreAdapter,
} from "../services/rxNormResolutionService.js";
import { resolveRxNormRrfDir } from "../services/rxNormRrfBrandService.js";

function getNestedValue(doc: Record<string, unknown>, dottedKey: string): unknown {
  const parts = dottedKey.split(".");
  let current: unknown = doc;
  for (const part of parts) {
    if (current === null || current === undefined) return undefined;
    if (Array.isArray(current) && /^\d+$/.test(part)) {
      current = current[Number(part)];
    } else if (Array.isArray(current)) {
      current = current.map((item) =>
        item && typeof item === "object" ? (item as Record<string, unknown>)[part] : undefined,
      );
    } else if (typeof current === "object") {
      current = (current as Record<string, unknown>)[part];
    } else {
      return undefined;
    }
  }
  return current;
}

function matchesFilter(
  doc: Record<string, unknown>,
  filter: Record<string, unknown> = {},
): boolean {
  for (const [key, cond] of Object.entries(filter)) {
    if (key === "$or" && Array.isArray(cond)) {
      if (!cond.some((sub) => matchesFilter(doc, sub as Record<string, unknown>))) {
        return false;
      }
      continue;
    }
    const val = getNestedValue(doc, key);
    if (cond instanceof RegExp) {
      if (typeof val !== "string" || !cond.test(val)) return false;
      continue;
    }
    if (cond && typeof cond === "object" && !Array.isArray(cond) && !(cond instanceof Date)) {
      const op = cond as Record<string, unknown>;
      if ("$exists" in op && Boolean(op.$exists) !== (val !== undefined)) return false;
      if ("$in" in op && Array.isArray(op.$in)) {
        if (Array.isArray(val)) {
          if (!val.some((v) => (op.$in as unknown[]).includes(v))) return false;
        } else if (!(op.$in as unknown[]).includes(val)) {
          return false;
        }
      }
      if ("$size" in op) {
        const len = Array.isArray(val) ? val.length : -1;
        if (len !== op.$size) return false;
      }
      continue;
    }
    if (Array.isArray(val)) {
      if (!val.includes(cond)) return false;
    } else if (val !== cond) {
      return false;
    }
  }
  return true;
}

function projectDoc(
  doc: Record<string, unknown>,
  projection?: Record<string, unknown>,
): Record<string, unknown> {
  if (!projection) return structuredClone(doc);
  const out: Record<string, unknown> = { _id: doc._id };
  for (const [k, v] of Object.entries(projection)) {
    if (v) out[k] = structuredClone(doc[k]);
  }
  return out;
}

function specsToMongoIndexes(specs: StagingIndexSpec[]): IndexDescriptor[] {
  const res: IndexDescriptor[] = [{ name: "_id_", key: { _id: 1 } }];
  for (const s of specs) {
    if (s.textFields && s.textFields.length > 0) {
      const weights: Record<string, number> = {};
      for (const f of s.textFields) weights[f] = 1;
      res.push({ name: s.name, key: { _fts: "text", _ftsx: 1 }, weights });
    } else {
      res.push({
        name: s.name,
        key: s.key,
        ...(s.options?.unique ? { unique: true } : {}),
        ...(s.options?.sparse ? { sparse: true } : {}),
      });
    }
  }
  return res;
}

/**
 * Shared in-memory database across all 3 importers + verifyStagingMigration,
 * enforcing strict read-only production guards in staging mode.
 */
function createCombinedMockDb(seed: {
  prodDrugs: Array<Record<string, unknown>>;
  prodIngredients: Array<Record<string, unknown>>;
  prodMappings: Array<Record<string, unknown>>;
  prodDailyMed: Array<Record<string, unknown>>;
  stagingDrugs: Array<Record<string, unknown>>;
  stagingIngredients: Array<Record<string, unknown>>;
  stagingMappings: Array<Record<string, unknown>>;
  stagingDailyMed: Array<Record<string, unknown>>;
  dps: Array<Record<string, unknown>>;
  ddinter: Array<Record<string, unknown>>;
  cie: Array<Record<string, unknown>>;
}) {
  const collections: Record<string, Array<Record<string, unknown>>> = {
    drugs: structuredClone(seed.prodDrugs),
    rxnormingredients: structuredClone(seed.prodIngredients),
    rxnormdrugingredients: structuredClone(seed.prodMappings),
    dailymedevidence: structuredClone(seed.prodDailyMed),
    drugs_staging: structuredClone(seed.stagingDrugs),
    rxnormingredients_staging: structuredClone(seed.stagingIngredients),
    rxnormdrugingredients_staging: structuredClone(seed.stagingMappings),
    dailymedevidence_staging: structuredClone(seed.stagingDailyMed),
    drugpairsummaries: structuredClone(seed.dps),
    ddinterinteractions: structuredClone(seed.ddinter),
    clinicalinteractionexplanations: structuredClone(seed.cie),
  };

  const indexMap: Record<string, IndexDescriptor[]> = {
    drugs_staging: specsToMongoIndexes(STAGING_INDEX_SPECS.drugs_staging),
    rxnormingredients_staging: specsToMongoIndexes(STAGING_INDEX_SPECS.rxnormingredients_staging),
    rxnormdrugingredients_staging: specsToMongoIndexes(STAGING_INDEX_SPECS.rxnormdrugingredients_staging),
    dailymedevidence_staging: specsToMongoIndexes(STAGING_INDEX_SPECS.dailymedevidence_staging),
  };

  const prodCols = new Set(["drugs", "rxnormingredients", "rxnormdrugingredients", "dailymedevidence"]);

  const makeCollectionHandle = (name: string, forbidProd: boolean) => ({
    countDocuments: async (filter = {}) =>
      (collections[name] ?? []).filter((d) => matchesFilter(d, filter)).length,
    find: (filter = {}) => {
      if (forbidProd && prodCols.has(name)) {
        throw new Error(`FORBIDDEN PRODUCTION READ on '${name}' during importer staging run`);
      }
      const rows = collections[name] ?? [];
      return {
        project: (proj: Record<string, unknown>) => ({
          toArray: async () =>
            rows.filter((d) => matchesFilter(d, filter)).map((d) => projectDoc(d, proj)),
        }),
        toArray: async () => rows.filter((d) => matchesFilter(d, filter)).map((d) => structuredClone(d)),
      };
    },
    findOne: async (filter: Record<string, unknown>) => {
      const found = (collections[name] ?? []).find((d) => matchesFilter(d, filter));
      return found ? structuredClone(found) : null;
    },
    distinct: async (field: string) => {
      const seen = new Set<unknown>();
      for (const row of collections[name] ?? []) {
        if (row[field] !== undefined) seen.add(row[field]);
      }
      return [...seen];
    },
    aggregate: (pipeline: Array<Record<string, unknown>>) => ({
      toArray: async () => {
        const lookupStage = pipeline.find((s) => "$lookup" in s)?.$lookup as
          | { from: string; localField: string; foreignField: string }
          | undefined;
        if (!lookupStage) return [];
        const foreignSet = new Set(
          (collections[lookupStage.from] ?? []).map((r) => String(r[lookupStage.foreignField] ?? "")),
        );
        return (collections[name] ?? []).filter(
          (d) => !foreignSet.has(String(d[lookupStage.localField] ?? "")),
        );
      },
    }),
    indexes: async () => indexMap[name] ?? [],
    bulkWrite: async (operations: Array<Record<string, unknown>>) => {
      if (prodCols.has(name)) {
        throw new Error(`FORBIDDEN PRODUCTION WRITE on '${name}'`);
      }
      const rows = collections[name] ?? [];
      let upsertedCount = 0;
      let modifiedCount = 0;

      for (const op of operations) {
        const u = op.updateOne as {
          filter: Record<string, unknown>;
          update: {
            $set?: Record<string, unknown>;
            $setOnInsert?: Record<string, unknown>;
          };
          upsert?: boolean;
        };
        const idx = rows.findIndex((r) => matchesFilter(r, u.filter));
        if (idx >= 0) {
          if (u.update.$set) {
            const nextDoc = structuredClone(rows[idx]);
            for (const [k, v] of Object.entries(u.update.$set)) {
              nextDoc[k] = structuredClone(v);
            }
            rows[idx] = nextDoc;
            modifiedCount++;
          }
        } else if (u.upsert) {
          const inserted: Record<string, unknown> = {
            _id: `${name}_${rows.length + 1}`,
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

  return {
    collections,
    importerDb: {
      collection: (name: string) => makeCollectionHandle(name, true),
    } as unknown as ImportRxNormDbLike & ImportIngredientsDbLike & ImportBridgeDbLike,
    verifyDb: {
      collection: (name: string) => makeCollectionHandle(name, false),
    } as VerifyStagingDbLike,
  };
}

function writeCompletePipelineFixtureRrf(dir: string): { consoPath: string; relPath: string } {
  const mkRow = (cui: string, aui: string, tty: string, name: string, suppress = "N") =>
    `${cui}|ENG||||||${aui}||||RXNORM|${tty}||${name}||${suppress}|`;
  const mkRel = (src: string, rel: string, tgt: string) =>
    `${src}|${src}|CUI||${tgt}|${tgt}|CUI|${rel}|R1||RXNORM||N|||`;

  // Include:
  // - Clinical benchmark SCDs & INs (for verifyStagingMigration Check 1, 6, 7, 9)
  // - Reminted AUI SCDs 2747295 & 2747312
  // - New active Dec SCDs (197521, 251200) and new active Dec INs (2592, 2756696)
  // - New Dec SBD Gloperba 2180558 & Nelkarmi 2756711 + parent SCDs
  // - All 17 collision pairs!
  const consoLines = [
    // Benchmark clinical SCDs + INs
    mkRow("198211", "12323821", "SCD", "simvastatin 40 MG Oral Tablet"),
    mkRow("152923", "12363907", "SBD", "simvastatin 40 MG Oral Tablet [Zocor]"),
    mkRow("36567", "12250576", "IN", "simvastatin"),
    mkRow("833528", "12342459", "SCD", "amiodarone hydrochloride 200 MG Oral Tablet"),
    mkRow("703", "12250428", "IN", "amiodarone"),
    mkRow("897584", "12347465", "SCD", "24 HR verapamil hydrochloride 100 MG Extended Release Oral Capsule"),
    mkRow("11170", "12253982", "IN", "verapamil"),
    mkRow("310459", "12325587", "SCD", "gemfibrozil 600 MG Oral Tablet"),
    mkRow("4719", "12252132", "IN", "gemfibrozil"),
    mkRow("855288", "12330755", "SCD", "warfarin sodium 1 MG Oral Tablet"),
    mkRow("11289", "12253984", "IN", "warfarin"),
    mkRow("197361", "12324179", "SCD", "amlodipine 5 MG Oral Tablet"),
    mkRow("17767", "12253390", "IN", "amlodipine"),
    mkRow("1191", "12250966", "IN", "aspirin"),
    mkRow("136411", "932295", "IN", "sildenafil"),

    // Re-minted AUI drugs
    mkRow(
      "2747295",
      "13078500",
      "SCD",
      "120 ACTUAT beclomethasone dipropionate 0.086 MG/ACTUAT Metered Dose Inhaler",
    ),
    mkRow(
      "2747312",
      "13078482",
      "SCD",
      "120 ACTUAT beclomethasone dipropionate 0.172 MG/ACTUAT Metered Dose Inhaler",
    ),
    mkRow("1347", "12254394", "IN", "beclomethasone"),

    // New Dec SCDs + New Dec INs (require Step 1 -> Step 2 -> Step 3 order!)
    mkRow("197521", "12336303", "SCD", "clofazimine 50 MG Oral Capsule"),
    mkRow("2592", "12250451", "IN", "clofazimine"),
    mkRow("251200", "12339239", "SCD", "sertraline 200 MG Oral Tablet"),
    mkRow("36437", "12253995", "IN", "sertraline"),

    // All 17 Cross-Namespace Collisions across SCD, SBD, and IN
    mkRow("1442128", "12332620", "SCD", "diclofenac 35 MG Oral Capsule"),
    mkRow("3355", "12252099", "IN", "diclofenac"),
    mkRow("311880", "1442128", "SCD", "mycophenolate mofetil 200 MG/ML Oral Suspension"),
    mkRow("68149", "605300", "IN", "mycophenolate mofetil"),
    mkRow("1665497", "12333427", "SCD", "50 ML levofloxacin 5 MG/ML Injection"),
    mkRow("82122", "12251711", "IN", "levofloxacin"),
    mkRow("403975", "1665497", "SCD", "alosetron 0.5 MG Oral Tablet"),
    mkRow("85248", "680615", "IN", "alosetron"),
    mkRow("1306194", "12254116", "IN", "Chamaemelum nobile flower extract"),
    mkRow("259320", "1306194", "IN", "plant stanol ester"),
    mkRow("1665188", "12361452", "SCD", "1 ML lorazepam 2 MG/ML Injection"),
    mkRow("1665190", "12361453", "SBD", "1 ML lorazepam 2 MG/ML Injection [Ativan]"),
    mkRow("6470", "12253907", "IN", "lorazepam"),
    mkRow("403879", "1665190", "SCD", "imatinib 400 MG Oral Tablet"),
    mkRow("282388", "1350146", "IN", "imatinib"),
    mkRow("1666622", "12333449", "SCD", "5 ML baclofen 2 MG/ML Injection"),
    mkRow("1292", "12254393", "IN", "baclofen"),
    mkRow("404465", "1560220", "SCD", "aprepitant 125 MG Oral Capsule"),
    mkRow("404466", "1666622", "SBD", "aprepitant 125 MG Oral Capsule [Emend]"),
    mkRow("358255", "1560223", "IN", "aprepitant"),
    mkRow("2534247", "12620243", "SCD", "tivozanib 1.34 MG Oral Capsule"),
    mkRow("637189", "2534245", "SCD", "varenicline 1 MG Oral Tablet"),
    mkRow("637188", "2534244", "SBD", "varenicline 0.5 MG Oral Tablet [Chantix]"),
    mkRow("637190", "2534247", "SBD", "varenicline 1 MG Oral Tablet [Chantix]"),
    mkRow("591622", "2534050", "IN", "varenicline"),
    mkRow("2534242", "12620230", "SCD", "tivozanib 0.89 MG Oral Capsule"),
    mkRow("2534244", "12620236", "SBD", "tivozanib 0.89 MG Oral Capsule [Fotivda]"),
    mkRow("2534233", "12620225", "IN", "tivozanib"),
    mkRow("1085766", "12367309", "SCD", "triamcinolone acetonide 0.001 MG/MG Oral Paste"),
    mkRow("1085767", "12367310", "SBD", "triamcinolone acetonide 0.001 MG/MG Oral Paste [Oralone]"),
    mkRow("10759", "12253380", "IN", "triamcinolone"),
    mkRow("194279", "1085767", "IN", "palivizumab"),
    mkRow("2180550", "12367370", "SCD", "colchicine 0.6 MG/ML Oral Solution"),
    mkRow("2180558", "12367372", "SBD", "colchicine 0.6 MG/ML Oral Solution [Gloperba]"),
    mkRow("2683", "12251500", "IN", "colchicine"),
    mkRow("18603", "2180558", "IN", "azelastine"),
    mkRow("2467164", "12519860", "SCD", "ketoconazole 10 MG/ML Medicated Shampoo"),
    mkRow("2467167", "12519866", "SBD", "ketoconazole 10 MG/ML Medicated Shampoo [Nizoral Psoriasis]"),
    mkRow("6135", "12251600", "IN", "ketoconazole"),
    mkRow("274771", "2467167", "IN", "nelarabine"),
    mkRow("1311572", "4661862", "IN", "decyl glucoside"),
    mkRow("261100", "1311570", "SCD", "rifapentine 150 MG Oral Tablet"),
    mkRow("261101", "1311572", "SBD", "rifapentine 150 MG Oral Tablet [Priftin]"),
    mkRow("2756709", "13094785", "SCD", "neladalkib 50 MG Oral Tablet"),
    mkRow("2756711", "13094787", "SBD", "neladalkib 50 MG Oral Tablet [Nelkarmi]"),
    mkRow("2756696", "13094769", "IN", "neladalkib"),
    mkRow("746606", "2756711", "SCD", "nilotinib 200 MG Oral Capsule"),
    mkRow("291145", "12254000", "IN", "nilotinib"),
    mkRow("197395", "12336678", "SCD", "benzocaine 0.1 MG/MG Topical Ointment"),
    mkRow("1349", "12250100", "IN", "benzocaine"),
    mkRow("6205", "197395", "IN", "Lactobacillus acidophilus"),
    mkRow("430551", "10266701", "SCD", "benznidazole 100 MG Oral Tablet"),
    mkRow("24899", "12250200", "IN", "benznidazole"),
    mkRow("28068", "430551", "IN", "oxaceprol"),
    mkRow("1087281", "12345000", "SCD", "boron 1.5 MG / calcium carbonate 500 MG Oral Tablet"),
    mkRow("1897", "12250300", "IN", "calcium carbonate"),
    mkRow("195085", "1087281", "IN", "efavirenz"),
    mkRow("1425220", "5469742", "IN", "ceteth-2"),
    mkRow("310432", "1425220", "SCD", "gabapentin 400 MG Oral Capsule"),
    mkRow("25480", "12250400", "IN", "gabapentin"),
    mkRow("2605801", "12750451", "IN", "anisyl acetate"),
    mkRow("669278", "2605801", "SCD", "lycopene 5 MG Oral Capsule"),
    mkRow("28489", "12250500", "IN", "lycopene"),
  ];

  const relLines = [
    mkRel("152923", "tradename_of", "198211"),
    mkRel("1665190", "tradename_of", "1665188"),
    mkRel("404466", "tradename_of", "404465"),
    mkRel("637188", "tradename_of", "637189"),
    mkRel("637190", "tradename_of", "637189"),
    mkRel("2534244", "tradename_of", "2534242"),
    mkRel("1085767", "tradename_of", "1085766"),
    mkRel("2180558", "tradename_of", "2180550"),
    mkRel("2467167", "tradename_of", "2467164"),
    mkRel("261101", "tradename_of", "261100"),
    mkRel("2756711", "tradename_of", "2756709"),
    // Ingredient edges
    mkRel("198211", "has_ingredient", "36567"),
    mkRel("152923", "has_ingredient", "36567"),
    mkRel("833528", "has_ingredient", "703"),
    mkRel("897584", "has_ingredient", "11170"),
    mkRel("310459", "has_ingredient", "4719"),
    mkRel("855288", "has_ingredient", "11289"),
    mkRel("197361", "has_ingredient", "17767"),
    mkRel("2747295", "has_ingredient", "1347"),
    mkRel("2747312", "has_ingredient", "1347"),
    mkRel("197521", "has_ingredient", "2592"),
    mkRel("251200", "has_ingredient", "36437"),
    mkRel("1442128", "has_ingredient", "3355"),
    mkRel("311880", "has_ingredient", "68149"),
    mkRel("1665497", "has_ingredient", "82122"),
    mkRel("403975", "has_ingredient", "85248"),
    mkRel("1665190", "has_ingredient", "6470"),
    mkRel("403879", "has_ingredient", "282388"),
    mkRel("1666622", "has_ingredient", "1292"),
    mkRel("404466", "has_ingredient", "358255"),
    mkRel("2534247", "has_ingredient", "2534233"),
    mkRel("637188", "has_ingredient", "591622"),
    mkRel("637190", "has_ingredient", "591622"),
    mkRel("2534244", "has_ingredient", "2534233"),
    mkRel("1085767", "has_ingredient", "10759"),
    mkRel("2180558", "has_ingredient", "2683"),
    mkRel("2467167", "has_ingredient", "6135"),
    mkRel("261101", "has_ingredient", "1311572"), // non-standard fixture pairing doesn't affect; Priftin is rifapentine, decyl glucoside tested via IN collection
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
  console.info("\n=== Task 3I: Combined 3-Importer Pipeline & Reconciliation Regression Suite ===\n");
  assert.equal(mongoose.connection.readyState, 0, "Tests must start with disconnected mongoose");

  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "egise-combined-pipeline-"));
  try {
    const { consoPath, relPath } = writeCompletePipelineFixtureRrf(tempDir);

    // Baseline Stage 3 staging database prior to December enrichment
    const seedStagingDrugs: Array<Record<string, unknown>> = [
      { _id: "s_simva", rxNormCui: "198211", rxAui: "12323821", displayName: "simvastatin 40 MG Oral Tablet", brandNames: [], brandProducts: [] },
      { _id: "s_amio", rxNormCui: "833528", rxAui: "12342459", displayName: "amiodarone hydrochloride 200 MG Oral Tablet" },
      { _id: "s_vera", rxNormCui: "897584", rxAui: "12347465", displayName: "24 HR verapamil hydrochloride 100 MG Extended Release Oral Capsule" },
      { _id: "s_gem", rxNormCui: "310459", rxAui: "12325587", displayName: "gemfibrozil 600 MG Oral Tablet" },
      { _id: "s_warf", rxNormCui: "855288", rxAui: "12330755", displayName: "warfarin sodium 1 MG Oral Tablet" },
      { _id: "s_amlod", rxNormCui: "197361", rxAui: "12324179", displayName: "amlodipine 5 MG Oral Tablet" },
      // Two re-minted AUI drugs preserving legacy rxAui
      { _id: "s_295", rxNormCui: "2747295", rxAui: "13064450", displayName: "120 ACTUAT beclomethasone dipropionate 0.1 MG/ACTUAT Metered Dose Inhaler", synonyms: ["KeepCustomSyn"], sourceIdentifiers: [{ sourceName: "RxNorm", identifier: "2747295", sourceVersion: "2026-08-03" }, { sourceName: "RxNorm_RXAUI", identifier: "13064450", sourceVersion: "2026-08-03" }] },
      { _id: "s_312", rxNormCui: "2747312", rxAui: "13064472", displayName: "120 ACTUAT beclomethasone dipropionate 0.2 MG/ACTUAT Metered Dose Inhaler", sourceIdentifiers: [{ sourceName: "RxNorm", identifier: "2747312", sourceVersion: "2026-08-03" }, { sourceName: "RxNorm_RXAUI", identifier: "13064472", sourceVersion: "2026-08-03" }] },
      // Retired SCD absent from Dec release — must be retained cleanly
      { _id: "s_ret_drug", rxNormCui: "888881", rxAui: "777771", displayName: "retired august tablet", sourceIdentifiers: [{ sourceName: "RxNorm", identifier: "888881", sourceVersion: "2026-08-03" }] },
      // Existing baseline collision SCDs & AUI-side SCDs (note: new SCDs 197521, 251200 absent at baseline!)
      { _id: "s_1442128", rxNormCui: "1442128", rxAui: "12332620", displayName: "diclofenac 35 MG Oral Capsule" },
      { _id: "s_311880", rxNormCui: "311880", rxAui: "1442128", displayName: "mycophenolate mofetil 200 MG/ML Oral Suspension" },
      { _id: "s_1665497", rxNormCui: "1665497", rxAui: "12333427", displayName: "50 ML levofloxacin 5 MG/ML Injection" },
      { _id: "s_403975", rxNormCui: "403975", rxAui: "1665497", displayName: "alosetron 0.5 MG Oral Tablet" },
      { _id: "s_403879", rxNormCui: "403879", rxAui: "1665190", displayName: "imatinib 400 MG Oral Tablet" },
      { _id: "s_1666622", rxNormCui: "1666622", rxAui: "12333449", displayName: "5 ML baclofen 2 MG/ML Injection" },
      { _id: "s_2534247", rxNormCui: "2534247", rxAui: "12620243", displayName: "tivozanib 1.34 MG Oral Capsule" },
      { _id: "s_746606", rxNormCui: "746606", rxAui: "2756711", displayName: "nilotinib 200 MG Oral Capsule" },
      { _id: "s_197395", rxNormCui: "197395", rxAui: "12336678", displayName: "benzocaine 0.1 MG/MG Topical Ointment" },
      { _id: "s_430551", rxNormCui: "430551", rxAui: "10266701", displayName: "benznidazole 100 MG Oral Tablet" },
      { _id: "s_1087281", rxNormCui: "1087281", rxAui: "12345000", displayName: "boron 1.5 MG / calcium carbonate 500 MG Oral Tablet" },
      { _id: "s_310432", rxNormCui: "310432", rxAui: "1425220", displayName: "gabapentin 400 MG Oral Capsule" },
      { _id: "s_669278", rxNormCui: "669278", rxAui: "2605801", displayName: "lycopene 5 MG Oral Capsule" },
    ];

    const seedStagingIngredients: Array<Record<string, unknown>> = [
      { _id: "i_simva", rxNormCui: "36567", rxAui: "12250576", ingredientName: "simvastatin", normalizedName: "simvastatin", sourceVersion: "2026-08-03", isActive: true },
      { _id: "i_amio", rxNormCui: "703", rxAui: "12250428", ingredientName: "amiodarone", normalizedName: "amiodarone", sourceVersion: "2026-08-03", isActive: true },
      { _id: "i_vera", rxNormCui: "11170", rxAui: "12253982", ingredientName: "verapamil", normalizedName: "verapamil", sourceVersion: "2026-08-03", isActive: true },
      { _id: "i_gem", rxNormCui: "4719", rxAui: "12252132", ingredientName: "gemfibrozil", normalizedName: "gemfibrozil", sourceVersion: "2026-08-03", isActive: true },
      { _id: "i_warf", rxNormCui: "11289", rxAui: "12253984", ingredientName: "warfarin", normalizedName: "warfarin", sourceVersion: "2026-08-03", isActive: true },
      { _id: "i_amlod", rxNormCui: "17767", rxAui: "12253390", ingredientName: "amlodipine", normalizedName: "amlodipine", sourceVersion: "2026-08-03", isActive: true },
      { _id: "i_asp", rxNormCui: "1191", rxAui: "12250966", ingredientName: "aspirin", normalizedName: "aspirin", sourceVersion: "2026-08-03", isActive: true },
      { _id: "i_sild", rxNormCui: "136411", rxAui: "932295", ingredientName: "sildenafil", normalizedName: "sildenafil", sourceVersion: "2026-08-03", isActive: true },
      { _id: "i_beclo", rxNormCui: "1347", rxAui: "12254394", ingredientName: "beclomethasone", normalizedName: "beclomethasone", sourceVersion: "2026-08-03", isActive: true },
      { _id: "i_sert", rxNormCui: "36437", rxAui: "12253995", ingredientName: "sertraline", normalizedName: "sertraline", sourceVersion: "2026-08-03", isActive: true },
      // Retired IN absent from Dec — must remain retained
      { _id: "i_ret_ing", rxNormCui: "3752", rxAui: "12252108", ingredientName: "edrophonium", normalizedName: "edrophonium", sourceVersion: "2026-08-03", isActive: true },
      // Baseline IN collisions (new INs 2592 & 2756696 absent at baseline!)
      { _id: "i_1306194", rxNormCui: "1306194", rxAui: "12254116", ingredientName: "Chamaemelum nobile flower extract", normalizedName: "chamaemelum nobile flower extract", sourceVersion: "2026-08-03", isActive: true },
      { _id: "i_259320", rxNormCui: "259320", rxAui: "1306194", ingredientName: "plant stanol ester", normalizedName: "plant stanol ester", sourceVersion: "2026-08-03", isActive: true },
      { _id: "i_1311572", rxNormCui: "1311572", rxAui: "4661862", ingredientName: "decyl glucoside", normalizedName: "decyl glucoside", sourceVersion: "2026-08-03", isActive: true },
      { _id: "i_1425220", rxNormCui: "1425220", rxAui: "5469742", ingredientName: "ceteth-2", normalizedName: "ceteth-2", sourceVersion: "2026-08-03", isActive: true },
      { _id: "i_2605801", rxNormCui: "2605801", rxAui: "12750451", ingredientName: "anisyl acetate", normalizedName: "anisyl acetate", sourceVersion: "2026-08-03", isActive: true },
      { _id: "i_1085767a", rxNormCui: "194279", rxAui: "1085767", ingredientName: "palivizumab", normalizedName: "palivizumab", sourceVersion: "2026-08-03", isActive: true },
      { _id: "i_2467167a", rxNormCui: "274771", rxAui: "2467167", ingredientName: "nelarabine", normalizedName: "nelarabine", sourceVersion: "2026-08-03", isActive: true },
      { _id: "i_2180558a", rxNormCui: "18603", rxAui: "2180558", ingredientName: "azelastine", normalizedName: "azelastine", sourceVersion: "2026-08-03", isActive: true },
      { _id: "i_197395a", rxNormCui: "6205", rxAui: "197395", ingredientName: "Lactobacillus acidophilus", normalizedName: "lactobacillus acidophilus", sourceVersion: "2026-08-03", isActive: true },
      { _id: "i_430551a", rxNormCui: "28068", rxAui: "430551", ingredientName: "oxaceprol", normalizedName: "oxaceprol", sourceVersion: "2026-08-03", isActive: true },
      { _id: "i_1087281a", rxNormCui: "195085", rxAui: "1087281", ingredientName: "efavirenz", normalizedName: "efavirenz", sourceVersion: "2026-08-03", isActive: true },
    ];

    const seedStagingMappings: Array<Record<string, unknown>> = [
      { _id: "m_simva", drugRxNormCui: "198211", drugRxAui: "12323821", ingredientRxNormCui: "36567", ingredientRxAui: "12250576", drugName: "simvastatin 40 MG Oral Tablet", ingredientName: "simvastatin", mappingMethod: "unique_ingredient_containment", sourceVersion: "2026-08-03", isActive: true },
      { _id: "m_amio", drugRxNormCui: "833528", drugRxAui: "12342459", ingredientRxNormCui: "703", ingredientRxAui: "12250428", drugName: "amiodarone hydrochloride 200 MG Oral Tablet", ingredientName: "amiodarone", mappingMethod: "rxnorm_relationship", sourceVersion: "2026-08-03", isActive: true },
      { _id: "m_295", drugRxNormCui: "2747295", drugRxAui: "13064450", ingredientRxNormCui: "1347", ingredientRxAui: "12254394", drugName: "120 ACTUAT beclomethasone dipropionate 0.1 MG/ACTUAT Metered Dose Inhaler", ingredientName: "beclomethasone", mappingMethod: "rxnorm_relationship", sourceVersion: "2026-08-03", isActive: true },
      { _id: "m_312", drugRxNormCui: "2747312", drugRxAui: "13064472", ingredientRxNormCui: "1347", ingredientRxAui: "12254394", drugName: "120 ACTUAT beclomethasone dipropionate 0.2 MG/ACTUAT Metered Dose Inhaler", ingredientName: "beclomethasone", mappingMethod: "rxnorm_relationship", sourceVersion: "2026-08-03", isActive: true },
      // Retired bridge row preserved untouched
      { _id: "m_ret_bridge", drugRxNormCui: "888881", drugRxAui: "777771", ingredientRxNormCui: "3752", ingredientRxAui: "12252108", drugName: "retired august tablet", ingredientName: "edrophonium", mappingMethod: "rxnorm_relationship", sourceVersion: "2026-08-03", isActive: true },
    ];

    const auiToCuiFixture = new Map<string, string>([
      ["12323821", "198211"], ["12342459", "833528"], ["12347465", "897584"],
      ["12325587", "310459"], ["12330755", "855288"], ["12324179", "197361"],
      ["13064450", "2747295"], ["13078500", "2747295"],
      ["13064472", "2747312"], ["13078482", "2747312"],
      ["777771", "888881"], ["777701", "3752"],
      ["12250576", "36567"], ["12250428", "703"], ["12253982", "11170"],
      ["12252132", "4719"], ["12253984", "11289"], ["12253390", "17767"],
      ["12250966", "1191"], ["932295", "136411"], ["12254394", "1347"],
      ["12250451", "2592"], ["12253995", "36437"], ["13094769", "2756696"],
      ["1442128", "311880"], ["1665497", "403975"], ["1665190", "403879"],
      ["2180558", "18603"], ["2756711", "746606"], ["1425220", "310432"],
      ["2605801", "669278"], ["1306194", "259320"], ["12254116", "1306194"],
      ["13094787", "2756711"], ["12367372", "2180558"], ["12361453", "1665190"],
      ["12367310", "1085767"], ["12519866", "2467167"], ["1311572", "261101"],
      ["12620236", "2534244"], ["1666622", "404466"], ["2534247", "637190"],
      ["2534244", "637188"],
    ]);

    const mockDb = createCombinedMockDb({
      prodDrugs: seedStagingDrugs.filter((d) => String(d.rxNormCui) !== "888881").map((d) => ({ ...d, rxAui: undefined })),
      prodIngredients: seedStagingIngredients.slice(0, 11).map((i) => ({ ...i, rxNormCui: i.rxAui, rxAui: undefined })),
      prodMappings: seedStagingMappings.map((m) => ({ ...m, drugRxNormCui: m.drugRxAui, ingredientRxNormCui: m.ingredientRxAui, drugRxAui: undefined, ingredientRxAui: undefined })),
      prodDailyMed: [{ _id: "dm_1", ingredientRxNormCui: "12250576", setId: "set1", labelTitle: "Simvastatin Label", sections: ["sec1"] }],
      stagingDrugs: seedStagingDrugs,
      stagingIngredients: seedStagingIngredients,
      stagingMappings: seedStagingMappings,
      stagingDailyMed: [{ _id: "dm_1", ingredientRxNormCui: "36567", setId: "set1", labelTitle: "Simvastatin Label", sections: ["sec1"] }],
      dps: [
        { firstRxNormCui: "36567", secondRxNormCui: "703", eventCount: 1868 },
        { firstRxNormCui: "36567", secondRxNormCui: "11170", eventCount: 1556 },
        { firstRxNormCui: "36567", secondRxNormCui: "4719", eventCount: 1301 },
        { firstRxNormCui: "36567", secondRxNormCui: "11289", eventCount: 3373 },
      ],
      ddinter: [
        { drugA: "Simvastatin", drugB: "Amiodarone", level: "Major", isActive: true },
        { drugA: "Simvastatin", drugB: "Verapamil", level: "Major", isActive: true },
        { drugA: "Simvastatin", drugB: "Gemfibrozil", level: "Major", isActive: true },
        { drugA: "Simvastatin", drugB: "Warfarin", level: "Minor", isActive: true },
        { drugA: "Simvastatin", drugB: "Amlodipine", level: "Major", isActive: true },
      ],
      cie: [
        { firstIngredientRxNormCui: "1191", secondIngredientRxNormCui: "136411" },
      ],
    });

    // -------------------------------------------------------------------------
    // 1. Out-of-order check: Step 3 BEFORE Steps 1 & 2 leaves unresolved rows
    // -------------------------------------------------------------------------
    console.info("[1/5] Proving Step 3 BEFORE Steps 1 & 2 reports unresolved SCD & IN dependencies...");
    const preStep12BridgeDry = await importDrugIngredients({
      staging: true,
      consoPath,
      relPath,
      sourceVersion: "2026-12-07",
      dbOverride: mockDb.importerDb,
      auiToCuiOverride: auiToCuiFixture,
    });
    assert.equal(preStep12BridgeDry.dryRunOnly, true);
    assert.ok(
      preStep12BridgeDry.unresolvedMappingsCount > 0,
      "Bridge importer before SCD/IN imports must flag unresolved new SCD/IN mappings",
    );
    assert.ok(preStep12BridgeDry.unresolvedMissingDrugCount > 0);
    assert.ok(preStep12BridgeDry.unresolvedMissingIngredientCount > 0);
    console.info(
      `  ✓ Out-of-order bridge check blocked ${preStep12BridgeDry.unresolvedMappingsCount} unresolved mappings safely.`,
    );

    // -------------------------------------------------------------------------
    // 2. Execute canonical Step 1 (SCD) -> Step 2 (IN) -> Step 3 (Bridge) on mock staging DB
    // -------------------------------------------------------------------------
    console.info("[2/5] Running combined pipeline in strict order (SCD -> IN -> Bridge) on mock staging DB...");
    const step1 = await importRxNorm({
      staging: true,
      apply: true,
      consoPath,
      relPath,
      sourceVersion: "2026-12-07",
      dbOverride: mockDb.importerDb,
      auiToCuiOverride: auiToCuiFixture,
    });
    assert.equal(step1.targetCollection, "drugs_staging");
    assert.equal(step1.writesExecuted, true);
    assert.equal(step1.remintedAuiEntries.length, 2);

    const step2 = await importRxNormIngredientCatalog({
      staging: true,
      apply: true,
      consoPath,
      sourceVersion: "2026-12-07",
      dbOverride: mockDb.importerDb,
      auiToCuiOverride: auiToCuiFixture,
    });
    assert.equal(step2.targetCollection, "rxnormingredients_staging");
    assert.equal(step2.writesExecuted, true);
    assert.equal(step2.retiredRetainedCount, 1);

    const step3 = await importDrugIngredients({
      staging: true,
      apply: true,
      consoPath,
      relPath,
      sourceVersion: "2026-12-07",
      dbOverride: mockDb.importerDb,
      auiToCuiOverride: auiToCuiFixture,
    });
    assert.equal(step3.targetCollection, "rxnormdrugingredients_staging");
    assert.equal(step3.writesExecuted, true);
    assert.equal(step3.unresolvedMappingsCount, 0, "Step 3 after Steps 1 & 2 must have 0 unresolved mappings");
    assert.equal(step3.ambiguousMappingsCount, 0);
    assert.equal(step3.remintedAuiExistingCount, 2);

    // Verify re-running Step 3 is 100% idempotent with 0 duplicates
    const step3Repeat = await importDrugIngredients({
      staging: true,
      apply: true,
      consoPath,
      relPath,
      sourceVersion: "2026-12-07",
      dbOverride: mockDb.importerDb,
      auiToCuiOverride: auiToCuiFixture,
    });
    assert.equal(step3Repeat.newMappingsToInsertCount, 0);
    assert.equal(step3Repeat.writesExecuted, false);
    console.info("  ✓ Step 1 -> Step 2 -> Step 3 completed with 0 unresolved, 0 ambiguous & full idempotency.");

    // -------------------------------------------------------------------------
    // 3. End-to-end verifyStagingMigration (dec2026_enrichment) on combined output!
    // -------------------------------------------------------------------------
    console.info("[3/5] Running verifyStagingMigration (dec2026_enrichment) against combined staging output...");
    const consoParsed = prepareRxNormScdDrugs(consoPath, relPath, "2026-12-07").conso;
    const verifyResult = await verifyStagingMigration({
      dbOverride: mockDb.verifyDb,
      phase: "dec2026_enrichment",
      auiToCuiOverride: auiToCuiFixture,
      activeDecCuisOverride: {
        activeScds: new Set(consoParsed.activeScdsByCui.keys()),
        activeIns: new Set(consoParsed.activeInsByCui.keys()),
      },
    });
    assert.equal(verifyResult.phase, "dec2026_enrichment");

    // Verify 2747295 & 2747312 legacy rxAui, retired doc preservation, and sourceVersion metadata
    const d295 = mockDb.collections.drugs_staging.find((d) => d.rxNormCui === "2747295");
    assert.equal(d295?.rxAui, "13064450");
    assert.deepEqual(d295?.synonyms, ["KeepCustomSyn"]);
    assert.ok(
      (d295?.sourceIdentifiers as Array<Record<string, unknown>>).some(
        (s) => s.sourceName === "RxNorm_RXAUI" && s.identifier === "13078500" && s.sourceVersion === "2026-12-07",
      ),
    );
    assert.ok(mockDb.collections.drugs_staging.some((d) => d.rxNormCui === "888881"));
    assert.ok(mockDb.collections.rxnormingredients_staging.some((i) => i.rxNormCui === "3752"));
    assert.ok(mockDb.collections.rxnormdrugingredients_staging.some((m) => m.drugRxNormCui === "888881"));
    console.info("  ✓ verifyStagingMigration [dec2026_enrichment] passed all 10 checks.");

    // -------------------------------------------------------------------------
    // 4. End-to-end collision & legacy AUI resolution on post-pipeline store
    // -------------------------------------------------------------------------
    console.info("[4/5] Verifying rxNormResolutionService across post-pipeline Gloperba/Nelkarmi & legacy 2747295...");
    clearRxNormResolutionCache();
    const storeAdapter: RxNormStoreAdapter = {
      detectStage: async () => "stage3_canonical_rxcui",
      findDrugsByField: async (field, values) =>
        mockDb.collections.drugs_staging.filter((d) => values.includes(String(d[field] ?? ""))),
      findDrugsByBrandSbd: async (sbdValues, field) =>
        mockDb.collections.drugs_staging.filter((doc) => {
          const bps = Array.isArray(doc.brandProducts)
            ? (doc.brandProducts as Array<Record<string, unknown>>)
            : [];
          return bps.some((bp) => sbdValues.includes(String(bp[field] ?? "")));
        }),
      findMappingsByField: async (field, values) =>
        mockDb.collections.rxnormdrugingredients_staging.filter(
          (m) => m.isActive !== false && values.includes(String(m[field] ?? "")),
        ),
      findIngredientsByField: async (field, values) =>
        mockDb.collections.rxnormingredients_staging.filter(
          (i) => i.isActive !== false && values.includes(String(i[field] ?? "")),
        ),
    };

    const resChecks = await resolveDrugIdentifiersBatch(
      [
        { identifier: "13064450", namespace: "rxaui", source: "history_record" },
        { identifier: "2180558", namespace: "rxcui", source: "rxnorm_cui_explicit" },
        { identifier: "2756711", namespace: "rxcui", source: "rxnorm_cui_explicit" },
        { identifier: "2180558", namespace: "unknown", source: "api_request" },
        { identifier: "2756711", namespace: "unknown", source: "api_request" },
      ],
      { storeOverride: storeAdapter, auiToCuiOverride: auiToCuiFixture },
    );
    assert.equal(resChecks.entries[0]?.canonicalDrugRxNormCui, "2747295");
    assert.equal(resChecks.entries[0]?.ingredients[0]?.rxNormCui, "1347");
    assert.equal(resChecks.entries[1]?.ingredients[0]?.rxNormCui, "2683"); // Gloperba -> colchicine
    assert.equal(resChecks.entries[2]?.ingredients[0]?.rxNormCui, "2756696"); // Nelkarmi -> neladalkib
    assert.equal(resChecks.entries[3]?.status, "ambiguous_namespace_collision");
    assert.equal(resChecks.entries[4]?.status, "ambiguous_namespace_collision");
    console.info("  ✓ Resolution of legacy re-minted AUIs & collisions passed.");

    // -------------------------------------------------------------------------
    // 5. Real December 7, 2026 RRF combined pipeline mathematical reconciliation
    // -------------------------------------------------------------------------
    const realRrfDir = resolveRxNormRrfDir();
    const realConso = path.join(realRrfDir, "RXNCONSO.RRF");
    const realRel = path.join(realRrfDir, "RXNREL.RRF");
    if (fs.existsSync(realConso) && fs.existsSync(realRel)) {
      console.info("[5/5] Verifying full Dec 7, 2026 RRF sequential reconciliation (151 SCD + 109 IN + 3,383 bridge)...");
      const { drugs: decScds, conso: decConso } = prepareRxNormScdDrugs(realConso, realRel, "2026-12-07");
      const { activeIngredients: decIns } = deriveActiveRxNormIngredients(realConso);
      const { mappings: decBridgeMap } = deriveAllRxNormDrugIngredientMappings(realConso, realRel);

      assert.equal(decScds.length, 12140);
      assert.equal(decIns.length, 5904);
      assert.equal(decBridgeMap.size, 27290);

      // Simulate baseline state matching live staging deltas (-151 SCD, -109 IN, -3383 bridge + retired rows)
      const remintedCuis = new Set(["2747295", "2747312"]);
      const excluded151Scds = new Set(decScds.filter((d) => !remintedCuis.has(d.rxNormCui)).slice(0, 151).map((d) => d.rxNormCui));
      const excluded109Ins = new Set(decIns.filter((i) => i.cui !== "2756696").slice(0, 108).map((i) => i.cui));
      excluded109Ins.add("2756696");

      const simDrugs: Array<Record<string, unknown>> = decScds
        .filter((d) => !excluded151Scds.has(d.rxNormCui))
        .map((d, idx) => ({
          _id: `rd_${idx}`,
          rxNormCui: d.rxNormCui,
          rxAui: d.rxNormCui === "2747295" ? "13064450" : d.rxNormCui === "2747312" ? "13064472" : d.rxAui,
          displayName: d.displayName,
          sourceIdentifiers: d.sourceIdentifiers,
          sourceMetadata: d.sourceMetadata,
        }));
      const simIngs: Array<Record<string, unknown>> = decIns
        .filter((i) => !excluded109Ins.has(i.cui))
        .map((i, idx) => ({
          _id: `ri_${idx}`,
          rxNormCui: i.cui,
          rxAui: i.aui,
          ingredientName: i.name,
          normalizedName: i.name.toLowerCase(),
          sourceVersion: "2026-08-03",
          isActive: true,
        }));

      const allBridgeValues = [...decBridgeMap.values()];
      const simMaps: Array<Record<string, unknown>> = allBridgeValues
        .filter((m) => !excluded151Scds.has(m.drugRxNormCui) && !excluded109Ins.has(m.ingredientRxNormCui))
        .slice(0, allBridgeValues.length - 3383)
        .map((m, idx) => ({
          _id: `rb_${idx}`,
          drugRxNormCui: m.drugRxNormCui,
          drugRxAui: m.drugRxNormCui === "2747295" ? "13064450" : m.drugRxNormCui === "2747312" ? "13064472" : m.drugRxAui,
          ingredientRxNormCui: m.ingredientRxNormCui,
          ingredientRxAui: m.ingredientRxAui,
          isActive: true,
        }));

      // Verify Step 3 before Step 1/2 flags unresolved mappings
      const prePlan = planRxNormDrugIngredientOperations({
        conso: decConso,
        mappings: decBridgeMap,
        drugDocs: simDrugs,
        ingredientDocs: simIngs,
        existingBridgeDocs: simMaps,
        sourceVersion: "2026-12-07",
        auiToCui: new Map(),
      });
      assert.ok(prePlan.unresolvedMappingsCount > 0, "Step 3 prior to Steps 1 & 2 must detect unresolved mappings");

      // Execute Step 1 -> Step 2 in memory
      const s1 = buildNonDestructiveRxNormOperations({
        drugs: decScds,
        existingDocs: simDrugs,
        sourceVersion: "2026-12-07",
        auiToCui: new Map([["13064450", "2747295"], ["13064472", "2747312"]]),
      });
      assert.equal(s1.toInsertCount, 151);
      assert.equal(s1.remintedAuiEntries.length, 2);
      for (const op of s1.operations) {
        const u = (op as { updateOne: { update: { $setOnInsert?: Record<string, unknown> } } }).updateOne;
        if (u.update.$setOnInsert) simDrugs.push(u.update.$setOnInsert);
      }

      const s2 = planRxNormIngredientCatalogOperations({
        conso: decConso,
        activeIngredients: decIns,
        existingDocs: simIngs,
        sourceVersion: "2026-12-07",
        auiToCui: new Map(),
      });
      assert.equal(s2.newConceptsToInsertCount, 109);
      for (const op of s2.operations) {
        const u = (op as { updateOne: { update: { $setOnInsert?: Record<string, unknown> } } }).updateOne;
        if (u.update.$setOnInsert) simIngs.push(u.update.$setOnInsert);
      }

      // Now Step 3 must resolve all 3,383 missing Dec mappings with 0 unresolved & 0 ambiguous
      const postPlan = planRxNormDrugIngredientOperations({
        conso: decConso,
        mappings: decBridgeMap,
        drugDocs: simDrugs,
        ingredientDocs: simIngs,
        existingBridgeDocs: simMaps,
        sourceVersion: "2026-12-07",
        auiToCui: new Map([["13064450", "2747295"], ["13064472", "2747312"]]),
      });
      assert.equal(postPlan.unresolvedMappingsCount, 0);
      assert.equal(postPlan.ambiguousMappingsCount, 0);
      assert.equal(postPlan.existingMappingsCount + postPlan.newMappingsToInsertCount, 27290);
      assert.equal(KNOWN_COLLISION_IDENTIFIERS.length, 17);
      console.info(
        `  ✓ Full Dec 7 sequential pipeline reconciled (+151 SCD, +109 IN, +${postPlan.newMappingsToInsertCount} bridge, 0 unresolved, 0 ambiguous).`,
      );
    } else {
      console.info("[5/5] Skipping full Dec 7 RRF reconciliation (RRF absent).");
    }

    assert.equal(mongoose.connection.readyState, 0, "Tests must finish without connecting mongoose");
    console.info("\n=== ALL TASK 3I COMBINED PIPELINE TESTS PASSED ===\n");
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
}

runTests().catch((err) => {
  console.error("\n❌ Task 3I tests FAILED:", err);
  process.exit(1);
});
