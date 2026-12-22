import "dotenv/config";

import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import mongoose from "mongoose";

import { connectToDatabase } from "../database.js";
import {
  KNOWN_COLLISION_IDENTIFIERS,
  loadAuiToCuiDictionaries,
} from "../services/rxNormResolutionService.js";
import {
  RXNORM_SOURCE_NAME,
  RXNORM_SOURCE_VERSION,
  deriveDrugIngredientMappings,
  parseRxNormConsoFile,
  parseRxNormRelFile,
  resolveRxNormRrfDir,
  type DerivedDrugIngredientMapping,
  type ParsedRxNormConsoData,
} from "../services/rxNormRrfBrandService.js";

export type ImportDrugsCollectionName = "drugs" | "drugs_staging";
export type ImportIngredientsCollectionName =
  | "rxnormingredients"
  | "rxnormingredients_staging";
export type ImportBridgeCollectionName =
  | "rxnormdrugingredients"
  | "rxnormdrugingredients_staging";

export type AnyBridgeTargetCollectionName =
  | ImportDrugsCollectionName
  | ImportIngredientsCollectionName
  | ImportBridgeCollectionName;

export type ImportBridgeTargetSet = {
  mode: "staging" | "production";
  drugsCollection: ImportDrugsCollectionName;
  ingredientsCollection: ImportIngredientsCollectionName;
  bridgeCollection: ImportBridgeCollectionName;
};

export type ImportBridgeCollectionLike = {
  find: (filter?: Record<string, unknown>) => {
    project?: (proj: Record<string, unknown>) => {
      toArray: () => Promise<Array<Record<string, unknown>>>;
    };
    toArray: () => Promise<Array<Record<string, unknown>>>;
  };
  bulkWrite: (
    operations: Array<Record<string, unknown>>,
    options?: { ordered?: boolean },
  ) => Promise<{ upsertedCount?: number; modifiedCount?: number } | unknown>;
};

export type ImportBridgeDbLike = {
  collection: (name: AnyBridgeTargetCollectionName) => ImportBridgeCollectionLike;
};

export type ImportRxNormIngredientsOptions = {
  staging?: boolean;
  collectionName?: string;
  apply?: boolean;
  dryRun?: boolean;
  consoPath?: string;
  relPath?: string;
  sourceVersion?: string;
  dbOverride?: ImportBridgeDbLike;
  auiToCuiOverride?: Map<string, string>;
  runProductionImporterEnv?: string;
};

export type UnresolvedMappingSample = {
  drugRxNormCui: string;
  drugRxAui: string;
  ingredientRxNormCui: string;
  ingredientRxAui: string;
  drugTty: "SCD" | "SBD";
  drugName: string;
  ingredientName: string;
  reason: "missing_drug" | "missing_ingredient" | "missing_drug_and_ingredient";
};

export type AmbiguousMappingSample = {
  drugRxNormCui: string;
  drugRxAui: string;
  ingredientRxNormCui: string;
  ingredientRxAui: string;
  drugTty: "SCD" | "SBD";
  drugName: string;
  ingredientName: string;
  reason: string;
};

export type ImportDrugIngredientsReport = {
  targetMode: "staging" | "production";
  targetCollection: ImportBridgeCollectionName;
  sourceDrugsCollection: ImportDrugsCollectionName;
  sourceIngredientsCollection: ImportIngredientsCollectionName;
  stagingRequested: boolean;
  applyConfirmed: boolean;
  dryRunOnly: boolean;
  writesExecuted: boolean;
  databaseStageDetected: "stage0_legacy_rxaui" | "stage3_canonical_rxcui";
  sourceVersion: string;
  totalMappingsDiscovered: number;
  derivedUniqueScdConcepts: number;
  derivedUniqueSbdConcepts: number;
  derivedScdMappingsCount: number;
  derivedSbdMappingsCount: number;
  ttyCollisionsResolvedCount: number;
  existingMappingsCount: number;
  newMappingsToInsertCount: number;
  skippedMappingsCount: number;
  skippedExistingCount: number;
  skippedDuplicateCount: number;
  unresolvedMappingsCount: number;
  unresolvedMissingDrugCount: number;
  unresolvedMissingIngredientCount: number;
  ambiguousMappingsCount: number;
  preservedLegacyAuiCount: number;
  remintedAuiExistingCount: number;
  actualWritesExecutedCount: number;
  upsertedCount: number;
  modifiedCount: number;
  collisionProtectionsVerifiedCount: number;
  existingUniqueSbdConcepts: number;
  missingSbdConceptsCount: number;
  unresolvedSample: UnresolvedMappingSample[];
  ambiguousSample: AmbiguousMappingSample[];
  recoveredMissingSbdSample: Array<{
    drugRxNormCui: string;
    drugRxAui: string;
    drugName: string;
    ingredients: string[];
  }>;
};

