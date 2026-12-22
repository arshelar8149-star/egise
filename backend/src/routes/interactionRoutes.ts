import { Router } from "express";
import mongoose from "mongoose";

import { DrugPairSummaryModel } from "../models/drugPairSummary.js";
import { ClinicalInteractionExplanationModel } from "../models/clinicalInteractionExplanation.js";
import { DDInterInteractionModel } from "../models/ddinterInteraction.js";
import { DailyMedEvidenceModel } from "../models/dailyMedEvidence.js";
import {
  ALLOWED_CLASS_SOURCES,
  ALLOWED_CLASS_TYPES,
  getActiveDrugClassificationModel,
} from "../models/drugClassification.js";
import {
  fetchLiveDailyMedEvidenceReadOnly,
  isCombinationDailyMedLabel,
} from "../services/dailymedService.js";
import type { RxClassEntry } from "../services/evidenceClassMatcher.js";
import { detectDuplicateActiveIngredients } from "../services/duplicateIngredientService.js";
import { buildInteractionExplanation } from "../services/interactionExplanationService.js";
import {
  ALL_ANSWER_KEYS,
  type AnswerKey,
} from "../services/evidenceCategoryTypes.js";
import {
  buildDailyMedCandidateKeys,
  buildExactNormalizedRegexPattern,
  buildMappingDiagnostics,
  matchDailyMedRecordToIngredient,
  normalizeRxNormName,
  parseIdentifierNamespace,
  parseIdentifierSource,
  resolveDrugIdentifiersBatch,
  type IdentifierNamespace,
  type IdentifierSource,
  type MappingDiagnostics,
  type ScopedIdentifierInput,
} from "../services/rxNormResolutionService.js";

const interactionRouter = Router();

type CheckInteractionsRequest = {
  rxNormCuis: string[];
  identifierNamespace?: IdentifierNamespace;
  identifierSource?: IdentifierSource;
  identifierSources?: Record<
    string,
    {
      namespace?: IdentifierNamespace;
      source?: IdentifierSource;
      name?: string;
    }
  >;
  medications?: Array<{
    rxNormCui: string;
    rxAui?: string;
    identifierNamespace?: IdentifierNamespace;
    identifierSource?: IdentifierSource;
    source?: IdentifierSource;
    name?: string;
    conceptType?: "SCD" | "SBD";
    selectedBrand?: string;
    sbdRxNormCui?: string;
    scdRxNormCui?: string;
    selectionKey?: string;
  }>;
};

type InteractionPair = {
  firstRxNormCui: string;
  secondRxNormCui: string;
};

export type DDInterRecord = {
  _id: unknown;
  ddinterIdA: string;
  drugA: string;
  drugANormalized?: string;
  ddinterIdB: string;
  drugB: string;
  drugBNormalized?: string;
  firstDrugRxNormCui?: string;
  secondDrugRxNormCui?: string;
  level: "Minor" | "Moderate" | "Major" | "Unknown";
  sourceName: string;
  sourceVersion: string;
  isActive: boolean;
};

export function sortPair(
  first: string,
  second: string,
): [string, string] {
  return first <= second
    ? [first, second]
    : [second, first];
}

export function escapeRegex(value: string): string {
  return value.replace(
    /[.*+?^${}()|[\]\\]/g,
    "\\$&",
  );
}

/**
 * Normalize medication/ingredient names so that small formatting
 * differences do not prevent an exact DDInter pair match.
 */
export function normalizeName(value: string): string {
  return normalizeRxNormName(value);
}

/**
 * Create a deterministic unordered pair key.
 *
 * Example:
 * Naltrexone + Abacavir
 * Abacavir + Naltrexone
 *
 * Both produce the same key.
 */
export function createNamePairKey(
  first: string,
  second: string,
): string {
  const normalizedFirst = normalizeName(first);
  const normalizedSecond = normalizeName(second);

  return [normalizedFirst, normalizedSecond]
    .sort()
    .join("|||");
}

/**
 * Numeric severity ranking for DDInter records so highest clinical severity
 * always wins deterministically when multiple records share a pair key.
 */
export function getDDInterSeverityRank(level?: string): number {
  switch (level?.toLowerCase()) {
    case "major":
      return 4;
    case "moderate":
      return 3;
    case "minor":
      return 2;
    case "unknown":
      return 1;
    default:
      return 0;
  }
}

/**
 * Determines whether `candidate` should replace `existing` in `ddinterByPairKey`.
 * Prefers strictly higher severity rank; breaks equal-rank ties deterministically
 * by lexicographically smaller `ddinterIdA|ddinterIdB` (never MongoDB return order).
 */
export function shouldReplaceDDInterRecord(
  existing: Pick<DDInterRecord, "level" | "ddinterIdA" | "ddinterIdB"> | undefined,
  candidate: Pick<DDInterRecord, "level" | "ddinterIdA" | "ddinterIdB">,
): boolean {
  if (!existing) {
    return true;
  }
  const existingRank = getDDInterSeverityRank(existing.level);
  const candidateRank = getDDInterSeverityRank(candidate.level);
  if (candidateRank !== existingRank) {
    return candidateRank > existingRank;
  }
  const existingIdKey = `${existing.ddinterIdA ?? ""}|${existing.ddinterIdB ?? ""}`;
  const candidateIdKey = `${candidate.ddinterIdA ?? ""}|${candidate.ddinterIdB ?? ""}`;
  return candidateIdKey.localeCompare(existingIdKey) < 0;
}

/**
 * Indexes active DDInter records by literal name key, exact verified alias keys,
 * and canonical CUI key while retaining the highest-severity record deterministically.
 */
export function indexDDInterRecordsByPairKey(
  ddinterInteractions: DDInterRecord[],
): {
  ddinterByPairKey: Map<string, DDInterRecord>;
  ingredientsSeenInDdinter: Set<string>;
} {
  const ddinterByPairKey = new Map<string, DDInterRecord>();
  const ingredientsSeenInDdinter = new Set<string>();

  for (const ddinter of ddinterInteractions) {
    const pairKey = createNamePairKey(ddinter.drugA, ddinter.drugB);
    if (shouldReplaceDDInterRecord(ddinterByPairKey.get(pairKey), ddinter)) {
      ddinterByPairKey.set(pairKey, ddinter);
    }
    for (const aliasKey of getDDInterAliasPairKeys(ddinter.drugA, ddinter.drugB)) {
      if (aliasKey === pairKey) continue;
      if (shouldReplaceDDInterRecord(ddinterByPairKey.get(aliasKey), ddinter)) {
        ddinterByPairKey.set(aliasKey, ddinter);
      }
    }
    if (ddinter.firstDrugRxNormCui && ddinter.secondDrugRxNormCui) {
      const [cuiA, cuiB] = sortPair(
        ddinter.firstDrugRxNormCui,
        ddinter.secondDrugRxNormCui,
      );
      const cuiKey = `CUI:${cuiA}:::${cuiB}`;
      if (shouldReplaceDDInterRecord(ddinterByPairKey.get(cuiKey), ddinter)) {
        ddinterByPairKey.set(cuiKey, ddinter);
      }
    }
    for (const alias of getDDInterNameLookupCandidates(
      ddinter.drugANormalized || ddinter.drugA,
    )) {
      ingredientsSeenInDdinter.add(alias);
    }
    for (const alias of getDDInterNameLookupCandidates(
      ddinter.drugBNormalized || ddinter.drugB,
    )) {
      ingredientsSeenInDdinter.add(alias);
    }
  }

  return { ddinterByPairKey, ingredientsSeenInDdinter };
}

/**
 * Curated, exact 1:1 RxNorm-to-DDInter chemical-name aliases.
 * Original RxNorm and DDInter source names/identifiers are always preserved.
 * Only verified, approved synonyms are included (no speculative matching).
 */
export const DDINTER_INGREDIENT_ALIAS_GROUPS: ReadonlyArray<readonly string[]> = [
  ["aspirin", "acetylsalicylic acid"],
  ["albuterol", "salbutamol"],
  ["isoproterenol", "isoprenaline"],
  ["vitamin b12", "cyanocobalamin"],
  ["rifampin", "rifampicin"],
  ["methamphetamine", "metamfetamine"],
];

