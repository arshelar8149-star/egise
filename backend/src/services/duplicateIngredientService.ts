import { parseRxNormConcept } from "../utils/rxNormParser.js";
import {
  normalizeRxNormName,
  type DrugResolutionEntry,
} from "./rxNormResolutionService.js";

export type DuplicateIngredientMedicationItem = {
  requestedIdentifier: string;
  selectionKey?: string;
  canonicalDrugRxNormCui?: string;
  legacyDrugRxAui?: string;
  sbdRxNormCui?: string;
  scdRxNormCui?: string;
  conceptType?: "SCD" | "SBD";
  selectedBrand?: string;
  displayName: string;
  genericProductName: string;
  genericName?: string;
  brandLabel?: string;
  brandStatus: "identified" | "not_identified";
  dosageForm?: string;
  route?: string;
  strength?: string;
  isCombinationProduct: boolean;
  allIngredientRxNormCuis: string[];
  allIngredientNames: string[];
  identifierNamespace: "rxcui" | "rxaui" | "unknown";
};

export type DuplicateIngredientEvidence = {
  sourceName: "RxNorm";
  sourceSection: string;
  ingredientRxNormCui: string;
  medicationRxNormCuis: string[];
};

export type DuplicateIngredientFinding = {
  findingType: "exact_active_ingredient_duplication";
  equivalenceBasis: "canonical_rxnorm_ingredient_cui";
  ingredientRxNormCui: string;
  ingredientRxAui?: string;
  ingredientName: string;
  normalizedIngredientName: string;
  medications: DuplicateIngredientMedicationItem[];
  medicationCount: number;
  duplicationDimensions: {
    multipleBrandsOrProducts: boolean;
    differentStrengths: boolean;
    differentDosageForms: boolean;
    differentRoutes: boolean;
    involvesCombinationProduct: boolean;
  };
  clinicalContextNotice?: string;
  explanation: string;
  evidence: DuplicateIngredientEvidence[];
};

export type DuplicateIngredientSummary = {
  totalDuplicateGroups: number;
  totalMedicationsInvolved: number;
  crossCombinationGroups: number;
  crossFormOrStrengthGroups: number;
  therapeuticClassOverlapIncluded: false;
  findings: DuplicateIngredientFinding[];
};

const STRENGTH_EXTRACTION_REGEX =
  /((?:\d+(?:\.\d+)?\s*(?:MG|ML|UNT|MEQ|ACTUAT|MCG|UG|GM|%|HR|BAU|AU|SQ-U)(?:\/(?:\d+(?:\.\d+)?\s*)?(?:ML|ACTUAT|HR|MG|GM|DOSE))?))/i;

const RELEASE_MODIFIER_REGEX =
  /\b(extended\s+release|delayed\s+release|sustained\s+release|controlled\s+release|chewable|disintegrating|effervescent)\b/i;

const KNOWN_SALT_OR_ESTER_MODIFIER_REGEX =
  /\b(sodium|potassium|calcium|magnesium|tartrate|succinate|besylate|epolamine|fumarate|hydrochloride|hcl|maleate|citrate|gluconate|sulfate|acetate|phosphate|dipropionate|valerate|furoate|pamoate|hyclate|monohydrate|mesylate|bromide|chloride)\b/i;

/**
 * Extracts a trailing bracketed brand token from an RxNorm SBD display string
 * (e.g. "naproxen sodium 220 MG Oral Tablet [Aleve]" -> "Aleve").
 */
export function extractBracketedBrandName(displayName?: string | null): {
  brandLabel?: string;
  conceptWithoutBrand: string;
} {
  const raw = String(displayName ?? "").trim();
  if (!raw) {
    return { conceptWithoutBrand: "" };
  }

  const bracketMatch = raw.match(/\s*\[([^\]]+)\]\s*$/);
  if (!bracketMatch) {
    return { conceptWithoutBrand: raw };
  }

  const brandLabel = bracketMatch[1].trim() || undefined;
  const conceptWithoutBrand = raw.slice(0, bracketMatch.index).trim();
  return {
    brandLabel,
    conceptWithoutBrand,
  };
}

/**
 * Extracts strength for a specific target ingredient within either single-ingredient
 * or multi-ingredient ("A 325 MG / B 50 MG Tablet") RxNorm display strings.
 */
