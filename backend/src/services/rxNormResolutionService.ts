import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import mongoose from "mongoose";
import { DrugModel } from "../models/drug.js";
import { RxNormDrugIngredientModel } from "../models/rxNormDrugIngredient.js";
import { RxNormIngredientModel } from "../models/rxNormIngredient.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const DEFAULT_AUI_TO_CUI_PATH = path.resolve(
  __dirname,
  "../../data/aui_to_cui.json",
);

export type IdentifierNamespace = "rxcui" | "rxaui" | "unknown";

export type IdentifierSource =
  | "rxnorm_catalog"
  | "rxnorm_cui_explicit"
  | "rxnorm_aui_explicit"
  | "history_record"
  | "url_param"
  | "api_request"
  | "test_fixture";

export type DatabaseIdentifierStage =
  | "stage0_legacy_rxaui"
  | "stage3_canonical_rxcui";

export type ScopedIdentifierInput = {
  identifier: string;
  namespace?: IdentifierNamespace;
  source?: IdentifierSource;
  expectedName?: string;
  conceptType?: "SCD" | "SBD";
  selectedBrand?: string;
  scdRxNormCui?: string;
  requestKey?: string;
};

export type CanonicalIngredientRecord = {
  rxNormCui: string;
  ingredientName: string;
  rxAui?: string;
  storageIngredientId: string;
  canonicalResolved: boolean;
  resolutionNamespace: "rxcui" | "rxaui";
};

export type AmbiguousCollisionCandidate = {
  namespace: "rxcui" | "rxaui";
  displayName: string;
  canonicalRxNormCui?: string;
  legacyRxAui?: string;
  ingredientNames?: string[];
  conceptType?: "SCD" | "SBD";
  selectedBrand?: string;
};

export type DrugResolutionEntry = {
  requestedIdentifier: string;
  requestKey?: string;
  requestedNamespace: IdentifierNamespace;
  requestedSource: IdentifierSource;
  expectedName?: string;
  conceptType?: "SCD" | "SBD";
  selectedBrand?: string;
  scdRxNormCui?: string;
  status:
    | "resolved"
    | "ambiguous_namespace_collision"
    | "unmapped_ingredients"
    | "not_found";
  resolvedNamespace?: "rxcui" | "rxaui";
  resolvedDisplayName?: string;
  matchedDrug?: Record<string, unknown>;
  parentScdDrug?: Record<string, unknown>;
  canonicalDrugRxNormCui?: string;
  legacyDrugRxAui?: string;
  ingredients: CanonicalIngredientRecord[];
  ambiguousCandidates?: AmbiguousCollisionCandidate[];
  resolvedViaLegacyRxAui: boolean;
  reason?: string;
};

export type IngredientResolutionEntry = {
  requestedIdentifier: string;
  requestedNamespace: IdentifierNamespace;
  requestedSource: IdentifierSource;
  expectedName?: string;
  status:
    | "resolved"
    | "ambiguous_namespace_collision"
    | "unmapped_canonical"
    | "not_found";
  resolvedNamespace?: "rxcui" | "rxaui";
  canonicalIngredientRxNormCui?: string;
  legacyIngredientRxAui?: string;
  ingredientName?: string;
  storageIngredientId?: string;
  canonicalResolved: boolean;
  ambiguousCandidates?: AmbiguousCollisionCandidate[];
  reason?: string;
};

export type MappingDiagnostics = {
  databaseStage: DatabaseIdentifierStage;
  totalRequestedMedications: number;
  resolvedCount: number;
  unmappedDrugIdentifiers: string[];
  unmappedIngredientIdentifiers: string[];
  ambiguousIdentifiers: Array<{
    identifier: string;
    requestedNamespace: IdentifierNamespace;
    requestedSource: IdentifierSource;
    reason: string;
    candidates: AmbiguousCollisionCandidate[];
  }>;
  resolvedViaLegacyRxAui: string[];
  duplicateCanonicalDrugGroups: Array<{
    canonicalDrugRxNormCui: string;
    requestedIdentifiers: string[];
  }>;
  ddinterUnmappedIngredientNames: string[];
  twosidesCanonicalOnlyEnforced: boolean;
  selfPairsExcludedCount: number;
};

export type RxNormStoreAdapter = {
  detectStage: () => Promise<DatabaseIdentifierStage>;
  findDrugsByField: (
    field: "rxNormCui" | "rxAui",
    values: string[],
  ) => Promise<Array<Record<string, unknown>>>;
  findDrugsByBrandSbd?: (
    sbdValues: string[],
    field: "sbdRxNormCui" | "sbdRxAui",
  ) => Promise<Array<Record<string, unknown>>>;
  findMappingsByField: (
    field: "drugRxNormCui" | "drugRxAui",
    values: string[],
  ) => Promise<Array<Record<string, unknown>>>;
  findIngredientsByField: (
    field: "rxNormCui" | "rxAui",
    values: string[],
  ) => Promise<Array<Record<string, unknown>>>;
  findIngredientsByNormalizedName?: (
    normalizedNames: string[],
  ) => Promise<Array<Record<string, unknown>>>;
};

export type RxNormResolutionOptions = {
  stageOverride?: DatabaseIdentifierStage;
  storeOverride?: RxNormStoreAdapter;
  auiToCuiOverride?: Map<string, string>;
};

export const KNOWN_COLLISION_IDENTIFIERS = [
  "1442128",
  "1665497",
  "1306194",
  "1665190",
  "1666622",
  "2534247",
  "1085767",
  "2180558",
  "2467167",
  "1311572",
  "2756711",
  "197395",
  "430551",
  "1087281",
  "1425220",
  "2534244",
  "2605801",
] as const;

const KNOWN_COLLISION_IDENTIFIER_SET = new Set<string>(
  KNOWN_COLLISION_IDENTIFIERS,
);

type CachedStageState = {
  stage: DatabaseIdentifierStage;
  checkedAtMs: number;
};

const STAGE_CACHE_TTL_MS = 15_000;
let cachedStageState: CachedStageState | null = null;
let cachedAuiToCui: Map<string, string> | null = null;
let cachedCuiToAuis: Map<string, string[]> | null = null;

/**
 * Clears cached DB migration stage detection (used in tests).
 */
export function clearRxNormResolutionCache(): void {
  cachedStageState = null;
}

/**
 * Parses a client-supplied identifier namespace safely.
 */
export function parseIdentifierNamespace(value: unknown): IdentifierNamespace {
  const normalized = String(value ?? "").trim().toLowerCase();
  if (normalized === "rxcui" || normalized === "canonical" || normalized === "rxnormcui") {
    return "rxcui";
  }
  if (normalized === "rxaui" || normalized === "aui") {
    return "rxaui";
  }
  return "unknown";
}

