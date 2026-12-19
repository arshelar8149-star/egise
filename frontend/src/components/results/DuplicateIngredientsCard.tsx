import {
  getBrandDisplayState,
  getCleanGenericProductName,
} from "../../lib/utils";
import type { DuplicateIngredientFinding } from "../../types";

type DuplicateIngredientsCardProps = {
  duplicateIngredients: DuplicateIngredientFinding[];
  hasAnalyzed: boolean;
};

function formatDimensionBadges(
  finding: DuplicateIngredientFinding,
): Array<{ label: string; toneClass: string }> {
  const badges: Array<{ label: string; toneClass: string }> = [];
  const d = finding.duplicationDimensions;

  if (d.involvesCombinationProduct) {
    badges.push({
      label: "Combination Product Overlap",
      toneClass:
        "border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-amber-300",
    });
  }
  if (d.multipleBrandsOrProducts) {
    badges.push({
      label: "Multiple Brands / Products",
      toneClass:
        "border-orange-200 bg-orange-50 text-orange-800 dark:border-orange-900/60 dark:bg-orange-950/30 dark:text-orange-300",
    });
  }
  if (d.differentStrengths) {
    badges.push({
      label: "Different Strengths",
      toneClass:
        "border-sky-200 bg-sky-50 text-sky-800 dark:border-sky-900/60 dark:bg-sky-950/30 dark:text-sky-300",
    });
  }
  if (d.differentDosageForms) {
    badges.push({
      label: "Different Dosage Forms",
      toneClass:
        "border-[var(--egise-border)] bg-[var(--egise-background)] text-[var(--egise-text-secondary)]",
    });
  }
  if (d.differentRoutes) {
    badges.push({
      label: "Different Routes",
      toneClass:
        "border-[var(--egise-border)] bg-[var(--egise-background)] text-[var(--egise-text-secondary)]",
    });
  }

  return badges;
}

