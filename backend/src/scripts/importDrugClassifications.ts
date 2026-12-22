import "dotenv/config";

import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import mongoose from "mongoose";

import { connectToDatabase } from "../database.js";
import {
  ALLOWED_CLASS_RELAS,
  ALLOWED_CLASS_SOURCES,
  ALLOWED_CLASS_TYPES,
  DRUG_CLASSIFICATION_COLLECTION,
  DRUG_CLASSIFICATION_INDEX_SPECS,
  DRUG_CLASSIFICATION_STAGING_COLLECTION,
  NLM_ATTRIBUTION_TEXT,
  type DrugClassSourceName,
  type DrugClassType,
  type DrugClassification,
} from "../models/drugClassification.js";

const RXCLASS_BASE_URL = "https://rxnav.nlm.nih.gov/REST";
const DEFAULT_CACHE_DIR = path.resolve(
  process.cwd(),
  "backups",
  "rxclass_cache",
);
const DEFAULT_SOURCE_VERSION = "2026-12-07";
const DEFAULT_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
export const MAX_REQUESTS_PER_SECOND = 5;
export const MIN_REQUEST_INTERVAL_MS = 1000 / MAX_REQUESTS_PER_SECOND; // 200ms
const DEFAULT_MAX_RETRIES = 3;
const DEFAULT_BASE_BACKOFF_MS = 500;
const DEFAULT_TIMEOUT_MS = 15_000;

const ALLOWED_CLASS_TYPE_SET = new Set<string>(ALLOWED_CLASS_TYPES);
const ALLOWED_CLASS_SOURCE_SET = new Set<string>(ALLOWED_CLASS_SOURCES);
const ALLOWED_CLASS_RELA_SET = new Set<string>(ALLOWED_CLASS_RELAS);

const FORBIDDEN_WRITE_COLLECTIONS = new Set<string>([
  "drugs",
  "drugs_staging",
  "rxnormingredients",
  "rxnormingredients_staging",
  "rxnormdrugingredients",
  "rxnormdrugingredients_staging",
  "dailymedevidence",
  "dailymedevidence_staging",
  DRUG_CLASSIFICATION_COLLECTION,
]);

export type ClassificationCollectionLike = {
  find: (filter?: Record<string, unknown>) => {
    project?: (proj: Record<string, unknown>) => {
      toArray: () => Promise<Array<Record<string, unknown>>>;
    };
    toArray: () => Promise<Array<Record<string, unknown>>>;
  };
  createIndex?: (
    keys: Record<string, unknown>,
    options?: Record<string, unknown>,
  ) => Promise<string | unknown>;
  bulkWrite?: (
    operations: Array<Record<string, unknown>>,
    options?: { ordered?: boolean },
  ) => Promise<{ upsertedCount?: number; modifiedCount?: number } | unknown>;
};

export type ClassificationDbLike = {
  collection: (name: string) => ClassificationCollectionLike;
};

export type FetchLike = (
  url: string,
  init?: RequestInit,
) => Promise<{
  ok: boolean;
  status: number;
  headers?: { get: (name: string) => string | null };
  text: () => Promise<string>;
}>;

export type ImportDrugClassificationsOptions = {
  staging?: boolean;
  production?: boolean;
  collectionName?: string;
  readProductionCatalog?: boolean;
  useExistingCache?: boolean;
  apply?: boolean;
  dryRun?: boolean;
  limit?: number;
  sampleCuis?: string[];
  cacheDir?: string;
  cacheTtlMs?: number;
  minIntervalMs?: number;
  maxRetries?: number;
  baseBackoffMs?: number;
  timeoutMs?: number;
  sourceVersionOverride?: string;
  dbOverride?: ClassificationDbLike;
  fetchFn?: FetchLike;
  sleepFn?: (ms: number) => Promise<void>;
  nowFn?: () => number;
};

export type NormalizedClassificationRecord = DrugClassification & {
  dedupeKey: string;
};

export type MappedIngredientResult = {
  records: NormalizedClassificationRecord[];
  excludedByLicenseCounts: Record<string, number>;
  excludedByClassTypeCounts: Record<string, number>;
  excludedByRelaCounts: Record<string, number>;
  excludedByComboProductCount: number;
  duplicateRowsDropped: number;
  rawRowCount: number;
};

