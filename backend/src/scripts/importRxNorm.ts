import "dotenv/config";
import path from "node:path";
import { pathToFileURL } from "node:url";
import mongoose from "mongoose";
import { connectToDatabase } from "../database.js";
import { parseRxNormConcept } from "../utils/rxNormParser.js";
import {
  KNOWN_COLLISION_IDENTIFIERS,
  loadAuiToCuiDictionaries,
  normalizeRxNormName,
} from "../services/rxNormResolutionService.js";
import {
  RXNORM_SOURCE_NAME,
  RXNORM_SOURCE_VERSION,
  deriveValidatedSbdToScdBrands,
  parseRxNormConsoFile,
  parseRxNormRelFile,
  resolveRxNormRrfDir,
  type BrandProductEntry,
  type ParsedRxNormConsoData,
} from "../services/rxNormRrfBrandService.js";

export type ImportRxNormTargetCollection = "drugs" | "drugs_staging";

export type RxNormSourceIdentifier = {
  sourceName: string;
  identifier: string;
  sourceVersion?: string;
  sourceUrl?: string;
};

export type RxNormSourceMetadataEntry = {
  sourceName: string;
  sourceVersion?: string;
  retrievedAt: Date;
  sourceLastUpdatedAt?: Date;
};

export type RxNormDrug = {
  displayName: string;
  normalizedName: string;
  genericName: string;
  brandNames: string[];
  brandProducts: BrandProductEntry[];
  rxNormCui: string;
  rxAui?: string;
  dosageForm?: string;
  route?: string;
  strength?: string;
  sourceIdentifiers: RxNormSourceIdentifier[];
  sourceMetadata: RxNormSourceMetadataEntry[];
};

export type ImportRxNormCollectionLike = {
  find: (filter?: Record<string, unknown>) => {
    toArray: () => Promise<Array<Record<string, unknown>>>;
  };
  bulkWrite: (
    operations: Array<Record<string, unknown>>,
    options?: { ordered?: boolean },
  ) => Promise<unknown>;
};

export type ImportRxNormDbLike = {
  collection: (name: ImportRxNormTargetCollection) => ImportRxNormCollectionLike;
};

export type ImportRxNormOptions = {
  staging?: boolean;
  collectionName?: string;
  apply?: boolean;
  dryRun?: boolean;
  consoPath?: string;
  relPath?: string;
  sourceVersion?: string;
  dbOverride?: ImportRxNormDbLike;
  auiToCuiOverride?: Map<string, string>;
  runProductionImporterEnv?: string;
  skipDatabaseReadInDryRun?: boolean;
};

export type RemintedAuiReportEntry = {
  rxNormCui: string;
  preservedLegacyRxAui: string;
  incomingDecRxAui: string;
};

export type ImportRxNormReport = {
  targetCollection: ImportRxNormTargetCollection;
  stagingRequested: boolean;
  applyConfirmed: boolean;
  dryRunOnly: boolean;
  writesExecuted: boolean;
  sourceVersion: string;
  derivedActiveScds: number;
  scdsWithBrandsCount: number;
  existingCatalogCount: number | null;
  toUpdateCount: number;
  toInsertCount: number;
  retiredExistingCount: number;
  preservedLegacyRxAuiCount: number;
  remintedAuiEntries: RemintedAuiReportEntry[];
  collisionProtectionsVerifiedCount: number;
};

export type ResolvedImportRxNormConfig = {
  targetCollection: ImportRxNormTargetCollection;
  stagingRequested: boolean;
  applyConfirmed: boolean;
  dryRunOnly: boolean;
};

const ALLOWED_TARGET_COLLECTIONS = new Set<ImportRxNormTargetCollection>([
  "drugs",
  "drugs_staging",
]);

function asCleanString(value: unknown): string {
  return typeof value === "string" ? value.trim() : String(value ?? "").trim();
}

function resolveEffectiveSourceVersion(override?: string): string {
  return (
    override?.trim() ||
    process.env.RXNORM_SOURCE_VERSION?.trim() ||
    RXNORM_SOURCE_VERSION
  );
}

