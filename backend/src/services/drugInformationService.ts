import { type Drug } from "../models/drug.js";
import { DailyMedEvidenceModel } from "../models/dailyMedEvidence.js";
import {
  ALLOWED_CLASS_RELAS,
  ALLOWED_CLASS_SOURCES,
  ALLOWED_CLASS_TYPES,
  FORBIDDEN_CLASS_SOURCES,
  getActiveDrugClassificationModel,
  NLM_ATTRIBUTION_TEXT,
  type DrugClassSourceName,
  type DrugClassType,
} from "../models/drugClassification.js";
import {
  buildDailyMedCandidateKeys,
  createMongooseRxNormStoreAdapter,
  matchDailyMedRecordToIngredient,
  resolveDrugIdentifiersBatch,
  type DatabaseIdentifierStage,
  type IdentifierNamespace,
  type IdentifierSource,
  type RxNormResolutionOptions,
} from "./rxNormResolutionService.js";

export type EvidenceSourceReference = {
  labelTitle?: string;
  setId?: string;
  sourceName: string;
  sourceUrl?: string;
};

export type DrugClassificationItem = {
  className: string;
  system: string;
  code?: string;
  sourceUrl?: string;
  classType?: DrugClassType;
  sourceName?: string;
  rela?: string;
  ingredientRxNormCui?: string;
  ingredientName?: string;
  sourceVersion?: string;
  attribution?: string;
};

export type DrugEvidenceSection = {
  title: string;
  text: string;
  bullets?: string[];
  originalText?: string;
  ingredientName?: string;
  ingredientRxNormCui?: string;
  labelTitle?: string;
  setId?: string;
  sourceName: string;
  sourceUrl?: string;
  isBoxedWarning?: boolean;
  category?: "boxed" | "precaution" | "monitoring" | "adverse-reaction";
  sources?: EvidenceSourceReference[];
};

export type ResolvedIngredient = {
  rxNormCui: string;
  ingredientName: string;
  rxAui?: string;
  canonicalResolved?: boolean;
  resolutionNamespace?: "rxcui" | "rxaui";
};

const KNOWN_ORGAN_CLASSES = [
  "Immune system disorders",
  "Vascular disorders",
  "Hepatobiliary disorders",
  "Gastrointestinal disorders",
  "Skin disorders",
  "Skin and subcutaneous tissue disorders",
  "Respiratory disorders",
  "Respiratory, thoracic and mediastinal disorders",
  "General disorders",
  "General disorders and administration site conditions",
  "Blood and lymphatic system disorders",
  "Cardiac disorders",
  "Ear and labyrinth disorders",
  "Eye disorders",
  "Endocrine disorders",
  "Metabolism and nutrition disorders",
  "Musculoskeletal and connective tissue disorders",
  "Nervous system disorders",
  "Psychiatric disorders",
  "Renal and urinary disorders",
  "Reproductive system and breast disorders",
  "Reproductive system disorders",
  "Body as a whole",
  "Body as whole",
];

/**
 * Normalizes text for basic whitespace and unicode consistency.
 */
export function normalizeEvidenceText(value?: string): string {
  if (!value || typeof value !== "string") {
    return "";
  }
  return value.normalize("NFKC").trim().toLowerCase().replace(/\s+/g, " ");
}

/**
 * Removes SPL cross-references, navigation artifacts, markup remnants,
 * and formatting noise from DailyMed text while preserving clinical statements.
 */