const DDINTER_ALIAS_LOOKUP = new Map<string, readonly string[]>();
for (const group of DDINTER_INGREDIENT_ALIAS_GROUPS) {
  const normalizedGroup = [...new Set(group.map((entry) => normalizeName(entry)).filter(Boolean))];
  for (const name of normalizedGroup) {
    DDINTER_ALIAS_LOOKUP.set(name, normalizedGroup);
  }
}

/**
 * Returns the normalized DDInter lookup candidates for an ingredient name.
 * Always lists the normalized input first; adds exact verified aliases when present.
 */
export function getDDInterNameLookupCandidates(value: string): string[] {
  const normalized = normalizeName(value);
  if (!normalized) {
    return [];
  }
  const group = DDINTER_ALIAS_LOOKUP.get(normalized);
  if (!group) {
    return [normalized];
  }
  return [normalized, ...group.filter((alias) => alias !== normalized)];
}

/**
 * Returns deterministic unordered pair keys for all exact verified alias combinations.
 */
export function getDDInterAliasPairKeys(first: string, second: string): string[] {
  const firstCandidates = getDDInterNameLookupCandidates(first);
  const secondCandidates = getDDInterNameLookupCandidates(second);
  if (firstCandidates.some((alias) => secondCandidates.includes(alias))) {
    return [];
  }
  const keys: string[] = [];
  const seen = new Set<string>();
  for (const a of firstCandidates) {
    for (const b of secondCandidates) {
      if (a === b) continue;
      const key = createNamePairKey(a, b);
      if (!seen.has(key)) {
        seen.add(key);
        keys.push(key);
      }
    }
  }
  return keys;
}

export type CandidateNamePair = {
  firstName: string;
  secondName: string;
  firstCanonicalRxNormCui?: string;
  secondCanonicalRxNormCui?: string;
};

export const MAX_DDINTER_BATCH_PAIRS = 25;
export const MAX_DDINTER_CONCURRENT_CHUNKS = 4;

export const DDINTER_NORMALIZED_PAIR_INDEX_NAME =
  "isActive_1_drugANormalized_1_drugBNormalized_1";
export const DDINTER_NORMALIZED_B_INDEX_NAME = "isActive_1_drugBNormalized_1";

export type DDInterQueryCapabilities = {
  dbKey: string;
  hasNormalizedFields: boolean;
  hasNormalizedIndex: boolean;
  hasPopulatedCuis: boolean;
  checkedAtMs: number;
};

type CachedDDInterNameSet = {
  dbKey: string;
  names: Set<string>;
  checkedAtMs: number;
};

const DDINTER_CAPABILITY_CACHE_TTL_MS = 60_000;
const DDINTER_NAME_SET_CACHE_TTL_MS = 10 * 60_000;

let cachedDDInterCapabilities: DDInterQueryCapabilities | null = null;
let cachedDDInterNameSet: CachedDDInterNameSet | null = null;
const warnedUnmigratedDbKeys = new Set<string>();

/**
 * Clears cached DDInter schema/index capabilities and active drug-name set.
 * Used in tests and immediately after migration or rollback.
 */
export function clearDDInterQueryCache(): void {
  cachedDDInterCapabilities = null;
  cachedDDInterNameSet = null;
  warnedUnmigratedDbKeys.clear();
}

function getDDInterDbKey(): string {
  const dbName = mongoose.connection.db?.databaseName ?? "unknown";
  const colName = DDInterInteractionModel.collection?.collectionName ?? "ddinterinteractions";
  return `${dbName}:${colName}`;
}

/**
 * Detects whether ddinterinteractions has complete normalized fields, the compound
 * index, and any populated RxNorm CUI values. Keyed by DB/collection name so
 * test database switches never reuse stale state.
 */
export async function getDDInterQueryCapabilities(): Promise<DDInterQueryCapabilities> {
  const dbKey = getDDInterDbKey();
  const now = Date.now();

  if (
    cachedDDInterCapabilities &&
    cachedDDInterCapabilities.dbKey === dbKey &&
    now - cachedDDInterCapabilities.checkedAtMs < DDINTER_CAPABILITY_CACHE_TTL_MS
  ) {
    return cachedDDInterCapabilities;
  }

  if (mongoose.connection.readyState !== 1 || !mongoose.connection.db) {
    return {
      dbKey,
      hasNormalizedFields: false,
      hasNormalizedIndex: false,
      hasPopulatedCuis: false,
      checkedAtMs: now,
    };
  }

  const [anyNormalized, missingNormalized, anyCui, indexList] = await Promise.all([
    DDInterInteractionModel.exists({
      isActive: true,
      drugANormalized: { $exists: true, $nin: [null, ""] },
      drugBNormalized: { $exists: true, $nin: [null, ""] },
    }),
    DDInterInteractionModel.exists({
      isActive: true,
      $or: [
        { drugANormalized: { $exists: false } },
        { drugANormalized: { $in: [null, ""] } },
        { drugBNormalized: { $exists: false } },
        { drugBNormalized: { $in: [null, ""] } },
      ],
    }),
    DDInterInteractionModel.exists({
      isActive: true,
      firstDrugRxNormCui: { $exists: true, $nin: [null, ""] },
      secondDrugRxNormCui: { $exists: true, $nin: [null, ""] },
    }),
    DDInterInteractionModel.collection.listIndexes().toArray(),
  ]);

  const hasNormalizedIndex = indexList.some((idx) => {
    const key = idx.key as Record<string, number> | undefined;
    return (
      key?.isActive === 1 &&
      key?.drugANormalized === 1 &&
      key?.drugBNormalized === 1
    );
  });

  const capabilities: DDInterQueryCapabilities = {
    dbKey,
    hasNormalizedFields: Boolean(anyNormalized) && !missingNormalized,
    hasNormalizedIndex,
    hasPopulatedCuis: Boolean(anyCui),
    checkedAtMs: now,
  };

  cachedDDInterCapabilities = capabilities;
  return capabilities;
}

/**
 * Loads and caches the active normalized DDInter drug name set (~26 KB for 1,944 names),
 * eliminating N+1 full-index regex exists() scans during unmapped-ingredient reporting.
 */
export async function getDDInterActiveNormalizedNames(
  capabilities?: DDInterQueryCapabilities,
): Promise<Set<string>> {
  const caps = capabilities ?? (await getDDInterQueryCapabilities());
  const now = Date.now();

  if (
    cachedDDInterNameSet &&
    cachedDDInterNameSet.dbKey === caps.dbKey &&
    now - cachedDDInterNameSet.checkedAtMs < DDINTER_NAME_SET_CACHE_TTL_MS
  ) {
    return cachedDDInterNameSet.names;
  }

  const useNormalized = caps.hasNormalizedFields;
  const fieldA = useNormalized ? "drugANormalized" : "drugA";
  const fieldB = useNormalized ? "drugBNormalized" : "drugB";

  const [namesA, namesB] = await Promise.all([
    DDInterInteractionModel.distinct(fieldA, { isActive: true }),
    DDInterInteractionModel.distinct(fieldB, { isActive: true }),
  ]);

  const names = new Set<string>();
  for (const raw of [...namesA, ...namesB]) {
    if (typeof raw !== "string") continue;
    const norm = useNormalized ? raw : normalizeName(raw);
    if (norm) names.add(norm);
  }

  cachedDDInterNameSet = {
    dbKey: caps.dbKey,
    names,
    checkedAtMs: now,
  };
  return names;
}

/**
 * Fetch DDInter records for candidate ingredient pairs using bounded batched queries.
 * - Uses indexed exact equality on drugANormalized/drugBNormalized when migration is complete.
 * - Falls back automatically to exact NFKC/whitespace-normalized regex matching when unmigrated
 *   so zero interactions are missed during rollout or rollback.
 * - Includes canonical CUI $or branches only when populated DDInter CUI values exist.
 */
