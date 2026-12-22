import { useEffect, useState } from "react";
import {
  buildFallbackAnswer,
  consolidateSources,
  isFallbackAnswerText,
  isStructuredAnswerEstablished,
  normalizeSourceKey,
  type ConsolidatedEvidenceSource,
  type FallbackContext,
} from "../../lib/evidenceSources";
import {
  getMedicationSelectionKey,
  getRiskLevel,
  safeHttpUrl,
} from "../../lib/utils";
import type {
  IngredientPairResult,
  Medication,
  PairResult,
} from "../../types";
import Modal from "../common/Modal";
import SeverityBadge from "../common/SeverityBadge";

export { consolidateSources, normalizeSourceKey, type ConsolidatedEvidenceSource };

/**
 * Resolves displayed evidence strictly scoped to the selected constituent
 * ingredient pair when one is active. Never falls back to parent `pairResult`
 * evidence for an ingredient pair that has no finding.
 */
export function resolveDisplayedPairEvidence(
  pairResult: PairResult,
  activeIngredientPair?: IngredientPairResult,
) {
  if (activeIngredientPair !== undefined) {
    return {
      ddinter: activeIngredientPair.ddinterInteraction,
      twosides: activeIngredientPair.interaction,
      clinicalExplanation: activeIngredientPair.clinicalExplanation,
      scope: "ingredient_pair" as const,
    };
  }

  return {
    ddinter: pairResult.ddinterInteraction,
    twosides: pairResult.interaction,
    clinicalExplanation: pairResult.clinicalExplanation,
    scope: "medication_pair" as const,
  };
}

type InteractionDetailsModalProps = {
  isOpen: boolean;
  onClose: () => void;
  pairResult?: PairResult;
  firstMedication?: Medication;
  secondMedication?: Medication;
};

type Answer = {
  id?: string;
  question: string;
  answer: string;
  tone?: "default" | "positive" | "warning" | "critical";
  scope?: "exact_pair" | "drug_class" | "not_reported";
  matchedClassName?: string;
  isFallback?: boolean;
};