const ALLOWED_BRIDGE_COLLECTIONS = new Set<ImportBridgeCollectionName>([
  "rxnormdrugingredients",
  "rxnormdrugingredients_staging",
]);

const STAGING_TARGET_SET: ImportBridgeTargetSet = {
  mode: "staging",
  drugsCollection: "drugs_staging",
  ingredientsCollection: "rxnormingredients_staging",
  bridgeCollection: "rxnormdrugingredients_staging",
};

const PRODUCTION_TARGET_SET: ImportBridgeTargetSet = {
  mode: "production",
  drugsCollection: "drugs",
  ingredientsCollection: "rxnormingredients",
  bridgeCollection: "rxnormdrugingredients",
};

function asCleanString(value: unknown): string {
  return typeof value === "string" ? value.trim() : String(value ?? "").trim();
}

function getDefaultRrfPaths(): { consoPath: string; relPath: string } {
  const dir = resolveRxNormRrfDir();
  return {
    consoPath: path.join(dir, "RXNCONSO.RRF"),
    relPath: path.join(dir, "RXNREL.RRF"),
  };
}

function resolveEffectiveSourceVersion(override?: string): string {
  return (
    override?.trim() ||
    process.env.RXNORM_SOURCE_VERSION?.trim() ||
    RXNORM_SOURCE_VERSION
  );
}

/**
 * Strictly parses CLI arguments for drug->ingredient imports.
 * Rejects conflicting target/mode arguments and keeps dry-run as the default.
 */
export function parseImportRxNormIngredientsArgs(argv: string[]): {
  helpRequested: boolean;
  staging: boolean;
  collectionName?: string;
  apply: boolean;
  dryRun: boolean;
} {
  let helpRequested = false;
  let staging = false;
  let production = false;
  let apply = false;
  let dryRun = false;
  let collectionName: string | undefined;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i] ?? "";
    if (arg === "-h" || arg === "--help") {
      helpRequested = true;
      continue;
    }
    if (arg === "--staging") {
      staging = true;
      continue;
    }
    if (arg === "--production" || arg === "--prod") {
      production = true;
      continue;
    }
    if (arg === "--apply") {
      apply = true;
      continue;
    }
    if (arg === "--dry-run") {
      dryRun = true;
      continue;
    }
    if (arg === "--collection") {
      const next = argv[i + 1];
      if (!next || next.startsWith("-")) {
        throw new Error(
          "Missing value for --collection. Allowed values: 'rxnormdrugingredients' or 'rxnormdrugingredients_staging'.",
        );
      }
      collectionName = next.trim();
      i++;
      continue;
    }
    if (arg.startsWith("--collection=")) {
      const val = arg.slice("--collection=".length).trim();
      if (!val) {
        throw new Error(
          "Empty value for --collection=. Allowed values: 'rxnormdrugingredients' or 'rxnormdrugingredients_staging'.",
        );
      }
      collectionName = val;
      continue;
    }
    throw new Error(
      `Unsupported or ambiguous argument "${arg}". Supported flags: --staging, --apply, --dry-run, --collection <rxnormdrugingredients|rxnormdrugingredients_staging>.`,
    );
  }

  if (apply && dryRun) {
    throw new Error(
      "Conflicting mode flags: --apply cannot be combined with --dry-run.",
    );
  }
  if (staging && production) {
    throw new Error(
      "Conflicting target flags: --staging cannot be combined with --production/--prod.",
    );
  }
  if (
    collectionName !== undefined &&
    !ALLOWED_BRIDGE_COLLECTIONS.has(collectionName as ImportBridgeCollectionName)
  ) {
    throw new Error(
      `Unsupported target collection "${collectionName}". Allowed targets: 'rxnormdrugingredients' or 'rxnormdrugingredients_staging'.`,
    );
  }
  if (staging && collectionName === "rxnormdrugingredients") {
    throw new Error(
      "Conflicting target options: --staging cannot be combined with --collection rxnormdrugingredients.",
    );
  }
  if (production && collectionName === "rxnormdrugingredients_staging") {
    throw new Error(
      "Conflicting target options: --production/--prod cannot be combined with --collection rxnormdrugingredients_staging.",
    );
  }

  return {
    helpRequested,
    staging: staging || collectionName === "rxnormdrugingredients_staging",
    collectionName,
    apply,
    dryRun: dryRun || !apply,
  };
}

/**
 * Resolves and enforces target collections and write gates.
 * Staging reads drugs_staging/rxnormingredients_staging and writes only rxnormdrugingredients_staging.
 * Production writes require both --apply and RUN_PRODUCTION_IMPORTER="true".
 */