/**
 * Parses a client-supplied provenance source safely.
 */
export function parseIdentifierSource(
  value: unknown,
  fallback: IdentifierSource = "api_request",
): IdentifierSource {
  const normalized = String(value ?? "").trim().toLowerCase();
  switch (normalized) {
    case "rxnorm_catalog":
    case "catalog":
    case "search":
      return "rxnorm_catalog";
    case "rxnorm_cui_explicit":
      return "rxnorm_cui_explicit";
    case "rxnorm_aui_explicit":
      return "rxnorm_aui_explicit";
    case "history_record":
    case "history":
      return "history_record";
    case "url_param":
      return "url_param";
    case "test_fixture":
      return "test_fixture";
    case "api_request":
      return "api_request";
    default:
      return fallback;
  }
}

/**
 * Safely normalizes drug and active-ingredient names using NFKC unicode normalization,
 * lowercase casing, trimming, and whitespace collapsing.
 * Never strips parenthetical qualifiers or salt forms.
 */
export function normalizeRxNormName(value?: string | null): string {
  if (!value || typeof value !== "string") {
    return "";
  }
  return value.normalize("NFKC").trim().toLowerCase().replace(/\s+/g, " ");
}

/**
 * Escapes regex metacharacters while allowing whitespace-collapsed matching
 * without broadening parenthetical qualifiers or salt names.
 */
export function buildExactNormalizedRegexPattern(value: string): string {
  const normalizedTokens = String(value ?? "")
    .normalize("NFKC")
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((token) => token.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  return `^${normalizedTokens.join("\\s+")}$`;
}

/**
 * Loads the authoritative RXAUI -> canonical RXCUI lookup map and reverse index.
 */
export function loadAuiToCuiDictionaries(override?: Map<string, string>): {
  auiToCui: Map<string, string>;
  cuiToAuis: Map<string, string[]>;
} {
  if (override) {
    return {
      auiToCui: override,
      cuiToAuis: buildReverseAuiMap(override),
    };
  }

  if (cachedAuiToCui && cachedCuiToAuis) {
    return {
      auiToCui: cachedAuiToCui,
      cuiToAuis: cachedCuiToAuis,
    };
  }

  const auiToCui = new Map<string, string>();
  if (fs.existsSync(DEFAULT_AUI_TO_CUI_PATH)) {
    const rawJson = JSON.parse(
      fs.readFileSync(DEFAULT_AUI_TO_CUI_PATH, "utf-8"),
    ) as Record<string, string>;
    for (const [aui, cui] of Object.entries(rawJson)) {
      const cleanAui = String(aui ?? "").trim();
      const cleanCui = String(cui ?? "").trim();
      if (cleanAui && cleanCui) {
        auiToCui.set(cleanAui, cleanCui);
      }
    }
  }

  cachedAuiToCui = auiToCui;
  cachedCuiToAuis = buildReverseAuiMap(auiToCui);
  return {
    auiToCui: cachedAuiToCui,
    cuiToAuis: cachedCuiToAuis,
  };
}

function buildReverseAuiMap(auiToCui: Map<string, string>): Map<string, string[]> {
  const reverse = new Map<string, string[]>();
  for (const [aui, cui] of auiToCui.entries()) {
    const list = reverse.get(cui);
    if (list) {
      list.push(aui);
    } else {
      reverse.set(cui, [aui]);
    }
  }
  return reverse;
}

/**
 * Default MongoDB-backed adapter supporting Stage 0 and Stage 3 schemas without mutations.
 */
export function createMongooseRxNormStoreAdapter(): RxNormStoreAdapter {
  return {
    detectStage: async () => {
      if (mongoose.connection.readyState !== 1) {
        return "stage0_legacy_rxaui";
      }

      const now = Date.now();
      if (cachedStageState && now - cachedStageState.checkedAtMs < STAGE_CACHE_TTL_MS) {
        return cachedStageState.stage;
      }

      const [hasDrugAui, hasBridgeAui, hasIngAui] = await Promise.all([
        DrugModel.exists({ rxAui: { $exists: true, $nin: [null, ""] } }),
        RxNormDrugIngredientModel.exists({
          drugRxAui: { $exists: true, $nin: [null, ""] },
        }),
        RxNormIngredientModel.exists({
          rxAui: { $exists: true, $nin: [null, ""] },
        }),
      ]);

      const stage: DatabaseIdentifierStage =
        hasDrugAui && hasBridgeAui && hasIngAui
          ? "stage3_canonical_rxcui"
          : "stage0_legacy_rxaui";

      cachedStageState = { stage, checkedAtMs: now };
      return stage;
    },

    findDrugsByField: async (field, values) => {
      if (values.length === 0) return [];
      const docs = await DrugModel.find({ [field]: { $in: values } })
        .select("-__v")
        .lean();
      return docs as Array<Record<string, unknown>>;
    },

    findDrugsByBrandSbd: async (sbdValues, field) => {
      if (sbdValues.length === 0) return [];
      const queryField =
        field === "sbdRxAui"
          ? "brandProducts.sbdRxAui"
          : "brandProducts.sbdRxNormCui";
      const docs = await DrugModel.find({ [queryField]: { $in: sbdValues } })
        .select("-__v")
        .lean();
      return docs as Array<Record<string, unknown>>;
    },

    findMappingsByField: async (field, values) => {
      if (values.length === 0) return [];
      const docs = await RxNormDrugIngredientModel.find({
        [field]: { $in: values },
        isActive: true,
      })
        .select(
          "drugRxNormCui drugRxAui ingredientRxNormCui ingredientRxAui drugName ingredientName mappingMethod",
        )
        .lean();
      return docs as Array<Record<string, unknown>>;
    },

    findIngredientsByField: async (field, values) => {
      if (values.length === 0) return [];
      const docs = await RxNormIngredientModel.find({
        [field]: { $in: values },
        isActive: true,
      })
        .select("rxNormCui rxAui ingredientName normalizedName")
        .lean();
      return docs as Array<Record<string, unknown>>;
    },

    findIngredientsByNormalizedName: async (normalizedNames) => {
      if (normalizedNames.length === 0) return [];
      const docs = await RxNormIngredientModel.find({
        normalizedName: { $in: normalizedNames },
        isActive: true,
      })
        .select("rxNormCui rxAui ingredientName normalizedName")
        .lean();
      return docs as Array<Record<string, unknown>>;
    },
  };
}

/**
 * Determines which identifier namespaces may be searched for an incoming ID
 * given explicit namespace metadata, source provenance, and DB migration stage.
 */
function resolveAllowedNamespaces(
  requestedNamespace: IdentifierNamespace,
  requestedSource: IdentifierSource,
  databaseStage: DatabaseIdentifierStage,
): Array<"rxcui" | "rxaui"> {
  if (
    requestedNamespace === "rxcui" ||
    requestedSource === "rxnorm_cui_explicit"
  ) {
    return ["rxcui"];
  }
  if (
    requestedNamespace === "rxaui" ||
    requestedSource === "rxnorm_aui_explicit"
  ) {
    return ["rxaui"];
  }
  if (requestedSource === "rxnorm_catalog") {
    return databaseStage === "stage0_legacy_rxaui" ? ["rxaui"] : ["rxcui"];
  }
  return ["rxcui", "rxaui"];
}

type NamespaceDrugCandidate = {
  namespace: "rxcui" | "rxaui";
  matchedDrug?: Record<string, unknown>;
  parentScdDrug?: Record<string, unknown>;
  conceptType?: "SCD" | "SBD";
  selectedBrand?: string;
  scdRxNormCui?: string;
  canonicalDrugRxNormCui?: string;
  legacyDrugRxAui?: string;
  ingredients: CanonicalIngredientRecord[];
  displayName: string;
};

function asCleanString(value: unknown): string {
  return String(value ?? "").trim();
}

function extractSbdBracketBrand(displayName?: string | null): string | undefined {
  const match = asCleanString(displayName).match(/\s*\[([^\]]+)\]\s*$/);
  const brand = match?.[1]?.trim();
  return brand || undefined;
}

