import "dotenv/config";
import mongoose from "mongoose";
import { connectToDatabase } from "../database.js";
import { DrugModel } from "../models/drug.js";
import { RxNormIngredientModel } from "../models/rxNormIngredient.js";

async function checkMapping() {
  await connectToDatabase();

  const drugs = await DrugModel.find({})
    .select("rxNormCui displayName genericName normalizedName")
    .lean();

  const ingredients = await RxNormIngredientModel.find({})
    .select("rxNormCui ingredientName normalizedName")
    .lean();

  const ingredientByName = new Map(
    ingredients.map((ingredient) => [
      ingredient.normalizedName,
      ingredient,
    ]),
  );

  let exactDisplayNameMatches = 0;
  let exactGenericNameMatches = 0;
  let matchedDrugs = 0;

  const examples: string[] = [];

  for (const drug of drugs) {
    const displayMatch = ingredientByName.get(
      drug.displayName.toLowerCase().trim(),
    );

    const genericMatch = drug.genericName
      ? ingredientByName.get(
          drug.genericName.toLowerCase().trim(),
        )
      : undefined;

    if (displayMatch) {
      exactDisplayNameMatches++;
    }

    if (genericMatch) {
      exactGenericNameMatches++;
    }

    const match = genericMatch ?? displayMatch;

    if (match) {
      matchedDrugs++;

      if (examples.length < 30) {
        examples.push(
          [
            `DRUG_CUI=${drug.rxNormCui}`,
            `DRUG=${drug.displayName}`,
            `INGREDIENT_CUI=${match.rxNormCui}`,
            `INGREDIENT=${match.ingredientName}`,
            `MATCH=${
              genericMatch
                ? "GENERIC_NAME"
                : "DISPLAY_NAME"
            }`,
          ].join(" | "),
        );
      }
    }
  }

  console.log("\n=== RXNORM DRUG → INGREDIENT NAME MAPPING ===");

  console.log(`RxNorm drugs: ${drugs.length}`);
  console.log(`RxNorm ingredients: ${ingredients.length}`);

  console.log(
    `Exact display-name matches: ${exactDisplayNameMatches}`,
  );

  console.log(
    `Exact generic-name matches: ${exactGenericNameMatches}`,
  );

  console.log(
    `Drugs with at least one exact match: ${matchedDrugs}`,
  );

  console.log(
    `Coverage: ${(
      (matchedDrugs / drugs.length) *
      100
    ).toFixed(2)}%`,
  );

  console.log("\n=== EXAMPLES ===");

  for (const example of examples) {
    console.log(example);
  }

  console.log("\nDiagnostic complete.");
}

checkMapping()
  .catch((error) => {
    console.error("Mapping diagnostic failed:", error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await mongoose.disconnect();
  });