export function resolveImportRxNormIngredientsConfig(
  options?: ImportRxNormIngredientsOptions,
): {
  targets: ImportBridgeTargetSet;
  stagingRequested: boolean;
  applyConfirmed: boolean;
  dryRunOnly: boolean;
} {
  if (options?.dryRun === true && options?.apply === true) {
    throw new Error(
      "Conflicting mode options: dryRun=true cannot be combined with apply=true.",
    );
  }
  if (options?.dryRun === false && options?.apply !== true) {
    throw new Error(
      "Database writes require explicit apply=true (--apply confirmation). Setting dryRun=false alone is refused.",
    );
  }

  if (options?.collectionName !== undefined) {
    if (
      !ALLOWED_BRIDGE_COLLECTIONS.has(
        options.collectionName as ImportBridgeCollectionName,
      )
    ) {
      throw new Error(
        `Unsupported target collection "${options.collectionName}". Allowed targets: 'rxnormdrugingredients' or 'rxnormdrugingredients_staging'.`,
      );
    }
    if (
      options.staging === true &&
      options.collectionName !== "rxnormdrugingredients_staging"
    ) {
      throw new Error(
        `Conflicting target options: staging=true cannot be combined with collectionName="${options.collectionName}".`,
      );
    }
    if (
      options.staging === false &&
      options.collectionName === "rxnormdrugingredients_staging"
    ) {
      throw new Error(
        `Conflicting target options: staging=false cannot be combined with collectionName="rxnormdrugingredients_staging".`,
      );
    }
  }

  const stagingRequested =
    Boolean(options?.staging) ||
    options?.collectionName === "rxnormdrugingredients_staging";
  const targets = stagingRequested ? STAGING_TARGET_SET : PRODUCTION_TARGET_SET;

  if (
    stagingRequested &&
    (!targets.drugsCollection.endsWith("_staging") ||
      !targets.ingredientsCollection.endsWith("_staging") ||
      !targets.bridgeCollection.endsWith("_staging"))
  ) {
    throw new Error(
      "Safety violation: staging mode must read and write exclusively *_staging collections.",
    );
  }

  const applyConfirmed = Boolean(options?.apply) && options?.dryRun !== true;
  const dryRunOnly = !applyConfirmed;

  if (applyConfirmed && targets.mode === "production") {
    const prodEnv =
      options?.runProductionImporterEnv ?? process.env.RUN_PRODUCTION_IMPORTER;
    if (prodEnv !== "true") {
      throw new Error(
        "Refusing production write to 'rxnormdrugingredients' without RUN_PRODUCTION_IMPORTER=\"true\" in addition to --apply. Pass --staging --apply to update 'rxnormdrugingredients_staging' only, or omit --apply for dry-run.",
      );
    }
  }

  return {
    targets,
    stagingRequested,
    applyConfirmed,
    dryRunOnly,
  };
}

export function deriveAllRxNormDrugIngredientMappings(
  consoPath?: string,
  relPath?: string,
) {
  const defaults = getDefaultRrfPaths();
  const effectiveConsoPath = consoPath ?? defaults.consoPath;
  const effectiveRelPath = relPath ?? defaults.relPath;
  if (!fs.existsSync(effectiveConsoPath) || !fs.existsSync(effectiveRelPath)) {
    throw new Error(
      `RxNorm RXNCONSO.RRF or RXNREL.RRF missing in ${path.dirname(effectiveConsoPath)}`,
    );
  }
  const conso = parseRxNormConsoFile(effectiveConsoPath);
  const rels = parseRxNormRelFile(effectiveRelPath);
  const derived = deriveDrugIngredientMappings(conso, rels);
  return {
    conso,
    rels,
    ...derived,
  };
}

async function fetchProjectedDocs(
  col: ImportBridgeCollectionLike,
  filter: Record<string, unknown>,
  projection: Record<string, unknown>,
): Promise<Array<Record<string, unknown>>> {
  const cursor = col.find(filter);
  if (typeof cursor.project === "function") {
    return cursor.project(projection).toArray();
  }
  return cursor.toArray();
}

function createMongooseBridgeDbAdapter(
  allowedTargets: ImportBridgeTargetSet,
): ImportBridgeDbLike {
  const allowedSet = new Set<AnyBridgeTargetCollectionName>([
    allowedTargets.drugsCollection,
    allowedTargets.ingredientsCollection,
    allowedTargets.bridgeCollection,
  ]);
  const writeSet = new Set<AnyBridgeTargetCollectionName>([
    allowedTargets.bridgeCollection,
  ]);

  return {
    collection: (name: AnyBridgeTargetCollectionName) => {
      if (!allowedSet.has(name)) {
        throw new Error(
          `Safety abort: forbidden collection access '${name}' for ${allowedTargets.mode} mode.`,
        );
      }
      const db = mongoose.connection.db;
      if (!db) {
        throw new Error("MongoDB connection handle unavailable.");
      }
      const col = db.collection(name);
      return {
        find: (filter = {}) => ({
          project: (proj) => ({
            toArray: () =>
              col.find(filter).project(proj).toArray() as Promise<
                Array<Record<string, unknown>>
              >,
          }),
          toArray: () =>
            col.find(filter).toArray() as Promise<
              Array<Record<string, unknown>>
            >,
        }),
        bulkWrite: (operations, options) => {
          if (!writeSet.has(name)) {
            throw new Error(
              `Safety abort: write prohibited on read-only source collection '${name}'.`,
            );
          }
          return col.bulkWrite(
            operations as mongoose.mongo.AnyBulkWriteOperation<mongoose.mongo.Document>[],
            options,
          );
        },
      };
    },
  };
}

