import "dotenv/config";

import fs from "node:fs";
import path from "node:path";
import mongoose, { AnyBulkWriteOperation } from "mongoose";

import { connectToDatabase } from "../database.js";
import { DrugModel } from "../models/drug.js";
import { RxNormDrugIngredientModel } from "../models/rxNormDrugIngredient.js";
import { RxNormIngredientModel } from "../models/rxNormIngredient.js";

const rxNormDir = path.join(
  process.env.USERPROFILE ?? "",
  "Downloads",
  "RxNorm_full_prescribe_08032026",
  "rrf",
);
const rxNormConsoPath = path.join(rxNormDir, "RXNCONSO.RRF");
const rxNormRelPath = path.join(rxNormDir, "RXNREL.RRF");
const SOURCE_NAME = "RxNorm";
const SOURCE_VERSION = "2026-08-03";

type Concept = {
  cui: string;
  rxNormCui: string;
  aui: string;
  tty: string;
  name: string;
};

type Relationship = {
  source: string;
  sourceType: string;
  name: string;
  target: string;
  targetType: string;
};

type Mapping = {
  drugRxNormCui: string;
  drugRxAui?: string;
  ingredientRxNormCui: string;
  ingredientRxAui?: string;
  drugName: string;
  ingredientName: string;
};

function loadRxNormConcepts(): {
  conceptsByCui: Map<string, Concept>;
  conceptsByAui: Map<string, Concept>;
  conceptsByRxNormCui: Map<string, Concept>;
} {
  const conceptsByCui = new Map<string, Concept>();
  const conceptsByAui = new Map<string, Concept>();
  const conceptsByRxNormCui = new Map<string, Concept>();

  for (const line of fs.readFileSync(rxNormConsoPath, "utf8").split(/\r?\n/)) {
    if (!line) continue;
    const fields = line.split("|");
    // In RXNCONSO.RRF, canonical RXCUI is at [0] and RXAUI is at [7].
    const cui = fields[0];
    const aui = fields[7];
    const source = fields[11];
    const tty = fields[12];
    const name = fields[14];
    const suppress = fields[16];
    if (source !== "RXNORM" || !cui || !aui || !tty || suppress === "O" || suppress === "Y") continue;

    const concept: Concept = { cui, rxNormCui: cui, aui, tty, name };
    if (!conceptsByCui.has(cui)) conceptsByCui.set(cui, concept);
    conceptsByAui.set(aui, concept);
    if (!conceptsByRxNormCui.has(cui)) {
      conceptsByRxNormCui.set(cui, concept);
    }
  }

  return { conceptsByCui, conceptsByAui, conceptsByRxNormCui };
}

function resolveEndpoint(
  identifier: string,
  type: string,
  conceptsByCui: Map<string, Concept>,
  conceptsByAui: Map<string, Concept>,
): Concept | undefined {
  if (type === "CUI") return conceptsByCui.get(identifier);
  if (type === "AUI") return conceptsByAui.get(identifier);
  return undefined;
}

