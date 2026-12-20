import { createHash } from "node:crypto";
import type { DDInterInteraction } from "../models/ddinterInteraction.js";
import {
  NOT_ESTABLISHED,
  type CategoryAnswer,
  type DailyMedRecord,
  type EvidenceCategory,
  type EvidenceRef,
  type EvidenceUnit,
} from "./evidenceCategoryTypes.js";

const NORMALIZE_SALT_RE = /\b(?:hydrochloride|sodium|potassium|calcium|fumarate|maleate|succinate|tartrate|mesylate|hcl)\b/g;
const WHITESPACE_RE = /\s+/g;

const DECIMAL_RE = /(\d+)\.(\d+)/g;
const EG_RE = /\b(e\.g\.)/gi;
const IE_RE = /\b(i\.e\.)/gi;
const VS_RE = /\b(vs\.)/gi;
const APPROX_RE = /\b(approx\.)/gi;
const BLOCK_LABEL_RE = /\s+(?=(?:Clinical Impact:|Intervention:|Examples:|Table\s+\d+:))/gi;
const BLOCK_CONTEXT_RE = /\s+(?=(?:Patients taking|For patients taking|Concomitant use|Coadministration with)\b)/gi;
const BLOCK_DOSING_ROW_RE = /(?<=\b(?:daily|once daily|per day))\s+(?=(?:[A-Za-z][A-Za-z/-]*(?:\s+[A-Za-z][A-Za-z/-]*){0,3})\s+(?:Do not exceed|Avoid|Contraindicated|Reduce|Limit)\b)/gi;
const BLOCK_JUICE_RE = /(?<=\b(?:daily|once daily|per day)\s*\)\*?|\bgrapefruit juice\*?)\s+(?=[A-Z][a-z]+\s+[a-z])/g;
const BLOCK_SPLIT_RE = /(?:[\r\n]+|\s*[•·▪]\s*)/;
const SENTENCE_BOUNDARY_RE = /(?<=[.!?])\s*(?=[A-Z0-9])/;
const RESTORE_DECIMAL_RE = /___DECIMAL___/g;
const RESTORE_ABBR_RE = /___ABBR___/g;
const CONTEXT_PREFIX_RE = /^(?:Patients taking|For patients taking|Concomitant use|Coadministration with)\b/i;
const ALPHA_RE = /[a-z]/i;
const SENTENCE_COUNT_RE = /(?<=[.!?])\s+/;

const TABLE_DUMP_PRIMARY_RE = /\b(?:Interacting Agents Prescribing Recommendations|Geometric Mean Ratio|No Effect\s*=\s*1|Coadministered Drug or Grapefruit Juice)\b/i;
const TABLE_DUMP_LABEL_RE = /\b(?:Clinical Impact|Intervention|Examples):/gi;

const MAIN_EFFECT_PK_RE = /\b(?:concentration|exposure|plasma|serum|AUC|Cmax|clearance)\b/i;
const MAIN_EFFECT_CLINICAL_RE = /\b(?:risk|adverse|myopathy|bleeding|hemorrhag|toxicity|response)\b/i;
const MAIN_EFFECT_PATIENT_RE = /\bpatients?\s+(?:with|taking)\b.{0,120}\b(?:risk factor|renal|hepatic|pregnan|elderly|age)\b/i;

const SYMPTOM_MONITOR_PREFIX_RE = /^\s*(?:monitor|check|measure|assess|obtain)\b/i;
const SYMPTOM_MEDICINES_TREATED_RE = /\b(?:medicines?|drugs?)\s+used\s+to\s+treat\b/i;
const SYMPTOM_DOSING_RESTRICTION_RE = /\b(?:do not exceed|should not exceed|maximum(?:\s+recommended)?\s+dose|avoid\s+(?:large\s+quantities|concomitant\s+use|grapefruit\s+juice))\b/i;
const SYMPTOM_SPECIFIC_RESTRICTION_EXEMPT_RE = /\b(?:pain|tenderness|weakness|cramps?|dark urine|rash|pruritus|dizziness|lightheadedness|nausea|vomiting|diarrhea|bleeding|bruising|jaundice|fever|chills|swelling|edema|palpitations?|headache|fatigue)\b/i;
const SYMPTOM_GENERIC_RISK_RE = /\b(?:increas\w*|decreas\w*|elevat\w*|reduc\w*)\s+(?:the\s+)?risk\s+of\s+(?:severe\s+|increased\s+)?(?:toxicity|adverse reactions?|adverse events?|complications?)\b/i;
const SYMPTOM_GENERIC_CAUSE_RE = /\b(?:leads?\s+to|causes?|results?\s+in|may\s+cause)\s+(?:severe\s+)?(?:toxicity|adverse reactions?|adverse events?)\b/i;
const SYMPTOM_SPECIFIC_DESC_RE = /\b(?:symptoms?|signs?|pain|tenderness|weakness|cramps?|dark urine|rash|pruritus|dizziness|lightheadedness|nausea|vomiting|diarrhea|arrhythmia|palpitations?|edema|swelling|jaundice|fever|chills|bruising|hematuria|melena|headache|fatigue|malaise|myopathy|myalgia|rhabdomyolysis|acute renal failure|renal failure|kidney failure)\b/i;