function extractComponentStrength(
  conceptWithoutBrand: string,
  parsedStrength: string | undefined,
  parsedRawDoseForm: string | undefined,
  targetIngredientName: string,
): string | undefined {
  const body =
    parsedRawDoseForm &&
    conceptWithoutBrand.toLowerCase().endsWith(parsedRawDoseForm.toLowerCase())
      ? conceptWithoutBrand.slice(0, -parsedRawDoseForm.length).trim()
      : conceptWithoutBrand;

  const segments = body.split(/\s+\/\s+/);
  if (segments.length <= 1) {
    const match = body.match(STRENGTH_EXTRACTION_REGEX);
    return parsedStrength ?? (match ? match[1].trim() : undefined);
  }

  const normTarget = normalizeRxNormName(targetIngredientName);
  if (normTarget) {
    const matchingSegment = segments.find((seg) =>
      normalizeRxNormName(seg).includes(normTarget),
    );
    if (matchingSegment) {
      const segMatch = matchingSegment.match(STRENGTH_EXTRACTION_REGEX);
      if (segMatch) {
        return segMatch[1].trim();
      }
    }
  }

  return parsedStrength;
}

/**
 * Extracts the stem immediately preceding dosage strength (e.g. "metoprolol tartrate"
 * vs "metoprolol succinate") to surface salt/ester context without conflating distinct RxCUIs.
 */
function extractIngredientSaltStem(
  conceptWithoutBrand: string,
  parsedRawDoseForm: string | undefined,
  targetIngredientName: string,
): string {
  const body =
    parsedRawDoseForm &&
    conceptWithoutBrand.toLowerCase().endsWith(parsedRawDoseForm.toLowerCase())
      ? conceptWithoutBrand.slice(0, -parsedRawDoseForm.length).trim()
      : conceptWithoutBrand;

  const normTarget = normalizeRxNormName(targetIngredientName);
  const segments = body.split(/\s+\/\s+/);
  const targetSegment =
    segments.find(
      (seg) => normTarget && normalizeRxNormName(seg).includes(normTarget),
    ) ?? segments[0] ?? "";

  const withoutPkgPrefix = targetSegment
    .replace(/^(?:\d+(?:\.\d+)?\s*(?:ML|L)\s+)/i, "")
    .trim();

  const strengthMatch = withoutPkgPrefix.match(STRENGTH_EXTRACTION_REGEX);
  const stem = strengthMatch && typeof strengthMatch.index === "number"
    ? withoutPkgPrefix.slice(0, strengthMatch.index).trim()
    : withoutPkgPrefix;

  return normalizeRxNormName(stem);
}

function inferFallbackRoute(
  explicitRoute: string | undefined,
  rawDoseForm: string | undefined,
  dosageForm: string | undefined,
): string | undefined {
  if (explicitRoute) {
    return explicitRoute;
  }

  const hint = normalizeRxNormName(rawDoseForm || dosageForm);
  if (!hint) {
    return undefined;
  }

  if (
    hint.includes("medicated patch") ||
    hint.includes("medicated pad") ||
    hint.includes("medicated tape") ||
    hint.includes("medicated shampoo") ||
    hint.includes("medicated bar soap") ||
    hint.includes("medicated liquid soap") ||
    hint === "patch"
  ) {
    return "Topical / Cutaneous";
  }

  if (hint.includes("cream") || hint.includes("ointment") || hint.includes("lotion")) {
    return "Topical";
  }

  return undefined;
}

