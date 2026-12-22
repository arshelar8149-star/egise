import { parseRxNormConcept } from "./rxNormParser";
import {
  buildPairResultLookupMap,
  generateUniquePairs,
  lookupPairResult,
} from "./utils";
import { isFallbackAnswerText } from "./evidenceSources";
import type {
  AnalysisResponse,
  CreateHistoryPayload,
  HistoryMedicationItem,
  HistoryPairSeverity,
  HistoryRecord,
  HistorySeverity,
  HistorySeverityCounts,
  HistorySummaryPair,
  Medication,
} from "../types";

/**
 * Constructs a lightweight, privacy-conscious history record payload from
 * an in-memory interaction analysis result.
 *
 * Excludes heavy DailyMed label sections, full evidence trees, and sensitive data.
 */
export function buildHistoryPayload(
  selectedMedications: Medication[],
  analysisData: AnalysisResponse,
): CreateHistoryPayload {
  // 1. Clean medication metadata (only preserve actual existing properties)
  const medications: HistoryMedicationItem[] = selectedMedications.map((m) => {
    const item: HistoryMedicationItem = {
      rxNormCui: String(m.rxNormCui || "").trim(),
      name: String(m.name || "").trim(),
    };
    if (m.rxAui && m.rxAui.trim()) {
      item.rxAui = m.rxAui.trim();
    }
    if (m.canonicalRxNormCui && m.canonicalRxNormCui.trim()) {
      item.canonicalRxNormCui = m.canonicalRxNormCui.trim();
    }
    if (m.identifierNamespace) {
      item.identifierNamespace = m.identifierNamespace;
    }
    if (m.conceptType) {
      item.conceptType = m.conceptType;
    }
    if (m.selectedBrand && m.selectedBrand.trim()) {
      item.selectedBrand = m.selectedBrand.trim();
    }
    if (Array.isArray(m.brandNames) && m.brandNames.length > 0) {
      item.brandNames = m.brandNames;
    }
    if (m.sbdRxNormCui && m.sbdRxNormCui.trim()) {
      item.sbdRxNormCui = m.sbdRxNormCui.trim();
    }
    if (m.sbdRxAui && m.sbdRxAui.trim()) {
      item.sbdRxAui = m.sbdRxAui.trim();
    }
    if (m.scdRxNormCui && m.scdRxNormCui.trim()) {
      item.scdRxNormCui = m.scdRxNormCui.trim();
    }
    if (m.genericName && m.genericName.trim()) {
      item.genericName = m.genericName.trim();
    }
    if (m.dosageForm && m.dosageForm.trim()) {
      item.dosageForm = m.dosageForm.trim();
    }
    return item;
  });

  // 2. Generate unique pairs evaluated
  const pairs = generateUniquePairs(selectedMedications);
  const pairCount = pairs.length;

  let major = 0;
  let moderate = 0;
  let minor = 0;
  let unknown = 0;
  let none = 0;

  const summaryPairs: HistorySummaryPair[] = [];
  const pairResultLookup = buildPairResultLookupMap(
    analysisData.pairResults ?? [],
  );

  for (const pair of pairs) {
    const pairResult = lookupPairResult(
      pairResultLookup,
      pair.first,
      pair.second,
    );

    const ddinterLevel = pairResult?.ddinterInteraction?.level;
    const twosides = pairResult?.interaction;

    let summarySeverity: HistoryPairSeverity = "None";

    if (ddinterLevel === "Major") {
      major++;
      summarySeverity = "Major";
    } else if (ddinterLevel === "Moderate") {
      moderate++;
      summarySeverity = "Moderate";
    } else if (ddinterLevel === "Minor") {
      minor++;
      summarySeverity = "Minor";
    } else if (ddinterLevel === "Unknown") {
      unknown++;
      summarySeverity = "Unknown";
    } else if (twosides) {
      // Pharmacovigilance association signal without classified DDInter record
      unknown++;
      summarySeverity = "PV Signal";
    } else {
      none++;
      summarySeverity = "None";
    }

    // Extract compact mechanism snippet ONLY when real evidence exists (never fallback text)
    let mechanismSnippet: string | undefined = undefined;
    const mainAnswer = pairResult?.clinicalExplanation?.answers?.mainEffect;
    const whyAnswer = pairResult?.clinicalExplanation?.answers?.whyItHappens;
    const rawSnippet =
      (mainAnswer && !mainAnswer.isFallback && mainAnswer.evidenceScope !== "not_reported"
        ? mainAnswer.answer
        : undefined) ||
      (whyAnswer && !whyAnswer.isFallback && whyAnswer.evidenceScope !== "not_reported"
        ? whyAnswer.answer
        : undefined) ||
      (!mainAnswer && !whyAnswer
        ? pairResult?.clinicalExplanation?.whatMayHappen
        : undefined);

    if (
      typeof rawSnippet === "string" &&
      !isFallbackAnswerText(rawSnippet)
    ) {
      const trimmed = rawSnippet.trim();
      mechanismSnippet =
        trimmed.length > 250 ? `${trimmed.slice(0, 247)}...` : trimmed;
    } else if (twosides && !ddinterLevel) {
      mechanismSnippet = `Post-marketing adverse event reporting signal (TWOSIDES: ${twosides.eventCount} events, PRR ${twosides.maxPrr.toFixed(1)}). Statistical association; does not establish causation or clinical interaction.`;
    }

    const summaryItem: HistorySummaryPair = {
      drugA: pair.first.name,
      drugB: pair.second.name,
      severity: summarySeverity,
    };

    if (mechanismSnippet) {
      summaryItem.mechanismSnippet = mechanismSnippet;
    }

    summaryPairs.push(summaryItem);
  }

  // 3. Determine highest severity
  let highestSeverity: HistorySeverity = "None";
  if (major > 0) {
    highestSeverity = "Major";
  } else if (moderate > 0) {
    highestSeverity = "Moderate";
  } else if (minor > 0) {
    highestSeverity = "Minor";
  } else if (unknown > 0) {
    highestSeverity = "Unknown";
  } else {
    highestSeverity = "None";
  }

  const severityCounts: HistorySeverityCounts = {
    major,
    moderate,
    minor,
    unknown,
    none,
  };

  return {
    medications,
    pairCount,
    highestSeverity,
    severityCounts,
    summaryPairs,
  };
}

