import { getRiskLevel } from "../../lib/utils";
import type { Medication, PairResult } from "../../types";
import Modal from "../common/Modal";
import SeverityBadge from "../common/SeverityBadge";

type InteractionDetailsModalProps = {
  isOpen: boolean;
  onClose: () => void;
  pairResult?: PairResult;
  firstMedication?: Medication;
  secondMedication?: Medication;
};

const NOT_ESTABLISHED =
  "Not established in the available evidence.";

type Answer = {
  question: string;
  answer: string;
  source?: string;
  tone?: "default" | "positive" | "warning" | "critical";
};

function AnswerCard({
  question,
  answer,
  source,
  tone = "default",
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
    <div className={`rounded-xl border p-4 ${toneClasses}`}>
      <p className="text-sm font-semibold text-[var(--egise-text)]">
        {question}
      </p>

      <p className="mt-2 text-sm leading-6 text-[var(--egise-text-secondary)]">
        {answer}
      </p>

      {source && answer !== NOT_ESTABLISHED && (
        <p className="mt-3 border-t border-[var(--egise-border)] pt-2 text-[11px] text-[var(--egise-text-muted)]">
          Source: {source}
        </p>
      )}
    </div>
  );
}

export default function InteractionDetailsModal({
  isOpen,
  onClose,
  pairResult,
  firstMedication,
  secondMedication,
}: InteractionDetailsModalProps) {
  if (!pairResult || !firstMedication || !secondMedication) {
    return null;
  }

  const ddinter = pairResult.ddinterInteraction;
  const twosides = pairResult.interaction;
  const clinicalExplanation = pairResult.clinicalExplanation;
  const twosidesRisk = getRiskLevel(twosides);

  const hasInteractionEvidence = Boolean(ddinter || twosides);

  const structuredAnswers = clinicalExplanation?.answers;

  const isDirectOrder =
    pairResult.firstMedicationRxNormCui === firstMedication.rxNormCui;
  const firstMedIngredients = isDirectOrder
    ? pairResult.firstMedicationIngredients
    : pairResult.secondMedicationIngredients;
  const secondMedIngredients = isDirectOrder
    ? pairResult.secondMedicationIngredients
    : pairResult.firstMedicationIngredients;

  const severityAnswer =
    structuredAnswers?.severity?.answer ??
    (ddinter?.level
      ? `The interaction is classified as ${ddinter.level} by DDInter.`
      : twosides
        ? "A TWOSIDES pharmacovigilance signal is present, but TWOSIDES does not provide the DDInter clinical severity classification."
        : NOT_ESTABLISHED);

  const mainEffectAnswer =
    structuredAnswers?.mainEffect?.answer ??
    clinicalExplanation?.whatMayHappen ??
    NOT_ESTABLISHED;

  const whyAnswer =
    structuredAnswers?.whyItHappens?.answer ??
    clinicalExplanation?.whyItMatters ??
    NOT_ESTABLISHED;

  const symptomAnswer =
    structuredAnswers?.symptomsAndEffects?.answer ??
    (clinicalExplanation?.whatToWatchFor?.length
      ? clinicalExplanation.whatToWatchFor.join(" ")
      : NOT_ESTABLISHED);

  const actionAnswer =
    structuredAnswers?.whatToDo?.answer ??
    clinicalExplanation?.recommendedAction ??
    NOT_ESTABLISHED;

  const sourceParts = [
    ddinter
      ? `${ddinter.sourceName} ${ddinter.sourceVersion}`
      : undefined,
    twosides
      ? `${twosides.sourceName} ${twosides.sourceVersion}`
      : undefined,
    clinicalExplanation?.clinicalSource
      ? `${clinicalExplanation.clinicalSource.sourceName} ${clinicalExplanation.clinicalSource.sourceVersion}`
      : undefined,
  ].filter(Boolean);

  const clinicalSource = clinicalExplanation?.clinicalSource
    ? `${clinicalExplanation.clinicalSource.sourceName} ${clinicalExplanation.clinicalSource.sourceVersion}`
    : undefined;

  const answers: Answer[] = [
    {
      question: "1. Is there an interaction?",
      answer:
        structuredAnswers?.isInteraction?.answer ??
        (hasInteractionEvidence
          ? "Yes. EGISE found supporting evidence for this medication pair in the currently indexed evidence sources."
          : "No supported interaction evidence was found in the currently indexed EGISE sources. This does not prove that no interaction exists."),
      source:
        structuredAnswers?.isInteraction?.answer !== NOT_ESTABLISHED
          ? structuredAnswers?.isInteraction?.evidenceSource ??
            (sourceParts.join(" • ") || "EGISE indexed evidence")
          : undefined,
      tone: hasInteractionEvidence ? "warning" : "default",
    },

    {
      question: "2. What is the severity?",
      answer: severityAnswer,
      source:
        severityAnswer !== NOT_ESTABLISHED
          ? structuredAnswers?.severity?.evidenceSource ??
            (ddinter
              ? `${ddinter.sourceName} ${ddinter.sourceVersion}`
              : twosides
                ? `${twosides.sourceName} ${twosides.sourceVersion}`
                : undefined)
          : undefined,
      tone:
        ddinter?.level?.toLowerCase() === "major"
          ? "critical"
          : ddinter?.level?.toLowerCase() === "moderate"
            ? "warning"
            : "default",
    },

    {
      question: "3. What is the main effect?",
      answer: mainEffectAnswer,
      source:
        mainEffectAnswer !== NOT_ESTABLISHED
          ? structuredAnswers?.mainEffect?.evidenceSource ?? clinicalSource
          : undefined,
    },

    {
      question: "4. Why does it happen?",
      answer: whyAnswer,
      source:
        whyAnswer !== NOT_ESTABLISHED
          ? structuredAnswers?.whyItHappens?.evidenceSource ?? clinicalSource
          : undefined,
    },

    {
      question: "5. What symptoms/effects can occur?",
      answer: symptomAnswer,
      source:
        symptomAnswer !== NOT_ESTABLISHED
          ? structuredAnswers?.symptomsAndEffects?.evidenceSource ?? clinicalSource
          : undefined,
      tone:
        symptomAnswer !== NOT_ESTABLISHED
          ? "warning"
          : "default",
    },

    {
      question: "6. How quickly can it occur?",
      answer:
        structuredAnswers?.onset?.answer ??
        NOT_ESTABLISHED,
      source:
        structuredAnswers?.onset?.answer !== NOT_ESTABLISHED
          ? structuredAnswers?.onset?.evidenceSource
          : undefined,
    },

    {
      question: "7. What type of interaction is it?",
      answer:
        structuredAnswers?.interactionType?.answer ??
        NOT_ESTABLISHED,
      source:
        structuredAnswers?.interactionType?.answer !== NOT_ESTABLISHED
          ? structuredAnswers?.interactionType?.evidenceSource
          : undefined,
    },

    {
      question: "8. What happens to drug levels?",
      answer:
        structuredAnswers?.drugLevelEffect?.answer ??
        NOT_ESTABLISHED,
      source:
        structuredAnswers?.drugLevelEffect?.answer !== NOT_ESTABLISHED
          ? structuredAnswers?.drugLevelEffect?.evidenceSource
          : undefined,
    },

    {
      question: "9. What should be monitored?",
      answer:
        structuredAnswers?.monitoring?.answer ??
        NOT_ESTABLISHED,
      source:
        structuredAnswers?.monitoring?.answer !== NOT_ESTABLISHED
          ? structuredAnswers?.monitoring?.evidenceSource
          : undefined,
    },

    {
      question: "10. What should the user do?",
      answer: actionAnswer,
      source:
        actionAnswer !== NOT_ESTABLISHED
          ? structuredAnswers?.whatToDo?.evidenceSource ?? clinicalSource
          : undefined,
      tone:
        actionAnswer !== NOT_ESTABLISHED
          ? "warning"
          : "default",
    },

    {
      question: "11. Are there warning symptoms?",
      answer:
        structuredAnswers?.warningSymptoms?.answer ??
        NOT_ESTABLISHED,
      source:
        structuredAnswers?.warningSymptoms?.answer &&
        structuredAnswers.warningSymptoms.answer !== NOT_ESTABLISHED
          ? structuredAnswers?.warningSymptoms?.evidenceSource ?? clinicalSource
          : undefined,
      tone:
        structuredAnswers?.warningSymptoms?.answer &&
        structuredAnswers.warningSymptoms.answer !== NOT_ESTABLISHED
          ? "critical"
          : "default",
    },

    {
      question: "12. Does the patient's situation matter?",
      answer:
        structuredAnswers?.patientFactors?.answer ??
        NOT_ESTABLISHED,
      source:
        structuredAnswers?.patientFactors?.answer !== NOT_ESTABLISHED
          ? structuredAnswers?.patientFactors?.evidenceSource
          : undefined,
    },
  ];

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title="Interaction Explanation"
      subtitle="Evidence-grounded answers for this specific medication pair"
      maxWidth="3xl"
    >
      <div className="space-y-6">
        {/* Medication pair */}
        <section className="rounded-xl border border-[var(--egise-border)] bg-[var(--egise-card)] p-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <p className="text-[10px] font-bold uppercase tracking-wider text-[var(--egise-primary)]">
                First Medication
              </p>

              <h3 className="mt-1 text-sm font-semibold text-[var(--egise-text)]">
                {firstMedication.name}
              </h3>

              <p className="mt-1 text-xs text-[var(--egise-text-muted)]">
                RxNorm CUI:{" "}
                <span className="font-mono text-[var(--egise-text-secondary)]">
                  {firstMedication.rxNormCui}
                </span>
              </p>

              {firstMedIngredients?.length > 0 && (
                <p className="mt-1 text-[11px] text-[var(--egise-text-muted)]">
                  Ingredient CUIs:{" "}
                  <span className="font-mono">
                    {firstMedIngredients.join(", ")}
                  </span>
                </p>
              )}
            </div>

            <div className="sm:border-l sm:border-[var(--egise-border)] sm:pl-4">
              <p className="text-[10px] font-bold uppercase tracking-wider text-[var(--egise-secondary)]">
                Second Medication
              </p>

              <h3 className="mt-1 text-sm font-semibold text-[var(--egise-text)]">
                {secondMedication.name}
              </h3>

              <p className="mt-1 text-xs text-[var(--egise-text-muted)]">
                RxNorm CUI:{" "}
                <span className="font-mono text-[var(--egise-text-secondary)]">
                  {secondMedication.rxNormCui}
                </span>
              </p>

              {secondMedIngredients?.length > 0 && (
                <p className="mt-1 text-[11px] text-[var(--egise-text-muted)]">
                  Ingredient CUIs:{" "}
                  <span className="font-mono">
                    {secondMedIngredients.join(", ")}
                  </span>
                </p>
              )}
            </div>
          </div>
        </section>

        {/* Interaction status */}
        <section className="rounded-xl border border-[var(--egise-border)] bg-[var(--egise-card)] p-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="text-xs font-medium text-[var(--egise-text-muted)]">
                Evidence assessment
              </p>

              <p className="mt-1 text-sm font-semibold text-[var(--egise-text)]">
                {hasInteractionEvidence
                  ? "Supporting interaction evidence found"
                  : "No supported interaction evidence found"}
              </p>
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
            ) : (
              <span className="rounded-md border border-[var(--egise-border)] bg-[var(--egise-background)] px-2.5 py-1 text-xs text-[var(--egise-text-muted)]">
                No classified evidence
              </span>
            )}
          </div>
        </section>

        {/* Interaction Explanation */}
        <section>
          <div className="mb-3">
            <h4 className="text-base font-semibold text-[var(--egise-text)]">
              Interaction Explanation
            </h4>

            <p className="mt-1 text-xs leading-5 text-[var(--egise-text-muted)]">
              Answers are based only on evidence currently available to EGISE.
              Information that is not established in the indexed evidence is
              explicitly marked as not established.
            </p>
          </div>

          <div className="space-y-3">
            {answers.map((item) => (
              <AnswerCard
                key={item.question}
                question={item.question}
                answer={item.answer}
                source={item.source}
                tone={item.tone}
              />
            ))}
          </div>
        </section>

        {/* DDInter evidence */}
        {ddinter && (
          <section className="rounded-xl border border-[var(--egise-border)] bg-[var(--egise-card)] p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="text-sm font-semibold text-[var(--egise-text)]">
                  Interaction Classified: {ddinter.level}
                </p>

                <p className="mt-1 text-xs text-[var(--egise-text-muted)]">
                  DDInter curated interaction evidence
                </p>
              </div>

              <SeverityBadge
                type="ddinter"
                level={ddinter.level}
                size="md"
              />
            </div>

            <div className="mt-4 grid gap-3 sm:grid-cols-3">
              <div className="rounded-lg border border-[var(--egise-border)] bg-[var(--egise-background)] p-3">
                <p className="text-[10px] font-semibold uppercase text-[var(--egise-text-muted)]">
                  Drug A
                </p>

                <p className="mt-1 text-xs font-medium text-[var(--egise-text)]">
                  {ddinter.drugA}
                </p>
              </div>

              <div className="rounded-lg border border-[var(--egise-border)] bg-[var(--egise-background)] p-3">
                <p className="text-[10px] font-semibold uppercase text-[var(--egise-text-muted)]">
                  Drug B
                </p>

                <p className="mt-1 text-xs font-medium text-[var(--egise-text)]">
                  {ddinter.drugB}
                </p>
              </div>

              <div className="rounded-lg border border-[var(--egise-border)] bg-[var(--egise-background)] p-3">
                <p className="text-[10px] font-semibold uppercase text-[var(--egise-text-muted)]">
                  Source
                </p>

                <p className="mt-1 text-xs font-medium text-[var(--egise-text)]">
                  {ddinter.sourceName} {ddinter.sourceVersion}
                </p>
              </div>
            </div>

            <p className="mt-3 text-[11px] leading-5 text-[var(--egise-text-muted)]">
              DDInter classification is displayed as source-derived
              interaction evidence. It is not an independent clinical
              judgment by EGISE.
            </p>
          </section>
        )}

        {/* TWOSIDES evidence */}
        {twosides && (
          <section className="rounded-xl border border-[var(--egise-border)] bg-[var(--egise-card)] p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="text-sm font-semibold text-[var(--egise-text)]">
                  TWOSIDES PV Signal
                </p>

                <p className="mt-1 text-xs text-[var(--egise-text-muted)]">
                  Pharmacovigilance signal — not proof of causality
                </p>
              </div>

              <SeverityBadge
                type="twosides"
                risk={twosidesRisk}
                size="md"
              />
            </div>

            <div className="mt-4 grid gap-3 sm:grid-cols-4">
              <div className="rounded-lg border border-[var(--egise-border)] bg-[var(--egise-background)] p-3">
                <p className="text-[10px] font-semibold uppercase text-[var(--egise-text-muted)]">
                  Reported Events
                </p>

                <p className="mt-1 text-sm font-semibold text-[var(--egise-text)]">
                  {twosides.eventCount.toLocaleString()}
                </p>
              </div>

              <div className="rounded-lg border border-[var(--egise-border)] bg-[var(--egise-background)] p-3">
                <p className="text-[10px] font-semibold uppercase text-[var(--egise-text-muted)]">
                  Conditions
                </p>

                <p className="mt-1 text-sm font-semibold text-[var(--egise-text)]">
                  {twosides.conditionCount.toLocaleString()}
                </p>
              </div>

              <div className="rounded-lg border border-[var(--egise-border)] bg-[var(--egise-background)] p-3">
                <p className="text-[10px] font-semibold uppercase text-[var(--egise-text-muted)]">
                  Max PRR
                </p>

                <p className="mt-1 text-sm font-semibold text-[var(--egise-text)]">
                  {twosides.maxPrr}
                </p>
              </div>

              <div className="rounded-lg border border-[var(--egise-border)] bg-[var(--egise-background)] p-3">
                <p className="text-[10px] font-semibold uppercase text-[var(--egise-text-muted)]">
                  Max Frequency
                </p>

                <p className="mt-1 text-sm font-semibold text-[var(--egise-text)]">
                  {twosides.maxReportingFrequency}
                </p>
              </div>
            </div>

            <div className="mt-4 rounded-lg border border-sky-200 bg-sky-50 p-3 text-xs leading-5 text-sky-900 dark:border-sky-900/60 dark:bg-sky-950/20 dark:text-sky-200">
              TWOSIDES represents a statistical pharmacovigilance signal from
              adverse-event reporting data. A signal does not by itself
              establish causality or a clinical contraindication.
            </div>
          </section>
        )}

        {/* Clinical source */}
        {clinicalExplanation?.clinicalSource && (
          <section className="rounded-xl border border-[var(--egise-border)] bg-[var(--egise-card)] p-4">
            <div className="flex items-center justify-between gap-3">
              <div>
                <p className="text-sm font-semibold text-[var(--egise-text)]">
                  Clinical Evidence Source
                </p>

                <p className="mt-1 text-xs text-[var(--egise-text-muted)]">
                  {clinicalExplanation.clinicalSource.sourceName}{" "}
                  {clinicalExplanation.clinicalSource.sourceVersion}
                </p>
              </div>

              <a
                href={clinicalExplanation.clinicalSource.sourceUrl}
                target="_blank"
                rel="noreferrer"
                className="text-xs font-semibold text-[var(--egise-primary)] hover:underline"
              >
                Read source
              </a>
            </div>

            <p className="mt-3 text-xs text-[var(--egise-text-muted)]">
              Section:{" "}
              {clinicalExplanation.clinicalSource.sourceSection}
            </p>
          </section>
        )}

        {/* Safety disclaimer */}
        <div className="rounded-xl border border-blue-200 bg-blue-50 p-4 text-xs leading-5 text-slate-700 dark:border-blue-900/60 dark:bg-blue-950/20 dark:text-slate-300">
          <strong className="text-[var(--egise-primary)]">
            Important:
          </strong>{" "}
          EGISE presents information from indexed drug-interaction and
          pharmacovigilance sources. It does not replace professional medical
          advice, diagnosis, or treatment decisions.
        </div>
      </div>
    </Modal>
  );
}