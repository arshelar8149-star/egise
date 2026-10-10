import { Router } from "express";
import { DrugModel } from "../models/drug.js";
import { parseRxNormConcept } from "../utils/rxNormParser.js";
import {
  resolveDrugIngredients,
  extractDailyMedEvidenceForIngredients,
  extractDrugClassifications,
} from "../services/drugInformationService.js";
import { escapeRegex } from "./interactionRoutes.js";

const drugRouter = Router();

drugRouter.get("/search", async (request, response) => {
  try {
    const searchText = String(request.query.q ?? "").trim();

    if (!searchText) {
      return response.json([]);
    }

    const escapedSearch = escapeRegex(searchText);

    const medications = await DrugModel.find({
      $or: [
        { displayName: { $regex: escapedSearch, $options: "i" } },
        { genericName: { $regex: escapedSearch, $options: "i" } },
        { synonyms: { $regex: escapedSearch, $options: "i" } },
      ],
    })
      .select("displayName genericName rxNormCui dosageForm route strength")
      .limit(10)
      .lean();

    const formatted = medications.map((med) => {
      const parsed = parseRxNormConcept(med.displayName);

      return {
        _id: med._id,
        displayName: med.displayName,
        genericName: med.genericName,
        rxNormCui: med.rxNormCui,
        dosageForm: med.dosageForm || parsed.dosageForm,
        dosageFormCategory: parsed.dosageFormCategory,
        route: med.route || parsed.route,
        strength: med.strength || parsed.strength,
      };
    });

    return response.json(formatted);
  } catch (error) {
    console.error("Drug search failed:", error);

    return response.status(500).json({
      message: "Unable to search medications.",
    });
  }
});

drugRouter.get("/:rxNormCui", async (request, response) => {
  try {
    const identifier = String(request.params.rxNormCui ?? "").trim();

    if (!identifier) {
      return response.status(400).json({
        message: "RxNorm CUI is required.",
      });
    }

    const medication = await DrugModel.findOne({
      $or: [{ rxNormCui: identifier }, { rxAui: identifier }],
    }).lean();

    if (!medication) {
      return response.status(404).json({
        message:
          "Medication was not found in the indexed AEGIS RxNorm data.",
      });
    }

    const parsed = parseRxNormConcept(medication.displayName);

    // Resolve constituent active ingredients
    const activeIngredients = await resolveDrugIngredients({
      rxNormCui: medication.rxNormCui ?? undefined,
      rxAui: medication.rxAui ?? undefined,
    });

    // Extract cached DailyMed evidence (side effects and precautions)
    const { sideEffects, precautions } =
      await extractDailyMedEvidenceForIngredients(activeIngredients);

    // Extract verified classifications (if present in stored record)
    const classifications = extractDrugClassifications(medication);
    const classification =
      classifications.length > 0
        ? classifications.map((c) => c.className)
        : undefined;

    return response.json({
      displayName: medication.displayName,
      genericName: medication.genericName,
      brandNames: medication.brandNames ?? [],
      synonyms: medication.synonyms ?? [],
      rxNormCui: medication.rxNormCui,
      rxAui: medication.rxAui,
      dosageForm: medication.dosageForm || parsed.dosageForm,
      dosageFormCategory: parsed.dosageFormCategory,
      route: medication.route || parsed.route,
      strength: medication.strength || parsed.strength,
      activeIngredients,
      classifications,
      classification,
      sideEffects,
      precautions,
      sourceIdentifiers: medication.sourceIdentifiers ?? [],
      sourceMetadata: medication.sourceMetadata ?? [],
      isActive: medication.isActive,
    });
  } catch (error) {
    console.error("Drug details lookup failed:", error);

    return response.status(500).json({
      message: "Unable to retrieve medication information.",
    });
  }
});

export default drugRouter;