const DISTINCT_WARNING_INSTRUCTION_RE = /\b(?:instruct patients?|contact (?:your )?healthcare)\b/i;
const SYMPTOM_DESCRIPTORS: readonly RegExp[] = [
  /\b(?:muscle )?pain\b/i,
  /\btenderness\b/i,
  /\bweakness\b/i,
  /\bcramps?\b/i,
  /\bdark urine\b/i,
  /\brash\b/i,
  /\bpruritus\b/i,
  /\bdizziness\b/i,
  /\blightheadedness\b/i,
  /\bnausea\b/i,
  /\bvomiting\b/i,
  /\bdiarrhea\b/i,
  /\bpalpitations?\b/i,
  /\bedema\b/i,
  /\bswelling\b/i,
  /\bjaundice\b/i,
  /\bfever\b/i,
  /\bchills\b/i,
  /\bbruising\b/i,
  /\bhematuria\b/i,
  /\bmelena\b/i,
  /\bheadache\b/i,
  /\bfatigue\b/i,
  /\bmalaise\b/i,
];
const OUTCOME_DESCRIPTORS: readonly RegExp[] = [
  /\b(?:renal failure|kidney failure|acute renal failure)\b/i,
  /\b(?:myopathy|myalgia|rhabdomyolysis)\b/i,
  /\b(?:bleeding|hemorrhag\w*)\b/i,
  /\b(?:arrhythmia|prolonged qt|torsades)\b/i,
  /\b(?:hypotension|blood pressure)\b/i,
  /\b(?:toxicity)\b/i,
];
const DUPLICATE_STOP_WORDS = new Set([
  "a", "an", "the", "and", "or", "of", "to", "in", "with", "by", "for", "on", "at",
  "is", "are", "was", "were", "be", "been", "being", "may", "can", "will", "should",
  "use", "concomitant", "administration", "coadministration", "co-administration",
  "administered", "taking", "patients", "risk", "increased", "increases", "increasing",
  "elevated", "elevates", "resulting", "results", "leads", "leading", "causes", "causing",
]);

type CompiledDrugMatcher = {
  normalizedName: string;
  regex: RegExp;
};

type PreparedStatement = {
  text: string;
  normalizedText: string;
  context?: string;
  normalizedContext?: string;
};

type PreparedSection = {
  title: string;
  normalizedTitle: string;
  statements: PreparedStatement[];
};

type PreparedDailyMedRecord = {
  normalizedIngredientName: string;
  sourceName: string;
  sourceVersion: string;
  sourceUrl: string;
  sections: PreparedSection[];
};

type RawRecordSnapshot = {
  ingredientRxNormCui: string;
  ingredientName: string;
  setId: string;
  publishedDate: string | null | undefined;
  labelTitle: string;
  sourceName: string | undefined;
  sourceUrl: string | undefined;
  sections: Array<{ title: string; text: string }>;
};

type SegmentationCacheEntry = {
  fingerprint: string;
  snapshot: RawRecordSnapshot;
  prepared: PreparedDailyMedRecord;
};

const MAX_DRUG_MATCHER_CACHE_ENTRIES = 512;
const MAX_SEGMENTATION_CACHE_ENTRIES = 256;

const drugMatcherCache = new Map<string, CompiledDrugMatcher>();
const segmentationCache = new Map<string, SegmentationCacheEntry>();
let cacheHits = 0;
let cacheMisses = 0;
let cacheInvalidations = 0;
let cacheEvictions = 0;

export function clearDailyMedSegmentationCache(): void {
  segmentationCache.clear();
  drugMatcherCache.clear();
  cacheHits = 0;
  cacheMisses = 0;
  cacheInvalidations = 0;
  cacheEvictions = 0;
}

export function getDailyMedSegmentationCacheStats(): {
  size: number;
  maxEntries: number;
  drugMatcherSize: number;
  hits: number;
  misses: number;
  invalidations: number;
  evictions: number;
} {
  return {
    size: segmentationCache.size,
    maxEntries: MAX_SEGMENTATION_CACHE_ENTRIES,
    drugMatcherSize: drugMatcherCache.size,
    hits: cacheHits,
    misses: cacheMisses,
    invalidations: cacheInvalidations,
    evictions: cacheEvictions,
  };
}

/**
 * Computes a deterministic content fingerprint across version, attribution metadata,
 * and every section title/text so in-place document updates automatically invalidate
 * the cached segmentation entry.
 */
export function computeDailyMedRecordFingerprint(record: DailyMedRecord): string {
  const hash = createHash("sha256");
  const updateField = (value: unknown) => {
    const str = String(value ?? "");
    hash.update(String(str.length));
    hash.update(":");
    hash.update(str);
    hash.update("\0");
  };

  updateField(record.ingredientRxNormCui);
  updateField(record.ingredientName);
  updateField(record.setId);
  updateField(record.publishedDate);
  updateField(record.labelTitle);
  updateField(record.source?.sourceName);
  updateField(record.source?.sourceUrl);
  updateField(record.sections?.length ?? 0);

  for (const section of record.sections ?? []) {
    updateField(section.title);
    updateField(section.text);
  }

  return hash.digest("hex");
}

