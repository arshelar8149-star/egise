import "dotenv/config";

import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import mongoose from "mongoose";

import { connectToDatabase } from "../database.js";
import {
  KNOWN_COLLISION_IDENTIFIERS,
  loadAuiToCuiDictionaries,
  normalizeRxNormName,
} from "../services/rxNormResolutionService.js";
import {
  RXNORM_SOURCE_NAME,
  RXNORM_SOURCE_VERSION,
  parseRxNormConsoFile,
  resolveRxNormRrfDir,
  type ParsedRxNormConsoData,
  type RxNormConsoConcept,
} from "../services/rxNormRrfBrandService.js";

export type IngredientTargetCollectionName =
  | "rxnormingredients"
  | "rxnormingredients_staging";

export type ImportIngredientsCollectionLike = {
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

export type ImportIngredientsDbLike = {
  collection: (
    name: IngredientTargetCollectionName,
  ) => ImportIngredientsCollectionLike;
};

export type ImportRxNormIngredientCatalogOptions = {
  staging?: boolean;
  collectionName?: string;
  apply?: boolean;
  dryRun?: boolean;
  consoPath?: string;
  sourceVersion?: string;
  dbOverride?: ImportIngredientsDbLike;
  auiToCuiOverride?: Map<string, string>;
  runProductionImporterEnv?: string;
};

export type UnresolvedIngredientEntry = {
  rxNormCui: string;
  rxAui: string;
  ingredientName: string;
  reason: string;
};

export type AmbiguousIngredientEntry = {
  rxNormCui: string;
  rxAui: string;
  ingredientName: string;
  reason: string;
};

export type ImportRxNormIngredientCatalogReport = {
  targetMode: "staging" | "production";
  targetCollection: IngredientTargetCollectionName;
  stagingRequested: boolean;
  applyConfirmed: boolean;
  dryRunOnly: boolean;
  writesExecuted: boolean;
  databaseStageDetected: "stage0_legacy_rxaui" | "stage3_canonical_rxcui";
  sourceVersion: string;
  discoveredActiveInCount: number;
  existingCatalogCount: number;
  matchedExistingCount: number;
  newConceptsToInsertCount: number;
  skippedCount: number;
  skippedExistingCount: number;
  skippedDuplicateCount: number;
  unresolvedCount: number;
  ambiguousCount: number;
  retiredRetainedCount: number;
  projectedCatalogCount: number;
  preservedLegacyRxAuiCount: number;
  remintedAuiExistingCount: number;
  collisionProtectionsVerifiedCount: number;
  actualWritesExecutedCount: number;
  upsertedCount: number;
  modifiedCount: number;
  newConceptsSample: Array<{
    rxNormCui: string;
    rxAui: string;
    ingredientName: string;
    normalizedName: string;
  }>;
  unresolvedSample: UnresolvedIngredientEntry[];
  ambiguousSample: AmbiguousIngredientEntry[];
};

const ALLOWED_INGREDIENT_COLLECTIONS = new Set<IngredientTargetCollectionName>([
  "rxnormingredients",
  "rxnormingredients_staging",
]);

function asCleanString(value: unknown): string {
  return typeof value === "string" ? value.trim() : String(value ?? "").trim();
}

function getDefaultConsoPath(): string {
  return path.join(resolveRxNormRrfDir(), "RXNCONSO.RRF");
}

function resolveEffectiveSourceVersion(override?: string): string {
  return (
    override?.trim() ||
    process.env.RXNORM_SOURCE_VERSION?.trim() ||
    RXNORM_SOURCE_VERSION
  );
}

/**
 * Strictly parses CLI arguments for the active IN ingredient importer.
 * Dry-run is always the default; conflicting flags fail closed.
 */
export function parseImportRxNormIngredientCatalogArgs(argv: string[]): {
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
          "Missing value for --collection. Allowed values: 'rxnormingredients' or 'rxnormingredients_staging'.",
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
          "Empty value for --collection=. Allowed values: 'rxnormingredients' or 'rxnormingredients_staging'.",
        );
      }
      collectionName = val;
      continue;
    }
    throw new Error(
      `Unsupported or ambiguous argument "${arg}". Supported flags: --staging, --apply, --dry-run, --collection <rxnormingredients|rxnormingredients_staging>.`,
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
    !ALLOWED_INGREDIENT_COLLECTIONS.has(
      collectionName as IngredientTargetCollectionName,
    )
  ) {
    throw new Error(
      `Unsupported target collection "${collectionName}". Allowed targets: 'rxnormingredients' or 'rxnormingredients_staging'.`,
    );
  }
  if (staging && collectionName === "rxnormingredients") {
    throw new Error(
      "Conflicting target options: --staging cannot be combined with --collection rxnormingredients.",
    );
  }
  if (production && collectionName === "rxnormingredients_staging") {
    throw new Error(
      "Conflicting target options: --production/--prod cannot be combined with --collection rxnormingredients_staging.",
    );
  }

  return {
    helpRequested,
    staging: staging || collectionName === "rxnormingredients_staging",
    collectionName,
    apply,
    dryRun: dryRun || !apply,
  };
}

