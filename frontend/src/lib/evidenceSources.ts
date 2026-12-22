/**
 * AEGIS Clinical Evidence & Sources Consolidation Helper
 *
 * Implements:
 * - Normalized deduplication key based on sourceName, sourceUrl, and sourceSection.
 * - Safe handling of absent URLs and sections.
 * - Merging duplicate records while preserving versions, URLs, sections, and provenance.
 * - Question-to-source associations derived strictly from actual structured evidence.
 * - Distinct preservation of different URLs/sections even when display names match.
 */

import { safeHttpUrl } from "./utils";
import type {
  ClinicalInteractionAnswer,
  ClinicalSource,
  DDInterInteraction,
  InteractionResult,
  PairResult,
} from "../types";

export const NOT_ESTABLISHED = "Not established in the available evidence.";

export type FallbackContext = {
  firstName: string;
  secondName: string;
  hasInteraction: boolean;
  hasSeverity: boolean;
  hasManagement: boolean;
};

export function buildFallbackAnswer(
  key: CanonicalQuestionKey,
  ctx: FallbackContext,
): string {
  switch (key) {
    case "isInteraction":
      return `No confirmed interaction was found in the checked sources for ${ctx.firstName} and ${ctx.secondName}. This does not prove that no interaction exists. Check with a pharmacist or prescriber before changing medications.`;
    case "severity":
      return ctx.hasInteraction
        ? "Severity rating not specified in the checked sources. This does not mean the interaction is mild or safe. Consult a pharmacist or prescriber for clinical risk assessment."
        : "Severity rating is not available because no confirmed interaction classification was found in the checked sources. This does not mean there is no risk.";
    case "mainEffect":
      return ctx.hasSeverity
        ? "The specific clinical effect of this combination was not described in the checked sources. This does not rule out a potential effect. Review the available severity information or consult a pharmacist or prescriber."
        : "The specific clinical effect of this combination was not described in the checked sources. This does not rule out a potential effect. Consult a pharmacist or prescriber for clinical guidance.";
    case "whyItHappens":
      if (ctx.hasSeverity && ctx.hasManagement) {
        return "Mechanism not described in the checked sources. This does not rule out the interaction. Review the available severity and management information.";
      }
      if (ctx.hasSeverity && !ctx.hasManagement) {
        return "Mechanism not described in the checked sources. This does not rule out the interaction. Review the available severity information; management guidance was not found in the checked sources.";
      }
      if (!ctx.hasSeverity && ctx.hasManagement) {
        return "Mechanism not described in the checked sources. This does not rule out the interaction. Review the available management information; severity was not specified in the checked sources.";
      }
      return "Mechanism not described in the checked sources. This does not rule out the interaction. Severity and management guidance were also not found in the checked sources.";
    case "symptomsAndEffects":
      return "Specific symptoms, effects, or warning signs for this pair were not described in the checked sources. This does not mean side effects cannot occur. Seek medical advice if you notice new, worsening, or unexpected symptoms.";
    case "interactionType":
      return "Interaction type not specified in the checked sources. It is unclear whether the interaction affects drug levels (pharmacokinetic), drug effects (pharmacodynamic), or both.";
    case "monitoring":
      return "No pair-specific monitoring instructions were found in the checked sources. This does not mean monitoring is unnecessary. Ask a pharmacist or prescriber whether symptoms, vital signs, or lab tests should be monitored.";
    case "whatToDo":
      return "No pair-specific management instructions were found in the checked sources. Do not start, stop, or change the dose of either medication without consulting your prescriber or pharmacist.";
    case "patientFactors":
      return "No pair-specific patient factors were identified in the checked sources. This does not mean all patients have the same risk. Age, kidney and liver function, existing medical conditions, and other medicines may affect individual risk.";
  }
}

const FALLBACK_ANSWER_PREFIXES: readonly string[] = [
  NOT_ESTABLISHED,
  "No confirmed interaction was found in the checked sources",
  "Active ingredients could not be resolved",
  "No supported interaction evidence was found",
  "Severity rating not specified in the checked sources",
  "Severity rating is not available because no confirmed interaction",
  "The specific clinical effect of this combination was not described in the checked sources",
  "Mechanism not described in the checked sources",
  "Specific symptoms, effects, or warning signs for this pair were not described in the checked sources",
  "Interaction type not specified in the checked sources",
  "No pair-specific monitoring instructions were found in the checked sources",
  "No pair-specific management instructions were found in the checked sources",
  "No pair-specific patient factors were identified in the checked sources",
];