function buildMappings(
  conceptsByCui: Map<string, Concept>,
  conceptsByAui: Map<string, Concept>,
): Map<string, Mapping> {
  const relationships: Relationship[] = [];
  const content = fs.readFileSync(rxNormRelPath, "utf8");

  for (const line of content.split(/\r?\n/)) {
    if (!line) continue;
    const fields = line.split("|");
    if (fields[10] !== "RXNORM") continue;
    // Route endpoints by STYPE: AUI uses fields[1]/fields[5], CUI uses fields[0]/fields[4]
    const sourceId = fields[2] === "AUI" ? fields[1] : fields[0];
    const targetId = fields[6] === "AUI" ? fields[5] : fields[4];
    relationships.push({
      source: sourceId,
      sourceType: fields[2],
      name: fields[7],
      target: targetId,
      targetType: fields[6],
    });
  }

  const endpointConcept = (id: string, type: string) =>
    resolveEndpoint(id, type, conceptsByCui, conceptsByAui);
  const mappings = new Map<string, Mapping>();
  const addMapping = (drug: Concept, ingredient: Concept) => {
    if (!["SCD", "SBD"].includes(drug.tty) || ingredient.tty !== "IN") return;
    const key = `${drug.cui}|${ingredient.cui}`;
    mappings.set(key, {
      drugRxNormCui: drug.cui,
      drugRxAui: drug.aui,
      ingredientRxNormCui: ingredient.cui,
      ingredientRxAui: ingredient.aui,
      drugName: drug.name,
      ingredientName: ingredient.name,
    });
  };

  // Resolve product-to-component edges independent of relationship direction.
  const productToComponents = new Map<string, Set<string>>();
  for (const rel of relationships) {
    if (rel.name !== "consists_of") continue;
    const left = endpointConcept(rel.source, rel.sourceType);
    const right = endpointConcept(rel.target, rel.targetType);
    if (!left || !right) continue;
    const pairs: [Concept, Concept][] = [[left, right], [right, left]];
    for (const [product, component] of pairs) {
      if (!["SCD", "SBD"].includes(product.tty) || !["SCDC", "SBDC"].includes(component.tty)) continue;
      const components = productToComponents.get(product.cui) ?? new Set<string>();
      components.add(component.cui);
      productToComponents.set(product.cui, components);
    }
  }

  // A component's ingredient may be expressed as has_ingredient, ingredient_of,
  // has_active_ingredient, or active_ingredient_of; infer direction from TTY.
  const componentIngredients = new Map<string, Set<string>>();
  const ingredientRelations = new Set([
    "has_ingredient",
    "ingredient_of",
    "has_active_ingredient",
    "active_ingredient_of",
  ]);
  for (const rel of relationships) {
    if (!ingredientRelations.has(rel.name)) continue;
    const left = endpointConcept(rel.source, rel.sourceType);
    const right = endpointConcept(rel.target, rel.targetType);
    if (!left || !right) continue;
    const pairs: [Concept, Concept][] = [[left, right], [right, left]];
    for (const [component, ingredient] of pairs) {
      if (!["SCDC", "SBDC", "SCD", "SBD"].includes(component.tty) || ingredient.tty !== "IN") continue;
      const ingredients = componentIngredients.get(component.cui) ?? new Set<string>();
      ingredients.add(ingredient.cui);
      componentIngredients.set(component.cui, ingredients);
    }
  }

  const concepts = [...conceptsByCui.values()];
  for (const drug of concepts) {
    if (!["SCD", "SBD"].includes(drug.tty)) continue;
    const componentCuis = productToComponents.get(drug.cui) ?? new Set<string>();
    // Some releases represent an ingredient edge directly on the product.
    componentCuis.add(drug.cui);
    for (const componentCui of componentCuis) {
      const ingredientCuis = componentIngredients.get(componentCui) ?? new Set<string>();
      for (const ingredientCui of ingredientCuis) {
        const ingredient = conceptsByCui.get(ingredientCui);
        if (ingredient) addMapping(drug, ingredient);
      }
    }
  }

  return mappings;
}

async function importDrugIngredients(): Promise<void> {
  if (!fs.existsSync(rxNormConsoPath) || !fs.existsSync(rxNormRelPath)) {
    throw new Error(`RxNorm RXNCONSO.RRF or RXNREL.RRF missing in ${rxNormDir}`);
  }

  const { conceptsByCui, conceptsByAui } = loadRxNormConcepts();
  const mappings = buildMappings(conceptsByCui, conceptsByAui);
  if (mappings.size === 0) throw new Error("No RxNorm drug-to-ingredient mappings found; refusing database write.");

  await connectToDatabase();
  const before = await RxNormDrugIngredientModel.countDocuments({ isActive: true });
  const drugs = await DrugModel.find().select("rxNormCui displayName").lean();
  const ingredients = await RxNormIngredientModel.find().select("rxNormCui ingredientName").lean();
  const drugNames = new Map(drugs.map((drug) => [drug.rxNormCui, drug.displayName]));
  const ingredientNames = new Map(ingredients.map((ingredient) => [ingredient.rxNormCui, ingredient.ingredientName]));

  const operations: AnyBulkWriteOperation[] = [...mappings.values()].map((mapping) => ({
    updateOne: {
      filter: {
        drugRxNormCui: mapping.drugRxNormCui,
        ingredientRxNormCui: mapping.ingredientRxNormCui,
      },
      // Existing containment records and their metadata remain untouched.
      update: {
        $setOnInsert: {
          ...mapping,
          drugName: drugNames.get(mapping.drugRxNormCui) ?? mapping.drugName,
          ingredientName: ingredientNames.get(mapping.ingredientRxNormCui) ?? mapping.ingredientName,
          mappingMethod: "rxnorm_relationship",
          sourceName: SOURCE_NAME,
          sourceVersion: SOURCE_VERSION,
          isActive: true,
        },
      },
      upsert: true,
    },
  }));

  console.log(`RxNorm relationship mappings derived: ${mappings.size}`);
  console.log(`Active mappings before import: ${before}`);
  const result = await RxNormDrugIngredientModel.bulkWrite(operations, {
    ordered: false,
    timestamps: false,
  });
  const after = await RxNormDrugIngredientModel.countDocuments({ isActive: true });
  console.log(`Upserts attempted: ${operations.length}`);
  console.log(`Inserted: ${result.upsertedCount}; modified: ${result.modifiedCount}`);
  console.log(`Active mappings after import: ${after}`);
}

// NOTE: Do not invoke automatically against production.
if (process.env.RUN_PRODUCTION_IMPORTER === "true") {
  void importDrugIngredients()
    .catch((error) => {
      console.error("RxNorm drug → ingredient import failed:", error);
      process.exitCode = 1;
    })
    .finally(async () => {
      await mongoose.disconnect();
    });
}