function getDefaultRrfPaths(): { consoPath: string; relPath: string } {
  const dir = resolveRxNormRrfDir();
  return {
    consoPath: path.join(dir, "RXNCONSO.RRF"),
    relPath: path.join(dir, "RXNREL.RRF"),
  };
}

/**
 * Parses CLI flags strictly so conflicting targets or modes fail closed instead of
 * risking accidental production writes. Dry-run is always the default unless --apply is passed.
 */
export function parseImportRxNormArgs(argv: string[]): {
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
          "Missing value for --collection. Allowed values: 'drugs' or 'drugs_staging'.",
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
          "Empty value for --collection=. Allowed values: 'drugs' or 'drugs_staging'.",
        );
      }
      collectionName = val;
      continue;
    }
    throw new Error(
      `Unsupported or ambiguous argument "${arg}". Supported flags: --staging, --apply, --dry-run, --collection <drugs|drugs_staging>.`,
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
    !ALLOWED_TARGET_COLLECTIONS.has(collectionName as ImportRxNormTargetCollection)
  ) {
    throw new Error(
      `Unsupported target collection "${collectionName}". Allowed targets: 'drugs' or 'drugs_staging'.`,
    );
  }
  if (staging && collectionName === "drugs") {
    throw new Error(
      "Conflicting target options: --staging cannot be combined with --collection drugs.",
    );
  }
  if (production && collectionName === "drugs_staging") {
    throw new Error(
      "Conflicting target options: --production/--prod cannot be combined with --collection drugs_staging.",
    );
  }

  return {
    helpRequested,
    staging: staging || collectionName === "drugs_staging",
    collectionName,
    apply,
    dryRun: dryRun || !apply,
  };
}

/**
 * Resolves and validates programmatic/CLI options into a strict target collection
 * and write policy. Production writes require both --apply and RUN_PRODUCTION_IMPORTER="true".
 */
export function resolveImportRxNormExecutionConfig(
  options?: ImportRxNormOptions,
): ResolvedImportRxNormConfig {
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
      !ALLOWED_TARGET_COLLECTIONS.has(
        options.collectionName as ImportRxNormTargetCollection,
      )
    ) {
      throw new Error(
        `Unsupported target collection "${options.collectionName}". Allowed targets: 'drugs' or 'drugs_staging'.`,
      );
    }
    if (options.staging === true && options.collectionName !== "drugs_staging") {
      throw new Error(
        `Conflicting target options: staging=true cannot be combined with collectionName="${options.collectionName}".`,
      );
    }
    if (options.staging === false && options.collectionName === "drugs_staging") {
      throw new Error(
        `Conflicting target options: staging=false cannot be combined with collectionName="drugs_staging".`,
      );
    }
  }

  const stagingRequested =
    Boolean(options?.staging) || options?.collectionName === "drugs_staging";
  const targetCollection: ImportRxNormTargetCollection = stagingRequested
    ? "drugs_staging"
    : ((options?.collectionName as ImportRxNormTargetCollection | undefined) ??
      "drugs");

  if (stagingRequested && targetCollection !== "drugs_staging") {
    throw new Error(
      `Safety violation: --staging must target only 'drugs_staging', got '${targetCollection}'.`,
    );
  }

  const applyConfirmed = Boolean(options?.apply) && options?.dryRun !== true;
  const dryRunOnly = !applyConfirmed;

  if (applyConfirmed && targetCollection === "drugs") {
    const prodEnv =
      options?.runProductionImporterEnv ?? process.env.RUN_PRODUCTION_IMPORTER;
    if (prodEnv !== "true") {
      throw new Error(
        "Refusing production write to 'drugs' without RUN_PRODUCTION_IMPORTER=\"true\" in addition to --apply. Pass --staging --apply to update 'drugs_staging' only, or omit --apply for dry-run.",
      );
    }
  }

  return {
    targetCollection,
    stagingRequested,
    applyConfirmed,
    dryRunOnly,
  };
}

/**
 * Ensures derived SCD concepts never contain branded SBDs or base IN concepts that share
 * cross-namespace collision IDs.
 */
