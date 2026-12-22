import { useMemo } from "react";
import {
  buildPairResultLookupMap,
  getBrandDisplayState,
  getCleanGenericProductName,
  getMedicationSelectionKey,
  lookupPairResult,
} from "../../lib/utils";
import type { Medication, PairResult } from "../../types";
import SeverityBadge from "../common/SeverityBadge";

type InteractionMatrixProps = {
  medications: Medication[];
  pairResults: PairResult[];
  onSelectPair: (
    pairResult: PairResult,
    first: Medication,
    second: Medication,
  ) => void;
};

export default function InteractionMatrix({
  medications,
  pairResults,
  onSelectPair,
}: InteractionMatrixProps) {
  const pairResultLookup = useMemo(
    () => buildPairResultLookupMap(pairResults),
    [pairResults],
  );

  if (medications.length < 2) {
    return (
      <div className="rounded-2xl border border-[var(--egise-border)] bg-[var(--egise-card)] p-8 text-center text-sm text-[var(--egise-text-secondary)]">
        Add at least 2 medications to view the medication interaction matrix.
      </div>
    );
  }

  return (
    <div className="overflow-hidden rounded-2xl border border-[var(--egise-border)] bg-[var(--egise-card)] shadow-sm">
      {/* Matrix Header & Legend */}
      <div className="border-b border-[var(--egise-border)] p-5 sm:p-6">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h3 className="text-base font-bold text-[var(--egise-text)]">
              Medication Interaction Matrix
            </h3>

            <p className="mt-1 text-xs text-[var(--egise-text-secondary)]">
              Compare each of the {medications.length} selected medications
              with the others. Select a cell to view the evidence for that
              pair.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="font-semibold text-[var(--egise-text-muted)]">
              Legend:
            </span>

            <span className="rounded-md border border-rose-200 bg-rose-50 px-2 py-0.5 font-bold text-rose-800 dark:border-rose-900/60 dark:bg-rose-950/30 dark:text-rose-300">
              Major
            </span>

            <span className="rounded-md border border-orange-200 bg-orange-50 px-2 py-0.5 font-bold text-orange-800 dark:border-orange-900/60 dark:bg-orange-950/30 dark:text-orange-300">
              Moderate
            </span>

            <span className="rounded-md border border-amber-200 bg-amber-50 px-2 py-0.5 font-bold text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-amber-300">
              Minor
            </span>

            <span className="rounded-md border border-sky-200 bg-sky-50 px-2 py-0.5 font-bold text-sky-800 dark:border-sky-900/60 dark:bg-sky-950/30 dark:text-sky-300">
              PV signal
            </span>

            <span className="rounded-md border border-amber-200 bg-amber-50 px-2 py-0.5 font-medium text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-amber-300">
              Unmapped
            </span>

            <span className="rounded-md border border-[var(--egise-border)] bg-[var(--egise-background)] px-2 py-0.5 text-[var(--egise-text-muted)]">
              No supported evidence
            </span>
          </div>
        </div>
      </div>

      {/* Mobile horizontal scroll hint */}
      <div className="flex items-center justify-end px-5 pt-2 text-[11px] text-[var(--egise-text-muted)] sm:hidden">
        <span>← Scroll horizontally for more drugs →</span>
      </div>

      {/* Table Container */}
      <div className="max-h-[560px] overflow-auto p-4 [scrollbar-gutter:stable]">
        <table
          className="w-full min-w-[640px] border-collapse text-left text-xs"
          aria-label="Pairwise medication interaction matrix"
        >
          <caption className="sr-only">
            Pairwise comparison of selected medications showing DDInter severity classifications, TWOSIDES pharmacovigilance signals, unmapped concepts, or absence of indexed evidence.
          </caption>
          <thead>
            <tr>
              <th
                scope="col"
                className="sticky left-0 top-0 z-30 border-b border-r border-[var(--egise-border)] bg-[var(--egise-card)] p-3 text-xs font-bold uppercase tracking-wider text-[var(--egise-text-muted)]"
              >
                Medication
              </th>

              {medications.map((colMed) => {
                const colKey = getMedicationSelectionKey(colMed);
                const colBrand = getBrandDisplayState(colMed);
                const colGeneric = getCleanGenericProductName(colMed.name);
                const colTitle = colBrand.isIdentified
                  ? `${colBrand.label} — ${colGeneric}`
                  : colGeneric;

                return (
                  <th
                    key={colKey}
                    scope="col"
                    className="sticky top-0 z-20 min-w-36 border-b border-[var(--egise-border)] bg-[var(--egise-card)] p-3 text-center font-bold text-[var(--egise-text)] shadow-2xs"
                  >
                    {colBrand.isIdentified && (
                      <div className="mb-0.5 truncate text-[10px] font-bold text-[var(--egise-primary)]">
                        {colBrand.label}
                      </div>
                    )}
                    <div className="mx-auto max-w-44 truncate" title={colTitle}>
                      {colGeneric}
                    </div>

                    <span className="mt-0.5 block font-mono text-xs text-[var(--egise-text-muted)]">
                      CUI {colMed.rxNormCui}
                    </span>
                  </th>
                );
              })}
            </tr>
          </thead>

          <tbody>
            {medications.map((rowMed) => {
              const rowKey = getMedicationSelectionKey(rowMed);
              const rowBrand = getBrandDisplayState(rowMed);
              const rowGeneric = getCleanGenericProductName(rowMed.name);
              const rowTitle = rowBrand.isIdentified
                ? `${rowBrand.label} — ${rowGeneric}`
                : rowGeneric;

              return (
                <tr
                  key={rowKey}
                  className="border-b border-[var(--egise-border)] transition-colors hover:bg-[var(--egise-card-hover)]"
                >
                  {/* Row Header */}
                  <th
                    scope="row"
                    className="sticky left-0 z-10 border-r border-[var(--egise-border)] bg-[var(--egise-card)] p-3 text-xs font-bold text-[var(--egise-text)]"
                  >
                    {rowBrand.isIdentified && (
                      <div className="mb-0.5 truncate text-[10px] font-bold text-[var(--egise-primary)]">
                        {rowBrand.label}
                      </div>
                    )}
                    <div className="max-w-48 truncate" title={rowTitle}>
                      {rowGeneric}
                    </div>

                    <span className="block font-mono text-xs text-[var(--egise-text-muted)]">
                      CUI {rowMed.rxNormCui}
                    </span>
                  </th>

                  {/* Matrix Cells */}
                  {medications.map((colMed) => {
                    const colKey = getMedicationSelectionKey(colMed);
                    const isDiagonal = rowKey === colKey;

                    if (isDiagonal) {
                      return (
                        <td
                          key={colKey}
                          className="select-none bg-[var(--egise-background)] p-3 text-center text-[var(--egise-text-muted)]"
                        >
                          —
                        </td>
                      );
                    }

                    const pairResult = lookupPairResult(
                      pairResultLookup,
                      rowMed,
                      colMed,
                    );

                    const ddinter = pairResult?.ddinterInteraction;
                    const twosides = pairResult?.interaction;
                    const isUnmapped =
                      pairResult?.lookupStatus === "unmapped_ingredient" ||
                      Boolean(
                        pairResult &&
                          (!pairResult.firstMedicationIngredients?.length ||
                            !pairResult.secondMedicationIngredients?.length),
                      );
                    const cellStatusLabel = isUnmapped
                      ? "Unmapped concept"
                      : ddinter?.level
                        ? `DDInter ${ddinter.level}`
                        : twosides
                          ? "TWOSIDES pharmacovigilance signal"
                          : "No supported evidence identified";

                    return (
                      <td
                        key={colKey}
                        className="p-1.5 text-center"
                      >
                        {pairResult ? (
                          <button
                            type="button"
                            onClick={() => onSelectPair(pairResult, rowMed, colMed)}
                            aria-label={`View interaction evidence for ${rowGeneric} and ${colMed.name}: ${cellStatusLabel}`}
                            className="flex w-full cursor-pointer items-center justify-center rounded-lg p-1 transition-colors hover:bg-[var(--egise-primary-soft)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--egise-primary)] active:scale-95"
                          >
                            <SeverityBadge
                              type="combined"
                              level={ddinter?.level}
                              hasTwosides={Boolean(twosides)}
                              isUnmapped={isUnmapped}
                              size="sm"
                              className="w-full justify-center py-1"
                            />
                          </button>
                        ) : (
                          <div className="p-1">
                            <SeverityBadge
                              type="combined"
                              level={undefined}
                              hasTwosides={false}
                              isUnmapped={false}
                              size="sm"
                              className="w-full justify-center py-1 opacity-75"
                            />
                          </div>
                        )}
                      </td>
                    );
                })}
              </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--egise-border)] bg-[var(--egise-background)] px-5 py-3 text-xs text-[var(--egise-text-muted)]">
        <span>
          Select a cell to view the evidence and source links for that pair.
          TWOSIDES PV signals represent statistical reporting associations and do not establish causality.
        </span>

        <span>
          Diagonal cells (—) compare a medication with itself.
        </span>
      </div>
    </div>
  );
}