export type ImportDrugClassificationsReport = {
  targetMode: "staging";
  targetCollection: typeof DRUG_CLASSIFICATION_STAGING_COLLECTION;
  readCollections: {
    drugs: "drugs" | "drugs_staging";
    ingredients: "rxnormingredients" | "rxnormingredients_staging";
    bridge: "rxnormdrugingredients" | "rxnormdrugingredients_staging";
  };
  stagingRequested: boolean;
  readProductionCatalog: boolean;
  useExistingCache: boolean;
  applyConfirmed: boolean;
  dryRunOnly: boolean;
  writesExecuted: boolean;
  databaseStageDetected: "stage3_canonical_rxcui";
  sourceProvider: "NLM_RxClass";
  sourceVersion: string;
  apiVersion: string;
  attribution: string;
  rateLimitMaxReqPerSec: number;
  minIntervalMs: number;
  cacheDir: string;
  approvedSources: readonly DrugClassSourceName[];
  approvedClassTypes: readonly DrugClassType[];
  totalStagingDrugs: number;
  totalStagingIngredients: number;
  uniqueActiveBridgeIngredients: number;
  queriedIngredientCount: number;
  isPartialSample: boolean;
  cacheHits: number;
  liveApiRequests: number;
  retryCount: number;
  apiFailureCount: number;
  apiFailures: Array<{ ingredientRxNormCui: string; error: string }>;
  ingredientsWithClassifications: number;
  ingredientsWithEpc: number;
  ingredientsWithMoa: number;
  ingredientsWithPe: number;
  ingredientsWithVa: number;
  ingredientsWithDailyMed: number;
  ingredientsWithoutClassifications: number;
  rawRowsSeen: number;
  duplicateRowsDropped: number;
  acceptedRecordsCount: number;
  existingRecordsCount: number;
  newRecordsToInsertCount: number;
  actualWritesExecutedCount: number;
  upsertedCount: number;
  modifiedCount: number;
  acceptedBySourceCounts: Record<string, number>;
  acceptedByClassTypeCounts: Record<string, number>;
  excludedByLicenseCounts: Record<string, number>;
  excludedByClassTypeCounts: Record<string, number>;
  excludedByRelaCounts: Record<string, number>;
  excludedByComboProductCount: number;
  projectedDrugCoverageInSampleScope: {
    evaluatedDrugsCount: number;
    coveredAnyCount: number;
    coveredEpcCount: number;
    unmappedCount: number;
    multiIngredientDrugsEvaluated: number;
    multiIngredientDrugsAllIngredientsMapped: number;
    multiIngredientDrugsPartiallyMapped: number;
  };
  estimatedFullCatalogRuntimeSeconds: number;
  unmappedIngredientsSample: Array<{
    ingredientRxNormCui: string;
    ingredientName: string;
  }>;
  sampleRecords: Array<{
    ingredientRxNormCui: string;
    ingredientName: string;
    classCode: string;
    className: string;
    classType: DrugClassType;
    sourceName: DrugClassSourceName;
    rela: string;
  }>;
};

type CliConfig = {
  staging: boolean;
  production: boolean;
  collectionName?: string;
  readProductionCatalog: boolean;
  useExistingCache: boolean;
  apply: boolean;
  dryRun: boolean;
  limit?: number;
  sampleCuis?: string[];
  cacheDir?: string;
};

function asCleanString(value: unknown): string {
  return typeof value === "string" ? value.trim() : String(value ?? "").trim();
}

function buildDedupeKey(
  ingredientRxNormCui: string,
  classType: string,
  sourceName: string,
  classCode: string,
  rela: string,
): string {
  return `${ingredientRxNormCui}|${classType}|${sourceName}|${classCode}|${rela}`;
}

function normalizeSourceVersionFromApi(rawVersion: string): string {
  const clean = asCleanString(rawVersion);
  if (/^\d{4}-\d{2}-\d{2}$/.test(clean)) return clean;
  const match = clean.match(/^(\d{2})-([A-Za-z]{3})-(\d{4})$/);
  if (match) {
    const months: Record<string, string> = {
      jan: "01",
      feb: "02",
      mar: "03",
      apr: "04",
      may: "05",
      jun: "06",
      jul: "07",
      aug: "08",
      sep: "09",
      oct: "10",
      nov: "11",
      dec: "12",
    };
    const mm = months[match[2].toLowerCase()];
    if (mm) return `${match[3]}-${mm}-${match[1]}`;
  }
  return clean || DEFAULT_SOURCE_VERSION;
}

export function buildRxClassSourceUrl(ingredientRxNormCui: string): string {
  return `${RXCLASS_BASE_URL}/rxclass/class/byRxcui.json?rxcui=${encodeURIComponent(ingredientRxNormCui)}`;
}

export function buildDailyMedSupportingLabelUrl(
  ingredientRxNormCui: string,
): string {
  return `https://dailymed.nlm.nih.gov/dailymed/search.cfm?query=${encodeURIComponent(ingredientRxNormCui)}`;
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function parseImportDrugClassificationsArgs(argv: string[]): CliConfig {
  const config: CliConfig = {
    staging: false,
    production: false,
    readProductionCatalog: false,
    useExistingCache: false,
    apply: false,
    dryRun: false,
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--staging") {
      config.staging = true;
    } else if (arg === "--production") {
      config.production = true;
    } else if (arg === "--read-production-catalog") {
      config.readProductionCatalog = true;
    } else if (arg === "--use-existing-cache") {
      config.useExistingCache = true;
    } else if (arg === "--apply") {
      config.apply = true;
    } else if (arg === "--dry-run") {
      config.dryRun = true;
    } else if (arg === "--collection") {
      const next = argv[++i];
      if (!next) throw new Error("--collection requires a collection name.");
      config.collectionName = next.trim();
    } else if (arg.startsWith("--collection=")) {
      config.collectionName = arg.slice("--collection=".length).trim();
    } else if (arg === "--limit") {
      const raw = argv[++i];
      const parsed = Number(raw);
      if (!raw || !Number.isInteger(parsed) || parsed < 1) {
        throw new Error("--limit requires a positive integer.");
      }
      config.limit = parsed;
    } else if (arg.startsWith("--limit=")) {
      const raw = arg.slice("--limit=".length);
      const parsed = Number(raw);
      if (!raw || !Number.isInteger(parsed) || parsed < 1) {
        throw new Error("--limit requires a positive integer.");
      }
      config.limit = parsed;
    } else if (arg === "--sample-cuis") {
      const raw = argv[++i];
      if (!raw) {
        throw new Error("--sample-cuis requires a comma-separated list of RxCUIs.");
      }
      config.sampleCuis = raw
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
    } else if (arg.startsWith("--sample-cuis=")) {
      config.sampleCuis = arg
        .slice("--sample-cuis=".length)
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
    } else if (arg === "--cache-dir") {
      const next = argv[++i];
      if (!next) throw new Error("--cache-dir requires a directory path.");
      config.cacheDir = next.trim();
    } else if (arg.startsWith("--cache-dir=")) {
      config.cacheDir = arg.slice("--cache-dir=".length).trim();
    } else {
      throw new Error(`Unknown CLI argument: ${arg}`);
    }
  }

  return config;
}