export async function fetchBatchedDDInterInteractions(
  candidatePairs: CandidateNamePair[],
  capabilitiesOverride?: DDInterQueryCapabilities,
): Promise<DDInterRecord[]> {
  if (!candidatePairs.length) {
    return [];
  }

  // Deduplicate candidate pairs using normalized unordered keys and skip self-pairs
  const seenPairKeys = new Set<string>();
  const uniqueCandidatePairs: CandidateNamePair[] = [];

  for (const pair of candidatePairs) {
    const cleanA = pair.firstName?.trim();
    const cleanB = pair.secondName?.trim();
    if (!cleanA || !cleanB) {
      continue;
    }
    if (normalizeName(cleanA) === normalizeName(cleanB)) {
      continue;
    }
    if (
      pair.firstCanonicalRxNormCui &&
      pair.secondCanonicalRxNormCui &&
      pair.firstCanonicalRxNormCui === pair.secondCanonicalRxNormCui
    ) {
      continue;
    }
    const pairKey = createNamePairKey(cleanA, cleanB);
    const firstCandidates = getDDInterNameLookupCandidates(cleanA);
    const secondCandidates = getDDInterNameLookupCandidates(cleanB);
    if (firstCandidates.some((alias) => secondCandidates.includes(alias))) {
      continue;
    }
    if (!seenPairKeys.has(pairKey)) {
      seenPairKeys.add(pairKey);
      uniqueCandidatePairs.push(pair);
    }
  }

  if (uniqueCandidatePairs.length === 0) {
    return [];
  }

  const caps = capabilitiesOverride ?? (await getDDInterQueryCapabilities());
  const useIndexedNormalized = caps.hasNormalizedFields && caps.hasNormalizedIndex;

  if (!useIndexedNormalized && !warnedUnmigratedDbKeys.has(caps.dbKey)) {
    warnedUnmigratedDbKeys.add(caps.dbKey);
    console.warn(
      `[DDInter] Normalized fields/index not fully ready for ${caps.dbKey}; falling back to legacy regex lookup.`,
    );
  }

  const chunks: CandidateNamePair[][] = [];
  for (let i = 0; i < uniqueCandidatePairs.length; i += MAX_DDINTER_BATCH_PAIRS) {
    chunks.push(uniqueCandidatePairs.slice(i, i + MAX_DDINTER_BATCH_PAIRS));
  }

  const queryChunk = async (chunk: CandidateNamePair[]): Promise<DDInterRecord[]> => {
    const seenNormalizedPairClauses = new Set<string>();
    const orClauses = chunk.flatMap((pair) => {
      const clauses: Array<Record<string, unknown>> = [];
      const firstCandidates = getDDInterNameLookupCandidates(pair.firstName);
      const secondCandidates = getDDInterNameLookupCandidates(pair.secondName);

      for (const normA of firstCandidates) {
        for (const normB of secondCandidates) {
          if (normA === normB) continue;
          const clauseKey = createNamePairKey(normA, normB);
          if (seenNormalizedPairClauses.has(clauseKey)) continue;
          seenNormalizedPairClauses.add(clauseKey);

          if (useIndexedNormalized) {
            clauses.push(
              { drugANormalized: normA, drugBNormalized: normB },
              { drugANormalized: normB, drugBNormalized: normA },
            );
          } else {
            const patternA = buildExactNormalizedRegexPattern(normA);
            const patternB = buildExactNormalizedRegexPattern(normB);
            clauses.push(
              {
                drugA: {
                  $regex: patternA,
                  $options: "i",
                },
                drugB: {
                  $regex: patternB,
                  $options: "i",
                },
              },
              {
                drugA: {
                  $regex: patternB,
                  $options: "i",
                },
                drugB: {
                  $regex: patternA,
                  $options: "i",
                },
              },
            );
          }
        }
      }

      if (
        caps.hasPopulatedCuis &&
        pair.firstCanonicalRxNormCui &&
        pair.secondCanonicalRxNormCui
      ) {
        clauses.push(
          {
            firstDrugRxNormCui: pair.firstCanonicalRxNormCui,
            secondDrugRxNormCui: pair.secondCanonicalRxNormCui,
          },
          {
            firstDrugRxNormCui: pair.secondCanonicalRxNormCui,
            secondDrugRxNormCui: pair.firstCanonicalRxNormCui,
          },
        );
      }

      return clauses;
    });

    return DDInterInteractionModel.find({
      isActive: true,
      $or: orClauses,
    })
      .select("-__v")
      .lean<DDInterRecord[]>();
  };

  const results: DDInterRecord[] = [];
  const concurrency = useIndexedNormalized ? MAX_DDINTER_CONCURRENT_CHUNKS : 1;

  for (let i = 0; i < chunks.length; i += concurrency) {
    const batch = chunks.slice(i, i + concurrency);
    const batchResults = await Promise.all(batch.map(queryChunk));
    for (const chunkResults of batchResults) {
      results.push(...chunkResults);
    }
  }

  return results;
}

const CANONICAL_ANSWER_KEY_SET = new Set<string>(ALL_ANSWER_KEYS);

/**
 * Strips any legacy non-canonical answer keys (e.g., `onset`, `drugLevelEffect`,
 * `warningSymptoms`) from stored clinical explanation documents so API responses
 * strictly expose only the canonical nine questions (Q1–Q9).
 * Does not mutate MongoDB records.
 */
export function sanitizeClinicalExplanationAnswers<
  T extends Record<string, unknown>,
>(explanation: T): T {
  const rawAnswers = explanation.answers;
  if (!rawAnswers || typeof rawAnswers !== "object" || Array.isArray(rawAnswers)) {
    return explanation;
  }

  const sanitizedAnswers: Partial<Record<AnswerKey, unknown>> = {};
  for (const key of ALL_ANSWER_KEYS) {
    if (Object.prototype.hasOwnProperty.call(rawAnswers, key)) {
      sanitizedAnswers[key] = (rawAnswers as Record<string, unknown>)[key];
    }
  }

  // Defensive check: ensure only canonical keys exist
  const extraKeys = Object.keys(rawAnswers).filter(
    (k) => !CANONICAL_ANSWER_KEY_SET.has(k),
  );
  if (extraKeys.length === 0) {
    return explanation;
  }

  return {
    ...explanation,
    answers: sanitizedAnswers,
  };
}

export type IngredientPairResult = {
  firstIngredientRxNormCui: string;
  secondIngredientRxNormCui: string;
  firstIngredientName?: string;
  secondIngredientName?: string;
  interaction?: unknown;
  ddinterInteraction?: DDInterRecord;
  clinicalExplanation?: unknown;
};

export type MedicationPairResult = {
  firstMedicationRxNormCui: string;
  secondMedicationRxNormCui: string;
  firstSelectionKey?: string;
  secondSelectionKey?: string;
  firstSelectedBrand?: string;
  secondSelectedBrand?: string;
  firstMedicationIngredients: string[];
  secondMedicationIngredients: string[];
  interaction?: unknown;
  ddinterInteraction?: DDInterRecord;
  clinicalExplanation?: unknown;
  ingredientPairResults?: IngredientPairResult[];
  lookupStatus?: "evaluated" | "unmapped_ingredient";
};