function assertNoNonScdCollisionLeakage(conso: ParsedRxNormConsoData): void {
  const knownCollisionSet = new Set<string>(KNOWN_COLLISION_IDENTIFIERS);
  for (const scd of conso.activeScdsByCui.values()) {
    if (scd.tty !== "SCD") {
      throw new Error(
        `Collision/type guard: derived concept '${scd.cui}' has unexpected TTY '${scd.tty}' instead of SCD.`,
      );
    }
    if (
      conso.activeSbdsByCui.has(scd.cui) ||
      conso.activeInsByCui.has(scd.cui)
    ) {
      throw new Error(
        `Collision/type guard: non-SCD concept '${scd.cui}' leaked into active SCD set.`,
      );
    }
    if (knownCollisionSet.has(scd.cui) && conso.activeSbdsByCui.has(scd.cui)) {
      throw new Error(
        `Collision guard: registered SBD collision ID '${scd.cui}' must never be imported into top-level drugs.`,
      );
    }
  }
}

export function prepareRxNormScdDrugs(
  consoPath?: string,
  relPath?: string,
  sourceVersionOverride?: string,
): {
  drugs: RxNormDrug[];
  brandSummary: ReturnType<typeof deriveValidatedSbdToScdBrands>;
  conso: ParsedRxNormConsoData;
  sourceVersion: string;
} {
  const defaults = getDefaultRrfPaths();
  const effectiveConsoPath = consoPath ?? defaults.consoPath;
  const effectiveRelPath = relPath ?? defaults.relPath;
  const effectiveSourceVersion = resolveEffectiveSourceVersion(
    sourceVersionOverride,
  );

  const conso = parseRxNormConsoFile(effectiveConsoPath);
  assertNoNonScdCollisionLeakage(conso);
  const rels = parseRxNormRelFile(effectiveRelPath);
  const catalogScdCuis = new Set(conso.activeScdsByCui.keys());
  const brandSummary = deriveValidatedSbdToScdBrands(
    conso,
    rels,
    catalogScdCuis,
  );

  const drugs: RxNormDrug[] = [];
  for (const scd of conso.activeScdsByCui.values()) {
    const parsed = parseRxNormConcept(scd.name);
    const linkedBrandGroup = brandSummary.linksByScdCui.get(scd.cui);

    drugs.push({
      displayName: scd.name,
      normalizedName: scd.name.toLowerCase().trim(),
      genericName: scd.name,
      brandNames: linkedBrandGroup?.brandNames ?? [],
      brandProducts: linkedBrandGroup?.brandProducts ?? [],
      rxNormCui: scd.cui,
      rxAui: scd.aui,
      dosageForm: parsed.dosageForm,
      route: parsed.route,
      strength: parsed.strength,
      sourceIdentifiers: [
        {
          sourceName: RXNORM_SOURCE_NAME,
          identifier: scd.cui,
          sourceVersion: effectiveSourceVersion,
        },
        {
          sourceName: "RxNorm_RXAUI",
          identifier: scd.aui,
          sourceVersion: effectiveSourceVersion,
        },
      ],
      sourceMetadata: [
        {
          sourceName: RXNORM_SOURCE_NAME,
          sourceVersion: effectiveSourceVersion,
          retrievedAt: new Date(),
        },
      ],
    });
  }

  return { drugs, brandSummary, conso, sourceVersion: effectiveSourceVersion };
}

