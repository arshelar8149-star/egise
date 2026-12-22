import { XMLParser } from "fast-xml-parser";
import { DailyMedEvidenceModel } from "../models/dailyMedEvidence.js";
import {
  resolveCanonicalIngredientIdentifier,
  type IdentifierNamespace,
  type IdentifierSource,
} from "./rxNormResolutionService.js";

const DAILYMED_BASE_URL =
  "https://dailymed.nlm.nih.gov/dailymed/services/v2";
const RXNORM_REST_BASE_URL = "https://rxnav.nlm.nih.gov/REST";
const MAX_LABELS_PER_INGREDIENT = 8;

export const DEFAULT_DAILYMED_TIMEOUT_MS = 10_000;

export function getDailyMedTimeoutMs(): number {
  const envVal = Number(process.env.DAILYMED_TIMEOUT_MS);
  return Number.isFinite(envVal) && envVal > 0 ? envVal : DEFAULT_DAILYMED_TIMEOUT_MS;
}

export type DailyMedLabel = {
  setId: string;
  title: string;
  publishedDate?: string;
  effectiveTime?: string;
};

export type DailyMedSection = {
  title: string;
  text: string;
};

export type LiveDailyMedEvidenceRecord = {
  _id: string;
  ingredientRxNormCui: string;
  ingredientName: string;
  setId: string;
  labelTitle: string;
  publishedDate?: string;
  sections: DailyMedSection[];
  source: {
    sourceName: string;
    sourceUrl: string;
    retrievedAt: Date;
  };
  retrievalMode: "live";
};

export type InferredLabelFormulation = {
  route?: string;
  dosageForm?: string;
};

export type FormulationCompatibility = {
  compatible: boolean;
  evidenceScope: "formulation_specific" | "ingredient_general";
  labelRoute?: string;
  labelDosageForm?: string;
  reason: string;
  rank: number;
};

const ROUTE_SYNONYM_MAP: Record<string, string> = {
  oral: "oral",
  sublingual: "sublingual",
  buccal: "buccal",
  ophthalmic: "ophthalmic",
  optic: "ophthalmic",
  otic: "otic",
  nasal: "nasal",
  intranasal: "nasal",
  inhalation: "inhalation",
  inhaled: "inhalation",
  injectable: "injectable",
  injection: "injectable",
  intravenous: "injectable",
  intramuscular: "injectable",
  subcutaneous: "injectable",
  parenteral: "injectable",
  topical: "topical",
  transdermal: "transdermal",
  rectal: "rectal",
  vaginal: "vaginal",
  urethral: "urethral",
  irrigation: "irrigation",
};

function normalizeRouteToken(raw?: string): string | undefined {
  const clean = String(raw ?? "").trim().toLowerCase();
  if (!clean) return undefined;
  return ROUTE_SYNONYM_MAP[clean] ?? clean;
}

function normalizeDosageFormToken(raw?: string): string | undefined {
  const clean = String(raw ?? "").trim().toLowerCase();
  if (!clean) return undefined;
  if (clean.includes("tablet")) return "tablet";
  if (clean.includes("capsule")) return "capsule";
  if (clean.includes("inject") || clean.includes("syringe") || clean.includes("infusion") || clean.includes("implant")) return "injection";
  if (clean.includes("suppository")) return "suppository";
  if (clean.includes("cream")) return "cream";
  if (clean.includes("ointment")) return "ointment";
  if (clean.includes("lotion")) return "lotion";
  if (clean.includes("gel")) return "gel";
  if (clean.includes("foam")) return "foam";
  if (clean.includes("shampoo")) return "shampoo";
  if (clean.includes("patch") || clean.includes("transdermal system") || clean.includes("tape")) return "patch";
  if (clean.includes("spray")) return "spray";
  if (clean.includes("inhaler") || clean.includes("inhalation")) return "inhaler";
  if (clean.includes("suspension")) return "suspension";
  if (clean.includes("syrup")) return "syrup";
  if (clean.includes("solution") || clean.includes("elixir") || clean.includes("mouthwash")) return "solution";
  if (clean.includes("powder")) return "powder";
  if (clean.includes("granules")) return "granules";
  if (clean.includes("lozenge")) return "lozenge";
  if (clean.includes("film")) return "film";
  if (clean.includes("eye drops") || clean.includes("ophthalmic")) return "eye drops";
  if (clean.includes("ear drops") || clean.includes("otic")) return "ear drops";
  return clean;
}

