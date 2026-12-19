import "dotenv/config";
import mongoose from "mongoose";
import { connectToDatabase } from "../database.js";
import { RxNormDrugIngredientModel } from "../models/rxNormDrugIngredient.js";
import { RxNormIngredientModel } from "../models/rxNormIngredient.js";
import { fetchAndCacheDailyMedEvidence } from "../services/dailymedService.js";

type IngestOptions = {
  cui?: string;
  name?: string;
  activeOnly: boolean;
  limit?: number;
  all?: boolean;
};

function parseArgs(): IngestOptions {
  const args = process.argv.slice(2);
  const options: IngestOptions = { activeOnly: false, all: false };

  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--cui" && args[i + 1]) {
      options.cui = args[++i].trim();
    } else if (args[i] === "--name" && args[i + 1]) {
      options.name = args[++i].trim();
    } else if (args[i] === "--active") {
      options.activeOnly = true;
    } else if (args[i] === "--limit" && args[i + 1]) {
      options.limit = Number.parseInt(args[++i], 10);
    } else if (args[i] === "--all") {
      options.all = true;
    }
  }

  return options;
}

export async function runDailyMedIngestion(): Promise<void> {
  const options = parseArgs();

  // Safety guard: Prevent accidental unbounded production-wide ingestion
  if (!options.cui && !options.limit && !options.all) {
    console.error(
      "Safety Error: DailyMed batch ingestion requires --cui <rxNormCui>, --limit <n>, or explicit --all to prevent accidental unbounded ingestion.",
    );
    return;
  }

  console.log("Starting DailyMed evidence batch ingestion...");

  await connectToDatabase();

  const candidates: Array<{ cui: string; name: string }> = [];

  if (options.cui) {
    let name = options.name;
    if (!name) {
      const found = await RxNormIngredientModel.findOne({ rxNormCui: options.cui, isActive: true })
        .select("ingredientName")
        .lean();
      name = found?.ingredientName ?? options.cui;
    }
    candidates.push({ cui: options.cui, name });
  } else {
    // Find active ingredients mapped to clinical medications
    const mappings = await RxNormDrugIngredientModel.find({ isActive: true })
      .select("ingredientRxNormCui ingredientName")
      .lean();

    const seenCuis = new Set<string>();
    for (const m of mappings) {
      if (m.ingredientRxNormCui && !seenCuis.has(m.ingredientRxNormCui)) {
        seenCuis.add(m.ingredientRxNormCui);
        candidates.push({ cui: m.ingredientRxNormCui, name: m.ingredientName });
      }
    }
  }

  const boundedCandidates = options.limit ? candidates.slice(0, options.limit) : candidates;
  console.log(`Found ${boundedCandidates.length} candidate ingredient(s) for DailyMed cache refresh.`);

  let succeeded = 0;
  let failed = 0;

  for (let i = 0; i < boundedCandidates.length; i++) {
    const { cui, name } = boundedCandidates[i];
    console.log(`[${i + 1}/${boundedCandidates.length}] Refreshing DailyMed evidence: ${name} (CUI: ${cui})...`);
    try {
      await fetchAndCacheDailyMedEvidence(cui, name);
      succeeded++;
    } catch (error) {
      console.warn(`Failed refreshing DailyMed evidence for ${name} (${cui}):`, error);
      failed++;
    }
  }

  console.log(`DailyMed evidence ingestion finished: ${succeeded} succeeded, ${failed} failed.`);
}

// Run CLI directly if invoked from command line
if (process.argv[1]?.endsWith("ingestDailyMedEvidence.ts") || process.argv[1]?.endsWith("ingestDailyMedEvidence.js")) {
  runDailyMedIngestion()
    .catch((error) => {
      console.error("DailyMed batch ingestion failed:", error);
      process.exitCode = 1;
    })
    .finally(async () => {
      await mongoose.disconnect();
    });
}
