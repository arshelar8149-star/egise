import { createHash } from "node:crypto";
import type { DDInterInteraction } from "../models/ddinterInteraction.js";
import { isCombinationDailyMedLabel } from "./dailymedService.js";
import {
  buildClassMatchTerms,
  findMatchingClassTerm,
  type ClassMatchTerm,
  type RxClassEntry,
} from "./evidenceClassMatcher.js";
import {
  NOT_ESTABLISHED,
  type CategoryAnswer,
  type DailyMedRecord,
  type EvidenceCategory,
  type EvidenceRef,
  type EvidenceScope,
  type EvidenceUnit,
} from "./evidenceCategoryTypes.js";

export type EvidenceEngineOptions = {
  aliasesA?: string[];
  aliasesB?: string[];
  drugAClasses?: RxClassEntry[];
  drugBClasses?: RxClassEntry[];
};

const NORMALIZE_SALT_RE = /\b(?:hydrochloride|sodium|potassium|calcium|fumarate|maleate|succinate|tartrate|mesylate|hcl)\b/g;
const WHITESPACE_RE = /\s+/g;

const DECIMAL_RE = /(\d+)\.(\d+)/g;
const EG_RE = /\b(e\.g\.)/gi;
const IE_RE = /\b(i\.e\.)/gi;
const VS_RE = /\b(vs\.)/gi;
const APPROX_RE = /\b(approx\.)/gi;
const RESTORE_EG_RE = /___EG___/g;
const RESTORE_IE_RE = /___IE___/g;
const RESTORE_VS_RE = /___VS___/g;
const RESTORE_APPROX_RE = /___APPROX___/g;
const BLOCK_LABEL_RE = /\s+(?=(?:Clinical Impact:|Intervention:|Examples:|Table\s+\d+:?|Treatment\s+Group\b|No\.\s+of\s+Events\b))/gi;
const BLOCK_CONTEXT_RE = /\s+(?=(?:(?:In\s+(?:patients|for\s+patients)|Patients|For\s+patients)\s+taking|Concomitant\s+use|Coadministration\s+with)\b)/g;
const BLOCK_DOSING_ROW_RE = /(?<=\b(?:daily|once daily|per day))\s+(?=(?:[A-Za-z][A-Za-z/-]*(?:\s+[A-Za-z][A-Za-z/-]*){0,3})\s+(?:Do not exceed|Avoid|Contraindicated|Reduce|Limit)\b)/gi;
const BLOCK_JUICE_RE = /(?<=\b(?:daily|once daily|per day)\s*\)\*?|\bgrapefruit juice\*?)\s+(?=[A-Z][a-z]+\s+[a-z])/g;
const BLOCK_SPLIT_RE = /(?:[\r\n]+|\s*[•·▪]\s*)/;
const SENTENCE_BOUNDARY_RE = /(?<=[.!?])\s*(?=[A-Z0-9])/;
const RESTORE_DECIMAL_RE = /___DECIMAL___/g;
const CONTEXT_PREFIX_RE = /^(?:In\s+)?(?:Patients taking|For patients taking|Concomitant use|Coadministration with)\b/i;
const INDEPENDENT_DRUG_SUBJECT_RE = /^(?:Combination therapy with|Concomitant use of|Coadministration of|Grapefruit juice\b|Bile acid sequestrants\b|Monitor\b|Consider\b|Avoid\b|Simvastatin may be used\b)/i;
const CONTEXT_HAS_RECOMMENDATION_RE = /\b(?:do not exceed|should not exceed|reduce(?:\s+\w+){0,3}\s+dose|limit(?:\s+\w+){0,3}\s+dose|avoid|contraindicated|may be used|increases?\s+(?:the\s+)?(?:risk|exposure|concentration)|is\s+not\s+recommended)\b/i;
const HEADLESS_FRAGMENT_RE = /^(?:not\s+(?:take|use|exceed|discontinue)|and\s+discontinue|or\s+discontinue)\b/i;
const INTERACTION_TABLE_SECTION_RE = /^7\.\d+\s+/i;
const OMNIBUS_INTERACTION_TITLE_RE = /^7\.\d+\s+(?:drug[\/ ]?(?:drug\s+)?interactions?|general\s+information|clinically\s+(?:important|significant)\s+drug\s+interactions?|effects?\s+of\s+other\s+drugs?|other\s+drugs?)\s*$/i;
const MIXED_MULTI_ROW_TABLE_RE = /\b(?:Clinical Impact:|Intervention:|Examples:)/i;
const HAS_TABLE_RE = /\bTable\s+\d+\b/i;
const HAS_STRUCTURED_DRUG_LIST_RE = /(?::\s*[a-z][a-z\s/-]{2,}(?:,\s*[a-z][a-z\s/-]{2,}){2,}|\bconcentrations?\s+(?:increased|decreased)\b|\bleading\s+to\s+(?:worsening|increased|decreased|loss\s+of)\b)/i;
const GROUP_FOLLOWUP_LEAD_RE = /^(?:when\s+these\s+(?:medications?|drugs?|agents?)|these\s+(?:medications?|drugs?|agents?)|because\s+(?:[\w-]+\s+){0,4}risk|close(?:ly)?\s+monitor|monitor\s+(?:patients|the|blood|inr|serum|digoxin))/i;
const SINGLE_TOPIC_LEAD_CUE_RE = /\b(?:risk|increas\w*|decreas\w*|inhibit\w*|induc\w*|monitor\w*|avoid\w*|prolong\w*|potentiat\w*|contraindicat\w*|concomitant\w*|coadministrat\w*)\b/i;
const TABLE_POINTER_INTRO_RE = /(?:\b(?:are|is)\s+(?:presented|shown|listed|summarized|provided|given)(?:\s+below)?\s+in\.?$|\bexamples?\s+of\s+drugs?\b[^.]{0,100}\b(?:presented|shown|listed|summarized|provided|below)\b|\b(?:presented|shown|listed|summarized)\s+below\s*:?$|\bsee\s+table\s+\d+\b[^.]{0,20}\.?$)/i;
const STRICT_INTERACTION_SECTION_RE = /^(?:7(?:\.|\b)|2\.5\b)/i;
const CLASS_MATCH_SECTION_RE = /^(?:7(?:\.|\b)|2\.5\b|5(?:\.|\b)|boxed|warning)/i;
const CLASS_INTERACTION_CONTEXT_RE = /\b(?:concomitant\w*|coadministrat\w*|co-administ\w*|drug\s+interactions?|used\s+(?:with|together)|combined\s+(?:use|with)|in\s+combination\s+with|when\s+(?:used|taken|given|administered)\s+with|other\s+[a-z][a-z\s-]{2,30}\s+drugs?|adding|co-therapy|concurrent\w*|interact\w*\s+with)\b/i;
const PHARMACOKINETIC_TABLE_SECTION_RE = /^12\.3\b|\bpharmacokinetics?\b/i;
const MONOTHERAPY_COMPARISON_RE = /\b(?:than\s+in\s+(?:the\s+)?group\s+receiving\s+[\w\s-]{1,40}\s+alone|compared\s+with\s+[\w\s-]{1,40}\s+alone)\b/i;
const COMBINED_THERAPY_RE = /\b(?:plus|combined|combination|concomitant|coadminist\w*|co-administ\w*|together)\b/i;
const META_PATIENT_FACTOR_RE = /\b(?:depend(?:ing|s)?|based)\s+on\b[^.;]{0,60}\bpatient\s+factors?\b/i;
const SPECIFIC_PATIENT_FACTOR_RE = /\b(?:predispos\w*|risk\s+factors?|elderly|older\s+adults?|(?:renal|hepatic|kidney|liver)\s+(?:impairment|insufficiency|disease|dysfunction|failure)|poor\s+metabolizers?|pregnan\w*|pediatric|children|age\s+(?:over|greater|above|\d+))\b/i;
const COUNSELING_SECTION_RE = /\bpatient\s+counseling\b/i;
const COUNSELING_ADVISE_STEM_RE = /\badvise\s+patients\s+to\s*:/i;
const INLINE_REF_PREFIX_RE = /^\s*\d+(?:\.\d+)*\s+(?=\[\s*see\b)/i;
const KNOWN_XML_TAG_RE = /<\/?(?:table|thead|tbody|tfoot|tr|td|th|row|entry|content|paragraph|list|item|caption|footnote|renderMultiMedia|linkHtml|sup|sub|br)\b[^>]*>/gi;
const ALPHA_RE = /[a-z]/i;
const SENTENCE_COUNT_RE = /(?<=[.!?])\s+/;

const TABLE_DUMP_PRIMARY_RE = /\b(?:Interacting Agents Prescribing Recommendations|Geometric Mean Ratio|No Effect\s*=\s*1|Coadministered Drug or Grapefruit Juice)\b/i;
const TABLE_DUMP_LABEL_RE = /\b(?:Clinical Impact|Intervention|Examples):/gi;
const CLINICAL_TRIAL_TABLE_RE =
  /(?:\bNo\.\s+of\s+Events\b|\bCI\s*=\s*confidence\s+interval\b|\bND\s*=\s*not\s+determined\b|\b(?:Rate|Hazard|Odds)\s+Ratio\s*\(\s*95%\s*CI\s*\)|\(ND\)\s*(?:\d|ND)|\bTreatment\s+Group\b[\s\S]{0,160}\b(?:Ratio|p[\s-]*value|N\s*=)|\b\d+(?:\.\d+)?\s+\d+(?:\.\d+)?\s+\d+(?:\.\d+)?\b[\s\S]{0,100}\b(?:rate\s+ratio|hazard\s+ratio|odds\s+ratio|p[\s-]*value|bleeding|events?|endpoints?|reinfarction|CI|ND)\b|\b(?:bleeding|events?|endpoints?|reinfarction|mortality|stroke)\b[\s\S]{0,40}\b\d+(?:\.\d+)?\s+\d+(?:\.\d+)?\s+\d+(?:\.\d+)?\b|\|[^|\n]{0,60}\|[^|\n]{0,60}\||<(?:table|thead|tbody|tfoot|tr|td|th|row|entry)\b)/i;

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
  /\bminor\s+bleeding\b/i,
  /\bmajor\s+bleeding\b/i,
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
  /** Populated only for non-mixed single-topic Section 7.x subsections. */
  normalizedInteractionTableText?: string;
};

