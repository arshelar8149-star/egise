import { Router } from "express";

import { DrugPairSummaryModel } from "../models/drugPairSummary.js";
import { ClinicalInteractionExplanationModel } from "../models/clinicalInteractionExplanation.js";
import { RxNormDrugIngredientModel } from "../models/rxNormDrugIngredient.js";
import { DDInterInteractionModel } from "../models/ddinterInteraction.js";
import { DailyMedEvidenceModel } from "../models/dailyMedEvidence.js";
import { buildInteractionExplanation } from "../services/interactionExplanationService.js";

const interactionRouter = Router();

type CheckInteractionsRequest = {
  rxNormCuis: string[];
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
  return value
    .normalize("NFKC")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ");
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
};

export const MAX_DDINTER_BATCH_PAIRS = 25;

/**
 * Fetch DDInter records for candidate ingredient pairs using a bounded batched query.
 * Replaces the sequential N+1 query loop with a single $or roundtrip (or bounded chunks if large),
 * preserving bidirectional matching and case-insensitive exact name lookup.
 */
export async function fetchBatchedDDInterInteractions(
  candidatePairs: CandidateNamePair[],
): Promise<DDInterRecord[]> {
  if (!candidatePairs.length) {
    return [];
  }

  // Deduplicate candidate pairs using normalized unordered keys
  const seenPairKeys = new Set<string>();
  const uniqueCandidatePairs: CandidateNamePair[] = [];

  for (const pair of candidatePairs) {
    if (!pair.firstName?.trim() || !pair.secondName?.trim()) {
      continue;
    }
    const pairKey = createNamePairKey(pair.firstName, pair.secondName);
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
      const escapedA = escapeRegex(pair.firstName.trim());
      const escapedB = escapeRegex(pair.secondName.trim());
      return [
        {
          drugA: {
            $regex: `^${escapedA}$`,
            $options: "i",
          },
          drugB: {
            $regex: `^${escapedB}$`,
            $options: "i",
          },
        },
        {
          drugA: {
            $regex: `^${escapedB}$`,
            $options: "i",
          },
          drugB: {
            $regex: `^${escapedA}$`,
            $options: "i",
          },
        },
      ];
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
  firstIngredients,
  secondIngredients,
  interactions,
  clinicalExplanations,
  ddinterByPairKey,
  dailyMedEvidence,
  ingredientNames,
}: {
  firstMedication: string;
  secondMedication: string;
  firstIngredients: string[];
  secondIngredients: string[];
  interactions: Array<{ firstRxNormCui: string; secondRxNormCui: string; [key: string]: unknown }>;
  clinicalExplanations: Array<{ firstIngredientRxNormCui: string; secondIngredientRxNormCui: string; [key: string]: unknown }>;
  ddinterByPairKey: Map<string, DDInterRecord>;
  dailyMedEvidence: Array<{ ingredientRxNormCui: string; [key: string]: unknown }>;
  ingredientNames: Map<string, string>;
}): MedicationPairResult {
  const ingredientPairResults: IngredientPairResult[] = [];

  for (const firstIngredient of firstIngredients) {
    for (const secondIngredient of secondIngredients) {
      const [
        firstIngredientCui,
        secondIngredientCui,
      ] = sortPair(
        firstIngredient,
        secondIngredient,
      );

      /*
       * TWOSIDES for this specific ingredient pair
       */
      const pairInteraction =
        interactions.find(
          (interaction) =>
            (interaction.firstRxNormCui ===
              firstIngredientCui &&
            interaction.secondRxNormCui ===
              secondIngredientCui) ||
            (interaction.firstRxNormCui ===
              secondIngredientCui &&
            interaction.secondRxNormCui ===
              firstIngredientCui),
        );

      /*
       * Pre-seeded clinical explanation for this specific ingredient pair
       */
      const pairClinicalExplanation =
        clinicalExplanations.find(
          (explanation) =>
            (explanation.firstIngredientRxNormCui ===
              firstIngredientCui &&
            explanation.secondIngredientRxNormCui ===
              secondIngredientCui) ||
            (explanation.firstIngredientRxNormCui ===
              secondIngredientCui &&
            explanation.secondIngredientRxNormCui ===
              firstIngredientCui),
        );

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
      if (
        firstName &&
        secondName
      ) {
        const pairKey =
          createNamePairKey(
            firstName,
            secondName,
          );

        pairDDInter =
          ddinterByPairKey.get(
            pairKey,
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
          pairClinicalExplanation,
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

interactionRouter.post("/check", async (request, response) => {
  try {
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

    const selectedScdIds = [
      ...new Set(
        body.rxNormCuis
          .map((id) => id?.trim())
          .filter(Boolean),
      ),
    ];

    if (selectedScdIds.length < 2) {
      return response.status(400).json({
        message:
          "At least two unique RxNorm CUI values are required.",
      });
    }

    /*
     * =====================================================
     * 1. Resolve medication-to-ingredient mappings
     * =====================================================
     */

    const mappings =
      await RxNormDrugIngredientModel.find({
        drugRxNormCui: {
          $in: selectedScdIds,
        },
        isActive: true,
      })
        .select(
          "drugRxNormCui ingredientRxNormCui ingredientName",
        )
        .lean();

    const medicationIngredients =
      new Map<string, string[]>();

    for (const rxNormCui of selectedScdIds) {
      medicationIngredients.set(
        rxNormCui,
        [],
      );
    }

    for (const mapping of mappings) {
      const ingredients =
        medicationIngredients.get(
          mapping.drugRxNormCui,
        );

      if (!ingredients) {
        continue;
      }

      if (
        !ingredients.includes(
          mapping.ingredientRxNormCui,
        )
      ) {
        ingredients.push(
          mapping.ingredientRxNormCui,
        );
      }
    }

    const ingredientIds = new Set<string>();

    for (const ingredients of medicationIngredients.values()) {
      for (const ingredientId of ingredients) {
        ingredientIds.add(ingredientId);
      }
    }

    const uniqueIngredientIds = [
      ...ingredientIds,
    ];

    /*
     * =====================================================
     * 2. Generate ingredient pairs
     * =====================================================
     */

    const interactionPairs: InteractionPair[] =
      [];

    for (
      let firstIndex = 0;
      firstIndex < uniqueIngredientIds.length;
      firstIndex++
    ) {
      for (
        let secondIndex = firstIndex + 1;
        secondIndex < uniqueIngredientIds.length;
        secondIndex++
      ) {
        const [
          firstRxNormCui,
          secondRxNormCui,
        ] = sortPair(
          uniqueIngredientIds[firstIndex],
          uniqueIngredientIds[secondIndex],
        );

        interactionPairs.push({
          firstRxNormCui,
          secondRxNormCui,
        });
      }
    }

    /*
     * =====================================================
     * 3. TWOSIDES evidence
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
     * 4. Clinical explanations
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

    const clinicalExplanations =
      clinicalExplanationQueryPairs.length > 0
        ? await ClinicalInteractionExplanationModel.find({
            $or: clinicalExplanationQueryPairs,
          })
            .select("-__v")
            .lean()
        : [];

    /*
     * =====================================================
     * 5. Resolve ingredient names
     * =====================================================
     */

    const ingredientDocuments =
      uniqueIngredientIds.length > 0
        ? await RxNormDrugIngredientModel.find({
            ingredientRxNormCui: {
              $in: uniqueIngredientIds,
            },
            isActive: true,
          })
            .select(
              "ingredientRxNormCui ingredientName",
            )
            .lean()
        : [];

    const ingredientNames =
      new Map<string, string>();

    for (const document of ingredientDocuments) {
      if (
        !ingredientNames.has(
          document.ingredientRxNormCui,
        )
      ) {
        ingredientNames.set(
          document.ingredientRxNormCui,
          document.ingredientName,
        );
      }
    }

    /*
     * =====================================================
     * 6. DailyMed evidence (cached)
     *
     * Read pre-cached evidence from the database without blocking
     * on live external HTTP requests to DailyMed / RxNav.
     * =====================================================
     */

    const dailyMedEvidence =
      uniqueIngredientIds.length > 0
        ? await DailyMedEvidenceModel.find({
            ingredientRxNormCui: { $in: uniqueIngredientIds },
          })
            .select("-__v")
            .lean()
        : [];

    /*
     * =====================================================
     * 7. DDInter lookup (batched)
     * =====================================================
     */

    const candidateNamePairs: CandidateNamePair[] = [];

    for (const pair of interactionPairs) {
      const firstName =
        ingredientNames.get(
          pair.firstRxNormCui,
        );

      const secondName =
        ingredientNames.get(
          pair.secondRxNormCui,
        );

      if (firstName && secondName) {
        candidateNamePairs.push({
          firstName,
          secondName,
        });
      }
    }

    const ddinterInteractions =
      await fetchBatchedDDInterInteractions(
        candidateNamePairs,
      );

    /*
     * Build a deterministic DDInter lookup map.
     */

    const ddinterByPairKey =
      new Map<string, DDInterRecord>();

    for (const ddinter of ddinterInteractions) {
      const pairKey =
        createNamePairKey(
          ddinter.drugA,
          ddinter.drugB,
        );

      ddinterByPairKey.set(
        pairKey,
        ddinter,
      );
    }

    /*
     * =====================================================
     * 8. Build medication-level results
     * =====================================================
     */

    const pairResults: MedicationPairResult[] = [];

    for (
      let firstIndex = 0;
      firstIndex < selectedScdIds.length;
      firstIndex++
    ) {
      for (
        let secondIndex = firstIndex + 1;
        secondIndex < selectedScdIds.length;
        secondIndex++
      ) {
        const firstMedication =
          selectedScdIds[firstIndex];

        const secondMedication =
          selectedScdIds[secondIndex];

        const firstIngredients =
          medicationIngredients.get(
            firstMedication,
          ) ?? [];

        const secondIngredients =
          medicationIngredients.get(
            secondMedication,
          ) ?? [];

        const pairResult =
          evaluateMedicationPair({
            firstMedication,
            secondMedication,
            firstIngredients,
            secondIngredients,
            interactions,
            clinicalExplanations,
            ddinterByPairKey,
            dailyMedEvidence,
            ingredientNames,
          });

        pairResults.push(pairResult);
      }
    }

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
    });
  } catch (error) {
    console.error("Interaction check failed:", error);

    return response.status(500).json({
      message: "Internal server error",
    });
  }
});

export default interactionRouter;
