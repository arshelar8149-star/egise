import "dotenv/config";
import mongoose, { type AnyBulkWriteOperation } from "mongoose";
import { connectToDatabase } from "../database.js";
import { DrugModel } from "../models/drug.js";
import { parseRxNormConcept } from "../utils/rxNormParser.js";

async function seedDrugDosageForms() {
  await connectToDatabase();

  console.log("Fetching all indexed RxNorm medications...");
  const drugs = await DrugModel.find({}).select("displayName rxNormCui").lean();
  console.log(`Found ${drugs.length} medications in database.`);

  const bulkOps: AnyBulkWriteOperation[] = [];

  for (const drug of drugs) {
    const parsed = parseRxNormConcept(drug.displayName);

    bulkOps.push({
      updateOne: {
        filter: { _id: drug._id },
        update: {
          $set: {
            dosageForm: parsed.dosageForm,
            route: parsed.route,
            strength: parsed.strength,
          },
        },
      },
    });
  }

  if (bulkOps.length > 0) {
    console.log(`Executing bulk update for ${bulkOps.length} medications...`);
    const result = await DrugModel.bulkWrite(bulkOps, { ordered: false });
    console.log(`Bulk update completed: ${result.modifiedCount} modified.`);
  }

  // Verify Simvastatin & Amiodarone
  const simva = await DrugModel.findOne({ rxNormCui: "12323821" }).lean();
  console.log("Simvastatin verified in DB:", {
    displayName: simva?.displayName,
    dosageForm: simva?.dosageForm,
    route: simva?.route,
    strength: simva?.strength,
  });

  const amio = await DrugModel.findOne({ rxNormCui: "12342459" }).lean();
  console.log("Amiodarone verified in DB:", {
    displayName: amio?.displayName,
    dosageForm: amio?.dosageForm,
    route: amio?.route,
    strength: amio?.strength,
  });

  await mongoose.disconnect();
}

seedDrugDosageForms().catch((err) => {
  console.error("Migration failed:", err);
  process.exitCode = 1;
});