function mergeSourceIdentifiersForUpdate(params: {
  existing: unknown;
  canonicalCui: string;
  preservedLegacyRxAui?: string;
  incomingDecRxAui?: string;
  sourceVersion: string;
}): RxNormSourceIdentifier[] {
  const existingEntries = Array.isArray(params.existing)
    ? (params.existing as Array<Record<string, unknown>>)
    : [];

  let existingRxNormUrl: string | undefined;
  let existingLegacyAuiEntry: RxNormSourceIdentifier | undefined;
  let existingIncomingAuiEntry: RxNormSourceIdentifier | undefined;
  const preservedOthers: RxNormSourceIdentifier[] = [];

  for (const entry of existingEntries) {
    const sourceName = asCleanString(entry?.sourceName);
    const identifier = asCleanString(entry?.identifier);
    if (!sourceName || !identifier) continue;

    const record: RxNormSourceIdentifier = {
      sourceName,
      identifier,
      ...(asCleanString(entry?.sourceVersion)
        ? { sourceVersion: asCleanString(entry.sourceVersion) }
        : {}),
      ...(asCleanString(entry?.sourceUrl)
        ? { sourceUrl: asCleanString(entry.sourceUrl) }
        : {}),
    };

    if (sourceName === RXNORM_SOURCE_NAME && identifier === params.canonicalCui) {
      existingRxNormUrl = record.sourceUrl;
      continue;
    }
    if (
      sourceName === "RxNorm_RXAUI" &&
      params.preservedLegacyRxAui &&
      identifier === params.preservedLegacyRxAui
    ) {
      existingLegacyAuiEntry = record;
      continue;
    }
    if (
      sourceName === "RxNorm_RXAUI" &&
      params.incomingDecRxAui &&
      identifier === params.incomingDecRxAui
    ) {
      existingIncomingAuiEntry = record;
      continue;
    }
    preservedOthers.push(record);
  }

  const merged: RxNormSourceIdentifier[] = [
    ...preservedOthers,
    {
      sourceName: RXNORM_SOURCE_NAME,
      identifier: params.canonicalCui,
      sourceVersion: params.sourceVersion,
      ...(existingRxNormUrl ? { sourceUrl: existingRxNormUrl } : {}),
    },
  ];

  // If the incoming AUI was re-minted, preserve the original RxNorm_RXAUI entry
  // alongside the new December RxNorm_RXAUI entry so both AUIs remain traceable.
  if (
    params.preservedLegacyRxAui &&
    params.incomingDecRxAui &&
    params.preservedLegacyRxAui !== params.incomingDecRxAui
  ) {
    merged.push({
      sourceName: "RxNorm_RXAUI",
      identifier: params.preservedLegacyRxAui,
      sourceVersion:
        existingLegacyAuiEntry?.sourceVersion ?? params.sourceVersion,
      ...(existingLegacyAuiEntry?.sourceUrl
        ? { sourceUrl: existingLegacyAuiEntry.sourceUrl }
        : {}),
    });
    merged.push({
      sourceName: "RxNorm_RXAUI",
      identifier: params.incomingDecRxAui,
      sourceVersion: params.sourceVersion,
      ...(existingIncomingAuiEntry?.sourceUrl
        ? { sourceUrl: existingIncomingAuiEntry.sourceUrl }
        : {}),
    });
  } else {
    const effectiveAui = params.incomingDecRxAui || params.preservedLegacyRxAui;
    if (effectiveAui) {
      const priorUrl =
        existingIncomingAuiEntry?.sourceUrl ??
        existingLegacyAuiEntry?.sourceUrl;
      merged.push({
        sourceName: "RxNorm_RXAUI",
        identifier: effectiveAui,
        sourceVersion: params.sourceVersion,
        ...(priorUrl ? { sourceUrl: priorUrl } : {}),
      });
    }
  }

  return merged;
}

function mergeSourceMetadataForUpdate(params: {
  existing: unknown;
  sourceVersion: string;
  now: Date;
}): RxNormSourceMetadataEntry[] {
  const existingEntries = Array.isArray(params.existing)
    ? (params.existing as Array<Record<string, unknown>>)
    : [];

  const preservedOthers: RxNormSourceMetadataEntry[] = [];
  let priorRxMeta: Record<string, unknown> | undefined;

  for (const entry of existingEntries) {
    const sourceName = asCleanString(entry?.sourceName);
    if (!sourceName) continue;
    if (sourceName === RXNORM_SOURCE_NAME && !priorRxMeta) {
      priorRxMeta = entry;
      continue;
    }
    if (entry?.retrievedAt) {
      preservedOthers.push(entry as unknown as RxNormSourceMetadataEntry);
    }
  }

  const rawRetrievedAt = priorRxMeta?.retrievedAt;
  const retrievedAt =
    rawRetrievedAt instanceof Date
      ? rawRetrievedAt
      : rawRetrievedAt
        ? new Date(String(rawRetrievedAt))
        : params.now;

  return [
    ...preservedOthers,
    {
      sourceName: RXNORM_SOURCE_NAME,
      sourceVersion: params.sourceVersion,
      retrievedAt: Number.isNaN(retrievedAt.getTime())
        ? params.now
        : retrievedAt,
      sourceLastUpdatedAt: params.now,
    },
  ];
}