function AnswerCard({
  id,
  question,
  answer,
  tone = "default",
  scope,
  matchedClassName,
  isFallback,
}: Answer) {
  const toneClasses = {
    default:
      "border-[var(--egise-border)] bg-[var(--egise-card)]",
    positive:
      "border-emerald-200 bg-emerald-50/70 dark:border-emerald-900/60 dark:bg-emerald-950/20",
    warning:
      "border-amber-200 bg-amber-50/70 dark:border-amber-900/60 dark:bg-amber-950/20",
    critical:
      "border-rose-200 bg-rose-50/70 dark:border-rose-900/60 dark:bg-rose-950/20",
  }[tone];

  return (
    <div id={id} className={`rounded-xl border p-4 scroll-mt-4 ${toneClasses}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm font-semibold text-[var(--egise-text)] break-words">
          {question}
        </p>
        {scope === "drug_class" && (
          <span
            className="rounded-md border border-indigo-200 bg-indigo-50 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-indigo-700 dark:border-indigo-800/60 dark:bg-indigo-950/30 dark:text-indigo-300"
            title={matchedClassName ? `Matched via NLM RxClass: ${matchedClassName}` : "Matched via verified drug class"}
          >
            Drug class
          </span>
        )}
        {scope === "exact_pair" && !isFallback && (
          <span className="rounded-md border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-emerald-700 dark:border-emerald-800/60 dark:bg-emerald-950/30 dark:text-emerald-300">
            Exact pair
          </span>
        )}
        {(isFallback || scope === "not_reported") && (
          <span
            className="rounded-md border border-[var(--egise-border)] bg-[var(--egise-background)] px-2 py-0.5 text-[10px] font-medium uppercase tracking-wide text-[var(--egise-text-muted)]"
            title="Not found in checked sources — informational fallback, not clinical evidence"
          >
            Info fallback
          </span>
        )}
      </div>

      <p className="mt-2 text-sm leading-6 text-[var(--egise-text-secondary)] break-words">
        {answer}
      </p>
    </div>
  );
}

function isDuplicateOfMainEffect(symptomText: string, mainText: string): boolean {
  const s = symptomText.trim().toLowerCase().replace(/[.,;:!?]+$/, "");
  const m = mainText.trim().toLowerCase().replace(/[.,;:!?]+$/, "");
  if (s === m) return true;
  const sCore = s.replace(/^[^:]{3,60}:\s*/, "").replace(/[.,;:!?]/g, " ").replace(/\s+/g, " ").trim();
  const mCore = m.replace(/^[^:]{3,60}:\s*/, "").replace(/[.,;:!?]/g, " ").replace(/\s+/g, " ").trim();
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

export default function InteractionDetailsModal({
  isOpen,
  onClose,
  pairResult,
  firstMedication,
  secondMedication,
}: InteractionDetailsModalProps) {
  const [selectedIngredientPairIndex, setSelectedIngredientPairIndex] =
    useState<number | null>(null);

  // FE-04: Always reset constituent selection when switching pairs or reopening the modal.
  useEffect(() => {
    setSelectedIngredientPairIndex(null);
  }, [pairResult, isOpen]);

  if (!pairResult || !firstMedication || !secondMedication) {
    return null;
  }

  const ingredientPairs = pairResult.ingredientPairResults ?? [];
  const hasMultipleIngredientPairs = ingredientPairs.length > 1;

  // Active constituent pair (strictly isolated) or top-level representative medication pair
  const activeIngredientPair =
    selectedIngredientPairIndex !== null &&
    ingredientPairs[selectedIngredientPairIndex]
      ? ingredientPairs[selectedIngredientPairIndex]
      : undefined;

  const { ddinter, twosides, clinicalExplanation, scope: evidenceScope } =
    resolveDisplayedPairEvidence(pairResult, activeIngredientPair);

  const isIngredientPairSelected = evidenceScope === "ingredient_pair";
  const displayFirstName = isIngredientPairSelected
    ? activeIngredientPair?.firstIngredientName ||
      activeIngredientPair?.firstIngredientRxNormCui ||
      firstMedication.name
    : firstMedication.name;
  const displaySecondName = isIngredientPairSelected
    ? activeIngredientPair?.secondIngredientName ||
      activeIngredientPair?.secondIngredientRxNormCui ||
      secondMedication.name
    : secondMedication.name;

  const twosidesRisk = getRiskLevel(twosides);
  const hasInteractionEvidence = Boolean(ddinter || twosides);
  const structuredAnswers = clinicalExplanation?.answers;

  const isDirectOrder = pairResult.firstSelectionKey
    ? pairResult.firstSelectionKey === getMedicationSelectionKey(firstMedication)
    : pairResult.firstMedicationRxNormCui === firstMedication.rxNormCui;
  const firstMedIngredients = isDirectOrder
    ? pairResult.firstMedicationIngredients
    : pairResult.secondMedicationIngredients;
  const secondMedIngredients = isDirectOrder
    ? pairResult.secondMedicationIngredients
    : pairResult.firstMedicationIngredients;

  const hasIngredientsEvaluated = Boolean(
    firstMedIngredients &&
      firstMedIngredients.length > 0 &&
      secondMedIngredients &&
      secondMedIngredients.length > 0,
  );

  const isUnmapped =
    !hasIngredientsEvaluated ||
    pairResult.lookupStatus === "unmapped_ingredient";

  const isLegacyEstablished = (val?: string | null) =>
    Boolean(val && !isFallbackAnswerText(val));

  const isInteractionEstablished = structuredAnswers?.isInteraction
    ? isStructuredAnswerEstablished(structuredAnswers.isInteraction)
    : Boolean(ddinter);

  const hasSeverityEstablished = structuredAnswers?.severity
    ? isStructuredAnswerEstablished(structuredAnswers.severity)
    : Boolean(ddinter?.level && ddinter.level !== "Unknown");

  const hasMonitoringEstablished = isStructuredAnswerEstablished(structuredAnswers?.monitoring);
  const hasWhatToDoEstablished = structuredAnswers?.whatToDo
    ? isStructuredAnswerEstablished(structuredAnswers.whatToDo)
    : isLegacyEstablished(clinicalExplanation?.recommendedAction);

  const fallbackCtx: FallbackContext = {
    firstName: displayFirstName,
    secondName: displaySecondName,
    hasInteraction: isInteractionEstablished,
    hasSeverity: hasSeverityEstablished,
    hasManagement: hasMonitoringEstablished || hasWhatToDoEstablished,
  };

  const q1Answer =
    structuredAnswers?.isInteraction && isStructuredAnswerEstablished(structuredAnswers.isInteraction)
      ? structuredAnswers.isInteraction.answer!
      : isUnmapped
        ? "Active ingredients could not be resolved for one or both medications from indexed RxNorm data. Interaction screening cannot be completed without mapped active ingredients. This does not establish that no interaction exists."
        : isInteractionEstablished
          ? `Yes, there is an interaction between ${displayFirstName} and ${displaySecondName}.`
          : buildFallbackAnswer("isInteraction", fallbackCtx);

  const severityAnswer =
    structuredAnswers?.severity && isStructuredAnswerEstablished(structuredAnswers.severity)
      ? structuredAnswers.severity.answer!
      : ddinter?.level && ddinter.level !== "Unknown"
        ? `The interaction is classified as ${ddinter.level} by DDInter.`
        : ddinter?.level === "Unknown" && twosides
          ? "DDInter lists the severity as Unknown, and TWOSIDES does not provide a clinical severity classification. This does not mean the interaction is mild or safe."
          : twosides
            ? "A TWOSIDES pharmacovigilance signal is present, but TWOSIDES does not provide a clinical severity classification. This does not mean the interaction is mild or safe."
            : buildFallbackAnswer("severity", fallbackCtx);

  const mainEffectEstablished = structuredAnswers?.mainEffect
    ? isStructuredAnswerEstablished(structuredAnswers.mainEffect)
    : isLegacyEstablished(clinicalExplanation?.whatMayHappen);
  const mainEffectAnswer =
    structuredAnswers?.mainEffect && isStructuredAnswerEstablished(structuredAnswers.mainEffect)
      ? structuredAnswers.mainEffect.answer!
      : !structuredAnswers?.mainEffect && isLegacyEstablished(clinicalExplanation?.whatMayHappen)
        ? clinicalExplanation!.whatMayHappen
        : buildFallbackAnswer("mainEffect", fallbackCtx);

  const whyEstablished = structuredAnswers?.whyItHappens
    ? isStructuredAnswerEstablished(structuredAnswers.whyItHappens)
    : isLegacyEstablished(clinicalExplanation?.whyItMatters);
  const whyAnswer =
    structuredAnswers?.whyItHappens && isStructuredAnswerEstablished(structuredAnswers.whyItHappens)
      ? structuredAnswers.whyItHappens.answer!
      : !structuredAnswers?.whyItHappens && isLegacyEstablished(clinicalExplanation?.whyItMatters)
        ? clinicalExplanation!.whyItMatters
        : buildFallbackAnswer("whyItHappens", fallbackCtx);

  const rawLegacySymptoms = clinicalExplanation?.whatToWatchFor?.length
    ? clinicalExplanation.whatToWatchFor.join(" ")
    : undefined;
  let symptomEstablished = structuredAnswers?.symptomsAndEffects
    ? isStructuredAnswerEstablished(structuredAnswers.symptomsAndEffects)
    : isLegacyEstablished(rawLegacySymptoms);
  let symptomAnswer =
    structuredAnswers?.symptomsAndEffects && isStructuredAnswerEstablished(structuredAnswers.symptomsAndEffects)
      ? structuredAnswers.symptomsAndEffects.answer!
      : !structuredAnswers?.symptomsAndEffects && isLegacyEstablished(rawLegacySymptoms)
        ? rawLegacySymptoms!
        : buildFallbackAnswer("symptomsAndEffects", fallbackCtx);

  // Safeguard: Do not display the generic main clinical effect statement as a symptom answer
  if (
    symptomEstablished &&
    mainEffectEstablished &&
    (symptomAnswer.trim().toLowerCase() === mainEffectAnswer.trim().toLowerCase() ||
      isDuplicateOfMainEffect(symptomAnswer, mainEffectAnswer))
  ) {
    symptomEstablished = false;
    symptomAnswer = buildFallbackAnswer("symptomsAndEffects", fallbackCtx);
  }

  const interactionTypeEstablished = isStructuredAnswerEstablished(structuredAnswers?.interactionType);
  const monitoringEstablished = isStructuredAnswerEstablished(structuredAnswers?.monitoring);
  const actionAnswer =
    structuredAnswers?.whatToDo && isStructuredAnswerEstablished(structuredAnswers.whatToDo)
      ? structuredAnswers.whatToDo.answer!
      : !structuredAnswers?.whatToDo && isLegacyEstablished(clinicalExplanation?.recommendedAction)
        ? clinicalExplanation!.recommendedAction
        : buildFallbackAnswer("whatToDo", fallbackCtx);
  const patientFactorsEstablished = isStructuredAnswerEstablished(structuredAnswers?.patientFactors);

  // Canonical nine questions (Q1–Q9) with exact mandated numbering and wording
  const answers: Answer[] = [
    {
      id: "explanation-q1",
      question: "1. Is there an interaction?",
      answer: q1Answer,
      tone: isInteractionEstablished ? "warning" : "default",
      scope: isInteractionEstablished ? (structuredAnswers?.isInteraction?.evidenceScope ?? "exact_pair") : "not_reported",
      matchedClassName: isInteractionEstablished ? structuredAnswers?.isInteraction?.matchedClassName : undefined,
      isFallback: !isInteractionEstablished,
    },

    {
      id: "explanation-q2",
      question: "2. What is the severity?",
      answer: severityAnswer,
      tone: !hasSeverityEstablished
        ? "default"
        : ddinter?.level?.toLowerCase() === "major"
          ? "critical"
          : ddinter?.level?.toLowerCase() === "moderate"
            ? "warning"
            : "default",
      scope: hasSeverityEstablished ? (structuredAnswers?.severity?.evidenceScope ?? "exact_pair") : "not_reported",
      matchedClassName: hasSeverityEstablished ? structuredAnswers?.severity?.matchedClassName : undefined,
      isFallback: !hasSeverityEstablished,
    },

    {
      id: "explanation-q3",
      question: "3. What is the main clinical effect?",
      answer: mainEffectAnswer,
      scope: mainEffectEstablished ? (structuredAnswers?.mainEffect?.evidenceScope ?? "exact_pair") : "not_reported",
      matchedClassName: mainEffectEstablished ? structuredAnswers?.mainEffect?.matchedClassName : undefined,
      isFallback: !mainEffectEstablished,
    },

    {
      id: "explanation-q4",
      question: "4. Why does the interaction happen?",
      answer: whyAnswer,
      scope: whyEstablished ? (structuredAnswers?.whyItHappens?.evidenceScope ?? "exact_pair") : "not_reported",
      matchedClassName: whyEstablished ? structuredAnswers?.whyItHappens?.matchedClassName : undefined,
      isFallback: !whyEstablished,
    },

    {
      id: "explanation-q5",
      question: "5. What symptoms, effects, or warning signs can occur?",
      answer: symptomAnswer,
      tone: symptomEstablished ? "warning" : "default",
      scope: symptomEstablished ? (structuredAnswers?.symptomsAndEffects?.evidenceScope ?? "exact_pair") : "not_reported",
      matchedClassName: symptomEstablished ? structuredAnswers?.symptomsAndEffects?.matchedClassName : undefined,
      isFallback: !symptomEstablished,
    },

    {
      id: "explanation-q6",
      question: "6. What type of interaction is it?",
      answer: interactionTypeEstablished
        ? structuredAnswers!.interactionType!.answer!
        : buildFallbackAnswer("interactionType", fallbackCtx),
      scope: interactionTypeEstablished ? (structuredAnswers?.interactionType?.evidenceScope ?? "exact_pair") : "not_reported",
      matchedClassName: interactionTypeEstablished ? structuredAnswers?.interactionType?.matchedClassName : undefined,
      isFallback: !interactionTypeEstablished,
    },

    {
      id: "explanation-q7",
      question: "7. What should be monitored?",
      answer: monitoringEstablished
        ? structuredAnswers!.monitoring!.answer!
        : buildFallbackAnswer("monitoring", fallbackCtx),
      scope: monitoringEstablished ? (structuredAnswers?.monitoring?.evidenceScope ?? "exact_pair") : "not_reported",
      matchedClassName: monitoringEstablished ? structuredAnswers?.monitoring?.matchedClassName : undefined,
      isFallback: !monitoringEstablished,
    },

    {
      id: "explanation-q8",
      question: "8. What should the user do?",
      answer: actionAnswer,
      tone: hasWhatToDoEstablished ? "warning" : "default",
      scope: hasWhatToDoEstablished ? (structuredAnswers?.whatToDo?.evidenceScope ?? "exact_pair") : "not_reported",
      matchedClassName: hasWhatToDoEstablished ? structuredAnswers?.whatToDo?.matchedClassName : undefined,
      isFallback: !hasWhatToDoEstablished,
    },

    {
      id: "explanation-q9",
      question: "9. Does the patient's situation or risk factors affect the interaction?",
      answer: patientFactorsEstablished
        ? structuredAnswers!.patientFactors!.answer!
        : buildFallbackAnswer("patientFactors", fallbackCtx),
      scope: patientFactorsEstablished ? (structuredAnswers?.patientFactors?.evidenceScope ?? "exact_pair") : "not_reported",
      matchedClassName: patientFactorsEstablished ? structuredAnswers?.patientFactors?.matchedClassName : undefined,
      isFallback: !patientFactorsEstablished,
    },
  ];

  const consolidatedSources = consolidateSources({
    ddinter,
    twosides,
    clinicalSource: clinicalExplanation?.clinicalSource,
    structuredAnswers,
  });

  const jumpToNav = (
    <nav
      aria-label="Explanation sections"
      className="shrink-0 flex flex-wrap items-center gap-1.5 border-b border-[var(--egise-border)] bg-[var(--egise-card)] px-4 py-2.5 sm:px-6"
    >
      <span className="shrink-0 text-[10px] font-bold uppercase tracking-wider text-[var(--egise-text-muted)]">
        Jump to:
      </span>
      {[
        { id: "explanation-q1", label: "Q1", title: "Is there an interaction?" },
        { id: "explanation-q2", label: "Q2", title: "Severity" },
        { id: "explanation-q3", label: "Q3", title: "Main clinical effect" },
        { id: "explanation-q4", label: "Q4", title: "Mechanism" },
        { id: "explanation-q5", label: "Q5", title: "Symptoms & warnings" },
        { id: "explanation-q6", label: "Q6", title: "Interaction type" },
        { id: "explanation-q7", label: "Q7", title: "Monitoring" },
        { id: "explanation-q8", label: "Q8", title: "What to do" },
        { id: "explanation-q9", label: "Q9", title: "Patient factors" },
      ].map((item) => (
        <button
          key={item.id}
          type="button"
          title={item.title}
          aria-label={`Jump to ${item.label}: ${item.title}`}
          onClick={() => {
            document.getElementById(item.id)?.scrollIntoView({ behavior: "smooth", block: "start" });
          }}
          className="shrink-0 rounded-lg border border-[var(--egise-border)] bg-[var(--egise-background)] px-2 py-1 text-xs font-medium text-[var(--egise-text-secondary)] transition hover:border-[var(--egise-primary)] hover:text-[var(--egise-primary)]"
        >
          {item.label}
        </button>
      ))}
      {twosides && (
        <button
          type="button"
          onClick={() => {
            document.getElementById("explanation-pv")?.scrollIntoView({ behavior: "smooth", block: "start" });
          }}
          className="shrink-0 rounded-lg border border-sky-200 bg-sky-50/80 px-2.5 py-1 text-xs font-medium text-sky-800 transition hover:bg-sky-100 dark:border-sky-900/60 dark:bg-sky-950/40 dark:text-sky-300"
        >
          PV Signal
        </button>
      )}
      <button
        type="button"
        onClick={() => {
          document.getElementById("explanation-sources")?.scrollIntoView({ behavior: "smooth", block: "start" });
        }}
        className="shrink-0 rounded-lg border border-[var(--egise-border)] bg-[var(--egise-background)] px-2.5 py-1 text-xs font-medium text-[var(--egise-text-secondary)] transition hover:border-[var(--egise-primary)] hover:text-[var(--egise-primary)]"
      >
        Evidence &amp; Sources
      </button>
    </nav>
  );

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title="Interaction Explanation"
      subtitle="Evidence-grounded answers for this specific medication pair"
      subheader={jumpToNav}
      maxWidth="3xl"
    >
      <div className="space-y-6">
        {/* Medication pair */}
        <section className="rounded-xl border border-[var(--egise-border)] bg-[var(--egise-card)] p-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <p className="text-xs font-bold uppercase tracking-wider text-[var(--egise-primary)]">
                First Medication
              </p>

              <h3 className="mt-1 text-sm font-semibold text-[var(--egise-text)] break-words">
                {firstMedication.name}
              </h3>

              <p className="mt-1 text-xs text-[var(--egise-text-muted)]">
                RxNorm CUI:{" "}
                <span className="font-mono text-[var(--egise-text-secondary)]">
                  {firstMedication.rxNormCui}
                </span>
              </p>

              {firstMedIngredients?.length > 0 && (
                <p className="mt-1 text-xs text-[var(--egise-text-muted)] break-words">
                  Ingredient CUIs:{" "}
                  <span className="font-mono">
                    {firstMedIngredients.join(", ")}
                  </span>
                </p>
              )}
            </div>

            <div className="sm:border-l sm:border-[var(--egise-border)] sm:pl-4">
              <p className="text-xs font-bold uppercase tracking-wider text-[var(--egise-secondary)]">
                Second Medication
              </p>

              <h3 className="mt-1 text-sm font-semibold text-[var(--egise-text)] break-words">
                {secondMedication.name}
              </h3>

              <p className="mt-1 text-xs text-[var(--egise-text-muted)]">
                RxNorm CUI:{" "}
                <span className="font-mono text-[var(--egise-text-secondary)]">
                  {secondMedication.rxNormCui}
                </span>
              </p>

              {secondMedIngredients?.length > 0 && (
                <p className="mt-1 text-xs text-[var(--egise-text-muted)] break-words">
                  Ingredient CUIs:{" "}
                  <span className="font-mono">
                    {secondMedIngredients.join(", ")}
                  </span>
                </p>
              )}
            </div>
          </div>
        </section>

        {/* Constituent Ingredient Pairs for Combination Products */}
        {hasMultipleIngredientPairs && (
          <section className="rounded-xl border border-[var(--egise-border)] bg-[var(--egise-card)] p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="text-xs font-bold uppercase tracking-wider text-[var(--egise-primary)]">
                  Constituent Ingredient Pairs ({ingredientPairs.length})
                </p>
                <p className="mt-0.5 text-xs text-[var(--egise-text-muted)]">
                  This medication combination contains multiple active ingredients. Select a pair to view its specific findings:
                </p>
              </div>

              <button
                type="button"
                onClick={() => setSelectedIngredientPairIndex(null)}
                className={`rounded-lg px-2.5 py-1 text-xs font-medium transition ${
                  selectedIngredientPairIndex === null
                    ? "bg-[var(--egise-primary)] text-white shadow-xs"
                    : "border border-[var(--egise-border)] bg-[var(--egise-background)] text-[var(--egise-text-secondary)] hover:text-[var(--egise-text)]"
                }`}
              >
                Top-Level Summary
              </button>
            </div>

            <div className="mt-3 grid gap-2 sm:grid-cols-2">
              {ingredientPairs.map((ingPair, idx) => {
                const isSelected = selectedIngredientPairIndex === idx;
                const ingA =
                  ingPair.firstIngredientName || ingPair.firstIngredientRxNormCui;
                const ingB =
                  ingPair.secondIngredientName || ingPair.secondIngredientRxNormCui;
                const level = ingPair.ddinterInteraction?.level;
                const hasPv = Boolean(ingPair.interaction);

                return (
                  <button
                    key={`${ingPair.firstIngredientRxNormCui}-${ingPair.secondIngredientRxNormCui}`}
                    type="button"
                    onClick={() => setSelectedIngredientPairIndex(idx)}
                    className={`flex items-center justify-between rounded-lg border p-2.5 text-left text-xs transition ${
                      isSelected
                        ? "border-[var(--egise-primary)] bg-[var(--egise-primary-soft)] text-[var(--egise-primary)] shadow-xs"
                        : "border-[var(--egise-border)] bg-[var(--egise-background)] text-[var(--egise-text-secondary)] hover:border-[var(--egise-border-strong)] hover:text-[var(--egise-text)]"
                    }`}
                  >
                    <span className="font-semibold truncate mr-2">
                      {ingA} × {ingB}
                    </span>

                    {level ? (
                      <span
                        className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] font-bold ${
                          level === "Major"
                            ? "bg-rose-100 text-rose-800 dark:bg-rose-950/40 dark:text-rose-300"
                            : level === "Moderate"
                              ? "bg-amber-100 text-amber-800 dark:bg-amber-950/40 dark:text-amber-300"
                              : "bg-blue-100 text-blue-800 dark:bg-blue-950/40 dark:text-blue-300"
                        }`}
                      >
                        {level}
                      </span>
                    ) : hasPv ? (
                      <span className="shrink-0 rounded bg-sky-100 px-1.5 py-0.5 text-[10px] font-bold text-sky-800 dark:bg-sky-950/40 dark:text-sky-300">
                        PV Signal
                      </span>
                    ) : (
                      <span className="shrink-0 rounded bg-gray-100 px-1.5 py-0.5 text-[10px] text-gray-600 dark:bg-gray-800 dark:text-gray-400">
                        No finding
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </section>
        )}

        {/* Interaction status */}
        <section className="rounded-xl border border-[var(--egise-border)] bg-[var(--egise-card)] p-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="text-xs font-medium text-[var(--egise-text-muted)]">
                {activeIngredientPair
                  ? `Evidence for ${activeIngredientPair.firstIngredientName ?? activeIngredientPair.firstIngredientRxNormCui} × ${activeIngredientPair.secondIngredientName ?? activeIngredientPair.secondIngredientRxNormCui}`
                  : "Evidence assessment"}
              </p>

              <p className="mt-1 text-sm font-semibold text-[var(--egise-text)]">
                {isUnmapped
                  ? "Active ingredient mapping unresolved"
                  : hasInteractionEvidence
                    ? "Supporting interaction evidence found"
                    : isIngredientPairSelected
                      ? "No supported interaction evidence found for this ingredient pair"
                      : "No supported interaction evidence found in indexed sources"}
              </p>

              {isUnmapped && (
                <p className="mt-0.5 text-xs text-[var(--egise-text-muted)]">
                  Active ingredients could not be resolved from indexed RxNorm relationships. Interaction evaluation requires mapped active ingredients.
                </p>
              )}
            </div>

            {ddinter ? (
              <SeverityBadge
                type="ddinter"
                level={ddinter.level}
                size="md"
              />
            ) : twosides ? (
              <SeverityBadge
                type="twosides"
                risk={twosidesRisk}
                size="md"
              />
            ) : isUnmapped ? (
              <span className="rounded-md border border-amber-300 bg-amber-50 px-2.5 py-1 text-xs font-medium text-amber-800 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-300">
                Unmapped ingredient
              </span>
            ) : (
              <span className="rounded-md border border-[var(--egise-border)] bg-[var(--egise-background)] px-2.5 py-1 text-xs text-[var(--egise-text-muted)]">
                No classified evidence
              </span>
            )}
          </div>
        </section>

        {/* Interaction Explanation - Exactly Nine Final Questions */}
        <section>
          <div className="mb-3">
            <h4 className="text-base font-semibold text-[var(--egise-text)]">
              Interaction Explanation
            </h4>

            <p className="mt-1 text-xs leading-5 text-[var(--egise-text-muted)]">
              Answers prioritize exact-pair evidence first, then verified drug-class evidence.
              Questions without reliable evidence in the checked sources display an informational fallback.
            </p>
          </div>

          <div className="space-y-3">
            {answers.map((item) => (
              <AnswerCard
                key={item.question}
                id={item.id}
                question={item.question}
                answer={item.answer}
                tone={item.tone}
                scope={item.scope}
                matchedClassName={item.matchedClassName}
                isFallback={item.isFallback}
              />
            ))}
          </div>
        </section>

        {/* DDInter evidence */}
        {ddinter && (
          <section
            id="explanation-ddinter"
            className="rounded-xl border border-[var(--egise-border)] bg-[var(--egise-card)] p-4 scroll-mt-16"
          >
            <div>
              <p className="text-sm font-semibold text-[var(--egise-text)]">
                Interaction Classified: {ddinter.level}
              </p>

              <p className="mt-1 text-xs text-[var(--egise-text-muted)]">
                DDInter curated interaction evidence
              </p>
            </div>

            <div className="mt-4 grid gap-3 sm:grid-cols-2">
              <div className="rounded-lg border border-[var(--egise-border)] bg-[var(--egise-background)] p-3">
                <p className="text-xs font-semibold uppercase text-[var(--egise-text-muted)]">
                  Drug A
                </p>

                <p className="mt-1 text-xs font-medium text-[var(--egise-text)]">
                  {ddinter.drugA}
                </p>
              </div>

              <div className="rounded-lg border border-[var(--egise-border)] bg-[var(--egise-background)] p-3">
                <p className="text-xs font-semibold uppercase text-[var(--egise-text-muted)]">
                  Drug B
                </p>

                <p className="mt-1 text-xs font-medium text-[var(--egise-text)]">
                  {ddinter.drugB}
                </p>
              </div>
            </div>

            <p className="mt-3 text-xs leading-5 text-[var(--egise-text-muted)]">
              DDInter classification is displayed as source-derived
              interaction evidence. It is not an independent clinical
              judgment by AEGIS.
            </p>
          </section>
        )}

        {/* Pharmacovigilance Evidence (TWOSIDES) - Separate Evidence Section */}
        <section
          id="explanation-pv"
          className="rounded-xl border border-[var(--egise-border)] bg-[var(--egise-card)] p-4 scroll-mt-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="text-sm font-semibold text-[var(--egise-text)]">
                Pharmacovigilance Evidence
              </p>

              <p className="mt-0.5 text-xs text-[var(--egise-text-muted)]">
                TWOSIDES post-marketing surveillance
              </p>
            </div>

            {twosides ? (
              <span className="inline-flex items-center rounded-md border border-sky-200 bg-sky-50 px-2.5 py-1 text-xs font-semibold text-sky-800 dark:border-sky-900/60 dark:bg-sky-950/30 dark:text-sky-300">
                TWOSIDES PV Signal
              </span>
            ) : hasIngredientsEvaluated ? (
              <span className="inline-flex items-center rounded-md border border-[var(--egise-border)] bg-[var(--egise-background)] px-2.5 py-1 text-xs font-semibold text-[var(--egise-text-secondary)]">
                No Signal Found
              </span>
            ) : (
              <span className="inline-flex items-center rounded-md border border-amber-200 bg-amber-50 px-2.5 py-1 text-xs font-semibold text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-amber-300">
                Evidence Not Available
              </span>
            )}
          </div>

          {twosides ? (
            /* State A: TWOSIDES signal exists */
            <div className="mt-4 space-y-4">
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <div className="rounded-lg border border-[var(--egise-border)] bg-[var(--egise-background)] p-3">
                  <p className="text-xs font-semibold uppercase text-[var(--egise-text-muted)]">
                    Reported Events
                  </p>

                  <p className="mt-1 text-sm font-semibold text-[var(--egise-text)]">
                    {twosides.eventCount.toLocaleString()}
                  </p>
                </div>

                <div className="rounded-lg border border-[var(--egise-border)] bg-[var(--egise-background)] p-3">
                  <p className="text-xs font-semibold uppercase text-[var(--egise-text-muted)]">
                    Conditions
                  </p>

                  <p className="mt-1 text-sm font-semibold text-[var(--egise-text)]">
                    {twosides.conditionCount.toLocaleString()}
                  </p>
                </div>

                <div className="rounded-lg border border-[var(--egise-border)] bg-[var(--egise-background)] p-3">
                  <p className="text-xs font-semibold uppercase text-[var(--egise-text-muted)]">
                    Max PRR
                  </p>

                  <p className="mt-1 text-sm font-semibold text-[var(--egise-text)]">
                    {twosides.maxPrr}
                  </p>
                </div>

                <div className="rounded-lg border border-[var(--egise-border)] bg-[var(--egise-background)] p-3">
                  <p className="text-xs font-semibold uppercase text-[var(--egise-text-muted)]">
                    Max Frequency
                  </p>

                  <p className="mt-1 text-sm font-semibold text-[var(--egise-text)]">
                    {twosides.maxReportingFrequency}
                  </p>
                </div>
              </div>

              <div className="rounded-lg border border-sky-200 bg-sky-50 p-3 text-xs leading-5 text-sky-900 dark:border-sky-900/60 dark:bg-sky-950/20 dark:text-sky-200">
                TWOSIDES represents a statistical pharmacovigilance signal from
                adverse-event reporting data. A signal does not by itself
                establish causality or a clinical contraindication.
              </div>
            </div>
          ) : hasIngredientsEvaluated ? (
            /* State B: TWOSIDES was checked and no signal was found */
            <div className="mt-4 space-y-3">
              <div className="rounded-lg border border-[var(--egise-border)] bg-[var(--egise-background)] p-3.5">
                <p className="text-sm font-semibold text-[var(--egise-text)]">
                  No pharmacovigilance signal found in TWOSIDES.
                </p>

                <p className="mt-1.5 text-xs leading-5 text-[var(--egise-text-secondary)]">
                  No statistically notable pharmacovigilance signal was identified for this drug pair in the available TWOSIDES data.
                </p>
              </div>

              <div className="rounded-lg border border-[var(--egise-border)] bg-[var(--egise-background)] p-3 text-xs leading-5 text-[var(--egise-text-muted)]">
                <strong className="font-semibold text-[var(--egise-text)]">Clinical Caution:</strong>{" "}
                Absence of a TWOSIDES signal does not establish that the combination is safe or that no adverse effects can occur.
              </div>
            </div>
          ) : (
            /* State C: TWOSIDES data is genuinely unavailable / not returned */
            <div className="mt-4 space-y-3">
              <div className="rounded-lg border border-[var(--egise-border)] bg-[var(--egise-background)] p-3.5">
                <p className="text-sm font-semibold text-[var(--egise-text)]">
                  Pharmacovigilance Evidence Not Available
                </p>

                <p className="mt-1.5 text-xs leading-5 text-[var(--egise-text-secondary)]">
                  Pharmacovigilance data was not available for evaluation for this medication pair. Active ingredient identifiers could not be resolved to query the TWOSIDES repository.
                </p>
              </div>

              <div className="rounded-lg border border-[var(--egise-border)] bg-[var(--egise-background)] p-3 text-xs leading-5 text-[var(--egise-text-muted)]">
                <strong className="font-semibold text-[var(--egise-text)]">Clinical Caution:</strong>{" "}
                Absence of pharmacovigilance data does not indicate that the combination is safe, inactive, or free of adverse interaction risk.
              </div>
            </div>
          )}
        </section>

        {/* Consolidated Evidence & Sources Section */}
        <section
          id="explanation-sources"
          className="rounded-xl border border-[var(--egise-border)] bg-[var(--egise-card)] p-4 scroll-mt-4"
        >
          <div className="mb-3">
            <h4 className="text-sm font-semibold text-[var(--egise-text)]">
              Evidence & Sources
            </h4>
            <p className="mt-0.5 text-xs text-[var(--egise-text-muted)]">
              Primary scientific and regulatory data sources supporting this evaluation:
            </p>
          </div>

          {consolidatedSources.length > 0 ? (
            <div className="space-y-2.5">
              {consolidatedSources.map((source, index) => (
                <div
                  key={`${source.sourceName}-${source.sourceUrl ?? ""}-${source.sourceSection ?? ""}-${index}`}
                  className="rounded-lg border border-[var(--egise-border)] bg-[var(--egise-background)] p-3 text-xs"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <span className="font-semibold text-[var(--egise-text)]">
                        {source.sourceName}
                      </span>
                      {source.sourceVersion && (
                        <span className="ml-1.5 text-[var(--egise-text-muted)]">
                          ({source.sourceVersion})
                        </span>
                      )}
                      {source.sourceSection && (
                        <p className="mt-0.5 text-[var(--egise-text-secondary)]">
                          {source.sourceSection}
                        </p>
                      )}
                    </div>

                    {safeHttpUrl(source.sourceUrl) && (
                      <a
                        href={safeHttpUrl(source.sourceUrl)}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="font-medium text-[var(--egise-primary)] hover:underline inline-flex items-center gap-1"
                      >
                        <span>View source</span>
                        <svg className="h-3 w-3" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M10 6H6a2 2 0 00-2 2v10a2 2 0 002 2h10a2 2 0 002-2v-4M14 4h6m0 0v6m0-6L10 14" />
                        </svg>
                      </a>
                    )}
                  </div>

                  {source.supportedQuestions.length > 0 && (
                    <div className="mt-2.5 border-t border-[var(--egise-border)] pt-2">
                      <span className="text-[10px] font-bold uppercase tracking-wider text-[var(--egise-text-muted)]">
                        Supports:
                      </span>
                      <div className="mt-1 flex flex-wrap gap-1.5">
                        {source.supportedQuestions.map((q) => (
                          <span
                            key={q.qNumber}
                            className="inline-flex items-center rounded-md border border-[var(--egise-border)] bg-[var(--egise-card)] px-2 py-0.5 text-[11px] font-medium text-[var(--egise-text-secondary)]"
                          >
                            Q{q.qNumber}: {q.label}
                          </span>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              ))}
            </div>
          ) : (
            <p className="text-xs text-[var(--egise-text-muted)]">
              No external evidence sources were returned for this pair.
            </p>
          )}

          <p className="mt-3 text-[11px] leading-4 text-[var(--egise-text-muted)]">
            Provenance Note: AEGIS grounds findings in indexed clinical databases without modifying original source evidence.
          </p>
        </section>

        {/* Safety disclaimer */}
        <div className="rounded-xl border border-blue-200 bg-blue-50 p-4 text-xs leading-5 text-slate-700 dark:border-blue-900/60 dark:bg-blue-950/20 dark:text-slate-300">
          <strong className="text-[var(--egise-primary)]">
            Important:
          </strong>{" "}
          AEGIS presents information from indexed drug-interaction and
          pharmacovigilance sources. It does not replace professional medical
          advice, diagnosis, or treatment decisions.
        </div>
      </div>
    </Modal>
  );
}