type PreparedDailyMedRecord = {
  normalizedIngredientName: string;
  isCombinationLabel: boolean;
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
    const isSingleTopicSec7 =
      INTERACTION_TABLE_SECTION_RE.test(section.title.trim()) &&
      !OMNIBUS_INTERACTION_TITLE_RE.test(section.title.trim()) &&
      !MIXED_MULTI_ROW_TABLE_RE.test(section.text ?? "") &&
      (HAS_TABLE_RE.test(section.text ?? "") ||
        HAS_STRUCTURED_DRUG_LIST_RE.test(section.text ?? ""));
    preparedSections.push({
      title: section.title,
      normalizedTitle: normalizeDrugName(section.title),
      statements: preparedStatements,
      normalizedInteractionTableText: isSingleTopicSec7
        ? normalizeDrugName(section.text)
        : undefined,
    });
  }

  const prepared: PreparedDailyMedRecord = {
    normalizedIngredientName: normalizeDrugName(record.ingredientName),
    isCombinationLabel: isCombinationDailyMedLabel(
      record.labelTitle ?? "",
      record.ingredientName ?? "",
    ),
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
    // Remove leading SPL cross-reference numbers specifically tied to an inline "[see ...]"
    // node (e.g. "7 [see Drug Interactions ()] Not take..."), without stripping genuine
    // leading clinical counts such as "5 Patients experienced...".
    .replace(INLINE_REF_PREFIX_RE, "")
    .replace(/^\s*Table\s+\d+\s+in\s+(?=[A-Z])/i, "")
    .replace(/\[\s*see\b[^\]]*\]/gi, " ")
    .replace(/\[\s*see\s*,?\s*and\s*\]/gi, " ")
    .replace(/\[\s*\]/g, " ")
    .replace(/\[seeand\]/gi, " ")
    .replace(/\s*\[?\s*see\.?$/i, " ")
    .replace(KNOWN_XML_TAG_RE, " ")
    // Drop inline SPL cross-reference labels that the XML text extractor can
    // flatten into the surrounding sentence as if they were clinical prose.
    .replace(/\b(?:Warnings?\s+and\s+Precautions|Drug\s+Interactions|Clinical\s+Pharmacology|Dosage\s+and\s+Administration)\s*\(\s*\d+(?:\.\d+)?\s*\)/gi, " ")
    .replace(/^\s*(?:Intervention|Clinical Impact|Examples):\s*(?:\d+(?:\.\d+)?\s+)?/i, "")
    // Strip dangling dotted SPL subsection numbers (e.g. "2.5 In patients...")
    // without removing valid leading clinical counts (e.g. "5 Patients experienced...").
    .replace(/^\s*\d+\.\d+(?:\.\d+)*\s+(?=[A-Z][a-z])/i, "")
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
  sectionTitle: string,
): Array<{ text: string; context?: string }> {
  const sectionHasAdviseStem =
    COUNSELING_SECTION_RE.test(sectionTitle) && COUNSELING_ADVISE_STEM_RE.test(rawText);

  const protectedText = rawText
    .replace(DECIMAL_RE, "$1___DECIMAL___$2")
    .replace(EG_RE, "___EG___")
    .replace(IE_RE, "___IE___")
    .replace(VS_RE, "___VS___")
    .replace(APPROX_RE, "___APPROX___");

  const blocks = protectedText
    .replace(BLOCK_LABEL_RE, "\n")
    .replace(BLOCK_CONTEXT_RE, "\n")
    .replace(BLOCK_DOSING_ROW_RE, "\n")
    .replace(BLOCK_JUICE_RE, "\n")
    .split(BLOCK_SPLIT_RE);

  const statements: Array<{ text: string; context?: string }> = [];
  for (const block of blocks) {
    // Reset row/table context at every independent block boundary so context
    // never bleeds across table rows, section labels, or unrelated drugs.
    let context: string | undefined;
    let contextConsumed = false;
    const sentences = block.trim().split(SENTENCE_BOUNDARY_RE);
    for (const rawSentence of sentences) {
      const restored = rawSentence
        .replace(RESTORE_DECIMAL_RE, ".")
        .replace(RESTORE_EG_RE, "e.g.")
        .replace(RESTORE_IE_RE, "i.e.")
        .replace(RESTORE_VS_RE, "vs.")
        .replace(RESTORE_APPROX_RE, "approx.");
      // Preserve raw table/XML dump signal so isTableDump() still rejects
      // flattened XML tables after tag cleanup.
      if (CLINICAL_TRIAL_TABLE_RE.test(restored)) {
        context = undefined;
        contextConsumed = false;
        continue;
      }
      let text = cleanClinicalText(restored);
      if (!text) continue;

      // Restore the section's explicit "Advise patients to:" stem on Patient Counseling
      // items separated from their table heading (e.g. "7 [see Drug Interactions ()] Not take...").
      // Never triggers when the section lacks an explicit "Advise patients to:" stem.
      if (sectionHasAdviseStem && HEADLESS_FRAGMENT_RE.test(text)) {
        text = `Advise patients to ${text.charAt(0).toLowerCase()}${text.slice(1)}`;
      }

      if (CONTEXT_PREFIX_RE.test(text) && text.length <= 180) {
        if (CONTEXT_HAS_RECOMMENDATION_RE.test(text)) {
          // Self-contained row (e.g., "In patients taking X, do not exceed 20 mg.")
          context = undefined;
          contextConsumed = false;
          if (text.length >= 10 && ALPHA_RE.test(text)) {
            statements.push({ text, context: undefined });
          }
          continue;
        }
        // Heading-only context applies strictly to its paired recommendation sentence.
        context = text;
        contextConsumed = false;
        if (text.length >= 10 && ALPHA_RE.test(text)) {
          statements.push({ text, context: undefined });
        }
        continue;
      }

      if (INDEPENDENT_DRUG_SUBJECT_RE.test(text) || contextConsumed) {
        context = undefined;
        contextConsumed = false;
      }

      if (text.length >= 10 && ALPHA_RE.test(text)) {
        statements.push({ text, context });
        if (context && CONTEXT_HAS_RECOMMENDATION_RE.test(text)) {
          contextConsumed = true;
        }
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
    CLINICAL_TRIAL_TABLE_RE.test(text) ||
    (text.length > 900 && (text.match(TABLE_DUMP_LABEL_RE) ?? []).length > 1);
}

function compileMatchers(names: readonly string[]): CompiledDrugMatcher[] {
  const seen = new Set<string>();
  const out: CompiledDrugMatcher[] = [];
  for (const name of names) {
    const matcher = getCompiledDrugMatcher(name);
    if (matcher && !seen.has(matcher.normalizedName)) {
      seen.add(matcher.normalizedName);
      out.push(matcher);
    }
  }
  return out;
}

function normalizedTextMatchesAny(
  normalizedText: string,
  matchers: readonly CompiledDrugMatcher[],
): CompiledDrugMatcher | undefined {
  if (!normalizedText || matchers.length === 0) return undefined;
  for (const m of matchers) {
    if (normalizedTextMatchesDrug(normalizedText, m)) {
      return m;
    }
  }
  return undefined;
}

function extractUnitsInternal(
  dailyEvidence: DailyMedRecord[],
  drugAName: string,
  drugBName: string,
  includeAllUnits: boolean,
  options: EvidenceEngineOptions = {},
): { directUnits: EvidenceUnit[]; classUnits: EvidenceUnit[]; allUnits: EvidenceUnit[] } {
  const allUnits: EvidenceUnit[] = [];
  const directUnits: EvidenceUnit[] = [];
  const classUnits: EvidenceUnit[] = [];

  const matchersA = compileMatchers([drugAName, ...(options.aliasesA ?? [])]);
  const matchersB = compileMatchers([drugBName, ...(options.aliasesB ?? [])]);
  const classTermsA = buildClassMatchTerms(options.drugAClasses);
  const classTermsB = buildClassMatchTerms(options.drugBClasses);

  for (const record of dailyEvidence) {
    const prepared = getPreparedDailyMedRecord(record);
    const ownIsA = Boolean(normalizedTextMatchesAny(prepared.normalizedIngredientName, matchersA));
    const ownIsB = Boolean(normalizedTextMatchesAny(prepared.normalizedIngredientName, matchersB));
    if (!ownIsA && !ownIsB) continue;

    const ownMatchers = ownIsA ? matchersA : matchersB;
    const otherMatchers = ownIsA ? matchersB : matchersA;
    const otherDisplayName = ownIsA ? drugBName : drugAName;
    const otherClassTerms: readonly ClassMatchTerm[] = ownIsA ? classTermsB : classTermsA;

    for (const section of prepared.sections) {
      const secTitleTrim = section.title.trim();

      // Combo-label partner isolation guard (general, zero hardcoded drug names):
      // In a multi-ingredient label (e.g. "Glipizide and Metformin" or "Dapagliflozin and Metformin"),
      // skip 12.3 PK tables or sections titled solely after a different ingredient unless a statement
      // explicitly names BOTH selected ingredients.
      const isPartnerNamedComboSection =
        prepared.isCombinationLabel &&
        !CLASS_MATCH_SECTION_RE.test(secTitleTrim) &&
        PHARMACOKINETIC_TABLE_SECTION_RE.test(secTitleTrim);
      const isOtherIngredientOnlyHeading =
        prepared.isCombinationLabel &&
        ((/^[A-Za-z][A-Za-z\s-]{2,40}$/.test(secTitleTrim) &&
          !normalizedTextMatchesAny(section.normalizedTitle, ownMatchers) &&
          !normalizedTextMatchesAny(section.normalizedTitle, otherMatchers) &&
          !/^(?:warnings?|precautions?|contraindications?|adverse reactions?|boxed warning|overdosage|description|indications|dosage|clinical|references|how supplied|storage|patient)/i.test(secTitleTrim)) ||
          (/\b(?:interactions?\s+with|drug\s+interactions?\s+with)\s+([a-z][a-z\s-]{2,40})/i.test(secTitleTrim) &&
            !normalizedTextMatchesAny(section.normalizedTitle, ownMatchers) &&
            !normalizedTextMatchesAny(section.normalizedTitle, otherMatchers)));

      const sectionNamesOther = Boolean(normalizedTextMatchesAny(section.normalizedTitle, otherMatchers));
      const sectionClassHit =
        !sectionNamesOther && CLASS_MATCH_SECTION_RE.test(secTitleTrim)
          ? findMatchingClassTerm(section.normalizedTitle, otherClassTerms)
          : undefined;

      // Single-topic Section 7.x table lead-sentence matching (general across all drugs):
      // When a 7.x subsection is NOT a mixed multi-effect table (no Clinical Impact/Intervention/Examples)
      // and explicitly lists the other drug by exact name/alias OR verified NLM RxClass term,
      // pair its own lead clinical statement with the exact matched scope.
      const isSingleTopicSec7 = Boolean(section.normalizedInteractionTableText);
      const sec7ExactHit = isSingleTopicSec7
        ? normalizedTextMatchesAny(section.normalizedInteractionTableText!, otherMatchers)
        : undefined;
      const sec7ClassHit =
        isSingleTopicSec7 && !sec7ExactHit
          ? findMatchingClassTerm(section.normalizedInteractionTableText!, otherClassTerms)
          : undefined;

      let statementIdx = 0;
      for (const statement of section.statements) {
        const currentStatementIdx = statementIdx++;
        const directOwn = Boolean(
          sectionNamesOther || normalizedTextMatchesAny(statement.normalizedText, ownMatchers),
        );
        const directOtherHit =
          sectionNamesOther ||
          Boolean(normalizedTextMatchesAny(statement.normalizedText, otherMatchers)) ||
          Boolean(
            statement.normalizedContext &&
              normalizedTextMatchesAny(statement.normalizedContext, otherMatchers),
          );

        if (isPartnerNamedComboSection || isOtherIngredientOnlyHeading) {
          const namesBothExplicitly =
            Boolean(normalizedTextMatchesAny(statement.normalizedText, ownMatchers)) &&
            Boolean(normalizedTextMatchesAny(statement.normalizedText, otherMatchers));
          if (!namesBothExplicitly) {
            if (includeAllUnits) {
              allUnits.push({
                sourceName: prepared.sourceName,
                sourceVersion: prepared.sourceVersion,
                sourceUrl: prepared.sourceUrl,
                sourceSection: section.title,
                text: statement.text,
                context: statement.context,
                mentionsOtherDrug: false,
                mentionsOwnDrug: directOwn,
              });
            }
            continue;
          }
        }

        const isCleanLeadSentence =
          isSingleTopicSec7 &&
          (currentStatementIdx < 3 || GROUP_FOLLOWUP_LEAD_RE.test(statement.text)) &&
          !isTableDump(statement.text) &&
          !TABLE_POINTER_INTRO_RE.test(statement.text) &&
          !isPureDrugListLine(statement.text) &&
          statement.text.length >= 20 &&
          statement.text.length <= 550 &&
          SINGLE_TOPIC_LEAD_CUE_RE.test(statement.text);

        const sec7ExactLeadMatch =
          !directOtherHit && Boolean(sec7ExactHit) && isCleanLeadSentence;
        const sec7ClassLeadMatch =
          !directOtherHit && !sec7ExactLeadMatch && Boolean(sec7ClassHit) && isCleanLeadSentence;

        const isExactPair = directOtherHit || sec7ExactLeadMatch;

        // Class-level direct statement match:
        // - In 7.x / 2.5 (explicit Drug Interactions sections), verified class terms are eligible directly.
        // - In 5.x / Boxed / Warnings sections, require explicit interaction context (e.g. concomitant use,
        //   coadministration, concurrent use) so therapeutic-treatment mentions (e.g. "corticosteroid therapy
        //   may be necessary to treat hyperthyroidism") never masquerade as drug interactions.
        const inClassSection = CLASS_MATCH_SECTION_RE.test(secTitleTrim);
        const inStrictInteractionSection = STRICT_INTERACTION_SECTION_RE.test(secTitleTrim);
        const hasClassInteractionContext =
          inStrictInteractionSection ||
          CLASS_INTERACTION_CONTEXT_RE.test(statement.text) ||
          CLASS_INTERACTION_CONTEXT_RE.test(section.title) ||
          Boolean(statement.context && CLASS_INTERACTION_CONTEXT_RE.test(statement.context));
        const statementClassHit =
          !isExactPair && !sec7ClassLeadMatch && inClassSection && hasClassInteractionContext
            ? (sectionClassHit ??
              findMatchingClassTerm(statement.normalizedText, otherClassTerms) ??
              (statement.normalizedContext
                ? findMatchingClassTerm(statement.normalizedContext, otherClassTerms)
                : undefined))
            : undefined;

        const isClassMatch = !isExactPair && (sec7ClassLeadMatch || Boolean(statementClassHit));
        const activeClassHit = sec7ClassLeadMatch ? sec7ClassHit : statementClassHit;

        if (!isExactPair && !isClassMatch && !includeAllUnits) {
          continue;
        }

        const effectiveContext = sec7ExactLeadMatch
          ? `${secTitleTrim.replace(/^7\.\d+\s+/, "")} (lists ${otherDisplayName})`
          : sec7ClassLeadMatch && activeClassHit
            ? `${secTitleTrim.replace(/^7\.\d+\s+/, "")} (class match: ${activeClassHit.displayClassName})`
            : isClassMatch && activeClassHit && !statement.context
              ? `Class match via NLM RxClass (${activeClassHit.displayClassName})`
              : statement.context;

        const unit: EvidenceUnit = {
          sourceName: prepared.sourceName,
          sourceVersion: prepared.sourceVersion,
          sourceUrl: prepared.sourceUrl,
          sourceSection: section.title,
          text: statement.text,
          context: effectiveContext,
          mentionsOtherDrug: isExactPair,
          mentionsOwnDrug: directOwn,
          evidenceScope: isExactPair ? "exact_pair" : isClassMatch ? "drug_class" : undefined,
          matchedClassName: activeClassHit?.displayClassName,
          matchedClassType: activeClassHit?.classType,
        };
        if (includeAllUnits) {
          allUnits.push(unit);
        }
        if (isExactPair) {
          directUnits.push(unit);
        } else if (isClassMatch) {
          classUnits.push(unit);
        }
      }
    }
  }

  return { directUnits, classUnits, allUnits };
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
  main_effect: /\b(?:risk of|leads? to|causes?|results? in|potentiat\w*|contraindicat\w*|increas\w*\s+[\w-]+(?:\s+[\w-]+){0,8}\s+risk|decreas\w*\s+[\w-]+(?:\s+[\w-]+){0,8}\s+risk|bleeding\s+risk\s+is\s+increased|less\s+effect\s+on|diminish\w*\s+(?:the\s+)?(?:effect|activity|efficacy)|reduc\w*\s+(?:the\s+)?(?:effect|activity|efficacy|antiplatelet|glycemic|hypoglycemic|anticoagulant|antihypertensive)|worsening\s+[\w-]+\s+control|loss\s+of\s+[\w-]+\s+control|attenuat\w*|concentrations?\s+(?:decreased|increased)|serum\s+levels?\s+(?:decreased|increased))\b/i,
  mechanism: /\b(?:inhibit\w*(?:\s+\w+){0,2}\s+(?:(?:of|by)\s+)?(?:the\s+)?(?:CYP\w*|cytochrome|P-glycoprotein|(?:drug\s+)?metabolizing enzyme|transporter\w*|OATP\w*|BCRP|OCT\w*|OAT\w*)|induc\w*(?:\s+\w+){0,2}\s+(?:(?:of|by)\s+)?(?:the\s+)?(?:CYP\w*|cytochrome|P-glycoprotein|(?:drug\s+)?metabolizing enzyme|transporter\w*|OATP\w*|BCRP|OCT\w*|OAT\w*)|(?:metabolized|cleared) by\s+(?:CYP\w*|cytochrome|P-glycoprotein|an?\s+enzyme)|substrate of\s+(?:CYP\w*|cytochrome|P-glycoprotein|an?\s+enzyme|transporter\w*|OATP\w*|BCRP)|via inhibition of\s+(?:CYP\w*|cytochrome|P-glycoprotein|an?\s+enzyme)|(?:decreased|reduced|impaired)\s+(?:hepatic\s+|renal\s+)?(?:clearance|metabolism)|(?:increased|elevated)\s+renal\s+clearance|renal\s+tubular\s+secretion|enzyme\s+(?:inhibition|induction)|CYP[0-9A-Z]+\s+(?:inhibitor|inducer|substrate|mediated)|P-?gp\s+(?:inhibitor|inducer|substrate)|(?:increases?|elevates?)\s+(?:the\s+)?(?:exposure|plasma concentrations?|serum concentrations?|AUC)\s+of|protein binding displacement|plasma\s+protein\s+binding|competitive inhibition|impaired\s+hemostasis|clotting\s+factor\s+synthesis|vitamin\s+K\s+antagonis\w*|altered\s+(?:absorption|metabolism|excretion)|compete\w*\s+for)\b/i,
  symptoms_effects: /\b(?:symptom\w*|adverse reaction\w*|side effect\w*|bleeding|hemorrhag\w*|myalgia|myopathy|rhabdomyolysis|pain|weakness|dizziness|nausea|rash|arrhythmia|toxicity|renal failure|acute renal failure|kidney failure|hypoglycemi\w*|hyperglycemi\w*|hyperkalemi\w*|lactic acidosis|hypotension|bradycardi\w*|sedation)\b/i,
  interaction_type: /\b(?:pharmacokinetic(?:\s+and\s+pharmacodynamic)?(?:\s+drug)?\s+interactions?|pharmacodynamic(?:\s+drug)?\s+interactions?|metabolic\s+drug\s+interactions?|CYP-?mediated|enzyme[- ]mediated|transporter[- ]mediated|additive\s+(?:effects?|toxicity|toxicities)|synergistic\s+effects?|antagonistic\s+effects?|competitive\s+(?:interactions?|inhibition))\b/i,
  monitoring: /\b(?:monitor\w*|assess\w*|observ\w*|check\w*|measur\w*|follow[- ]?up|obtain\s+(?:an?\s+)?(?:INR|prothrombin time)|prothrombin time\s+should|determination\s+of\s+(?:prothrombin|INR)|blood\s+glucose\s+(?:should\s+be\s+)?monitored|laboratory\s+(?:testing|monitoring)|periodic\s+(?:determinations?|examinations?|monitoring)|close(?:ly)?\s+(?:clinical\s+)?monitoring)\b/i,
  recommended_action: /\b(?:avoid\w*|do not use|contraindicat\w*|do not exceed|should not exceed|reduce(?:\s+\w+){0,3}\s+dose|adjust(?:\s+\w+){0,3}\s+dose|limit(?:\s+\w+){0,3}\s+dose|discontinu\w*|withhold\w*|administer\w*|recommend\w*|dosage\s+(?:reduction|adjustment)|dose\s+(?:reduction|adjustment)|may\s+require\s+(?:a\s+)?dose|separate\s+(?:administration|dosing)|space\s+dosing|consider\s+(?:an?\s+)?alternative|switch\s+to|alternative\s+(?:therapy|agent|medication))\b/i,
  warning_symptoms: WARNING_SYMPTOM_CUE_PATTERN,
  patient_factors: /\b(?:patient factors?|predispos\w*|risk factors?|elderly|older adults?|(?:renal|hepatic|kidney|liver)\s+(?:impairment|insufficiency|disease|dysfunction|failure)|poor\s+metabolizers?|pregnan\w*|pediatric|children|age\s+(?:over|greater|above))\b/i,
};

const ALL_CATEGORY_PATTERNS: readonly RegExp[] = Object.values(CATEGORY_PATTERNS);

function uniqueRefs(refs: EvidenceRef[]): EvidenceRef[] {
  return [...new Map(refs.map((ref) => [`${ref.sourceName}|${ref.sourceVersion}|${ref.sourceUrl}|${ref.sourceSection}`, ref])).values()];
}

function refForUnit(unit: EvidenceUnit): EvidenceRef {
  return {
    sourceName: unit.sourceName,
    sourceVersion: unit.sourceVersion,
    sourceUrl: unit.sourceUrl,
    sourceSection: unit.sourceSection,
    ...(unit.evidenceScope ? { evidenceScope: unit.evidenceScope } : {}),
    ...(unit.matchedClassName ? { matchedClassName: unit.matchedClassName } : {}),
  };
}

function isPureDrugListLine(text: string): boolean {
  const commaCount = (text.match(/,/g) ?? []).length;
  if (commaCount < 4) return false;
  return !/\b(?:may|can|will|should|must|increases?|decreases?|causes?|leads?|results?|monitor|avoid|reduce|limit|adjust|risk|reported|observed|associated|recommended|contraindicated|inhibits?|induces?|advise|instruct|discontinue|stop|consult|notify|tell|call|seek|report|take|check|measure|watch|contact|warn|inform|do\s+not|except)\b/i.test(text);
}

function getSectionAuthorityRank(
  category: Exclude<EvidenceCategory, "interaction" | "severity">,
  title: string,
): number {
  const clean = title.trim();
  switch (category) {
    case "mechanism":
      if (/^7(?:\.|\b)/i.test(clean)) return 0;
      if (/^12\.(?:1|3)\b|^12\b/i.test(clean)) return 1;
      if (/^(?:5(?:\.|\b)|boxed|warning)/i.test(clean)) return 2;
      return 3;
    case "interaction_type":
      if (/^7(?:\.|\b)/i.test(clean)) return 0;
      if (/^12(?:\.|\b)/i.test(clean)) return 1;
      return 2;
    case "monitoring":
      if (/^(?:7(?:\.|\b)|2\.5\b)/i.test(clean)) return 0;
      if (/^(?:5(?:\.|\b)|boxed|warning)/i.test(clean)) return 1;
      if (/^17(?:\.|\b)/i.test(clean)) return 2;
      return 3;
    case "recommended_action":
      if (/^(?:7(?:\.|\b)|5(?:\.|\b)|17(?:\.|\b)|2\.5\b|boxed|warning)/i.test(clean)) return 0;
      return 1;
    case "patient_factors":
      if (/^(?:7(?:\.|\b)|5(?:\.|\b)|boxed|warning)/i.test(clean)) return 0;
      if (/^8(?:\.|\b)/i.test(clean)) return 1;
      return 2;
    case "main_effect":
      if (/^7(?:\.|\b)/i.test(clean)) return 0;
      if (/^(?:boxed|warning|5(?:\.|\b))/i.test(clean)) return 1;
      if (/^14(?:\.|\b)/i.test(clean)) return 2;
      return 3;
    case "symptoms_effects":
    case "warning_symptoms":
      if (/^(?:7(?:\.|\b)|17(?:\.|\b)|5(?:\.|\b)|boxed|warning)/i.test(clean)) return 0;
      if (/^14(?:\.|\b)/i.test(clean)) return 1;
      return 2;
  }
}

function completenessScore(len: number): number {
  // Prefer crisp, complete clinical prose (60–420 chars) over terse fragments (<45 chars)
  // or very long run-ons (>500 chars), while breaking ties by conciseness.
  if (len >= 60 && len <= 420) return 0;
  if (len > 420 && len <= 650) return 1;
  if (len >= 40 && len < 60) return 2;
  return 3;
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
  private readonly classUnits: EvidenceUnit[];
  private readonly drugAName: string;
  private readonly drugBName: string;

  constructor(
    drugAName: string,
    drugBName: string,
    private readonly ddinter: DDInterInteraction | undefined,
    dailyEvidence: DailyMedRecord[],
    options: EvidenceEngineOptions = {},
  ) {
    this.drugAName = drugAName;
    this.drugBName = drugBName;
    const extracted = extractUnitsInternal(dailyEvidence, drugAName, drugBName, false, options);
    this.directUnits = extracted.directUnits;
    this.classUnits = extracted.classUnits;
  }

  private selectBestFromUnits(
    units: EvidenceUnit[],
    category: Exclude<EvidenceCategory, "interaction" | "severity">,
    scope: EvidenceScope,
    excludedAnswer?: string,
  ): CategoryAnswer {
    const pattern = CATEGORY_PATTERNS[category];
    const normalizedExclude = excludedAnswer ? excludedAnswer.trim().toLowerCase() : undefined;

    const best = units
      .filter((unit) => {
        if (
          isTableDump(unit.text) ||
          TABLE_POINTER_INTRO_RE.test(unit.text) ||
          isPureDrugListLine(unit.text) ||
          !pattern.test(unit.text)
        ) return false;
        if (category === "main_effect" &&
          MAIN_EFFECT_PK_RE.test(unit.text) &&
          !MAIN_EFFECT_CLINICAL_RE.test(unit.text)) return false;
        if (category === "main_effect" && MAIN_EFFECT_PATIENT_RE.test(unit.text)) return false;

        if (category === "recommended_action" && HEADLESS_FRAGMENT_RE.test(unit.text)) {
          return false;
        }

        // Reject meta-references like "depending on ... patient factors" that do not
        // identify an actual patient risk factor modifying the interaction.
        if (
          category === "patient_factors" &&
          META_PATIENT_FACTOR_RE.test(unit.text) &&
          !SPECIFIC_PATIENT_FACTOR_RE.test(unit.text)
        ) {
          return false;
        }

        // For symptoms_effects / warning_symptoms: exclude monotherapy-vs-monotherapy
        // comparisons (e.g. "warfarin ... than in the group receiving aspirin alone").
        if (
          (category === "symptoms_effects" || category === "warning_symptoms") &&
          MONOTHERAPY_COMPARISON_RE.test(unit.text) &&
          !COMBINED_THERAPY_RE.test(unit.text)
        ) {
          return false;
        }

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
        const pairContext =
          unit.evidenceScope === "drug_class"
            ? unit.context
            : unit.context &&
                (textMentionsDrug(unit.context, this.drugAName) ||
                  textMentionsDrug(unit.context, this.drugBName) ||
                  /\blists\s+/i.test(unit.context))
              ? unit.context
              : undefined;
        const answer = !namesBothInText && pairContext ? `${pairContext}: ${unit.text}` : unit.text;
        return { unit, answer };
      })
      .filter(({ answer }) => {
        const sentenceCount = answer.split(SENTENCE_COUNT_RE).filter(Boolean).length;
        if (answer.length > 900 || sentenceCount > 6) return false;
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
      .sort((a, b) => {
        const aRank = getSectionAuthorityRank(category, a.unit.sourceSection);
        const bRank = getSectionAuthorityRank(category, b.unit.sourceSection);
        if (aRank !== bRank) return aRank - bRank;
        const aComp = completenessScore(a.answer.length);
        const bComp = completenessScore(b.answer.length);
        if (aComp !== bComp) return aComp - bComp;
        return a.answer.length - b.answer.length;
      })[0];

    if (!best) {
      return {
        category,
        answer: NOT_ESTABLISHED,
        evidence: [],
        established: false,
        evidenceScope: "not_reported",
      };
    }
    return {
      category,
      answer: ensurePeriod(best.answer),
      evidence: [refForUnit(best.unit)],
      established: true,
      evidenceScope: scope,
      matchedClassName: best.unit.matchedClassName,
    };
  }

  private answerFromDirect(
    category: Exclude<EvidenceCategory, "interaction" | "severity">,
    excludedAnswer?: string,
  ): CategoryAnswer {
    // Tier 1: Exact drug-pair evidence (name / alias / single-topic 7.x exact list)
    const exact = this.selectBestFromUnits(this.directUnits, category, "exact_pair", excludedAnswer);
    if (exact.established) {
      return exact;
    }
    // Tier 2: Verified NLM RxClass drug-class evidence inside interaction sections (7.x / 2.5 / 5.x)
    if (this.classUnits.length > 0) {
      const byClass = this.selectBestFromUnits(this.classUnits, category, "drug_class", excludedAnswer);
      if (byClass.established) {
        return byClass;
      }
    }
    return {
      category,
      answer: NOT_ESTABLISHED,
      evidence: [],
      established: false,
      evidenceScope: "not_reported",
    };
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
      return {
        category: "interaction",
        answer: statements.join(" "),
        evidence: uniqueRefs(refs),
        established: true,
        evidenceScope: "exact_pair",
      };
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
      return {
        category: "interaction",
        answer: statements.join(" "),
        evidence: uniqueRefs(refs),
        established: true,
        evidenceScope: "exact_pair",
      };
    }

    // 2. Check if available evidence explicitly reports NO clinically significant interaction
    const negativeUnit = nonTableUnits.find((candidate) => NEGATIVE_INTERACTION_PATTERN.test(candidate.text));
    if (negativeUnit) {
      return {
        category: "interaction",
        answer: `Available DailyMed evidence indicates that no clinically significant interaction was observed between ${this.drugAName} and ${this.drugBName}.`,
        evidence: [refForUnit(negativeUnit)],
        established: true,
        evidenceScope: "exact_pair",
      };
    }

    return {
      category: "interaction",
      answer: NOT_ESTABLISHED,
      evidence: [],
      established: false,
      evidenceScope: "not_reported",
    };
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
            evidenceScope: "exact_pair",
          },
        ],
        established: true,
        evidenceScope: "exact_pair",
      };
    }
    return {
      category: "severity",
      answer: NOT_ESTABLISHED,
      evidence: [],
      established: false,
      evidenceScope: "not_reported",
    };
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