/**
 * Resolves and validates target collection and write-confirmation gates.
 * Staging targets ONLY rxnormingredients_staging; production requires both --apply and RUN_PRODUCTION_IMPORTER="true".
 */
export function resolveImportRxNormIngredientCatalogConfig(
  options?: ImportRxNormIngredientCatalogOptions,
): {
  targetMode: "staging" | "production";
  targetCollection: IngredientTargetCollectionName;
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
      !ALLOWED_INGREDIENT_COLLECTIONS.has(
        options.collectionName as IngredientTargetCollectionName,
      )
    ) {
      throw new Error(
        `Unsupported target collection "${options.collectionName}". Allowed targets: 'rxnormingredients' or 'rxnormingredients_staging'.`,
      );
    }
    if (
      options.staging === true &&
      options.collectionName !== "rxnormingredients_staging"
    ) {
      throw new Error(
        `Conflicting target options: staging=true cannot be combined with collectionName="${options.collectionName}".`,
      );
    }
    if (
      options.staging === false &&
      options.collectionName === "rxnormingredients_staging"
    ) {
      throw new Error(
        `Conflicting target options: staging=false cannot be combined with collectionName="rxnormingredients_staging".`,
      );
    }
  }

  const stagingRequested =
    Boolean(options?.staging) ||
    options?.collectionName === "rxnormingredients_staging";
  const targetCollection: IngredientTargetCollectionName = stagingRequested
    ? "rxnormingredients_staging"
    : "rxnormingredients";
  const targetMode = stagingRequested ? "staging" : "production";

  if (stagingRequested && targetCollection !== "rxnormingredients_staging") {
    throw new Error(
      "Safety violation: --staging must target only 'rxnormingredients_staging'.",
    );
  }

  const applyConfirmed = Boolean(options?.apply) && options?.dryRun !== true;
  const dryRunOnly = !applyConfirmed;

  if (applyConfirmed && targetMode === "production") {
    const prodEnv =
      options?.runProductionImporterEnv ?? process.env.RUN_PRODUCTION_IMPORTER;
    if (prodEnv !== "true") {
      throw new Error(
        "Refusing production write to 'rxnormingredients' without RUN_PRODUCTION_IMPORTER=\"true\" in addition to --apply. Pass --staging --apply to update 'rxnormingredients_staging' only, or omit --apply for dry-run.",
      );
    }
  }

  return {
    targetMode,
    targetCollection,
    stagingRequested,
    applyConfirmed,
    dryRunOnly,
  };
}