export function cleanSplText(raw?: string): string {
  if (!raw || typeof raw !== "string") {
    return "";
  }
  let text = raw.normalize("NFKC");

  // 1. Remove bracketed cross-references: [see Warnings and Precautions (5.1)], [see,, and], [see]
  text = text.replace(/\[\s*see\b[^\]]*\]/gi, "");
  text = text.replace(
    /\[\s*[^\]]*(?:Warnings and Precautions|Dosage and Administration|Clinical Pharmacology|Drug Interactions|Overdosage|Use in Specific Populations|Patient Counseling Information|Indications and Usage|Contraindications|Boxed Warning)[^\]]*\]/gi,
    "",
  );

  // 2. Remove inline cross-references: see Warnings and Precautions ()
  text = text.replace(
    /\bsee\s+(?:Warnings and Precautions|Dosage and Administration|Clinical Pharmacology|Drug Interactions|Overdosage|Use in Specific Populations)\s*\([^)]*\)/gi,
    "",
  );
  text = text.replace(
    /\b(?:Warnings and Precautions|Dosage and Administration|Clinical Pharmacology|Drug Interactions|Overdosage|Use in Specific Populations|Patient Counseling Information|Indications and Usage|Contraindications|Boxed Warning)\s*(?:\(\s*[\d.]*\s*\))?\s*(?:\[\s*see\s*\])?/gi,
    "",
  );

  // 3. Remove numbered cross-reference markers: 5.1 [see ...] or 10 [see ...]
  text = text.replace(/\b(?:\d+\.\d+|\d+)\s*\[\s*see[^\]]*\]/gi, "");
  text = text.replace(/\[\s*see[^\]]*\]\s*(?:\d+\.\d+|\d+)?/gi, "");
  text = text.replace(/\(\s*\d+\.\d+\s*\)\s*(?:\(\s*\d+\.\d+\s*\))?/g, "");
  text = text.replace(/\b\d+\.\d+\s+\d+\.\d+\b/g, "");
  text = text.replace(/\[\s*see\s*\]/gi, "");
  text = text.replace(/\(\s*see\s*\)/gi, "");

  // 4. Remove leading section prefixes at the start of a passage
  text = text.replace(
    /^(?:\s*(?:\[\s*see[^\]]*\]|\(?\d+(?:\.\d+)?\)?|Clinical Pharmacology|Drug Interactions|Adverse Reactions|Dosage and Administration|Warnings and Precautions|Use in Specific Populations)\s*(?:\([^)]*\)|\[[^\]]*\])?\s*[,;.]?\s*)+/gi,
    "",
  );
  text = text.replace(/^[\s\]\)\.\,•\-\*]+/g, "");

  // 5. Remove dangling cross-reference numbers before capitalized sentences
  text = text.replace(/(?:^|[.?!]\s+)(?:\d+\.\d+|\d+)\s+(?=[A-Z])/g, (match) => {
    if (/\b\d+\s+(?:MG|ML|G|MCG|KG|%)\b/i.test(match)) return match;
    return match.replace(/(?:\d+\.\d+|\d+)\s+/, "");
  });

  // 6. Clean punctuation and bullet noise
  text = text.replace(/^[•\-\*\.\s]+/gm, "");
  text = text.replace(/(?:^|\s+)[•\-\*]\s+/g, " ");
  text = text.replace(/,\s*,+/g, ",");
  text = text.replace(/\.\s*\.+/g, ".");
  text = text.replace(/,\s*\./g, ".");
  text = text.replace(/\s*\.\s+/g, ". ");
  text = text.replace(/\(\s*\)/g, "");

  return text.replace(/\s+/g, " ").trim();
}

/**
 * Normalizes text for reliable deduplication comparison across labels.
 */
export function normalizeForComparison(value?: string): string {
  if (!value || typeof value !== "string") {
    return "";
  }
  return cleanSplText(value)
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
}

/**
 * Checks if a section title belongs to Section 6 / Adverse Reactions.
 * Strictly excludes Section 5 warnings and Section 7 drug interactions.
 */
export function isSection6(title?: string): boolean {
  if (!title || typeof title !== "string") {
    return false;
  }
  const trimmed = title.trim();
  if (
    /^5(?:\.|\b)/i.test(trimmed) ||
    /^7(?:\.|\b)/i.test(trimmed) ||
    /interaction/i.test(trimmed) ||
    /warning/i.test(trimmed)
  ) {
    return false;
  }
  return /^6(?:\.|\b)/i.test(trimmed) || /^adverse reactions?\b/i.test(trimmed);
}

/**
 * Checks if a section is a verified Boxed Warning.
 * Strictly excludes general warnings and ordinary Section 5 headings.
 */
export function isBoxedWarning(title?: string): boolean {
  if (!title || typeof title !== "string") {
    return false;
  }
  const trimmed = title.trim();
  if (/boxed\s+warning|black\s+box/i.test(trimmed)) {
    return true;
  }
  if (
    /^warning:\s*(?:pulmonary|hepatic|cardiac|fetal|bleeding|lactic|mortality|toxicity|diminished antiplatelet)/i.test(
      trimmed,
    )
  ) {
    return true;
  }
  if (
    /^special warning on increased risk of cardiovascular mortality/i.test(
      trimmed,
    )
  ) {
    return true;
  }
  return false;
}