/**
 * Plans safe, non-destructive bridge upserts from derived Dec 2026 mappings against
 * target drugs, ingredients, and bridge collections. Preserves existing legacy AUIs,
 * prevents duplicate canonical pairs, blocks Stage-0 corruption, and skips unresolved
 * or ambiguous collision records instead of creating orphan foreign keys.
 */
export function planRxNormDrugIngredientOperations(params: {
  conso: ParsedRxNormConsoData;
  mappings: Map<string, DerivedDrugIngredientMapping>;
  drugDocs: Array<Record<string, unknown>>;
  ingredientDocs: Array<Record<string, unknown>>;
  existingBridgeDocs: Array<Record<string, unknown>>;
  sourceVersion: string;
  auiToCui: Map<string, string>;
  now?: Date;
}): {
  databaseStageDetected: "stage0_legacy_rxaui" | "stage3_canonical_rxcui";
  operations: Array<Record<string, unknown>>;
  existingMappingsCount: number;
  newMappingsToInsertCount: number;
  skippedMappingsCount: number;
  skippedExistingCount: number;
  skippedDuplicateCount: number;
  unresolvedMappingsCount: number;
  unresolvedMissingDrugCount: number;
  unresolvedMissingIngredientCount: number;
  ambiguousMappingsCount: number;
  preservedLegacyAuiCount: number;
  remintedAuiExistingCount: number;
  collisionProtectionsVerifiedCount: number;
  existingUniqueSbdConcepts: number;
  missingSbdConceptsCount: number;
  unresolvedSample: UnresolvedMappingSample[];
  ambiguousSample: AmbiguousMappingSample[];
  recoveredMissingSbdSample: Array<{
    drugRxNormCui: string;
    drugRxAui: string;
    drugName: string;
    ingredients: string[];
  }>;
} {
  const now = params.now ?? new Date();
  const knownCollisionSet = new Set<string>(KNOWN_COLLISION_IDENTIFIERS);

  const hasStage3BridgeAui = params.existingBridgeDocs.some(
    (doc) => asCleanString(doc.drugRxAui).length > 0,
  );
  const hasStage3DrugAui = params.drugDocs.some(
    (doc) => asCleanString(doc.rxAui).length > 0,
  );
  const hasStage3IngAui = params.ingredientDocs.some(
    (doc) => asCleanString(doc.rxAui).length > 0,
  );
  const hasAnyNonEmptyExisting =
    params.existingBridgeDocs.length > 0 ||
    params.drugDocs.length > 0 ||
    params.ingredientDocs.length > 0;

  const databaseStageDetected: "stage0_legacy_rxaui" | "stage3_canonical_rxcui" =
    hasStage3BridgeAui || hasStage3DrugAui || hasStage3IngAui || !hasAnyNonEmptyExisting
      ? "stage3_canonical_rxcui"
      : "stage0_legacy_rxaui";

  const drugByCui = new Map<string, Record<string, unknown>>();
  for (const doc of params.drugDocs) {
    const rawId = asCleanString(doc.rxNormCui);
    if (!rawId) continue;
    const key =
      databaseStageDetected === "stage3_canonical_rxcui"
        ? rawId
        : (params.auiToCui.get(rawId) ?? rawId);
    if (!drugByCui.has(key)) {
      drugByCui.set(key, doc);
    }
  }

  const ingByCui = new Map<string, Record<string, unknown>>();
  for (const doc of params.ingredientDocs) {
    const rawId = asCleanString(doc.rxNormCui);
    if (!rawId) continue;
    const key =
      databaseStageDetected === "stage3_canonical_rxcui"
        ? rawId
        : (params.auiToCui.get(rawId) ?? rawId);
    if (!ingByCui.has(key)) {
      ingByCui.set(key, doc);
    }
  }

  const existingAllPairMap = new Map<string, Record<string, unknown>>();
  const existingPairDuplicates = new Set<string>();
  const existingSbdDrugIds = new Set<string>();

  for (const doc of params.existingBridgeDocs) {
    const rawDrugId = asCleanString(doc.drugRxNormCui);
    const rawIngId = asCleanString(doc.ingredientRxNormCui);
    if (!rawDrugId || !rawIngId) continue;

    const canonicalDrugId =
      databaseStageDetected === "stage3_canonical_rxcui" || asCleanString(doc.drugRxAui)
        ? rawDrugId
        : (params.auiToCui.get(rawDrugId) ?? rawDrugId);
    const canonicalIngId =
      databaseStageDetected === "stage3_canonical_rxcui" || asCleanString(doc.ingredientRxAui)
        ? rawIngId
        : (params.auiToCui.get(rawIngId) ?? rawIngId);

    const pairKey = `${canonicalDrugId}|${canonicalIngId}`;
    if (existingAllPairMap.has(pairKey)) {
      existingPairDuplicates.add(pairKey);
    } else {
      existingAllPairMap.set(pairKey, doc);
    }

    if (params.conso.activeSbdsByCui.has(canonicalDrugId)) {
      existingSbdDrugIds.add(canonicalDrugId);
    }
  }

  const seenCandidatePairs = new Set<string>();
  const operations: Array<Record<string, unknown>> = [];
  const unresolvedList: UnresolvedMappingSample[] = [];
  const ambiguousList: AmbiguousMappingSample[] = [];
  const missingSbdMap = new Map<
    string,
    { drugRxNormCui: string; drugRxAui: string; drugName: string; ingredients: string[] }
  >();

  let existingMappingsCount = 0;
  let skippedExistingCount = 0;
  let skippedDuplicateCount = existingPairDuplicates.size;
  let unresolvedMissingDrugCount = 0;
  let unresolvedMissingIngredientCount = 0;
  let preservedLegacyAuiCount = 0;
  let remintedAuiExistingCount = 0;
  let collisionProtectionsVerifiedCount = 0;

  for (const mapping of params.mappings.values()) {
    const canonicalPairKey = `${mapping.drugRxNormCui}|${mapping.ingredientRxNormCui}`;
    if (seenCandidatePairs.has(canonicalPairKey)) {
      skippedDuplicateCount++;
      continue;
    }
    seenCandidatePairs.add(canonicalPairKey);

    const isCollisionDrugOrAui =
      knownCollisionSet.has(mapping.drugRxNormCui) ||
      knownCollisionSet.has(mapping.drugRxAui) ||
      knownCollisionSet.has(mapping.ingredientRxNormCui) ||
      knownCollisionSet.has(mapping.ingredientRxAui);
    if (isCollisionDrugOrAui) {
      collisionProtectionsVerifiedCount++;
    }

    // 1. Validate AUI -> CUI dictionary consistency to detect namespace swaps/ambiguities
    const mappedDrugCuiFromAui = mapping.drugRxAui
      ? params.auiToCui.get(mapping.drugRxAui)
      : undefined;
    if (mappedDrugCuiFromAui && mappedDrugCuiFromAui !== mapping.drugRxNormCui) {
      ambiguousList.push({
        drugRxNormCui: mapping.drugRxNormCui,
        drugRxAui: mapping.drugRxAui,
        ingredientRxNormCui: mapping.ingredientRxNormCui,
        ingredientRxAui: mapping.ingredientRxAui,
        drugTty: mapping.drugTty,
        drugName: mapping.drugName,
        ingredientName: mapping.ingredientName,
        reason: `drugRxAui '${mapping.drugRxAui}' maps to '${mappedDrugCuiFromAui}', conflicting with '${mapping.drugRxNormCui}'`,
      });
      continue;
    }

    const mappedIngCuiFromAui = mapping.ingredientRxAui
      ? params.auiToCui.get(mapping.ingredientRxAui)
      : undefined;
    if (mappedIngCuiFromAui && mappedIngCuiFromAui !== mapping.ingredientRxNormCui) {
      ambiguousList.push({
        drugRxNormCui: mapping.drugRxNormCui,
        drugRxAui: mapping.drugRxAui,
        ingredientRxNormCui: mapping.ingredientRxNormCui,
        ingredientRxAui: mapping.ingredientRxAui,
        drugTty: mapping.drugTty,
        drugName: mapping.drugName,
        ingredientName: mapping.ingredientName,
        reason: `ingredientRxAui '${mapping.ingredientRxAui}' maps to '${mappedIngCuiFromAui}', conflicting with '${mapping.ingredientRxNormCui}'`,
      });
      continue;
    }

    // 2. Verify registered collisions never collapse across namespaces in catalog docs
    const catalogDrugDoc = drugByCui.get(mapping.drugRxNormCui);
    if (
      mapping.drugTty === "SBD" &&
      knownCollisionSet.has(mapping.drugRxNormCui) &&
      catalogDrugDoc &&
      databaseStageDetected === "stage3_canonical_rxcui"
    ) {
      ambiguousList.push({
        drugRxNormCui: mapping.drugRxNormCui,
        drugRxAui: mapping.drugRxAui,
        ingredientRxNormCui: mapping.ingredientRxNormCui,
        ingredientRxAui: mapping.ingredientRxAui,
        drugTty: mapping.drugTty,
        drugName: mapping.drugName,
        ingredientName: mapping.ingredientName,
        reason: `SBD collision CUI '${mapping.drugRxNormCui}' unexpectedly present in drugs collection rxNormCui`,
      });
      continue;
    }

    const catalogIngDoc = ingByCui.get(mapping.ingredientRxNormCui);
    if (
      (catalogDrugDoc &&
        knownCollisionSet.has(mapping.drugRxNormCui) &&
        asCleanString(catalogDrugDoc.rxAui) === mapping.drugRxNormCui) ||
      (catalogIngDoc &&
        knownCollisionSet.has(mapping.ingredientRxNormCui) &&
        asCleanString(catalogIngDoc.rxAui) === mapping.ingredientRxNormCui)
    ) {
      ambiguousList.push({
        drugRxNormCui: mapping.drugRxNormCui,
        drugRxAui: mapping.drugRxAui,
        ingredientRxNormCui: mapping.ingredientRxNormCui,
        ingredientRxAui: mapping.ingredientRxAui,
        drugTty: mapping.drugTty,
        drugName: mapping.drugName,
        ingredientName: mapping.ingredientName,
        reason: `Cross-namespace collision detected inside target catalog document where rxNormCui === rxAui`,
      });
      continue;
    }

    // 3. Preserve existing mappings and legacy drugRxAui/ingredientRxAui without overwriting
    const existingDoc = existingAllPairMap.get(canonicalPairKey);
    if (existingDoc) {
      existingMappingsCount++;
      skippedExistingCount++;
      const existingDrugAui = asCleanString(existingDoc.drugRxAui);
      const existingIngAui = asCleanString(existingDoc.ingredientRxAui);
      if (existingDrugAui || existingIngAui) {
        preservedLegacyAuiCount++;
        if (
          (existingDrugAui && existingDrugAui !== mapping.drugRxAui) ||
          (existingIngAui && existingIngAui !== mapping.ingredientRxAui)
        ) {
          remintedAuiExistingCount++;
        }
      }
      continue;
    }

    // Track missing SBD breakdown sample cleanly for dry-run & operator diagnostics
    if (mapping.drugTty === "SBD" && !existingSbdDrugIds.has(mapping.drugRxNormCui)) {
      const existingMissing = missingSbdMap.get(mapping.drugRxNormCui) ?? {
        drugRxNormCui: mapping.drugRxNormCui,
        drugRxAui: mapping.drugRxAui,
        drugName: mapping.drugName,
        ingredients: [],
      };
      if (!existingMissing.ingredients.includes(mapping.ingredientName)) {
        existingMissing.ingredients.push(mapping.ingredientName);
      }
      missingSbdMap.set(mapping.drugRxNormCui, existingMissing);
    }

    // 4. Referential integrity check against target drugs & ingredients collections
    const hasResolvedIngredient = Boolean(
      catalogIngDoc && catalogIngDoc.isActive !== false,
    );
    const hasResolvedDrug =
      mapping.drugTty === "SBD"
        ? Boolean(params.conso.activeSbdsByCui.has(mapping.drugRxNormCui))
        : Boolean(catalogDrugDoc && catalogDrugDoc.isActive !== false);

    if (!hasResolvedDrug || !hasResolvedIngredient) {
      if (!hasResolvedDrug) unresolvedMissingDrugCount++;
      if (!hasResolvedIngredient) unresolvedMissingIngredientCount++;
      unresolvedList.push({
        drugRxNormCui: mapping.drugRxNormCui,
        drugRxAui: mapping.drugRxAui,
        ingredientRxNormCui: mapping.ingredientRxNormCui,
        ingredientRxAui: mapping.ingredientRxAui,
        drugTty: mapping.drugTty,
        drugName: mapping.drugName,
        ingredientName: mapping.ingredientName,
        reason:
          !hasResolvedDrug && !hasResolvedIngredient
            ? "missing_drug_and_ingredient"
            : !hasResolvedDrug
              ? "missing_drug"
              : "missing_ingredient",
      });
      continue;
    }

    // 5. Safe insert-only upsert preserving unique (drugRxNormCui, ingredientRxNormCui)
    operations.push({
      updateOne: {
        filter: {
          drugRxNormCui: mapping.drugRxNormCui,
          ingredientRxNormCui: mapping.ingredientRxNormCui,
        },
        update: {
          $setOnInsert: {
            drugRxNormCui: mapping.drugRxNormCui,
            drugRxAui: mapping.drugRxAui,
            ingredientRxNormCui: mapping.ingredientRxNormCui,
            ingredientRxAui: mapping.ingredientRxAui,
            drugName: asCleanString(catalogDrugDoc?.displayName) || mapping.drugName,
            ingredientName:
              asCleanString(catalogIngDoc?.ingredientName) ||
              mapping.ingredientName,
            mappingMethod: "rxnorm_relationship",
            sourceName: RXNORM_SOURCE_NAME,
            sourceVersion: params.sourceVersion,
            isActive: true,
            createdAt: now,
            updatedAt: now,
          },
        },
        upsert: true,
      },
    });
  }

  const unresolvedMappingsCount = unresolvedList.length;
  const ambiguousMappingsCount = ambiguousList.length;
  const skippedMappingsCount =
    skippedExistingCount +
    skippedDuplicateCount +
    unresolvedMappingsCount +
    ambiguousMappingsCount;

  return {
    databaseStageDetected,
    operations,
    existingMappingsCount,
    newMappingsToInsertCount: operations.length,
    skippedMappingsCount,
    skippedExistingCount,
    skippedDuplicateCount,
    unresolvedMappingsCount,
    unresolvedMissingDrugCount,
    unresolvedMissingIngredientCount,
    ambiguousMappingsCount,
    preservedLegacyAuiCount,
    remintedAuiExistingCount,
    collisionProtectionsVerifiedCount,
    existingUniqueSbdConcepts: existingSbdDrugIds.size,
    missingSbdConceptsCount: missingSbdMap.size,
    unresolvedSample: unresolvedList.slice(0, 20),
    ambiguousSample: ambiguousList.slice(0, 20),
    recoveredMissingSbdSample: [...missingSbdMap.values()].slice(0, 20),
  };
}