/**
 * Verifies an existing target document is canonical Stage 3 and safe to update without
 * collapsing a legacy Stage-0 RxAUI collision onto a distinct canonical SCD concept.
 */
function assertSafeExistingTargetDocument(params: {
  existingDoc: Record<string, unknown>;
  incomingDrug: RxNormDrug;
  auiToCui: Map<string, string>;
}): void {
  const existingCui = asCleanString(params.existingDoc.rxNormCui);
  const existingAui = asCleanString(params.existingDoc.rxAui);
  const incomingCui = params.incomingDrug.rxNormCui;

  if (!existingAui) {
    const mappedCui = params.auiToCui.get(existingCui);
    if (mappedCui && mappedCui !== incomingCui) {
      throw new Error(
        `Safety abort: existing document with rxNormCui "${existingCui}" (${asCleanString(params.existingDoc.displayName)}) lacks 'rxAui' and appears to be an un-canonicalized Stage 0 legacy RxAUI mapped to canonical CUI "${mappedCui}", not "${incomingCui}". Run stageRxNormMigration.ts before importing December concepts.`,
      );
    }
  }
}

/**
 * Builds non-destructive bulkWrite operations from prepared Dec 2026 SCDs against
 * existing documents in the target collection, preserving existing fields, legacy rxAui
 * mappings, and all 17 cross-namespace collision boundaries.
 */
