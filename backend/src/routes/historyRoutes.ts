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

const ALLOWED_PAIR_SEVERITIES = [
  ...ALLOWED_SEVERITIES,
  "PV Signal",
] as const;

type AllowedSeverity = (typeof ALLOWED_SEVERITIES)[number];
type AllowedPairSeverity = (typeof ALLOWED_PAIR_SEVERITIES)[number];

const MAX_PAGE_LIMIT = 50;
const DEFAULT_PAGE_LIMIT = 10;
const MAX_PAGE = 10_000;
const MAX_HISTORY_MEDICATIONS = 20;
const MAX_PAIR_COUNT = 190;
const MAX_SUMMARY_PAIRS = 190;
const MAX_BRAND_NAMES_PER_MED = 25;
const MAX_ID_LENGTH = 40;
const MAX_NAME_LENGTH = 300;
const MAX_BRAND_LENGTH = 160;
const MAX_FORM_LENGTH = 120;
const MAX_SNIPPET_LENGTH = 1000;
const OBJECT_ID_HEX_REGEX = /^[a-f\d]{24}$/i;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function isValidObjectIdString(value: string): boolean {
  return OBJECT_ID_HEX_REGEX.test(value);
}

function parseQueryPositiveInt(
  raw: unknown,
  defaultValue: number,
  maxValue: number,
  fieldName: string,
): { ok: true; value: number } | { ok: false; error: string } {
  if (raw === undefined) {
    return { ok: true, value: defaultValue };
  }
  if (typeof raw !== "string") {
    return { ok: false, error: `${fieldName} must be a positive integer.` };
  }
  const trimmed = raw.trim();
  if (!trimmed) {
    return { ok: false, error: `${fieldName} must be a positive integer.` };
  }
  if (!/^\d+$/.test(trimmed)) {
    return { ok: false, error: `${fieldName} must be a positive integer.` };
  }
  const parsed = Number(trimmed);
  if (!Number.isSafeInteger(parsed) || parsed < 1 || parsed > maxValue) {
    return {
      ok: false,
      error: `${fieldName} must be an integer between 1 and ${maxValue}.`,
    };
  }
  return { ok: true, value: parsed };
}

function parseBoundedOptionalString(
  raw: unknown,
  fieldName: string,
  maxLength: number,
): { ok: true; value: string | undefined } | { ok: false; error: string } {
  if (raw === undefined || raw === null) {
    return { ok: true, value: undefined };
  }
  if (typeof raw !== "string") {
    return { ok: false, error: `${fieldName} must be a string.` };
  }
  const trimmed = raw.trim();
  if (!trimmed) {
    return { ok: true, value: undefined };
  }
  if (trimmed.length > maxLength) {
    return {
      ok: false,
      error: `${fieldName} must not exceed ${maxLength} characters.`,
    };
  }
  return { ok: true, value: trimmed };
}