/**
 * Executes or dry-runs RxNorm drug-to-ingredient bridge imports with strict staging isolation,
 * mandatory --apply confirmation, non-destructive preservation, and comprehensive reporting.
 */
export async function importDrugIngredients(
  options?: ImportRxNormIngredientsOptions,
): Promise<ImportDrugIngredientsReport> {
  const { targets, stagingRequested, applyConfirmed, dryRunOnly } =
    resolveImportRxNormIngredientsConfig(options);
  const sourceVersion = resolveEffectiveSourceVersion(options?.sourceVersion);

  const {
    conso,
    mappings,
    uniqueScdConcepts,
    uniqueSbdConcepts,
    scdMappingsCount,
    sbdMappingsCount,
  } = deriveAllRxNormDrugIngredientMappings(options?.consoPath, options?.relPath);

  if (mappings.size === 0) {
    throw new Error(
      "No RxNorm drug-to-ingredient mappings found; refusing operation.",
    );
  }

  const { auiToCui } = loadAuiToCuiDictionaries(options?.auiToCuiOverride);

  let db: ImportBridgeDbLike;
  if (options?.dbOverride) {
    db = options.dbOverride;
  } else {
    await connectToDatabase();
    db = createMongooseBridgeDbAdapter(targets);
  }

  const drugsCol = db.collection(targets.drugsCollection);
  const ingredientsCol = db.collection(targets.ingredientsCollection);
  const bridgeCol = db.collection(targets.bridgeCollection);

  const [drugDocs, ingredientDocs, existingBridgeDocs] = await Promise.all([
    fetchProjectedDocs(
      drugsCol,
      {},
      { rxNormCui: 1, rxAui: 1, displayName: 1, isActive: 1 },
    ),
    fetchProjectedDocs(
      ingredientsCol,
      {},
      { rxNormCui: 1, rxAui: 1, ingredientName: 1, isActive: 1 },
    ),
    fetchProjectedDocs(
      bridgeCol,
      {},
      {
        drugRxNormCui: 1,
        drugRxAui: 1,
        ingredientRxNormCui: 1,
        ingredientRxAui: 1,
        drugName: 1,
        ingredientName: 1,
        mappingMethod: 1,
        sourceVersion: 1,
        isActive: 1,
      },
    ),
  ]);

  const plan = planRxNormDrugIngredientOperations({
    conso,
    mappings,
    drugDocs,
    ingredientDocs,
    existingBridgeDocs,
    sourceVersion,
    auiToCui,
  });

  if (applyConfirmed && plan.databaseStageDetected === "stage0_legacy_rxaui") {
    throw new Error(
      `Safety abort: target collections (${targets.drugsCollection}, ${targets.ingredientsCollection}, ${targets.bridgeCollection}) appear to hold un-canonicalized Stage 0 RxAUI identifiers. Run stageRxNormMigration.ts before applying canonical December mappings.`,
    );
  }

  if (stagingRequested) {
    if (
      targets.drugsCollection !== "drugs_staging" ||
      targets.ingredientsCollection !== "rxnormingredients_staging" ||
      targets.bridgeCollection !== "rxnormdrugingredients_staging"
    ) {
      throw new Error(
        "Safety abort: staging execution must exclusively target *_staging collections.",
      );
    }
  }

  let actualWritesExecutedCount = 0;
  let upsertedCount = 0;
  let modifiedCount = 0;
  let writesExecuted = false;

  if (!dryRunOnly && plan.operations.length > 0) {
    const result = (await bridgeCol.bulkWrite(plan.operations, {
      ordered: false,
    })) as { upsertedCount?: number; modifiedCount?: number } | undefined;

    upsertedCount = Number(result?.upsertedCount ?? plan.operations.length);
    modifiedCount = Number(result?.modifiedCount ?? 0);
    actualWritesExecutedCount = plan.operations.length;
    writesExecuted = true;
  }

  return {
    targetMode: targets.mode,
    targetCollection: targets.bridgeCollection,
    sourceDrugsCollection: targets.drugsCollection,
    sourceIngredientsCollection: targets.ingredientsCollection,
    stagingRequested,
    applyConfirmed,
    dryRunOnly,
    writesExecuted,
    databaseStageDetected: plan.databaseStageDetected,
    sourceVersion,
    totalMappingsDiscovered: mappings.size,
    derivedUniqueScdConcepts: uniqueScdConcepts,
    derivedUniqueSbdConcepts: uniqueSbdConcepts,
    derivedScdMappingsCount: scdMappingsCount,
    derivedSbdMappingsCount: sbdMappingsCount,
    ttyCollisionsResolvedCount: conso.ttyCollisionsResolvedCount,
    existingMappingsCount: plan.existingMappingsCount,
    newMappingsToInsertCount: plan.newMappingsToInsertCount,
    skippedMappingsCount: plan.skippedMappingsCount,
    skippedExistingCount: plan.skippedExistingCount,
    skippedDuplicateCount: plan.skippedDuplicateCount,
    unresolvedMappingsCount: plan.unresolvedMappingsCount,
    unresolvedMissingDrugCount: plan.unresolvedMissingDrugCount,
    unresolvedMissingIngredientCount: plan.unresolvedMissingIngredientCount,
    ambiguousMappingsCount: plan.ambiguousMappingsCount,
    preservedLegacyAuiCount: plan.preservedLegacyAuiCount,
    remintedAuiExistingCount: plan.remintedAuiExistingCount,
    actualWritesExecutedCount,
    upsertedCount,
    modifiedCount,
    collisionProtectionsVerifiedCount: plan.collisionProtectionsVerifiedCount,
    existingUniqueSbdConcepts: plan.existingUniqueSbdConcepts,
    missingSbdConceptsCount: plan.missingSbdConceptsCount,
    unresolvedSample: plan.unresolvedSample,
    ambiguousSample: plan.ambiguousSample,
    recoveredMissingSbdSample: plan.recoveredMissingSbdSample,
  };
}

