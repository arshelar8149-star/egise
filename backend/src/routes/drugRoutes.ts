import { Router } from "express";
import { DrugModel } from "../models/drug.js";
import { parseRxNormConcept } from "../utils/rxNormParser.js";
import {
  resolveDrugIngredients,
  extractDailyMedEvidenceForIngredients,
  extractDrugClassifications,
  fetchDrugClassificationsForIngredients,
} from "../services/drugInformationService.js";
import {
  buildMappingDiagnostics,
  createMongooseRxNormStoreAdapter,
  loadAuiToCuiDictionaries,
  parseIdentifierNamespace,
  parseIdentifierSource,
  resolveDrugIdentifiersBatch,
} from "../services/rxNormResolutionService.js";
import { escapeRegex } from "./interactionRoutes.js";

const drugRouter = Router();

const MAX_SEARCH_QUERY_LENGTH = 120;
const MAX_SEARCH_CANDIDATES = 120;
const MAX_SEARCH_RESULTS = 15;
const MAX_SEARCH_TOKENS = 6;
const SEARCH_PROJECTION =
  "displayName genericName brandNames brandProducts rxNormCui rxAui dosageForm route strength";

const COMBO_SEPARATOR_REGEX = /[\s/\-+,]+/;
const CLEAN_TOKEN_REGEX = /^[a-z0-9]+$/i;
const WORD_SPLIT_REGEX = /[\s/\-+,()[\]]+/;

export function extractSearchTokens(searchText: string): string[] {
  const rawTokens = searchText
    .trim()
    .split(COMBO_SEPARATOR_REGEX)
    .map((tok) => tok.trim().toLowerCase())
    .filter(Boolean);
  const unique: string[] = [];
  for (const tok of rawTokens) {
    if (!unique.includes(tok)) {
      unique.push(tok);
    }
    if (unique.length >= MAX_SEARCH_TOKENS) break;
  }
  return unique;
}

function canUseTokenizedAndSearch(tokens: string[]): boolean {
  return tokens.length >= 2 && tokens.every((tok) => CLEAN_TOKEN_REGEX.test(tok));
}

function scoreMultiTokenMatch(
  candidate: string | null | undefined,
  queryTokens: string[],
  isExactFieldCandidate: boolean,
): number {
  if (queryTokens.length < 2) return 0;
  const clean = String(candidate ?? "").trim().toLowerCase();
  if (!clean) return 0;
  const candidateTokens = clean.split(WORD_SPLIT_REGEX).filter(Boolean);
  if (candidateTokens.length === 0) return 0;

  let allExact = true;
  let allPrefix = true;
  for (const qTok of queryTokens) {
    const hasExact = candidateTokens.some((cTok) => cTok === qTok);
    const hasPrefix = hasExact || candidateTokens.some((cTok) => cTok.startsWith(qTok));
    const hasSubstr = hasPrefix || clean.includes(qTok);
    if (!hasSubstr) return 0;
    if (!hasExact) allExact = false;
    if (!hasPrefix) allPrefix = false;
  }

  if (allExact) {
    if (isExactFieldCandidate && candidateTokens.length === queryTokens.length) {
      return 85;
    }
    return 45;
  }
  return allPrefix ? 40 : 25;
}

export type SearchCandidateDrug = {
  _id?: unknown;
  displayName: string;
  genericName?: string;
  brandNames?: string[];
  brandProducts?: Array<{
    brandName?: string;
    displayName?: string;
    sbdRxNormCui?: string;
    sbdRxAui?: string;
  }>;
  synonyms?: string[];
  rxNormCui: string;
  rxAui?: string;
  dosageForm?: string;
  route?: string;
  strength?: string;
};

function scoreSearchMatch(candidate: string | null | undefined, queryLower: string): number {
  const clean = String(candidate ?? "").trim().toLowerCase();
  if (!clean || !queryLower) return 0;
  if (clean === queryLower) return 100;
  if (clean.startsWith(queryLower)) return 65;
  if (clean.split(/[\s/\-()[\]]+/).some((tok) => tok.startsWith(queryLower))) {
    return 45;
  }
  if (clean.includes(queryLower)) return 25;
  return 0;
}

