import "dotenv/config";
import { connectToDatabase } from "../database.js";
import { DDInterInteractionModel } from "../models/ddinterInteraction.js";
import { RxNormIngredientModel } from "../models/rxNormIngredient.js";

function normalizeName(name: string): string {
  return name
    .toLowerCase()
    .trim()
    .replace(/\s+/g, " ");
}

async function checkIngredientMapping(): Promise<void> {
  await connectToDatabase();

  const ddinterNames = await DDInterInteractionModel.aggregate([
    {
      $project: {
        names: ["$drugA", "$drugB"],
      },
    },
    {
      $unwind: "$names",
    },
    {
      $group: {
        _id: "$names",
      },
    },
  ]);

  const ingredients = await RxNormIngredientModel.find()
    .select("rxNormCui ingredientName normalizedName")
    .lean();

  const ingredientMap = new Map<string, string>();

  for (const ingredient of ingredients) {
    ingredientMap.set(
      normalizeName(ingredient.ingredientName),
      ingredient.rxNormCui,
    );
  }

  let matched = 0;
  let unmatched = 0;

  const unmatchedNames: string[] = [];

  for (const item of ddinterNames) {
    const name = String(item._id);
    const normalizedName = normalizeName(name);

    if (ingredientMap.has(normalizedName)) {
      matched++;
    } else {
      unmatched++;
      unmatchedNames.push(name);
    }
  }

  console.log({
    uniqueDDInterDrugNames: ddinterNames.length,
    rxNormIngredients: ingredients.length,
    exactMatches: matched,
    unmatched,
    exactMatchPercentage:
      ddinterNames.length === 0
        ? 0
        : Number(
            ((matched / ddinterNames.length) * 100).toFixed(2),
          ),
  });

  console.log("\nSample unmatched DDInter names:");

  for (const name of unmatchedNames.slice(0, 30)) {
    console.log(`- ${name}`);
  }

  await RxNormIngredientModel.db.close();
}

void checkIngredientMapping()
  .then(() => {
    process.exit(0);
  })
  .catch((error) => {
    console.error(
      "DDInter ingredient mapping check failed:",
      error,
    );
    process.exit(1);
  });