function getCompiledDrugMatcher(drugName: string): CompiledDrugMatcher | undefined {
  const normalizedName = normalizeDrugName(drugName);
  if (!normalizedName) return undefined;

  const cached = drugMatcherCache.get(normalizedName);
  if (cached) {
    drugMatcherCache.delete(normalizedName);
    drugMatcherCache.set(normalizedName, cached);
    return cached;
  }

  const escaped = normalizedName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const matcher: CompiledDrugMatcher = {
    normalizedName,
    regex: new RegExp(`\\b${escaped}\\b`, "i"),
  };

  if (drugMatcherCache.size >= MAX_DRUG_MATCHER_CACHE_ENTRIES) {
    const oldestKey = drugMatcherCache.keys().next().value;
    if (oldestKey !== undefined) {
      drugMatcherCache.delete(oldestKey);
    }
  }
  drugMatcherCache.set(normalizedName, matcher);
  return matcher;
}

function normalizedTextMatchesDrug(
  normalizedText: string,
  matcher: CompiledDrugMatcher | undefined,
): boolean {
  if (!normalizedText || !matcher) return false;
  // Fast substring short-circuit: a word-boundary match cannot exist without the substring.
  if (!normalizedText.includes(matcher.normalizedName)) return false;
  return matcher.regex.test(normalizedText);
}

function captureSnapshot(record: DailyMedRecord): RawRecordSnapshot {
  return {
    ingredientRxNormCui: record.ingredientRxNormCui,
    ingredientName: record.ingredientName,
    setId: record.setId,
    publishedDate: record.publishedDate,
    labelTitle: record.labelTitle,
    sourceName: record.source?.sourceName,
    sourceUrl: record.source?.sourceUrl,
    sections: (record.sections ?? []).map((section) => ({
      title: section.title,
      text: section.text,
    })),
  };
}

function matchesRawSnapshot(
  snapshot: RawRecordSnapshot,
  record: DailyMedRecord,
): boolean {
  if (
    snapshot.ingredientRxNormCui !== record.ingredientRxNormCui ||
    snapshot.ingredientName !== record.ingredientName ||
    snapshot.setId !== record.setId ||
    snapshot.publishedDate !== record.publishedDate ||
    snapshot.labelTitle !== record.labelTitle ||
    snapshot.sourceName !== record.source?.sourceName ||
    snapshot.sourceUrl !== record.source?.sourceUrl
  ) {
    return false;
  }
  const sections = record.sections ?? [];
  if (snapshot.sections.length !== sections.length) {
    return false;
  }
  for (let i = 0; i < sections.length; i++) {
    if (
      snapshot.sections[i].title !== sections[i].title ||
      snapshot.sections[i].text !== sections[i].text
    ) {
      return false;
    }
  }
  return true;
}

function getPreparedDailyMedRecord(record: DailyMedRecord): PreparedDailyMedRecord {
  const logicalKey = `${record.ingredientRxNormCui ?? ""}|${record.setId ?? ""}`;
  const existing = segmentationCache.get(logicalKey);

  // Fast path: JS strings are immutable, so exact reference/value equality across
  // all metadata and section fields avoids redundant SHA-256 hashing across pairs
  // while still immediately detecting in-place edits or array mutations.
  if (existing && matchesRawSnapshot(existing.snapshot, record)) {
    cacheHits++;
    segmentationCache.delete(logicalKey);
    segmentationCache.set(logicalKey, existing);
    return existing.prepared;
  }

  const fingerprint = computeDailyMedRecordFingerprint(record);

  if (existing) {
    if (existing.fingerprint === fingerprint) {
      cacheHits++;
      existing.snapshot = captureSnapshot(record);
      segmentationCache.delete(logicalKey);
      segmentationCache.set(logicalKey, existing);
      return existing.prepared;
    }
    cacheInvalidations++;
  }

  cacheMisses++;

  const sourceName = record.source?.sourceName ?? "DailyMed";
  const sourceVersion = record.publishedDate ? `SPL ${record.publishedDate}` : record.labelTitle;
  const sourceUrl = record.source?.sourceUrl ?? `https://dailymed.nlm.nih.gov/dailymed/drugInfo.cfm?setid=${record.setId}`;
  const preparedSections: PreparedSection[] = [];

  for (const section of record.sections ?? []) {
    const rawStatements = segmentClinicalStatements(section.text, section.title);
    const preparedStatements: PreparedStatement[] = rawStatements.map((statement) => ({
      text: statement.text,
      normalizedText: normalizeDrugName(statement.text),
      context: statement.context,
      normalizedContext: statement.context ? normalizeDrugName(statement.context) : undefined,
    }));
    preparedSections.push({
      title: section.title,
      normalizedTitle: normalizeDrugName(section.title),
      statements: preparedStatements,
    });
  }

  const prepared: PreparedDailyMedRecord = {
    normalizedIngredientName: normalizeDrugName(record.ingredientName),
    sourceName,
    sourceVersion,
    sourceUrl,
    sections: preparedSections,
  };

  if (!existing && segmentationCache.size >= MAX_SEGMENTATION_CACHE_ENTRIES) {
    const oldestKey = segmentationCache.keys().next().value;
    if (oldestKey !== undefined) {
      segmentationCache.delete(oldestKey);
      cacheEvictions++;
    }
  }

  segmentationCache.set(logicalKey, {
    fingerprint,
    snapshot: captureSnapshot(record),
    prepared,
  });
  return prepared;
}

