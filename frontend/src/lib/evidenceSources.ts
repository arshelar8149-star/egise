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
      // Derive association only if structured evidence is attached and answer is established
      if (
        answerItem &&
        answerItem.answer &&
        answerItem.answer.trim() !== NOT_ESTABLISHED &&
        Array.isArray(answerItem.evidence)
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
