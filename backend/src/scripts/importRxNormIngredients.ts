import "dotenv/config";

import fs from "node:fs";
import path from "node:path";
import mongoose, {
  AnyBulkWriteOperation,
} from "mongoose";

import { connectToDatabase } from "../database.js";
import { RxNormDrugIngredientModel } from "../models/rxNormDrugIngredient.js";

const rxNormDir = path.join(
  process.env.USERPROFILE ?? "",
  "Downloads",
  "RxNorm_full_prescribe_08032026",
  "rrf",
);

const rxNormConsoPath = path.join(
  rxNormDir,
  "RXNCONSO.RRF",
);

const rxNormRelPath = path.join(
  rxNormDir,
  "RXNREL.RRF",
);

const SOURCE_NAME = "RxNorm";
const SOURCE_VERSION = "2026-08-03";

type Concept = {
  cui: string;
  aui: string;
  tty: string;
  name: string;
};

type Relationship = {
  source: string;
  sourceType: string;
  relationship: string;
  target: string;
  targetType: string;
};

function loadRxNormConcepts(): {
  conceptsByCui: Map<string, Concept>;
  conceptsByAui: Map<string, Concept>;
} {
  console.log("Reading RXNCONSO.RRF...");

  const content = fs.readFileSync(
    rxNormConsoPath,
    "utf8",
  );

  const conceptsByCui = new Map<string, Concept>();
  const conceptsByAui = new Map<string, Concept>();

  let lineCount = 0;
  let rxNormCount = 0;
  let ingredientCount = 0;
  let scdCount = 0;

  for (const line of content.split(/\r?\n/)) {
    if (!line) {
      continue;
    }

    lineCount++;

    const fields = line.split("|");

    /*
     * RXNCONSO.RRF
     *
     * [1]  LAT
     * [7]  RXCUI
     * [8]  RXAUI
     * [11] SAB
     * [12] TTY
     * [14] STR
     */

    const cui = fields[7];
    const aui = fields[8];
    const source = fields[11];
    const tty = fields[12];
    const name = fields[14];

    if (
      source !== "RXNORM" ||
      !cui ||
      !aui
    ) {
      continue;
    }

    rxNormCount++;

    const concept: Concept = {
      cui,
      aui,
      tty,
      name,
    };

    /*
     * Keep the first RXNORM record for each CUI.
     *
     * The relationship bridge only needs the RxNorm
     * concept identity, not every synonym.
     */
    if (!conceptsByCui.has(cui)) {
      conceptsByCui.set(cui, concept);
    }

    conceptsByAui.set(aui, concept);

    if (tty === "IN") {
      ingredientCount++;
    }

    if (tty === "SCD") {
      scdCount++;
    }
  }

  console.log(`RXNCONSO lines processed: ${lineCount}`);
  console.log(`RXNORM records: ${rxNormCount}`);
  console.log(`Unique RxNorm CUIs: ${conceptsByCui.size}`);
  console.log(`RxNorm AUIs: ${conceptsByAui.size}`);
  console.log(`Ingredient records: ${ingredientCount}`);
  console.log(`SCD records: ${scdCount}`);

  return {
    conceptsByCui,
    conceptsByAui,
  };
}

function resolveEndpoint(
  identifier: string,
  type: string,
  conceptsByCui: Map<string, Concept>,
  conceptsByAui: Map<string, Concept>,
): Concept | undefined {
  if (type === "CUI") {
    return conceptsByCui.get(identifier);
  }

  if (type === "AUI") {
    return conceptsByAui.get(identifier);
  }

  return undefined;
}