/**
 * Checks if a section title belongs to Section 5 / Warnings and Precautions.
 * Strictly excludes Section 6 adverse reactions and Section 7 drug interactions.
 */
export function isSection5(title?: string): boolean {
  if (!title || typeof title !== "string") {
    return false;
  }
  const trimmed = title.trim();
  if (
    /^6(?:\.|\b)/i.test(trimmed) ||
    /^7(?:\.|\b)/i.test(trimmed) ||
    /interaction/i.test(trimmed) ||
    /adverse/i.test(trimmed)
  ) {
    return false;
  }
  return (
    /^5(?:\.|\b)/i.test(trimmed) ||
    /^warnings? (?:and|&) precautions?\b/i.test(trimmed) ||
    /^warnings?\b/i.test(trimmed)
  );
}

/**
 * Extracts concise, clinically meaningful bullet points from Section 6 Adverse Reactions.
 */
export function extractSideEffectBullets(rawText: string): string[] {
  const cleaned = cleanSplText(rawText);
  if (!cleaned) return [];

  let segmented = cleaned;
  for (const oc of KNOWN_ORGAN_CLASSES) {
    const reg = new RegExp(`\\b(${oc})\\s*:`, "gi");
    segmented = segmented.replace(reg, "\n$1:");
  }

  const lines = segmented
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);
  const bullets: string[] = [];

  for (const line of lines) {
    const isOrganClass = KNOWN_ORGAN_CLASSES.some((oc) =>
      line.toLowerCase().startsWith(`${oc.toLowerCase()}:`),
    );
    if (isOrganClass) {
      bullets.push(line);
      continue;
    }

    if (/The following (?:serious|important) adverse reactions/i.test(line)) {
      const termList = line
        .replace(
          /^The following (?:serious|important) adverse reactions[^:]*:(?:\s*Other adverse reactions[^:]*:)?/i,
          "",
        )
        .trim();
      if (termList) {
        bullets.push(`Serious adverse reactions noted in labeling: ${termList}`);
      }
      continue;
    }

    const sentences = line
      .split(/(?<=[.?!])\s+/)
      .map((s) => s.trim())
      .filter(Boolean);

    for (const sent of sentences) {
      if (/^Because clinical (?:trials|studies|ttials)/i.test(sent)) continue;
      if (/^Because the (?:below|following) reactions are reported voluntarily/i.test(sent)) continue;
      if (
        /^The following (?:additional )?adverse reactions have been identified/i.test(
          sent,
        ) &&
        sent.length < 120
      ) {
        continue;
      }
      if (/Table \d+:/i.test(sent)) continue;
      if (sent.length < 15) continue;
      bullets.push(sent);
    }
  }

  return bullets;
}

/**
 * Extracts concise bullet points from Precaution statements.
 */
export function extractPrecautionBullets(rawText: string): string[] {
  const cleaned = cleanSplText(rawText);
  if (!cleaned) return [];
  const sentences = cleaned
    .split(/(?<=[.?!])\s+/)
    .map((s) => s.trim())
    .filter(Boolean);
  return sentences.filter((s) => s.length >= 15);
}

/**
 * Resolves a clinical drug concept to all constituent active ingredients
 * using provenance-aware RxNorm resolution supporting Stage 0 and Stage 3 schemas.
 * Never guesses across colliding RxNorm CUI / RxAUI namespaces when provenance is absent.
 */
