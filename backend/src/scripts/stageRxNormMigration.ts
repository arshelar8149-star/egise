import "dotenv/config";
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";
import { fileURLToPath } from "node:url";
import mongoose from "mongoose";
import { connectToDatabase } from "../database.js";
import {
  RXNORM_SOURCE_NAME,
  RXNORM_SOURCE_VERSION,
  resolveRxNormRrfDir,
} from "../services/rxNormRrfBrandService.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const fallbackMappingPath = path.resolve(
  __dirname,
  "../../data/aui_to_cui.json",
);

export type StagingCollectionName =
  | "drugs_staging"
  | "rxnormingredients_staging"
  | "rxnormdrugingredients_staging"
  | "dailymedevidence_staging";

export type StagingIndexSpec = {
  name: string;
  key: Record<string, 1 | "text">;
  options?: {
    unique?: boolean;
    sparse?: boolean;
  };
  textFields?: string[];
};

/**
 * Authoritative index specifications for Stage 3 staging collections, aligned
 * with Mongoose models (drug.ts, rxNormIngredient.ts, rxNormDrugIngredient.ts,
 * dailyMedEvidence.ts) so staging->production cutover never drops required indexes.
 */
export const STAGING_INDEX_SPECS: Record<StagingCollectionName, StagingIndexSpec[]> = {
  drugs_staging: [
    { name: "rxNormCui_1", key: { rxNormCui: 1 }, options: { unique: true, sparse: true } },
    { name: "rxAui_1", key: { rxAui: 1 }, options: { sparse: true } },
    { name: "normalizedName_1", key: { normalizedName: 1 } },
    { name: "brandNames_1", key: { brandNames: 1 } },
    { name: "brandProducts.normalizedBrandName_1", key: { "brandProducts.normalizedBrandName": 1 } },
    { name: "brandProducts.sbdRxNormCui_1", key: { "brandProducts.sbdRxNormCui": 1 }, options: { sparse: true } },
    {
      name: "displayName_text_genericName_text_synonyms_text",
      key: { displayName: "text", genericName: "text", synonyms: "text" },
      textFields: ["displayName", "genericName", "synonyms"],
    },
    {
      name: "sourceIdentifiers.sourceName_1_sourceIdentifiers.identifier_1",
      key: { "sourceIdentifiers.sourceName": 1, "sourceIdentifiers.identifier": 1 },
    },
  ],
  rxnormingredients_staging: [
    { name: "rxNormCui_1", key: { rxNormCui: 1 }, options: { unique: true } },
    // Match RxNormIngredientModel (rxNormIngredient.ts) & production: rxAui_1 is non-sparse
    { name: "rxAui_1", key: { rxAui: 1 } },
    { name: "ingredientName_1", key: { ingredientName: 1 } },
    { name: "normalizedName_1", key: { normalizedName: 1 } },
    { name: "isActive_1", key: { isActive: 1 } },
  ],
  rxnormdrugingredients_staging: [
    { name: "drugRxNormCui_1", key: { drugRxNormCui: 1 } },
    { name: "ingredientRxNormCui_1", key: { ingredientRxNormCui: 1 } },
    { name: "drugRxAui_1", key: { drugRxAui: 1 } },
    { name: "ingredientRxAui_1", key: { ingredientRxAui: 1 } },
    { name: "drugRxAui_1_isActive_1", key: { drugRxAui: 1, isActive: 1 } },
    { name: "ingredientRxAui_1_isActive_1", key: { ingredientRxAui: 1, isActive: 1 } },
    { name: "isActive_1", key: { isActive: 1 } },
    {
      name: "drugRxNormCui_1_ingredientRxNormCui_1",
      key: { drugRxNormCui: 1, ingredientRxNormCui: 1 },
      options: { unique: true },
    },
  ],
  dailymedevidence_staging: [
    {
      name: "ingredientRxNormCui_1_setId_1",
      key: { ingredientRxNormCui: 1, setId: 1 },
      options: { unique: true },
    },
  ],
};

function resolveEffectiveSourceVersion(): string {
  return process.env.RXNORM_SOURCE_VERSION?.trim() || RXNORM_SOURCE_VERSION;
}