function findMatchingBrandProduct(
  drugs: Array<Record<string, unknown>>,
  identifier: string,
  namespace: "rxcui" | "rxaui",
): {
  parentDrug: Record<string, unknown>;
  brandName: string;
  sbdRxNormCui: string;
  sbdRxAui?: string;
  displayName: string;
} | undefined {
  for (const doc of drugs) {
    const products = Array.isArray(doc.brandProducts)
      ? (doc.brandProducts as Array<Record<string, unknown>>)
      : [];
    for (const bp of products) {
      const sbdCui = asCleanString(bp.sbdRxNormCui);
      const sbdAui = asCleanString(bp.sbdRxAui) || undefined;
      const matches =
        namespace === "rxcui"
          ? sbdCui === identifier
          : sbdAui === identifier;
      if (matches) {
        return {
          parentDrug: doc,
          brandName: asCleanString(bp.brandName),
          sbdRxNormCui: sbdCui,
          sbdRxAui: sbdAui,
          displayName: asCleanString(bp.displayName) || asCleanString(doc.displayName),
        };
      }
    }
  }
  return undefined;
}

function buildIngredientRecord(
  rawIngredientId: string,
  rawIngredientAui: string | undefined,
  ingredientName: string,
  namespace: "rxcui" | "rxaui",
  databaseStage: DatabaseIdentifierStage,
  auiToCui: Map<string, string>,
  hasExplicitRowDrugAui?: boolean,
): CanonicalIngredientRecord {
  const cleanId = rawIngredientId.trim();
  const cleanAui = asCleanString(rawIngredientAui) || undefined;

  if (
    cleanAui ||
    hasExplicitRowDrugAui ||
    databaseStage === "stage3_canonical_rxcui"
  ) {
    // Stage 3 record or explicit Stage-3 AUI traceability metadata on the row:
    // ingredientRxNormCui is already the canonical RxCUI.
    return {
      rxNormCui: cleanId,
      ingredientName: ingredientName || cleanId,
      rxAui: cleanAui,
      storageIngredientId: cleanId,
      canonicalResolved: true,
      resolutionNamespace: namespace,
    };
  }

  // Stage 0 record: stored ID is an RxAUI unless it has no entry in aui_to_cui.
  const mappedCanonical = auiToCui.get(cleanId);
  if (mappedCanonical) {
    return {
      rxNormCui: mappedCanonical,
      ingredientName: ingredientName || mappedCanonical,
      rxAui: cleanId,
      storageIngredientId: cleanId,
      canonicalResolved: true,
      resolutionNamespace: namespace,
    };
  }

  return {
    rxNormCui: cleanId,
    ingredientName: ingredientName || cleanId,
    storageIngredientId: cleanId,
    canonicalResolved: false,
    resolutionNamespace: namespace,
  };
}