export async function resolveDrugIngredients(
  medication: {
    rxNormCui?: string | null;
    rxAui?: string | null;
    identifierNamespace?: IdentifierNamespace | null;
    source?: IdentifierSource;
    expectedName?: string | null;
  },
  options: RxNormResolutionOptions = {},
): Promise<ResolvedIngredient[]> {
  const cuiValue = String(medication.rxNormCui ?? "").trim();
  const auiValue = String(medication.rxAui ?? "").trim();
  const expectedName = String(medication.expectedName ?? "").trim() || undefined;

  // Preserve strict provenance when the caller already distinguishes rxNormCui vs rxAui.
  if (cuiValue && auiValue) {
    const cuiRes = await resolveDrugIdentifiersBatch(
      [
        {
          identifier: cuiValue,
          namespace: medication.identifierNamespace ?? "rxcui",
          source: medication.source ?? "rxnorm_cui_explicit",
          expectedName,
        },
      ],
      options,
    );
    if (cuiRes.entries[0]?.ingredients.length > 0) {
      return cuiRes.entries[0].ingredients.map((i) => ({
        rxNormCui: i.rxNormCui,
        ingredientName: i.ingredientName,
        rxAui: i.rxAui,
        canonicalResolved: i.canonicalResolved,
        resolutionNamespace: i.resolutionNamespace,
      }));
    }

    const auiRes = await resolveDrugIdentifiersBatch(
      [
        {
          identifier: auiValue,
          namespace: "rxaui",
          source: medication.source ?? "rxnorm_aui_explicit",
          expectedName,
        },
      ],
      options,
    );
    return (auiRes.entries[0]?.ingredients ?? []).map((i) => ({
      rxNormCui: i.rxNormCui,
      ingredientName: i.ingredientName,
      rxAui: i.rxAui,
      canonicalResolved: i.canonicalResolved,
      resolutionNamespace: i.resolutionNamespace,
    }));
  }

  const singleId = cuiValue || auiValue;
  if (!singleId) {
    return [];
  }

  const inferredNamespace: IdentifierNamespace =
    medication.identifierNamespace ??
    (!cuiValue && auiValue ? "rxaui" : "unknown");

  const resolved = await resolveDrugIdentifiersBatch(
    [
      {
        identifier: singleId,
        namespace: inferredNamespace,
        source:
          medication.source ??
          (inferredNamespace === "rxaui" ? "rxnorm_aui_explicit" : "api_request"),
        expectedName,
      },
    ],
    options,
  );

  const entry = resolved.entries[0];
  if (!entry || entry.status === "ambiguous_namespace_collision") {
    return [];
  }

  return entry.ingredients.map((i) => ({
    rxNormCui: i.rxNormCui,
    ingredientName: i.ingredientName,
    rxAui: i.rxAui,
    canonicalResolved: i.canonicalResolved,
    resolutionNamespace: i.resolutionNamespace,
  }));
}

/**
 * Retrieves, cleans, and deduplicates cached DailyMed SPL evidence for given ingredients.
 * - Preserves compatibility with both Stage 0 (174 RxAUI-keyed records) and Stage 3 (canonical RxCUI records).
 * - Groups equivalent boxed warnings per ingredient and displays each once.
 * - Deduplicates Section 5 subsections while preserving distinct medical warnings.
 * - Formats Section 6 adverse reactions into concise, understandable bullet points.
 * - Retains full label provenance and source URLs without modifying cached DB records.
 */