export function evaluateMedicationPair({
  firstMedication,
  secondMedication,
  firstSelectionKey,
  secondSelectionKey,
  firstSelectedBrand,
  secondSelectedBrand,
  firstIngredients,
  secondIngredients,
  interactions,
  clinicalExplanations,
  ddinterByPairKey,
  dailyMedEvidence,
  ingredientNames,
  canonicalIngredientIds,
  classificationsByIngredient,
}: {
  firstMedication: string;
  secondMedication: string;
  firstSelectionKey?: string;
  secondSelectionKey?: string;
  firstSelectedBrand?: string;
  secondSelectedBrand?: string;
  firstIngredients: string[];
  secondIngredients: string[];
  interactions: Array<{ firstRxNormCui: string; secondRxNormCui: string; [key: string]: unknown }>;
  clinicalExplanations: Array<{ firstIngredientRxNormCui: string; secondIngredientRxNormCui: string; [key: string]: unknown }>;
  ddinterByPairKey: Map<string, DDInterRecord>;
  dailyMedEvidence: Array<{ ingredientRxNormCui: string; [key: string]: unknown }>;
  ingredientNames: Map<string, string>;
  canonicalIngredientIds?: Set<string>;
  classificationsByIngredient?: Map<string, RxClassEntry[]>;
}): MedicationPairResult {
  const ingredientPairResults: IngredientPairResult[] = [];
  const seenIngredientPairs = new Set<string>();

  for (const firstIngredient of firstIngredients) {
    for (const secondIngredient of secondIngredients) {
      // Prevent false self-interactions when two medications share an active ingredient
      if (firstIngredient === secondIngredient) {
        continue;
      }

      const [
        firstIngredientCui,
        secondIngredientCui,
      ] = sortPair(
        firstIngredient,
        secondIngredient,
      );

      const pairDedupeKey = `${firstIngredientCui}:::${secondIngredientCui}`;
      if (seenIngredientPairs.has(pairDedupeKey)) {
        continue;
      }
      seenIngredientPairs.add(pairDedupeKey);

      const canQueryCanonicalPairDb =
        !canonicalIngredientIds ||
        (canonicalIngredientIds.has(firstIngredientCui) &&
          canonicalIngredientIds.has(secondIngredientCui));

      /*
       * TWOSIDES for this specific canonical ingredient pair
       */
      const pairInteraction = canQueryCanonicalPairDb
        ? interactions.find(
            (interaction) =>
              (interaction.firstRxNormCui ===
                firstIngredientCui &&
              interaction.secondRxNormCui ===
                secondIngredientCui) ||
              (interaction.firstRxNormCui ===
                secondIngredientCui &&
              interaction.secondRxNormCui ===
                firstIngredientCui),
          )
        : undefined;

      /*
       * Pre-seeded clinical explanation for this specific canonical ingredient pair
       */
      const pairClinicalExplanation = canQueryCanonicalPairDb
        ? clinicalExplanations.find(
            (explanation) =>
              (explanation.firstIngredientRxNormCui ===
                firstIngredientCui &&
              explanation.secondIngredientRxNormCui ===
                secondIngredientCui) ||
              (explanation.firstIngredientRxNormCui ===
                secondIngredientCui &&
              explanation.secondIngredientRxNormCui ===
                firstIngredientCui),
          )
        : undefined;

      /*
       * DailyMed evidence specific to this ingredient pair
       */
      const evidenceForPair =
        dailyMedEvidence.filter(
          (evidence) =>
            evidence.ingredientRxNormCui ===
              firstIngredientCui ||
            evidence.ingredientRxNormCui ===
              secondIngredientCui,
        );

      /*
       * DDInter for this specific ingredient pair
       */
      const firstName =
        ingredientNames.get(
          firstIngredientCui,
        );

      const secondName =
        ingredientNames.get(
          secondIngredientCui,
        );

      let pairDDInter: DDInterRecord | undefined;
      if (firstName && secondName) {
        for (const key of getDDInterAliasPairKeys(firstName, secondName)) {
          const hit = ddinterByPairKey.get(key);
          if (hit) {
            pairDDInter = hit;
            break;
          }
        }
      }
      if (!pairDDInter && canQueryCanonicalPairDb) {
        pairDDInter = ddinterByPairKey.get(
          `CUI:${firstIngredientCui}:::${secondIngredientCui}`,
        );
      }

      /*
       * Build synthesized explanation strictly from this ingredient pair's evidence
       * (exact pair -> verified NLM RxClass drug-class -> not reported; zero hardcoded pairs)
       */
      const pairSynthesizedExplanation =
        buildInteractionExplanation(
          firstIngredientCui,
          secondIngredientCui,
          pairDDInter,
          evidenceForPair as Parameters<
            typeof buildInteractionExplanation
          >[3],
          ingredientNames,
          {
            aliasesA: firstName ? getDDInterNameLookupCandidates(firstName) : undefined,
            aliasesB: secondName ? getDDInterNameLookupCandidates(secondName) : undefined,
            drugAClasses: classificationsByIngredient?.get(firstIngredientCui),
            drugBClasses: classificationsByIngredient?.get(secondIngredientCui),
          },
        );

      ingredientPairResults.push({
        firstIngredientRxNormCui:
          firstIngredientCui,
        secondIngredientRxNormCui:
          secondIngredientCui,
        firstIngredientName:
          firstName,
        secondIngredientName:
          secondName,
        interaction:
          pairInteraction,
        ddinterInteraction:
          pairDDInter,
        clinicalExplanation:
          pairSynthesizedExplanation ??
          (pairClinicalExplanation
            ? sanitizeClinicalExplanationAnswers(pairClinicalExplanation)
            : undefined),
      });
    }
  }

  // Representative pair for backwards compatibility with single-pair consumers:
  // Select the ingredient pair with the highest clinical severity so top-level
  // medication pair summaries never contradict underlying ingredient-pair findings.
  const representativePair =
    ingredientPairResults
      .slice()
      .sort((a, b) => {
        const rankA =
          getDDInterSeverityRank(a.ddinterInteraction?.level) +
          (a.interaction ? 0.5 : 0);
        const rankB =
          getDDInterSeverityRank(b.ddinterInteraction?.level) +
          (b.interaction ? 0.5 : 0);
        return rankB - rankA;
      })[0] ?? ingredientPairResults[0];

  const isUnmapped =
    firstIngredients.length === 0 || secondIngredients.length === 0;

  return {
    firstMedicationRxNormCui:
      firstMedication,
    secondMedicationRxNormCui:
      secondMedication,
    ...(firstSelectionKey ? { firstSelectionKey } : {}),
    ...(secondSelectionKey ? { secondSelectionKey } : {}),
    ...(firstSelectedBrand ? { firstSelectedBrand } : {}),
    ...(secondSelectedBrand ? { secondSelectedBrand } : {}),
    firstMedicationIngredients:
      firstIngredients,
    secondMedicationIngredients:
      secondIngredients,
    interaction:
      representativePair?.interaction,
    ddinterInteraction:
      representativePair?.ddinterInteraction,
    clinicalExplanation:
      representativePair?.clinicalExplanation,
    ingredientPairResults,
    lookupStatus: isUnmapped ? "unmapped_ingredient" : "evaluated",
  };
}

export const MAX_INTERACTION_MEDICATIONS = 20;
export const MAX_INTERACTION_INGREDIENT_PAIRS = 400;

export const MAX_DAILYMED_RAW_CACHE_ENTRIES = 256;
export const MAX_DAILYMED_RAW_CACHE_BYTES = 12 * 1024 * 1024; // 12 MiB conservative RAM budget
export const DAILYMED_RAW_CACHE_TTL_MS = 10 * 60_000;

type DailyMedRawDoc = {
  _id: unknown;
  ingredientRxNormCui: string;
  ingredientName?: string;
  setId?: string;
  labelTitle?: string;
  publishedDate?: string;
  sections?: Array<{ title?: string; text?: string }>;
  source?: unknown;
  updatedAt?: Date | string;
};

type CachedDailyMedRawEntry = {
  versionKey: string;
  expiresAtMs: number;
  estimatedBytes: number;
  doc: DailyMedRawDoc;
};

const dailyMedRawCache = new Map<string, CachedDailyMedRawEntry>();
let dailyMedRawBytes = 0;
let dailyMedRawHits = 0;
let dailyMedRawMisses = 0;
let dailyMedRawInvalidations = 0;
let dailyMedRawEvictions = 0;

/**
 * Estimates the serialized UTF-8 byte footprint (plus small per-entry/section overhead)
 * of a cached DailyMed raw document using Buffer.byteLength.
 */
export function estimateDailyMedRawDocBytes(doc: DailyMedRawDoc): number {
  let bytes = 256; // base entry/object overhead
  const addStr = (val: unknown): void => {
    if (typeof val === "string") {
      bytes += Buffer.byteLength(val, "utf8");
    }
  };
  addStr(doc.ingredientRxNormCui);
  addStr(doc.ingredientName);
  addStr(doc.setId);
  addStr(doc.labelTitle);
  addStr(doc.publishedDate);
  if (Array.isArray(doc.sections)) {
    for (const sec of doc.sections) {
      bytes += 64;
      addStr(sec?.title);
      addStr(sec?.text);
    }
  }
  if (doc.source !== undefined) {
    try {
      bytes += Buffer.byteLength(JSON.stringify(doc.source), "utf8");
    } catch {
      bytes += 128;
    }
  }
  return bytes;
}