export function isFallbackAnswerText(text?: string | null): boolean {
  const trimmed = (text ?? "").trim();
  if (!trimmed) return true;
  return FALLBACK_ANSWER_PREFIXES.some((prefix) => trimmed.startsWith(prefix));
}

export function isStructuredAnswerEstablished(
  answerItem?: ClinicalInteractionAnswer | null,
): boolean {
  if (!answerItem) return false;
  if (answerItem.isFallback) return false;
  if (answerItem.evidenceScope === "not_reported") return false;
  return !isFallbackAnswerText(answerItem.answer);
}

export type CanonicalQuestionKey =
  | "isInteraction"
  | "severity"
  | "mainEffect"
  | "whyItHappens"
  | "symptomsAndEffects"
  | "interactionType"
  | "monitoring"
  | "whatToDo"
  | "patientFactors";

export type CanonicalQuestionDef = {
  key: CanonicalQuestionKey;
  qNumber: number;
  label: string;
};

export const CANONICAL_QUESTION_DEFS: CanonicalQuestionDef[] = [
  { key: "isInteraction", qNumber: 1, label: "Is there an interaction?" },
  { key: "severity", qNumber: 2, label: "What is the severity?" },
  { key: "mainEffect", qNumber: 3, label: "What is the main clinical effect?" },
  { key: "whyItHappens", qNumber: 4, label: "Why does the interaction happen?" },
  { key: "symptomsAndEffects", qNumber: 5, label: "What symptoms, effects, or warning signs can occur?" },
  { key: "interactionType", qNumber: 6, label: "What type of interaction is it?" },
  { key: "monitoring", qNumber: 7, label: "What should be monitored?" },
  { key: "whatToDo", qNumber: 8, label: "What should the user do?" },
  { key: "patientFactors", qNumber: 9, label: "Does the patient's situation or risk factors affect the interaction?" },
];

export type SupportedQuestionRef = {
  qNumber: number;
  label: string;
};

export type ConsolidatedEvidenceSource = {
  sourceName: string;
  sourceVersion?: string;
  sourceUrl?: string;
  sourceSection?: string;
  supportedQuestions: SupportedQuestionRef[];
};

export type ConsolidateSourcesInput = {
  ddinter?: DDInterInteraction;
  twosides?: InteractionResult;
  clinicalSource?: ClinicalSource;
  structuredAnswers?: NonNullable<PairResult["clinicalExplanation"]>["answers"];
};

export type CanonicalQuestionViewItem = {
  key: CanonicalQuestionKey;
  qNumber: number;
  label: string;
  question: string;
  answer: string;
  tone: "default" | "positive" | "warning" | "critical";
  scope?: "exact_pair" | "drug_class" | "not_reported";
  matchedClassName?: string;
  isFallback?: boolean;
};

