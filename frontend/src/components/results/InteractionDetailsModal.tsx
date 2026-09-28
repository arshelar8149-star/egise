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

      {source && (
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

  /*
   * IMPORTANT:
   * These answers are intentionally derived only from evidence
   * already returned by the AEGIS backend.
   *
   * We do NOT invent mechanisms, symptoms, monitoring requirements,
   * patient-specific advice, or interaction types.
   */

  const hasInteractionEvidence = Boolean(ddinter || twosides);

  const severityAnswer = ddinter?.level
    ? `The interaction is classified as ${ddinter.level} by DDInter.`
    : twosides
      ? "A TWOSIDES pharmacovigilance signal is present, but TWOSIDES does not provide the DDInter clinical severity classification."
      : NOT_ESTABLISHED;

  const mainEffectAnswer = clinicalExplanation?.whatMayHappen
    ? clinicalExplanation.whatMayHappen
    : NOT_ESTABLISHED;

  const whyAnswer = clinicalExplanation?.whyItMatters
    ? clinicalExplanation.whyItMatters
    : NOT_ESTABLISHED;

  const symptomAnswer =
    clinicalExplanation?.whatToWatchFor?.length
      ? clinicalExplanation.whatToWatchFor.join(" ")
      : NOT_ESTABLISHED;

  const actionAnswer = clinicalExplanation?.recommendedAction
    ? clinicalExplanation.recommendedAction
    : NOT_ESTABLISHED;

  const sourceParts = [
    ddinter
      ? `${ddinter.sourceName} ${ddinter.sourceVersion}`
      : undefined,
    twosides
      ? `${twosides.sourceName} ${twosides.sourceVersion}`
      : undefined,
    clinicalExplanation
      ? `${clinicalExplanation.clinicalSource.sourceName} ${clinicalExplanation.clinicalSource.sourceVersion}`
      : undefined,
  ].filter(Boolean);

  const answers: Answer[] = [
    {
      question: "1. Is there an interaction?",
      answer: hasInteractionEvidence
        ? "Yes. AEGIS found supporting evidence for this medication pair in the currently indexed evidence sources."
        : "No supported interaction evidence was found in the currently indexed AEGIS sources. This does not prove that no interaction exists.",
      source: sourceParts.join(" • ") || "AEGIS indexed evidence",
      tone: hasInteractionEvidence ? "warning" : "default",
    },
    {
      question: "2. What is the severity?",
      answer: severityAnswer,
      source: ddinter
        ? `${ddinter.sourceName} ${ddinter.sourceVersion}`
        : twosides
          ? `${twosides.sourceName} ${twosides.sourceVersion}`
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
      source: clinicalExplanation
        ? `${clinicalExplanation.clinicalSource.sourceName} ${clinicalExplanation.clinicalSource.sourceVersion}`
        : undefined,
      tone: "default",
    },
    {
      question: "4. Why does it happen?",
      answer: whyAnswer,
      source: clinicalExplanation
        ? `${clinicalExplanation.clinicalSource.sourceName} ${clinicalExplanation.clinicalSource.sourceVersion}`
        : undefined,
    },
    {
      question: "5. What symptoms/effects can occur?",
      answer: symptomAnswer,
      source: clinicalExplanation
        ? `${clinicalExplanation.clinicalSource.sourceName} ${clinicalExplanation.clinicalSource.sourceVersion}`
        : undefined,
      tone: clinicalExplanation?.whatToWatchFor?.length
        ? "warning"
        : "default",
    },
    {
      question: "6. What type of interaction is it?",
      answer: NOT_ESTABLISHED,
      source:
        "No interaction mechanism/type field is currently provided by the indexed AEGIS evidence.",
    },
    {
      question: "7. What should be monitored?",
      answer: NOT_ESTABLISHED,
      source:
        "No pair-specific monitoring requirement is currently provided by the indexed AEGIS evidence.",
    },
    {
      question: "8. What should the user do?",
      answer: actionAnswer,
      source: clinicalExplanation
        ? `${clinicalExplanation.clinicalSource.sourceName} ${clinicalExplanation.clinicalSource.sourceVersion}`
        : undefined,
      tone: clinicalExplanation?.recommendedAction
        ? "warning"
        : "default",
    },
    {
      question: "9. What are the warning symptoms?",
      answer: symptomAnswer,
      source: clinicalExplanation
        ? `${clinicalExplanation.clinicalSource.sourceName} ${clinicalExplanation.clinicalSource.sourceVersion}`
        : undefined,
      tone: clinicalExplanation?.whatToWatchFor?.length
        ? "critical"
        : "default",
    },
    {
      question: "10. Does the patient's situation matter?",
      answer: NOT_ESTABLISHED,
      source:
        "No patient-specific population or clinical-context information is currently provided by the indexed AEGIS evidence.",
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

              {pairResult.firstMedicationIngredients?.length > 0 && (
                <p className="mt-1 text-[11px] text-[var(--egise-text-muted)]">
                  Ingredient CUIs:{" "}
                  <span className="font-mono">
                    {pairResult.firstMedicationIngredients.join(", ")}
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

              {pairResult.secondMedicationIngredients?.length > 0 && (
                <p className="mt-1 text-[11px] text-[var(--egise-text-muted)]">
                  Ingredient CUIs:{" "}
                  <span className="font-mono">
                    {pairResult.secondMedicationIngredients.join(", ")}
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

        {/* Ten questions */}
        <section>
          <div className="mb-3">
            <h4 className="text-base font-semibold text-[var(--egise-text)]">
              Interaction Explanation
            </h4>

            <p className="mt-1 text-xs leading-5 text-[var(--egise-text-muted)]">
              Each answer is generated from evidence currently available to
              AEGIS. Information that is not established in the indexed
              evidence is explicitly marked as not established.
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
              judgment by AEGIS.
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
        {clinicalExplanation && (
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
          AEGIS presents information from indexed drug-interaction and
          pharmacovigilance sources. It does not replace professional medical
          advice, diagnosis, or treatment decisions.
        </div>
      </div>
    </Modal>
  );
}