export function cleanClinicalText(value: string): string {
  return value
    // SPL section headers are sometimes repeated at the start of flattened text.
    .replace(/^\s*\d+(?:\.\d+)?\s+[A-Z][A-Z\s&/-]{2,}:\s*/i, "")
    .replace(/\[\s*see\b[^\]]*\]/gi, " ")
    .replace(/\[\s*see\s*,?\s*and\s*\]/gi, " ")
    .replace(/\[\s*\]/g, " ")
    .replace(/\[seeand\]/gi, " ")
    .replace(/\s*\[?\s*see\.?$/i, " ")
    // Drop inline SPL cross-reference labels that the XML text extractor can
    // flatten into the surrounding sentence as if they were clinical prose.
    .replace(/\b(?:Warnings?\s+and\s+Precautions|Drug\s+Interactions|Clinical\s+Pharmacology|Dosage\s+and\s+Administration)\s*\(\s*\d+(?:\.\d+)?\s*\)/gi, " ")
    // Some SPL inline XML nodes are adjacent without whitespace; restore the
    // most common clinical word boundaries before selecting a sentence.
    .replace(/\bPotentiates(?=anticoagulant)/gi, "Potentiates ")
    .replace(/\bCoadministration(?=(?:increas|decreas|potentiat))/gi, "Coadministration ")
    .replace(/\b(increas\w*|decreas\w*|elevat\w*|reduc\w*)(?=prothrombin|concentration|exposure|risk)/gi, "$1 ")
    .replace(/\bprothrombin(?=time)/gi, "prothrombin ")
    .replace(/\btime(?=by\s+\d)/gi, "time ")
    .replace(/\b(result|results|lead|leads|cause|causes)(?=in|to)/gi, "$1 ")
    .replace(/in(?=(?:serious|fatal))/gi, "in ")
    .replace(/\b(serious|fatal|increased|decreased|elevated|reduced)(?=[a-z]{4,})/gi, "$1 ")
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/\bHMGCo A\b/gi, "HMG-CoA")
    .replace(/,([A-Za-z])/g, ", $1")
    .replace(/\s+/g, " ")
    .replace(/\s+([,.;:!?])/g, "$1")
    .replace(/^\s*(?:\d+[.)]|[•·▪])\s*/, "")
    .trim();
}

/** Split flattened label text at sentence, paragraph, bullet, and table-row cues. */
export function segmentClinicalStatements(
  rawText: string,
  _sectionTitle: string,
): Array<{ text: string; context?: string }> {
  const protectedText = rawText
    .replace(DECIMAL_RE, "$1___DECIMAL___$2")
    .replace(EG_RE, "eg___ABBR___")
    .replace(IE_RE, "ie___ABBR___")
    .replace(VS_RE, "vs___ABBR___")
    .replace(APPROX_RE, "approx___ABBR___");

  const blocks = protectedText
    .replace(BLOCK_LABEL_RE, "\n")
    .replace(BLOCK_CONTEXT_RE, "\n")
    .replace(BLOCK_DOSING_ROW_RE, "\n")
    .replace(BLOCK_JUICE_RE, "\n")
    .split(BLOCK_SPLIT_RE);

  const statements: Array<{ text: string; context?: string }> = [];
  let context: string | undefined;
  for (const block of blocks) {
    const sentences = block.trim().split(SENTENCE_BOUNDARY_RE);
    for (const rawSentence of sentences) {
      const restored = rawSentence
        .replace(RESTORE_DECIMAL_RE, ".")
        .replace(RESTORE_ABBR_RE, ".");
      const text = cleanClinicalText(restored);
      if (!text) continue;

      if (CONTEXT_PREFIX_RE.test(text) && text.length <= 180) {
        context = text;
      }

      // A context-only table heading is retained for the next recommendation row.
      if (text.length >= 10 && ALPHA_RE.test(text)) {
        statements.push({ text, context });
      }
    }
  }
  return statements;
}

function normalizeDrugName(value: string): string {
  return value
    .normalize("NFKC")
    .toLowerCase()
    .replace(NORMALIZE_SALT_RE, " ")
    .replace(WHITESPACE_RE, " ")
    .trim();
}

export function textMentionsDrug(text: string, drugName: string): boolean {
  if (!text) return false;
  const matcher = getCompiledDrugMatcher(drugName);
  if (!matcher) return false;
  return normalizedTextMatchesDrug(normalizeDrugName(text), matcher);
}