function isDuplicateOfMainEffect(symptomText: string, mainText: string): boolean {
  const s = symptomText.trim().toLowerCase().replace(/[.,;:!?]+$/, "");
  const m = mainText.trim().toLowerCase().replace(/[.,;:!?]+$/, "");
  if (s === m) return true;
  const sCore = s
    .replace(/^[^:]{3,60}:\s*/, "")
    .replace(/[.,;:!?]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  const mCore = m
    .replace(/^[^:]{3,60}:\s*/, "")
    .replace(/[.,;:!?]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (sCore === mCore) return true;

  const hasDistinctInfo =
    /\b(?:report\w*|seek medical|call (?:your )?(?:doctor|physician)|warning signs?|warning symptoms?|watch for|instruct patients?|unexplained|pain|tenderness|weakness|cramps|dark urine|rash|nausea|vomiting|diarrhea|bruising|hematuria|melena|headache|fatigue)\b/i.test(
      symptomText,
    );
  if (!hasDistinctInfo && (sCore.includes(mCore) || mCore.includes(sCore))) {
    return true;
  }
  return false;
}

/**
 * Builds the exact canonical nine user-facing interaction questions (Q1–Q9)
 * in mandated order, with Q5 combining symptoms/effects/warning signs and
 * no onset, drug-level-change, or per-question source fields.
 */
export function buildCanonicalNineQuestions(params: {
  ddinter?: DDInterInteraction;
  twosides?: InteractionResult;
  clinicalExplanation?: PairResult["clinicalExplanation"];
  firstName: string;
  secondName: string;
  isUnmapped?: boolean;
  isIngredientPairSelected?: boolean;
}): CanonicalQuestionViewItem[] {
  const {
    ddinter,
    twosides,
    clinicalExplanation,
    firstName,
    secondName,
    isUnmapped = false,
    isIngredientPairSelected = false,
  } = params;
  void isIngredientPairSelected;
  const structuredAnswers = clinicalExplanation?.answers;

  const isLegacyTextEstablished = (val?: string | null) =>
    Boolean(val && !isFallbackAnswerText(val));

  const hasInteractionEvidence = structuredAnswers?.isInteraction
    ? isStructuredAnswerEstablished(structuredAnswers.isInteraction)
    : Boolean(ddinter);

  const hasSeverityEvidence = structuredAnswers?.severity
    ? isStructuredAnswerEstablished(structuredAnswers.severity)
    : Boolean(ddinter?.level && ddinter.level !== "Unknown");

  const hasMonitoringEvidence = isStructuredAnswerEstablished(structuredAnswers?.monitoring);
  const hasWhatToDoEvidence = structuredAnswers?.whatToDo
    ? isStructuredAnswerEstablished(structuredAnswers.whatToDo)
    : isLegacyTextEstablished(clinicalExplanation?.recommendedAction);

  const fallbackCtx: FallbackContext = {
    firstName,
    secondName,
    hasInteraction: hasInteractionEvidence,
    hasSeverity: hasSeverityEvidence,
    hasManagement: hasMonitoringEvidence || hasWhatToDoEvidence,
  };

  const resolveField = (
    key: CanonicalQuestionKey,
    structured?: ClinicalInteractionAnswer,
    legacyText?: string,
  ): {
    answer: string;
    established: boolean;
    scope: "exact_pair" | "drug_class" | "not_reported";
    matchedClassName?: string;
  } => {
    if (structured && isStructuredAnswerEstablished(structured)) {
      return {
        answer: structured.answer!.trim(),
        established: true,
        scope:
          structured.evidenceScope === "drug_class"
            ? "drug_class"
            : "exact_pair",
        matchedClassName: structured.matchedClassName,
      };
    }
    if (!structured && isLegacyTextEstablished(legacyText)) {
      return {
        answer: legacyText!.trim(),
        established: true,
        scope: "exact_pair",
      };
    }
    return {
      answer: buildFallbackAnswer(key, fallbackCtx),
      established: false,
      scope: "not_reported",
    };
  };

  const q1Field = structuredAnswers?.isInteraction && isStructuredAnswerEstablished(structuredAnswers.isInteraction)
    ? {
        answer: structuredAnswers.isInteraction.answer!.trim(),
        established: true,
        scope: (structuredAnswers.isInteraction.evidenceScope === "drug_class" ? "drug_class" : "exact_pair") as "exact_pair" | "drug_class" | "not_reported",
        matchedClassName: structuredAnswers.isInteraction.matchedClassName,
      }
    : isUnmapped
      ? {
          answer:
            "Active ingredients could not be resolved for one or both medications from indexed RxNorm data. Interaction screening cannot be completed without mapped active ingredients. This does not establish that no interaction exists.",
          established: false,
          scope: "not_reported" as const,
        }
      : hasInteractionEvidence && ddinter
        ? {
            answer: `Yes, there is an interaction between ${firstName} and ${secondName}.`,
            established: true,
            scope: "exact_pair" as const,
          }
        : {
            answer: buildFallbackAnswer("isInteraction", fallbackCtx),
            established: false,
            scope: "not_reported" as const,
          };

  const q2Field = structuredAnswers?.severity && isStructuredAnswerEstablished(structuredAnswers.severity)
    ? {
        answer: structuredAnswers.severity.answer!.trim(),
        established: true,
        scope: "exact_pair" as const,
        matchedClassName: structuredAnswers.severity.matchedClassName,
      }
    : ddinter?.level && ddinter.level !== "Unknown"
      ? {
          answer: `The interaction is classified as ${ddinter.level} by DDInter.`,
          established: true,
          scope: "exact_pair" as const,
        }
      : ddinter?.level === "Unknown" && twosides
        ? {
            answer:
              "DDInter lists the severity as Unknown, and TWOSIDES does not provide a clinical severity classification. This does not mean the interaction is mild or safe.",
            established: false,
            scope: "not_reported" as const,
          }
        : twosides
          ? {
              answer:
                "A TWOSIDES pharmacovigilance signal is present, but TWOSIDES does not provide a clinical severity classification. This does not mean the interaction is mild or safe.",
              established: false,
              scope: "not_reported" as const,
            }
          : {
              answer: buildFallbackAnswer("severity", fallbackCtx),
              established: false,
              scope: "not_reported" as const,
            };

  const q3Field = resolveField("mainEffect", structuredAnswers?.mainEffect, clinicalExplanation?.whatMayHappen);
  const q4Field = resolveField("whyItHappens", structuredAnswers?.whyItHappens, clinicalExplanation?.whyItMatters);
  let q5Field = resolveField(
    "symptomsAndEffects",
    structuredAnswers?.symptomsAndEffects,
    clinicalExplanation?.whatToWatchFor?.length
      ? clinicalExplanation.whatToWatchFor.join(" ")
      : undefined,
  );
  if (
    q5Field.established &&
    q3Field.established &&
    (q5Field.answer.toLowerCase() === q3Field.answer.toLowerCase() ||
      isDuplicateOfMainEffect(q5Field.answer, q3Field.answer))
  ) {
    q5Field = {
      answer: buildFallbackAnswer("symptomsAndEffects", fallbackCtx),
      established: false,
      scope: "not_reported",
    };
  }
  const q6Field = resolveField("interactionType", structuredAnswers?.interactionType);
  const q7Field = resolveField("monitoring", structuredAnswers?.monitoring);
  const q8Field = resolveField("whatToDo", structuredAnswers?.whatToDo, clinicalExplanation?.recommendedAction);
  const q9Field = resolveField("patientFactors", structuredAnswers?.patientFactors);

  const fieldByKey: Record<
    CanonicalQuestionKey,
    {
      field: {
        answer: string;
        established: boolean;
        scope: "exact_pair" | "drug_class" | "not_reported";
        matchedClassName?: string;
      };
      tone: CanonicalQuestionViewItem["tone"];
    }
  > = {
    isInteraction: {
      field: q1Field,
      tone: q1Field.established ? "warning" : "default",
    },
    severity: {
      field: q2Field,
      tone: !q2Field.established
        ? "default"
        : ddinter?.level?.toLowerCase() === "major"
          ? "critical"
          : ddinter?.level?.toLowerCase() === "moderate"
            ? "warning"
            : "default",
    },
    mainEffect: { field: q3Field, tone: "default" },
    whyItHappens: { field: q4Field, tone: "default" },
    symptomsAndEffects: {
      field: q5Field,
      tone: q5Field.established ? "warning" : "default",
    },
    interactionType: { field: q6Field, tone: "default" },
    monitoring: { field: q7Field, tone: "default" },
    whatToDo: {
      field: q8Field,
      tone: q8Field.established ? "warning" : "default",
    },
    patientFactors: { field: q9Field, tone: "default" },
  };

  return CANONICAL_QUESTION_DEFS.map((def) => {
    const entry = fieldByKey[def.key];
    return {
      key: def.key,
      qNumber: def.qNumber,
      label: def.label,
      question: `${def.qNumber}. ${def.label}`,
      answer: entry.field.answer,
      tone: entry.tone,
      scope: entry.field.scope,
      ...(entry.field.matchedClassName ? { matchedClassName: entry.field.matchedClassName } : {}),
      isFallback: !entry.field.established,
    };
  });
}

/**
 * Normalizes sourceName, sourceUrl, and sourceSection into a consistent deduplication key.
 * Trims whitespace, lowercases values, removes trailing slashes on URLs, and normalizes section punctuation.
 */
export function normalizeSourceKey(
  sourceName?: string | null,
  sourceUrl?: string | null,
  sourceSection?: string | null,
): string {
  const normName = (sourceName ?? "").trim().toLowerCase();
  const normUrl = (sourceUrl ?? "")
    .trim()
    .toLowerCase()
    .replace(/\/+$/, "");
  const normSection = (sourceSection ?? "")
    .toLowerCase()
    .replace(/[()]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  return `${normName}|${normUrl}|${normSection}`;
}

/**
 * Aggregates and consolidates evidence sources across structured answers, DDInter,
 * TWOSIDES, and top-level clinical metadata.
 *
 * Rules:
 * 1. Question associations are derived ONLY from structured evidence explicitly attached to Q1–Q9.
 * 2. Unverified relationships (e.g. global clinicalSource, TWOSIDES) do not invent question associations.
 * 3. Sources with different URLs or sections remain distinct records even if display names match.
 * 4. Duplicate sources with matching normalized keys are merged without discarding useful metadata.
 */
export function consolidateSources({
  ddinter,
  twosides,
  clinicalSource,
  structuredAnswers,
}: ConsolidateSourcesInput): ConsolidatedEvidenceSource[] {
  const sourcesMap = new Map<
    string,
    {
      sourceName: string;
      sourceVersion?: string;
      sourceUrl?: string;
      sourceSection?: string;
      questionsMap: Map<number, SupportedQuestionRef>;
    }
  >();

  function addOrMerge(
    source: {
      sourceName?: string;
      sourceVersion?: string;
      sourceUrl?: string;
      sourceSection?: string;
    },
    question?: SupportedQuestionRef,
  ) {
    if (!source || !source.sourceName || !source.sourceName.trim()) {
      return;
    }

    const safeUrl = safeHttpUrl(source.sourceUrl);
    const key = normalizeSourceKey(
      source.sourceName,
      safeUrl,
      source.sourceSection,
    );

    let existing = sourcesMap.get(key);
    if (!existing) {
      existing = {
        sourceName: source.sourceName.trim(),
        sourceVersion: source.sourceVersion?.trim() || undefined,
        sourceUrl: safeUrl,
        sourceSection: source.sourceSection?.trim() || undefined,
        questionsMap: new Map(),
      };
      sourcesMap.set(key, existing);
    } else {
      // Merge metadata without discarding useful values
      if (!existing.sourceVersion && source.sourceVersion?.trim()) {
        existing.sourceVersion = source.sourceVersion.trim();
      }
      if (!existing.sourceUrl && safeUrl) {
        existing.sourceUrl = safeUrl;
      }
      if (!existing.sourceSection && source.sourceSection?.trim()) {
        existing.sourceSection = source.sourceSection.trim();
      }
    }

    if (question) {
      existing.questionsMap.set(question.qNumber, question);
    }
  }

  // 1. First, process structured evidence directly attached to canonical questions
  if (structuredAnswers) {
    for (const qDef of CANONICAL_QUESTION_DEFS) {
      const answerItem = structuredAnswers[qDef.key] as ClinicalInteractionAnswer | undefined;
      // Derive association ONLY if real structured evidence is attached (never for fallback answers)
      if (
        answerItem &&
        isStructuredAnswerEstablished(answerItem) &&
        Array.isArray(answerItem.evidence) &&
        answerItem.evidence.length > 0
      ) {
        for (const ref of answerItem.evidence) {
          if (ref && ref.sourceName) {
            addOrMerge(ref, {
              qNumber: qDef.qNumber,
              label: qDef.label,
            });
          }
        }
      }
    }
  }

  // 2. Add DDInter curated interaction evidence (merges with any DDInter evidence already attached to Q1/Q2)
  if (ddinter) {
    const section =
      ddinter.ddinterIdA && ddinter.ddinterIdB
        ? `Interaction record ${ddinter.ddinterIdA} / ${ddinter.ddinterIdB}`
        : "Interaction record";
    addOrMerge({
      sourceName: ddinter.sourceName,
      sourceVersion: ddinter.sourceVersion,
      sourceUrl: "https://ddinter2.scbdd.com/",
      sourceSection: section,
    });
  }

  // 3. Add TWOSIDES post-marketing surveillance registry (independent evidence, no Q1-Q9 association)
  if (twosides) {
    const section =
      typeof twosides.eventCount === "number"
        ? `Post-Marketing Adverse Event Signal (${twosides.eventCount.toLocaleString()} reports)`
        : "Post-Marketing Adverse Event Signal";
    addOrMerge({
      sourceName: twosides.sourceName,
      sourceVersion: twosides.sourceVersion,
      sourceUrl: "https://tatonettilab.org/resources/nsides/",
      sourceSection: section,
    });
  }

  // 4. Add top-level clinicalSource if present (merges if already present from structured answers;
  // if not in structured evidence, it is included without question associations, never guessed)
  if (clinicalSource) {
    addOrMerge({
      sourceName: clinicalSource.sourceName,
      sourceVersion: clinicalSource.sourceVersion,
      sourceUrl: clinicalSource.sourceUrl,
      sourceSection: clinicalSource.sourceSection,
    });
  }

  return [...sourcesMap.values()].map((item) => ({
    sourceName: item.sourceName,
    sourceVersion: item.sourceVersion,
    sourceUrl: item.sourceUrl,
    sourceSection: item.sourceSection,
    supportedQuestions: [...item.questionsMap.values()].sort(
      (a, b) => a.qNumber - b.qNumber,
    ),
  }));
}