/**
 * Infers explicit route and dosage form strictly from a DailyMed SPL label title
 * without guessing when the source omits route or formulation terms.
 */
export function inferDailyMedLabelFormulation(labelTitle?: string): InferredLabelFormulation {
  const upper = String(labelTitle ?? "").trim().toUpperCase();
  if (!upper) return {};

  // Strip manufacturer bracket suffixes so words in company names never trigger routes.
  const withoutManufacturer = upper.replace(/\[[^\]]*\]/g, " ").replace(/\s+/g, " ").trim();

  let route: string | undefined;
  if (/\bOPHTHALMIC\b/.test(withoutManufacturer)) route = "ophthalmic";
  else if (/\bOTIC\b/.test(withoutManufacturer)) route = "otic";
  else if (/\b(?:NASAL|INTRANASAL)\b/.test(withoutManufacturer)) route = "nasal";
  else if (/\b(?:INHALATION|INHALER|AEROSOL,\s*METERED)\b/.test(withoutManufacturer)) route = "inhalation";
  else if (/\b(?:INJECTION|INJECTABLE|PREFILLED SYRINGE|INFUSION|INTRAVENOUS|INTRAMUSCULAR|SUBCUTANEOUS)\b/.test(withoutManufacturer)) route = "injectable";
  else if (/\b(?:TRANSDERMAL|PATCH)\b/.test(withoutManufacturer)) route = "transdermal";
  else if (/\b(?:RECTAL|SUPPOSITORY|ENEMA)\b/.test(withoutManufacturer)) route = "rectal";
  else if (/\b(?:VAGINAL|DOUCHE)\b/.test(withoutManufacturer)) route = "vaginal";
  else if (/\bURETHRAL\b/.test(withoutManufacturer)) route = "urethral";
  else if (/\bIRRIGATION\b/.test(withoutManufacturer)) route = "irrigation";
  else if (/\bSUBLINGUAL\b/.test(withoutManufacturer)) route = "sublingual";
  else if (/\bBUCCAL\b/.test(withoutManufacturer)) route = "buccal";
  else if (/\b(?:TOPICAL|CREAM|OINTMENT|LOTION|SHAMPOO|FOAM|GEL)\b/.test(withoutManufacturer)) {
    route = /\bORAL\b/.test(withoutManufacturer) ? "oral" : "topical";
  } else if (/\b(?:TABLET|CAPSULE|ORAL|LOZENGE|SYRUP|ELIXIR|CHEWABLE|POWDER FOR ORAL|GUM)\b/.test(withoutManufacturer)) {
    route = "oral";
  }

  let dosageForm: string | undefined;
  if (/\bTABLET\b/.test(withoutManufacturer)) dosageForm = "tablet";
  else if (/\bCAPSULE\b/.test(withoutManufacturer)) dosageForm = "capsule";
  else if (/\b(?:INJECTION|INJECTABLE|PREFILLED SYRINGE|INFUSION)\b/.test(withoutManufacturer)) dosageForm = "injection";
  else if (/\bSUPPOSITORY\b/.test(withoutManufacturer)) dosageForm = "suppository";
  else if (/\bCREAM\b/.test(withoutManufacturer)) dosageForm = "cream";
  else if (/\bOINTMENT\b/.test(withoutManufacturer)) dosageForm = "ointment";
  else if (/\bLOTION\b/.test(withoutManufacturer)) dosageForm = "lotion";
  else if (/\bGEL\b/.test(withoutManufacturer)) dosageForm = "gel";
  else if (/\bFOAM\b/.test(withoutManufacturer)) dosageForm = "foam";
  else if (/\bSHAMPOO\b/.test(withoutManufacturer)) dosageForm = "shampoo";
  else if (/\bPATCH\b/.test(withoutManufacturer)) dosageForm = "patch";
  else if (/\bSPRAY\b/.test(withoutManufacturer)) dosageForm = "spray";
  else if (/\b(?:INHALER|INHALATION)\b/.test(withoutManufacturer) && !/\bSOLUTION\b/.test(withoutManufacturer)) dosageForm = "inhaler";
  else if (/\bSUSPENSION\b/.test(withoutManufacturer)) dosageForm = "suspension";
  else if (/\bSYRUP\b/.test(withoutManufacturer)) dosageForm = "syrup";
  else if (/\b(?:SOLUTION|ELIXIR)\b/.test(withoutManufacturer)) dosageForm = "solution";
  else if (/\bPOWDER\b/.test(withoutManufacturer)) dosageForm = "powder";
  else if (/\bGRANULES\b/.test(withoutManufacturer)) dosageForm = "granules";
  else if (/\bLOZENGE\b/.test(withoutManufacturer)) dosageForm = "lozenge";
  else if (/\bFILM\b/.test(withoutManufacturer) && !/\bFILM COATED\b/.test(withoutManufacturer)) dosageForm = "film";

  return { route, dosageForm };
}

