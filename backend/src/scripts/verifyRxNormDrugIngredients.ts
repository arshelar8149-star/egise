import "dotenv/config";
import mongoose from "mongoose";
import { connectToDatabase } from "../database.js";
import { DrugModel } from "../models/drug.js";
import { RxNormDrugIngredientModel } from "../models/rxNormDrugIngredient.js";
import { RxNormIngredientModel } from "../models/rxNormIngredient.js";

const testDrugs = [
  "warfarin",
  "aspirin",
  "metformin",
  "atorvastatin",
  "amlodipine",
];

async function verifyDrugIngredientMappings() {
  await connectToDatabase();

  console.log("\n=== RXNORM DRUG → INGREDIENT VERIFICATION ===\n");

  for (const searchName of testDrugs) {
    const drugs = await DrugModel.find({
      displayName: {
        $regex: searchName,
        $options: "i",
      },
    })
      .select("rxNormCui displayName")
      .limit(5)
      .lean();

    console.log(`\n${searchName.toUpperCase()}`);
    console.log("-".repeat(60));

    if (drugs.length === 0) {
      console.log("No RxNorm SCD found.");
      continue;
    }

    for (const drug of drugs) {
      const mappings =
        await RxNormDrugIngredientModel.find({
          drugRxNormCui: drug.rxNormCui,
          isActive: true,
        })
          .lean();

      console.log(`Drug: ${drug.displayName}`);
      console.log(`Drug RxNorm CUI: ${drug.rxNormCui}`);

      if (mappings.length === 0) {
        console.log("Ingredient mapping: NOT FOUND");
        continue;
      }

      for (const mapping of mappings) {
        const ingredient =
          await RxNormIngredientModel.findOne({
            rxNormCui: mapping.ingredientRxNormCui,
          })
            .select("rxNormCui ingredientName")
            .lean();

        console.log(
          `Ingredient: ${
            ingredient?.ingredientName ??
            mapping.ingredientName
          }`,
        );

        console.log(
          `Ingredient RxNorm CUI: ${mapping.ingredientRxNormCui}`,
        );

        console.log(
          `Mapping method: ${mapping.mappingMethod}`,
        );

        console.log(
          `Source: ${mapping.sourceName} ${mapping.sourceVersion}`,
        );
      }

      console.log();
    }
  }

  const totalMappings =
    await RxNormDrugIngredientModel.countDocuments({
      isActive: true,
    });

  const totalDrugsWithMappings =
    await RxNormDrugIngredientModel.distinct(
      "drugRxNormCui",
      {
        isActive: true,
      },
    );

  console.log("\n=== BRIDGE SUMMARY ===");
  console.log(`Total mappings: ${totalMappings}`);
  console.log(
    `Drugs with mappings: ${totalDrugsWithMappings.length}`,
  );

  console.log("\nVerification completed.");
}

verifyDrugIngredientMappings()
  .catch((error) => {
    console.error(
      "Verification failed:",
      error,
    );
    process.exitCode = 1;
  })
  .finally(async () => {
    await mongoose.disconnect();
  });