/**
 * Maps a saved history medication item into the complete Medication structure
 * expected by the active Polypharmacy Analyzer Tray and interaction checking workflow.
 */
export function mapHistoryMedicationToMedication(
  item: HistoryMedicationItem,
): Medication {
  const cleanGenericProductName =
    item.name.replace(/\s*\[([^\]]+)\]\s*$/, "").trim() || item.name;
  const parsed = parseRxNormConcept(cleanGenericProductName);
  const bracketBrand = item.name.match(/\s*\[([^\]]+)\]\s*$/)?.[1]?.trim();
  const selectedBrand = item.selectedBrand?.trim() || bracketBrand || undefined;
  const conceptType =
    item.conceptType ?? (selectedBrand ? "SBD" : undefined);
  const identifierNamespace = item.identifierNamespace ?? "unknown";

  return {
    name: cleanGenericProductName,
    genericName: item.genericName,
    classification:
      conceptType === "SBD" ? "RxNorm Branded Drug" : "RxNorm Clinical Drug",
    rxNormCui: item.rxNormCui,
    rxAui: item.rxAui,
    canonicalRxNormCui: item.canonicalRxNormCui,
    identifierNamespace,
    identifierSource: "history_record",
    conceptType,
    selectedBrand,
    brandNames: item.brandNames,
    sbdRxNormCui: item.sbdRxNormCui,
    sbdRxAui: item.sbdRxAui,
    scdRxNormCui: item.scdRxNormCui,
    selectionKey: `${conceptType ?? ""}:${identifierNamespace}:${item.rxNormCui}:${selectedBrand ?? ""}`,
    dosageForm: item.dosageForm || parsed.dosageForm,
    dosageFormCategory: parsed.dosageFormCategory,
    route: parsed.route,
    strength: parsed.strength,
  };
}

/**
 * Determines a clinical display severity for interaction history card headers.
 *
 * Derives "PV Signal" when a record contains pharmacovigilance safety signals
 * and contains zero Major, Moderate, or Minor classified interactions.
 * Preserves the confirmed clinical severity (Major/Moderate/Minor) when classified
 * interactions exist.
 *
 * Does NOT modify persisted database records or the backend schema.
 */
export function getHistoryRecordDisplaySeverity(
  record: Pick<HistoryRecord, "highestSeverity"> & {
    severityCounts?: Partial<HistorySeverityCounts>;
    summaryPairs?: Array<{ severity?: string }>;
  },
): HistoryPairSeverity {
  const highest = record.highestSeverity;

  // 1. If confirmed classified interactions exist, preserve the clinical severity
  if (highest === "Major" || highest === "Moderate" || highest === "Minor") {
    return highest;
  }

  const hasClassifiedCounts =
    (record.severityCounts?.major ?? 0) > 0 ||
    (record.severityCounts?.moderate ?? 0) > 0 ||
    (record.severityCounts?.minor ?? 0) > 0;

  if (hasClassifiedCounts) {
    if ((record.severityCounts?.major ?? 0) > 0) return "Major";
    if ((record.severityCounts?.moderate ?? 0) > 0) return "Moderate";
    if ((record.severityCounts?.minor ?? 0) > 0) return "Minor";
  }

  // 2. Derive "PV Signal" when PV safety signals exist without classified interactions
  const hasPvSignal =
    Array.isArray(record.summaryPairs) &&
    record.summaryPairs.some((p) => p.severity === "PV Signal");

  if (hasPvSignal) {
    return "PV Signal";
  }

  // 3. True unclassified/unknown
  if (highest === "Unknown") {
    return "Unknown";
  }

  return "None";
}

export type HistorySeverityBreakdown = {
  classifiedCount: number;
  pvCount: number;
  unclassifiedCount: number;
  hasDistinctPvCounts: boolean;
};

/**
 * Accurately analyzes aggregate severity counts for interaction history cards.
 *
 * When summaryPairs is available, precisely partitions PV signals from true unclassified pairs.
 * When summaryPairs is absent (legacy records), honestly flags that distinct counts are unavailable.
 */
export function getHistorySeverityBreakdown(
  record: {
    severityCounts?: Partial<HistorySeverityCounts>;
    summaryPairs?: Array<{ severity?: string }>;
  },
): HistorySeverityBreakdown {
  const major = record.severityCounts?.major ?? 0;
  const moderate = record.severityCounts?.moderate ?? 0;
  const minor = record.severityCounts?.minor ?? 0;
  const totalUnknown = record.severityCounts?.unknown ?? 0;
  const classifiedCount = major + moderate + minor;

  if (Array.isArray(record.summaryPairs) && record.summaryPairs.length > 0) {
    let pvCount = 0;
    let unclassifiedCount = 0;
    for (const pair of record.summaryPairs) {
      if (pair.severity === "PV Signal") {
        pvCount++;
      } else if (pair.severity === "Unknown") {
        unclassifiedCount++;
      }
    }
    return {
      classifiedCount,
      pvCount,
      unclassifiedCount,
      hasDistinctPvCounts: true,
    };
  }

  return {
    classifiedCount,
    pvCount: 0,
    unclassifiedCount: totalUnknown,
    hasDistinctPvCounts: false,
  };
}