export function resolveTargetSafety(
  options: ImportDrugClassificationsOptions,
): {
  targetCollection: typeof DRUG_CLASSIFICATION_STAGING_COLLECTION;
  dryRunOnly: boolean;
  applyConfirmed: boolean;
  stagingRequested: boolean;
} {
  if (options.production) {
    throw new Error(
      "Refusing production target: Phase 16 drug classification importer never writes to production.",
    );
  }
  if (options.apply && options.dryRun) {
    throw new Error(
      "Conflicting options: --apply and --dry-run cannot be used together.",
    );
  }
  if (
    options.collectionName &&
    options.collectionName !== DRUG_CLASSIFICATION_STAGING_COLLECTION
  ) {
    if (FORBIDDEN_WRITE_COLLECTIONS.has(options.collectionName)) {
      throw new Error(
        `Refusing target collection '${options.collectionName}': only '${DRUG_CLASSIFICATION_STAGING_COLLECTION}' is allowed.`,
      );
    }
    throw new Error(
      `Unsupported target collection '${options.collectionName}': only '${DRUG_CLASSIFICATION_STAGING_COLLECTION}' is allowed.`,
    );
  }

  const stagingRequested = Boolean(options.staging);
  const applyConfirmed = Boolean(options.apply);

  if (applyConfirmed && !stagingRequested) {
    throw new Error(
      "Refusing write: --apply requires explicit --staging (targeting only 'drugclassifications_staging').",
    );
  }

  return {
    targetCollection: DRUG_CLASSIFICATION_STAGING_COLLECTION,
    dryRunOnly: !applyConfirmed,
    applyConfirmed,
    stagingRequested,
  };
}

export class RateLimitedCachedRxClassClient {
  private readonly cacheDir: string;
  private readonly cacheTtlMs: number;
  private readonly minIntervalMs: number;
  private readonly maxRetries: number;
  private readonly baseBackoffMs: number;
  private readonly timeoutMs: number;
  private readonly fetchFn: FetchLike;
  private readonly sleepFn: (ms: number) => Promise<void>;
  private readonly nowFn: () => number;
  private lastRequestAtMs: number | null = null;

  public cacheHits = 0;
  public liveApiRequests = 0;
  public retryCount = 0;

  constructor(options: {
    cacheDir?: string;
    cacheTtlMs?: number;
    minIntervalMs?: number;
    maxRetries?: number;
    baseBackoffMs?: number;
    timeoutMs?: number;
    fetchFn?: FetchLike;
    sleepFn?: (ms: number) => Promise<void>;
    nowFn?: () => number;
  }) {
    this.cacheDir = options.cacheDir ?? DEFAULT_CACHE_DIR;
    this.cacheTtlMs = options.cacheTtlMs ?? DEFAULT_CACHE_TTL_MS;
    // Enforce <= 5 requests/second hard ceiling (minimum 200ms spacing)
    this.minIntervalMs = Math.max(
      MIN_REQUEST_INTERVAL_MS,
      options.minIntervalMs ?? MIN_REQUEST_INTERVAL_MS,
    );
    this.maxRetries = options.maxRetries ?? DEFAULT_MAX_RETRIES;
    this.baseBackoffMs = options.baseBackoffMs ?? DEFAULT_BASE_BACKOFF_MS;
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.fetchFn = options.fetchFn ?? (globalThis.fetch as unknown as FetchLike);
    this.sleepFn = options.sleepFn ?? defaultSleep;
    this.nowFn = options.nowFn ?? Date.now;
  }

  private readFreshCache(cacheKey: string): Record<string, unknown> | null {
    const filePath = path.join(this.cacheDir, `${cacheKey}.json`);
    if (!fs.existsSync(filePath)) return null;
    try {
      const stat = fs.statSync(filePath);
      if (this.nowFn() - stat.mtimeMs > this.cacheTtlMs) {
        return null;
      }
      const parsed = JSON.parse(fs.readFileSync(filePath, "utf8"));
      if (parsed && typeof parsed === "object") {
        this.cacheHits++;
        return parsed as Record<string, unknown>;
      }
    } catch {
      return null;
    }
    return null;
  }

