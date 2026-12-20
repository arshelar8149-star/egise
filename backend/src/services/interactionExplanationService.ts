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
import {
  EvidenceCategoryEngine,
  isSubstantiallyDuplicateOfMainEffect,
} from "./evidenceCategoryEngine.js";

export type { DailyMedRecord, EvidenceRef, AnswerKey, EvidenceCategory };
export { NOT_ESTABLISHED };

const SENTENCE_SPLIT_RE = /(?<=[.!?])\s+/;

function uniqueRefs(refs: EvidenceRef[]): EvidenceRef[] {
  if (refs.length <= 1) {
    return refs;
  }
  const map = new Map<string, EvidenceRef>();
  for (const ref of refs) {
    const key = `${ref.sourceName}|${ref.sourceVersion}|${ref.sourceUrl}|${ref.sourceSection}`;
    map.set(key, ref);
  }
  return [...map.values()];
}

/**
 * Combine symptoms, adverse effects, and warning signs into the canonical Q5 answer.
 * Prevents generic clinical-effect statements (Q3) from being duplicated into Q5,
 * while preserving distinct supported symptoms and distinct warning signs.
 */
function combineSymptomsAndWarnings(
  symptomsFinding: CategoryAnswer,
  warningsFinding: CategoryAnswer,
  mainEffectFinding?: CategoryAnswer,
): {
  answer: string;
  evidenceSource?: string;
  evidence: EvidenceRef[];
} {
  const mainEffectText =
    mainEffectFinding?.established && mainEffectFinding.answer !== NOT_ESTABLISHED
      ? mainEffectFinding.answer
      : undefined;

  let hasSymptoms =
    symptomsFinding.established && symptomsFinding.answer !== NOT_ESTABLISHED;
  if (hasSymptoms && mainEffectText) {
    const symText = symptomsFinding.answer.trim().toLowerCase();
    const mainText = mainEffectText.trim().toLowerCase();
    if (
      symText === mainText ||
      mainText.includes(symText) ||
      isSubstantiallyDuplicateOfMainEffect(symptomsFinding.answer, mainEffectText)
    ) {
      hasSymptoms = false;
    }
  }

  let hasWarnings =
    warningsFinding.established && warningsFinding.answer !== NOT_ESTABLISHED;
  if (hasWarnings && mainEffectText) {
    if (isSubstantiallyDuplicateOfMainEffect(warningsFinding.answer, mainEffectText)) {
      hasWarnings = false;
    }
  }

  if (hasSymptoms && hasWarnings) {
    const symText = symptomsFinding.answer.trim();
    const warnText = warningsFinding.answer.trim();

    let combinedText: string;
    if (symText.toLowerCase().includes(warnText.toLowerCase())) {
      combinedText = symText;
    } else if (warnText.toLowerCase().includes(symText.toLowerCase())) {
      combinedText = warnText;
    } else {
      const formattedSym = symText.endsWith(".") ? symText : `${symText}.`;
      combinedText = `${formattedSym} Warning signs: ${warnText}`;
    }

    const combinedSentenceCount = combinedText.split(SENTENCE_SPLIT_RE).filter(Boolean).length;
    if (combinedText.length > 600 || combinedSentenceCount > 5) {
      // Keep the shortest direct evidence when combining both categories would
      // produce an overlong or poorly segmented answer.
      return symText.length <= warnText.length
        ? formatAnswer(symptomsFinding)
        : formatAnswer(warningsFinding);
    }

    const combinedRefs = uniqueRefs([...symptomsFinding.evidence, ...warningsFinding.evidence]);
    const evidenceSource =
      combinedRefs.map((ref) => `${ref.sourceName}, ${ref.sourceSection}`).join("; ") || undefined;

    return {
      answer: combinedText,
      evidenceSource,
      evidence: combinedRefs,
    };
  }

  if (hasSymptoms) {
    return formatAnswer(symptomsFinding);
  }

  if (hasWarnings) {
    return formatAnswer(warningsFinding);
  }

  return {
    answer: NOT_ESTABLISHED,
    evidenceSource: undefined,
    evidence: [],
  };
}