export async function extractDailyMedEvidenceForIngredients(
  ingredients: ResolvedIngredient[],
  options: { stageOverride?: DatabaseIdentifierStage } = {},
): Promise<{
  sideEffects: DrugEvidenceSection[];
  precautions: DrugEvidenceSection[];
}> {
  if (!ingredients || ingredients.length === 0) {
    return { sideEffects: [], precautions: [] };
  }

  const { queryKeys, cuiToExpectedAuis } = buildDailyMedCandidateKeys(ingredients);
  if (queryKeys.length === 0) {
    return { sideEffects: [], precautions: [] };
  }

  const databaseStage =
    options.stageOverride ??
    (await createMongooseRxNormStoreAdapter().detectStage());

  const records = await DailyMedEvidenceModel.find({
    ingredientRxNormCui: { $in: queryKeys },
  })
    .select("ingredientRxNormCui ingredientName labelTitle setId publishedDate sections source")
    .lean();

  if (!records || records.length === 0) {
    return { sideEffects: [], precautions: [] };
  }

  const sideEffects: DrugEvidenceSection[] = [];
  const precautions: DrugEvidenceSection[] = [];

  // Process each constituent active ingredient separately (never mix ingredients)
  for (const ing of ingredients) {
    const ingCui = ing.rxNormCui;
    const rawMatches = records.filter((r) =>
      matchDailyMedRecordToIngredient(r, ing, cuiToExpectedAuis, databaseStage),
    );
    // Deduplicate by setId, preferring canonical ingredientRxNormCui records if both exist
    const dedupBySetId = new Map<string, (typeof rawMatches)[number]>();
    for (const rec of rawMatches) {
      const setKey = String(rec.setId ?? rec._id);
      const existing = dedupBySetId.get(setKey);
      if (!existing || rec.ingredientRxNormCui === ingCui) {
        dedupBySetId.set(setKey, rec);
      }
    }
    const ingRecords = [...dedupBySetId.values()];

    const ingBoxedWarnings: DrugEvidenceSection[] = [];
    const ingSection5Precautions: DrugEvidenceSection[] = [];
    const ingSideEffects: DrugEvidenceSection[] = [];

    for (const record of ingRecords) {
      const ingredientCui = ingCui;
      const ingredientName = record.ingredientName || ing.ingredientName;
      const labelTitle = record.labelTitle;
      const setId = record.setId;
      const sourceName = record.source?.sourceName || "DailyMed";
      const sourceUrl =
        record.source?.sourceUrl ||
        (setId
          ? `https://dailymed.nlm.nih.gov/dailymed/drugInfo.cfm?setid=${setId}`
          : undefined);

      const sourceRef: EvidenceSourceReference = {
        labelTitle,
        setId,
        sourceName,
        sourceUrl,
      };

      if (!Array.isArray(record.sections)) {
        continue;
      }

      for (const section of record.sections) {
        if (!section || typeof section !== "object") {
          continue;
        }

        const title = String(section.title ?? "").trim();
        const rawText = String(section.text ?? "").trim();

        if (!title || !rawText) {
          continue;
        }

        const isBoxed = isBoxedWarning(title);
        const isSec5 = isSection5(title);
        const isSec6 = isSection6(title);

        // 1. Boxed Warnings
        if (isBoxed) {
          const cleanedText = cleanSplText(rawText);
          const normText = normalizeForComparison(cleanedText);

          // Find if an equivalent boxed warning already exists for this ingredient
          const existing = ingBoxedWarnings.find((bw) => {
            const bwNorm = normalizeForComparison(bw.text);
            return (
              bwNorm === normText ||
              bwNorm.slice(0, 120) === normText.slice(0, 120)
            );
          });

          if (existing) {
            if (
              existing.sources &&
              !existing.sources.some((s) => s.setId === sourceRef.setId)
            ) {
              existing.sources.push(sourceRef);
            }
          } else {
            ingBoxedWarnings.push({
              title,
              text: cleanedText,
              bullets: extractPrecautionBullets(rawText),
              originalText: rawText,
              ingredientName,
              ingredientRxNormCui: ingredientCui,
              labelTitle,
              setId,
              sourceName,
              sourceUrl,
              isBoxedWarning: true,
              category: "boxed",
              sources: [sourceRef],
            });
          }
        }
        // 2. Section 5 Warnings and Precautions
        else if (isSec5) {
          const cleanedText = cleanSplText(rawText);
          if (!cleanedText || cleanedText.length < 20) {
            continue;
          }

          const normText = normalizeForComparison(cleanedText);
          const subnumMatch = title.match(/^5\.\d+/);
          const subnum = subnumMatch ? subnumMatch[0] : "";

          // Check if equivalent to an existing precaution for this ingredient
          const existing = ingSection5Precautions.find((p) => {
            const pNorm = normalizeForComparison(p.text);
            const pSubnum = (p.title.match(/^5\.\d+/) || [""])[0];

            if (subnum && pSubnum && subnum === pSubnum) {
              if (
                pNorm === normText ||
                pNorm.slice(0, 120) === normText.slice(0, 120)
              ) {
                return true;
              }
            }
            return pNorm === normText;
          });

          if (existing) {
            if (
              existing.sources &&
              !existing.sources.some((s) => s.setId === sourceRef.setId)
            ) {
              existing.sources.push(sourceRef);
            }
          } else {
            const isMonitoring =
              /monitor|inr|laboratory|risk factor/i.test(title) ||
              /monitor(?:ing)?|inr level|renal function|laboratory test/i.test(
                cleanedText.slice(0, 150),
              );

            ingSection5Precautions.push({
              title,
              text: cleanedText,
              bullets: extractPrecautionBullets(rawText),
              originalText: rawText,
              ingredientName,
              ingredientRxNormCui: ingredientCui,
              labelTitle,
              setId,
              sourceName,
              sourceUrl,
              isBoxedWarning: false,
              category: isMonitoring ? "monitoring" : "precaution",
              sources: [sourceRef],
            });
          }
        }
        // 3. Section 6 Side Effects / Adverse Reactions
        else if (isSec6) {
          const cleanedText = cleanSplText(rawText);
          const bullets = extractSideEffectBullets(rawText);
          const normTitle = normalizeForComparison(title);

          const existing = ingSideEffects.find(
            (se) => normalizeForComparison(se.title) === normTitle,
          );

          if (existing) {
            if (
              existing.sources &&
              !existing.sources.some((s) => s.setId === sourceRef.setId)
            ) {
              existing.sources.push(sourceRef);
            }
            // Merge bullets without duplicating equivalent statements
            if (existing.bullets) {
              for (const bullet of bullets) {
                const bNorm = normalizeForComparison(bullet);
                if (
                  !existing.bullets.some(
                    (eb) => normalizeForComparison(eb) === bNorm,
                  )
                ) {
                  existing.bullets.push(bullet);
                }
              }
            }
          } else {
            ingSideEffects.push({
              title,
              text: cleanedText,
              bullets,
              originalText: rawText,
              ingredientName,
              ingredientRxNormCui: ingredientCui,
              labelTitle,
              setId,
              sourceName,
              sourceUrl,
              sources: [sourceRef],
            });
          }
        }
      }
    }

    // Sort precautions in clear clinical order:
    // 1. Boxed warnings first
    // 2. Important precautions (ordered by subsection number 5.1, 5.2...)
    // 3. Monitoring & risk-factor information last
    ingSection5Precautions.sort((a, b) => {
      const aIsMonitoring = a.category === "monitoring";
      const bIsMonitoring = b.category === "monitoring";
      if (!aIsMonitoring && bIsMonitoring) return -1;
      if (aIsMonitoring && !bIsMonitoring) return 1;

      const numA = (a.title.match(/^5\.(\d+)/) || [])[1];
      const numB = (b.title.match(/^5\.(\d+)/) || [])[1];
      if (numA && numB) {
        return parseInt(numA, 10) - parseInt(numB, 10);
      }
      if (numA && !numB) return -1;
      if (!numA && numB) return 1;

      return a.title.localeCompare(b.title);
    });

    precautions.push(...ingBoxedWarnings, ...ingSection5Precautions);
    sideEffects.push(...ingSideEffects);
  }

  return { sideEffects, precautions };
}

