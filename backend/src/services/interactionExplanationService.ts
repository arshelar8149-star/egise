import type { DDInterInteraction } from "../models/ddinterInteraction.js";
import {
  buildFallbackAnswer,
  isFallbackAnswerText,
  NOT_ESTABLISHED,
  type AnswerKey,
  type CategoryAnswer,
  type DailyMedRecord,
  type EvidenceCategory,
  type EvidenceRef,
  type EvidenceScope,
  type FallbackContext,
} from "./evidenceCategoryTypes.js";
import {
  EvidenceCategoryEngine,
  isSubstantiallyDuplicateOfMainEffect,
  type EvidenceEngineOptions,
} from "./evidenceCategoryEngine.js";

export type {
  DailyMedRecord,
  EvidenceRef,
  AnswerKey,
  EvidenceCategory,
  EvidenceScope,
  EvidenceEngineOptions,
  FallbackContext,
};
export { NOT_ESTABLISHED, buildFallbackAnswer, isFallbackAnswerText };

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
  evidenceScope: EvidenceScope;
  matchedClassName?: string;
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
    if (combinedText.length > 900 || combinedSentenceCount > 6) {
      // Keep the shortest direct evidence when combining both categories would
      // produce an overlong or poorly segmented answer.
      return symText.length <= warnText.length
        ? formatEstablishedAnswer(symptomsFinding)
        : formatEstablishedAnswer(warningsFinding);
    }

    const combinedRefs = uniqueRefs([...symptomsFinding.evidence, ...warningsFinding.evidence]);
    const evidenceSource =
      combinedRefs.map((ref) => formatRefLabel(ref)).join("; ") || undefined;
    const combinedScope: EvidenceScope =
      symptomsFinding.evidenceScope === "exact_pair" || warningsFinding.evidenceScope === "exact_pair"
        ? "exact_pair"
        : symptomsFinding.evidenceScope === "drug_class" || warningsFinding.evidenceScope === "drug_class"
          ? "drug_class"
          : "not_reported";

    return {
      answer: combinedText,
      evidenceSource,
      evidence: combinedRefs,
      evidenceScope: combinedScope,
      ...(symptomsFinding.matchedClassName || warningsFinding.matchedClassName
        ? { matchedClassName: symptomsFinding.matchedClassName ?? warningsFinding.matchedClassName }
        : {}),
    };
  }

  if (hasSymptoms) {
    return formatEstablishedAnswer(symptomsFinding);
  }

  if (hasWarnings) {
    return formatEstablishedAnswer(warningsFinding);
  }

  return {
    answer: NOT_ESTABLISHED,
    evidenceSource: undefined,
    evidence: [],
    evidenceScope: "not_reported",
  };
}