function buildDrugCandidateForNamespace(params: {
  namespace: "rxcui" | "rxaui";
  identifier: string;
  databaseStage: DatabaseIdentifierStage;
  drugs: Array<Record<string, unknown>>;
  brandParentDrugs?: Array<Record<string, unknown>>;
  mappings: Array<Record<string, unknown>>;
  directIngredients: Array<Record<string, unknown>>;
  auiToCui: Map<string, string>;
}): NamespaceDrugCandidate | undefined {
  const {
    namespace,
    identifier,
    databaseStage,
    drugs,
    brandParentDrugs = [],
    mappings,
    directIngredients,
    auiToCui,
  } = params;

  const activeDrug =
    drugs.find((d) => d.isActive !== false) ?? drugs[0];
  const matchedBrandProduct = !activeDrug
    ? findMatchingBrandProduct(brandParentDrugs, identifier, namespace)
    : undefined;
  const parentScdDrug = matchedBrandProduct?.parentDrug;

  const resolvedIngredients: CanonicalIngredientRecord[] = [];
  const seenIngCuis = new Set<string>();

  for (const mapping of mappings) {
    const rawIngId = asCleanString(mapping.ingredientRxNormCui);
    if (!rawIngId) continue;
    const ingRecord = buildIngredientRecord(
      rawIngId,
      asCleanString(mapping.ingredientRxAui) || undefined,
      asCleanString(mapping.ingredientName),
      namespace,
      databaseStage,
      auiToCui,
      Boolean(asCleanString(mapping.drugRxAui)),
    );
    const dedupeKey = `${ingRecord.canonicalResolved ? "C" : "U"}:${ingRecord.rxNormCui}`;
    if (!seenIngCuis.has(dedupeKey)) {
      seenIngCuis.add(dedupeKey);
      resolvedIngredients.push(ingRecord);
    }
  }

  if (resolvedIngredients.length === 0) {
    for (const ing of directIngredients) {
      const rawIngId = asCleanString(ing.rxNormCui);
      if (!rawIngId) continue;
      const ingRecord = buildIngredientRecord(
        rawIngId,
        asCleanString(ing.rxAui) || undefined,
        asCleanString(ing.ingredientName),
        namespace,
        databaseStage,
        auiToCui,
      );
      const dedupeKey = `${ingRecord.canonicalResolved ? "C" : "U"}:${ingRecord.rxNormCui}`;
      if (!seenIngCuis.has(dedupeKey)) {
        seenIngCuis.add(dedupeKey);
        resolvedIngredients.push(ingRecord);
      }
    }
  }

  if (!activeDrug && !parentScdDrug && resolvedIngredients.length === 0) {
    return undefined;
  }

  let canonicalDrugRxNormCui: string | undefined;
  let legacyDrugRxAui: string | undefined;

  if (namespace === "rxcui") {
    canonicalDrugRxNormCui =
      matchedBrandProduct?.sbdRxNormCui ||
      (asCleanString(activeDrug?.rxNormCui) &&
      (databaseStage === "stage3_canonical_rxcui" ||
        Boolean(asCleanString(activeDrug?.rxAui)))
        ? asCleanString(activeDrug?.rxNormCui)
        : identifier);
    legacyDrugRxAui =
      matchedBrandProduct?.sbdRxAui ||
      asCleanString(activeDrug?.rxAui) ||
      asCleanString(mappings[0]?.drugRxAui) ||
      (databaseStage === "stage0_legacy_rxaui"
        ? asCleanString(activeDrug?.rxNormCui) ||
          (asCleanString(mappings[0]?.mappingMethod) !== "rxnorm_relationship"
            ? asCleanString(mappings[0]?.drugRxNormCui)
            : undefined)
        : undefined);
  } else {
    legacyDrugRxAui =
      matchedBrandProduct?.sbdRxAui ||
      asCleanString(activeDrug?.rxAui) ||
      asCleanString(mappings[0]?.drugRxAui) ||
      identifier;
    if (matchedBrandProduct?.sbdRxNormCui) {
      canonicalDrugRxNormCui = matchedBrandProduct.sbdRxNormCui;
    } else if (
      activeDrug &&
      asCleanString(activeDrug.rxAui) &&
      asCleanString(activeDrug.rxNormCui)
    ) {
      canonicalDrugRxNormCui = asCleanString(activeDrug.rxNormCui);
    } else if (
      mappings[0] &&
      asCleanString(mappings[0].drugRxAui) &&
      asCleanString(mappings[0].drugRxNormCui)
    ) {
      canonicalDrugRxNormCui = asCleanString(mappings[0].drugRxNormCui);
    } else {
      canonicalDrugRxNormCui =
        auiToCui.get(legacyDrugRxAui) ??
        (directIngredients.length === 1 && resolvedIngredients[0]?.canonicalResolved
          ? resolvedIngredients[0].rxNormCui
          : undefined);
    }
  }

  const displayName =
    asCleanString(activeDrug?.displayName) ||
    asCleanString(mappings[0]?.drugName) ||
    matchedBrandProduct?.displayName ||
    asCleanString(directIngredients[0]?.ingredientName) ||
    identifier;

  const inferredBracketBrand = !activeDrug
    ? extractSbdBracketBrand(displayName)
    : undefined;
  const selectedBrand =
    matchedBrandProduct?.brandName || inferredBracketBrand || undefined;
  const conceptType: "SCD" | "SBD" | undefined =
    matchedBrandProduct || inferredBracketBrand
      ? "SBD"
      : activeDrug
        ? "SCD"
        : undefined;

  let scdRxNormCui: string | undefined;
  if (parentScdDrug) {
    const parentRawId = asCleanString(parentScdDrug.rxNormCui);
    const parentHasAui = Boolean(asCleanString(parentScdDrug.rxAui));
    scdRxNormCui =
      parentHasAui || databaseStage === "stage3_canonical_rxcui"
        ? parentRawId || undefined
        : (auiToCui.get(parentRawId) ?? parentRawId) || undefined;
  } else if (conceptType === "SCD") {
    scdRxNormCui = canonicalDrugRxNormCui;
  }

  return {
    namespace,
    matchedDrug: activeDrug,
    parentScdDrug,
    conceptType,
    selectedBrand,
    scdRxNormCui,
    canonicalDrugRxNormCui,
    legacyDrugRxAui,
    ingredients: resolvedIngredients,
    displayName,
  };
}

const GENERIC_DISAMBIGUATION_STOPWORDS = new Set([
  "oral", "tablet", "tablets", "capsule", "capsules", "solution", "suspension",
  "cream", "ointment", "gel", "patch", "spray", "injection", "injectable",
  "acid", "sodium", "potassium", "calcium", "magnesium", "chloride",
  "hydrochloride", "hcl", "sulfate", "phosphate", "acetate", "citrate",
  "maleate", "fumarate", "succinate", "tartrate", "mesylate", "extended",
  "delayed", "release", "film", "coated", "liquid", "topical", "nasal",
  "ophthalmic", "otic", "inhaler", "inhalation", "powder", "granules",
  "lozenge", "syrup", "suppository", "pack", "drug", "kit", "base", "salt",
  "mg", "mcg", "ml", "hr", "er", "xr", "dr", "sr", "cr", "iv", "im",
]);

function hasDistinctiveDisambiguationToken(value: string): boolean {
  const tokens = value.split(/[^a-z0-9]+/i).filter(Boolean);
  return tokens.some(
    (token) =>
      token.length >= 4 &&
      !/^\d+$/.test(token) &&
      !GENERIC_DISAMBIGUATION_STOPWORDS.has(token.toLowerCase()),
  );
}