export function buildNonDestructiveRxNormOperations(params: {
  drugs: RxNormDrug[];
  existingDocs: Array<Record<string, unknown>>;
  sourceVersion: string;
  auiToCui: Map<string, string>;
  now?: Date;
}): {
  operations: Array<Record<string, unknown>>;
  toUpdateCount: number;
  toInsertCount: number;
  retiredExistingCount: number;
  preservedLegacyRxAuiCount: number;
  remintedAuiEntries: RemintedAuiReportEntry[];
  collisionProtectionsVerifiedCount: number;
} {
  const now = params.now ?? new Date();
  const existingByCui = new Map<string, Record<string, unknown>>();
  const existingByAui = new Map<string, Record<string, unknown>>();

  for (const doc of params.existingDocs) {
    const cui = asCleanString(doc.rxNormCui);
    const aui = asCleanString(doc.rxAui);
    if (cui) {
      existingByCui.set(cui, doc);
    }
    if (aui) {
      existingByAui.set(aui, doc);
    }
  }

  const incomingCuiSet = new Set<string>(params.drugs.map((d) => d.rxNormCui));
  const retiredExistingCount = params.existingDocs.filter((doc) => {
    const cui = asCleanString(doc.rxNormCui);
    return cui && !incomingCuiSet.has(cui);
  }).length;

  // Verify collision separation for any registered collision ID present in existing/incoming SCD sets
  const knownCollisionSet = new Set<string>(KNOWN_COLLISION_IDENTIFIERS);
  let collisionProtectionsVerifiedCount = 0;

  const operations: Array<Record<string, unknown>> = [];
  const remintedAuiEntries: RemintedAuiReportEntry[] = [];
  let toUpdateCount = 0;
  let toInsertCount = 0;
  let preservedLegacyRxAuiCount = 0;

  for (const drug of params.drugs) {
    if (knownCollisionSet.has(drug.rxNormCui)) {
      const auiHolder = existingByAui.get(drug.rxNormCui);
      const cuiHolder = existingByCui.get(drug.rxNormCui);
      if (
        auiHolder &&
        cuiHolder &&
        (auiHolder === cuiHolder ||
          asCleanString(cuiHolder.rxAui) === drug.rxNormCui)
      ) {
        throw new Error(
          `Collision invariant failed for ${drug.rxNormCui}: single document shares conflicting rxNormCui and rxAui namespaces.`,
        );
      }
      collisionProtectionsVerifiedCount++;
    }
    if (drug.rxAui && knownCollisionSet.has(drug.rxAui)) {
      collisionProtectionsVerifiedCount++;
    }

    const existingDoc = existingByCui.get(drug.rxNormCui);

    if (existingDoc) {
      assertSafeExistingTargetDocument({
        existingDoc,
        incomingDrug: drug,
        auiToCui: params.auiToCui,
      });

      const preservedLegacyRxAui = asCleanString(existingDoc.rxAui) || undefined;
      if (preservedLegacyRxAui) {
        preservedLegacyRxAuiCount++;
        if (drug.rxAui && preservedLegacyRxAui !== drug.rxAui) {
          remintedAuiEntries.push({
            rxNormCui: drug.rxNormCui,
            preservedLegacyRxAui,
            incomingDecRxAui: drug.rxAui,
          });
        }
      }

      const existingDisplayName = asCleanString(existingDoc.displayName);
      const existingGenericName = asCleanString(existingDoc.genericName);
      const shouldUpdateGenericName =
        !existingGenericName ||
        normalizeRxNormName(existingGenericName) ===
          normalizeRxNormName(existingDisplayName);

      const updateFields: Record<string, unknown> = {
        displayName: drug.displayName,
        normalizedName: drug.normalizedName,
        ...(shouldUpdateGenericName ? { genericName: drug.genericName } : {}),
        ...(drug.dosageForm ? { dosageForm: drug.dosageForm } : {}),
        ...(drug.route ? { route: drug.route } : {}),
        ...(drug.strength ? { strength: drug.strength } : {}),
        // Only fill rxAui if missing; never overwrite an existing legacy rxAui (protects re-minted AUIs).
        ...(!preservedLegacyRxAui && drug.rxAui ? { rxAui: drug.rxAui } : {}),
        sourceIdentifiers: mergeSourceIdentifiersForUpdate({
          existing: existingDoc.sourceIdentifiers,
          canonicalCui: drug.rxNormCui,
          preservedLegacyRxAui,
          incomingDecRxAui: drug.rxAui,
          sourceVersion: params.sourceVersion,
        }),
        sourceMetadata: mergeSourceMetadataForUpdate({
          existing: existingDoc.sourceMetadata,
          sourceVersion: params.sourceVersion,
          now,
        }),
        updatedAt: now,
      };

      // Update brands from validated RRF links, preserving existing curated brands if incoming links are empty.
      if (drug.brandNames.length > 0 || drug.brandProducts.length > 0) {
        updateFields.brandNames = drug.brandNames;
        updateFields.brandProducts = drug.brandProducts;
      } else {
        if (!Array.isArray(existingDoc.brandNames)) {
          updateFields.brandNames = [];
        }
        if (!Array.isArray(existingDoc.brandProducts)) {
          updateFields.brandProducts = [];
        }
      }

      const filter =
        existingDoc._id !== undefined
          ? { _id: existingDoc._id }
          : { rxNormCui: drug.rxNormCui };

      operations.push({
        updateOne: {
          filter,
          update: { $set: updateFields },
        },
      });
      toUpdateCount++;
    } else {
      const insertDoc: Record<string, unknown> = {
        displayName: drug.displayName,
        normalizedName: drug.normalizedName,
        genericName: drug.genericName,
        brandNames: drug.brandNames,
        brandProducts: drug.brandProducts,
        synonyms: [],
        rxNormCui: drug.rxNormCui,
        ...(drug.rxAui ? { rxAui: drug.rxAui } : {}),
        ...(drug.dosageForm ? { dosageForm: drug.dosageForm } : {}),
        ...(drug.route ? { route: drug.route } : {}),
        ...(drug.strength ? { strength: drug.strength } : {}),
        sourceIdentifiers: drug.sourceIdentifiers,
        sourceMetadata: drug.sourceMetadata,
        createdAt: now,
        updatedAt: now,
      };

      operations.push({
        updateOne: {
          filter: { rxNormCui: drug.rxNormCui },
          update: { $setOnInsert: insertDoc },
          upsert: true,
        },
      });
      toInsertCount++;
    }
  }

  return {
    operations,
    toUpdateCount,
    toInsertCount,
    retiredExistingCount,
    preservedLegacyRxAuiCount,
    remintedAuiEntries,
    collisionProtectionsVerifiedCount,
  };
}