function formatRefLabel(ref: EvidenceRef): string {
  if (ref.evidenceScope === "drug_class" && ref.matchedClassName) {
    return `${ref.sourceName}, ${ref.sourceSection} (class match: ${ref.matchedClassName})`;
  }
  return `${ref.sourceName}, ${ref.sourceSection}`;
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
  engineOptions: EvidenceEngineOptions = {},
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
    engineOptions,
  );

  const categoryFindings: Record<EvidenceCategory, CategoryAnswer> =
    engine.evaluateAll();

  // 3. Map categories to exactly nine structured answers (Q1–Q9) using strict
  //    Evidence-First, Fallback-Second per question.
  //    Q5 combines symptoms, effects, and warning signs without duplicating generic clinical effects.
  const hasRealEvidence = (finding: CategoryAnswer) =>
    finding.established &&
    finding.answer !== NOT_ESTABLISHED &&
    finding.evidence.length > 0 &&
    finding.evidenceScope !== "not_reported";

  const hasInteraction = hasRealEvidence(categoryFindings.interaction);
  const hasSeverity = hasRealEvidence(categoryFindings.severity);
  const hasManagement =
    hasRealEvidence(categoryFindings.monitoring) ||
    hasRealEvidence(categoryFindings.recommended_action);

  const fallbackCtx: FallbackContext = {
    firstName,
    secondName,
    hasInteraction,
    hasSeverity,
    hasManagement,
  };

  const rawSymptomsAndWarnings = combineSymptomsAndWarnings(
    categoryFindings.symptoms_effects,
    categoryFindings.warning_symptoms,
    categoryFindings.main_effect,
  );
  const symptomsResult: FormattedAnswer =
    rawSymptomsAndWarnings.evidence.length > 0 &&
    rawSymptomsAndWarnings.evidenceScope !== "not_reported" &&
    rawSymptomsAndWarnings.answer !== NOT_ESTABLISHED
      ? { ...rawSymptomsAndWarnings, isFallback: false }
      : {
          answer: buildFallbackAnswer("symptomsAndEffects", fallbackCtx),
          evidenceSource: undefined,
          evidence: [],
          evidenceScope: "not_reported",
          isFallback: true,
        };

  const answers: Record<AnswerKey, FormattedAnswer> = {
    isInteraction: formatAnswer("isInteraction", categoryFindings.interaction, fallbackCtx),
    severity: formatAnswer("severity", categoryFindings.severity, fallbackCtx),
    mainEffect: formatAnswer("mainEffect", categoryFindings.main_effect, fallbackCtx),
    whyItHappens: formatAnswer("whyItHappens", categoryFindings.mechanism, fallbackCtx),
    symptomsAndEffects: symptomsResult,
    interactionType: formatAnswer("interactionType", categoryFindings.interaction_type, fallbackCtx),
    monitoring: formatAnswer("monitoring", categoryFindings.monitoring, fallbackCtx),
    whatToDo: formatAnswer("whatToDo", categoryFindings.recommended_action, fallbackCtx),
    patientFactors: formatAnswer("patientFactors", categoryFindings.patient_factors, fallbackCtx),
  };

  // 4. Trace ONLY real cited evidence sources (fallback answers never contribute evidence)
  const collectedRefs: EvidenceRef[] = [];
  for (const ans of Object.values(answers)) {
    if (ans.isFallback || ans.evidenceScope === "not_reported") continue;
    for (const ref of ans.evidence) {
      collectedRefs.push(ref);
    }
  }
  const allRefs = uniqueRefs(collectedRefs);

  const evidenceSources = allRefs.map((ref) =>
    ref.evidenceScope === "drug_class" && ref.matchedClassName
      ? `${ref.sourceName} ${ref.sourceVersion} — ${ref.sourceSection} (class match: ${ref.matchedClassName})`
      : `${ref.sourceName} ${ref.sourceVersion} — ${ref.sourceSection}`,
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
    !answers.symptomsAndEffects.isFallback &&
    answers.symptomsAndEffects.evidence.length > 0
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

type FormattedAnswer = {
  answer: string;
  evidenceSource?: string;
  evidence: EvidenceRef[];
  evidenceScope: EvidenceScope;
  matchedClassName?: string;
  isFallback: boolean;
};

function formatEstablishedAnswer(finding: CategoryAnswer): {
  answer: string;
  evidenceSource?: string;
  evidence: EvidenceRef[];
  evidenceScope: EvidenceScope;
  matchedClassName?: string;
} {
  const uniqueEv = uniqueRefs(finding.evidence);
  const evidenceSource =
    uniqueEv.length > 0
      ? uniqueEv.map((ref) => formatRefLabel(ref)).join("; ")
      : undefined;
  return {
    answer: finding.answer,
    evidenceSource,
    evidence: uniqueEv,
    evidenceScope: finding.evidenceScope ?? "exact_pair",
    ...(finding.matchedClassName ? { matchedClassName: finding.matchedClassName } : {}),
  };
}

function formatAnswer(
  key: AnswerKey,
  finding: CategoryAnswer,
  fallbackCtx: FallbackContext,
): FormattedAnswer {
  const uniqueEv = uniqueRefs(finding.evidence);
  const hasEvidence =
    finding.established &&
    finding.answer !== NOT_ESTABLISHED &&
    uniqueEv.length > 0 &&
    finding.evidenceScope !== "not_reported";

  if (!hasEvidence) {
    return {
      answer: buildFallbackAnswer(key, fallbackCtx),
      evidenceSource: undefined,
      evidence: [],
      evidenceScope: "not_reported",
      isFallback: true,
    };
  }

  const evidenceSource = uniqueEv.map((ref) => formatRefLabel(ref)).join("; ");
  const evidenceScope: EvidenceScope =
    finding.evidenceScope ?? "exact_pair";

  return {
    answer: finding.answer,
    evidenceSource,
    evidence: uniqueEv,
    evidenceScope,
    ...(finding.matchedClassName ? { matchedClassName: finding.matchedClassName } : {}),
    isFallback: false,
  };
}