async function importDrugIngredients(): Promise<void> {
  await connectToDatabase();

  if (!fs.existsSync(rxNormConsoPath)) {
    throw new Error(
      `RXNCONSO.RRF not found:\n${rxNormConsoPath}`,
    );
  }

  if (!fs.existsSync(rxNormRelPath)) {
    throw new Error(
      `RXNREL.RRF not found:\n${rxNormRelPath}`,
    );
  }

  const {
    conceptsByCui,
    conceptsByAui,
  } = loadRxNormConcepts();

  console.log("");
  console.log("Reading RXNREL.RRF...");
  console.log("");

  const relContent = fs.readFileSync(
    rxNormRelPath,
    "utf8",
  );

  const mappings = new Map<
    string,
    {
      drugRxNormCui: string;
      ingredientRxNormCui: string;
    }
  >();

  let relationshipCount = 0;
  let ingredientOfCount = 0;
  let resolvedCount = 0;
  let unresolvedCount = 0;
  let scdToIngredientCount = 0;

  for (const line of relContent.split(/\r?\n/)) {
    if (!line) {
      continue;
    }

    const fields = line.split("|");

    /*
     * RXNREL.RRF structure observed in this release:
     *
     * [0]  source identifier
     * [2]  source identifier type
     * [3]  relationship code
     * [4]  target identifier
     * [6]  target identifier type
     * [7]  relationship name
     * [8]  relationship identifier
     * [10] source vocabulary
     */

    const sourceIdentifier = fields[0];
    const sourceType = fields[2];

    const relationshipName = fields[7];

    const targetIdentifier = fields[4];
    const targetType = fields[6];

    const sourceVocabulary = fields[10];

    relationshipCount++;

    if (
      sourceVocabulary !== "RXNORM" ||
      relationshipName !== "ingredient_of"
    ) {
      continue;
    }

    ingredientOfCount++;

    const sourceConcept = resolveEndpoint(
      sourceIdentifier,
      sourceType,
      conceptsByCui,
      conceptsByAui,
    );

    const targetConcept = resolveEndpoint(
      targetIdentifier,
      targetType,
      conceptsByCui,
      conceptsByAui,
    );

    if (!sourceConcept || !targetConcept) {
      unresolvedCount++;
      continue;
    }

    resolvedCount++;

    /*
     * We need to determine which endpoint is the
     * ingredient and which is the drug/product.
     *
     * The safest way is to inspect the TTY of both
     * resolved RxNorm concepts.
     */

    let ingredient: Concept | undefined;
    let drug: Concept | undefined;

    if (sourceConcept.tty === "IN") {
      ingredient = sourceConcept;
    }

    if (targetConcept.tty === "IN") {
      ingredient = targetConcept;
    }

    if (
      sourceConcept.tty === "SCD" ||
      sourceConcept.tty === "SBD" ||
      sourceConcept.tty === "GPCK" ||
      sourceConcept.tty === "BPCK"
    ) {
      drug = sourceConcept;
    }

    if (
      targetConcept.tty === "SCD" ||
      targetConcept.tty === "SBD" ||
      targetConcept.tty === "GPCK" ||
      targetConcept.tty === "BPCK"
    ) {
      drug = targetConcept;
    }

    if (!ingredient || !drug) {
      continue;
    }

    scdToIngredientCount++;

    const key = `${drug.cui}|${ingredient.cui}`;

    mappings.set(key, {
      drugRxNormCui: drug.cui,
      ingredientRxNormCui: ingredient.cui,
    });
  }

  console.log("");
  console.log(
    `RXNREL relationships processed: ${relationshipCount}`,
  );

  console.log(
    `ingredient_of relationships: ${ingredientOfCount}`,
  );

  console.log(
    `Resolved ingredient_of relationships: ${resolvedCount}`,
  );

  console.log(
    `Unresolved ingredient_of relationships: ${unresolvedCount}`,
  );

  console.log(
    `Drug → ingredient mappings detected: ${scdToIngredientCount}`,
  );

  console.log(
    `Unique drug → ingredient mappings: ${mappings.size}`,
  );

  if (mappings.size === 0) {
    console.log("");
    console.log(
      "No drug → ingredient mappings were produced.",
    );
    console.log(
      "No database changes were made.",
    );
    return;
  }

  const operations: AnyBulkWriteOperation[] =
    Array.from(mappings.values()).map(
      (mapping) => ({
        updateOne: {
          filter: {
            drugRxNormCui:
              mapping.drugRxNormCui,

            ingredientRxNormCui:
              mapping.ingredientRxNormCui,
          },

          update: {
            $set: {
              ...mapping,
              sourceName: SOURCE_NAME,
              sourceVersion: SOURCE_VERSION,
              isActive: true,
            },
          },

          upsert: true,
        },
      }),
    );

  console.log("");
  console.log(
    `Writing ${operations.length} mappings to MongoDB...`,
  );

  await RxNormDrugIngredientModel.bulkWrite(
    operations,
    {
      ordered: false,
    },
  );

  console.log("");
  console.log(
    `Imported ${operations.length} RxNorm drug → ingredient mappings.`,
  );
}

void importDrugIngredients()
  .catch((error) => {
    console.error(
      "RxNorm drug → ingredient import failed:",
      error,
    );

    process.exitCode = 1;
  })
  .finally(async () => {
    await mongoose.disconnect();
  });