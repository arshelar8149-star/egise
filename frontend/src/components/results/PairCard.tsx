import {
  getBrandDisplayState,
  getCleanGenericProductName,
} from "../../lib/utils";
import type { Medication, PairResult } from "../../types";

type PairCardProps = {
  pair: {
    first: Medication;
    second: Medication;
  };
  pairResult?: PairResult;
  onOpenDetails: (
    pairResult: PairResult,
    first: Medication,
    second: Medication,
  ) => void;
};

function getClassificationText(pairResult?: PairResult) {
  if (pairResult?.ddinterInteraction) {
    return `Interaction Classified: ${pairResult.ddinterInteraction.level}`;
  }

  if (pairResult?.interaction) {
    return "TWOSIDES PV Signal";
  }

  const isUnmapped =
    pairResult?.lookupStatus === "unmapped_ingredient" ||
    (pairResult &&
      (!pairResult.firstMedicationIngredients?.length ||
        !pairResult.secondMedicationIngredients?.length));

  if (isUnmapped) {
    return "Unmapped Concept";
  }

  return "No Supported Evidence";
}

export default function PairCard({
  pair,
  pairResult,
  onOpenDetails,
}: PairCardProps) {
  const ddinter = pairResult?.ddinterInteraction;
  const twosides = pairResult?.interaction;
  const clinicalExplanation = pairResult?.clinicalExplanation;

  const hasAnyEvidence = Boolean(
    ddinter || twosides || clinicalExplanation,
  );

  const isUnmapped =
    pairResult?.lookupStatus === "unmapped_ingredient" ||
    (pairResult &&
      (!pairResult.firstMedicationIngredients?.length ||
        !pairResult.secondMedicationIngredients?.length));

  const classification = getClassificationText(pairResult);

  const classificationClasses = ddinter
    ? ddinter.level === "Major"
      ? "border-rose-200 bg-rose-50 text-rose-800 dark:border-rose-900/60 dark:bg-rose-950/20 dark:text-rose-300"
      : ddinter.level === "Moderate"
        ? "border-orange-200 bg-orange-50 text-orange-800 dark:border-orange-900/60 dark:bg-orange-950/20 dark:text-orange-300"
        : ddinter.level === "Minor"
          ? "border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/20 dark:text-amber-300"
          : "border-[var(--egise-border)] bg-[var(--egise-background)] text-[var(--egise-text-secondary)]"
    : twosides
      ? "border-sky-200 bg-sky-50 text-sky-800 dark:border-sky-900/60 dark:bg-sky-950/20 dark:text-sky-300"
      : isUnmapped
        ? "border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/20 dark:text-amber-300"
        : "border-[var(--egise-border)] bg-[var(--egise-background)] text-[var(--egise-text-secondary)]";

  return (
    <article className="flex h-full flex-col rounded-xl border border-[var(--egise-border)] bg-[var(--egise-card)] shadow-sm transition-colors hover:border-[var(--egise-border-strong)] hover:bg-[var(--egise-card-hover)]">
      {/* =========================================================
          CARD HEADER
      ========================================================= */}
      <div className="border-b border-[var(--egise-border)] px-5 py-3.5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <div
              className={`inline-flex items-center rounded-md border px-2.5 py-1 text-xs font-semibold ${classificationClasses}`}
            >
              {classification}
            </div>

            {pairResult?.ingredientPairResults &&
              pairResult.ingredientPairResults.length > 1 && (
                <span className="inline-flex items-center rounded-md border border-[var(--egise-border)] bg-[var(--egise-background)] px-2 py-0.5 text-[10px] font-medium text-[var(--egise-text-muted)]">
                  {pairResult.ingredientPairResults.length} ingredient pairs
                </span>
              )}
          </div>

          <span className="font-mono text-xs text-[var(--egise-text-muted)]">
            {pair.first.rxNormCui} × {pair.second.rxNormCui}
          </span>
        </div>
      </div>

      {/* =========================================================
          DRUG PAIR
      ========================================================= */}
      <div className="px-5 pt-4">
        <div className="space-y-3">
          {(() => {
            const firstBrand = getBrandDisplayState(pair.first);
            const firstGeneric = getCleanGenericProductName(pair.first.name);
            return (
              <div className="flex items-start gap-3">
                <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-[var(--egise-primary)]" />

                <div className="min-w-0">
                  <div className="mb-1 flex flex-wrap items-center gap-1.5">
                    {firstBrand.isIdentified ? (
                      <span className="inline-flex items-center rounded bg-[var(--egise-primary-soft)] px-1.5 py-0.5 text-[10px] font-bold text-[var(--egise-primary)]">
                        Brand: {firstBrand.label}
                      </span>
                    ) : (
                      <span className="inline-flex items-center rounded border border-[var(--egise-border)] bg-[var(--egise-background)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--egise-text-muted)]">
                        {firstBrand.label}
                      </span>
                    )}
                  </div>

                  <p className="text-sm font-semibold leading-5 text-[var(--egise-text)] break-words">
                    {firstGeneric}
                  </p>

                  {pair.first.genericName && (
                    <p className="mt-0.5 text-xs text-[var(--egise-text-secondary)] break-words">
                      {pair.first.genericName}
                    </p>
                  )}
                </div>
              </div>
            );
          })()}

          <div className="ml-1 border-l border-dashed border-[var(--egise-border-strong)] py-0.5" />

          {(() => {
            const secondBrand = getBrandDisplayState(pair.second);
            const secondGeneric = getCleanGenericProductName(pair.second.name);
            return (
              <div className="flex items-start gap-3">
                <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-[var(--egise-secondary)]" />

                <div className="min-w-0">
                  <div className="mb-1 flex flex-wrap items-center gap-1.5">
                    {secondBrand.isIdentified ? (
                      <span className="inline-flex items-center rounded bg-[var(--egise-primary-soft)] px-1.5 py-0.5 text-[10px] font-bold text-[var(--egise-primary)]">
                        Brand: {secondBrand.label}
                      </span>
                    ) : (
                      <span className="inline-flex items-center rounded border border-[var(--egise-border)] bg-[var(--egise-background)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--egise-text-muted)]">
                        {secondBrand.label}
                      </span>
                    )}
                  </div>

                  <p className="text-sm font-semibold leading-5 text-[var(--egise-text)] break-words">
                    {secondGeneric}
                  </p>

                  {pair.second.genericName && (
                    <p className="mt-0.5 text-xs text-[var(--egise-text-secondary)] break-words">
                      {pair.second.genericName}
                    </p>
                  )}
                </div>
              </div>
            );
          })()}
        </div>
      </div>

      {/* =========================================================
          EVIDENCE SUMMARY
      ========================================================= */}
      <div className="flex-1 px-5 pt-4">
        <div className="space-y-3">
          {ddinter && (
            <div className="rounded-lg border border-[var(--egise-border)] bg-[var(--egise-background)] p-3">
              <span className="text-xs font-semibold text-[var(--egise-text)]">
                Interaction Classified
              </span>

              <p className="mt-1.5 text-xs leading-5 text-[var(--egise-text-secondary)]">
                {ddinter.level.toLowerCase() === "unknown"
                  ? "This pair is classified as an interaction of unknown severity."
                  : `This pair is classified as a ${ddinter.level.toLowerCase()} interaction.`}
              </p>
            </div>
          )}

          {twosides && (
            <div className="rounded-lg border border-[var(--egise-border)] bg-[var(--egise-background)] p-3">
              <span className="text-xs font-semibold text-[var(--egise-text)]">
                TWOSIDES PV Signal
              </span>

              <div className="mt-3 grid grid-cols-3 gap-2">
                <div>
                  <p className="text-[10px] font-semibold uppercase tracking-wider text-[var(--egise-text-muted)]">
                    Events
                  </p>

                  <p className="mt-0.5 text-xs font-semibold text-[var(--egise-text)]">
                    {twosides.eventCount.toLocaleString()}
                  </p>
                </div>

                <div>
                  <p className="text-[10px] font-semibold uppercase tracking-wider text-[var(--egise-text-muted)]">
                    Conditions
                  </p>

                  <p className="mt-0.5 text-xs font-semibold text-[var(--egise-text)]">
                    {twosides.conditionCount}
                  </p>
                </div>

                <div>
                  <p className="text-[10px] font-semibold uppercase tracking-wider text-[var(--egise-text-muted)]">
                    Max PRR
                  </p>

                  <p className="mt-0.5 text-xs font-semibold text-[var(--egise-text)]">
                    {twosides.maxPrr}
                  </p>
                </div>
              </div>

              <p className="mt-3 text-xs leading-5 text-[var(--egise-text-secondary)]">
                This safety signal alone does not prove that one medication
                caused the event.
              </p>
            </div>
          )}

          {clinicalExplanation && (
            <div className="rounded-lg border border-blue-200 bg-blue-50/70 p-3 dark:border-blue-900/50 dark:bg-blue-950/20">
              <p className="text-xs font-semibold text-[var(--egise-primary)]">
                Clinical Evidence Available
              </p>

              <p className="mt-1 text-xs leading-5 text-[var(--egise-text-secondary)]">
                A pair-specific clinical explanation is available for this
                interaction.
              </p>
            </div>
          )}

          {!hasAnyEvidence && isUnmapped && (
            <div className="rounded-lg border border-amber-200 bg-amber-50/70 p-3 dark:border-amber-900/50 dark:bg-amber-950/20">
              <span className="text-xs font-semibold text-amber-900 dark:text-amber-300">
                Unmapped Active Ingredient
              </span>

              <p className="mt-1 text-xs leading-5 text-amber-800 dark:text-amber-400">
                Active ingredients could not be resolved in RxNorm for one or both medications. Interaction screening could not be completed.
              </p>

              <p className="mt-2 text-xs leading-5 text-[var(--egise-text-muted)]">
                Missing mapping is not evidence of safety.
              </p>
            </div>
          )}

          {!hasAnyEvidence && !isUnmapped && (
            <div className="rounded-lg border border-[var(--egise-border)] bg-[var(--egise-background)] p-3">
              <p className="text-xs leading-5 text-[var(--egise-text-secondary)]">
                No supported interaction evidence was found for this pair in
                the currently indexed AEGIS sources.
              </p>

              <p className="mt-2 text-xs leading-5 text-[var(--egise-text-muted)]">
                This does not establish that no interaction exists.
              </p>
            </div>
          )}
        </div>
      </div>

      {/* =========================================================
          ACTION
      ========================================================= */}
      <div className="mt-4 border-t border-[var(--egise-border)] px-5 py-3.5">
        <button
          type="button"
          disabled={!pairResult}
          onClick={() => {
            if (pairResult) {
              onOpenDetails(
                pairResult,
                pair.first,
                pair.second,
              );
            }
          }}
          className="flex w-full items-center justify-center gap-2 rounded-lg border border-[var(--egise-border)] bg-[var(--egise-background)] px-3 py-2.5 text-xs font-semibold text-[var(--egise-text-secondary)] transition hover:border-[var(--egise-primary)] hover:bg-[var(--egise-primary-soft)] hover:text-[var(--egise-primary)] disabled:cursor-not-allowed disabled:opacity-50"
        >
          <span>View Interaction Explanation</span>

          <svg
            className="h-3.5 w-3.5"
            fill="none"
            viewBox="0 0 24 24"
            stroke="currentColor"
          >
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeWidth={2}
              d="M9 5l7 7-7 7"
            />
          </svg>
        </button>
      </div>
    </article>
  );
}