/**
 * Validates whether a DailyMed label formulation is compatible with the selected drug's
 * route and dosage form, preventing cross-route contamination (e.g. topical vs injectable,
 * oral tablet vs rectal suppository) while never demanding exact brand or strength matches.
 */
export function assessFormulationCompatibility(
  selected: { route?: string; dosageForm?: string },
  labelTitle?: string,
): FormulationCompatibility {
  const inferred = inferDailyMedLabelFormulation(labelTitle);
  const selRoute = normalizeRouteToken(selected.route);
  const selForm = normalizeDosageFormToken(selected.dosageForm);
  const lblRoute = inferred.route;
  const lblForm = inferred.dosageForm;

  // Conflicting explicit routes -> exclude to prevent mixing unrelated formulations.
  if (selRoute && lblRoute && selRoute !== lblRoute) {
    // Sublingual/buccal tablets share active systemic absorption warnings only when explicitly sublingual/buccal;
    // keep distinct from oral swallow tablets when routes differ.
    return {
      compatible: false,
      evidenceScope: "ingredient_general",
      labelRoute: lblRoute,
      labelDosageForm: lblForm,
      reason: `Label route (${lblRoute}) does not match selected medication route (${selRoute})`,
      rank: 99,
    };
  }

  // Exact route and dosage form match (or matching route with unspecified label form)
  if (selRoute && lblRoute && selRoute === lblRoute) {
    if (!selForm || !lblForm || selForm === lblForm) {
      return {
        compatible: true,
        evidenceScope: "formulation_specific",
        labelRoute: lblRoute,
        labelDosageForm: lblForm,
        reason: lblForm
          ? `Matches route (${lblRoute}) and dosage form (${lblForm})`
          : `Matches route (${lblRoute})`,
        rank: lblForm && selForm === lblForm ? 0 : 1,
      };
    }
    return {
      compatible: true,
      evidenceScope: "ingredient_general",
      labelRoute: lblRoute,
      labelDosageForm: lblForm,
      reason: `Same route (${lblRoute}); label formulation is ${lblForm} rather than ${selForm}`,
      rank: 2,
    };
  }

  // Route not specified on source label or selected medication
  if (selForm && lblForm && selForm === lblForm) {
    return {
      compatible: true,
      evidenceScope: "formulation_specific",
      labelRoute: lblRoute,
      labelDosageForm: lblForm,
      reason: `Matches dosage form (${lblForm}); route not specified by source`,
      rank: 1,
    };
  }

  return {
    compatible: true,
    evidenceScope: "ingredient_general",
    labelRoute: lblRoute,
    labelDosageForm: lblForm,
    reason: lblRoute
      ? `Ingredient-level label (${lblRoute}${lblForm ? ` ${lblForm}` : ""}); selected medication route not established`
      : "General active-ingredient label (route not specified by source)",
    rank: 3,
  };
}

/**
 * Checks whether a DailyMed label title explicitly names the active ingredient
 * (or any verified INN<->USAN alias when provided).
 */
export function labelTitleMatchesIngredient(
  labelTitle: string,
  ingredientName: string,
  aliases: readonly string[] = [],
): boolean {
  const cleanTitle = String(labelTitle ?? "").replace(/\[[^\]]*\]/g, " ").toLowerCase();
  if (!cleanTitle) return false;
  const candidates = [...new Set([ingredientName, ...aliases].map((v) => String(v ?? "").trim().toLowerCase()).filter(Boolean))];
  for (const cleanIng of candidates) {
    const escaped = cleanIng.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    if (new RegExp(`(?:^|[^a-z0-9])${escaped}(?:$|[^a-z0-9])`, "i").test(cleanTitle)) {
      return true;
    }
  }
  return false;
}

/**
 * Detects whether a DailyMed label title describes a multi-ingredient combination product
 * rather than a single-ingredient label for the target ingredient.
 */
