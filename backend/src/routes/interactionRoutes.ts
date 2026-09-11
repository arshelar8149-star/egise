import fs from "node:fs";
import path from "node:path";
import { Router } from "express";
import { DrugPairSummaryModel } from "../models/drugPairSummary.js";
import { ClinicalInteractionExplanationModel } from "../models/clinicalInteractionExplanation.js";

const interactionRouter = Router();

const mappingFilePath = path.resolve(
  process.cwd(),
  "data",
  "rxnorm_complete_scd_to_ingredient_mapping.json",
);

const auiToCuiPath = path.resolve(
  process.cwd(),
  "data",
  "aui_to_cui.json",
);

type ScdToIngredientMapping = Record<string, string[]>;
type AuiToCuiMapping = Record<string, string>;

const scdToIngredientMapping: ScdToIngredientMapping = JSON.parse(
  fs.readFileSync(mappingFilePath, "utf-8"),
);

const auiToCui: AuiToCuiMapping = JSON.parse(
  fs.readFileSync(auiToCuiPath, "utf-8"),
);

type CheckInteractionsRequest = {
  rxNormCuis: string[];
};

type InteractionPair = {
  firstRxNormCui: string;
  secondRxNormCui: string;
};

interactionRouter.post("/check", async (request, response) => {
  try {
    const body = request.body as CheckInteractionsRequest;

    if (!Array.isArray(body.rxNormCuis) || body.rxNormCuis.length < 2) {
      return response.status(400).json({
        message: "At least two RxNorm CUI values are required.",
      });
    }

    const selectedScdIds = [
      ...new Set(
        body.rxNormCuis
          .map((rxNormCui) => String(rxNormCui).trim())
          .filter(Boolean),
      ),
    ];

    const medicationIngredients = new Map<string, string[]>();
    const ingredientIds = new Set<string>();

    for (const storedRxNormId of selectedScdIds) {
      const actualCui = auiToCui[storedRxNormId] ?? storedRxNormId;

      const mappedIngredients =
        scdToIngredientMapping[actualCui] ?? [];

      medicationIngredients.set(
        storedRxNormId,
        mappedIngredients,
      );

      for (const ingredientId of mappedIngredients) {
        ingredientIds.add(ingredientId);
      }
    }

    const uniqueIngredientIds = [...ingredientIds];

    if (uniqueIngredientIds.length < 2) {
      return response.json({
        selectedScdIds,
        ingredientIds: uniqueIngredientIds,
        checkedPairs: 0,
        interactions: [],
        clinicalExplanations: [],
        pairResults: [],
      });
    }

    const interactionPairs: InteractionPair[] = [];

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
        const first = uniqueIngredientIds[firstIndex];
        const second = uniqueIngredientIds[secondIndex];

        const [firstRxNormCui, secondRxNormCui] =
          Number(first) <= Number(second)
            ? [first, second]
            : [second, first];

        interactionPairs.push({
          firstRxNormCui,
          secondRxNormCui,
        });
      }
    }

    const interactions = await DrugPairSummaryModel.find({
      $or: interactionPairs,
    })
      .select("-__v")
      .lean();

    const clinicalExplanations =
      await ClinicalInteractionExplanationModel.find({
        $or: interactionPairs.map((pair) => ({
          firstIngredientRxNormCui: pair.firstRxNormCui,
          secondIngredientRxNormCui: pair.secondRxNormCui,
        })),
      })
        .select("-__v")
        .lean();

    const pairResults: Array<{
      firstMedicationRxNormCui: string;
      secondMedicationRxNormCui: string;
      interaction?: (typeof interactions)[number];
      clinicalExplanation?: (typeof clinicalExplanations)[number];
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
        const firstMedication = selectedScdIds[firstIndex];
        const secondMedication = selectedScdIds[secondIndex];

        const firstIngredients =
          medicationIngredients.get(firstMedication) ?? [];

        const secondIngredients =
          medicationIngredients.get(secondMedication) ?? [];

        let matchingInteraction:
          | (typeof interactions)[number]
          | undefined;

        for (const firstIngredient of firstIngredients) {
          for (const secondIngredient of secondIngredients) {
            const [firstRxNormCui, secondRxNormCui] =
              Number(firstIngredient) <= Number(secondIngredient)
                ? [firstIngredient, secondIngredient]
                : [secondIngredient, firstIngredient];

            matchingInteraction = interactions.find(
              (interaction) =>
                interaction.firstRxNormCui === firstRxNormCui &&
                interaction.secondRxNormCui === secondRxNormCui,
            );

            if (matchingInteraction) {
              break;
            }
          }

          if (matchingInteraction) {
            break;
          }
        }

        let matchingClinicalExplanation:
          | (typeof clinicalExplanations)[number]
          | undefined;

        for (const firstIngredient of firstIngredients) {
          for (const secondIngredient of secondIngredients) {
            const [firstRxNormCui, secondRxNormCui] =
              Number(firstIngredient) <= Number(secondIngredient)
                ? [firstIngredient, secondIngredient]
                : [secondIngredient, firstIngredient];

            matchingClinicalExplanation = clinicalExplanations.find(
              (explanation) =>
                explanation.firstIngredientRxNormCui === firstRxNormCui &&
                explanation.secondIngredientRxNormCui === secondRxNormCui,
            );

            if (matchingClinicalExplanation) {
              break;
            }
          }

          if (matchingClinicalExplanation) {
            break;
          }
        }

        pairResults.push({
          firstMedicationRxNormCui: firstMedication,
          secondMedicationRxNormCui: secondMedication,
          interaction: matchingInteraction,
          clinicalExplanation: matchingClinicalExplanation,
        });
      }
    }

    return response.json({
      selectedScdIds,
      ingredientIds: uniqueIngredientIds,
      checkedPairs: interactionPairs.length,
      interactions,
      clinicalExplanations,
      pairResults,
    });
  } catch (error) {
    console.error("Interaction check failed:", error);

    return response.status(500).json({
      message: "Unable to check drug interactions.",
    });
  }
});

export default interactionRouter;