/**
 * Clears the metadata-validated in-process DailyMed raw-document cache.
 */
export function clearDailyMedRawCache(): void {
  dailyMedRawCache.clear();
  dailyMedRawBytes = 0;
  dailyMedRawHits = 0;
  dailyMedRawMisses = 0;
  dailyMedRawInvalidations = 0;
  dailyMedRawEvictions = 0;
}

export function getDailyMedRawCacheStats(): {
  size: number;
  maxEntries: number;
  estimatedBytes: number;
  maxBytes: number;
  ttlMs: number;
  hits: number;
  misses: number;
  invalidations: number;
  evictions: number;
} {
  return {
    size: dailyMedRawCache.size,
    maxEntries: MAX_DAILYMED_RAW_CACHE_ENTRIES,
    estimatedBytes: dailyMedRawBytes,
    maxBytes: MAX_DAILYMED_RAW_CACHE_BYTES,
    ttlMs: DAILYMED_RAW_CACHE_TTL_MS,
    hits: dailyMedRawHits,
    misses: dailyMedRawMisses,
    invalidations: dailyMedRawInvalidations,
    evictions: dailyMedRawEvictions,
  };
}

function getDailyMedRawDbKey(): string {
  const dbName = mongoose.connection.db?.databaseName ?? "unknown";
  const colName = DailyMedEvidenceModel.collection?.collectionName ?? "dailymedevidence";
  return `${dbName}:${colName}`;
}

function buildDailyMedVersionKey(meta: {
  ingredientRxNormCui?: string;
  setId?: string;
  publishedDate?: string;
  updatedAt?: Date | string;
}): string {
  const updatedIso =
    meta.updatedAt instanceof Date
      ? meta.updatedAt.toISOString()
      : String(meta.updatedAt ?? "");
  return `${meta.ingredientRxNormCui ?? ""}|${meta.setId ?? ""}|${meta.publishedDate ?? ""}|${updatedIso}`;
}

/**
 * Fetches DailyMed evidence using a two-stage metadata-validated cache:
 * 1. Fetches only lightweight version metadata (~31 KB for all 174 docs).
 * 2. Downloads full .sections payloads exclusively for missing, expired, or changed documents.
 *
 * Ensures zero stale or deleted records can ever be served while avoiding
 * multi-MB repeated Atlas->Render transfers.
 */
export async function fetchFreshDailyMedEvidence(
  dailyMedQueryKeys: string[],
): Promise<DailyMedRawDoc[]> {
  if (dailyMedQueryKeys.length === 0) {
    return [];
  }

  const metaDocs = await DailyMedEvidenceModel.find({
    ingredientRxNormCui: { $in: dailyMedQueryKeys },
  })
    .select("ingredientRxNormCui setId publishedDate updatedAt")
    .lean<DailyMedRawDoc[]>();

  if (metaDocs.length === 0) {
    return [];
  }

  const dbKey = getDailyMedRawDbKey();
  const now = Date.now();
  const docsById = new Map<string, DailyMedRawDoc>();
  const idsToFetch: unknown[] = [];
  const versionKeyById = new Map<string, string>();

  for (const meta of metaDocs) {
    const idKey = String(meta._id);
    const cacheKey = `${dbKey}:${idKey}`;
    const versionKey = buildDailyMedVersionKey(meta);
    versionKeyById.set(idKey, versionKey);

    // Backwards-compatible fast path for unit-test mocks that already embed sections.
    if (Array.isArray(meta.sections)) {
      docsById.set(idKey, meta);
      continue;
    }

    const existing = dailyMedRawCache.get(cacheKey);
    if (existing) {
      if (existing.versionKey === versionKey && now < existing.expiresAtMs) {
        dailyMedRawHits++;
        dailyMedRawCache.delete(cacheKey);
        dailyMedRawCache.set(cacheKey, existing);
        docsById.set(idKey, existing.doc);
        continue;
      }
      dailyMedRawCache.delete(cacheKey);
      dailyMedRawBytes = Math.max(0, dailyMedRawBytes - existing.estimatedBytes);
      dailyMedRawInvalidations++;
    }

    dailyMedRawMisses++;
    idsToFetch.push(meta._id);
  }

  if (idsToFetch.length > 0) {
    const fetchedDocs = await DailyMedEvidenceModel.find({
      _id: { $in: idsToFetch },
    })
      .select(
        "ingredientRxNormCui ingredientName setId labelTitle publishedDate sections source updatedAt",
      )
      .lean<DailyMedRawDoc[]>();

    for (const doc of fetchedDocs) {
      const idKey = String(doc._id);
      const cacheKey = `${dbKey}:${idKey}`;
      const versionKey = versionKeyById.get(idKey) ?? buildDailyMedVersionKey(doc);

      const estimatedBytes = estimateDailyMedRawDocBytes(doc);

      // Do not cache pathological single documents larger than the entire cache budget,
      // avoiding wiping out warm entries for unrelated ingredients.
      if (estimatedBytes > MAX_DAILYMED_RAW_CACHE_BYTES) {
        docsById.set(idKey, doc);
        continue;
      }

      const previous = dailyMedRawCache.get(cacheKey);
      if (previous) {
        dailyMedRawCache.delete(cacheKey);
        dailyMedRawBytes = Math.max(0, dailyMedRawBytes - previous.estimatedBytes);
      }

      while (
        dailyMedRawCache.size >= MAX_DAILYMED_RAW_CACHE_ENTRIES ||
        (dailyMedRawBytes + estimatedBytes > MAX_DAILYMED_RAW_CACHE_BYTES &&
          dailyMedRawCache.size > 0)
      ) {
        const oldestKey = dailyMedRawCache.keys().next().value;
        if (oldestKey === undefined) break;
        const oldestEntry = dailyMedRawCache.get(oldestKey);
        dailyMedRawCache.delete(oldestKey);
        if (oldestEntry) {
          dailyMedRawBytes = Math.max(0, dailyMedRawBytes - oldestEntry.estimatedBytes);
        }
        dailyMedRawEvictions++;
      }

      dailyMedRawCache.set(cacheKey, {
        versionKey,
        expiresAtMs: now + DAILYMED_RAW_CACHE_TTL_MS,
        estimatedBytes,
        doc,
      });
      dailyMedRawBytes += estimatedBytes;
      docsById.set(idKey, doc);
    }
  }

  const ordered: DailyMedRawDoc[] = [];
  for (const meta of metaDocs) {
    const resolved = docsById.get(String(meta._id));
    if (resolved) {
      ordered.push(resolved);
    }
  }
  return ordered;
}

