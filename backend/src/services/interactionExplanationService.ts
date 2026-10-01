import type { DDInterInteraction } from "../models/ddinterInteraction.js";
import {
  ALL_EVIDENCE_CATEGORIES,
  CATEGORY_TO_ANSWER_KEY,
  NOT_ESTABLISHED,
  type AnswerKey,
  type CategoryAnswer,
  type DailyMedRecord,
  type EvidenceCategory,
  type EvidenceRef,
} from "./evidenceCategoryTypes.js";
import { EvidenceCategoryEngine } from "./evidenceCategoryEngine.js";

export type { DailyMedRecord, EvidenceRef, AnswerKey, EvidenceCategory };
export { NOT_ESTABLISHED };

function uniqueRefs(refs: EvidenceRef[]): EvidenceRef[] {
  return [
    ...new Map(
      refs.map((ref) => [
        `${ref.sourceName}|${ref.sourceVersion}|${ref.sourceUrl}|${ref.sourceSection}`,
        ref,
      ]),
    ).values(),
  ];
}

/**
 * Reusable Evidence-Category based clinical interaction explanation synthesizer.
 *
 * Evaluates the 12 clinical evidence categories and maps each category
 * directly to the corresponding structured question (Q1–Q12).
 */
export function buildInteractionExplanation(
  firstIngredientRxNormCui: string,
  secondIngredientRxNormCui: string,
  ddinter: DDInterInteraction | undefined,
  dailyEvidence: DailyMedRecord[],
  resolvedIngredientNames: Map<string, string> = new Map(),
) {
  // 1. Resolve drug names for the pair
  const nameById = new Map<string, string>();

  for (const [cui, name] of resolvedIngredientNames) {
    nameById.set(cui, name);
  }

  for (const record of dailyEvidence) {
    nameById.set(record.ingredientRxNormCui, record.ingredientName);
  }

  const firstName =
    nameById.get(firstIngredientRxNormCui) ||
    ddinter?.drugA ||
    firstIngredientRxNormCui;
  const secondName =
    nameById.get(secondIngredientRxNormCui) ||
    ddinter?.drugB ||
    secondIngredientRxNormCui;

  // 2. Evaluate all 12 evidence categories using EvidenceCategoryEngine
  const engine = new EvidenceCategoryEngine(
    firstName,
    secondName,
    ddinter,
    dailyEvidence,
  );

  const categoryFindings: Record<EvidenceCategory, CategoryAnswer> =
    engine.evaluateAll();

  // 3. Map categories to Q1–Q12 structured answers
  const answers: Record<
    AnswerKey,
    {
      answer: string;
      evidenceSource?: string;
      evidence: EvidenceRef[];
    }
  > = {
    isInteraction: formatAnswer(categoryFindings.interaction),
    severity: formatAnswer(categoryFindings.severity),
    mainEffect: formatAnswer(categoryFindings.main_effect),
    whyItHappens: formatAnswer(categoryFindings.mechanism),
    symptomsAndEffects: formatAnswer(categoryFindings.symptoms_effects),
    onset: formatAnswer(categoryFindings.onset),
    interactionType: formatAnswer(categoryFindings.interaction_type),
    drugLevelEffect: formatAnswer(categoryFindings.drug_level_effect),
    monitoring: formatAnswer(categoryFindings.monitoring),
    whatToDo: formatAnswer(categoryFindings.recommended_action),
    warningSymptoms: formatAnswer(categoryFindings.warning_symptoms),
    patientFactors: formatAnswer(categoryFindings.patient_factors),
  };

  // 4. Trace all cited evidence sources
  const allRefs = uniqueRefs(
    Object.values(answers).flatMap((ans) => ans.evidence),
  );

  const evidenceSources = allRefs.map(
    (ref) => `${ref.sourceName} ${ref.sourceVersion} — ${ref.sourceSection}`,
  );

  const primaryRef = allRefs[0]
    ? {
        ...allRefs[0],
        retrievedAt: new Date(),
      }
    : undefined;

  // 5. Populate legacy top-level fields for full backward compatibility
  const whatMayHappen = answers.mainEffect.answer;
  const whyItMatters = answers.whyItHappens.answer;

  const whatToWatchFor =
    answers.warningSymptoms.answer !== NOT_ESTABLISHED
      ? [answers.warningSymptoms.answer]
      : answers.symptomsAndEffects.answer !== NOT_ESTABLISHED
        ? [answers.symptomsAndEffects.answer]
        : [];

  const recommendedAction = answers.whatToDo.answer;

  return {
    firstIngredientRxNormCui,
    secondIngredientRxNormCui,

    answers,

    clinicalSource: primaryRef,
    evidenceSources,

    whatMayHappen,
    whyItMatters,
    whatToWatchFor,
    recommendedAction,
  };
}

function formatAnswer(finding: CategoryAnswer): {
  answer: string;
  evidenceSource?: string;
  evidence: EvidenceRef[];
} {
  const uniqueEv = uniqueRefs(finding.evidence);

  const evidenceSource =
    uniqueEv
      .map((ref) => `${ref.sourceName}, ${ref.sourceSection}`)
      .join("; ") || undefined;

  return {
    answer: finding.answer,
    evidenceSource,
    evidence: uniqueEv,
  };
}