export default function DuplicateIngredientsCard({
  duplicateIngredients,
  hasAnalyzed,
}: DuplicateIngredientsCardProps) {
  if (!hasAnalyzed) {
    return null;
  }

  if (duplicateIngredients.length === 0) {
    return (
      <section
        aria-label="Duplicate Active Ingredient Detection"
        className="rounded-2xl border border-[var(--egise-border)] bg-[var(--egise-card)] p-4 shadow-sm"
      >
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-3">
            <div className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900/60 dark:bg-emerald-950/30 dark:text-emerald-300">
              <svg
                className="h-4 w-4"
                fill="none"
                viewBox="0 0 24 24"
                stroke="currentColor"
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth={2}
                  d="M5 13l4 4L19 7"
                />
              </svg>
            </div>
            <div>
              <h2 className="text-sm font-semibold text-[var(--egise-text)]">
                No Exact Duplicate Active Ingredients Detected
              </h2>
              <p className="mt-0.5 text-xs leading-5 text-[var(--egise-text-secondary)]">
                Selected medications do not share an identical canonical RxNorm active ingredient. Exact ingredient duplication is evaluated separately from therapeutic-class overlap.
              </p>
            </div>
          </div>

          <span className="inline-flex shrink-0 items-center rounded-md border border-[var(--egise-border)] bg-[var(--egise-background)] px-2.5 py-1 text-xs font-medium text-[var(--egise-text-muted)]">
            0 duplicate groups
          </span>
        </div>
      </section>
    );
  }

  return (
    <section
      aria-label="Duplicate Active Ingredient Detection"
      className="space-y-4 rounded-2xl border border-amber-200 bg-[var(--egise-card)] p-5 shadow-sm dark:border-amber-900/60"
    >
      <div className="flex flex-col gap-3 border-b border-[var(--egise-border)] pb-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="flex items-start gap-3">
          <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-amber-200 bg-amber-50 text-amber-700 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-300">
            <svg
              className="h-4 w-4"
              fill="none"
              viewBox="0 0 24 24"
              stroke="currentColor"
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth={2}
                d="M12 9v2m0 4h.01M10.29 3.86L1.82 18a2 2 0 001.71 3h16.94a2 2 0 001.71-3L13.71 3.86a2 2 0 00-3.42 0z"
              />
            </svg>
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-base font-semibold text-[var(--egise-text)]">
                Duplicate Active Ingredients Detected
              </h2>
              <span className="inline-flex items-center rounded-md border border-amber-200 bg-amber-50 px-2 py-0.5 text-xs font-semibold text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-amber-300">
                {duplicateIngredients.length} shared ingredient
                {duplicateIngredients.length === 1 ? "" : "s"}
              </span>
            </div>
            <p className="mt-1 text-xs leading-5 text-[var(--egise-text-secondary)]">
              Two or more medications in your regimen resolve to the exact same canonical RxNorm active ingredient. This checks identical ingredient overlap only (distinct from drug-drug interactions and therapeutic-class overlap).
            </p>
          </div>
        </div>

        <span className="inline-flex shrink-0 items-center rounded-md border border-[var(--egise-border)] bg-[var(--egise-background)] px-2.5 py-1 text-[11px] font-medium text-[var(--egise-text-secondary)]">
          Basis: Canonical RxNorm CUI
        </span>
      </div>

      <div className="space-y-4">
        {duplicateIngredients.map((finding) => {
          const badges = formatDimensionBadges(finding);

          return (
            <div
              key={finding.ingredientRxNormCui}
              className="rounded-xl border border-[var(--egise-border)] bg-[var(--egise-background)]/60 p-4"
            >
              <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="text-sm font-bold capitalize text-[var(--egise-text)]">
                    {finding.ingredientName}
                  </h3>
                  <span className="rounded-md bg-[var(--egise-primary-soft)] px-2 py-0.5 font-mono text-xs font-semibold text-[var(--egise-primary)]">
                    Ingredient RxCUI: {finding.ingredientRxNormCui}
                  </span>
                  <span className="rounded-md border border-[var(--egise-border)] bg-[var(--egise-card)] px-2 py-0.5 text-xs font-semibold text-[var(--egise-text-secondary)]">
                    {finding.medicationCount} medications
                  </span>
                </div>

                {badges.length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {badges.map((badge) => (
                      <span
                        key={badge.label}
                        className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[11px] font-medium ${badge.toneClass}`}
                      >
                        {badge.label}
                      </span>
                    ))}
                  </div>
                )}
              </div>

              <p className="mt-2.5 text-xs leading-5 text-[var(--egise-text-secondary)]">
                {finding.explanation}
              </p>

              <div className="mt-3 grid gap-2 sm:grid-cols-2">
                {finding.medications.map((med, idx) => {
                  const brandState = getBrandDisplayState({
                    selectedBrand: med.selectedBrand,
                    brandLabel: med.brandLabel,
                    displayName: med.displayName,
                  });
                  const genericProductName =
                    med.genericProductName ||
                    getCleanGenericProductName(med.displayName);

                  return (
                    <div
                      key={med.selectionKey || `${med.requestedIdentifier}-${idx}`}
                      className="rounded-lg border border-[var(--egise-border)] bg-[var(--egise-card)] px-3 py-2.5 text-xs"
                    >
                      <div className="mb-1 flex flex-wrap items-center gap-1.5">
                        {brandState.isIdentified ? (
                          <span className="rounded bg-[var(--egise-primary-soft)] px-1.5 py-0.5 text-[11px] font-bold text-[var(--egise-primary)]">
                            Brand: {brandState.label}
                          </span>
                        ) : (
                          <span className="rounded border border-[var(--egise-border)] bg-[var(--egise-background)] px-1.5 py-0.5 text-[11px] font-medium text-[var(--egise-text-muted)]">
                            {brandState.label}
                          </span>
                        )}
                      </div>

                      <p className="font-semibold text-[var(--egise-text)] break-words">
                        {genericProductName}
                      </p>

                      {med.genericName && (
                        <p className="mt-0.5 text-[11px] text-[var(--egise-text-secondary)] break-words">
                          Generic / Active ingredients: {med.genericName}
                        </p>
                      )}

                      <div className="mt-1.5 flex flex-wrap gap-1.5 text-[11px] text-[var(--egise-text-secondary)]">
                        {med.strength && (
                          <span className="rounded border border-[var(--egise-border)] px-1.5 py-0.5">
                            Strength: {med.strength}
                          </span>
                        )}
                        {med.dosageForm && (
                          <span className="rounded border border-[var(--egise-border)] px-1.5 py-0.5">
                            Form: {med.dosageForm}
                          </span>
                        )}
                        {med.route && (
                          <span className="rounded border border-[var(--egise-border)] px-1.5 py-0.5">
                            Route: {med.route}
                          </span>
                        )}
                        {med.isCombinationProduct && (
                          <span className="rounded border border-amber-200 bg-amber-50 px-1.5 py-0.5 font-medium text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-amber-300">
                            Combination ({med.allIngredientNames.join(" + ")})
                          </span>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>

              {finding.clinicalContextNotice && (
                <div className="mt-3 rounded-lg border border-sky-200 bg-sky-50/80 px-3 py-2 text-xs leading-5 text-sky-900 dark:border-sky-900/60 dark:bg-sky-950/30 dark:text-sky-200">
                  <span className="font-semibold">Formulation Context: </span>
                  {finding.clinicalContextNotice}
                </div>
              )}

              {finding.evidence.length > 0 && (
                <div className="mt-2.5 flex flex-wrap items-center gap-2 text-[11px] text-[var(--egise-text-muted)]">
                  <span>Source:</span>
                  {finding.evidence.map((ev) => (
                    <span
                      key={`${ev.sourceName}-${ev.ingredientRxNormCui}`}
                      className="font-mono"
                    >
                      {ev.sourceName} — {ev.sourceSection}
                    </span>
                  ))}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}
