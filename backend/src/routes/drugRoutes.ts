import { Router } from "express";
import { DrugModel } from "../models/drug.js";

const drugRouter = Router();

drugRouter.get("/search", async (request, response) => {
  try {
    const searchText = String(request.query.q ?? "").trim();

    if (!searchText) {
      return response.json([]);
    }

    const medications = await DrugModel.find({
      $or: [
        { displayName: { $regex: searchText, $options: "i" } },
        { genericName: { $regex: searchText, $options: "i" } },
        { synonyms: { $regex: searchText, $options: "i" } },
      ],
    })
      .select("displayName genericName rxNormCui")
      .limit(10)
      .lean();

    return response.json(medications);
  } catch (error) {
    console.error("Drug search failed:", error);

    return response.status(500).json({
      message: "Unable to search medications.",
    });
  }
});

drugRouter.get("/:rxNormCui", async (request, response) => {
  try {
    const rxNormCui = String(request.params.rxNormCui ?? "").trim();

    if (!rxNormCui) {
      return response.status(400).json({
        message: "RxNorm CUI is required.",
      });
    }

    const medication = await DrugModel.findOne({
      rxNormCui,
    }).lean();

    if (!medication) {
      return response.status(404).json({
        message:
          "Medication was not found in the indexed EGISE RxNorm data.",
      });
    }

    return response.json({
      displayName: medication.displayName,
      genericName: medication.genericName,
      brandNames: medication.brandNames ?? [],
      synonyms: medication.synonyms ?? [],
      rxNormCui: medication.rxNormCui,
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