export function transformDrugForStaging(
  drug: Record<string, unknown>,
  canonicalCui: string,
  rawAui: string,
  sourceVersion = resolveEffectiveSourceVersion(),
): Record<string, unknown> {
  const existingIdentifiers = Array.isArray(drug.sourceIdentifiers)
    ? (drug.sourceIdentifiers as Array<Record<string, unknown>>)
    : [];
  const updatedIdentifiers = [
    ...existingIdentifiers.filter(
      (id) => id?.sourceName !== RXNORM_SOURCE_NAME && id?.sourceName !== "RxNorm_RXAUI",
    ),
    {
      sourceName: RXNORM_SOURCE_NAME,
      identifier: canonicalCui,
      sourceVersion,
    },
    {
      sourceName: "RxNorm_RXAUI",
      identifier: rawAui,
      sourceVersion,
    },
  ];

  const existingMetadata = Array.isArray(drug.sourceMetadata)
    ? (drug.sourceMetadata as Array<Record<string, unknown>>)
    : [];
  const priorRxMeta = existingMetadata.find(
    (entry) => entry?.sourceName === RXNORM_SOURCE_NAME,
  );
  const preservedMetadata = existingMetadata.filter(
    (entry) => entry?.sourceName !== RXNORM_SOURCE_NAME,
  );
  const updatedMetadata = [
    ...preservedMetadata,
    {
      sourceName: RXNORM_SOURCE_NAME,
      sourceVersion,
      retrievedAt: priorRxMeta?.retrievedAt ?? new Date(),
      ...(priorRxMeta?.sourceLastUpdatedAt
        ? { sourceLastUpdatedAt: priorRxMeta.sourceLastUpdatedAt }
        : {}),
    },
  ];

  return {
    ...drug,
    rxNormCui: canonicalCui,
    rxAui: rawAui,
    sourceIdentifiers: updatedIdentifiers,
    sourceMetadata: updatedMetadata,
  };
}

async function createStagingIndexes(
  col: { createIndex: (spec: Record<string, 1 | "text">, options?: Record<string, unknown>) => Promise<unknown> },
  collectionName: StagingCollectionName,
): Promise<void> {
  for (const spec of STAGING_INDEX_SPECS[collectionName]) {
    await col.createIndex(spec.key, spec.options);
  }
}

export type MigrationStats = {
  isDryRun: boolean;
  sourceCounts: {
    drugs: number;
    rxnormingredients: number;
    rxnormdrugingredients: number;
    dailymedevidence: number;
  };
  stagedCounts: {
    drugs: number;
    rxnormingredients: number;
    rxnormdrugingredients: number;
    dailymedevidence: number;
  };
  unresolvedMappings: Array<{
    collection: string;
    field: string;
    idValue: string;
    documentId: unknown;
  }>;
  ambiguousMappings: Array<{
    rxaui: string;
    conflictingCuis: string[];
  }>;
};

/**
 * Builds an authoritative RXAUI -> canonical RXCUI mapping from RXNCONSO.RRF
 * (configured via RXNORM_RRF_DIR) merged with retained legacy mappings in
 * backend/data/aui_to_cui.json without allowing silent overwrites on conflicts.
 */