function parseStrictNonNegativeInt(
  raw: unknown,
  fieldName: string,
  maxValue: number,
): { ok: true; value: number } | { ok: false; error: string } {
  if (
    typeof raw !== "number" ||
    !Number.isFinite(raw) ||
    !Number.isInteger(raw) ||
    raw < 0 ||
    raw > maxValue
  ) {
    return {
      ok: false,
      error: `${fieldName} must be an integer between 0 and ${maxValue}.`,
    };
  }
  return { ok: true, value: raw };
}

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

      if (!userId || !isValidObjectIdString(userId)) {
        return response.status(401).json({
          message: "Authentication required.",
        });
      }

      const pageParsed = parseQueryPositiveInt(
        request.query.page,
        1,
        MAX_PAGE,
        "page",
      );
      if (!pageParsed.ok) {
        return response.status(400).json({ message: pageParsed.error });
      }

      const limitParsed = parseQueryPositiveInt(
        request.query.limit,
        DEFAULT_PAGE_LIMIT,
        MAX_PAGE_LIMIT,
        "limit",
      );
      if (!limitParsed.ok) {
        return response.status(400).json({ message: limitParsed.error });
      }

      const page = pageParsed.value;
      const limit = limitParsed.value;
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

      if (!userId || !isValidObjectIdString(userId)) {
        return response.status(401).json({
          message: "Authentication required.",
        });
      }

      const id = typeof request.params.id === "string" ? request.params.id : "";

      if (!id || !isValidObjectIdString(id)) {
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

      if (!userId || !isValidObjectIdString(userId)) {
        return response.status(401).json({
          message: "Authentication required.",
        });
      }

      if (!isPlainObject(request.body)) {
        return response.status(400).json({
          message: "Request body must be a JSON object.",
        });
      }

      const {
        medications,
        pairCount,
        highestSeverity,
        severityCounts,
        summaryPairs,
      } = request.body;

      // Validate medications array
      if (!Array.isArray(medications) || medications.length === 0) {
        return response.status(400).json({
          message: "At least one medication is required in the interaction record.",
        });
      }

      if (medications.length > MAX_HISTORY_MEDICATIONS) {
        return response.status(400).json({
          message: `No more than ${MAX_HISTORY_MEDICATIONS} medications are allowed in an interaction record.`,
        });
      }

      const cleanedMedications = [];
      for (const med of medications) {
        if (!isPlainObject(med)) {
          return response.status(400).json({
            message: "Invalid medication item in list.",
          });
        }

        const rxNormCuiRes = parseBoundedOptionalString(med.rxNormCui, "rxNormCui", MAX_ID_LENGTH);
        const nameRes = parseBoundedOptionalString(med.name, "name", MAX_NAME_LENGTH);
        if (!rxNormCuiRes.ok) return response.status(400).json({ message: rxNormCuiRes.error });
        if (!nameRes.ok) return response.status(400).json({ message: nameRes.error });

        if (!rxNormCuiRes.value || !nameRes.value) {
          return response.status(400).json({
            message: "Each medication must include a non-empty rxNormCui and name.",
          });
        }

        const rxAuiRes = parseBoundedOptionalString(med.rxAui, "rxAui", MAX_ID_LENGTH);
        const canonicalRes = parseBoundedOptionalString(
          med.canonicalRxNormCui,
          "canonicalRxNormCui",
          MAX_ID_LENGTH,
        );
        const selectedBrandRes = parseBoundedOptionalString(
          med.selectedBrand,
          "selectedBrand",
          MAX_BRAND_LENGTH,
        );
        const sbdCuiRes = parseBoundedOptionalString(med.sbdRxNormCui, "sbdRxNormCui", MAX_ID_LENGTH);
        const sbdAuiRes = parseBoundedOptionalString(med.sbdRxAui, "sbdRxAui", MAX_ID_LENGTH);
        const scdCuiRes = parseBoundedOptionalString(med.scdRxNormCui, "scdRxNormCui", MAX_ID_LENGTH);
        const genericNameRes = parseBoundedOptionalString(med.genericName, "genericName", MAX_NAME_LENGTH);
        const dosageFormRes = parseBoundedOptionalString(med.dosageForm, "dosageForm", MAX_FORM_LENGTH);

        for (const r of [
          rxAuiRes,
          canonicalRes,
          selectedBrandRes,
          sbdCuiRes,
          sbdAuiRes,
          scdCuiRes,
          genericNameRes,
          dosageFormRes,
        ]) {
          if (!r.ok) {
            return response.status(400).json({ message: r.error });
          }
        }

        let cleanedBrandNames: string[] | undefined;
        if (med.brandNames !== undefined) {
          if (!Array.isArray(med.brandNames)) {
            return response.status(400).json({
              message: "brandNames must be an array of strings.",
            });
          }
          if (med.brandNames.length > MAX_BRAND_NAMES_PER_MED) {
            return response.status(400).json({
              message: `brandNames must not exceed ${MAX_BRAND_NAMES_PER_MED} entries per medication.`,
            });
          }
          cleanedBrandNames = [];
          for (const b of med.brandNames) {
            const parsedBrand = parseBoundedOptionalString(
              b,
              "brandNames item",
              MAX_BRAND_LENGTH,
            );
            if (!parsedBrand.ok) {
              return response.status(400).json({ message: parsedBrand.error });
            }
            if (parsedBrand.value) {
              cleanedBrandNames.push(parsedBrand.value);
            }
          }
        }

        if (
          med.identifierNamespace !== undefined &&
          med.identifierNamespace !== "rxcui" &&
          med.identifierNamespace !== "rxaui" &&
          med.identifierNamespace !== "unknown"
        ) {
          return response.status(400).json({
            message: "identifierNamespace must be one of: rxcui, rxaui, unknown.",
          });
        }

        if (
          med.conceptType !== undefined &&
          med.conceptType !== "SCD" &&
          med.conceptType !== "SBD"
        ) {
          return response.status(400).json({
            message: "conceptType must be one of: SCD, SBD.",
          });
        }

        cleanedMedications.push({
          rxNormCui: rxNormCuiRes.value,
          name: nameRes.value,
          rxAui: rxAuiRes.ok ? rxAuiRes.value : undefined,
          canonicalRxNormCui: canonicalRes.ok ? canonicalRes.value : undefined,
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
          selectedBrand: selectedBrandRes.ok ? selectedBrandRes.value : undefined,
          brandNames: cleanedBrandNames,
          sbdRxNormCui: sbdCuiRes.ok ? sbdCuiRes.value : undefined,
          sbdRxAui: sbdAuiRes.ok ? sbdAuiRes.value : undefined,
          scdRxNormCui: scdCuiRes.ok ? scdCuiRes.value : undefined,
          genericName: genericNameRes.ok ? genericNameRes.value : undefined,
          dosageForm: dosageFormRes.ok ? dosageFormRes.value : undefined,
        });
      }

      // Validate pairCount
      const pairCountRes = parseStrictNonNegativeInt(
        pairCount,
        "pairCount",
        MAX_PAIR_COUNT,
      );
      if (!pairCountRes.ok) {
        return response.status(400).json({ message: pairCountRes.error });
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
      if (!isPlainObject(severityCounts)) {
        return response.status(400).json({
          message: "severityCounts object is required.",
        });
      }

      const majorRes = parseStrictNonNegativeInt(
        severityCounts.major === undefined ? 0 : severityCounts.major,
        "severityCounts.major",
        MAX_PAIR_COUNT,
      );
      const moderateRes = parseStrictNonNegativeInt(
        severityCounts.moderate === undefined ? 0 : severityCounts.moderate,
        "severityCounts.moderate",
        MAX_PAIR_COUNT,
      );
      const minorRes = parseStrictNonNegativeInt(
        severityCounts.minor === undefined ? 0 : severityCounts.minor,
        "severityCounts.minor",
        MAX_PAIR_COUNT,
      );
      const unknownRes = parseStrictNonNegativeInt(
        severityCounts.unknown === undefined ? 0 : severityCounts.unknown,
        "severityCounts.unknown",
        MAX_PAIR_COUNT,
      );
      const noneRes = parseStrictNonNegativeInt(
        severityCounts.none === undefined ? 0 : severityCounts.none,
        "severityCounts.none",
        MAX_PAIR_COUNT,
      );

      if (!majorRes.ok) return response.status(400).json({ message: majorRes.error });
      if (!moderateRes.ok) return response.status(400).json({ message: moderateRes.error });
      if (!minorRes.ok) return response.status(400).json({ message: minorRes.error });
      if (!unknownRes.ok) return response.status(400).json({ message: unknownRes.error });
      if (!noneRes.ok) return response.status(400).json({ message: noneRes.error });

      const cleanedSeverityCounts = {
        major: majorRes.value,
        moderate: moderateRes.value,
        minor: minorRes.value,
        unknown: unknownRes.value,
        none: noneRes.value,
      };

      // Validate optional summaryPairs
      const cleanedSummaryPairs = [];
      if (summaryPairs !== undefined) {
        if (!Array.isArray(summaryPairs)) {
          return response.status(400).json({
            message: "summaryPairs must be an array.",
          });
        }
        if (summaryPairs.length > MAX_SUMMARY_PAIRS) {
          return response.status(400).json({
            message: `summaryPairs must not exceed ${MAX_SUMMARY_PAIRS} entries.`,
          });
        }
        for (const pair of summaryPairs) {
          if (!isPlainObject(pair)) {
            return response.status(400).json({
              message: "Each summaryPairs entry must be an object.",
            });
          }

          const drugARes = parseBoundedOptionalString(pair.drugA, "summaryPairs.drugA", MAX_NAME_LENGTH);
          const drugBRes = parseBoundedOptionalString(pair.drugB, "summaryPairs.drugB", MAX_NAME_LENGTH);
          if (!drugARes.ok) return response.status(400).json({ message: drugARes.error });
          if (!drugBRes.ok) return response.status(400).json({ message: drugBRes.error });
          if (!drugARes.value || !drugBRes.value) {
            return response.status(400).json({
              message: "Each summaryPairs entry must include non-empty drugA and drugB strings.",
            });
          }

          if (
            typeof pair.severity !== "string" ||
            !ALLOWED_PAIR_SEVERITIES.includes(pair.severity.trim() as AllowedPairSeverity)
          ) {
            return response.status(400).json({
              message: `summaryPairs.severity must be one of: ${ALLOWED_PAIR_SEVERITIES.join(", ")}.`,
            });
          }

          const snippetRes = parseBoundedOptionalString(
            pair.mechanismSnippet,
            "summaryPairs.mechanismSnippet",
            MAX_SNIPPET_LENGTH,
          );
          if (!snippetRes.ok) {
            return response.status(400).json({ message: snippetRes.error });
          }

          cleanedSummaryPairs.push({
            drugA: drugARes.value,
            drugB: drugBRes.value,
            severity: pair.severity.trim() as AllowedPairSeverity,
            mechanismSnippet: snippetRes.value,
          });
        }
      }

      // Enforce ownership: assign userId strictly from session
      const historyRecord = await InteractionHistoryModel.create({
        userId: new mongoose.Types.ObjectId(userId),
        medications: cleanedMedications,
        pairCount: pairCountRes.value,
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

      if (!userId || !isValidObjectIdString(userId)) {
        return response.status(401).json({
          message: "Authentication required.",
        });
      }

      const id = typeof request.params.id === "string" ? request.params.id : "";

      if (!id || !isValidObjectIdString(id)) {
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
