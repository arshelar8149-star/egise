import "dotenv/config";
import mongoose from "mongoose";
import { connectToDatabase } from "../database.js";
import { DDInterInteractionModel } from "../models/ddinterInteraction.js";
import { RxNormIngredientModel } from "../models/rxNormIngredient.js";
import { RxNormDrugIngredientModel } from "../models/rxNormDrugIngredient.js";

async function diagnoseDDInterChain() {
  await connectToDatabase();

  console.log("\n=== DDINTER → RXNORM CHAIN DIAGNOSTIC ===\n");

  const interaction =
    await DDInterInteractionModel.findOne({
      isActive: true,
    }).lean();

  if (!interaction) {
    console.log("No DDInter interaction found.");
    return;
  }

  console.log("DDInter record:");
  console.log(`Drug A: ${interaction.drugA}`);
  console.log(`Drug B: ${interaction.drugB}`);
  console.log(`DDInter ID A: ${interaction.ddinterIdA}`);
  console.log(`DDInter ID B: ${interaction.ddinterIdB}`);
  console.log(`Level: ${interaction.level}`);

  const ingredientA =
    await RxNormIngredientModel.findOne({
      normalizedName:
        interaction.drugA.toLowerCase().trim(),
    }).lean();

  const ingredientB =
    await RxNormIngredientModel.findOne({
      normalizedName:
        interaction.drugB.toLowerCase().trim(),
    }).lean();

  console.log("\n=== RXNORM INGREDIENT LOOKUP ===");

  if (ingredientA) {
    console.log(
      `✓ ${interaction.drugA} → ${ingredientA.rxNormCui}`,
    );
  } else {
    console.log(
      `✗ ${interaction.drugA} → NOT FOUND`,
    );
  }

  if (ingredientB) {
    console.log(
      `✓ ${interaction.drugB} → ${ingredientB.rxNormCui}`,
    );
  } else {
    console.log(
      `✗ ${interaction.drugB} → NOT FOUND`,
    );
  }

  if (!ingredientA || !ingredientB) {
    console.log(
      "\nChain stops because one or both DDInter ingredients are missing from RxNorm.",
    );
    return;
  }

  const drugMappingsA =
    await RxNormDrugIngredientModel.find({
      ingredientRxNormCui: ingredientA.rxNormCui,
      isActive: true,
    })
      .select(
        "drugRxNormCui drugName ingredientName",
      )
      .limit(5)
      .lean();

  const drugMappingsB =
    await RxNormDrugIngredientModel.find({
      ingredientRxNormCui: ingredientB.rxNormCui,
      isActive: true,
    })
      .select(
        "drugRxNormCui drugName ingredientName",
      )
      .limit(5)
      .lean();

  console.log("\n=== RXNORM DRUG MAPPINGS ===");

  console.log(
    `\n${interaction.drugA}: ${drugMappingsA.length} sample mappings`,
  );

  for (const mapping of drugMappingsA) {
    console.log(
      `  ${mapping.drugName} → ${mapping.drugRxNormCui}`,
    );
  }

  console.log(
    `\n${interaction.drugB}: ${drugMappingsB.length} sample mappings`,
  );

  for (const mapping of drugMappingsB) {
    console.log(
      `  ${mapping.drugName} → ${mapping.drugRxNormCui}`,
    );
  }

  console.log("\n=== CHAIN RESULT ===");

  if (
    drugMappingsA.length > 0 &&
    drugMappingsB.length > 0
  ) {
    console.log(
      "✓ DDInter → RxNorm ingredient → RxNorm drug chain is available.",
    );
  } else {
    console.log(
      "⚠ DDInter pair exists, but one or both ingredients have no mapped RxNorm drugs.",
    );
  }
}

diagnoseDDInterChain()
  .catch((error) => {
    console.error(
      "DDInter chain diagnostic failed:",
      error,
    );
    process.exitCode = 1;
  })
  .finally(async () => {
    await mongoose.disconnect();
  });