export async function loadAuiToCuiMapping(): Promise<{
  auiToCui: Map<string, string>;
  ambiguities: Array<{ rxaui: string; conflictingCuis: string[] }>;
}> {
  const rxNormConsoPath = path.join(resolveRxNormRrfDir(), "RXNCONSO.RRF");
  const hasConso = fs.existsSync(rxNormConsoPath);
  const hasFallbackJson = fs.existsSync(fallbackMappingPath);

  if (!hasConso && !hasFallbackJson) {
    throw new Error(
      `Neither RXNCONSO.RRF (${rxNormConsoPath}) nor backend/data/aui_to_cui.json (${fallbackMappingPath}) could be found.`,
    );
  }

  const auiToCui = new Map<string, string>();
  const auiConflicts = new Map<string, Set<string>>();

  const recordMapping = (rxaui: string, rxcui: string) => {
    if (!rxaui || !rxcui) return;
    const existing = auiToCui.get(rxaui);
    if (existing && existing !== rxcui) {
      const conflictSet = auiConflicts.get(rxaui) ?? new Set<string>([existing]);
      conflictSet.add(rxcui);
      auiConflicts.set(rxaui, conflictSet);
    } else {
      auiToCui.set(rxaui, rxcui);
    }
  };

  if (hasFallbackJson) {
    console.info(
      `[StageMigration] Loading baseline & legacy-compatibility RxNorm mappings from: ${fallbackMappingPath}`,
    );
    const jsonContent = JSON.parse(
      fs.readFileSync(fallbackMappingPath, "utf-8"),
    ) as Record<string, string>;
    for (const [aui, cui] of Object.entries(jsonContent)) {
      recordMapping(aui.trim(), cui.trim());
    }
  }

  if (hasConso) {
    console.info(
      `[StageMigration] Validating & overlaying active RxNorm mappings from: ${rxNormConsoPath}`,
    );
    const fileStream = fs.createReadStream(rxNormConsoPath, { encoding: "utf-8" });
    const rl = readline.createInterface({ input: fileStream, crlfDelay: Infinity });

    for await (const line of rl) {
      if (!line) continue;
      const parts = line.split("|");
      const rxcui = parts[0]?.trim();
      const rxaui = parts[7]?.trim();
      const sab = parts[11]?.trim();
      const suppress = parts[16]?.trim();

      if (sab !== "RXNORM" || !rxcui || !rxaui || suppress === "O" || suppress === "Y") {
        continue;
      }

      recordMapping(rxaui, rxcui);
    }
  } else {
    console.warn(
      `[StageMigration] RXNCONSO.RRF not found at ${rxNormConsoPath}. Using verified artifact: ${fallbackMappingPath}`,
    );
  }

  const ambiguities = [...auiConflicts.entries()].map(([rxaui, set]) => ({
    rxaui,
    conflictingCuis: [...set],
  }));

  // Discard ambiguous mappings rather than guessing
  for (const item of ambiguities) {
    auiToCui.delete(item.rxaui);
  }

  console.info(`[StageMigration] Loaded ${auiToCui.size.toLocaleString()} unique, non-ambiguous RXAUI -> RXCUI mappings.`);
  if (ambiguities.length > 0) {
    console.warn(`[StageMigration] Detected and rejected ${ambiguities.length} ambiguous RXAUI mappings.`);
  }

  return { auiToCui, ambiguities };
}