const FORBIDDEN_CLASS_SOURCES_SET = new Set<string>(FORBIDDEN_CLASS_SOURCES);
const FORBIDDEN_CLASS_SYSTEM_PATTERN = /\b(?:snomed|who\s*atc|atc(?:\s*1-4)?|icd-?\d+)\b/i;

function isAllowedLegacyClassificationEntry(record: Record<string, unknown>, className: string, system: string): boolean {
  if (!className || /^unknown\b/i.test(className)) return false;
  const sourceName = String(record.sourceName ?? record.source ?? "").trim().toUpperCase();
  if (sourceName && FORBIDDEN_CLASS_SOURCES_SET.has(sourceName)) return false;
  if (system && FORBIDDEN_CLASS_SYSTEM_PATTERN.test(system)) return false;
  const classType = String(record.classType ?? "").trim().toUpperCase();
  if (classType === "DISEASE" || classType === "CHEM") return false;
  const rela = String(record.rela ?? "").trim().toLowerCase();
  if (rela.startsWith("ci_")) return false;
  return true;
}

/**
 * Normalizes drug classification data from document fields without inferring or guessing.
 * Enforces forbidden-source, contraindication-relation, and placeholder filtering.
 */
export function extractDrugClassifications(
  medication: Record<string, unknown>,
): DrugClassificationItem[] {
  const result: DrugClassificationItem[] = [];

  // 1. Structured classifications array
  if (Array.isArray(medication.classifications)) {
    for (const item of medication.classifications) {
      if (item && typeof item === "object") {
        const record = item as Record<string, unknown>;
        const className = String(record.className ?? record.name ?? "").trim();
        const system = String(record.system ?? record.classificationSystem ?? "").trim();
        const code = record.code ? String(record.code).trim() : undefined;
        const sourceUrl = record.sourceUrl ? String(record.sourceUrl).trim() : undefined;
        const attribution =
          typeof record.attribution === "string" && record.attribution.trim()
            ? record.attribution.trim()
            : NLM_ATTRIBUTION_TEXT;

        if (isAllowedLegacyClassificationEntry(record, className, system)) {
          result.push({
            className,
            system: system || "Verified Classification",
            code,
            sourceUrl,
            attribution,
          });
        }
      }
    }
  }

  // 2. Legacy classification string or array of strings
  if (result.length === 0 && medication.classification) {
    const raw = medication.classification;
    const list = Array.isArray(raw) ? raw : [raw];
    for (const entry of list) {
      if (typeof entry === "string" && entry.trim() && !/^unknown\b/i.test(entry.trim())) {
        result.push({
          className: entry.trim(),
          system: "Indexed Classification",
          attribution: NLM_ATTRIBUTION_TEXT,
        });
      } else if (entry && typeof entry === "object") {
        const record = entry as Record<string, unknown>;
        const className = String(record.className ?? record.name ?? "").trim();
        const system = String(record.system ?? record.classificationSystem ?? "Indexed Classification").trim();
        const code = record.code ? String(record.code).trim() : undefined;
        const sourceUrl = record.sourceUrl ? String(record.sourceUrl).trim() : undefined;
        const attribution =
          typeof record.attribution === "string" && record.attribution.trim()
            ? record.attribution.trim()
            : NLM_ATTRIBUTION_TEXT;
        if (isAllowedLegacyClassificationEntry(record, className, system)) {
          result.push({ className, system, code, sourceUrl, attribution });
        }
      }
    }
  }

  return result;
}