/**
 * Reusable Evidence-Category based clinical interaction explanation synthesizer.
 *
 * Evaluates clinical evidence categories and maps each category
 * directly to the corresponding canonical structured question (Q1–Q9).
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

  const resolveIngredientName = (
    cuiOrName: string,
    otherCuiOrName: string,
    defaultName: string | undefined,
  ): string => {
    if (nameById.has(cuiOrName)) {
      return nameById.get(cuiOrName)!;
    }
    const lower = cuiOrName.trim().toLowerCase();
    if (nameById.has(lower)) {
      return nameById.get(lower)!;
    }
    if (ddinter) {
      if (ddinter.drugA && lower === ddinter.drugA.toLowerCase()) {
        return ddinter.drugA;
      }
      if (ddinter.drugB && lower === ddinter.drugB.toLowerCase()) {
        return ddinter.drugB;
      }
      if (ddinter.firstDrugRxNormCui && cuiOrName === ddinter.firstDrugRxNormCui) {
        return ddinter.drugA;
      }
      if (ddinter.secondDrugRxNormCui && cuiOrName === ddinter.secondDrugRxNormCui) {
        return ddinter.drugB;
      }
      const otherLower = otherCuiOrName.trim().toLowerCase();
      if (
        (ddinter.drugA && otherLower === ddinter.drugA.toLowerCase()) ||
        (ddinter.firstDrugRxNormCui && otherCuiOrName === ddinter.firstDrugRxNormCui)
      ) {
        return ddinter.drugB;
      }
      if (
        (ddinter.drugB && otherLower === ddinter.drugB.toLowerCase()) ||
        (ddinter.secondDrugRxNormCui && otherCuiOrName === ddinter.secondDrugRxNormCui)
      ) {
        return ddinter.drugA;
      }
    }
    return defaultName || cuiOrName;
  };

  const firstName = resolveIngredientName(
    firstIngredientRxNormCui,
    secondIngredientRxNormCui,
    ddinter?.drugA,
  );
  const secondName = resolveIngredientName(
    secondIngredientRxNormCui,
    firstIngredientRxNormCui,
    ddinter?.drugB,
  );

  // 2. Evaluate clinical evidence categories using EvidenceCategoryEngine
  const engine = new EvidenceCategoryEngine(
    firstName,
    secondName,
    ddinter,
    dailyEvidence,
  );

  const categoryFindings: Record<EvidenceCategory, CategoryAnswer> =
    engine.evaluateAll();

  // 3. Map categories to exactly nine structured answers (Q1–Q9)
  // Q5 combines symptoms, effects, and warning signs without duplicating generic clinical effects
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
    symptomsAndEffects: combineSymptomsAndWarnings(
      categoryFindings.symptoms_effects,
      categoryFindings.warning_symptoms,
      categoryFindings.main_effect,
    ),
    interactionType: formatAnswer(categoryFindings.interaction_type),
    monitoring: formatAnswer(categoryFindings.monitoring),
    whatToDo: formatAnswer(categoryFindings.recommended_action),
    patientFactors: formatAnswer(categoryFindings.patient_factors),
  };

  // 4. Trace all cited evidence sources
  const collectedRefs: EvidenceRef[] = [];
  for (const ans of Object.values(answers)) {
    for (const ref of ans.evidence) {
      collectedRefs.push(ref);
    }
  }
  const allRefs = uniqueRefs(collectedRefs);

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
    answers.symptomsAndEffects.answer !== NOT_ESTABLISHED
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
    uniqueEv.length > 0
      ? uniqueEv.map((ref) => `${ref.sourceName}, ${ref.sourceSection}`).join("; ")
      : undefined;

  return {
    answer: finding.answer,
    evidenceSource,
    evidence: uniqueEv,
  };
}
