import { Router, Response } from "express";
import mongoose from "mongoose";
import {
  AuthenticatedRequest,
  requireAuth,
} from "../middleware/authMiddleware.js";
import { InteractionHistoryModel } from "../models/interactionHistory.js";

const historyRouter = Router();

const ALLOWED_SEVERITIES = [
  "Major",
  "Moderate",
  "Minor",
  "None",
  "Unknown",
] as const;

type AllowedSeverity = (typeof ALLOWED_SEVERITIES)[number];

const MAX_PAGE_LIMIT = 50;
const DEFAULT_PAGE_LIMIT = 10;

/**
 * GET /api/history
 * Returns paginated interaction history records belonging exclusively to the authenticated user.
 */
historyRouter.get(
  "/",
  requireAuth,
  async (request: AuthenticatedRequest, response: Response) => {
    try {
      const userId = request.user?.id;

      if (!userId) {
        return response.status(401).json({
          message: "Authentication required.",
        });
      }

      const pageParam = Number(request.query.page);
      const limitParam = Number(request.query.limit);

      const page = Number.isInteger(pageParam) && pageParam > 0 ? pageParam : 1;
      const limit =
        Number.isInteger(limitParam) && limitParam > 0
          ? Math.min(limitParam, MAX_PAGE_LIMIT)
          : DEFAULT_PAGE_LIMIT;

      const skip = (page - 1) * limit;

      const filter = { userId: new mongoose.Types.ObjectId(userId) };

      const [records, total] = await Promise.all([
        InteractionHistoryModel.find(filter)
          .sort({ createdAt: -1 })
          .skip(skip)
          .limit(limit)
          .select("-__v")
          .lean(),
        InteractionHistoryModel.countDocuments(filter),
      ]);

      const totalPages = Math.ceil(total / limit) || 1;

      return response.json({
        records,
        page,
        limit,
        total,
        totalPages,
      });
    } catch (error) {
      console.error("Fetch interaction history failed:", error);
      return response.status(500).json({
        message: "Unable to retrieve interaction history.",
      });
    }
  },
);

/**
 * GET /api/history/:id
 * Retrieves a single history record belonging exclusively to the authenticated user.
 */
historyRouter.get(
  "/:id",
  requireAuth,
  async (request: AuthenticatedRequest, response: Response) => {
    try {
      const userId = request.user?.id;

      if (!userId) {
        return response.status(401).json({
          message: "Authentication required.",
        });
      }

      const id = typeof request.params.id === "string" ? request.params.id : "";

      if (!id || !mongoose.Types.ObjectId.isValid(id)) {
        return response.status(400).json({
          message: "Invalid history record ID format.",
        });
      }

      const record = await InteractionHistoryModel.findOne({
        _id: new mongoose.Types.ObjectId(id),
        userId: new mongoose.Types.ObjectId(userId),
      })
        .select("-__v")
        .lean();

      if (!record) {
        // Return 404 without revealing whether the record exists under another user
        return response.status(404).json({
          message: "History record not found.",
        });
      }

      return response.json(record);
    } catch (error) {
      console.error("Fetch history record failed:", error);
      return response.status(500).json({
        message: "Unable to retrieve history record.",
      });
    }
  },
);

/**
 * POST /api/history
 * Creates a new interaction history record for the authenticated user.
 * The userId is strictly assigned from the authenticated session (request.user.id).
 */