const CLASS_TYPE_PRIORITY: Record<string, number> = {
  EPC: 0,
  VA: 1,
  MOA: 2,
  PE: 3,
};

const CLASS_SOURCE_PRIORITY: Record<string, number> = {
  FDASPL: 0,
  DAILYMED: 1,
  FMTSME: 2,
  MEDRT: 3,
  VA: 4,
};

const CLASS_SYSTEM_LABELS: Record<DrugClassType, string> = {
  EPC: "FDA EPC",
  VA: "VA Class",
  MOA: "Mechanism of Action",
  PE: "Physiologic Effect",
};

const ALLOWED_CLASS_TYPES_SET = new Set<string>(ALLOWED_CLASS_TYPES);
const ALLOWED_CLASS_SOURCES_SET = new Set<string>(ALLOWED_CLASS_SOURCES);
const ALLOWED_CLASS_RELAS_SET = new Set<string>(ALLOWED_CLASS_RELAS);

export type RawDrugClassificationRow = {
  ingredientRxNormCui?: string;
  ingredientName?: string;
  classCode?: string;
  className?: string;
  classType?: string;
  sourceName?: string;
  rela?: string;
  sourceVersion?: string;
  sourceUrl?: string;
  attribution?: string;
  isActive?: boolean;
};

/**
 * Pure transformer that filters, deduplicates, and prioritizes verified drug
 * classification rows from `drugclassifications_staging`:
 * - Priority: EPC -> VA -> MOA -> PE
 * - Excludes placeholder "Unknown ..." names, DISEASE/CHEM, ci_* relations,
 *   and any unapproved source (SNOMEDCT, ATC, ATCPROD, etc.).
 * - Deduplicates identical (ingredientRxNormCui, classType, classCode) tuples,
 *   preferring FDASPL > DAILYMED > FMTSME > MEDRT > VA and has_vaclass > has_vaclass_extended.
 */