/**
 * Backwards-compatible dry-run helper delegating strictly to non-writing dry-run execution.
 */
export async function dryRunImportDrugIngredients(
  options?: Omit<ImportRxNormIngredientsOptions, "apply" | "dryRun">,
): Promise<ImportDrugIngredientsReport> {
  return importDrugIngredients({
    ...options,
    apply: false,
    dryRun: true,
  });
}

function printHelp(): void {
  console.info(`
RxNorm Drug-to-Ingredient Bridge Importer (Task 3G Staging-Safe Edition)
========================================================================
Usage:
  npx tsx src/scripts/importRxNormIngredients.ts [OPTIONS]

Options:
  --staging                 Read drugs_staging & rxnormingredients_staging; write ONLY rxnormdrugingredients_staging.
  --dry-run                 Inspect and report diff/safety summary without writing (DEFAULT).
  --apply                   Explicit confirmation required for any database write.
  --collection <name>       Explicit target ('rxnormdrugingredients' or 'rxnormdrugingredients_staging').
  --production | --prod     Explicit production intent (refused with --staging; requires --apply + RUN_PRODUCTION_IMPORTER="true").
  -h, --help                Show help.
`);
}

const isDirectExecution =
  Boolean(process.argv[1]) &&
  pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;

if (isDirectExecution) {
  let cliArgs: ReturnType<typeof parseImportRxNormIngredientsArgs>;
  try {
    cliArgs = parseImportRxNormIngredientsArgs(process.argv.slice(2));
  } catch (error) {
    console.error("Invalid importRxNormIngredients CLI options:", error);
    process.exit(1);
  }

  if (cliArgs.helpRequested) {
    printHelp();
    process.exit(0);
  }

  void importDrugIngredients({
    staging: cliArgs.staging,
    collectionName: cliArgs.collectionName,
    apply: cliArgs.apply,
    dryRun: cliArgs.dryRun,
  })
    .then((report) => {
      console.info(
        `\n=== RXNORM DRUG->INGREDIENT IMPORTER (${report.dryRunOnly ? "DRY RUN" : "APPLIED"}) ===`,
      );
      console.info(JSON.stringify(report, null, 2));
    })
    .catch((error) => {
      console.error("RxNorm drug -> ingredient import failed:", error);
      process.exitCode = 1;
    })
    .finally(async () => {
      if (mongoose.connection.readyState !== 0) {
        await mongoose.disconnect();
      }
    });
}