  private writeCache(cacheKey: string, payload: Record<string, unknown>): void {
    fs.mkdirSync(this.cacheDir, { recursive: true });
    const filePath = path.join(this.cacheDir, `${cacheKey}.json`);
    const tmpPath = `${filePath}.${process.pid}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(payload, null, 2), "utf8");
    fs.renameSync(tmpPath, filePath);
  }

  private async throttle(): Promise<void> {
    if (this.lastRequestAtMs !== null) {
      const elapsed = this.nowFn() - this.lastRequestAtMs;
      if (elapsed < this.minIntervalMs) {
        await this.sleepFn(this.minIntervalMs - elapsed);
      }
    }
    this.lastRequestAtMs = this.nowFn();
  }

  public async fetchJsonCached(
    url: string,
    cacheKey: string,
  ): Promise<Record<string, unknown>> {
    const cached = this.readFreshCache(cacheKey);
    if (cached !== null) {
      return cached;
    }

    let lastError: unknown;
    for (let attempt = 0; attempt <= this.maxRetries; attempt++) {
      await this.throttle();
      this.liveApiRequests++;

      try {
        const res = await this.fetchFn(url, {
          headers: { Accept: "application/json" },
          signal: AbortSignal.timeout(this.timeoutMs),
        });

        if (res.ok) {
          const text = await res.text();
          const parsed = text.trim()
            ? (JSON.parse(text) as Record<string, unknown>)
            : {};
          this.writeCache(cacheKey, parsed);
          return parsed;
        }

        const retryable = res.status === 429 || res.status >= 500;
        if (!retryable || attempt >= this.maxRetries) {
          throw new Error(`HTTP ${res.status} for ${url}`);
        }

        this.retryCount++;
        const retryAfterHeader = res.headers?.get("retry-after");
        const retryAfterSec = retryAfterHeader ? Number(retryAfterHeader) : NaN;
        const backoffMs =
          Number.isFinite(retryAfterSec) && retryAfterSec > 0
            ? retryAfterSec * 1000
            : this.baseBackoffMs * Math.pow(2, attempt);
        await this.sleepFn(backoffMs);
      } catch (err) {
        lastError = err;
        const msg = err instanceof Error ? err.message : String(err);
        // Non-retryable 4xx HTTP errors (other than 429) stop immediately
        if (/^HTTP 4\d\d /.test(msg) && !/^HTTP 429 /.test(msg)) {
          throw err;
        }
        if (attempt >= this.maxRetries) {
          throw err;
        }
        this.retryCount++;
        await this.sleepFn(this.baseBackoffMs * Math.pow(2, attempt));
      }
    }

    throw lastError instanceof Error
      ? lastError
      : new Error(`Failed to fetch ${url}`);
  }

  public async getVersion(): Promise<{
    sourceVersion: string;
    apiVersion: string;
  }> {
    try {
      const payload = await this.fetchJsonCached(
        `${RXCLASS_BASE_URL}/version.json`,
        "_rxnorm_version",
      );
      return {
        sourceVersion: normalizeSourceVersionFromApi(
          asCleanString(payload.version),
        ),
        apiVersion: asCleanString(payload.apiVersion) || "unknown",
      };
    } catch {
      return {
        sourceVersion: DEFAULT_SOURCE_VERSION,
        apiVersion: "unavailable",
      };
    }
  }

  public async getClassesByIngredientRxcui(
    ingredientRxNormCui: string,
  ): Promise<Record<string, unknown>> {
    return this.fetchJsonCached(
      buildRxClassSourceUrl(ingredientRxNormCui),
      `in_${ingredientRxNormCui}`,
    );
  }
}

const MULTI_INGREDIENT_MIN_CONCEPT_NAME_RE = /\s\/\s/;
const MULTI_PRODUCT_PACK_TTYS = new Set(["BPCK", "GPCK"]);

/**
 * Detects multi-ingredient combination products or multi-drug packs from an
 * RxClass `minConcept` entry so their partner-drug classes are not mistakenly
 * attributed to a single active ingredient.
 */
export function isCombinationProductMinConcept(
  minConcept: Record<string, unknown> | undefined,
): boolean {
  if (!minConcept || typeof minConcept !== "object") {
    return false;
  }
  const tty = asCleanString(minConcept.tty).toUpperCase();
  if (tty && MULTI_PRODUCT_PACK_TTYS.has(tty)) {
    return true;
  }
  const name = asCleanString(minConcept.name);
  if (name && MULTI_INGREDIENT_MIN_CONCEPT_NAME_RE.test(name)) {
    return true;
  }
  return false;
}

export function mapRxClassPayloadForIngredient(params: {
  ingredientRxNormCui: string;
  ingredientName: string;
  payload: Record<string, unknown>;
  sourceVersion: string;
  apiVersion: string;
  retrievedAt: Date;
}): MappedIngredientResult {
  const {
    ingredientRxNormCui,
    ingredientName,
    payload,
    sourceVersion,
    apiVersion,
    retrievedAt,
  } = params;

  const excludedByLicenseCounts: Record<string, number> = {};
  const excludedByClassTypeCounts: Record<string, number> = {};
  const excludedByRelaCounts: Record<string, number> = {};
  let excludedByComboProductCount = 0;
  const seenKeys = new Set<string>();
  const records: NormalizedClassificationRecord[] = [];
  let duplicateRowsDropped = 0;

  const drugInfoList = (
    payload.rxclassDrugInfoList as Record<string, unknown> | undefined
  )?.rxclassDrugInfo;
  const rows: Array<Record<string, unknown>> = Array.isArray(drugInfoList)
    ? (drugInfoList as Array<Record<string, unknown>>)
    : drugInfoList && typeof drugInfoList === "object"
      ? [drugInfoList as Record<string, unknown>]
      : [];

  const sourceUrl = buildRxClassSourceUrl(ingredientRxNormCui);
  const supportingLabelUrl = buildDailyMedSupportingLabelUrl(ingredientRxNormCui);

  for (const row of rows) {
    const classItem = row?.rxclassMinConceptItem as
      | Record<string, unknown>
      | undefined;
    const classCode = asCleanString(classItem?.classId);
    const className = asCleanString(classItem?.className);
    const classTypeRaw = asCleanString(classItem?.classType).toUpperCase();
    const relaSourceRaw = asCleanString(row?.relaSource).toUpperCase();
    const rela = asCleanString(row?.rela);

    if (!classCode || !className) continue;

    // 1. Strict licensing allowlist (blocks SNOMEDCT, ATC, ATCPROD, and any unlisted source)
    if (!ALLOWED_CLASS_SOURCE_SET.has(relaSourceRaw)) {
      const bucket = relaSourceRaw || "UNKNOWN";
      excludedByLicenseCounts[bucket] =
        (excludedByLicenseCounts[bucket] ?? 0) + 1;
      continue;
    }

    // 2. Strict therapeutic-class type filter (blocks DISEASE, CHEM, STRUCT, DISPOS, etc.)
    if (!ALLOWED_CLASS_TYPE_SET.has(classTypeRaw)) {
      const bucket = classTypeRaw || "UNKNOWN";
      excludedByClassTypeCounts[bucket] =
        (excludedByClassTypeCounts[bucket] ?? 0) + 1;
      continue;
    }

    // 3. Strict positive membership relationship filter (blocks ci_moa, ci_pe, etc.)
    const relaLower = rela.toLowerCase();
    if (!ALLOWED_CLASS_RELA_SET.has(relaLower)) {
      const bucket = relaLower || "EMPTY";
      excludedByRelaCounts[bucket] = (excludedByRelaCounts[bucket] ?? 0) + 1;
      continue;
    }

    // 3b. Exclude classes inherited strictly from multi-ingredient combination products
    //     or multi-drug packs (e.g., ibuprofen/oxycodone -> OPIOID ANALGESICS,
    //     amlodipine/atorvastatin -> CALCIUM CHANNEL BLOCKERS).
    const minConcept = row?.minConcept as Record<string, unknown> | undefined;
    if (isCombinationProductMinConcept(minConcept)) {
      excludedByComboProductCount++;
      continue;
    }

    // 4. Deduplicate on the exact 5-field unique index key
    const dedupeKey = buildDedupeKey(
      ingredientRxNormCui,
      classTypeRaw,
      relaSourceRaw,
      classCode,
      rela,
    );
    if (seenKeys.has(dedupeKey)) {
      duplicateRowsDropped++;
      continue;
    }
    seenKeys.add(dedupeKey);

    records.push({
      ingredientRxNormCui,
      ingredientName,
      classCode,
      className,
      classType: classTypeRaw as DrugClassType,
      sourceName: relaSourceRaw as DrugClassSourceName,
      rela,
      sourceProvider: "NLM_RxClass",
      sourceVersion,
      apiVersion,
      sourceUrl,
      supportingLabelUrl,
      attribution: NLM_ATTRIBUTION_TEXT,
      licenseCategory: "us_public_domain",
      isActive: true,
      retrievedAt,
      dedupeKey,
    });
  }

  return {
    records,
    excludedByLicenseCounts,
    excludedByClassTypeCounts,
    excludedByRelaCounts,
    excludedByComboProductCount,
    duplicateRowsDropped,
    rawRowCount: rows.length,
  };
}

function addCounts(
  target: Record<string, number>,
  delta: Record<string, number>,
): void {
  for (const [key, value] of Object.entries(delta)) {
    target[key] = (target[key] ?? 0) + value;
  }
}

async function readAllDocs(
  col: ClassificationCollectionLike,
  filter: Record<string, unknown>,
  projection: Record<string, unknown>,
): Promise<Array<Record<string, unknown>>> {
  const cursor = col.find(filter);
  if (typeof cursor.project === "function") {
    return cursor.project(projection).toArray();
  }
  return cursor.toArray();
}

export async function runImportDrugClassifications(
  options: ImportDrugClassificationsOptions = {},
): Promise<ImportDrugClassificationsReport> {
  const safety = resolveTargetSafety(options);

  let ownsConnection = false;
  let db: ClassificationDbLike;
  if (options.dbOverride) {
    db = options.dbOverride;
  } else {
    await connectToDatabase();
    ownsConnection = true;
    db = mongoose.connection.db as unknown as ClassificationDbLike;
  }

  try {
    const readProductionCatalog = Boolean(options.readProductionCatalog);
    const useExistingCache = Boolean(options.useExistingCache);
    const readCollections: ImportDrugClassificationsReport["readCollections"] =
      readProductionCatalog
        ? {
            drugs: "drugs",
            ingredients: "rxnormingredients",
            bridge: "rxnormdrugingredients",
          }
        : {
            drugs: "drugs_staging",
            ingredients: "rxnormingredients_staging",
            bridge: "rxnormdrugingredients_staging",
          };

    const drugsSourceCol = db.collection(readCollections.drugs);
    const ingredientsSourceCol = db.collection(readCollections.ingredients);
    const bridgeSourceCol = db.collection(readCollections.bridge);

    const stagingDrugs = await readAllDocs(
      drugsSourceCol,
      {},
      { _id: 0, rxNormCui: 1, rxAui: 1, displayName: 1 },
    );
    if (stagingDrugs.length === 0) {
      throw new Error(
        `${readCollections.drugs} is empty; cannot verify canonical Stage 3 RxCUIs.`,
      );
    }
    const sampleWithAui = stagingDrugs.filter((d) =>
      Boolean(asCleanString(d.rxAui)),
    ).length;
    if (sampleWithAui === 0) {
      throw new Error(
        `Detected non-Stage-3 ${readCollections.drugs} (missing rxAui fields). Refusing RxClass lookup because Stage 0 rxNormCui holds RxAUIs.`,
      );
    }

    const stagingIngredients = await readAllDocs(
      ingredientsSourceCol,
      {},
      { _id: 0, rxNormCui: 1, ingredientName: 1, isActive: 1 },
    );
    const ingredientNameByCui = new Map<string, string>();
    for (const ing of stagingIngredients) {
      const cui = asCleanString(ing.rxNormCui);
      if (cui) {
        ingredientNameByCui.set(cui, asCleanString(ing.ingredientName));
      }
    }

    const activeBridgeRows = await readAllDocs(
      bridgeSourceCol,
      { isActive: true },
      { _id: 0, drugRxNormCui: 1, ingredientRxNormCui: 1, ingredientName: 1 },
    );

    const activeIngMap = new Map<string, string>();
    const drugToIngCuis = new Map<string, Set<string>>();
    for (const row of activeBridgeRows) {
      const drugCui = asCleanString(row.drugRxNormCui);
      const ingCui = asCleanString(row.ingredientRxNormCui);
      if (!ingCui || !/^\d+$/.test(ingCui)) continue;
      if (!activeIngMap.has(ingCui)) {
        activeIngMap.set(
          ingCui,
          ingredientNameByCui.get(ingCui) ||
            asCleanString(row.ingredientName) ||
            ingCui,
        );
      }
      if (drugCui) {
        let set = drugToIngCuis.get(drugCui);
        if (!set) {
          set = new Set<string>();
          drugToIngCuis.set(drugCui, set);
        }
        set.add(ingCui);
      }
    }

    const allActiveIngredients = Array.from(activeIngMap.entries())
      .map(([rxNormCui, ingredientName]) => ({ rxNormCui, ingredientName }))
      .sort((a, b) => a.rxNormCui.localeCompare(b.rxNormCui));

    let targetIngredients = allActiveIngredients;
    if (options.sampleCuis && options.sampleCuis.length > 0) {
      const wanted = new Set(options.sampleCuis.map((c) => c.trim()));
      targetIngredients = allActiveIngredients.filter((i) =>
        wanted.has(i.rxNormCui),
      );
      for (const cui of wanted) {
        if (!targetIngredients.some((i) => i.rxNormCui === cui)) {
          const fallbackName = ingredientNameByCui.get(cui) || cui;
          targetIngredients.push({ rxNormCui: cui, ingredientName: fallbackName });
        }
      }
    }
    if (options.limit && options.limit > 0) {
      targetIngredients = targetIngredients.slice(0, options.limit);
    }
    const isPartialSample =
      targetIngredients.length < allActiveIngredients.length;

    const client = new RateLimitedCachedRxClassClient({
      cacheDir: options.cacheDir,
      cacheTtlMs: useExistingCache ? Number.POSITIVE_INFINITY : options.cacheTtlMs,
      minIntervalMs: options.minIntervalMs,
      maxRetries: options.maxRetries,
      baseBackoffMs: options.baseBackoffMs,
      timeoutMs: options.timeoutMs,
      fetchFn: options.fetchFn,
      sleepFn: options.sleepFn,
      nowFn: options.nowFn,
    });

    const versionInfo = options.sourceVersionOverride
      ? {
          sourceVersion: options.sourceVersionOverride,
          apiVersion: "override",
        }
      : await client.getVersion();

    const nowFn = options.nowFn ?? Date.now;
    const retrievedAt = new Date(nowFn());

    const globalRecords = new Map<string, NormalizedClassificationRecord>();
    const acceptedBySourceCounts: Record<string, number> = {};
    const acceptedByClassTypeCounts: Record<string, number> = {};
    const excludedByLicenseCounts: Record<string, number> = {};
    const excludedByClassTypeCounts: Record<string, number> = {};
    const excludedByRelaCounts: Record<string, number> = {};
    const apiFailures: Array<{ ingredientRxNormCui: string; error: string }> = [];
    const unmappedIngredientsSample: Array<{
      ingredientRxNormCui: string;
      ingredientName: string;
    }> = [];

    const ingHasAny = new Set<string>();
    const ingHasEpc = new Set<string>();
    let ingredientsWithMoa = 0;
    let ingredientsWithPe = 0;
    let ingredientsWithVa = 0;
    let ingredientsWithDailyMed = 0;
    let rawRowsSeen = 0;
    let duplicateRowsDropped = 0;
    let excludedByComboProductCount = 0;

    for (const ing of targetIngredients) {
      let payload: Record<string, unknown>;
      try {
        payload = await client.getClassesByIngredientRxcui(ing.rxNormCui);
      } catch (err) {
        apiFailures.push({
          ingredientRxNormCui: ing.rxNormCui,
          error: err instanceof Error ? err.message : String(err),
        });
        continue;
      }

      const mapped = mapRxClassPayloadForIngredient({
        ingredientRxNormCui: ing.rxNormCui,
        ingredientName: ing.ingredientName,
        payload,
        sourceVersion: versionInfo.sourceVersion,
        apiVersion: versionInfo.apiVersion,
        retrievedAt,
      });

      rawRowsSeen += mapped.rawRowCount;
      duplicateRowsDropped += mapped.duplicateRowsDropped;
      excludedByComboProductCount += mapped.excludedByComboProductCount;
      addCounts(excludedByLicenseCounts, mapped.excludedByLicenseCounts);
      addCounts(excludedByClassTypeCounts, mapped.excludedByClassTypeCounts);
      addCounts(excludedByRelaCounts, mapped.excludedByRelaCounts);

      if (mapped.records.length === 0) {
        if (unmappedIngredientsSample.length < 25) {
          unmappedIngredientsSample.push({
            ingredientRxNormCui: ing.rxNormCui,
            ingredientName: ing.ingredientName,
          });
        }
        continue;
      }

      ingHasAny.add(ing.rxNormCui);
      const types = new Set<string>();
      const sources = new Set<string>();
      for (const rec of mapped.records) {
        if (globalRecords.has(rec.dedupeKey)) {
          duplicateRowsDropped++;
          continue;
        }
        globalRecords.set(rec.dedupeKey, rec);
        acceptedBySourceCounts[rec.sourceName] =
          (acceptedBySourceCounts[rec.sourceName] ?? 0) + 1;
        acceptedByClassTypeCounts[rec.classType] =
          (acceptedByClassTypeCounts[rec.classType] ?? 0) + 1;
        types.add(rec.classType);
        sources.add(rec.sourceName);
      }

      if (types.has("EPC")) ingHasEpc.add(ing.rxNormCui);
      if (types.has("MOA")) ingredientsWithMoa++;
      if (types.has("PE")) ingredientsWithPe++;
      if (types.has("VA")) ingredientsWithVa++;
      if (sources.has("DAILYMED")) ingredientsWithDailyMed++;
    }

    // Evaluate projected drug-level coverage across queried ingredients (handling combination products!)
    const queriedIngSet = new Set(targetIngredients.map((i) => i.rxNormCui));
    let evaluatedDrugsCount = 0;
    let coveredAnyCount = 0;
    let coveredEpcCount = 0;
    let unmappedCount = 0;
    let multiIngredientDrugsEvaluated = 0;
    let multiIngredientDrugsAllIngredientsMapped = 0;
    let multiIngredientDrugsPartiallyMapped = 0;

    for (const drug of stagingDrugs) {
      const drugCui = asCleanString(drug.rxNormCui);
      const ingSet = drugToIngCuis.get(drugCui);
      if (!ingSet || ingSet.size === 0) {
        if (!isPartialSample) {
          evaluatedDrugsCount++;
          unmappedCount++;
        }
        continue;
      }
      const ingArr = Array.from(ingSet);
      const allQueried = ingArr.every((c) => queriedIngSet.has(c));
      if (!allQueried) continue;

      evaluatedDrugsCount++;
      const mappedIngs = ingArr.filter((c) => ingHasAny.has(c));
      const epcIngs = ingArr.filter((c) => ingHasEpc.has(c));

      if (mappedIngs.length > 0) coveredAnyCount++;
      else unmappedCount++;
      if (epcIngs.length > 0) coveredEpcCount++;

      if (ingArr.length > 1) {
        multiIngredientDrugsEvaluated++;
        if (mappedIngs.length === ingArr.length) {
          multiIngredientDrugsAllIngredientsMapped++;
        } else if (mappedIngs.length > 0) {
          multiIngredientDrugsPartiallyMapped++;
        }
      }
    }

    // Check existing records in drugclassifications_staging only (never touches production!)
    const targetCol = db.collection(safety.targetCollection);
    const existingRows = await readAllDocs(
      targetCol,
      {},
      {
        _id: 0,
        ingredientRxNormCui: 1,
        classType: 1,
        sourceName: 1,
        classCode: 1,
        rela: 1,
      },
    );
    const existingKeys = new Set<string>();
    for (const row of existingRows) {
      existingKeys.add(
        buildDedupeKey(
          asCleanString(row.ingredientRxNormCui),
          asCleanString(row.classType),
          asCleanString(row.sourceName),
          asCleanString(row.classCode),
          asCleanString(row.rela),
        ),
      );
    }

    const acceptedRecords = Array.from(globalRecords.values());
    let newRecordsToInsertCount = 0;
    for (const rec of acceptedRecords) {
      if (!existingKeys.has(rec.dedupeKey)) {
        newRecordsToInsertCount++;
      }
    }

    let writesExecuted = false;
    let actualWritesExecutedCount = 0;
    let upsertedCount = 0;
    let modifiedCount = 0;

    if (!safety.dryRunOnly) {
      if (typeof targetCol.createIndex === "function") {
        for (const spec of DRUG_CLASSIFICATION_INDEX_SPECS) {
          await targetCol.createIndex(
            spec.keys as Record<string, unknown>,
            spec.options as Record<string, unknown>,
          );
        }
      }
      if (acceptedRecords.length > 0 && typeof targetCol.bulkWrite === "function") {
        const ops = acceptedRecords.map((rec) => {
          const { dedupeKey: _ignored, ...doc } = rec;
          return {
            updateOne: {
              filter: {
                ingredientRxNormCui: doc.ingredientRxNormCui,
                classType: doc.classType,
                sourceName: doc.sourceName,
                classCode: doc.classCode,
                rela: doc.rela,
              },
              update: {
                $setOnInsert: {
                  ingredientRxNormCui: doc.ingredientRxNormCui,
                  classType: doc.classType,
                  sourceName: doc.sourceName,
                  classCode: doc.classCode,
                  rela: doc.rela,
                  sourceProvider: doc.sourceProvider,
                  createdAt: retrievedAt,
                },
                $set: {
                  ingredientName: doc.ingredientName,
                  className: doc.className,
                  sourceVersion: doc.sourceVersion,
                  apiVersion: doc.apiVersion,
                  sourceUrl: doc.sourceUrl,
                  supportingLabelUrl: doc.supportingLabelUrl,
                  attribution: doc.attribution,
                  licenseCategory: doc.licenseCategory,
                  isActive: true,
                  retrievedAt: doc.retrievedAt,
                  updatedAt: retrievedAt,
                },
              },
              upsert: true,
            },
          };
        });
        const BULK_BATCH_SIZE = 1000;
        for (let offset = 0; offset < ops.length; offset += BULK_BATCH_SIZE) {
          const batch = ops.slice(offset, offset + BULK_BATCH_SIZE);
          const result = (await targetCol.bulkWrite(batch, {
            ordered: false,
          })) as {
            upsertedCount?: number;
            modifiedCount?: number;
          };
          upsertedCount += result?.upsertedCount ?? 0;
          modifiedCount += result?.modifiedCount ?? 0;
        }
        writesExecuted = true;
        actualWritesExecutedCount = upsertedCount + modifiedCount;
      } else {
        writesExecuted = false;
      }
    }

    const effectiveMinInterval = Math.max(
      MIN_REQUEST_INTERVAL_MS,
      options.minIntervalMs ?? MIN_REQUEST_INTERVAL_MS,
    );

    return {
      targetMode: "staging",
      targetCollection: safety.targetCollection,
      readCollections,
      stagingRequested: safety.stagingRequested,
      readProductionCatalog,
      useExistingCache,
      applyConfirmed: safety.applyConfirmed,
      dryRunOnly: safety.dryRunOnly,
      writesExecuted,
      databaseStageDetected: "stage3_canonical_rxcui",
      sourceProvider: "NLM_RxClass",
      sourceVersion: versionInfo.sourceVersion,
      apiVersion: versionInfo.apiVersion,
      attribution: NLM_ATTRIBUTION_TEXT,
      rateLimitMaxReqPerSec: MAX_REQUESTS_PER_SECOND,
      minIntervalMs: effectiveMinInterval,
      cacheDir: options.cacheDir ?? DEFAULT_CACHE_DIR,
      approvedSources: ALLOWED_CLASS_SOURCES,
      approvedClassTypes: ALLOWED_CLASS_TYPES,
      totalStagingDrugs: stagingDrugs.length,
      totalStagingIngredients: stagingIngredients.length,
      uniqueActiveBridgeIngredients: allActiveIngredients.length,
      queriedIngredientCount: targetIngredients.length,
      isPartialSample,
      cacheHits: client.cacheHits,
      liveApiRequests: client.liveApiRequests,
      retryCount: client.retryCount,
      apiFailureCount: apiFailures.length,
      apiFailures,
      ingredientsWithClassifications: ingHasAny.size,
      ingredientsWithEpc: ingHasEpc.size,
      ingredientsWithMoa,
      ingredientsWithPe,
      ingredientsWithVa,
      ingredientsWithDailyMed,
      ingredientsWithoutClassifications:
        targetIngredients.length - ingHasAny.size - apiFailures.length,
      rawRowsSeen,
      duplicateRowsDropped,
      acceptedRecordsCount: acceptedRecords.length,
      existingRecordsCount: existingKeys.size,
      newRecordsToInsertCount,
      actualWritesExecutedCount,
      upsertedCount,
      modifiedCount,
      acceptedBySourceCounts,
      acceptedByClassTypeCounts,
      excludedByLicenseCounts,
      excludedByClassTypeCounts,
      excludedByRelaCounts,
      excludedByComboProductCount,
      projectedDrugCoverageInSampleScope: {
        evaluatedDrugsCount,
        coveredAnyCount,
        coveredEpcCount,
        unmappedCount,
        multiIngredientDrugsEvaluated,
        multiIngredientDrugsAllIngredientsMapped,
        multiIngredientDrugsPartiallyMapped,
      },
      estimatedFullCatalogRuntimeSeconds: Math.ceil(
        (allActiveIngredients.length * effectiveMinInterval) / 1000,
      ),
      unmappedIngredientsSample,
      sampleRecords: acceptedRecords.slice(0, 15).map((r) => ({
        ingredientRxNormCui: r.ingredientRxNormCui,
        ingredientName: r.ingredientName,
        classCode: r.classCode,
        className: r.className,
        classType: r.classType,
        sourceName: r.sourceName,
        rela: r.rela,
      })),
    };
  } finally {
    if (ownsConnection) {
      await mongoose.disconnect();
    }
  }
}

async function main(): Promise<void> {
  const cli = parseImportDrugClassificationsArgs(process.argv.slice(2));
  const report = await runImportDrugClassifications({
    staging: cli.staging,
    production: cli.production,
    collectionName: cli.collectionName,
    readProductionCatalog: cli.readProductionCatalog,
    useExistingCache: cli.useExistingCache,
    apply: cli.apply,
    dryRun: cli.dryRun,
    limit: cli.limit,
    sampleCuis: cli.sampleCuis,
    cacheDir: cli.cacheDir,
  });

  console.log(JSON.stringify(report, null, 2));
}

const isDirectExecution =
  process.argv[1] &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isDirectExecution) {
  main().catch((err) => {
    console.error(
      `[importDrugClassifications] FAILED: ${err instanceof Error ? err.message : String(err)}`,
    );
    process.exit(1);
  });
}