export function isTableDump(text: string): boolean {
  return TABLE_DUMP_PRIMARY_RE.test(text) ||
    (text.length > 900 && (text.match(TABLE_DUMP_LABEL_RE) ?? []).length > 1);
}

function extractUnitsInternal(
  dailyEvidence: DailyMedRecord[],
  drugAName: string,
  drugBName: string,
  includeAllUnits: boolean,
): { directUnits: EvidenceUnit[]; allUnits: EvidenceUnit[] } {
  const allUnits: EvidenceUnit[] = [];
  const directUnits: EvidenceUnit[] = [];
  const matcherA = getCompiledDrugMatcher(drugAName);
  const matcherB = getCompiledDrugMatcher(drugBName);

  for (const record of dailyEvidence) {
    const prepared = getPreparedDailyMedRecord(record);
    const ownIsA = normalizedTextMatchesDrug(prepared.normalizedIngredientName, matcherA);
    const ownIsB = normalizedTextMatchesDrug(prepared.normalizedIngredientName, matcherB);
    if (!ownIsA && !ownIsB) continue;

    const ownMatcher = ownIsA ? matcherA : matcherB;
    const otherMatcher = ownIsA ? matcherB : matcherA;

    for (const section of prepared.sections) {
      const sectionNamesOther = normalizedTextMatchesDrug(section.normalizedTitle, otherMatcher);
      for (const statement of section.statements) {
        const namesOther =
          sectionNamesOther ||
          normalizedTextMatchesDrug(statement.normalizedText, otherMatcher) ||
          Boolean(
            statement.normalizedContext &&
              normalizedTextMatchesDrug(statement.normalizedContext, otherMatcher),
          );

        if (!namesOther && !includeAllUnits) {
          continue;
        }

        const unit: EvidenceUnit = {
          sourceName: prepared.sourceName,
          sourceVersion: prepared.sourceVersion,
          sourceUrl: prepared.sourceUrl,
          sourceSection: section.title,
          text: statement.text,
          context: statement.context,
          mentionsOtherDrug: namesOther,
          mentionsOwnDrug:
            sectionNamesOther ||
            normalizedTextMatchesDrug(statement.normalizedText, ownMatcher),
        };
        if (includeAllUnits) {
          allUnits.push(unit);
        }
        if (namesOther) {
          directUnits.push(unit);
        }
      }
    }
  }

  return { directUnits, allUnits };
}

export function extractEvidenceUnits(
  dailyEvidence: DailyMedRecord[],
  drugAName: string,
  drugBName: string,
): { directUnits: EvidenceUnit[]; allUnits: EvidenceUnit[] } {
  return extractUnitsInternal(dailyEvidence, drugAName, drugBName, true);
}

export const NEGATIVE_INTERACTION_PATTERN =
  /\b(?:no\s+(?:clinically\s+(?:meaningful|significant)\s+)?(?:drug\s+)?interaction\s+(?:was\s+)?(?:observed|noted|seen|found)|did\s+not\s+(?:significantly\s+)?(?:alter|affect|change|impact)|no\s+(?:significant\s+)?effect\s+on\s+(?:the\s+)?(?:pharmacokinetics|exposure|AUC|plasma|clearance)|no\s+dosage\s+adjustment\s+(?:is\s+)?(?:required|needed|recommended)|was\s+not\s+(?:significantly\s+)?affected\s+by)\b/i;

export const POSITIVE_INTERACTION_CUE_PATTERN =
  /\b(?:concomitant\s+use|coadministration|co-administration|interaction\s+between|increases?\s+(?:the\s+)?(?:risk|concentration|exposure|level)|decreases?\s+(?:the\s+)?(?:clearance|metabolism)|potentiates?|contraindicated|toxicity|adverse\s+reaction|monitor|avoid|reduce\s+dose|dose\s+reduction|inhibit|induce)\b/i;

const WARNING_SYMPTOM_CUE_PATTERN =
  /(?:(?<!\b(?:case|safety|postmarketing|adverse event|clinical|a|the|this|one|each|an)\s+)\breport\b(?!\s+(?:of|from|by|in)\b)|\b(?:seek medical|call (?:your )?(?:doctor|physician)|warning signs?|warning symptoms?|watch for)\b)/i;