function scoreBrandTier(brandScore: number): number {
  if (brandScore === 100) return 320;
  if (brandScore === 65) return 260;
  if (brandScore === 45) return 230;
  if (brandScore === 25) return 130;
  return 0;
}

function scoreScdTier(
  displayScore: number,
  genericScore: number,
  synonymScore: number,
  isMultiIngredientGeneric: boolean,
): number {
  if (genericScore === 100) return isMultiIngredientGeneric ? 300 : 310;
  if (displayScore === 100) return 300;
  if (genericScore === 85) return 285;
  if (genericScore === 65 || displayScore === 65) return 250;
  if (genericScore === 45 || displayScore === 45) return 220;
  if (genericScore === 40 || displayScore === 40) return 210;
  if (genericScore === 25 || displayScore === 25) return 150;
  if (synonymScore === 100) return 145;
  if (synonymScore > 0) return 140;
  return 0;
}

function scoreBrandFallbackTier(brandScore: number): number {
  if (brandScore === 100) return 190;
  if (brandScore === 65) return 160;
  if (brandScore === 45 || brandScore === 40) return 135;
  if (brandScore === 25) return 110;
  return 0;
}

export function rankDrugSearchResults(
  medications: SearchCandidateDrug[],
  searchText: string,
  databaseStage: "stage0_legacy_rxaui" | "stage3_canonical_rxcui",
  auiToCui: Map<string, string>,
): Record<string, unknown>[] {
  const queryLower = searchText.trim().toLowerCase();
  if (!queryLower) {
    return [];
  }
  const queryTokens = extractSearchTokens(searchText);
  const useMultiToken = canUseTokenizedAndSearch(queryTokens);

  type RankedSearchEntry = {
    score: number;
    sortName: string;
    rxKey: string;
    result: Record<string, unknown>;
  };

  const rankedResults: RankedSearchEntry[] = [];
  const seenResultKeys = new Set<string>();

  for (const med of medications) {
    const parsed = parseRxNormConcept(med.displayName);
    const isStage3Record =
      databaseStage === "stage3_canonical_rxcui" || Boolean(med.rxAui);
    const scdNamespace = isStage3Record ? "rxcui" : "rxaui";
    const scdCanonicalRxNormCui = isStage3Record
      ? med.rxNormCui
      : (med.rxNormCui ? auiToCui.get(med.rxNormCui) : undefined);

    const brandNames = Array.isArray(med.brandNames)
      ? med.brandNames.filter((b): b is string => Boolean(String(b ?? "").trim()))
      : [];
    const brandProducts = Array.isArray(med.brandProducts)
      ? med.brandProducts
      : [];

    let anyBrandProductMatched = false;

    for (const bp of brandProducts) {
      const brandName = String(bp?.brandName ?? "").trim();
      const sbdRxNormCui = String(bp?.sbdRxNormCui ?? "").trim();
      if (!brandName || !sbdRxNormCui) continue;

      const brandScore = Math.max(
        scoreSearchMatch(brandName, queryLower),
        useMultiToken ? scoreMultiTokenMatch(brandName, queryTokens, true) : 0,
      );
      if (brandScore === 0) {
        continue;
      }

      anyBrandProductMatched = true;
      const resultKey = `SBD:rxcui:${sbdRxNormCui}:${brandName.toLowerCase()}`;
      if (seenResultKeys.has(resultKey)) continue;
      seenResultKeys.add(resultKey);

      rankedResults.push({
        score: scoreBrandTier(brandScore),
        sortName: `${brandName} ${med.displayName}`.toLowerCase(),
        rxKey: sbdRxNormCui,
        result: {
          _id: `${String(med._id ?? med.rxNormCui)}:${sbdRxNormCui}`,
          conceptType: "SBD" as const,
          brandName,
          selectedBrand: brandName,
          brandDisplayName: bp.displayName,
          displayName: med.displayName,
          genericName: med.genericName,
          brandNames,
          rxNormCui: sbdRxNormCui,
          rxAui: bp.sbdRxAui,
          sbdRxNormCui,
          sbdRxAui: bp.sbdRxAui,
          canonicalRxNormCui: sbdRxNormCui,
          scdRxNormCui: scdCanonicalRxNormCui,
          scdStorageRxNormCui: med.rxNormCui,
          identifierNamespace: "rxcui" as const,
          identifierSource: "rxnorm_catalog" as const,
          dosageForm: med.dosageForm || parsed.dosageForm,
          dosageFormCategory: parsed.dosageFormCategory,
          route: med.route || parsed.route,
          strength:
            parsed.ingredients && parsed.ingredients.length > 1 && parsed.strength
              ? parsed.strength
              : med.strength || parsed.strength,
        },
      });
    }

    const displayScore = Math.max(
      scoreSearchMatch(med.displayName, queryLower),
      useMultiToken ? scoreMultiTokenMatch(med.displayName, queryTokens, false) : 0,
    );
    const genericScore = Math.max(
      scoreSearchMatch(med.genericName, queryLower),
      useMultiToken ? scoreMultiTokenMatch(med.genericName, queryTokens, true) : 0,
    );
    const synonymScore = Array.isArray(med.synonyms)
      ? med.synonyms.reduce(
          (best, syn) => {
            const synStr = String(syn ?? "");
            return Math.max(
              best,
              scoreSearchMatch(synStr, queryLower),
              useMultiToken ? scoreMultiTokenMatch(synStr, queryTokens, false) : 0,
            );
          },
          0,
        )
      : 0;
    const isMultiIngredientGeneric = String(med.genericName ?? "").includes("/");
    const scdRank = scoreScdTier(
      displayScore,
      genericScore,
      synonymScore,
      isMultiIngredientGeneric,
    );

    const bestBrandFallbackScore = !anyBrandProductMatched
      ? brandNames.reduce(
          (best, b) =>
            Math.max(
              best,
              scoreSearchMatch(b, queryLower),
              useMultiToken ? scoreMultiTokenMatch(b, queryTokens, true) : 0,
            ),
          0,
        )
      : 0;
    const fallbackRank = scoreBrandFallbackTier(bestBrandFallbackScore);

    // Fallback cross-field multi-token check (e.g. ingredient in genericName + form in displayName)
    let crossFieldScore = 0;
    if (useMultiToken && scdRank === 0 && fallbackRank === 0) {
      const combinedText = [
        med.displayName,
        med.genericName ?? "",
        ...(Array.isArray(med.synonyms) ? med.synonyms : []),
      ].join(" ");
      crossFieldScore = scoreMultiTokenMatch(combinedText, queryTokens, false);
    }
    const crossFieldRank = crossFieldScore === 45 ? 200 : crossFieldScore === 40 ? 185 : crossFieldScore === 25 ? 140 : 0;

    // Include generic SCD match whenever the query matches generic/display/synonyms
    // OR as a fallback if brandNames matched without embedded brandProducts metadata.
    const finalScdScore = Math.max(scdRank, fallbackRank, crossFieldRank);
    if (finalScdScore > 0) {
      const resultKey = `SCD:${scdNamespace}:${med.rxNormCui}`;
      if (!seenResultKeys.has(resultKey)) {
        seenResultKeys.add(resultKey);
        rankedResults.push({
          score: finalScdScore,
          sortName: med.displayName.toLowerCase(),
          rxKey: String(med.rxNormCui ?? ""),
          result: {
            _id: med._id,
            conceptType: "SCD" as const,
            brandName: undefined,
            selectedBrand: undefined,
            displayName: med.displayName,
            genericName: med.genericName,
            brandNames,
            rxNormCui: med.rxNormCui,
            rxAui: med.rxAui ?? (!isStage3Record ? med.rxNormCui : undefined),
            canonicalRxNormCui: scdCanonicalRxNormCui,
            scdRxNormCui: scdCanonicalRxNormCui,
            identifierNamespace: scdNamespace,
            identifierSource: "rxnorm_catalog" as const,
            dosageForm: med.dosageForm || parsed.dosageForm,
            dosageFormCategory: parsed.dosageFormCategory,
            route: med.route || parsed.route,
            strength:
              parsed.ingredients && parsed.ingredients.length > 1 && parsed.strength
                ? parsed.strength
                : med.strength || parsed.strength,
          },
        });
      }
    }
  }

  rankedResults.sort(
    (a, b) =>
      b.score - a.score ||
      a.sortName.length - b.sortName.length ||
      a.sortName.localeCompare(b.sortName) ||
      a.rxKey.localeCompare(b.rxKey),
  );

  return rankedResults.slice(0, MAX_SEARCH_RESULTS).map((entry) => entry.result);
}