function buildMedicationItem(
  entry: DrugResolutionEntry,
  targetIngredientName: string,
): DuplicateIngredientMedicationItem {
  const drugDoc = entry.matchedDrug;
  const catalogDoc = drugDoc ?? entry.parentScdDrug;
  const rawDisplayName =
    String(drugDoc?.displayName ?? "").trim() ||
    entry.resolvedDisplayName ||
    String(catalogDoc?.displayName ?? "").trim() ||
    entry.expectedName ||
    entry.requestedIdentifier;

  const { brandLabel: bracketBrand, conceptWithoutBrand } =
    extractBracketedBrandName(rawDisplayName);

  const explicitBrand = String(entry.selectedBrand ?? "").trim() || undefined;
  // Never guess brandNamesArr[0] for generic SCD concepts; only surface validated brand provenance.
  const brandLabel = explicitBrand || bracketBrand || undefined;
  const genericProductName =
    String(catalogDoc?.displayName ?? "").trim() ||
    conceptWithoutBrand ||
    rawDisplayName;
  const displayName = rawDisplayName;

  const parsed = parseRxNormConcept(conceptWithoutBrand || genericProductName);

  const rawStrength = String(catalogDoc?.strength ?? "").trim() || undefined;
  const componentStrength = extractComponentStrength(
    conceptWithoutBrand || genericProductName,
    rawStrength ?? parsed.strength,
    parsed.rawDoseForm,
    targetIngredientName,
  );

  const dosageForm =
    String(catalogDoc?.dosageForm ?? "").trim() || parsed.dosageForm || undefined;
  const explicitRoute =
    String(catalogDoc?.route ?? "").trim() || parsed.route || undefined;
  const route = inferFallbackRoute(explicitRoute, parsed.rawDoseForm, dosageForm);
  const genericName =
    String(catalogDoc?.genericName ?? "").trim() || undefined;

  const canonicalIngredients = entry.ingredients.filter(
    (ing) => ing.canonicalResolved && Boolean(ing.rxNormCui),
  );

  const inferredConceptType: "SCD" | "SBD" | undefined =
    entry.conceptType ??
    (brandLabel ? "SBD" : catalogDoc ? "SCD" : undefined);

  return {
    requestedIdentifier: entry.requestedIdentifier,
    selectionKey: entry.requestKey,
    canonicalDrugRxNormCui: entry.canonicalDrugRxNormCui,
    legacyDrugRxAui: entry.legacyDrugRxAui,
    sbdRxNormCui:
      inferredConceptType === "SBD"
        ? (entry.canonicalDrugRxNormCui ?? entry.requestedIdentifier)
        : undefined,
    scdRxNormCui: entry.scdRxNormCui,
    conceptType: inferredConceptType,
    selectedBrand: brandLabel,
    displayName,
    genericProductName,
    genericName,
    brandLabel,
    brandStatus: brandLabel ? "identified" : "not_identified",
    dosageForm,
    route,
    strength: componentStrength,
    isCombinationProduct: canonicalIngredients.length > 1,
    allIngredientRxNormCuis: canonicalIngredients.map((i) => i.rxNormCui),
    allIngredientNames: canonicalIngredients.map((i) => i.ingredientName),
    identifierNamespace: entry.resolvedNamespace ?? entry.requestedNamespace,
  };
}

function computeClinicalContextNotice(params: {
  ingredientName: string;
  ingredientRxNormCui: string;
  medications: DuplicateIngredientMedicationItem[];
  rawDisplayNames: string[];
  differentRoutes: boolean;
}): string | undefined {
  const {
    ingredientName,
    ingredientRxNormCui,
    medications,
    rawDisplayNames,
    differentRoutes,
  } = params;

  const releaseModifiers = new Set<string>();
  const saltModifiers = new Set<string>();

  for (const name of rawDisplayNames) {
    const { conceptWithoutBrand } = extractBracketedBrandName(name);
    const parsed = parseRxNormConcept(conceptWithoutBrand);
    const releaseMatch = conceptWithoutBrand.match(RELEASE_MODIFIER_REGEX);
    if (releaseMatch) {
      releaseModifiers.add(normalizeRxNormName(releaseMatch[1]));
    } else if (parsed.dosageForm) {
      releaseModifiers.add("standard");
    }

    const stem = extractIngredientSaltStem(
      conceptWithoutBrand,
      parsed.rawDoseForm,
      ingredientName,
    );
    const saltMatch = stem.match(KNOWN_SALT_OR_ESTER_MODIFIER_REGEX);
    if (saltMatch) {
      saltModifiers.add(normalizeRxNormName(saltMatch[1]));
    } else if (stem) {
      saltModifiers.add("base");
    }
  }

  const hasMixedReleaseProfiles = releaseModifiers.size > 1;
  const hasMixedSaltForms = saltModifiers.size > 1;
  const hasAnyRouteDifference = differentRoutes && medications.length >= 2;

  if (!hasAnyRouteDifference && !hasMixedReleaseProfiles && !hasMixedSaltForms) {
    return undefined;
  }

  const differences: string[] = [];
  if (hasAnyRouteDifference) {
    const routes = [
      ...new Set(medications.map((m) => m.route).filter(Boolean)),
    ];
    differences.push(`routes of administration (${routes.join(" vs. ")})`);
  }
  if (hasMixedReleaseProfiles) {
    differences.push("release profiles");
  }
  if (hasMixedSaltForms) {
    differences.push("salt/ester forms within the same base ingredient");
  }

  return `These products share the validated RxNorm base active ingredient ${ingredientName} (RxCUI ${ingredientRxNormCui}), but differ in ${differences.join(", ")}. Systemic exposure and clinical bioequivalence may differ and should be reviewed rather than assumed identical.`;
}