historyRouter.post(
  "/",
  requireAuth,
  async (request: AuthenticatedRequest, response: Response) => {
    try {
      const userId = request.user?.id;

      if (!userId) {
        return response.status(401).json({
          message: "Authentication required.",
        });
      }

      const {
        medications,
        pairCount,
        highestSeverity,
        severityCounts,
        summaryPairs,
      } = request.body ?? {};

      // Validate medications array
      if (!Array.isArray(medications) || medications.length === 0) {
        return response.status(400).json({
          message: "At least one medication is required in the interaction record.",
        });
      }

      const cleanedMedications = [];
      for (const med of medications) {
        if (!med || typeof med !== "object") {
          return response.status(400).json({
            message: "Invalid medication item in list.",
          });
        }

        const rxNormCui = String(med.rxNormCui ?? "").trim();
        const name = String(med.name ?? "").trim();

        if (!rxNormCui || !name) {
          return response.status(400).json({
            message: "Each medication must include a non-empty rxNormCui and name.",
          });
        }

        cleanedMedications.push({
          rxNormCui,
          name,
          rxAui: med.rxAui ? String(med.rxAui).trim() : undefined,
          canonicalRxNormCui: med.canonicalRxNormCui
            ? String(med.canonicalRxNormCui).trim()
            : undefined,
          identifierNamespace:
            med.identifierNamespace === "rxcui" ||
            med.identifierNamespace === "rxaui" ||
            med.identifierNamespace === "unknown"
              ? med.identifierNamespace
              : undefined,
          conceptType:
            med.conceptType === "SCD" || med.conceptType === "SBD"
              ? med.conceptType
              : undefined,
          selectedBrand: med.selectedBrand
            ? String(med.selectedBrand).trim()
            : undefined,
          brandNames: Array.isArray(med.brandNames)
            ? med.brandNames
                .map((b: unknown) => String(b ?? "").trim())
                .filter(Boolean)
            : undefined,
          sbdRxNormCui: med.sbdRxNormCui
            ? String(med.sbdRxNormCui).trim()
            : undefined,
          sbdRxAui: med.sbdRxAui ? String(med.sbdRxAui).trim() : undefined,
          scdRxNormCui: med.scdRxNormCui
            ? String(med.scdRxNormCui).trim()
            : undefined,
          genericName: med.genericName ? String(med.genericName).trim() : undefined,
          dosageForm: med.dosageForm ? String(med.dosageForm).trim() : undefined,
        });
      }

      // Validate pairCount
      const parsedPairCount = Number(pairCount);
      if (
        !Number.isInteger(parsedPairCount) ||
        parsedPairCount < 0
      ) {
        return response.status(400).json({
          message: "pairCount must be a non-negative integer.",
        });
      }

      // Validate highestSeverity
      if (
        typeof highestSeverity !== "string" ||
        !ALLOWED_SEVERITIES.includes(highestSeverity as AllowedSeverity)
      ) {
        return response.status(400).json({
          message: `highestSeverity must be one of: ${ALLOWED_SEVERITIES.join(", ")}.`,
        });
      }

      // Validate severityCounts
      if (!severityCounts || typeof severityCounts !== "object") {
        return response.status(400).json({
          message: "severityCounts object is required.",
        });
      }

      const major = Number(severityCounts.major ?? 0);
      const moderate = Number(severityCounts.moderate ?? 0);
      const minor = Number(severityCounts.minor ?? 0);
      const unknown = Number(severityCounts.unknown ?? 0);
      const none = Number(severityCounts.none ?? 0);

      if (
        major < 0 ||
        moderate < 0 ||
        minor < 0 ||
        unknown < 0 ||
        none < 0
      ) {
        return response.status(400).json({
          message: "All severity counts must be non-negative numbers.",
        });
      }

      const cleanedSeverityCounts = {
        major,
        moderate,
        minor,
        unknown,
        none,
      };

      // Clean optional summaryPairs
      const cleanedSummaryPairs = [];
      if (Array.isArray(summaryPairs)) {
        for (const pair of summaryPairs) {
          if (
            pair &&
            typeof pair === "object" &&
            typeof pair.drugA === "string" &&
            typeof pair.drugB === "string" &&
            typeof pair.severity === "string"
          ) {
            cleanedSummaryPairs.push({
              drugA: String(pair.drugA).trim(),
              drugB: String(pair.drugB).trim(),
              severity: String(pair.severity).trim(),
              mechanismSnippet: pair.mechanismSnippet
                ? String(pair.mechanismSnippet).trim()
                : undefined,
            });
          }
        }
      }

      // Enforce ownership: assign userId strictly from session
      const historyRecord = await InteractionHistoryModel.create({
        userId: new mongoose.Types.ObjectId(userId),
        medications: cleanedMedications,
        pairCount: parsedPairCount,
        highestSeverity: highestSeverity as AllowedSeverity,
        severityCounts: cleanedSeverityCounts,
        summaryPairs: cleanedSummaryPairs,
      });

      return response.status(201).json({
        message: "Interaction history record created successfully.",
        record: historyRecord,
      });
    } catch (error) {
      console.error("Create interaction history failed:", error);
      return response.status(500).json({
        message: "Unable to save interaction history record.",
      });
    }
  },
);

/**
 * DELETE /api/history/:id
 * Deletes a history record belonging strictly to the authenticated user.
 */
historyRouter.delete(
  "/:id",
  requireAuth,
  async (request: AuthenticatedRequest, response: Response) => {
    try {
      const userId = request.user?.id;

      if (!userId) {
        return response.status(401).json({
          message: "Authentication required.",
        });
      }

      const id = typeof request.params.id === "string" ? request.params.id : "";

      if (!id || !mongoose.Types.ObjectId.isValid(id)) {
        return response.status(400).json({
          message: "Invalid history record ID format.",
        });
      }

      // Delete only when both _id AND userId match
      const deletedRecord = await InteractionHistoryModel.findOneAndDelete({
        _id: new mongoose.Types.ObjectId(id),
        userId: new mongoose.Types.ObjectId(userId),
      });

      if (!deletedRecord) {
        // Return 404 without leaking another user's record existence
        return response.status(404).json({
          message: "History record not found.",
        });
      }

      return response.json({
        message: "History record deleted successfully.",
      });
    } catch (error) {
      console.error("Delete interaction history failed:", error);
      return response.status(500).json({
        message: "Unable to delete history record.",
      });
    }
  },
);

export default historyRouter;