const CATEGORY_PATTERNS: Record<Exclude<EvidenceCategory, "interaction" | "severity">, RegExp> = {
  main_effect: /\b(?:risk of|leads? to|causes?|results? in|potentiat\w*|contraindicat\w*|increas\w*\s+[\w-]+(?:\s+[\w-]+){0,8}\s+risk|decreas\w*\s+[\w-]+(?:\s+[\w-]+){0,8}\s+risk)\b/i,
  mechanism: /\b(?:inhibit\w*(?:\s+\w+){0,2}\s+(?:(?:of|by)\s+)?(?:the\s+)?(?:CYP\w*|cytochrome|P-glycoprotein|(?:drug\s+)?metabolizing enzyme|transporter\w*|OATP\w*|BCRP|OCT\w*|OAT\w*)|induc\w*(?:\s+\w+){0,2}\s+(?:(?:of|by)\s+)?(?:the\s+)?(?:CYP\w*|cytochrome|P-glycoprotein|(?:drug\s+)?metabolizing enzyme|transporter\w*|OATP\w*|BCRP|OCT\w*|OAT\w*)|(?:metabolized|cleared) by\s+(?:CYP\w*|cytochrome|P-glycoprotein|an?\s+enzyme)|substrate of\s+(?:CYP\w*|cytochrome|P-glycoprotein|an?\s+enzyme|transporter\w*|OATP\w*|BCRP)|via inhibition of\s+(?:CYP\w*|cytochrome|P-glycoprotein|an?\s+enzyme)|(?:decreased|reduced|impaired)\s+(?:hepatic\s+)?(?:clearance|metabolism)|(?:increases?|elevates?)\s+(?:the\s+)?(?:exposure|plasma concentrations?|serum concentrations?|AUC)\s+of|protein binding displacement|competitive inhibition)\b/i,
  symptoms_effects: /\b(?:symptom\w*|adverse reaction\w*|side effect\w*|bleeding|hemorrhag\w*|myalgia|myopathy|rhabdomyolysis|pain|weakness|dizziness|nausea|rash|arrhythmia|toxicity|renal failure|acute renal failure|kidney failure)\b/i,
  interaction_type: /\b(?:pharmacokinetic(?:\s+and\s+pharmacodynamic)?(?:\s+drug)?\s+interactions?|pharmacodynamic(?:\s+drug)?\s+interactions?|additive\s+(?:effects?|toxicity|toxicities)|synergistic\s+effects?|antagonistic\s+effects?|competitive\s+(?:interactions?|inhibition))\b/i,
  monitoring: /\b(?:monitor\w*|assess\w*|observ\w*|check\w*|measur\w*|follow[- ]?up|obtain\s+(?:an?\s+)?(?:INR|prothrombin time)|prothrombin time\s+should|determination\s+of\s+(?:prothrombin|INR)|laboratory\s+(?:testing|monitoring)|periodic\s+(?:determinations?|examinations?|monitoring))\b/i,
  recommended_action: /\b(?:avoid\w*|do not use|contraindicat\w*|do not exceed|should not exceed|reduce(?:\s+\w+){0,3}\s+dose|adjust(?:\s+\w+){0,3}\s+dose|limit(?:\s+\w+){0,3}\s+dose|discontinu\w*|withhold\w*|administer\w*|recommend\w*|dosage\s+reduction|dose\s+reduction|alternative\s+(?:therapy|agent|medication))\b/i,
  warning_symptoms: WARNING_SYMPTOM_CUE_PATTERN,
  patient_factors: /\b(?:patient factors?|predispos\w*|risk factors?|elderly|older adults?|(?:renal|hepatic|kidney|liver)\s+(?:impairment|insufficiency|disease|dysfunction|failure)|poor\s+metabolizers?|pregnan\w*|pediatric|children|age\s+(?:over|greater|above))\b/i,
};

const ALL_CATEGORY_PATTERNS: readonly RegExp[] = Object.values(CATEGORY_PATTERNS);

function uniqueRefs(refs: EvidenceRef[]): EvidenceRef[] {
  return [...new Map(refs.map((ref) => [`${ref.sourceName}|${ref.sourceVersion}|${ref.sourceUrl}|${ref.sourceSection}`, ref])).values()];
}

function refForUnit(unit: EvidenceUnit): EvidenceRef {
  return { sourceName: unit.sourceName, sourceVersion: unit.sourceVersion, sourceUrl: unit.sourceUrl, sourceSection: unit.sourceSection };
}

function ensurePeriod(text: string): string {
  const value = text.trim();
  return /[.!?]$/.test(value) ? value : `${value}.`;
}

/**
 * Strip common table/context prefixes and punctuation to compare core clinical claims.
 */
