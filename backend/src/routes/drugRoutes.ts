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

drugRouter.get("/search", async (request, response) => {
  try {
    const searchText = String(request.query.q ?? "").trim();

    if (!searchText) {
      return response.json([]);
    }

    const escapedSearch = escapeRegex(searchText);
    const searchRegex = new RegExp(escapedSearch, "i");
    const queryLower = searchText.toLowerCase();

    const medications = await DrugModel.find({
      $or: [
        { displayName: { $regex: escapedSearch, $options: "i" } },
        { genericName: { $regex: escapedSearch, $options: "i" } },
        { synonyms: { $regex: escapedSearch, $options: "i" } },
        { brandNames: { $regex: escapedSearch, $options: "i" } },
      ],
    })
      .select(
        "displayName genericName brandNames brandProducts rxNormCui rxAui dosageForm route strength",
      )
      .limit(35)
      .lean();

    const databaseStage =
      DrugModel.db?.readyState === 1
        ? await createMongooseRxNormStoreAdapter().detectStage()
        : medications.some((med) => Boolean(med.rxAui))
          ? "stage3_canonical_rxcui"
          : "stage0_legacy_rxaui";
    const { auiToCui } = loadAuiToCuiDictionaries();

    type RankedSearchEntry = {
      score: number;
      sortName: string;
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

        const brandScore = scoreSearchMatch(brandName, queryLower);
        if (brandScore === 0) {
          continue;
        }

        anyBrandProductMatched = true;
        const resultKey = `SBD:rxcui:${sbdRxNormCui}:${brandName.toLowerCase()}`;
        if (seenResultKeys.has(resultKey)) continue;
        seenResultKeys.add(resultKey);

        rankedResults.push({
          score: 200 + brandScore,
          sortName: `${brandName} ${med.displayName}`.toLowerCase(),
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
            strength: med.strength || parsed.strength,
          },
        });
      }

      const displayScore = scoreSearchMatch(med.displayName, queryLower);
      const genericScore = scoreSearchMatch(med.genericName, queryLower);
      const synonymMatch = Array.isArray(med.synonyms)
        ? med.synonyms.some((syn) => searchRegex.test(String(syn ?? "")))
        : false;
      const scdTextScore = Math.max(
        displayScore,
        genericScore,
        synonymMatch ? 20 : 0,
      );

      // Include generic SCD match whenever the query matches generic/display/synonyms
      // OR as a fallback if brandNames matched without embedded brandProducts metadata.
      if (scdTextScore > 0 || (!anyBrandProductMatched && brandNames.some((b) => searchRegex.test(b)))) {
        const resultKey = `SCD:${scdNamespace}:${med.rxNormCui}`;
        if (!seenResultKeys.has(resultKey)) {
          seenResultKeys.add(resultKey);
          rankedResults.push({
            score: 100 + scdTextScore,
            sortName: med.displayName.toLowerCase(),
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
              strength: med.strength || parsed.strength,
            },
          });
        }
      }
    }

    rankedResults.sort(
      (a, b) =>
        b.score - a.score ||
        a.sortName.length - b.sortName.length ||
        a.sortName.localeCompare(b.sortName),
    );

    const formatted = rankedResults.slice(0, 15).map((entry) => entry.result);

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
    const requestedSource = parseIdentifierSource(
      request.query.source,
      "url_param",
    );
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

    // Extract cached DailyMed evidence (side effects and precautions)
    const { sideEffects, precautions } =
      await extractDailyMedEvidenceForIngredients(activeIngredients, {
        stageOverride: resolution.databaseStage,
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
      dosageForm: medication.dosageForm || parsed.dosageForm,
      dosageFormCategory: parsed.dosageFormCategory,
      route: medication.route || parsed.route,
      strength: medication.strength || parsed.strength,
      activeIngredients,
      classifications,
      classification,
      classificationAttribution,
      sideEffects,
      precautions,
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