function createMongooseImportDbAdapter(
  allowedTarget: ImportRxNormTargetCollection,
): ImportRxNormDbLike {
  return {
    collection: (name: ImportRxNormTargetCollection) => {
      if (
        !ALLOWED_TARGET_COLLECTIONS.has(name) ||
        name !== allowedTarget
      ) {
        throw new Error(
          `Safety abort: unexpected collection target '${name}' (expected '${allowedTarget}').`,
        );
      }
      const db = mongoose.connection.db;
      if (!db) {
        throw new Error("MongoDB connection handle not available.");
      }
      const col = db.collection(name);
      return {
        find: (filter = {}) => ({
          toArray: () =>
            col.find(filter).toArray() as Promise<Array<Record<string, unknown>>>,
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

export async function importRxNorm(
  options?: ImportRxNormOptions,
): Promise<ImportRxNormReport> {
  const config = resolveImportRxNormExecutionConfig(options);
  const { drugs, brandSummary, sourceVersion } = prepareRxNormScdDrugs(
    options?.consoPath,
    options?.relPath,
    options?.sourceVersion,
  );
  const { auiToCui } = loadAuiToCuiDictionaries(options?.auiToCuiOverride);

  console.info(
    `Derived ${drugs.length} active RxNorm SCD concepts (${brandSummary.scdsWithBrandsCount} with authoritative SBD brand mappings) for target '${config.targetCollection}'.`,
  );

  let existingDocs: Array<Record<string, unknown>> | null = null;
  let targetCollectionHandle: ImportRxNormCollectionLike | null = null;

  if (options?.dbOverride) {
    targetCollectionHandle = options.dbOverride.collection(
      config.targetCollection,
    );
    existingDocs = await targetCollectionHandle.find({}).toArray();
  } else if (!config.dryRunOnly || (!options?.skipDatabaseReadInDryRun && Boolean(process.env.MONGODB_URI))) {
    await connectToDatabase();
    const adapter = createMongooseImportDbAdapter(config.targetCollection);
    targetCollectionHandle = adapter.collection(config.targetCollection);
    existingDocs = await targetCollectionHandle.find({}).toArray();
  }

  let plan = {
    operations: [] as Array<Record<string, unknown>>,
    toUpdateCount: 0,
    toInsertCount: drugs.length,
    retiredExistingCount: 0,
    preservedLegacyRxAuiCount: 0,
    remintedAuiEntries: [] as RemintedAuiReportEntry[],
    collisionProtectionsVerifiedCount: 0,
  };

  if (existingDocs !== null) {
    plan = buildNonDestructiveRxNormOperations({
      drugs,
      existingDocs,
      sourceVersion,
      auiToCui,
    });
  }

  if (config.dryRunOnly) {
    console.info(
      `[DRY RUN] Skipping MongoDB writes to '${config.targetCollection}' (${existingDocs === null ? "offline RRF check" : `${plan.toUpdateCount} updates, ${plan.toInsertCount} new inserts, ${plan.retiredExistingCount} retired existing preserved, ${plan.remintedAuiEntries.length} re-minted AUI(s) preserved`}).`,
    );
    return {
      targetCollection: config.targetCollection,
      stagingRequested: config.stagingRequested,
      applyConfirmed: false,
      dryRunOnly: true,
      writesExecuted: false,
      sourceVersion,
      derivedActiveScds: drugs.length,
      scdsWithBrandsCount: brandSummary.scdsWithBrandsCount,
      existingCatalogCount: existingDocs === null ? null : existingDocs.length,
      toUpdateCount: plan.toUpdateCount,
      toInsertCount: plan.toInsertCount,
      retiredExistingCount: plan.retiredExistingCount,
      preservedLegacyRxAuiCount: plan.preservedLegacyRxAuiCount,
      remintedAuiEntries: plan.remintedAuiEntries,
      collisionProtectionsVerifiedCount: plan.collisionProtectionsVerifiedCount,
    };
  }

  if (config.stagingRequested && config.targetCollection !== "drugs_staging") {
    throw new Error(
      "Safety abort: --staging requires targetCollection === 'drugs_staging'.",
    );
  }

  if (drugs.length === 0 || plan.operations.length === 0 || !targetCollectionHandle) {
    console.info("No medications found. Import cancelled.");
    return {
      targetCollection: config.targetCollection,
      stagingRequested: config.stagingRequested,
      applyConfirmed: true,
      dryRunOnly: false,
      writesExecuted: false,
      sourceVersion,
      derivedActiveScds: drugs.length,
      scdsWithBrandsCount: brandSummary.scdsWithBrandsCount,
      existingCatalogCount: existingDocs === null ? null : existingDocs.length,
      toUpdateCount: plan.toUpdateCount,
      toInsertCount: plan.toInsertCount,
      retiredExistingCount: plan.retiredExistingCount,
      preservedLegacyRxAuiCount: plan.preservedLegacyRxAuiCount,
      remintedAuiEntries: plan.remintedAuiEntries,
      collisionProtectionsVerifiedCount: plan.collisionProtectionsVerifiedCount,
    };
  }

  await targetCollectionHandle.bulkWrite(plan.operations, { ordered: false });

  console.info(
    `Applied RxNorm SCD import to '${config.targetCollection}': ${plan.toUpdateCount} updated (non-destructive), ${plan.toInsertCount} inserted, ${plan.remintedAuiEntries.length} re-minted AUI(s) preserved.`,
  );

  return {
    targetCollection: config.targetCollection,
    stagingRequested: config.stagingRequested,
    applyConfirmed: true,
    dryRunOnly: false,
    writesExecuted: true,
    sourceVersion,
    derivedActiveScds: drugs.length,
    scdsWithBrandsCount: brandSummary.scdsWithBrandsCount,
    existingCatalogCount: existingDocs === null ? null : existingDocs.length,
    toUpdateCount: plan.toUpdateCount,
    toInsertCount: plan.toInsertCount,
    retiredExistingCount: plan.retiredExistingCount,
    preservedLegacyRxAuiCount: plan.preservedLegacyRxAuiCount,
    remintedAuiEntries: plan.remintedAuiEntries,
    collisionProtectionsVerifiedCount: plan.collisionProtectionsVerifiedCount,
  };
}

function printHelp(): void {
  console.info(`
RxNorm Active SCD Importer (Task 3F Staging-Safe Edition)
=========================================================
Usage:
  npx tsx src/scripts/importRxNorm.ts [OPTIONS]

Options:
  --staging                 Target ONLY 'drugs_staging' (never production 'drugs').
  --dry-run                 Inspect and report changes without writing (DEFAULT).
  --apply                   Explicit confirmation required for any database write.
  --collection <name>       Explicit target ('drugs' or 'drugs_staging'). Must not conflict with --staging.
  --production | --prod     Explicit production intent (refused if combined with --staging; requires --apply + RUN_PRODUCTION_IMPORTER="true").
  -h, --help                Show help.
`);
}

const isDirectExecution =
  Boolean(process.argv[1]) &&
  pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;

if (isDirectExecution) {
  let cliArgs: ReturnType<typeof parseImportRxNormArgs>;
  try {
    cliArgs = parseImportRxNormArgs(process.argv.slice(2));
  } catch (error) {
    console.error("Invalid importRxNorm CLI options:", error);
    process.exit(1);
  }

  if (cliArgs.helpRequested) {
    printHelp();
    process.exit(0);
  }

  void importRxNorm({
    staging: cliArgs.staging,
    collectionName: cliArgs.collectionName,
    apply: cliArgs.apply,
    dryRun: cliArgs.dryRun,
  })
    .then((report) => {
      console.info("\n=== RXNORM SCD IMPORT SUMMARY ===");
      console.info(JSON.stringify(report, null, 2));
    })
    .catch((error) => {
      console.error("RxNorm import failed:", error);
      process.exitCode = 1;
    })
    .finally(async () => {
      if (mongoose.connection.readyState !== 0) {
        await mongoose.disconnect();
      }
    });
}