function buildDuplicateExplanation(params: {
  ingredientName: string;
  ingredientRxNormCui: string;
  medications: DuplicateIngredientMedicationItem[];
  dimensions: DuplicateIngredientFinding["duplicationDimensions"];
}): string {
  const { ingredientName, ingredientRxNormCui, medications, dimensions } =
    params;

  const descriptors: string[] = [];
  if (dimensions.involvesCombinationProduct) {
    descriptors.push("combination product overlap");
  }
  if (dimensions.multipleBrandsOrProducts) {
    descriptors.push("multiple products or brands");
  }
  if (dimensions.differentStrengths) {
    descriptors.push("different strengths");
  }
  if (dimensions.differentDosageForms) {
    descriptors.push("different dosage forms");
  }
  if (dimensions.differentRoutes) {
    descriptors.push("different routes");
  }

  const contextSuffix =
    descriptors.length > 0 ? ` involving ${descriptors.join(", ")}` : "";

  const medSummaries = medications
    .map((m) => {
      const attrs = [
        m.brandLabel ? `Brand: ${m.brandLabel}` : undefined,
        m.strength,
        m.dosageForm,
        m.route,
        m.isCombinationProduct ? "Combination product" : undefined,
      ]
        .filter(Boolean)
        .join(", ");
      return attrs ? `${m.displayName} (${attrs})` : m.displayName;
    })
    .join("; ");

  return `${medications.length} selected medications contain the identical active ingredient ${ingredientName} (canonical RxNorm CUI ${ingredientRxNormCui})${contextSuffix}: ${medSummaries}.`;
}

/**
 * Detects exact duplicate active ingredients across all resolved medications.
 * - Uses strictly canonical ingredient RxNorm CUIs resolved by Phase 1.
 * - Never performs heuristic salt stripping or unvalidated equivalence inference.
 * - Excludes ambiguous collision IDs and unmapped entries instead of guessing.
 * - Strictly distinguishes exact ingredient duplication from therapeutic-class overlap.
 */
