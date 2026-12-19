import { Router } from "express";

import { DrugPairSummaryModel } from "../models/drugPairSummary.js";
import { ClinicalInteractionExplanationModel } from "../models/clinicalInteractionExplanation.js";
import { DDInterInteractionModel } from "../models/ddinterInteraction.js";
import { DailyMedEvidenceModel } from "../models/dailyMedEvidence.js";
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
  createMongooseRxNormStoreAdapter,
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
  ddinterIdB: string;
  drugB: string;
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

export type CandidateNamePair = {
  firstName: string;
  secondName: string;
  firstCanonicalRxNormCui?: string;
  secondCanonicalRxNormCui?: string;
};

export const MAX_DDINTER_BATCH_PAIRS = 25;

/**
 * Fetch DDInter records for candidate ingredient pairs using a bounded batched query.
 * Uses exact NFKC/whitespace-normalized name matching (and canonical ingredient CUIs when indexed)
 * without unsafe parenthetical or salt stripping.
 */
export async function fetchBatchedDDInterInteractions(
  candidatePairs: CandidateNamePair[],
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
    if (!seenPairKeys.has(pairKey)) {
      seenPairKeys.add(pairKey);
      uniqueCandidatePairs.push(pair);
    }
  }

  if (uniqueCandidatePairs.length === 0) {
    return [];
  }

  const results: DDInterRecord[] = [];

  for (let i = 0; i < uniqueCandidatePairs.length; i += MAX_DDINTER_BATCH_PAIRS) {
    const chunk = uniqueCandidatePairs.slice(i, i + MAX_DDINTER_BATCH_PAIRS);
    const orClauses = chunk.flatMap((pair) => {
      const patternA = buildExactNormalizedRegexPattern(pair.firstName);
      const patternB = buildExactNormalizedRegexPattern(pair.secondName);
      const clauses: Array<Record<string, unknown>> = [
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
      ];

      if (pair.firstCanonicalRxNormCui && pair.secondCanonicalRxNormCui) {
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

    const chunkResults = await DDInterInteractionModel.find({
      $or: orClauses,
      isActive: true,
    })
      .select("-__v")
      .lean<DDInterRecord[]>();

    results.push(...chunkResults);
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
        const pairKey = createNamePairKey(firstName, secondName);
        pairDDInter = ddinterByPairKey.get(pairKey);
      }
      if (!pairDDInter && canQueryCanonicalPairDb) {
        pairDDInter = ddinterByPairKey.get(
          `CUI:${firstIngredientCui}:::${secondIngredientCui}`,
        );
      }

      /*
       * Build synthesized explanation strictly from this ingredient pair's evidence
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

  function getSeverityRank(level?: string): number {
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

  // Representative pair for backwards compatibility with single-pair consumers:
  // Select the ingredient pair with the highest clinical severity so top-level
  // medication pair summaries never contradict underlying ingredient-pair findings.
  const representativePair =
    ingredientPairResults
      .slice()
      .sort((a, b) => {
        const rankA =
          getSeverityRank(a.ddinterInteraction?.level) +
          (a.interaction ? 0.5 : 0);
        const rankB =
          getSeverityRank(b.ddinterInteraction?.level) +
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
     * 2. Generate canonical ingredient pairs (no self-pairs)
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

    /*
     * =====================================================
     * 3. TWOSIDES evidence (canonical RxCUIs strictly)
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

    const interactions =
      twosidesQueryPairs.length > 0
        ? await DrugPairSummaryModel.find({
            $or: twosidesQueryPairs,
          })
            .select("-__v")
            .lean()
        : [];

    /*
     * =====================================================
     * 4. Clinical explanations (canonical RxCUIs strictly)
     * =====================================================
     */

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

    const rawClinicalExplanations =
      clinicalExplanationQueryPairs.length > 0
        ? await ClinicalInteractionExplanationModel.find({
            $or: clinicalExplanationQueryPairs,
          })
            .select("-__v")
            .lean()
        : [];
    const clinicalExplanations = rawClinicalExplanations.map((doc) =>
      sanitizeClinicalExplanationAnswers(doc as Record<string, unknown>) as typeof doc,
    );

    /*
     * =====================================================
     * 5. DailyMed evidence (cached, Stage 0 + Stage 3 safe)
     * =====================================================
     */

    const resolvedIngredientList = [...resolvedIngredientsByCui.values()];
    const { queryKeys: dailyMedQueryKeys, cuiToExpectedAuis } =
      buildDailyMedCandidateKeys(resolvedIngredientList);

    const rawDailyMedRecords =
      dailyMedQueryKeys.length > 0
        ? await DailyMedEvidenceModel.find({
            ingredientRxNormCui: { $in: dailyMedQueryKeys },
          })
            .select("-__v")
            .lean()
        : [];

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

    /*
     * =====================================================
     * 6. DDInter lookup (batched, exact normalized names)
     * =====================================================
     */

    const candidateNamePairs: CandidateNamePair[] = [];
    const candidateCrossPairs: Array<{ firstCui: string; secondCui: string }> = [];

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
            candidateCrossPairs.push({ firstCui, secondCui });
          }
        }
      }
    }

    const seenCandidateCrossKeys = new Set<string>();
    for (const pair of candidateCrossPairs) {
      const pairKey = `${pair.firstCui}:::${pair.secondCui}`;
      if (seenCandidateCrossKeys.has(pairKey)) continue;
      seenCandidateCrossKeys.add(pairKey);

      const firstName = ingredientNames.get(pair.firstCui);
      const secondName = ingredientNames.get(pair.secondCui);
      if (firstName && secondName) {
        candidateNamePairs.push({
          firstName,
          secondName,
          firstCanonicalRxNormCui: canonicalIngredientIds.has(pair.firstCui)
            ? pair.firstCui
            : undefined,
          secondCanonicalRxNormCui: canonicalIngredientIds.has(pair.secondCui)
            ? pair.secondCui
            : undefined,
        });
      }
    }

    const ddinterInteractions =
      await fetchBatchedDDInterInteractions(candidateNamePairs);

    const ddinterByPairKey = new Map<string, DDInterRecord>();
    const ingredientsSeenInDdinter = new Set<string>();

    for (const ddinter of ddinterInteractions) {
      const pairKey = createNamePairKey(ddinter.drugA, ddinter.drugB);
      ddinterByPairKey.set(pairKey, ddinter);
      if (ddinter.firstDrugRxNormCui && ddinter.secondDrugRxNormCui) {
        const [cuiA, cuiB] = sortPair(
          ddinter.firstDrugRxNormCui,
          ddinter.secondDrugRxNormCui,
        );
        ddinterByPairKey.set(`CUI:${cuiA}:::${cuiB}`, ddinter);
      }
      ingredientsSeenInDdinter.add(normalizeName(ddinter.drugA));
      ingredientsSeenInDdinter.add(normalizeName(ddinter.drugB));
    }

    // Check DDInter ingredient coverage only for ingredients not seen in pair hits
    const ddinterUnmappedIngredientNames: string[] = [];
    const unverifiedIngredients = resolvedIngredientList.filter(
      (ing) =>
        ing.ingredientName &&
        !ingredientsSeenInDdinter.has(normalizeName(ing.ingredientName)),
    );
    if (unverifiedIngredients.length > 0) {
      await Promise.all(
        unverifiedIngredients.map(async (ing) => {
          const pattern = buildExactNormalizedRegexPattern(ing.ingredientName);
          const clauses: Array<Record<string, unknown>> = [
            { drugA: { $regex: pattern, $options: "i" } },
            { drugB: { $regex: pattern, $options: "i" } },
          ];
          if (ing.canonicalResolved) {
            clauses.push(
              { firstDrugRxNormCui: ing.rxNormCui },
              { secondDrugRxNormCui: ing.rxNormCui },
            );
          }
          const exists = await DDInterInteractionModel.exists({
            isActive: true,
            $or: clauses,
          });
          if (!exists) {
            ddinterUnmappedIngredientNames.push(ing.ingredientName);
          }
        }),
      );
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
          answers?: Record<string, { answer?: string; evidence?: Array<{
            sourceName?: string;
            sourceUrl?: string;
            sourceSection?: string;
          }> }>;
        } | undefined;
        for (const answer of Object.values(explanation?.answers ?? {})) {
          const text = answer.answer?.trim();
          if (!text || text === "Not established in the available evidence.") continue;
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