export async function runStagingMigration(options: {
  dryRun?: boolean;
  confirmOverwrite?: boolean;
}): Promise<MigrationStats> {
  const isDryRun = options.dryRun ?? false;
  const confirmOverwrite = options.confirmOverwrite ?? false;

  await connectToDatabase();
  const db = mongoose.connection.db;
  if (!db) {
    throw new Error("MongoDB database handle not available.");
  }

  const { auiToCui, ambiguities } = await loadAuiToCuiMapping();

  const stagingCollectionNames = [
    "drugs_staging",
    "rxnormingredients_staging",
    "rxnormdrugingredients_staging",
    "dailymedevidence_staging",
  ];

  // Safety check: ensure we do not overwrite existing staging collections without explicit flag
  const existingCollections = await db.listCollections().toArray();
  const existingStaging = existingCollections
    .map((c) => c.name)
    .filter((name) => stagingCollectionNames.includes(name));

  if (existingStaging.length > 0 && !confirmOverwrite && !isDryRun) {
    throw new Error(
      `Staging collections already exist in database: [${existingStaging.join(", ")}]. ` +
      `Aborting to prevent unintentional overwrite. Pass --confirm-overwrite to replace existing staging collections.`,
    );
  }

  const stats: MigrationStats = {
    isDryRun,
    sourceCounts: { drugs: 0, rxnormingredients: 0, rxnormdrugingredients: 0, dailymedevidence: 0 },
    stagedCounts: { drugs: 0, rxnormingredients: 0, rxnormdrugingredients: 0, dailymedevidence: 0 },
    unresolvedMappings: [],
    ambiguousMappings: ambiguities,
  };

  // 1. Source: drugs
  const prodDrugsCol = db.collection("drugs");
  stats.sourceCounts.drugs = await prodDrugsCol.countDocuments();
  console.info(`\n[StageMigration] Processing 'drugs' (${stats.sourceCounts.drugs} documents)...`);

  const rawDrugs = await prodDrugsCol.find({}).toArray();
  const stagedDrugs: Record<string, unknown>[] = [];

  const effectiveSourceVersion = resolveEffectiveSourceVersion();

  for (const drug of rawDrugs) {
    const rawCui = String(drug.rxNormCui ?? "").trim();
    const canonicalCui = auiToCui.get(rawCui);

    if (!canonicalCui) {
      stats.unresolvedMappings.push({
        collection: "drugs",
        field: "rxNormCui",
        idValue: rawCui,
        documentId: drug._id,
      });
      continue;
    }

    stagedDrugs.push(
      transformDrugForStaging(drug, canonicalCui, rawCui, effectiveSourceVersion),
    );
  }

  // 2. Source: rxnormingredients
  const prodIngCol = db.collection("rxnormingredients");
  stats.sourceCounts.rxnormingredients = await prodIngCol.countDocuments();
  console.info(`[StageMigration] Processing 'rxnormingredients' (${stats.sourceCounts.rxnormingredients} documents)...`);

  const rawIngs = await prodIngCol.find({}).toArray();
  const stagedIngs: Record<string, unknown>[] = [];

  for (const ing of rawIngs) {
    const rawCui = String(ing.rxNormCui ?? "").trim();
    const canonicalCui = auiToCui.get(rawCui);

    if (!canonicalCui) {
      stats.unresolvedMappings.push({
        collection: "rxnormingredients",
        field: "rxNormCui",
        idValue: rawCui,
        documentId: ing._id,
      });
      continue;
    }

    stagedIngs.push({
      ...ing,
      rxNormCui: canonicalCui,
      rxAui: rawCui,
    });
  }

  // 3. Source: rxnormdrugingredients
  const prodDrugIngCol = db.collection("rxnormdrugingredients");
  stats.sourceCounts.rxnormdrugingredients = await prodDrugIngCol.countDocuments();
  console.info(`[StageMigration] Processing 'rxnormdrugingredients' (${stats.sourceCounts.rxnormdrugingredients} documents)...`);

  const rawDrugIngs = await prodDrugIngCol.find({}).toArray();
  const stagedDrugIngs: Record<string, unknown>[] = [];

  for (const di of rawDrugIngs) {
    const rawDrugCui = String(di.drugRxNormCui ?? "").trim();
    const rawIngCui = String(di.ingredientRxNormCui ?? "").trim();
    const canonicalDrugCui = auiToCui.get(rawDrugCui);
    const canonicalIngCui = auiToCui.get(rawIngCui);

    if (!canonicalDrugCui) {
      stats.unresolvedMappings.push({
        collection: "rxnormdrugingredients",
        field: "drugRxNormCui",
        idValue: rawDrugCui,
        documentId: di._id,
      });
      continue;
    }
    if (!canonicalIngCui) {
      stats.unresolvedMappings.push({
        collection: "rxnormdrugingredients",
        field: "ingredientRxNormCui",
        idValue: rawIngCui,
        documentId: di._id,
      });
      continue;
    }

    stagedDrugIngs.push({
      ...di,
      drugRxNormCui: canonicalDrugCui,
      ingredientRxNormCui: canonicalIngCui,
      drugRxAui: rawDrugCui,
      ingredientRxAui: rawIngCui,
    });
  }

  // 4. Source: dailymedevidence
  const prodDailyCol = db.collection("dailymedevidence");
  stats.sourceCounts.dailymedevidence = await prodDailyCol.countDocuments();
  console.info(`[StageMigration] Processing 'dailymedevidence' (${stats.sourceCounts.dailymedevidence} documents)...`);

  const rawDaily = await prodDailyCol.find({}).toArray();
  const stagedDailyMap = new Map<string, Record<string, unknown>>();

  for (const dm of rawDaily) {
    const rawIngCui = String(dm.ingredientRxNormCui ?? "").trim();
    const canonicalIngCui = auiToCui.get(rawIngCui);

    if (!canonicalIngCui) {
      stats.unresolvedMappings.push({
        collection: "dailymedevidence",
        field: "ingredientRxNormCui",
        idValue: rawIngCui,
        documentId: dm._id,
      });
      continue;
    }

    const dedupeKey = `${canonicalIngCui}:::${String(dm.setId ?? dm._id)}`;
    if (!stagedDailyMap.has(dedupeKey)) {
      stagedDailyMap.set(dedupeKey, {
        ...dm,
        ingredientRxNormCui: canonicalIngCui,
      });
    }
  }

  const stagedDaily = [...stagedDailyMap.values()];

  stats.stagedCounts.drugs = stagedDrugs.length;
  stats.stagedCounts.rxnormingredients = stagedIngs.length;
  stats.stagedCounts.rxnormdrugingredients = stagedDrugIngs.length;
  stats.stagedCounts.dailymedevidence = stagedDaily.length;

  if (stats.unresolvedMappings.length > 0) {
    console.error(`[StageMigration] Migration aborted! Encountered ${stats.unresolvedMappings.length} unresolved identifier mappings.`);
    return stats;
  }

  if (isDryRun) {
    console.info(`\n[StageMigration] DRY-RUN completed successfully. No changes written to database.`);
    return stats;
  }

  // Execute writes to staging collections only
  console.info(`\n[StageMigration] Writing staging collections...`);

  // Drop existing staging collections if confirmed
  for (const colName of stagingCollectionNames) {
    if (existingStaging.includes(colName)) {
      console.info(`[StageMigration] Dropping existing staging collection '${colName}'...`);
      await db.collection(colName).drop();
    }
  }

  // Write drugs_staging
  const stagingDrugsCol = db.collection("drugs_staging");
  if (stagedDrugs.length > 0) {
    await stagingDrugsCol.insertMany(stagedDrugs, { ordered: false });
  }
  await createStagingIndexes(stagingDrugsCol, "drugs_staging");

  // Write rxnormingredients_staging
  const stagingIngCol = db.collection("rxnormingredients_staging");
  if (stagedIngs.length > 0) {
    await stagingIngCol.insertMany(stagedIngs, { ordered: false });
  }
  await createStagingIndexes(stagingIngCol, "rxnormingredients_staging");

  // Write rxnormdrugingredients_staging
  const stagingDrugIngCol = db.collection("rxnormdrugingredients_staging");
  if (stagedDrugIngs.length > 0) {
    await stagingDrugIngCol.insertMany(stagedDrugIngs, { ordered: false });
  }
  await createStagingIndexes(stagingDrugIngCol, "rxnormdrugingredients_staging");

  // Write dailymedevidence_staging
  const stagingDailyCol = db.collection("dailymedevidence_staging");
  if (stagedDaily.length > 0) {
    await stagingDailyCol.insertMany(stagedDaily, { ordered: false });
  }
  await createStagingIndexes(stagingDailyCol, "dailymedevidence_staging");

  console.info(`[StageMigration] Staging collections created and indexed successfully.`);
  return stats;
}

// Direct execution CLI handler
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
  const isDryRun = process.argv.includes("--dry-run");
  const confirmOverwrite = process.argv.includes("--confirm-overwrite");

  runStagingMigration({ dryRun: isDryRun, confirmOverwrite })
    .then((stats) => {
      console.info("\n=== STAGING MIGRATION SUMMARY ===");
      console.info(`Mode: ${stats.isDryRun ? "DRY-RUN (No DB Writes)" : "STAGING WRITE"}`);
      console.info(`Source Collection Counts:`, stats.sourceCounts);
      console.info(`Staged Collection Counts:`, stats.stagedCounts);
      console.info(`Unresolved Mappings: ${stats.unresolvedMappings.length}`);
      console.info(`Ambiguous Mappings: ${stats.ambiguousMappings.length}`);
      if (stats.unresolvedMappings.length > 0) {
        process.exitCode = 1;
      }
    })
    .catch((error) => {
      console.error("[StageMigration] Migration failed with error:", error);
      process.exitCode = 1;
    })
    .finally(async () => {
      await mongoose.disconnect();
    });
}