export function isCombinationDailyMedLabel(labelTitle: string, ingredientName: string): boolean {
  const beforeBracket = String(labelTitle ?? "").replace(/\[[^\]]*\]/g, " ").trim();
  if (!beforeBracket) return false;
  // Check parenthetical active ingredient list first, e.g. "(ACETAMINOPHEN, ASPIRIN, CAFFEINE)"
  const parenMatch = beforeBracket.match(/\(([^)]+)\)/);
  if (parenMatch) {
    const inside = parenMatch[1].trim();
    if (/,|\s+AND\s+|\s*\/\s*/i.test(inside)) {
      return true;
    }
  }
  const lower = beforeBracket.toLowerCase();
  const ingLower = ingredientName.trim().toLowerCase();
  if (/\band\b|\s+\/\s+/.test(lower.replace(/\b(?:extended|delayed|film|and\s+water)\b/g, " "))) {
    // Guard against dosage form phrases containing "and"
    const head = lower.split(/\b(?:tablet|capsule|injection|injectable|solution|suspension|cream|ointment|lotion|gel|foam|spray|patch|suppository|syrup|powder|lozenge|shampoo|film)\b/)[0] ?? lower;
    if (/\band\b|\/|,/.test(head) && head.includes(ingLower)) {
      // Ignore single salt synonyms like "hydrochloride" or "sodium" without separators
      const parts = head.split(/\s+and\s+|\s*\/\s*|,/).map((p) => p.trim()).filter((p) => p.length > 2);
      if (parts.length > 1) return true;
    }
  }
  // Check if comma-separated active names precede formulation keyword
  const head = lower.split(/\b(?:tablet|capsule|injection|injectable|solution|suspension|cream|ointment|lotion|gel|foam|spray|patch|suppository|syrup|powder|lozenge|shampoo|film)\b/)[0] ?? lower;
  const distinctCommonPartners = [
    "acetaminophen", "caffeine", "codeine", "diphenhydramine", "doxylamine",
    "hydrochlorothiazide", "benazepril", "olmesartan", "valsartan", "ezetimibe",
    "clotrimazole", "calcipotriene", "dapagliflozin", "glipizide", "butalbital",
    "phenylephrine", "chlorpheniramine", "dextromethorphan", "oxycodone", "carisoprodol",
    "naloxone", "naltrexone", "folic acid", "iron", "ferrous", "salicylamide",
    "dipyridamole", "omeprazole", "pseudoephedrine", "chlorzoxazone", "guaifenesin",
  ];
  for (const partner of distinctCommonPartners) {
    if (partner !== ingLower && !ingLower.includes(partner) && head.includes(partner)) {
      return true;
    }
  }
  return false;
}

type DailyMedSearchResponse = {
  data?: Array<{
    setid?: string;
    title?: string;
    published_date?: string;
    effective_time?: string;
  }>;
};

type RxNormNameSearchResponse = {
  idGroup?: { rxnormId?: string[] };
};

const xmlParser = new XMLParser({
  ignoreAttributes: true,
  trimValues: true,
  textNodeName: "#text",
});

async function resolveCanonicalIngredient(
  rxNormCui: string,
  ingredientName: string,
  provenance?: {
    namespace?: IdentifierNamespace;
    source?: IdentifierSource;
  },
): Promise<{ rxNormCui: string; ingredientName: string } | undefined> {
  const resolved = await resolveCanonicalIngredientIdentifier({
    identifier: rxNormCui,
    ingredientName,
    namespace: provenance?.namespace,
    source: provenance?.source,
  });

  if (
    resolved.status === "resolved" &&
    resolved.canonicalIngredientRxNormCui &&
    resolved.ingredientName
  ) {
    return {
      rxNormCui: resolved.canonicalIngredientRxNormCui,
      ingredientName: resolved.ingredientName,
    };
  }

  return undefined;
}

/**
 * Find DailyMed labels associated with an RxNorm CUI.
 */