function containsWordBoundedPhrase(haystack: string, needle: string): boolean {
  const escaped = needle.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(?:^|[^a-z0-9])${escaped}(?:$|[^a-z0-9])`, "i").test(haystack);
}

function candidateMatchesExpectedName(
  candidate: NamespaceDrugCandidate,
  expectedName: string,
): boolean {
  const normExpected = normalizeRxNormName(expectedName);
  if (!normExpected) return false;

  const brandNamesFromParent = Array.isArray(candidate.parentScdDrug?.brandNames)
    ? (candidate.parentScdDrug.brandNames as unknown[]).map((b) => asCleanString(b))
    : [];
  const brandNamesFromDrug = Array.isArray(candidate.matchedDrug?.brandNames)
    ? (candidate.matchedDrug.brandNames as unknown[]).map((b) => asCleanString(b))
    : [];

  const candidateNames = [
    candidate.displayName,
    asCleanString(candidate.matchedDrug?.genericName),
    asCleanString(candidate.parentScdDrug?.displayName),
    candidate.selectedBrand,
    ...brandNamesFromParent,
    ...brandNamesFromDrug,
    ...candidate.ingredients.map((i) => i.ingredientName),
  ]
    .map((n) => normalizeRxNormName(n))
    .filter(Boolean);

  const expectedIsDistinctive = hasDistinctiveDisambiguationToken(normExpected);

  for (const name of candidateNames) {
    if (name === normExpected) {
      return true;
    }
    if (
      expectedIsDistinctive &&
      normExpected.length >= 4 &&
      containsWordBoundedPhrase(name, normExpected)
    ) {
      return true;
    }
    if (
      expectedIsDistinctive &&
      hasDistinctiveDisambiguationToken(name) &&
      name.length >= 4 &&
      containsWordBoundedPhrase(normExpected, name)
    ) {
      return true;
    }
  }

  return false;
}

function areSameConceptCandidates(
  a: NamespaceDrugCandidate,
  b: NamespaceDrugCandidate,
): boolean {
  if (
    a.canonicalDrugRxNormCui &&
    b.canonicalDrugRxNormCui &&
    a.canonicalDrugRxNormCui === b.canonicalDrugRxNormCui
  ) {
    return true;
  }

  if (
    a.matchedDrug?._id &&
    b.matchedDrug?._id &&
    String(a.matchedDrug._id) === String(b.matchedDrug._id)
  ) {
    return true;
  }

  const normA = normalizeRxNormName(a.displayName);
  const normB = normalizeRxNormName(b.displayName);
  return Boolean(normA && normB && normA === normB);
}

function toAmbiguousCollisionCandidate(
  candidate: NamespaceDrugCandidate,
): AmbiguousCollisionCandidate {
  return {
    namespace: candidate.namespace,
    displayName: candidate.displayName,
    canonicalRxNormCui: candidate.canonicalDrugRxNormCui,
    legacyRxAui: candidate.legacyDrugRxAui,
    conceptType: candidate.conceptType,
    selectedBrand: candidate.selectedBrand,
    ingredientNames: candidate.ingredients.map((i) => i.ingredientName),
  };
}

function buildAmbiguousCollisionEntry(
  item: {
    identifier: string;
    requestKey?: string;
    namespace: IdentifierNamespace;
    source: IdentifierSource;
    expectedName?: string;
    conceptType?: "SCD" | "SBD";
    selectedBrand?: string;
    scdRxNormCui?: string;
  },
  candidates: NamespaceDrugCandidate[],
  reason: string,
): DrugResolutionEntry {
  return {
    requestedIdentifier: item.identifier,
    requestKey: item.requestKey,
    requestedNamespace: item.namespace,
    requestedSource: item.source,
    expectedName: item.expectedName,
    conceptType: item.conceptType,
    selectedBrand: item.selectedBrand,
    scdRxNormCui: item.scdRxNormCui,
    status: "ambiguous_namespace_collision",
    ingredients: [],
    resolvedViaLegacyRxAui: false,
    ambiguousCandidates: candidates.map(toAmbiguousCollisionCandidate),
    reason,
  };
}

/**
 * Batch-resolves drug/ingredient identifiers while preserving namespace provenance,
 * database migration stage, and collision registry safeguards (KNOWN_COLLISION_IDENTIFIERS).
 */
export async function resolveDrugIdentifiersBatch(
  inputs: ScopedIdentifierInput[],
  options: RxNormResolutionOptions = {},
): Promise<{
  databaseStage: DatabaseIdentifierStage;
  entries: DrugResolutionEntry[];
}> {
  const store = options.storeOverride ?? createMongooseRxNormStoreAdapter();
  const databaseStage = options.stageOverride ?? (await store.detectStage());
  const { auiToCui, cuiToAuis } = loadAuiToCuiDictionaries(
    options.auiToCuiOverride,
  );

  const normalizedInputs = inputs.map((item) => ({
    identifier: asCleanString(item.identifier),
    requestKey: item.requestKey,
    namespace: item.namespace ?? "unknown",
    source: item.source ?? "api_request",
    expectedName: asCleanString(item.expectedName) || undefined,
    conceptType: item.conceptType,
    selectedBrand: asCleanString(item.selectedBrand) || undefined,
    scdRxNormCui: asCleanString(item.scdRxNormCui) || undefined,
  }));

  const rxcuiDrugAuiTargets = new Set<string>();
  const rxcuiCanonicalTargets = new Set<string>();
  const rxcuiSbdBrandTargets = new Set<string>();
  const rxauiQueryTargets = new Set<string>();

  for (const item of normalizedInputs) {
    if (!item.identifier) continue;
    const allowed = resolveAllowedNamespaces(
      item.namespace,
      item.source,
      databaseStage,
    );
    if (allowed.includes("rxcui")) {
      rxcuiCanonicalTargets.add(item.identifier);
      rxcuiSbdBrandTargets.add(item.identifier);
      if (databaseStage === "stage3_canonical_rxcui") {
        rxcuiDrugAuiTargets.add(item.identifier);
      } else {
        for (const mappedAui of cuiToAuis.get(item.identifier) ?? []) {
          rxcuiDrugAuiTargets.add(mappedAui);
        }
      }
    }
    if (allowed.includes("rxaui")) {
      rxauiQueryTargets.add(item.identifier);
    }
  }

  const rxcuiFieldDrug = "rxNormCui";
  const rxcuiFieldBridge = "drugRxNormCui";
  const rxauiFieldDrug =
    databaseStage === "stage3_canonical_rxcui" ? "rxAui" : "rxNormCui";
  const rxauiFieldBridge =
    databaseStage === "stage3_canonical_rxcui" ? "drugRxAui" : "drugRxNormCui";

  const rxcuiAllMappingTargets = new Set<string>([
    ...rxcuiDrugAuiTargets,
    ...rxcuiCanonicalTargets,
  ]);

  const [
    rxcuiDrugs,
    rxcuiBrandParentDrugs,
    rxcuiMappings,
    rxcuiDirectIngs,
    rxauiDrugs,
    rxauiBrandParentDrugs,
    rxauiMappings,
    rxauiDirectIngs,
  ] = await Promise.all([
    store.findDrugsByField(rxcuiFieldDrug, [...rxcuiDrugAuiTargets]),
    store.findDrugsByBrandSbd
      ? store.findDrugsByBrandSbd([...rxcuiSbdBrandTargets], "sbdRxNormCui")
      : Promise.resolve([]),
    store.findMappingsByField(rxcuiFieldBridge, [...rxcuiAllMappingTargets]),
    store.findIngredientsByField("rxNormCui", [...rxcuiDrugAuiTargets]),
    store.findDrugsByField(rxauiFieldDrug, [...rxauiQueryTargets]),
    store.findDrugsByBrandSbd
      ? store.findDrugsByBrandSbd([...rxauiQueryTargets], "sbdRxAui")
      : Promise.resolve([]),
    store.findMappingsByField(rxauiFieldBridge, [...rxauiQueryTargets]),
    store.findIngredientsByField(
      databaseStage === "stage3_canonical_rxcui" ? "rxAui" : "rxNormCui",
      [...rxauiQueryTargets],
    ),
  ]);

  const indexByKey = (
    docs: Array<Record<string, unknown>>,
    field: string,
  ): Map<string, Array<Record<string, unknown>>> => {
    const map = new Map<string, Array<Record<string, unknown>>>();
    for (const doc of docs) {
      const key = asCleanString(doc[field]);
      if (!key) continue;
      const list = map.get(key);
      if (list) {
        list.push(doc);
      } else {
        map.set(key, [doc]);
      }
    }
    return map;
  };

  const indexByBrandSbd = (
    docs: Array<Record<string, unknown>>,
    field: "sbdRxNormCui" | "sbdRxAui",
  ): Map<string, Array<Record<string, unknown>>> => {
    const map = new Map<string, Array<Record<string, unknown>>>();
    for (const doc of docs) {
      const products = Array.isArray(doc.brandProducts)
        ? (doc.brandProducts as Array<Record<string, unknown>>)
        : [];
      for (const bp of products) {
        const key = asCleanString(bp[field]);
        if (!key) continue;
        const list = map.get(key) ?? [];
        if (!list.includes(doc)) {
          list.push(doc);
        }
        map.set(key, list);
      }
    }
    return map;
  };

  const rxcuiDrugMap = indexByKey(rxcuiDrugs, "rxNormCui");
  const rxcuiBrandSbdMap = indexByBrandSbd(rxcuiBrandParentDrugs, "sbdRxNormCui");
  const rxcuiMapBridge = indexByKey(rxcuiMappings, "drugRxNormCui");
  const rxcuiIngMap = indexByKey(rxcuiDirectIngs, "rxNormCui");

  const rxauiDrugMap = indexByKey(rxauiDrugs, rxauiFieldDrug);
  const rxauiBrandSbdMap = indexByBrandSbd(rxauiBrandParentDrugs, "sbdRxAui");
  const rxauiMapBridge = indexByKey(rxauiMappings, rxauiFieldBridge);
  const rxauiIngMap = indexByKey(
    rxauiDirectIngs,
    databaseStage === "stage3_canonical_rxcui" ? "rxAui" : "rxNormCui",
  );

  const entries: DrugResolutionEntry[] = normalizedInputs.map((item) => {
    if (!item.identifier) {
      return {
        requestedIdentifier: item.identifier,
        requestKey: item.requestKey,
        requestedNamespace: item.namespace,
        requestedSource: item.source,
        expectedName: item.expectedName,
        conceptType: item.conceptType,
        selectedBrand: item.selectedBrand,
        scdRxNormCui: item.scdRxNormCui,
        status: "not_found",
        ingredients: [],
        resolvedViaLegacyRxAui: false,
        reason: "Empty identifier.",
      };
    }

    const allowed = resolveAllowedNamespaces(
      item.namespace,
      item.source,
      databaseStage,
    );

    let rxcuiCandidate: NamespaceDrugCandidate | undefined;
    if (allowed.includes("rxcui")) {
      const auiKeys =
        databaseStage === "stage3_canonical_rxcui"
          ? [item.identifier]
          : cuiToAuis.get(item.identifier) ?? [];
      const drugsForCui = auiKeys.flatMap((k) => rxcuiDrugMap.get(k) ?? []);
      const brandParentDrugsForCui = rxcuiBrandSbdMap.get(item.identifier) ?? [];

      const mappingsForCui =
        databaseStage === "stage3_canonical_rxcui"
          ? rxcuiMapBridge.get(item.identifier) ?? []
          : [
              ...auiKeys.flatMap((k) => rxcuiMapBridge.get(k) ?? []),
              ...(rxcuiMapBridge.get(item.identifier) ?? []).filter(
                (doc) => Boolean(asCleanString(doc.drugRxAui)),
              ),
            ];
      const ingsForCui = auiKeys.flatMap((k) => rxcuiIngMap.get(k) ?? []);

      rxcuiCandidate = buildDrugCandidateForNamespace({
        namespace: "rxcui",
        identifier: item.identifier,
        databaseStage,
        drugs: drugsForCui,
        brandParentDrugs: brandParentDrugsForCui,
        mappings: mappingsForCui,
        directIngredients: ingsForCui,
        auiToCui,
      });
    }

    let rxauiCandidate: NamespaceDrugCandidate | undefined;
    if (allowed.includes("rxaui")) {
      const drugsForAui = (rxauiDrugMap.get(item.identifier) ?? []).filter(
        (doc) =>
          databaseStage === "stage3_canonical_rxcui" ||
          !asCleanString(doc.rxAui) ||
          asCleanString(doc.rxAui) === item.identifier,
      );
      const brandParentDrugsForAui = rxauiBrandSbdMap.get(item.identifier) ?? [];
      const mappingsForAui = (rxauiMapBridge.get(item.identifier) ?? []).filter(
        (doc) =>
          databaseStage === "stage3_canonical_rxcui"
            ? asCleanString(doc.drugRxAui) === item.identifier
            : !asCleanString(doc.drugRxAui) ||
              asCleanString(doc.drugRxAui) === item.identifier,
      );
      const ingsForAui = (rxauiIngMap.get(item.identifier) ?? []).filter(
        (doc) =>
          databaseStage === "stage3_canonical_rxcui" ||
          !asCleanString(doc.rxAui) ||
          asCleanString(doc.rxAui) === item.identifier,
      );

      rxauiCandidate = buildDrugCandidateForNamespace({
        namespace: "rxaui",
        identifier: item.identifier,
        databaseStage,
        drugs: drugsForAui,
        brandParentDrugs: brandParentDrugsForAui,
        mappings: mappingsForAui,
        directIngredients: ingsForAui,
        auiToCui,
      });
    }

    let chosen: NamespaceDrugCandidate | undefined;
    const allowsBothNamespaces =
      allowed.includes("rxcui") && allowed.includes("rxaui");
    const isRegisteredCollision = KNOWN_COLLISION_IDENTIFIER_SET.has(
      item.identifier,
    );
    const expectedProbe = item.expectedName ?? item.selectedBrand;

    if (rxcuiCandidate && rxauiCandidate) {
      if (areSameConceptCandidates(rxcuiCandidate, rxauiCandidate)) {
        chosen =
          rxcuiCandidate.ingredients.length >= rxauiCandidate.ingredients.length
            ? rxcuiCandidate
            : rxauiCandidate;
      } else if (expectedProbe) {
        const cMatch = candidateMatchesExpectedName(
          rxcuiCandidate,
          expectedProbe,
        );
        const aMatch = candidateMatchesExpectedName(
          rxauiCandidate,
          expectedProbe,
        );

        if (cMatch && !aMatch) {
          chosen = rxcuiCandidate;
        } else if (aMatch && !cMatch) {
          chosen = rxauiCandidate;
        }
      }

      if (!chosen) {
        return buildAmbiguousCollisionEntry(
          item,
          [rxcuiCandidate, rxauiCandidate],
          "Identifier matches distinct concepts in both canonical RxCUI and legacy RxAUI namespaces without disambiguating provenance.",
        );
      }
    } else if (rxcuiCandidate || rxauiCandidate) {
      const singleCandidate = (rxcuiCandidate ?? rxauiCandidate)!;
      if (isRegisteredCollision && allowsBothNamespaces) {
        if (
          expectedProbe &&
          candidateMatchesExpectedName(singleCandidate, expectedProbe)
        ) {
          chosen = singleCandidate;
        } else {
          return buildAmbiguousCollisionEntry(
            item,
            [singleCandidate],
            "Identifier is a registered cross-namespace collision across RxCUI and RxAUI namespaces; refusing silent single-side resolution without disambiguating provenance or matching concept name.",
          );
        }
      } else {
        chosen = singleCandidate;
      }
    }

    if (!chosen) {
      return {
        requestedIdentifier: item.identifier,
        requestKey: item.requestKey,
        requestedNamespace: item.namespace,
        requestedSource: item.source,
        expectedName: item.expectedName,
        conceptType: item.conceptType,
        selectedBrand: item.selectedBrand,
        scdRxNormCui: item.scdRxNormCui,
        status: "not_found",
        ingredients: [],
        resolvedViaLegacyRxAui: false,
        reason: `No RxNorm concept found in allowed namespaces [${allowed.join(", ")}].`,
      };
    }

    const status =
      chosen.ingredients.length > 0 ? "resolved" : "unmapped_ingredients";

    return {
      requestedIdentifier: item.identifier,
      requestKey: item.requestKey,
      requestedNamespace: item.namespace,
      requestedSource: item.source,
      expectedName: item.expectedName,
      conceptType: item.conceptType ?? chosen.conceptType,
      selectedBrand: item.selectedBrand ?? chosen.selectedBrand,
      scdRxNormCui: item.scdRxNormCui ?? chosen.scdRxNormCui,
      status,
      resolvedNamespace: chosen.namespace,
      resolvedDisplayName: chosen.displayName,
      matchedDrug: chosen.matchedDrug,
      parentScdDrug: chosen.parentScdDrug,
      canonicalDrugRxNormCui: chosen.canonicalDrugRxNormCui,
      legacyDrugRxAui: chosen.legacyDrugRxAui,
      ingredients: chosen.ingredients,
      resolvedViaLegacyRxAui: chosen.namespace === "rxaui",
      reason:
        status === "unmapped_ingredients"
          ? "Drug concept found, but no active ingredient mapping exists in rxnormdrugingredients."
          : undefined,
    };
  });

  return {
    databaseStage,
    entries,
  };
}

/**
 * Resolves a single ingredient identifier cleanly (supporting DailyMed ingestion and service callers)
 * while separating normalizedName lookup and namespace-strict CUI/AUI lookup.
 */
export async function resolveCanonicalIngredientIdentifier(
  params: {
    identifier?: string | null;
    ingredientName?: string | null;
    namespace?: IdentifierNamespace;
    source?: IdentifierSource;
  },
  options: RxNormResolutionOptions = {},
): Promise<IngredientResolutionEntry> {
  const store = options.storeOverride ?? createMongooseRxNormStoreAdapter();
  const databaseStage = options.stageOverride ?? (await store.detectStage());
  const { auiToCui } = loadAuiToCuiDictionaries(options.auiToCuiOverride);

  const requestedIdentifier = asCleanString(params.identifier);
  const requestedName = asCleanString(params.ingredientName);
  const requestedNamespace = params.namespace ?? "unknown";
  const requestedSource = params.source ?? "api_request";

  if (requestedName && store.findIngredientsByNormalizedName) {
    const normalized = normalizeRxNormName(requestedName);
    if (normalized) {
      const nameMatches = await store.findIngredientsByNormalizedName([
        normalized,
      ]);
      if (nameMatches.length === 1) {
        const match = nameMatches[0];
        const hasRxAui = Boolean(asCleanString(match.rxAui));
        const record = buildIngredientRecord(
          asCleanString(match.rxNormCui),
          asCleanString(match.rxAui) || undefined,
          asCleanString(match.ingredientName),
          hasRxAui || databaseStage === "stage3_canonical_rxcui" ? "rxcui" : "rxaui",
          databaseStage,
          auiToCui,
        );
        return {
          requestedIdentifier,
          requestedNamespace,
          requestedSource,
          expectedName: requestedName,
          status: record.canonicalResolved ? "resolved" : "unmapped_canonical",
          resolvedNamespace: record.canonicalResolved
            ? databaseStage === "stage3_canonical_rxcui"
              ? "rxcui"
              : "rxaui"
            : undefined,
          canonicalIngredientRxNormCui: record.canonicalResolved
            ? record.rxNormCui
            : undefined,
          legacyIngredientRxAui: record.rxAui,
          ingredientName: record.ingredientName,
          storageIngredientId: record.storageIngredientId,
          canonicalResolved: record.canonicalResolved,
        };
      }
    }
  }

  if (!requestedIdentifier) {
    return {
      requestedIdentifier,
      requestedNamespace,
      requestedSource,
      expectedName: requestedName || undefined,
      status: "not_found",
      canonicalResolved: false,
      reason: "Empty ingredient identifier.",
    };
  }

  const batch = await resolveDrugIdentifiersBatch(
    [
      {
        identifier: requestedIdentifier,
        namespace: requestedNamespace,
        source: requestedSource,
        expectedName: requestedName || undefined,
      },
    ],
    options,
  );

  const entry = batch.entries[0];
  if (entry.status === "ambiguous_namespace_collision") {
    return {
      requestedIdentifier,
      requestedNamespace,
      requestedSource,
      expectedName: requestedName || undefined,
      status: "ambiguous_namespace_collision",
      canonicalResolved: false,
      ambiguousCandidates: entry.ambiguousCandidates,
      reason: entry.reason,
    };
  }

  const ing = entry.ingredients[0];
  if (!ing) {
    return {
      requestedIdentifier,
      requestedNamespace,
      requestedSource,
      expectedName: requestedName || undefined,
      status: "not_found",
      canonicalResolved: false,
      reason: entry.reason ?? "Ingredient identifier not found.",
    };
  }

  return {
    requestedIdentifier,
    requestedNamespace,
    requestedSource,
    expectedName: requestedName || undefined,
    status: ing.canonicalResolved ? "resolved" : "unmapped_canonical",
    resolvedNamespace: entry.resolvedNamespace,
    canonicalIngredientRxNormCui: ing.canonicalResolved
      ? ing.rxNormCui
      : undefined,
    legacyIngredientRxAui: ing.rxAui,
    ingredientName: ing.ingredientName,
    storageIngredientId: ing.storageIngredientId,
    canonicalResolved: ing.canonicalResolved,
  };
}

/**
 * Resolves the database query keys for DailyMedEvidence without allowing cross-namespace collisions
 * and preserves compatibility with Stage 0 (174 RxAUI-keyed records) and Stage 3 (canonical CUI records).
 */
export function buildDailyMedCandidateKeys(
  ingredients: Array<{
    rxNormCui: string;
    rxAui?: string;
    ingredientName?: string;
  }>,
  override?: Map<string, string>,
): {
  queryKeys: string[];
  cuiToExpectedAuis: Map<string, Set<string>>;
} {
  const { cuiToAuis } = loadAuiToCuiDictionaries(override);
  const queryKeys = new Set<string>();
  const cuiToExpectedAuis = new Map<string, Set<string>>();

  for (const ing of ingredients) {
    const cleanCui = asCleanString(ing.rxNormCui);
    if (!cleanCui) continue;
    queryKeys.add(cleanCui);

    const auiSet = cuiToExpectedAuis.get(cleanCui) ?? new Set<string>();
    const explicitAui = asCleanString(ing.rxAui);
    if (explicitAui) {
      queryKeys.add(explicitAui);
      auiSet.add(explicitAui);
    }
    for (const mappedAui of cuiToAuis.get(cleanCui) ?? []) {
      queryKeys.add(mappedAui);
      auiSet.add(mappedAui);
    }
    cuiToExpectedAuis.set(cleanCui, auiSet);
  }

  return {
    queryKeys: [...queryKeys],
    cuiToExpectedAuis,
  };
}

/**
 * Matches a fetched DailyMedEvidence record safely to resolved canonical ingredients,
 * preventing collision IDs (e.g. 1306194) from leaking across Stage-0 RxAUI and Stage-3 RxCUI records.
 */
export function matchDailyMedRecordToIngredient(
  record: {
    ingredientRxNormCui?: string | null;
    ingredientName?: string | null;
  },
  ingredient: {
    rxNormCui: string;
    rxAui?: string;
    ingredientName?: string;
  },
  cuiToExpectedAuis: Map<string, Set<string>>,
  databaseStage: DatabaseIdentifierStage,
): boolean {
  const recKey = asCleanString(record.ingredientRxNormCui);
  if (!recKey) return false;

  const expectedCui = asCleanString(ingredient.rxNormCui);
  const expectedAuis = cuiToExpectedAuis.get(expectedCui);
  const recNameNorm = normalizeRxNormName(record.ingredientName);
  const ingNameNorm = normalizeRxNormName(ingredient.ingredientName);

  if (recKey === expectedCui) {
    if (databaseStage === "stage3_canonical_rxcui") {
      return true;
    }
    // Stage 0: only accept a canonical-CUI match when ingredient names agree (guards against AUI collisions like 1306194).
    if (!recNameNorm || !ingNameNorm) {
      return false;
    }
    return recNameNorm === ingNameNorm;
  }

  if (expectedAuis?.has(recKey)) {
    if (!recNameNorm || !ingNameNorm) {
      return true;
    }
    return recNameNorm === ingNameNorm;
  }

  return false;
}

/**
 * Builds structured mapping diagnostics from resolution outcomes without guessing missing mappings.
 */
export function buildMappingDiagnostics(params: {
  databaseStage: DatabaseIdentifierStage;
  entries: DrugResolutionEntry[];
  ddinterUnmappedIngredientNames?: string[];
  selfPairsExcludedCount?: number;
}): MappingDiagnostics {
  const unmappedDrugIdentifiers: string[] = [];
  const unmappedIngredientIdentifiers: string[] = [];
  const ambiguousIdentifiers: MappingDiagnostics["ambiguousIdentifiers"] = [];
  const resolvedViaLegacyRxAui: string[] = [];
  const canonicalGroups = new Map<string, string[]>();

  for (const entry of params.entries) {
    if (entry.status === "not_found") {
      unmappedDrugIdentifiers.push(entry.requestedIdentifier);
    } else if (entry.status === "unmapped_ingredients") {
      unmappedIngredientIdentifiers.push(entry.requestedIdentifier);
    } else if (entry.status === "ambiguous_namespace_collision") {
      ambiguousIdentifiers.push({
        identifier: entry.requestedIdentifier,
        requestedNamespace: entry.requestedNamespace,
        requestedSource: entry.requestedSource,
        reason: entry.reason ?? "Ambiguous identifier across RxCUI and RxAUI namespaces.",
        candidates: entry.ambiguousCandidates ?? [],
      });
    }

    if (entry.resolvedViaLegacyRxAui) {
      resolvedViaLegacyRxAui.push(entry.requestedIdentifier);
    }

    if (entry.status === "resolved") {
      const unresolvedCanonical = entry.ingredients.some((i) => !i.canonicalResolved);
      if (unresolvedCanonical) {
        unmappedIngredientIdentifiers.push(entry.requestedIdentifier);
      }
      if (entry.canonicalDrugRxNormCui) {
        const group = canonicalGroups.get(entry.canonicalDrugRxNormCui) ?? [];
        group.push(entry.requestedIdentifier);
        canonicalGroups.set(entry.canonicalDrugRxNormCui, group);
      }
    }
  }

  const duplicateCanonicalDrugGroups = [...canonicalGroups.entries()]
    .filter(([, ids]) => ids.length > 1)
    .map(([canonicalDrugRxNormCui, requestedIdentifiers]) => ({
      canonicalDrugRxNormCui,
      requestedIdentifiers,
    }));

  return {
    databaseStage: params.databaseStage,
    totalRequestedMedications: params.entries.length,
    resolvedCount: params.entries.filter((e) => e.status === "resolved").length,
    unmappedDrugIdentifiers,
    unmappedIngredientIdentifiers,
    ambiguousIdentifiers,
    resolvedViaLegacyRxAui,
    duplicateCanonicalDrugGroups,
    ddinterUnmappedIngredientNames: params.ddinterUnmappedIngredientNames ?? [],
    twosidesCanonicalOnlyEnforced: true,
    selfPairsExcludedCount: params.selfPairsExcludedCount ?? 0,
  };
}
