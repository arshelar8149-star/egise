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

export default drugRouter;
