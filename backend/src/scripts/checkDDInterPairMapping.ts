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

async function checkPairMapping(): Promise<void> {
  await connectToDatabase();

  const interactions = await DDInterInteractionModel.find()
    .select("ddinterIdA drugA ddinterIdB drugB")
    .lean();

  const ingredients = await RxNormIngredientModel.find()
    .select("rxNormCui ingredientName")
    .lean();

  const ingredientMap = new Map<string, string[]>();

  for (const ingredient of ingredients) {
    const normalized = normalizeName(ingredient.ingredientName);

    const existing = ingredientMap.get(normalized) ?? [];

    existing.push(ingredient.rxNormCui);

    ingredientMap.set(normalized, existing);
  }

  let fullyMappedPairs = 0;
  let partiallyMappedPairs = 0;
  let unmappedPairs = 0;
  let ambiguousPairs = 0;

  const ambiguousNames = new Set<string>();

  for (const interaction of interactions) {
    const nameA = normalizeName(interaction.drugA);
    const nameB = normalizeName(interaction.drugB);

    const matchesA = ingredientMap.get(nameA) ?? [];
    const matchesB = ingredientMap.get(nameB) ?? [];

    if (matchesA.length > 1) {
      ambiguousNames.add(interaction.drugA);
    }

    if (matchesB.length > 1) {
      ambiguousNames.add(interaction.drugB);
    }

    if (matchesA.length > 1 || matchesB.length > 1) {
      ambiguousPairs++;
      continue;
    }

    const mappedA = matchesA.length === 1;
    const mappedB = matchesB.length === 1;

    if (mappedA && mappedB) {
      fullyMappedPairs++;
    } else if (mappedA || mappedB) {
      partiallyMappedPairs++;
    } else {
      unmappedPairs++;
    }
  }

  console.log({
    totalDDInterPairs: interactions.length,

    fullyMappedPairs,
    partiallyMappedPairs,
    unmappedPairs,

    ambiguousPairs,
    ambiguousNames: ambiguousNames.size,

    fullyMappedPercentage:
      interactions.length === 0
        ? 0
        : Number(
            ((fullyMappedPairs / interactions.length) * 100).toFixed(2),
          ),

    partiallyMappedPercentage:
      interactions.length === 0
        ? 0
        : Number(
            ((partiallyMappedPairs / interactions.length) * 100).toFixed(2),
          ),

    unmappedPercentage:
      interactions.length === 0
        ? 0
        : Number(
            ((unmappedPairs / interactions.length) * 100).toFixed(2),
          ),
  });

  if (ambiguousNames.size > 0) {
    console.log("\nSample ambiguous DDInter names:");

    for (const name of Array.from(ambiguousNames).slice(0, 30)) {
      console.log(`- ${name}`);
    }
  }

  await DDInterInteractionModel.db.close();
}

void checkPairMapping()
  .then(() => {
    process.exit(0);
  })
  .catch((error) => {
    console.error(
      "DDInter pair mapping check failed:",
      error,
    );
    process.exit(1);
  });