export function deriveActiveRxNormIngredients(consoPath?: string): {
  conso: ParsedRxNormConsoData;
  activeIngredients: RxNormConsoConcept[];
} {
  const effectiveConsoPath = consoPath ?? getDefaultConsoPath();
  if (!fs.existsSync(effectiveConsoPath)) {
    throw new Error(`RXNCONSO.RRF not found at ${effectiveConsoPath}`);
  }
  const conso = parseRxNormConsoFile(effectiveConsoPath);
  return {
    conso,
    activeIngredients: [...conso.activeInsByCui.values()],
  };
}

function createMongooseIngredientDbAdapter(
  allowedTarget: IngredientTargetCollectionName,
): ImportIngredientsDbLike {
  return {
    collection: (name: IngredientTargetCollectionName) => {
      if (
        !ALLOWED_INGREDIENT_COLLECTIONS.has(name) ||
        name !== allowedTarget
      ) {
        throw new Error(
          `Safety abort: forbidden collection access '${name}' (expected '${allowedTarget}').`,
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
        bulkWrite: (operations, options) =>
          col.bulkWrite(
            operations as mongoose.mongo.AnyBulkWriteOperation<mongoose.mongo.Document>[],
            options,
          ),
      };
    },
  };
}

async function fetchProjectedDocs(
  col: ImportIngredientsCollectionLike,
): Promise<Array<Record<string, unknown>>> {
  const cursor = col.find({});
  if (typeof cursor.project === "function") {
    return cursor
      .project({
        rxNormCui: 1,
        rxAui: 1,
        ingredientName: 1,
        normalizedName: 1,
        sourceName: 1,
        sourceVersion: 1,
        isActive: 1,
      })
      .toArray();
  }
  return cursor.toArray();
}

/**
 * Plans safe, non-destructive insert-only upserts for active RxNorm IN concepts.
 * Preserves existing documents, legacy rxAui values, retired records, sourceVersion/metadata,
 * unique canonical rxNormCui constraints, and all 17 cross-namespace collision protections.
 */
export function planRxNormIngredientCatalogOperations(params: {
  conso: ParsedRxNormConsoData;
  activeIngredients: RxNormConsoConcept[];
  existingDocs: Array<Record<string, unknown>>;
  sourceVersion: string;
  auiToCui: Map<string, string>;
  now?: Date;
}): {
  databaseStageDetected: "stage0_legacy_rxaui" | "stage3_canonical_rxcui";
  operations: Array<Record<string, unknown>>;
  matchedExistingCount: number;
  newConceptsToInsertCount: number;
  skippedCount: number;
  skippedExistingCount: number;
  skippedDuplicateCount: number;
  unresolvedCount: number;
  ambiguousCount: number;
  retiredRetainedCount: number;
  projectedCatalogCount: number;
  preservedLegacyRxAuiCount: number;
  remintedAuiExistingCount: number;
  collisionProtectionsVerifiedCount: number;
  newConceptsSample: Array<{
    rxNormCui: string;
    rxAui: string;
    ingredientName: string;
    normalizedName: string;
  }>;
  unresolvedSample: UnresolvedIngredientEntry[];
  ambiguousSample: AmbiguousIngredientEntry[];
} {
  const now = params.now ?? new Date();
  const knownCollisionSet = new Set<string>(KNOWN_COLLISION_IDENTIFIERS);

  const hasStage3RxAui = params.existingDocs.some(
    (doc) => asCleanString(doc.rxAui).length > 0,
  );
  const databaseStageDetected: "stage0_legacy_rxaui" | "stage3_canonical_rxcui" =
    hasStage3RxAui || params.existingDocs.length === 0
      ? "stage3_canonical_rxcui"
      : "stage0_legacy_rxaui";

  const existingByCui = new Map<string, Record<string, unknown>>();
  const existingDuplicateCuis = new Set<string>();
  const unresolvedList: UnresolvedIngredientEntry[] = [];
  const ambiguousList: AmbiguousIngredientEntry[] = [];

  for (const doc of params.existingDocs) {
    const rawId = asCleanString(doc.rxNormCui);
    if (!rawId) {
      unresolvedList.push({
        rxNormCui: "",
        rxAui: asCleanString(doc.rxAui),
        ingredientName: asCleanString(doc.ingredientName),
        reason: "existing_document_missing_rxNormCui",
      });
      continue;
    }

    let canonicalCui = rawId;
    if (databaseStageDetected === "stage0_legacy_rxaui") {
      const mapped = params.auiToCui.get(rawId);
      if (!mapped) {
        unresolvedList.push({
          rxNormCui: rawId,
          rxAui: rawId,
          ingredientName: asCleanString(doc.ingredientName),
          reason: "stage0_legacy_rxaui_unmapped_in_aui_to_cui",
        });
        continue;
      }
      canonicalCui = mapped;
    }

    if (existingByCui.has(canonicalCui)) {
      existingDuplicateCuis.add(canonicalCui);
    } else {
      existingByCui.set(canonicalCui, doc);
    }
  }

  const incomingCuiSet = new Set<string>();
  const seenCandidateCuis = new Set<string>();
  const operations: Array<Record<string, unknown>> = [];
  const newConceptsPreview: Array<{
    rxNormCui: string;
    rxAui: string;
    ingredientName: string;
    normalizedName: string;
  }> = [];

  let matchedExistingCount = 0;
  let skippedExistingCount = 0;
  let skippedDuplicateCount = existingDuplicateCuis.size;
  let preservedLegacyRxAuiCount = 0;
  let remintedAuiExistingCount = 0;
  let collisionProtectionsVerifiedCount = 0;

  for (const concept of params.activeIngredients) {
    const cui = asCleanString(concept.cui);
    const aui = asCleanString(concept.aui);
    const name = asCleanString(concept.name);
    const normalizedName = normalizeRxNormName(name);

    if (!cui || !aui || !name || !normalizedName) {
      unresolvedList.push({
        rxNormCui: cui,
        rxAui: aui,
        ingredientName: name,
        reason: "missing_required_rxnorm_ingredient_fields",
      });
      continue;
    }

    if (seenCandidateCuis.has(cui)) {
      skippedDuplicateCount++;
      continue;
    }
    seenCandidateCuis.add(cui);
    incomingCuiSet.add(cui);

    const touchesCollisionId =
      knownCollisionSet.has(cui) || knownCollisionSet.has(aui);
    if (touchesCollisionId) {
      collisionProtectionsVerifiedCount++;
    }

    // Enforce TTY=IN and block any non-IN SCD/SBD collision concepts from entering ingredient catalog
    if (
      concept.tty !== "IN" ||
      params.conso.activeScdsByCui.has(cui) ||
      params.conso.activeSbdsByCui.has(cui)
    ) {
      ambiguousList.push({
        rxNormCui: cui,
        rxAui: aui,
        ingredientName: name,
        reason: `non_in_concept_rejected (tty=${concept.tty})`,
      });
      continue;
    }

    // Verify AUI -> CUI dictionary consistency
    const mappedFromAui = params.auiToCui.get(aui);
    if (mappedFromAui && mappedFromAui !== cui) {
      ambiguousList.push({
        rxNormCui: cui,
        rxAui: aui,
        ingredientName: name,
        reason: `rxAui '${aui}' maps to '${mappedFromAui}', conflicting with IN CUI '${cui}'`,
      });
      continue;
    }

    const existingDoc = existingByCui.get(cui);
    if (existingDoc) {
      // Detect cross-namespace corruption where a single Stage 3 doc holds rxNormCui === rxAui for a collision ID
      const existingAui = asCleanString(existingDoc.rxAui);
      if (
        knownCollisionSet.has(cui) &&
        existingAui === cui &&
        databaseStageDetected === "stage3_canonical_rxcui"
      ) {
        ambiguousList.push({
          rxNormCui: cui,
          rxAui: aui,
          ingredientName: name,
          reason: `existing collision document shares identical rxNormCui and rxAui '${cui}'`,
        });
        continue;
      }

      matchedExistingCount++;
      skippedExistingCount++;
      if (existingAui) {
        preservedLegacyRxAuiCount++;
        if (existingAui !== aui) {
          remintedAuiExistingCount++;
        }
      }
      continue;
    }

    newConceptsPreview.push({
      rxNormCui: cui,
      rxAui: aui,
      ingredientName: name,
      normalizedName,
    });

    // Safe insert-only upsert preserving unique rxNormCui and avoiding any overwrites
    operations.push({
      updateOne: {
        filter: { rxNormCui: cui },
        update: {
          $setOnInsert: {
            rxNormCui: cui,
            rxAui: aui,
            ingredientName: name,
            normalizedName,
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

  // Count retired concepts in existing catalog that are retained untouched
  let retiredRetainedCount = 0;
  for (const canonicalCui of existingByCui.keys()) {
    if (!incomingCuiSet.has(canonicalCui)) {
      retiredRetainedCount++;
    }
  }

  const newConceptsToInsertCount = operations.length;
  const unresolvedCount = unresolvedList.length;
  const ambiguousCount = ambiguousList.length;
  const skippedCount =
    skippedExistingCount +
    skippedDuplicateCount +
    unresolvedCount +
    ambiguousCount;

  return {
    databaseStageDetected,
    operations,
    matchedExistingCount,
    newConceptsToInsertCount,
    skippedCount,
    skippedExistingCount,
    skippedDuplicateCount,
    unresolvedCount,
    ambiguousCount,
    retiredRetainedCount,
    projectedCatalogCount: params.existingDocs.length + newConceptsToInsertCount,
    preservedLegacyRxAuiCount,
    remintedAuiExistingCount,
    collisionProtectionsVerifiedCount,
    newConceptsSample: newConceptsPreview.slice(0, 20),
    unresolvedSample: unresolvedList.slice(0, 20),
    ambiguousSample: ambiguousList.slice(0, 20),
  };
}

/**
 * Executes or dry-runs active RxNorm IN ingredient catalog imports with strict staging isolation,
 * mandatory --apply confirmation, non-destructive preservation, and comprehensive reconciliation reporting.
 */
export async function importRxNormIngredientCatalog(
  options?: ImportRxNormIngredientCatalogOptions,
): Promise<ImportRxNormIngredientCatalogReport> {
  const { targetMode, targetCollection, stagingRequested, applyConfirmed, dryRunOnly } =
    resolveImportRxNormIngredientCatalogConfig(options);
  const sourceVersion = resolveEffectiveSourceVersion(options?.sourceVersion);

  const { conso, activeIngredients } = deriveActiveRxNormIngredients(
    options?.consoPath,
  );
  if (activeIngredients.length === 0) {
    throw new Error(
      "No active RxNorm IN concepts found in RXNCONSO.RRF; refusing operation.",
    );
  }

  const { auiToCui } = loadAuiToCuiDictionaries(options?.auiToCuiOverride);

  let db: ImportIngredientsDbLike;
  if (options?.dbOverride) {
    db = options.dbOverride;
  } else {
    await connectToDatabase();
    db = createMongooseIngredientDbAdapter(targetCollection);
  }

  const col = db.collection(targetCollection);
  const existingDocs = await fetchProjectedDocs(col);

  const plan = planRxNormIngredientCatalogOperations({
    conso,
    activeIngredients,
    existingDocs,
    sourceVersion,
    auiToCui,
  });

  if (applyConfirmed && plan.databaseStageDetected === "stage0_legacy_rxaui") {
    throw new Error(
      `Safety abort: target collection '${targetCollection}' holds un-canonicalized Stage 0 RxAUI identifiers. Run stageRxNormMigration.ts before applying December active IN imports.`,
    );
  }

  if (stagingRequested && targetCollection !== "rxnormingredients_staging") {
    throw new Error(
      "Safety abort: staging execution must exclusively target 'rxnormingredients_staging'.",
    );
  }

  let actualWritesExecutedCount = 0;
  let upsertedCount = 0;
  let modifiedCount = 0;
  let writesExecuted = false;

  if (!dryRunOnly && plan.operations.length > 0) {
    const result = (await col.bulkWrite(plan.operations, {
      ordered: false,
    })) as { upsertedCount?: number; modifiedCount?: number } | undefined;

    upsertedCount = Number(result?.upsertedCount ?? plan.operations.length);
    modifiedCount = Number(result?.modifiedCount ?? 0);
    actualWritesExecutedCount = plan.operations.length;
    writesExecuted = true;
  }

  return {
    targetMode,
    targetCollection,
    stagingRequested,
    applyConfirmed,
    dryRunOnly,
    writesExecuted,
    databaseStageDetected: plan.databaseStageDetected,
    sourceVersion,
    discoveredActiveInCount: activeIngredients.length,
    existingCatalogCount: existingDocs.length,
    matchedExistingCount: plan.matchedExistingCount,
    newConceptsToInsertCount: plan.newConceptsToInsertCount,
    skippedCount: plan.skippedCount,
    skippedExistingCount: plan.skippedExistingCount,
    skippedDuplicateCount: plan.skippedDuplicateCount,
    unresolvedCount: plan.unresolvedCount,
    ambiguousCount: plan.ambiguousCount,
    retiredRetainedCount: plan.retiredRetainedCount,
    projectedCatalogCount: plan.projectedCatalogCount,
    preservedLegacyRxAuiCount: plan.preservedLegacyRxAuiCount,
    remintedAuiExistingCount: plan.remintedAuiExistingCount,
    collisionProtectionsVerifiedCount: plan.collisionProtectionsVerifiedCount,
    actualWritesExecutedCount,
    upsertedCount,
    modifiedCount,
    newConceptsSample: plan.newConceptsSample,
    unresolvedSample: plan.unresolvedSample,
    ambiguousSample: plan.ambiguousSample,
  };
}

function printHelp(): void {
  console.info(`
RxNorm Active Ingredient (IN) Importer (Task 3H Staging-Safe Edition)
======================================================================
Usage:
  npx tsx src/scripts/importRxNormIngredientCatalog.ts [OPTIONS]

Options:
  --staging                 Target ONLY 'rxnormingredients_staging'.
  --dry-run                 Inspect and reconcile without database writes (DEFAULT).
  --apply                   Explicit confirmation required for any database write.
  --collection <name>       Explicit target ('rxnormingredients' or 'rxnormingredients_staging').
  --production | --prod     Explicit production intent (refused with --staging; requires --apply + RUN_PRODUCTION_IMPORTER="true").
  -h, --help                Show help.
`);
}

const isDirectExecution =
  Boolean(process.argv[1]) &&
  pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;

if (isDirectExecution) {
  let cliArgs: ReturnType<typeof parseImportRxNormIngredientCatalogArgs>;
  try {
    cliArgs = parseImportRxNormIngredientCatalogArgs(process.argv.slice(2));
  } catch (error) {
    console.error("Invalid importRxNormIngredientCatalog CLI options:", error);
    process.exit(1);
  }

  if (cliArgs.helpRequested) {
    printHelp();
    process.exit(0);
  }

  void importRxNormIngredientCatalog({
    staging: cliArgs.staging,
    collectionName: cliArgs.collectionName,
    apply: cliArgs.apply,
    dryRun: cliArgs.dryRun,
  })
    .then((report) => {
      console.info(
        `\n=== RXNORM ACTIVE INGREDIENT (IN) IMPORTER (${report.dryRunOnly ? "DRY RUN" : "APPLIED"}) ===`,
      );
      console.info(JSON.stringify(report, null, 2));
    })
    .catch((error) => {
      console.error("RxNorm active IN import failed:", error);
      process.exitCode = 1;
    })
    .finally(async () => {
      if (mongoose.connection.readyState !== 0) {
        await mongoose.disconnect();
      }
    });
}