export function normalizeAndPrioritizeDrugClassifications(
  rows: RawDrugClassificationRow[],
  ingredientOrder: ResolvedIngredient[] = [],
): DrugClassificationItem[] {
  const ingOrderIndex = new Map<string, number>();
  const ingNameFallback = new Map<string, string>();
  ingredientOrder.forEach((ing, idx) => {
    const cui = String(ing.rxNormCui ?? "").trim();
    if (cui && !ingOrderIndex.has(cui)) {
      ingOrderIndex.set(cui, idx);
      ingNameFallback.set(cui, ing.ingredientName);
    }
  });

  const bestByKey = new Map<
    string,
    {
      item: DrugClassificationItem;
      sourceRank: number;
      relaRank: number;
    }
  >();

  for (const row of rows) {
    if (!row || row.isActive === false) continue;

    const ingCui = String(row.ingredientRxNormCui ?? "").trim();
    const classCode = String(row.classCode ?? "").trim();
    const className = String(row.className ?? "").trim();
    const classType = String(row.classType ?? "").trim().toUpperCase();
    const sourceName = String(row.sourceName ?? "").trim().toUpperCase();
    const rela = String(row.rela ?? "").trim();
    const relaLower = rela.toLowerCase();

    if (!ingCui || !classCode || !className) continue;
    if (/^unknown\b/i.test(className)) continue;
    if (!ALLOWED_CLASS_TYPES_SET.has(classType)) continue;
    if (!ALLOWED_CLASS_SOURCES_SET.has(sourceName)) continue;
    if (!ALLOWED_CLASS_RELAS_SET.has(relaLower)) continue;

    const typedClass = classType as DrugClassType;
    const dedupeKey = `${ingCui}|${typedClass}|${classCode}`;
    const sourceRank = CLASS_SOURCE_PRIORITY[sourceName] ?? 99;
    const relaRank = relaLower === "has_vaclass" ? 0 : 1;

    const existing = bestByKey.get(dedupeKey);
    if (
      existing &&
      (existing.sourceRank < sourceRank ||
        (existing.sourceRank === sourceRank && existing.relaRank <= relaRank))
    ) {
      continue;
    }

    bestByKey.set(dedupeKey, {
      sourceRank,
      relaRank,
      item: {
        className,
        system: CLASS_SYSTEM_LABELS[typedClass],
        code: classCode,
        sourceUrl: row.sourceUrl ? String(row.sourceUrl).trim() : undefined,
        classType: typedClass,
        sourceName: sourceName as DrugClassSourceName,
        rela,
        ingredientRxNormCui: ingCui,
        ingredientName:
          String(row.ingredientName ?? "").trim() ||
          ingNameFallback.get(ingCui) ||
          ingCui,
        sourceVersion: row.sourceVersion
          ? String(row.sourceVersion).trim()
          : undefined,
        attribution: row.attribution
          ? String(row.attribution).trim()
          : NLM_ATTRIBUTION_TEXT,
      },
    });
  }

  return [...bestByKey.values()]
    .map((entry) => entry.item)
    .sort((a, b) => {
      const ingIdxA = ingOrderIndex.get(a.ingredientRxNormCui ?? "") ?? 999;
      const ingIdxB = ingOrderIndex.get(b.ingredientRxNormCui ?? "") ?? 999;
      if (ingIdxA !== ingIdxB) return ingIdxA - ingIdxB;

      const typeRankA = CLASS_TYPE_PRIORITY[a.classType ?? ""] ?? 99;
      const typeRankB = CLASS_TYPE_PRIORITY[b.classType ?? ""] ?? 99;
      if (typeRankA !== typeRankB) return typeRankA - typeRankB;

      return a.className.localeCompare(b.className);
    });
}

/**
 * Performs a read-only join from canonical RxNorm ingredient RxCUIs to
 * `drugclassifications_staging`. Never writes to MongoDB and never joins
 * unresolved legacy RxAUI identifiers.
 */
export async function fetchDrugClassificationsForIngredients(
  ingredients: ResolvedIngredient[],
  options: {
    findDocsFn?: (ingredientCuis: string[]) => Promise<RawDrugClassificationRow[]>;
  } = {},
): Promise<DrugClassificationItem[]> {
  if (!Array.isArray(ingredients) || ingredients.length === 0) {
    return [];
  }

  // Only join canonical RxNorm ingredient RxCUIs (never legacy RxAUIs)
  const canonicalIngredients = ingredients.filter((ing) => {
    const cui = String(ing?.rxNormCui ?? "").trim();
    return Boolean(cui && /^\d+$/.test(cui) && ing.canonicalResolved !== false);
  });

  if (canonicalIngredients.length === 0) {
    return [];
  }

  const uniqueCuis = [...new Set(canonicalIngredients.map((i) => i.rxNormCui.trim()))];

  let rows: RawDrugClassificationRow[];
  if (options.findDocsFn) {
    rows = await options.findDocsFn(uniqueCuis);
  } else {
    const activeModel = getActiveDrugClassificationModel();
    if (activeModel.db?.readyState !== 1) {
      return [];
    }
    rows = (await activeModel.find({
      ingredientRxNormCui: { $in: uniqueCuis },
      isActive: true,
      classType: { $in: ALLOWED_CLASS_TYPES },
      sourceName: { $in: ALLOWED_CLASS_SOURCES },
      rela: { $in: [/^has_epc$/i, /^has_moa$/i, /^has_pe$/i, /^has_vaclass$/i, /^has_vaclass_extended$/i] },
      className: { $not: /^unknown\b/i },
    })
      .select(
        "ingredientRxNormCui ingredientName classCode className classType sourceName rela sourceVersion sourceUrl attribution isActive",
      )
      .lean()) as unknown as RawDrugClassificationRow[];
  }

  return normalizeAndPrioritizeDrugClassifications(rows, canonicalIngredients);
}
