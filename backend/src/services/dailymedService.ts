import { XMLParser } from "fast-xml-parser";
import { DailyMedEvidenceModel } from "../models/dailyMedEvidence.js";
import { RxNormIngredientModel } from "../models/rxNormIngredient.js";

const DAILYMED_BASE_URL =
  "https://dailymed.nlm.nih.gov/dailymed/services/v2";
const RXNORM_REST_BASE_URL = "https://rxnav.nlm.nih.gov/REST";
const MAX_LABELS_PER_INGREDIENT = 8;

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

function normalizeIngredientName(value: string): string {
  return value.normalize("NFKC").trim().toLowerCase().replace(/\s+/g, " ");
}

async function resolveCanonicalIngredient(
  rxNormCui: string,
  ingredientName: string,
): Promise<{ rxNormCui: string; ingredientName: string } | undefined> {
  const normalizedName = normalizeIngredientName(ingredientName);
  if (normalizedName) {
    const byName = await RxNormIngredientModel.findOne({
      normalizedName,
      isActive: true,
    }).select("rxNormCui ingredientName").lean();
    if (byName) return { rxNormCui: byName.rxNormCui, ingredientName: byName.ingredientName };
  }

  const byCui = await RxNormIngredientModel.findOne({
    rxNormCui: rxNormCui.trim(),
    isActive: true,
  }).select("rxNormCui ingredientName").lean();
  return byCui ? { rxNormCui: byCui.rxNormCui, ingredientName: byCui.ingredientName } : undefined;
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

  const labelsFor = async (cui: string): Promise<DailyMedLabel[]> => {
    const url = new URL(`${DAILYMED_BASE_URL}/spls.json`);
    url.searchParams.set("rxcui", cui);
    const response = await fetch(url);
    if (!response.ok) {
      throw new Error(`DailyMed request failed: ${response.status} ${response.statusText}`);
    }
    const payload = (await response.json()) as DailyMedSearchResponse;
    return (payload.data ?? [])
    .map((label) => ({
      setId: label.setid ?? "",
      title: label.title ?? "",
      publishedDate: label.published_date,
      effectiveTime: label.effective_time,
    }))
    .filter((label) => label.setId);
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
  const nameResponse = await fetch(nameUrl);
  if (!nameResponse.ok) {
    throw new Error(`RxNorm name lookup failed: ${nameResponse.status} ${nameResponse.statusText}`);
  }
  const namePayload = (await nameResponse.json()) as RxNormNameSearchResponse;
  const currentCuis = [...new Set(namePayload.idGroup?.rxnormId ?? [])]
    .filter((cui) => cui && cui !== normalizedCui);
  const resolved = await Promise.all(currentCuis.map(labelsFor));
  return [...new Map(resolved.flat().map((label) => [label.setId, label])).values()];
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

  const response = await fetch(url);

  if (!response.ok) {
    throw new Error(
      `DailyMed label request failed: ${response.status} ${response.statusText}`,
    );
  }

  return response.text();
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

  await Promise.all(labels.map(async (label) => {
    const existingEvidence = await DailyMedEvidenceModel.findOne({
        ingredientRxNormCui: normalizedCui,
        setId: label.setId,
      }).select("publishedDate sections").lean();

    if (
      existingEvidence &&
      existingEvidence.publishedDate === label.publishedDate &&
      existingEvidence.sections?.length
    ) {
      return;
    }

    const xml = await fetchDailyMedLabelXml(label.setId);
    const sections = extractDailyMedSections(xml);

    if (sections.length === 0) {
      return;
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
  }));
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
  const parsed = xmlParser.parse(xml);
  const sections: DailyMedSection[] = [];

  walkForSections(parsed, sections);

  return sections;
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
    .replace(/\s+/g, " ")
    .trim();
}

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
      if (key === "#text") {
        collectText(child, parts);
      } else if (key !== "reference") {
        collectText(child, parts);
      }
    }
  }
}