export async function findDailyMedLabelsByRxCui(
  rxNormCui: string,
  ingredientName?: string,
): Promise<DailyMedLabel[]> {
  const normalizedCui = rxNormCui.trim();

  if (!normalizedCui) {
    return [];
  }

  const timeoutMs = getDailyMedTimeoutMs();

  const labelsFor = async (cui: string): Promise<DailyMedLabel[]> => {
    const url = new URL(`${DAILYMED_BASE_URL}/spls.json`);
    url.searchParams.set("rxcui", cui);
    let response: Response;
    try {
      response = await fetch(url, {
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (error) {
      console.warn(`DailyMed spls.json request failed for cui ${cui}:`, error);
      return [];
    }
    if (!response.ok) {
      console.warn(`DailyMed spls.json returned status ${response.status} for cui ${cui}`);
      return [];
    }
    let payload: DailyMedSearchResponse;
    try {
      payload = (await response.json()) as DailyMedSearchResponse;
    } catch (error) {
      console.warn(`DailyMed spls.json JSON parsing failed for cui ${cui}:`, error);
      return [];
    }
    return (payload.data ?? [])
      .map((label) => ({
        setId: label.setid ?? "",
        title: label.title ?? "",
        publishedDate: label.published_date,
        effectiveTime: label.effective_time,
      }))
      .filter((label) => Boolean(label.setId));
  };

  const directLabels = await labelsFor(normalizedCui);
  if (directLabels.length || !ingredientName?.trim()) return directLabels;

  // Project RxNorm ingredient identifiers may predate the concepts currently
  // indexed by DailyMed. Resolve by the canonical ingredient name as a generic
  // fallback, then retry DailyMed using each current RxNorm concept.
  const nameUrl = new URL(`${RXNORM_REST_BASE_URL}/rxcui.json`);
  nameUrl.searchParams.set("name", ingredientName.trim());
  nameUrl.searchParams.set("search", "1");
  nameUrl.searchParams.set("tty", "IN");
  let nameResponse: Response;
  try {
    nameResponse = await fetch(nameUrl, {
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (error) {
    console.warn(`RxNorm name lookup request failed for ${ingredientName}:`, error);
    return [];
  }
  if (!nameResponse.ok) {
    console.warn(`RxNorm name lookup returned status ${nameResponse.status} for ${ingredientName}`);
    return [];
  }
  let namePayload: RxNormNameSearchResponse;
  try {
    namePayload = (await nameResponse.json()) as RxNormNameSearchResponse;
  } catch (error) {
    console.warn(`RxNorm name lookup JSON parsing failed for ${ingredientName}:`, error);
    return [];
  }
  const currentCuis = [...new Set(namePayload.idGroup?.rxnormId ?? [])]
    .filter((cui) => cui && cui !== normalizedCui)
    .slice(0, 3); // Bounded fallback concepts to avoid fanout

  const resolved: DailyMedLabel[][] = [];
  for (const cui of currentCuis) {
    resolved.push(await labelsFor(cui));
  }
  return [...new Map(resolved.flat().map((label) => [label.setId, label])).values()];
}

/**
 * Searches DailyMed SPL metadata directly by active ingredient name (read-only).
 * Never requires an exact brand name or strength match.
 */
export async function findDailyMedLabelsByIngredientName(
  ingredientName: string,
  pageSize = 25,
): Promise<DailyMedLabel[]> {
  const cleanName = String(ingredientName ?? "").trim();
  if (!cleanName) {
    return [];
  }

  const url = new URL(`${DAILYMED_BASE_URL}/spls.json`);
  url.searchParams.set("drug_name", cleanName);
  url.searchParams.set("pagesize", String(Math.max(1, Math.min(pageSize, 50))));

  let response: Response;
  try {
    response = await fetch(url, {
      signal: AbortSignal.timeout(getDailyMedTimeoutMs()),
    });
  } catch (error) {
    console.warn(`DailyMed drug_name lookup failed for ${cleanName}:`, error);
    return [];
  }

  if (!response.ok) {
    console.warn(`DailyMed drug_name returned status ${response.status} for ${cleanName}`);
    return [];
  }

  let payload: DailyMedSearchResponse;
  try {
    payload = (await response.json()) as DailyMedSearchResponse;
  } catch (error) {
    console.warn(`DailyMed drug_name JSON parsing failed for ${cleanName}:`, error);
    return [];
  }

  return (payload.data ?? [])
    .map((label) => ({
      setId: String(label.setid ?? "").trim(),
      title: String(label.title ?? "").trim(),
      publishedDate: label.published_date,
      effectiveTime: label.effective_time,
    }))
    .filter((label) => Boolean(label.setId));
}

const LIVE_DAILYMED_CACHE_TTL_MS = 30 * 60_000;
const LIVE_DAILYMED_EMPTY_TTL_MS = 2 * 60_000;
const MAX_LIVE_DAILYMED_CACHE_ENTRIES = 256;

type LiveDailyMedCacheEntry = {
  cachedAtMs: number;
  ttlMs: number;
  records: LiveDailyMedEvidenceRecord[];
};

const liveDailyMedCache = new Map<string, LiveDailyMedCacheEntry>();

export function clearLiveDailyMedCache(): void {
  liveDailyMedCache.clear();
}

/**
 * Strictly READ-ONLY live NLM DailyMed fallback for active ingredients missing
 * from the MongoDB cache (or lacking formulation-compatible cached labels).
 * - Searches primarily by active ingredient name + RxNorm CUI.
 * - Filters strictly to labels naming the active ingredient and compatible route.
 * - Prefers exact route/dosage-form match, single-ingredient labels, newest date, setId ASC.
 * - NEVER writes to MongoDB; stores parsed sections in a bounded in-memory TTL/LRU cache.
 */
export async function fetchLiveDailyMedEvidenceReadOnly(
  ingredientRxNormCui: string,
  ingredientName: string,
  options: {
    selectedRoute?: string;
    selectedDosageForm?: string;
    maxLabels?: number;
    selectedIngredientCount?: number;
    aliases?: string[];
  } = {},
): Promise<LiveDailyMedEvidenceRecord[]> {
  const cleanCui = String(ingredientRxNormCui ?? "").trim();
  const cleanName = String(ingredientName ?? "").trim();
  if (!cleanCui || !cleanName) {
    return [];
  }

  const maxLabels = Math.max(1, Math.min(options.maxLabels ?? 4, 8));
  const selectedRoute = normalizeRouteToken(options.selectedRoute) ?? "";
  const selectedForm = normalizeDosageFormToken(options.selectedDosageForm) ?? "";
  const isSingleTarget = (options.selectedIngredientCount ?? 1) === 1;
  const aliasList = options.aliases ?? [];
  const cacheKey = `${cleanCui}|${cleanName.toLowerCase()}|${selectedRoute}|${selectedForm}|${maxLabels}|${isSingleTarget ? "1" : "M"}`;

  const cached = liveDailyMedCache.get(cacheKey);
  if (cached && Date.now() - cached.cachedAtMs < cached.ttlMs) {
    liveDailyMedCache.delete(cacheKey);
    liveDailyMedCache.set(cacheKey, cached);
    return cached.records;
  }

  // Primary discovery: active ingredient name (plus RxCUI lookup for completeness).
  const [byName, byCui] = await Promise.all([
    findDailyMedLabelsByIngredientName(cleanName, 25),
    findDailyMedLabelsByRxCui(cleanCui, cleanName),
  ]);

  const deduped = new Map<string, DailyMedLabel>();
  for (const label of [...byName, ...byCui]) {
    if (label.setId && !deduped.has(label.setId)) {
      deduped.set(label.setId, label);
    }
  }

  // Filter strictly to labels matching the active ingredient name (or verified alias) and compatible route.
  const scoredCandidates = [...deduped.values()]
    .filter((label) => labelTitleMatchesIngredient(label.title, cleanName, aliasList))
    .map((label) => {
      const compat = assessFormulationCompatibility(
        { route: options.selectedRoute, dosageForm: options.selectedDosageForm },
        label.title,
      );
      const isCombo = isCombinationDailyMedLabel(label.title, cleanName);
      const pubMs = Date.parse(label.publishedDate ?? label.effectiveTime ?? "") || 0;
      return { label, compat, isCombo, pubMs };
    })
    .filter((entry) => entry.compat.compatible)
    .sort((a, b) => {
      if (isSingleTarget && a.isCombo !== b.isCombo) {
        return a.isCombo ? 1 : -1;
      }
      if (a.compat.rank !== b.compat.rank) {
        return a.compat.rank - b.compat.rank;
      }
      if (a.pubMs !== b.pubMs) {
        return b.pubMs - a.pubMs;
      }
      return a.label.setId.localeCompare(b.label.setId);
    })
    .slice(0, maxLabels);

  const records: LiveDailyMedEvidenceRecord[] = [];
  for (const { label } of scoredCandidates) {
    const xml = await fetchDailyMedLabelXml(label.setId);
    if (!xml) continue;
    const sections = extractDailyMedSections(xml);
    if (sections.length === 0) continue;
    records.push({
      _id: `live:${cleanCui}:${label.setId}`,
      ingredientRxNormCui: cleanCui,
      ingredientName: cleanName,
      setId: label.setId,
      labelTitle: label.title,
      publishedDate: label.publishedDate,
      sections,
      source: {
        sourceName: "DailyMed",
        sourceUrl: `https://dailymed.nlm.nih.gov/dailymed/drugInfo.cfm?setid=${label.setId}`,
        retrievedAt: new Date(),
      },
      retrievalMode: "live",
    });
  }

  // Deterministic order by setId ascending
  records.sort((a, b) => a.setId.localeCompare(b.setId));

  if (liveDailyMedCache.size >= MAX_LIVE_DAILYMED_CACHE_ENTRIES) {
    const oldestKey = liveDailyMedCache.keys().next().value;
    if (oldestKey !== undefined) {
      liveDailyMedCache.delete(oldestKey);
    }
  }
  liveDailyMedCache.set(cacheKey, {
    cachedAtMs: Date.now(),
    ttlMs: records.length > 0 ? LIVE_DAILYMED_CACHE_TTL_MS : LIVE_DAILYMED_EMPTY_TTL_MS,
    records,
  });

  return records;
}

/**
 * Download the SPL XML document for a DailyMed label.
 */
export async function fetchDailyMedLabelXml(
  setId: string,
): Promise<string> {
  const normalizedSetId = setId.trim();

  if (!normalizedSetId) {
    return "";
  }

  const url = `${DAILYMED_BASE_URL}/spls/${encodeURIComponent(
    normalizedSetId,
  )}.xml`;

  let response: Response;
  try {
    response = await fetch(url, {
      signal: AbortSignal.timeout(getDailyMedTimeoutMs()),
    });
  } catch (error) {
    console.warn(`DailyMed XML fetch failed for setId ${normalizedSetId}:`, error);
    return "";
  }

  if (!response.ok) {
    console.warn(`DailyMed XML returned status ${response.status} for setId ${normalizedSetId}`);
    return "";
  }

  try {
    return await response.text();
  } catch (error) {
    console.warn(`DailyMed XML text extraction failed for setId ${normalizedSetId}:`, error);
    return "";
  }
}

/**
 * Fetch and cache DailyMed evidence for an RxNorm ingredient.
 *
 * This stores only information directly extracted from the
 * DailyMed label. It does not generate clinical conclusions.
 */
export async function fetchAndCacheDailyMedEvidence(
  ingredientRxNormCui: string,
  ingredientName: string,
): Promise<void> {
  const requestedCui = ingredientRxNormCui.trim();
  const requestedName = ingredientName.trim();

  if (!requestedCui || !requestedName) {
    return;
  }

  const ingredient = await resolveCanonicalIngredient(requestedCui, requestedName) ?? {
    // Interaction route mappings already provide canonical ingredient CUIs and
    // names. Use those authoritative values if the auxiliary ingredient catalog
    // has not been populated on this deployment.
    rxNormCui: requestedCui,
    ingredientName: requestedName,
  };
  const normalizedCui = ingredient.rxNormCui;
  const normalizedName = ingredient.ingredientName;

  const labels = (await findDailyMedLabelsByRxCui(normalizedCui, normalizedName))
    .sort((a, b) => {
      const dateA = Date.parse(a.publishedDate ?? a.effectiveTime ?? "") || 0;
      const dateB = Date.parse(b.publishedDate ?? b.effectiveTime ?? "") || 0;
      return dateB - dateA;
    })
    .slice(0, MAX_LABELS_PER_INGREDIENT);

  if (labels.length === 0) {
    return;
  }

  // Process labels sequentially (bounded to MAX_LABELS_PER_INGREDIENT)
  // to avoid flooding DailyMed and prevent race conditions.
  for (const label of labels) {
    try {
      const existingEvidence = await DailyMedEvidenceModel.findOne({
        ingredientRxNormCui: normalizedCui,
        setId: label.setId,
      }).select("publishedDate sections").lean();

      if (
        existingEvidence &&
        existingEvidence.publishedDate === label.publishedDate &&
        existingEvidence.sections?.length
      ) {
        continue;
      }

      const xml = await fetchDailyMedLabelXml(label.setId);
      if (!xml) {
        continue;
      }

      const sections = extractDailyMedSections(xml);
      if (sections.length === 0) {
        continue;
      }

      await DailyMedEvidenceModel.updateOne(
        { ingredientRxNormCui: normalizedCui, setId: label.setId },
        {
          $set: {
            ingredientName: normalizedName,
            labelTitle: label.title,
            publishedDate: label.publishedDate,
            sections,
            source: {
              sourceName: "DailyMed",
              sourceUrl: `https://dailymed.nlm.nih.gov/dailymed/drugInfo.cfm?setid=${label.setId}`,
              retrievedAt: new Date(),
            },
          },
        },
        { upsert: true },
      );
    } catch (labelError) {
      console.warn(`Failed caching DailyMed evidence for label ${label.setId}:`, labelError);
    }
  }
}

/**
 * Extract readable sections from a DailyMed SPL XML document.
 *
 * This only extracts information already present in the label.
 * It does not generate or interpret clinical information.
 */
export function extractDailyMedSections(
  xml: string,
): DailyMedSection[] {
  if (!xml || typeof xml !== "string" || !xml.trim()) {
    return [];
  }

  try {
    // Strip inline <sup>/<sub> tags before non-ordered XML parsing so tokens like
    // T<sub>3</sub> and m<sup>2</sup> stay inline in document order instead of trailing.
    const normalizedXml = xml.replace(/<\/?(?:sup|sub)\b[^>]*>/gi, "");
    const parsed = xmlParser.parse(normalizedXml);
    const sections: DailyMedSection[] = [];

    walkForSections(parsed, sections);

    return sections;
  } catch (error) {
    console.warn("DailyMed XML section parsing failed:", error);
    return [];
  }
}

/**
 * Recursively find <section> elements in the SPL document.
 */
function walkForSections(
  node: unknown,
  sections: DailyMedSection[],
): void {
  if (!node || typeof node !== "object") {
    return;
  }

  if (Array.isArray(node)) {
    for (const item of node) {
      walkForSections(item, sections);
    }

    return;
  }

  const record = node as Record<string, unknown>;

  if ("section" in record) {
    processSectionNode(record.section, sections);
  }

  for (const [key, value] of Object.entries(record)) {
    if (key !== "section") {
      walkForSections(value, sections);
    }
  }
}

/**
 * Process one or more section nodes.
 */
function processSectionNode(
  node: unknown,
  sections: DailyMedSection[],
): void {
  if (Array.isArray(node)) {
    for (const item of node) {
      processSectionNode(item, sections);
    }

    return;
  }

  if (!node || typeof node !== "object") {
    return;
  }

  const section = node as Record<string, unknown>;

  const title = extractText(section.title);
  const text = extractText(section.text);

  if (title && text) {
    sections.push({
      title,
      text,
    });
  }

  for (const [key, value] of Object.entries(section)) {
    if (key === "component") {
      walkForSections(value, sections);
    }
  }
}

/**
 * Convert parsed XML content into readable text.
 *
 * Attribute values are ignored because the parser is configured
 * with ignoreAttributes=true.
 */
function extractText(value: unknown): string {
  const parts: string[] = [];

  collectText(value, parts);

  return parts
    .join(" ")
    .replace(/\s*\n\s*/g, "\n")
    .replace(/[ \t]{2,}/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

const BLOCK_XML_TAGS = new Set([
  "paragraph",
  "item",
  "tr",
  "row",
  "caption",
  "title",
  "br",
]);

function collectText(
  value: unknown,
  parts: string[],
): void {
  if (value === null || value === undefined) {
    return;
  }

  if (typeof value === "string") {
    parts.push(value);
    return;
  }

  if (typeof value === "number" || typeof value === "boolean") {
    parts.push(String(value));
    return;
  }

  if (Array.isArray(value)) {
    for (const item of value) {
      collectText(item, parts);
    }

    return;
  }

  if (typeof value === "object") {
    const record = value as Record<string, unknown>;

    for (const [key, child] of Object.entries(record)) {
      if (key === "reference") continue;
      if (key === "#text") {
        collectText(child, parts);
      } else if (key === "item") {
        const items = Array.isArray(child) ? child : [child];
        for (const it of items) {
          parts.push("\n• ");
          collectText(it, parts);
          parts.push("\n");
        }
      } else if (key === "td" || key === "th" || key === "entry") {
        const cells = Array.isArray(child) ? child : [child];
        for (let ci = 0; ci < cells.length; ci++) {
          if (ci > 0) parts.push(" | ");
          collectText(cells[ci], parts);
        }
      } else if (BLOCK_XML_TAGS.has(key)) {
        const blocks = Array.isArray(child) ? child : [child];
        for (const blk of blocks) {
          parts.push("\n");
          collectText(blk, parts);
          parts.push("\n");
        }
      } else {
        collectText(child, parts);
      }
    }
  }
}
