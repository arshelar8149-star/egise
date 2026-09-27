import "dotenv/config";
import mongoose from "mongoose";
import { connectToDatabase } from "../database.js";
import { DrugModel } from "../models/drug.js";
import { RxNormIngredientModel } from "../models/rxNormIngredient.js";

async function checkMapping() {
  await connectToDatabase();

  const drugs = await DrugModel.find({})
    .select("rxNormCui displayName")
    .lean();

  const ingredients = await RxNormIngredientModel.find({})
    .select("rxNormCui ingredientName normalizedName")
    .lean();

  // Longest names first so specific ingredients are tested before
  // shorter names that might occur inside them.
  const sortedIngredients = [...ingredients].sort(
    (a, b) =>
      b.normalizedName.length - a.normalizedName.length,
  );

  let zeroMatches = 0;
  let oneMatch = 0;
  let multipleMatches = 0;

  const examples: string[] = [];

  for (const drug of drugs) {
    const drugName = drug.displayName.toLowerCase().trim();

    const matches = sortedIngredients.filter((ingredient) =>
      drugName.includes(ingredient.normalizedName),
    );

    if (matches.length === 0) {
      zeroMatches++;
      continue;
    }

    if (matches.length === 1) {
      oneMatch++;

      if (examples.length < 50) {
        const match = matches[0];

        examples.push(
          [
            `DRUG_CUI=${drug.rxNormCui}`,
            `DRUG=${drug.displayName}`,
            `INGREDIENT_CUI=${match.rxNormCui}`,
            `INGREDIENT=${match.ingredientName}`,
          ].join(" | "),
        );
      }

      continue;
    }

    multipleMatches++;
  }

  console.log(
    "\n=== RXNORM SCD → INGREDIENT CONTAINMENT DIAGNOSTIC ===",
  );

  console.log(`RxNorm SCD drugs: ${drugs.length}`);
  console.log(`RxNorm ingredients: ${ingredients.length}`);

  console.log(`\nZero ingredient matches: ${zeroMatches}`);
  console.log(`Exactly one ingredient match: ${oneMatch}`);
  console.log(`Multiple ingredient matches: ${multipleMatches}`);

  console.log(
    `\nUnique-match coverage: ${(
      (oneMatch / drugs.length) *
      100
    ).toFixed(2)}%`,
  );

  console.log("\n=== EXAMPLES OF UNIQUE MATCHES ===");

  if (examples.length === 0) {
    console.log("No unique matches found.");
  } else {
    for (const example of examples) {
      console.log(example);
    }
  }

  console.log("\nDiagnostic complete.");
}

checkMapping()
  .catch((error) => {
    console.error("Diagnostic failed:", error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await mongoose.disconnect();
  });