drugRouter.get("/search", async (request, response) => {
  try {
    const rawQuery = request.query.q;

    if (rawQuery === undefined) {
      return response.json([]);
    }

    if (typeof rawQuery !== "string") {
      return response.status(400).json({
        message: "Search query parameter q must be a single string.",
      });
    }

    const searchText = rawQuery.trim();

    if (!searchText) {
      return response.json([]);
    }

    if (searchText.length > MAX_SEARCH_QUERY_LENGTH) {
      return response.status(400).json({
        message: `Search query must not exceed ${MAX_SEARCH_QUERY_LENGTH} characters.`,
      });
    }

    const escapedSearch = escapeRegex(searchText);
    const prefixRegex = `^${escapedSearch}`;

    // Never honor client-supplied sort/rank/source parameters on public search.
    const [prefixCandidates, broadCandidates] = await Promise.all([
      DrugModel.find({
        $or: [
          { genericName: { $regex: prefixRegex, $options: "i" } },
          { displayName: { $regex: prefixRegex, $options: "i" } },
          { brandNames: { $regex: prefixRegex, $options: "i" } },
          { "brandProducts.brandName": { $regex: prefixRegex, $options: "i" } },
        ],
      })
        .select(SEARCH_PROJECTION)
        .limit(MAX_SEARCH_CANDIDATES)
        .lean(),
      DrugModel.find({
        $or: [
          { displayName: { $regex: escapedSearch, $options: "i" } },
          { genericName: { $regex: escapedSearch, $options: "i" } },
          { synonyms: { $regex: escapedSearch, $options: "i" } },
          { brandNames: { $regex: escapedSearch, $options: "i" } },
          { "brandProducts.brandName": { $regex: escapedSearch, $options: "i" } },
        ],
      })
        .select(SEARCH_PROJECTION)
        .limit(MAX_SEARCH_CANDIDATES)
        .lean(),
    ]);

    const dedupedById = new Map<string, SearchCandidateDrug>();
    for (const med of [...prefixCandidates, ...broadCandidates]) {
      const key = String(med._id ?? med.rxNormCui ?? "");
      if (key && !dedupedById.has(key)) {
        dedupedById.set(key, med as SearchCandidateDrug);
      }
    }

    // Tokenized AND fallback for multi-token combination, strength, and dosage-form queries
    // (e.g. "amoxicillin clavulanate", "amoxicillin / clavulanate", "amoxicillin-clavulanate")
    // where RxNorm inserts strengths between ingredient names.
    const searchTokens = extractSearchTokens(searchText);
    if (canUseTokenizedAndSearch(searchTokens) && dedupedById.size < MAX_SEARCH_RESULTS) {
      const tokenClauses = searchTokens.map((tok) => {
        const escapedTok = escapeRegex(tok);
        return {
          $or: [
            { displayName: { $regex: escapedTok, $options: "i" } },
            { genericName: { $regex: escapedTok, $options: "i" } },
            { synonyms: { $regex: escapedTok, $options: "i" } },
            { brandNames: { $regex: escapedTok, $options: "i" } },
            { "brandProducts.brandName": { $regex: escapedTok, $options: "i" } },
          ],
        };
      });

      const tokenCandidates = await DrugModel.find({ $and: tokenClauses })
        .select(SEARCH_PROJECTION)
        .limit(MAX_SEARCH_CANDIDATES)
        .lean();

      for (const med of tokenCandidates) {
        const key = String(med._id ?? med.rxNormCui ?? "");
        if (key && !dedupedById.has(key)) {
          dedupedById.set(key, med as SearchCandidateDrug);
        }
      }
    }

    const medications = [...dedupedById.values()];

    const databaseStage =
      DrugModel.db?.readyState === 1
        ? await createMongooseRxNormStoreAdapter().detectStage()
        : medications.some((med) => Boolean(med.rxAui))
          ? "stage3_canonical_rxcui"
          : "stage0_legacy_rxaui";
    const { auiToCui } = loadAuiToCuiDictionaries();

    const formatted = rankDrugSearchResults(
      medications,
      searchText,
      databaseStage,
      auiToCui,
    );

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

    const requestedNamespace = parseIdentifierNamespace(request.query.namespace);
    const rawRequestedSource = parseIdentifierSource(
      request.query.source,
      "url_param",
    );
    // Do not trust client-supplied `source=rxnorm_catalog` to bypass cross-namespace
    // collision enforcement; only explicit `namespace=rxcui|rxaui` narrows search scope.
    const requestedSource =
      rawRequestedSource === "rxnorm_catalog" ? "url_param" : rawRequestedSource;
    const expectedName = String(request.query.name ?? "").trim() || undefined;

    const resolution = await resolveDrugIdentifiersBatch([
      {
        identifier,
        namespace: requestedNamespace,
        source: requestedSource,
        expectedName,
      },
    ]);

    const entry = resolution.entries[0];

    if (entry.status === "ambiguous_namespace_collision") {
      const mappingDiagnostics = buildMappingDiagnostics({
        databaseStage: resolution.databaseStage,
        entries: [entry],
      });
      return response.status(409).json({
        message:
          "Identifier collides across canonical RxNorm CUI and legacy RxAUI namespaces. Provide namespace=rxcui or namespace=rxaui.",
        identifier,
        candidates: entry.ambiguousCandidates ?? [],
        mappingDiagnostics,
      });
    }

    const rawMatchedDrug = (entry.matchedDrug ?? entry.parentScdDrug) as
      | (Record<string, unknown> & {
          displayName: string;
          genericName?: string;
          brandNames?: string[];
          synonyms?: string[];
          rxNormCui?: string;
          rxAui?: string;
          dosageForm?: string;
          route?: string;
          strength?: string;
          classifications?: unknown[];
          classification?: unknown;
          sourceIdentifiers?: unknown[];
          sourceMetadata?: unknown[];
          isActive?: boolean;
        })
      | undefined;

    if (!rawMatchedDrug && entry.ingredients.length === 0) {
      return response.status(404).json({
        message:
          "Medication was not found in the indexed AEGIS RxNorm data.",
      });
    }

    const effectiveDisplayName =
      String(rawMatchedDrug?.displayName ?? entry.resolvedDisplayName ?? identifier).trim();
    const medication = rawMatchedDrug ?? {
      displayName: effectiveDisplayName,
      rxNormCui: entry.canonicalDrugRxNormCui ?? identifier,
      brandNames: entry.selectedBrand ? [entry.selectedBrand] : [],
      synonyms: [],
      sourceIdentifiers: [],
      sourceMetadata: [],
    };

    const parsed = parseRxNormConcept(
      String(medication.displayName ?? "").replace(/\s*\[[^\]]+\]\s*$/, "").trim(),
    );

    // Resolve constituent active ingredients preserving database stage and provenance
    const activeIngredients =
      entry.ingredients.length > 0
        ? entry.ingredients.map((i) => ({
            rxNormCui: i.rxNormCui,
            ingredientName: i.ingredientName,
            rxAui: i.rxAui,
            canonicalResolved: i.canonicalResolved,
            resolutionNamespace: i.resolutionNamespace,
          }))
        : await resolveDrugIngredients({
            rxNormCui:
              resolution.databaseStage === "stage3_canonical_rxcui" ||
              Boolean(medication.rxAui)
                ? medication.rxNormCui ?? undefined
                : undefined,
            rxAui:
              medication.rxAui ??
              (resolution.databaseStage === "stage0_legacy_rxaui"
                ? medication.rxNormCui ?? undefined
                : undefined),
            identifierNamespace: entry.resolvedNamespace,
            source: "rxnorm_catalog",
            expectedName: medication.displayName,
          });

    const effectiveDosageForm = medication.dosageForm || parsed.dosageForm;
    const effectiveRoute = medication.route || parsed.route;
    const effectiveStrength =
      parsed.ingredients && parsed.ingredients.length > 1 && parsed.strength
        ? parsed.strength
        : medication.strength || parsed.strength;

    // Extract DailyMed evidence (side effects, precautions, contraindications)
    // matched by active ingredient and validated against selected route/dosage form.
    // Live fallback is strictly read-only (zero MongoDB writes).
    const {
      sideEffects,
      precautions,
      contraindications,
      dailyMedMatchSummary,
    } = await extractDailyMedEvidenceForIngredients(activeIngredients, {
      stageOverride: resolution.databaseStage,
      selectedRoute: effectiveRoute,
      selectedDosageForm: effectiveDosageForm,
      selectedIngredientCount: activeIngredients.length,
      allowLiveDailyMedFallback: process.env.DAILYMED_LIVE_FALLBACK !== "false",
    });

    // Read-only join against env-selected verified classification collection (canonical RxCUIs only)
    const stagedClassifications =
      await fetchDrugClassificationsForIngredients(activeIngredients);
    const classifications =
      stagedClassifications.length > 0
        ? stagedClassifications
        : extractDrugClassifications(
            medication as Parameters<typeof extractDrugClassifications>[0],
          );
    const classification =
      classifications.length > 0
        ? classifications.map((c) => c.className)
        : undefined;
    const classificationAttribution =
      classifications.length > 0
        ? (classifications[0]?.attribution ?? undefined)
        : undefined;

    const mappingDiagnostics = buildMappingDiagnostics({
      databaseStage: resolution.databaseStage,
      entries: [entry],
    });

    const isSbdEntry = entry.conceptType === "SBD";

    return response.json({
      displayName: isSbdEntry
        ? String(rawMatchedDrug?.displayName ?? entry.resolvedDisplayName ?? medication.displayName)
        : medication.displayName,
      conceptType: entry.conceptType,
      selectedBrand: entry.selectedBrand,
      brandDisplayName: isSbdEntry ? entry.resolvedDisplayName : undefined,
      genericName: medication.genericName,
      brandNames:
        Array.isArray(medication.brandNames) && medication.brandNames.length > 0
          ? medication.brandNames
          : entry.selectedBrand
            ? [entry.selectedBrand]
            : [],
      synonyms: medication.synonyms ?? [],
      rxNormCui: isSbdEntry
        ? (entry.canonicalDrugRxNormCui ?? identifier)
        : medication.rxNormCui,
      rxAui: isSbdEntry ? entry.legacyDrugRxAui : medication.rxAui,
      sbdRxNormCui: isSbdEntry ? (entry.canonicalDrugRxNormCui ?? identifier) : undefined,
      sbdRxAui: isSbdEntry ? entry.legacyDrugRxAui : undefined,
      scdRxNormCui: entry.scdRxNormCui,
      canonicalRxNormCui: entry.canonicalDrugRxNormCui,
      identifierNamespace: entry.resolvedNamespace,
      dosageForm: effectiveDosageForm,
      dosageFormCategory: parsed.dosageFormCategory,
      route: effectiveRoute,
      strength: effectiveStrength,
      activeIngredients,
      classifications,
      classification,
      classificationAttribution,
      sideEffects,
      precautions,
      contraindications,
      dailyMedMatchSummary,
      sourceIdentifiers: medication.sourceIdentifiers ?? [],
      sourceMetadata: medication.sourceMetadata ?? [],
      isActive: medication.isActive,
      mappingDiagnostics,
    });
  } catch (error) {
    console.error("Drug details lookup failed:", error);

    return response.status(500).json({
      message: "Unable to retrieve medication information.",
    });
  }
});

export default drugRouter;