export function detectDuplicateActiveIngredients(
  entries: DrugResolutionEntry[],
): DuplicateIngredientSummary {
  const resolvedEntries = entries.filter(
    (entry) => entry.status === "resolved" && entry.ingredients.length > 0,
  );

  const groupsByCanonicalIngCui = new Map<
    string,
    {
      ingredientRxNormCui: string;
      ingredientRxAui?: string;
      ingredientName: string;
      membersByRequestId: Map<string, DrugResolutionEntry>;
    }
  >();

  for (const entry of resolvedEntries) {
    const memberKey =
      entry.requestKey ||
      `${entry.conceptType ?? ""}:${entry.resolvedNamespace ?? entry.requestedNamespace}:${entry.requestedIdentifier}:${entry.selectedBrand ?? ""}`;

    for (const ing of entry.ingredients) {
      // Strict guard: only group ingredients with validated canonical RxNorm CUIs.
      if (!ing.canonicalResolved || !ing.rxNormCui) {
        continue;
      }

      const cleanCui = String(ing.rxNormCui).trim();
      if (!cleanCui) continue;

      let group = groupsByCanonicalIngCui.get(cleanCui);
      if (!group) {
        group = {
          ingredientRxNormCui: cleanCui,
          ingredientRxAui: ing.rxAui,
          ingredientName: ing.ingredientName || cleanCui,
          membersByRequestId: new Map(),
        };
        groupsByCanonicalIngCui.set(cleanCui, group);
      } else if (!group.ingredientRxAui && ing.rxAui) {
        group.ingredientRxAui = ing.rxAui;
      }

      if (!group.membersByRequestId.has(memberKey)) {
        group.membersByRequestId.set(memberKey, entry);
      }
    }
  }

  const findings: DuplicateIngredientFinding[] = [];
  const allInvolvedMedicationIds = new Set<string>();

  for (const group of groupsByCanonicalIngCui.values()) {
    if (group.membersByRequestId.size < 2) {
      continue;
    }

    const memberEntries = [...group.membersByRequestId.values()];
    const medicationItems = memberEntries.map((entry) =>
      buildMedicationItem(entry, group.ingredientName),
    );

    const distinctStrengths = new Set(
      medicationItems
        .map((m) => normalizeRxNormName(m.strength))
        .filter(Boolean),
    );
    const distinctDosageForms = new Set(
      medicationItems
        .map((m) => normalizeRxNormName(m.dosageForm))
        .filter(Boolean),
    );
    const distinctRoutes = new Set(
      medicationItems
        .map((m) => normalizeRxNormName(m.route))
        .filter(Boolean),
    );
    const distinctBrandLabels = new Set(
      medicationItems
        .map((m) => normalizeRxNormName(m.brandLabel))
        .filter(Boolean),
    );
    const distinctDisplayNames = new Set(
      medicationItems.map((m) => normalizeRxNormName(m.displayName)),
    );
    const distinctCanonicalDrugCuis = new Set(
      medicationItems.map((m) => m.canonicalDrugRxNormCui).filter(Boolean),
    );
    const distinctSaltStems = new Set(
      medicationItems.map((m) => {
        const { conceptWithoutBrand } = extractBracketedBrandName(m.displayName);
        const parsed = parseRxNormConcept(conceptWithoutBrand);
        return extractIngredientSaltStem(
          conceptWithoutBrand,
          parsed.rawDoseForm,
          group.ingredientName,
        );
      }),
    );

    const differentStrengths = distinctStrengths.size > 1;
    const differentDosageForms = distinctDosageForms.size > 1;
    const differentRoutes = distinctRoutes.size > 1;
    const involvesCombinationProduct = medicationItems.some(
      (m) => m.isCombinationProduct,
    );

    const hasRepeatedCanonicalProduct =
      distinctCanonicalDrugCuis.size > 0 &&
      distinctCanonicalDrugCuis.size < medicationItems.length;
    const hasBrandDiversity =
      distinctBrandLabels.size > 1 ||
      (distinctBrandLabels.size === 1 && distinctDisplayNames.size > 1);
    const multipleBrandsOrProducts =
      hasBrandDiversity ||
      hasRepeatedCanonicalProduct ||
      distinctSaltStems.size > 1 ||
      (!differentStrengths &&
        !differentDosageForms &&
        !differentRoutes &&
        distinctDisplayNames.size > 1);

    const duplicationDimensions = {
      multipleBrandsOrProducts,
      differentStrengths,
      differentDosageForms,
      differentRoutes,
      involvesCombinationProduct,
    };

    const clinicalContextNotice = computeClinicalContextNotice({
      ingredientName: group.ingredientName,
      ingredientRxNormCui: group.ingredientRxNormCui,
      medications: medicationItems,
      rawDisplayNames: medicationItems.map((m) => m.displayName),
      differentRoutes,
    });

    const explanation = buildDuplicateExplanation({
      ingredientName: group.ingredientName,
      ingredientRxNormCui: group.ingredientRxNormCui,
      medications: medicationItems,
      dimensions: duplicationDimensions,
    });

    const finding: DuplicateIngredientFinding = {
      findingType: "exact_active_ingredient_duplication",
      equivalenceBasis: "canonical_rxnorm_ingredient_cui",
      ingredientRxNormCui: group.ingredientRxNormCui,
      ingredientRxAui: group.ingredientRxAui,
      ingredientName: group.ingredientName,
      normalizedIngredientName: normalizeRxNormName(group.ingredientName),
      medications: medicationItems,
      medicationCount: medicationItems.length,
      duplicationDimensions,
      ...(clinicalContextNotice ? { clinicalContextNotice } : {}),
      explanation,
      evidence: [
        {
          sourceName: "RxNorm",
          sourceSection: `Canonical Ingredient Mapping (RxCUI ${group.ingredientRxNormCui})`,
          ingredientRxNormCui: group.ingredientRxNormCui,
          medicationRxNormCuis: medicationItems.map(
            (m) => m.canonicalDrugRxNormCui ?? m.requestedIdentifier,
          ),
        },
      ],
    };

    findings.push(finding);
    for (const item of medicationItems) {
      allInvolvedMedicationIds.add(
        item.selectionKey ||
          `${item.conceptType ?? ""}:${item.identifierNamespace}:${item.requestedIdentifier}:${item.selectedBrand ?? ""}`,
      );
    }
  }

  findings.sort((a, b) =>
    a.normalizedIngredientName.localeCompare(b.normalizedIngredientName),
  );

  return {
    totalDuplicateGroups: findings.length,
    totalMedicationsInvolved: allInvolvedMedicationIds.size,
    crossCombinationGroups: findings.filter(
      (f) => f.duplicationDimensions.involvesCombinationProduct,
    ).length,
    crossFormOrStrengthGroups: findings.filter(
      (f) =>
        f.duplicationDimensions.differentStrengths ||
        f.duplicationDimensions.differentDosageForms ||
        f.duplicationDimensions.differentRoutes,
    ).length,
    therapeuticClassOverlapIncluded: false,
    findings,
  };
}
