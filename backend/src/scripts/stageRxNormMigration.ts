import "dotenv/config";
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";
import mongoose from "mongoose";
import { connectToDatabase } from "../database.js";

const rxNormConsoPath = path.join(
  process.env.USERPROFILE ?? "",
  "Downloads",
  "RxNorm_full_prescribe_08032026",
  "rrf",
  "RXNCONSO.RRF",
);

const fallbackMappingPath = path.resolve(
  process.cwd(),
  "data",
  "aui_to_cui.json",
);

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
 * Builds an authoritative RXAUI -> canonical RXCUI mapping directly from RXNCONSO.RRF.
 * If the raw RRF file is not accessible, falls back to the verified data/aui_to_cui.json artifact.
 */
export async function loadAuiToCuiMapping(): Promise<{
  auiToCui: Map<string, string>;
  ambiguities: Array<{ rxaui: string; conflictingCuis: string[] }>;
}> {
  const auiToCui = new Map<string, string>();
  const auiConflicts = new Map<string, Set<string>>();

  if (fs.existsSync(rxNormConsoPath)) {
    console.info(`[StageMigration] Loading authoritative RxNorm mapping from: ${rxNormConsoPath}`);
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

      const existing = auiToCui.get(rxaui);
      if (existing && existing !== rxcui) {
        const conflictSet = auiConflicts.get(rxaui) ?? new Set<string>([existing]);
        conflictSet.add(rxcui);
        auiConflicts.set(rxaui, conflictSet);
      } else {
        auiToCui.set(rxaui, rxcui);
      }
    }
  } else if (fs.existsSync(fallbackMappingPath)) {
    console.warn(`[StageMigration] RXNCONSO.RRF not found at ${rxNormConsoPath}. Falling back to verified artifact: ${fallbackMappingPath}`);
    const jsonContent = JSON.parse(fs.readFileSync(fallbackMappingPath, "utf-8")) as Record<string, string>;
    for (const [aui, cui] of Object.entries(jsonContent)) {
      auiToCui.set(aui.trim(), cui.trim());
    }
  } else {
    throw new Error("Neither RXNCONSO.RRF nor backend/data/aui_to_cui.json could be found.");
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

    const existingIdentifiers = Array.isArray(drug.sourceIdentifiers) ? drug.sourceIdentifiers : [];
    const updatedIdentifiers = [
      ...existingIdentifiers.filter((id: { sourceName?: string }) => id.sourceName !== "RxNorm" && id.sourceName !== "RxNorm_RXAUI"),
      { sourceName: "RxNorm", identifier: canonicalCui, sourceVersion: "2026-08-03" },
      { sourceName: "RxNorm_RXAUI", identifier: rawCui, sourceVersion: "2026-08-03" },
    ];

    stagedDrugs.push({
      ...drug,
      rxNormCui: canonicalCui,
      rxAui: rawCui,
      sourceIdentifiers: updatedIdentifiers,
    });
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
  const stagedDaily: Record<string, unknown>[] = [];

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

    stagedDaily.push({
      ...dm,
      ingredientRxNormCui: canonicalIngCui,
    });
  }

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
  await stagingDrugsCol.createIndex({ rxNormCui: 1 }, { unique: true, sparse: true });
  await stagingDrugsCol.createIndex({ rxAui: 1 }, { sparse: true });
  await stagingDrugsCol.createIndex({ normalizedName: 1 });
  await stagingDrugsCol.createIndex({
    displayName: "text",
    genericName: "text",
    synonyms: "text",
  });
  await stagingDrugsCol.createIndex({
    "sourceIdentifiers.sourceName": 1,
    "sourceIdentifiers.identifier": 1,
  });

  // Write rxnormingredients_staging
  const stagingIngCol = db.collection("rxnormingredients_staging");
  if (stagedIngs.length > 0) {
    await stagingIngCol.insertMany(stagedIngs, { ordered: false });
  }
  await stagingIngCol.createIndex({ rxNormCui: 1 }, { unique: true });
  await stagingIngCol.createIndex({ rxAui: 1 }, { sparse: true });
  await stagingIngCol.createIndex({ ingredientName: 1 });
  await stagingIngCol.createIndex({ normalizedName: 1 });
  await stagingIngCol.createIndex({ isActive: 1 });

  // Write rxnormdrugingredients_staging
  const stagingDrugIngCol = db.collection("rxnormdrugingredients_staging");
  if (stagedDrugIngs.length > 0) {
    await stagingDrugIngCol.insertMany(stagedDrugIngs, { ordered: false });
  }
  await stagingDrugIngCol.createIndex({ drugRxNormCui: 1 });
  await stagingDrugIngCol.createIndex({ ingredientRxNormCui: 1 });
  await stagingDrugIngCol.createIndex({ isActive: 1 });
  await stagingDrugIngCol.createIndex(
    { drugRxNormCui: 1, ingredientRxNormCui: 1 },
    { unique: true },
  );

  // Write dailymedevidence_staging
  const stagingDailyCol = db.collection("dailymedevidence_staging");
  if (stagedDaily.length > 0) {
    await stagingDailyCol.insertMany(stagedDaily, { ordered: false });
  }
  await stagingDailyCol.createIndex(
    { ingredientRxNormCui: 1, setId: 1 },
    { unique: true },
  );

  console.info(`[StageMigration] Staging collections created and indexed successfully.`);
  return stats;
}

// Direct execution CLI handler
if (process.argv[1]?.endsWith("stageRxNormMigration.ts")) {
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
