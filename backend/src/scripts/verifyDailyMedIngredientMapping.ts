import "dotenv/config";
import mongoose from "mongoose";
import { connectToDatabase } from "../database.js";
import { DailyMedEvidenceModel } from "../models/dailyMedEvidence.js";
import { RxNormIngredientModel } from "../models/rxNormIngredient.js";

function normalizeName(value: string): string {
  return value.normalize("NFKC").trim().toLowerCase().replace(/\s+/g, " ");
}

async function verifyDailyMedIngredientMapping(): Promise<void> {
  await connectToDatabase();
  const repair = process.argv.includes("--repair");
  const [evidence, ingredients] = await Promise.all([
    DailyMedEvidenceModel.find({}).lean(),
    RxNormIngredientModel.find({ isActive: true }).select("rxNormCui ingredientName normalizedName").lean(),
  ]);
  const canonicalByName = new Map(ingredients.map((ingredient) => [
    normalizeName(ingredient.normalizedName || ingredient.ingredientName), ingredient,
  ]));
  let aligned = 0;
  let corrected = 0;
  let unresolved = 0;
  let duplicatesRemoved = 0;

  for (const record of evidence) {
    const canonical = canonicalByName.get(normalizeName(record.ingredientName));
    if (!canonical) {
      unresolved++;
      console.warn(`UNRESOLVED setId=${record.setId} ingredient=${record.ingredientName} cui=${record.ingredientRxNormCui}`);
      continue;
    }
    if (record.ingredientRxNormCui === canonical.rxNormCui) {
      aligned++;
      continue;
    }
    console.log(`${repair ? "REPAIR" : "MISMATCH"} setId=${record.setId} ${record.ingredientRxNormCui} -> ${canonical.rxNormCui} (${canonical.ingredientName})`);
    if (!repair) continue;

    const existingCanonical = await DailyMedEvidenceModel.findOne({
      ingredientRxNormCui: canonical.rxNormCui,
      setId: record.setId,
      _id: { $ne: record._id },
    }).select("_id").lean();
    if (existingCanonical) {
      await DailyMedEvidenceModel.deleteOne({ _id: record._id });
      duplicatesRemoved++;
    } else {
      await DailyMedEvidenceModel.updateOne(
        { _id: record._id },
        { $set: { ingredientRxNormCui: canonical.rxNormCui, ingredientName: canonical.ingredientName } },
      );
    }
    corrected++;
  }

  console.log(`DailyMed ingredient mapping ${repair ? "repair" : "verification"} complete: ${aligned} aligned, ${corrected} ${repair ? "corrected" : "mismatched"}, ${duplicatesRemoved} duplicate records removed, ${unresolved} unresolved.`);
  if (!repair && (corrected > 0 || unresolved > 0)) {
    throw new Error("DailyMed cache contains unresolved or incorrectly mapped ingredient records.");
  }
}

verifyDailyMedIngredientMapping()
  .catch((error) => {
    console.error("DailyMed ingredient mapping verification failed:", error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await mongoose.disconnect();
  });