export function normalizeCoreClinicalText(text: string): string {
  return text
    .trim()
    .toLowerCase()
    .replace(/^[^:]{3,60}:\s*/, "")
    .replace(/[.,;:!?]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Check if a candidate symptom/warning statement duplicates the main clinical effect (Q3),
 * taking into account punctuation, whitespace, and context prefixes,
 * while ensuring genuinely distinct clinical manifestations or warning instructions are NOT suppressed.
 */
export function isSubstantiallyDuplicateOfMainEffect(
  candidateText: string,
  mainEffectText: string,
): boolean {
  if (!candidateText || !mainEffectText || mainEffectText === NOT_ESTABLISHED) {
    return false;
  }

  const rawCandidate = candidateText.trim().toLowerCase();
  const rawMain = mainEffectText.trim().toLowerCase();

  // 1. Exact match with or without trailing punctuation
  if (
    rawCandidate === rawMain ||
    rawCandidate.replace(/[.!?]+$/, "") === rawMain.replace(/[.!?]+$/, "")
  ) {
    return true;
  }

  // 2. Normalized core text match (ignoring context prefixes like "Patients taking X: ")
  const normCandidate = normalizeCoreClinicalText(candidateText);
  const normMain = normalizeCoreClinicalText(mainEffectText);

  if (normCandidate === normMain) {
    return true;
  }

  // 3. Preserve distinct warning/reporting cues present in candidate that are NOT in mainEffect
  const hasDistinctWarningCue =
    (WARNING_SYMPTOM_CUE_PATTERN.test(candidateText) ||
      DISTINCT_WARNING_INSTRUCTION_RE.test(candidateText)) &&
    !(WARNING_SYMPTOM_CUE_PATTERN.test(mainEffectText) ||
      DISTINCT_WARNING_INSTRUCTION_RE.test(mainEffectText));

  // Preserve distinct patient-observable physical symptom descriptors present in candidate that are NOT in mainEffect
  const candidateHasDistinctSymptom = SYMPTOM_DESCRIPTORS.some(
    (re) => re.test(candidateText) && !re.test(mainEffectText),
  );

  if (hasDistinctWarningCue || candidateHasDistinctSymptom) {
    return false;
  }

  // 4. Preserve distinct organ/clinical outcomes (e.g. acute renal failure vs myopathy)
  for (const re of OUTCOME_DESCRIPTORS) {
    const inCandidate = re.test(candidateText);
    const inMain = re.test(mainEffectText);
    if (inCandidate && !inMain) {
      return false;
    }
  }

  // A longer statement that merely repeats the same adverse outcome often
  // adds unrelated table rows or other interacting drugs. Keep Q5 focused on
  // a distinct symptom/warning when one exists; otherwise suppress the repeat.
  if (OUTCOME_DESCRIPTORS.some((re) => re.test(candidateText) && re.test(mainEffectText))) {
    return true;
  }

  // 5. Containment check when neither statement introduces distinct symptoms/outcomes
  if (normCandidate.includes(normMain) || normMain.includes(normCandidate)) {
    return true;
  }

  // 6. Token-level overlap similarity for rephrased statements of the exact same outcome
  const candidateWords = normCandidate
    .split(WHITESPACE_RE)
    .filter((w) => w.length > 2 && !DUPLICATE_STOP_WORDS.has(w));
  const mainWords = normMain
    .split(WHITESPACE_RE)
    .filter((w) => w.length > 2 && !DUPLICATE_STOP_WORDS.has(w));

  if (candidateWords.length > 0 && mainWords.length > 0) {
    const intersection = candidateWords.filter((w) => mainWords.includes(w));
    const similarity = intersection.length / Math.max(candidateWords.length, mainWords.length);
    if (similarity >= 0.8) {
      return true;
    }
  }

  return false;
}

export class EvidenceCategoryEngine {
  private readonly directUnits: EvidenceUnit[];
  private readonly drugAName: string;
  private readonly drugBName: string;

  constructor(
    drugAName: string,
    drugBName: string,
    private readonly ddinter: DDInterInteraction | undefined,
    dailyEvidence: DailyMedRecord[],
  ) {
    this.drugAName = drugAName;
    this.drugBName = drugBName;
    this.directUnits = extractUnitsInternal(dailyEvidence, drugAName, drugBName, false).directUnits;
  }

  private answerFromDirect(
    category: Exclude<EvidenceCategory, "interaction" | "severity">,
    excludedAnswer?: string,
  ): CategoryAnswer {
    const pattern = CATEGORY_PATTERNS[category];
    const normalizedExclude = excludedAnswer ? excludedAnswer.trim().toLowerCase() : undefined;

    const best = this.directUnits
      .filter((unit) => {
        if (isTableDump(unit.text) || !pattern.test(unit.text)) return false;
        if (category === "main_effect" &&
          MAIN_EFFECT_PK_RE.test(unit.text) &&
          !MAIN_EFFECT_CLINICAL_RE.test(unit.text)) return false;
        if (category === "main_effect" && MAIN_EFFECT_PATIENT_RE.test(unit.text)) return false;

        // For symptoms_effects: do not copy generic clinical effect statements as symptoms, nor monitoring instructions
        if (category === "symptoms_effects") {
          if (SYMPTOM_MONITOR_PREFIX_RE.test(unit.text)) {
            return false;
          }

          if (SYMPTOM_MEDICINES_TREATED_RE.test(unit.text)) {
            return false;
          }

          // Exclude dosing-restriction rows and prescribing limits from Q5
          // unless they also describe specific patient-facing symptoms.
          const isDosingRestriction =
            SYMPTOM_DOSING_RESTRICTION_RE.test(unit.text) &&
            !SYMPTOM_SPECIFIC_RESTRICTION_EXEMPT_RE.test(unit.text);
          if (isDosingRestriction) {
            return false;
          }

          const isGenericRiskStatement =
            SYMPTOM_GENERIC_RISK_RE.test(unit.text) ||
            SYMPTOM_GENERIC_CAUSE_RE.test(unit.text);
          const hasSpecificSymptomDescriptors =
            SYMPTOM_SPECIFIC_DESC_RE.test(unit.text);

          if (isGenericRiskStatement && !hasSpecificSymptomDescriptors) {
            return false;
          }
        }

        return true;
      })
      .map((unit) => {
        const namesBothInText = textMentionsDrug(unit.text, this.drugAName) && textMentionsDrug(unit.text, this.drugBName);
        const pairContext = unit.context &&
          (textMentionsDrug(unit.context, this.drugAName) || textMentionsDrug(unit.context, this.drugBName))
          ? unit.context
          : undefined;
        const answer = !namesBothInText && pairContext ? `${pairContext}: ${unit.text}` : unit.text;
        return { unit, answer };
      })
      .filter(({ answer }) => {
        const sentenceCount = answer.split(SENTENCE_COUNT_RE).filter(Boolean).length;
        if (answer.length > 600 || sentenceCount > 5) return false;
        if (excludedAnswer) {
          const normAns = ensurePeriod(answer).toLowerCase();
          if (
            normAns === normalizedExclude ||
            normalizedExclude?.includes(normAns) ||
            isSubstantiallyDuplicateOfMainEffect(answer, excludedAnswer)
          ) {
            return false;
          }
        }
        return true;
      })
      .sort((a, b) => a.answer.length - b.answer.length)[0];

    if (!best) return { category, answer: NOT_ESTABLISHED, evidence: [], established: false };
    return { category, answer: ensurePeriod(best.answer), evidence: [refForUnit(best.unit)], established: true };
  }

  private evaluateInteraction(): CategoryAnswer {
    const refs: EvidenceRef[] = [];
    const statements: string[] = [];
    if (this.ddinter) {
      const section =
        this.ddinter.ddinterIdA && this.ddinter.ddinterIdB
          ? `Interaction record ${this.ddinter.ddinterIdA} / ${this.ddinter.ddinterIdB}`
          : "Interaction record";
      statements.push(`Yes, there is an interaction between ${this.drugAName} and ${this.drugBName}.`);
      refs.push({
        sourceName: this.ddinter.sourceName,
        sourceVersion: this.ddinter.sourceVersion,
        sourceUrl: "https://ddinter2.scbdd.com/",
        sourceSection: section,
      });
      return { category: "interaction", answer: statements.join(" "), evidence: uniqueRefs(refs), established: true };
    }

    // When DDInter is absent, evaluate DailyMed direct units
    const nonTableUnits = this.directUnits.filter((candidate) => !isTableDump(candidate.text));

    // 1. Check for supported positive interaction evidence
    const positiveUnit = nonTableUnits.find(
      (candidate) =>
        !NEGATIVE_INTERACTION_PATTERN.test(candidate.text) &&
        (POSITIVE_INTERACTION_CUE_PATTERN.test(candidate.text) ||
          ALL_CATEGORY_PATTERNS.some((re) => re.test(candidate.text))),
    );

    if (positiveUnit) {
      statements.push(`Yes, there is an interaction between ${this.drugAName} and ${this.drugBName}.`);
      refs.push(refForUnit(positiveUnit));
      return { category: "interaction", answer: statements.join(" "), evidence: uniqueRefs(refs), established: true };
    }

    // 2. Check if available evidence explicitly reports NO clinically significant interaction
    const negativeUnit = nonTableUnits.find((candidate) => NEGATIVE_INTERACTION_PATTERN.test(candidate.text));
    if (negativeUnit) {
      return {
        category: "interaction",
        answer: `Available DailyMed evidence indicates that no clinically significant interaction was observed between ${this.drugAName} and ${this.drugBName}.`,
        evidence: [refForUnit(negativeUnit)],
        established: true,
      };
    }

    return { category: "interaction", answer: NOT_ESTABLISHED, evidence: [], established: false };
  }

  private evaluateSeverity(): CategoryAnswer {
    if (this.ddinter && this.ddinter.level !== "Unknown") {
      const section =
        this.ddinter.ddinterIdA && this.ddinter.ddinterIdB
          ? `Interaction record ${this.ddinter.ddinterIdA} / ${this.ddinter.ddinterIdB}`
          : "Interaction record";
      return {
        category: "severity",
        answer: this.ddinter.level,
        evidence: [
          {
            sourceName: this.ddinter.sourceName,
            sourceVersion: this.ddinter.sourceVersion,
            sourceUrl: "https://ddinter2.scbdd.com/",
            sourceSection: section,
          },
        ],
        established: true,
      };
    }
    return { category: "severity", answer: NOT_ESTABLISHED, evidence: [], established: false };
  }

  public evaluateAll(): Record<EvidenceCategory, CategoryAnswer> {
    const mainEffect = this.answerFromDirect("main_effect");
    const mainEffectAnswer = mainEffect.established ? mainEffect.answer : undefined;
    return {
      interaction: this.evaluateInteraction(),
      severity: this.evaluateSeverity(),
      main_effect: mainEffect,
      mechanism: this.answerFromDirect("mechanism"),
      symptoms_effects: this.answerFromDirect("symptoms_effects", mainEffectAnswer),
      warning_symptoms: this.answerFromDirect("warning_symptoms", mainEffectAnswer),
      interaction_type: this.answerFromDirect("interaction_type"),
      monitoring: this.answerFromDirect("monitoring"),
      recommended_action: this.answerFromDirect("recommended_action"),
      patient_factors: this.answerFromDirect("patient_factors"),
    };
  }
}