interactionRouter.post("/check", async (request, response) => {
  try {
    if (
      !request.body ||
      typeof request.body !== "object" ||
      Array.isArray(request.body)
    ) {
      return response.status(400).json({
        message: "A valid JSON request body is required.",
      });
    }

    const body =
      request.body as CheckInteractionsRequest;

    if (
      !Array.isArray(body.rxNormCuis) ||
      body.rxNormCuis.length < 2
    ) {
      return response.status(400).json({
        message:
          "At least two RxNorm CUI values are required.",
      });
    }

    if (body.rxNormCuis.length > MAX_INTERACTION_MEDICATIONS) {
      return response.status(400).json({
        message: `At most ${MAX_INTERACTION_MEDICATIONS} RxNorm CUI values are allowed per request.`,
      });
    }

    if (
      body.rxNormCuis.some(
        (item) => typeof item !== "string" || !item.trim(),
      )
    ) {
      return response.status(400).json({
        message: "All rxNormCuis entries must be non-empty strings.",
      });
    }

    if (
      Array.isArray(body.medications) &&
      body.medications.length > MAX_INTERACTION_MEDICATIONS
    ) {
      return response.status(400).json({
        message: `At most ${MAX_INTERACTION_MEDICATIONS} medications are allowed per request.`,
      });
    }

    if (
      body.identifierSources &&
      typeof body.identifierSources === "object" &&
      !Array.isArray(body.identifierSources) &&
      Object.keys(body.identifierSources).length > MAX_INTERACTION_MEDICATIONS * 2
    ) {
      return response.status(400).json({
        message: `Too many identifierSources entries (maximum ${MAX_INTERACTION_MEDICATIONS * 2}).`,
      });
    }

    const requestDefaultNamespace = body.identifierNamespace
      ? parseIdentifierNamespace(body.identifierNamespace)
      : undefined;
    const requestDefaultSource = body.identifierSource
      ? parseIdentifierSource(body.identifierSource, "api_request")
      : undefined;

    const identifierSourcesMap = new Map<
      string,
      {
        namespace?: IdentifierNamespace;
        source?: IdentifierSource;
        expectedName?: string;
      }
    >();

    if (body.identifierSources && typeof body.identifierSources === "object") {
      for (const [rawKey, meta] of Object.entries(body.identifierSources)) {
        const cleanId = String(rawKey ?? "").trim();
        if (!cleanId || !meta || typeof meta !== "object") continue;
        identifierSourcesMap.set(cleanId, {
          namespace: meta.namespace
            ? parseIdentifierNamespace(meta.namespace)
            : requestDefaultNamespace,
          source: meta.source
            ? parseIdentifierSource(meta.source, "api_request")
            : requestDefaultSource,
          expectedName: meta.name ? String(meta.name).trim() : undefined,
        });
      }
    }

    type NormalizedRequestedSelection = {
      rxNormCui: string;
      selectionKey: string;
      namespace: IdentifierNamespace;
      source: IdentifierSource;
      expectedName?: string;
      conceptType?: "SCD" | "SBD";
      selectedBrand?: string;
      scdRxNormCui?: string;
    };

    const rawSelections: NormalizedRequestedSelection[] = [];
    if (Array.isArray(body.medications) && body.medications.length > 0) {
      for (const item of body.medications) {
        const cleanId = String(item?.rxNormCui ?? "").trim();
        if (!cleanId) continue;
        const sourceFallback = identifierSourcesMap.get(cleanId);
        const namespace = item.identifierNamespace
          ? parseIdentifierNamespace(item.identifierNamespace)
          : sourceFallback?.namespace ?? requestDefaultNamespace ?? "unknown";
        const source =
          item.identifierSource || item.source
            ? parseIdentifierSource(item.identifierSource ?? item.source, "api_request")
            : sourceFallback?.source ?? requestDefaultSource ?? "api_request";
        const expectedName =
          (item.name ? String(item.name).trim() : undefined) ??
          sourceFallback?.expectedName;
        const conceptType =
          item.conceptType === "SCD" || item.conceptType === "SBD"
            ? item.conceptType
            : undefined;
        const selectedBrand = item.selectedBrand
          ? String(item.selectedBrand).trim() || undefined
          : undefined;
        const scdRxNormCui = item.scdRxNormCui
          ? String(item.scdRxNormCui).trim() || undefined
          : undefined;
        const selectionKey =
          (item.selectionKey ? String(item.selectionKey).trim() : "") ||
          `${conceptType ?? ""}:${namespace}:${cleanId}:${selectedBrand ?? ""}`;

        rawSelections.push({
          rxNormCui: cleanId,
          selectionKey,
          namespace,
          source,
          expectedName,
          conceptType,
          selectedBrand,
          scdRxNormCui,
        });
      }
    }

    const dedupedSelections: NormalizedRequestedSelection[] = [];
    const seenSelectionKeys = new Set<string>();

    if (rawSelections.length > 0) {
      for (const sel of rawSelections) {
        if (!seenSelectionKeys.has(sel.selectionKey)) {
          seenSelectionKeys.add(sel.selectionKey);
          dedupedSelections.push(sel);
        }
      }
    } else {
      for (const rawId of body.rxNormCuis) {
        const cleanId = String(rawId ?? "").trim();
        if (!cleanId || seenSelectionKeys.has(cleanId)) continue;
        seenSelectionKeys.add(cleanId);
        const prov = identifierSourcesMap.get(cleanId);
        dedupedSelections.push({
          rxNormCui: cleanId,
          selectionKey: cleanId,
          namespace: prov?.namespace ?? requestDefaultNamespace ?? "unknown",
          source: prov?.source ?? requestDefaultSource ?? "api_request",
          expectedName: prov?.expectedName,
        });
      }
    }

    if (dedupedSelections.length < 2) {
      return response.status(400).json({
        message:
          "At least two unique RxNorm CUI values are required.",
      });
    }

    if (dedupedSelections.length > MAX_INTERACTION_MEDICATIONS) {
      return response.status(400).json({
        message: `At most ${MAX_INTERACTION_MEDICATIONS} unique medications are allowed per request.`,
      });
    }

    const selectedScdIds = dedupedSelections.map((sel) => sel.rxNormCui);

    /*
     * =====================================================
     * 1. Resolve medication-to-ingredient mappings with
     *    strict namespace provenance & DB stage awareness
     * =====================================================
     */

    const scopedInputs: ScopedIdentifierInput[] = dedupedSelections.map((sel) => ({
      identifier: sel.rxNormCui,
      requestKey: sel.selectionKey,
      namespace: sel.namespace,
      source: sel.source,
      expectedName: sel.expectedName,
      conceptType: sel.conceptType,
      selectedBrand: sel.selectedBrand,
      scdRxNormCui: sel.scdRxNormCui,
    }));

    const resolution = await resolveDrugIdentifiersBatch(scopedInputs);

    const medicationIngredients = new Map<string, string[]>();
    const canonicalIngredientIds = new Set<string>();
    const ingredientNames = new Map<string, string>();
    const resolvedIngredientsByCui = new Map<
      string,
      { rxNormCui: string; rxAui?: string; ingredientName: string; canonicalResolved: boolean }
    >();

    for (const sel of dedupedSelections) {
      medicationIngredients.set(sel.selectionKey, []);
    }

    for (const entry of resolution.entries) {
      // Never populate guessed ingredients for ambiguous collision identifiers
      if (entry.status === "ambiguous_namespace_collision") {
        continue;
      }

      const medKey = entry.requestKey ?? entry.requestedIdentifier;
      const medIngs = medicationIngredients.get(medKey);
      if (!medIngs) continue;

      for (const ing of entry.ingredients) {
        if (!medIngs.includes(ing.rxNormCui)) {
          medIngs.push(ing.rxNormCui);
        }
        if (ing.canonicalResolved) {
          canonicalIngredientIds.add(ing.rxNormCui);
        }
        if (ing.ingredientName && !ingredientNames.has(ing.rxNormCui)) {
          ingredientNames.set(ing.rxNormCui, ing.ingredientName);
        }
        const existingIng = resolvedIngredientsByCui.get(ing.rxNormCui);
        if (!existingIng || (!existingIng.rxAui && ing.rxAui)) {
          resolvedIngredientsByCui.set(ing.rxNormCui, {
            rxNormCui: ing.rxNormCui,
            rxAui: ing.rxAui,
            ingredientName: ing.ingredientName,
            canonicalResolved: ing.canonicalResolved,
          });
        }
      }
    }

    const uniqueIngredientIds = [...resolvedIngredientsByCui.keys()];
    const uniqueCanonicalIngredientIds = [...canonicalIngredientIds];

    /*
     * =====================================================
     * 2. Generate canonical & cross-medication ingredient pairs
     *    and enforce expanded combination-product pair budget
     * =====================================================
     */

    const interactionPairs: InteractionPair[] = [];

    for (
      let firstIndex = 0;
      firstIndex < uniqueCanonicalIngredientIds.length;
      firstIndex++
    ) {
      for (
        let secondIndex = firstIndex + 1;
        secondIndex < uniqueCanonicalIngredientIds.length;
        secondIndex++
      ) {
        if (
          uniqueCanonicalIngredientIds[firstIndex] ===
          uniqueCanonicalIngredientIds[secondIndex]
        ) {
          continue;
        }
        const [firstRxNormCui, secondRxNormCui] = sortPair(
          uniqueCanonicalIngredientIds[firstIndex],
          uniqueCanonicalIngredientIds[secondIndex],
        );

        interactionPairs.push({
          firstRxNormCui,
          secondRxNormCui,
        });
      }
    }

    const candidateNamePairs: CandidateNamePair[] = [];
    const seenCandidateCrossKeys = new Set<string>();

    for (let i = 0; i < dedupedSelections.length; i++) {
      for (let j = i + 1; j < dedupedSelections.length; j++) {
        const firstIngs =
          medicationIngredients.get(dedupedSelections[i].selectionKey) ?? [];
        const secondIngs =
          medicationIngredients.get(dedupedSelections[j].selectionKey) ?? [];
        for (const aCui of firstIngs) {
          for (const bCui of secondIngs) {
            if (aCui === bCui) continue;
            const [firstCui, secondCui] = sortPair(aCui, bCui);
            const pairKey = `${firstCui}:::${secondCui}`;
            if (seenCandidateCrossKeys.has(pairKey)) continue;
            seenCandidateCrossKeys.add(pairKey);

            const firstName = ingredientNames.get(firstCui);
            const secondName = ingredientNames.get(secondCui);
            if (firstName && secondName) {
              candidateNamePairs.push({
                firstName,
                secondName,
                firstCanonicalRxNormCui: canonicalIngredientIds.has(firstCui)
                  ? firstCui
                  : undefined,
                secondCanonicalRxNormCui: canonicalIngredientIds.has(secondCui)
                  ? secondCui
                  : undefined,
              });
            }
          }
        }
      }
    }

    const expandedIngredientPairCount = Math.max(
      interactionPairs.length,
      seenCandidateCrossKeys.size,
    );
    if (expandedIngredientPairCount > MAX_INTERACTION_INGREDIENT_PAIRS) {
      return response.status(400).json({
        code: "MAX_INGREDIENT_PAIRS_EXCEEDED",
        expandedIngredientPairs: expandedIngredientPairCount,
        maxIngredientPairs: MAX_INTERACTION_INGREDIENT_PAIRS,
        uniqueIngredientCount: uniqueIngredientIds.length,
        message: `This regimen expands to ${expandedIngredientPairCount} unique active-ingredient pairs (maximum ${MAX_INTERACTION_INGREDIENT_PAIRS} per analysis request), which can occur with multi-ingredient combination products, vaccines, or nutrient solutions. To avoid incomplete screening, no pairs were skipped — please split the regimen into smaller groups and analyze again.`,
      });
    }

    /*
     * =====================================================
     * 3–6. Parallelize genuinely independent DB lookups:
     *   3. TWOSIDES summaries
     *   4. Pre-seeded clinical explanations
     *   5. Metadata-validated DailyMed evidence
     *   6. DDInter batched interactions (capability-aware)
     * =====================================================
     */

    const twosidesQueryPairs = interactionPairs.flatMap((pair) => [
      {
        firstRxNormCui: pair.firstRxNormCui,
        secondRxNormCui: pair.secondRxNormCui,
      },
      {
        firstRxNormCui: pair.secondRxNormCui,
        secondRxNormCui: pair.firstRxNormCui,
      },
    ]);

    const clinicalExplanationQueryPairs = interactionPairs.flatMap((pair) => [
      {
        firstIngredientRxNormCui: pair.firstRxNormCui,
        secondIngredientRxNormCui: pair.secondRxNormCui,
      },
      {
        firstIngredientRxNormCui: pair.secondRxNormCui,
        secondIngredientRxNormCui: pair.firstRxNormCui,
      },
    ]);

    const resolvedIngredientList = [...resolvedIngredientsByCui.values()];
    const { queryKeys: dailyMedQueryKeys, cuiToExpectedAuis } =
      buildDailyMedCandidateKeys(resolvedIngredientList);

    const [
      interactions,
      rawClinicalExplanations,
      rawDailyMedRecords,
      ddinterBundle,
      rawClassificationRows,
    ] = await Promise.all([
      twosidesQueryPairs.length > 0
        ? DrugPairSummaryModel.find({
            $or: twosidesQueryPairs,
          })
            .select("-__v")
            .lean()
        : Promise.resolve([]),
      clinicalExplanationQueryPairs.length > 0
        ? ClinicalInteractionExplanationModel.find({
            $or: clinicalExplanationQueryPairs,
          })
            .select("-__v")
            .lean()
        : Promise.resolve([]),
      fetchFreshDailyMedEvidence(dailyMedQueryKeys),
      (async () => {
        const capabilities = await getDDInterQueryCapabilities();
        const records = await fetchBatchedDDInterInteractions(
          candidateNamePairs,
          capabilities,
        );
        return { capabilities, records };
      })(),
      uniqueCanonicalIngredientIds.length > 0 && mongoose.connection.readyState === 1
        ? getActiveDrugClassificationModel()
            .find({
              ingredientRxNormCui: { $in: uniqueCanonicalIngredientIds },
              isActive: true,
              classType: { $in: ALLOWED_CLASS_TYPES },
              sourceName: { $in: ALLOWED_CLASS_SOURCES },
              rela: {
                $in: [
                  /^has_epc$/i,
                  /^has_moa$/i,
                  /^has_pe$/i,
                  /^has_vaclass$/i,
                  /^has_vaclass_extended$/i,
                ],
              },
              className: { $not: /^unknown\b/i },
            })
            .select("ingredientRxNormCui className classType sourceName rela isActive")
            .lean<RxClassEntry[]>()
            .catch(() => [] as RxClassEntry[])
        : Promise.resolve([] as RxClassEntry[]),
    ]);

    const classificationsByIngredient = new Map<string, RxClassEntry[]>();
    for (const row of rawClassificationRows) {
      const cui = String(row.ingredientRxNormCui ?? "").trim();
      if (!cui) continue;
      const list = classificationsByIngredient.get(cui) ?? [];
      list.push(row);
      classificationsByIngredient.set(cui, list);
    }

    const clinicalExplanations = rawClinicalExplanations.map((doc) =>
      sanitizeClinicalExplanationAnswers(doc as Record<string, unknown>) as typeof doc,
    );

    // Re-key matched DailyMed docs safely onto canonical ingredient RxCUIs in memory
    // without mutating database documents or leaking colliding AUI/CUI records.
    const dailyMedEvidence: typeof rawDailyMedRecords = [];
    const seenDailyMedSetKey = new Set<string>();

    for (const ing of resolvedIngredientList) {
      const matchedForIng = rawDailyMedRecords.filter((rec) =>
        matchDailyMedRecordToIngredient(
          rec,
          ing,
          cuiToExpectedAuis,
          resolution.databaseStage,
        ),
      );
      matchedForIng.sort((a, b) =>
        a.ingredientRxNormCui === ing.rxNormCui
          ? -1
          : b.ingredientRxNormCui === ing.rxNormCui
            ? 1
            : 0,
      );
      for (const rec of matchedForIng) {
        const dedupeKey = `${ing.rxNormCui}:::${String(rec.setId ?? rec._id)}`;
        if (seenDailyMedSetKey.has(dedupeKey)) continue;
        seenDailyMedSetKey.add(dedupeKey);
        dailyMedEvidence.push({
          ...rec,
          ingredientRxNormCui: ing.rxNormCui,
        });
      }
    }

    // Bounded, strictly READ-ONLY live NLM DailyMed fallback for small-to-medium requests (<=28 pairs, i.e. <=8 drugs)
    // when active ingredients have zero cached SINGLE-INGREDIENT MongoDB DailyMed labels.
    // Never writes to MongoDB; cached in-memory inside dailymedService with TTL/LRU.
    const allowLiveFallback =
      process.env.DAILYMED_LIVE_FALLBACK !== "false" &&
      interactionPairs.length <= 28 &&
      expandedIngredientPairCount <= 28;
    if (allowLiveFallback) {
      const singleCoveredIngCuis = new Set(
        dailyMedEvidence
          .filter(
            (d) =>
              !isCombinationDailyMedLabel(
                String(d.labelTitle ?? ""),
                String(d.ingredientName ?? ""),
              ),
          )
          .map((d) => d.ingredientRxNormCui),
      );
      const missingForLive = resolvedIngredientList
        .filter(
          (ing) =>
            ing.canonicalResolved &&
            !singleCoveredIngCuis.has(ing.rxNormCui) &&
            ing.ingredientName &&
            !/^\d+$/.test(ing.ingredientName),
        )
        .slice(0, 6);

      if (missingForLive.length > 0) {
        const liveBundles = await Promise.all(
          missingForLive.map((ing) =>
            fetchLiveDailyMedEvidenceReadOnly(ing.rxNormCui, ing.ingredientName, {
              maxLabels: 3,
              selectedIngredientCount: 1,
              aliases: getDDInterNameLookupCandidates(ing.ingredientName),
            }).catch(() => []),
          ),
        );
        for (const bundle of liveBundles) {
          for (const rec of bundle) {
            const dedupeKey = `${rec.ingredientRxNormCui}:::${rec.setId}`;
            if (seenDailyMedSetKey.has(dedupeKey)) continue;
            seenDailyMedSetKey.add(dedupeKey);
            dailyMedEvidence.push({
              ...rec,
            });
          }
        }
      }
    }

    const { capabilities: ddinterCapabilities, records: ddinterInteractions } =
      ddinterBundle;

    const { ddinterByPairKey, ingredientsSeenInDdinter } =
      indexDDInterRecordsByPairKey(ddinterInteractions);

    // Check DDInter ingredient coverage only for ingredients not seen in pair hits.
    // Uses the cached active normalized drug-name set (~26 KB) instead of N+1 regex scans.
    const ddinterUnmappedIngredientNames: string[] = [];
    const unverifiedIngredients = resolvedIngredientList.filter(
      (ing) =>
        ing.ingredientName &&
        !getDDInterNameLookupCandidates(ing.ingredientName).some((candidate) =>
          ingredientsSeenInDdinter.has(candidate),
        ),
    );
    if (unverifiedIngredients.length > 0) {
      const activeNormalizedNames =
        await getDDInterActiveNormalizedNames(ddinterCapabilities);
      const cuiFallbackCandidates: typeof unverifiedIngredients = [];

      for (const ing of unverifiedIngredients) {
        if (
          getDDInterNameLookupCandidates(ing.ingredientName).some((candidate) =>
            activeNormalizedNames.has(candidate),
          )
        ) {
          continue;
        }
        if (ddinterCapabilities.hasPopulatedCuis && ing.canonicalResolved) {
          cuiFallbackCandidates.push(ing);
        } else {
          ddinterUnmappedIngredientNames.push(ing.ingredientName);
        }
      }

      if (cuiFallbackCandidates.length > 0) {
        await Promise.all(
          cuiFallbackCandidates.map(async (ing) => {
            const exists = await DDInterInteractionModel.exists({
              isActive: true,
              $or: [
                { firstDrugRxNormCui: ing.rxNormCui },
                { secondDrugRxNormCui: ing.rxNormCui },
              ],
            });
            if (!exists) {
              ddinterUnmappedIngredientNames.push(ing.ingredientName);
            }
          }),
        );
      }
    }

    /*
     * =====================================================
     * 7. Build medication-level results (no self-pairs)
     * =====================================================
     */

    const pairResults: MedicationPairResult[] = [];
    let selfPairsExcludedCount = 0;

    for (
      let firstIndex = 0;
      firstIndex < dedupedSelections.length;
      firstIndex++
    ) {
      for (
        let secondIndex = firstIndex + 1;
        secondIndex < dedupedSelections.length;
        secondIndex++
      ) {
        const firstSel = dedupedSelections[firstIndex];
        const secondSel = dedupedSelections[secondIndex];
        const firstMedication = firstSel.rxNormCui;
        const secondMedication = secondSel.rxNormCui;
        const firstEntry = resolution.entries[firstIndex];
        const secondEntry = resolution.entries[secondIndex];

        const firstIngredients =
          medicationIngredients.get(firstSel.selectionKey) ?? [];
        const secondIngredients =
          medicationIngredients.get(secondSel.selectionKey) ?? [];

        for (const a of firstIngredients) {
          for (const b of secondIngredients) {
            if (a === b) {
              selfPairsExcludedCount++;
            }
          }
        }

        const pairResult = evaluateMedicationPair({
          firstMedication,
          secondMedication,
          firstSelectionKey: firstSel.selectionKey,
          secondSelectionKey: secondSel.selectionKey,
          firstSelectedBrand: firstSel.selectedBrand ?? firstEntry?.selectedBrand,
          secondSelectedBrand: secondSel.selectedBrand ?? secondEntry?.selectedBrand,
          firstIngredients,
          secondIngredients,
          interactions,
          clinicalExplanations,
          ddinterByPairKey,
          dailyMedEvidence,
          ingredientNames,
          canonicalIngredientIds,
          classificationsByIngredient,
        });

        pairResults.push(pairResult);
      }
    }

    const mappingDiagnostics: MappingDiagnostics = buildMappingDiagnostics({
      databaseStage: resolution.databaseStage,
      entries: resolution.entries,
      ddinterUnmappedIngredientNames,
      selfPairsExcludedCount,
    });

    const duplicateIngredientSummary = detectDuplicateActiveIngredients(
      resolution.entries,
    );

    /*
     * =====================================================
     * 9. Return response
     * =====================================================
     */

    const citedDailyMedText = new Map<string, Set<string>>();
    for (const pairResult of pairResults) {
      const explanationsToScan = [
        pairResult.clinicalExplanation,
        ...(pairResult.ingredientPairResults?.map((ip) => ip.clinicalExplanation) ?? []),
      ];
      for (const explanationItem of explanationsToScan) {
        const explanation = explanationItem as {
          answers?: Record<string, {
            answer?: string;
            isFallback?: boolean;
            evidenceScope?: string;
            evidence?: Array<{
              sourceName?: string;
              sourceUrl?: string;
              sourceSection?: string;
            }>;
          }>;
        } | undefined;
        for (const answer of Object.values(explanation?.answers ?? {})) {
          const text = answer.answer?.trim();
          if (
            !text ||
            text === "Not established in the available evidence." ||
            answer.isFallback ||
            answer.evidenceScope === "not_reported" ||
            !answer.evidence?.length
          ) continue;
          for (const ref of answer.evidence ?? []) {
            if (ref.sourceName !== "DailyMed" || !ref.sourceUrl || !ref.sourceSection) continue;
            let setId: string | null = null;
            try {
              setId = new URL(ref.sourceUrl).searchParams.get("setid");
            } catch {
              // Ignore malformed URLs that cannot identify a cached label.
            }
            if (!setId) continue;
            const key = `${setId}|${ref.sourceSection}`;
            const texts = citedDailyMedText.get(key) ?? new Set<string>();
            texts.add(text);
            citedDailyMedText.set(key, texts);
          }
        }
      }
    }

    const compactDailyMedEvidence = dailyMedEvidence.map((record) => ({
      _id: record._id,
      ingredientRxNormCui: record.ingredientRxNormCui,
      ingredientName: record.ingredientName,
      setId: record.setId,
      labelTitle: record.labelTitle,
      publishedDate: record.publishedDate,
      source: record.source,
      sections: (record.sections ?? []).map((section: { title?: string; text?: string }) => {
        const key = `${record.setId}|${section.title ?? ""}`;
        const citedTexts = citedDailyMedText.get(key);
        if (!citedTexts?.size) {
          return {
            title: section.title,
            textSnippet: (section.text ?? "").slice(0, 280),
          };
        }
        const citedPreview = [...citedTexts].join(" ");
        return {
          title: section.title,
          textSnippet: citedPreview.slice(0, 360),
        };
      }),
    }));

    return response.json({
      selectedScdIds,
      ingredientIds: uniqueIngredientIds,
      checkedPairs: pairResults.length,
      pairResults,
      interactions,
      ddinterInteractions,
      clinicalExplanations,
      dailyMedEvidence: compactDailyMedEvidence,
      duplicateIngredients: duplicateIngredientSummary.findings,
      duplicateIngredientSummary,
      mappingDiagnostics,
    });
  } catch (error) {
    console.error("Interaction check failed:", error);

    return response.status(500).json({
      message: "Internal server error",
    });
  }
});

export default interactionRouter;
