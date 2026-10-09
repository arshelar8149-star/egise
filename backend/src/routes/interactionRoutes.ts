import { Router } from "express";

import { DrugPairSummaryModel } from "../models/drugPairSummary.js";
import { ClinicalInteractionExplanationModel } from "../models/clinicalInteractionExplanation.js";
import { RxNormDrugIngredientModel } from "../models/rxNormDrugIngredient.js";
import { DDInterInteractionModel } from "../models/ddinterInteraction.js";
import { DailyMedEvidenceModel } from "../models/dailyMedEvidence.js";
import { buildInteractionExplanation } from "../services/interactionExplanationService.js";
import { fetchAndCacheDailyMedEvidence } from "../services/dailymedService.js";

const interactionRouter = Router();

type CheckInteractionsRequest = {
  rxNormCuis: string[];
};

type InteractionPair = {
  firstRxNormCui: string;
  secondRxNormCui: string;
};

type DDInterRecord = {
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

function sortPair(
  first: string,
  second: string,
): [string, string] {
  return Number(first) <= Number(second)
    ? [first, second]
    : [second, first];
}

function escapeRegex(value: string): string {
  return value.replace(
    /[.*+?^${}()|[\]\\]/g,
    "\\$&",
  );
}

/**
 * Normalize medication/ingredient names so that small formatting
 * differences do not prevent an exact DDInter pair match.
 */
function normalizeName(value: string): string {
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
function createNamePairKey(
  first: string,
  second: string,
): string {
  const normalizedFirst = normalizeName(first);
  const normalizedSecond = normalizeName(second);

  return [normalizedFirst, normalizedSecond]
    .sort()
    .join("|||");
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
          .map((rxNormCui) =>
            String(rxNormCui).trim(),
          )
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
     * 1. RxNorm medication → ingredient mapping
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
          "drugRxNormCui ingredientRxNormCui drugName ingredientName mappingMethod sourceName sourceVersion isActive",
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

    // Refresh the bounded set of current DailyMed labels for selected ingredients.
    // The service skips unchanged SPL versions and caches newly published labels.
    // Failures are best-effort so DDInter results can still be returned while
    // unsupported clinical fields stay explicit.
    await Promise.all(
      uniqueIngredientIds
        .map(async (ingredientId) => {
          const ingredientName = ingredientNames.get(ingredientId);
          if (!ingredientName) return;
          try {
            await fetchAndCacheDailyMedEvidence(ingredientId, ingredientName);
          } catch (error) {
            console.warn(`DailyMed evidence refresh failed for ingredient ${ingredientId}:`, error);
          }
        }),
    );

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
     * 6. DDInter lookup
     * =====================================================
     */

    const ddinterInteractions: DDInterRecord[] =
      [];

    for (const pair of interactionPairs) {
      const firstName =
        ingredientNames.get(
          pair.firstRxNormCui,
        );

      const secondName =
        ingredientNames.get(
          pair.secondRxNormCui,
        );

      if (!firstName || !secondName) {
        continue;
      }

      const escapedFirstName =
        escapeRegex(firstName);

      const escapedSecondName =
        escapeRegex(secondName);

      const ddinter =
        await DDInterInteractionModel.findOne({
          $or: [
            {
              drugA: {
                $regex: `^${escapedFirstName}$`,
                $options: "i",
              },
              drugB: {
                $regex: `^${escapedSecondName}$`,
                $options: "i",
              },
            },
            {
              drugA: {
                $regex: `^${escapedSecondName}$`,
                $options: "i",
              },
              drugB: {
                $regex: `^${escapedFirstName}$`,
                $options: "i",
              },
            },
          ],
          isActive: true,
        }).lean<DDInterRecord | null>();

      if (!ddinter) {
        continue;
      }

      ddinterInteractions.push(
        ddinter,
      );
    }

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
     * 7. Build medication-level results
     * =====================================================
     */

    const pairResults: Array<{
      firstMedicationRxNormCui: string;
      secondMedicationRxNormCui: string;
      firstMedicationIngredients: string[];
      secondMedicationIngredients: string[];
      interaction?: (typeof interactions)[number];
      ddinterInteraction?: DDInterRecord;
      clinicalExplanation?: unknown;
    }> = [];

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

        let matchingInteraction:
          | (typeof interactions)[number]
          | undefined;

        let matchingDDInter:
          | DDInterRecord
          | undefined;

        let matchingClinicalExplanation:
          | (typeof clinicalExplanations)[number]
          | undefined;

        let synthesizedExplanation:
          | ReturnType<typeof buildInteractionExplanation>
          | undefined;

        /*
         * Check every ingredient combination belonging
         * to this medication pair.
         */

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
             * TWOSIDES
             */

            if (!matchingInteraction) {
              matchingInteraction =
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
            }

            /*
             * Clinical explanation
             */

            if (!matchingClinicalExplanation) {
              matchingClinicalExplanation =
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
            }

            /*
             * DailyMed evidence specific to this
             * ingredient pair.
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
             * =================================================
             * DDInter
             *
             * Resolve DDInter BEFORE generating the
             * synthesized explanation.
             * =================================================
             */

            if (!matchingDDInter) {
              const firstName =
                ingredientNames.get(
                  firstIngredientCui,
                );

              const secondName =
                ingredientNames.get(
                  secondIngredientCui,
                );

              if (
                firstName &&
                secondName
              ) {
                const pairKey =
                  createNamePairKey(
                    firstName,
                    secondName,
                  );

                matchingDDInter =
                  ddinterByPairKey.get(
                    pairKey,
                  );
              }
            }

            /*
             * =================================================
             * Build synthesized explanation
             *
             * IMPORTANT:
             * This happens AFTER matchingDDInter is resolved.
             * =================================================
             */

            synthesizedExplanation =
              buildInteractionExplanation(
                firstIngredientCui,
                secondIngredientCui,
                matchingDDInter,
                evidenceForPair as Parameters<
                  typeof buildInteractionExplanation
                >[3],
                ingredientNames,
              );
          }
        }

        pairResults.push({
          firstMedicationRxNormCui:
            firstMedication,

          secondMedicationRxNormCui:
            secondMedication,

          firstMedicationIngredients:
            firstIngredients,

          secondMedicationIngredients:
            secondIngredients,

          interaction:
            matchingInteraction,

          ddinterInteraction:
            matchingDDInter,

          clinicalExplanation:
            synthesizedExplanation ??
            matchingClinicalExplanation,
        });
      }
    }

    /*
     * =====================================================
     * 8. Return response
     * =====================================================
     */

    const citedDailyMedText = new Map<string, Set<string>>();
    for (const pairResult of pairResults) {
      const explanation = pairResult.clinicalExplanation as {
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

    const compactDailyMedEvidence = dailyMedEvidence.map((record) => ({
      ...record,
      sections: record.sections.flatMap((section) => {
        const snippets = citedDailyMedText.get(`${record.setId}|${section.title}`);
        return snippets?.size ? [{ ...section, text: [...snippets].join(" ") }] : [];
      }),
    }));

    return response.json({
      selectedScdIds,

      ingredientIds:
        uniqueIngredientIds,

      checkedPairs:
        interactionPairs.length,

      interactions,

      ddinterInteractions,

      clinicalExplanations,

      dailyMedEvidence: compactDailyMedEvidence,

      pairResults,
    });
  } catch (error) {
    console.error(
      "Interaction check failed:",
      error,
    );

    return response.status(500).json({
      message:
        "Unable to check drug interactions.",
    });
  }
});

export default interactionRouter;
