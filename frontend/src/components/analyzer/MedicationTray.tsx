import DosageFormVisual from "../common/DosageFormVisual";
import { parseRxNormConcept } from "../../lib/rxNormParser";
import {
  getBrandDisplayState,
  getCleanGenericProductName,
  getMedicationSelectionKey,
} from "../../lib/utils";
import type { Medication } from "../../types";

type MedicationTrayProps = {
  selectedMedications: Medication[];
  onRemoveMedication: (rxNormCui: string) => void;
  onClearAll: () => void;
};

export default function MedicationTray({
  selectedMedications,
  onRemoveMedication,
  onClearAll,
}: MedicationTrayProps) {
  const count = selectedMedications.length;
  const pairCount = (count * (count - 1)) / 2;

  return (
    <div className="rounded-2xl border border-[var(--egise-border)] bg-[var(--egise-card)] p-5 shadow-sm sm:p-6">
      {/* Top Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--egise-border)] pb-4">
        <div>
          <div className="flex items-center gap-2.5">
            <h3 className="text-base font-bold text-[var(--egise-text)]">
              Selected Medication Regimen
            </h3>

            <span className="rounded-full bg-[var(--egise-primary-soft)] px-2.5 py-0.5 text-xs font-bold text-[var(--egise-primary)] ring-1 ring-[var(--egise-primary)]/20">
              {count} {count === 1 ? "medication" : "medications"}
            </span>
          </div>

          <p className="mt-0.5 text-xs text-[var(--egise-text-secondary)]">
            {count} medications selected · {pairCount} medication pairs to
            evaluate
          </p>
        </div>

        {count > 0 && (
          <button
            type="button"
            onClick={onClearAll}
            className="rounded-lg px-2.5 py-1 text-xs font-medium text-[var(--egise-text-secondary)] ring-1 ring-[var(--egise-border)] transition hover:bg-rose-50 hover:text-rose-600 hover:ring-rose-200 dark:hover:bg-rose-950/30 dark:hover:text-rose-300 dark:hover:ring-rose-900/60"
          >
            Clear Tray
          </button>
        )}
      </div>

      {/* Selected Items List */}
      {count > 0 ? (
        <>
          {count > 6 && (
            <p className="mt-2 text-[11px] text-[var(--egise-text-muted)]">
              Scroll to review all {count} medications in this regimen.
            </p>
          )}

          <div
            className={`mt-3.5 grid gap-3.5 sm:grid-cols-2 sm:gap-4 lg:grid-cols-3 ${
              count > 6
                ? "max-h-[520px] overflow-y-auto pr-1 overscroll-contain"
                : ""
            }`}
          >
            {selectedMedications.map((medication, idx) => {
              const selectionKey = getMedicationSelectionKey(medication);
              const genericProductName = getCleanGenericProductName(medication.name);
              const brandState = getBrandDisplayState(medication);
              const parsed = parseRxNormConcept(genericProductName);
              const dosageForm = medication.dosageForm || parsed.dosageForm;
              const route = medication.route || parsed.route;
              const strength =
                parsed.ingredients && parsed.ingredients.length > 1 && parsed.strength
                  ? parsed.strength
                  : medication.strength || parsed.strength;
              const category =
                medication.dosageFormCategory || parsed.dosageFormCategory || "Other";

              const formBadge = dosageForm
                ? route
                  ? `${dosageForm} • ${route}`
                  : dosageForm
                : "Dosage form not established";

              const hasAssociatedBrands =
                !brandState.isIdentified &&
                Array.isArray(medication.brandNames) &&
                medication.brandNames.length > 0;

              // Prefer parsed combination ingredients (clean name + strength, no dosage form leak)
              const constituentIngredients =
                parsed.ingredients && parsed.ingredients.length > 1
                  ? parsed.ingredients.map((ing) =>
                      ing.strength ? `${ing.name} (${ing.strength})` : ing.name,
                    )
                  : medication.genericName && medication.genericName.includes(" / ")
                    ? medication.genericName
                        .split(" / ")
                        .map((s) => s.trim())
                        .filter(Boolean)
                    : [];
              const isCombinationProduct = constituentIngredients.length > 1;

              return (
                <div
                  key={selectionKey}
                  className="group relative flex flex-col justify-between rounded-xl border border-[var(--egise-border)] bg-[var(--egise-background)] p-4 transition hover:border-[var(--egise-border-strong)] hover:bg-[var(--egise-card-hover)] hover:shadow-sm"
                >
                  <div>
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex items-center gap-2">
                        <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[var(--egise-primary-soft)] text-[10px] font-bold text-[var(--egise-primary)] ring-1 ring-[var(--egise-primary)]/20">
                          {idx + 1}
                        </span>

                        <DosageFormVisual
                          category={category}
                          dosageForm={dosageForm}
                          size="sm"
                        />
                      </div>

                      <button
                        type="button"
                        onClick={() => onRemoveMedication(selectionKey)}
                        className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-[var(--egise-text-muted)] transition hover:bg-rose-50 hover:text-rose-600 active:bg-rose-100 sm:h-8 sm:w-8 dark:hover:bg-rose-950/40 dark:hover:text-rose-300 -mr-1 -mt-1 sm:mr-0 sm:mt-0"
                        title={`Remove ${brandState.isIdentified ? `${brandState.label} (${genericProductName})` : genericProductName}`}
                        aria-label={`Remove ${brandState.isIdentified ? `${brandState.label} (${genericProductName})` : genericProductName}`}
                      >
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
                            d="M6 18L18 6M6 6l12 12"
                          />
                        </svg>
                      </button>
                    </div>

                    <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                      {brandState.isIdentified ? (
                        <span className="inline-flex items-center rounded-md border border-[var(--egise-primary)]/25 bg-[var(--egise-primary-soft)] px-2 py-0.5 text-[11px] font-bold text-[var(--egise-primary)]">
                          Brand: {brandState.label}
                        </span>
                      ) : hasAssociatedBrands ? (
                        <span className="inline-flex items-center rounded-md border border-[var(--egise-border)] bg-[var(--egise-card)] px-2 py-0.5 text-[11px] font-medium text-[var(--egise-text-secondary)]">
                          Generic (SCD)
                        </span>
                      ) : (
                        <span className="inline-flex items-center rounded-md border border-[var(--egise-border)] bg-[var(--egise-card)] px-2 py-0.5 text-[11px] font-medium text-[var(--egise-text-muted)]">
                          {brandState.label}
                        </span>
                      )}
                    </div>

                    <h4 className="mt-1.5 text-sm font-semibold leading-snug text-[var(--egise-text)] transition group-hover:text-[var(--egise-primary)] break-words">
                      {genericProductName}
                    </h4>

                    <div className="mt-2 flex flex-wrap items-center gap-1.5 text-xs">
                      {strength && (
                        <span className="rounded-md bg-[var(--egise-card)] px-2 py-0.5 font-medium text-[var(--egise-primary)] ring-1 ring-[var(--egise-border)]">
                          {strength}
                        </span>
                      )}

                      <span className="rounded-md bg-[var(--egise-card)] px-2 py-0.5 text-[var(--egise-text-secondary)] ring-1 ring-[var(--egise-border)] break-words">
                        {formBadge}
                      </span>
                    </div>

                    {isCombinationProduct ? (
                      <div className="mt-2 rounded-lg border border-sky-200/80 bg-sky-50/70 p-2 text-xs dark:border-sky-900/50 dark:bg-sky-950/30">
                        <div className="flex items-center gap-1.5 font-semibold text-sky-900 dark:text-sky-200">
                          <span className="h-1.5 w-1.5 rounded-full bg-sky-500" />
                          <span>Combination Product ({constituentIngredients.length} Active Ingredients)</span>
                        </div>
                        <div className="mt-1 flex flex-wrap gap-1">
                          {constituentIngredients.map((ing) => (
                            <span
                              key={ing}
                              className="rounded bg-white/90 px-1.5 py-0.5 text-[11px] font-medium text-sky-900 shadow-2xs ring-1 ring-sky-300/50 dark:bg-slate-900 dark:text-sky-200 dark:ring-sky-800"
                            >
                              {ing}
                            </span>
                          ))}
                        </div>
                      </div>
                    ) : (
                      medication.genericName && (
                        <p className="mt-1.5 text-xs text-[var(--egise-text-secondary)] break-words">
                          Generic:{" "}
                          <span className="text-[var(--egise-text)]">
                            {medication.genericName}
                          </span>
                        </p>
                      )
                    )}
                  </div>

                  <div className="mt-3 flex items-center justify-between border-t border-[var(--egise-border)] pt-2.5 text-xs">
                    <span className="text-[var(--egise-text-muted)]">
                      {medication.conceptType === "SBD"
                        ? "RxNorm SBD CUI:"
                        : "RxNorm CUI:"}
                    </span>

                    <span className="font-mono font-medium text-[var(--egise-primary)]">
                      {medication.rxNormCui}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        </>
      ) : (
        <div className="my-6 rounded-xl border border-dashed border-[var(--egise-border-strong)] bg-[var(--egise-background)] p-8 text-center">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-[var(--egise-primary-soft)] text-[var(--egise-primary)] ring-1 ring-[var(--egise-primary)]/15">
            <svg
              className="h-6 w-6"
              fill="none"
              viewBox="0 0 24 24"
              stroke="currentColor"
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth={1.5}
                d="M19.428 15.428a2 2 0 00-1.022-.547l-2.387-.477a6 6 0 00-3.86.517l-.318.158a6 6 0 01-3.86.517L6.05 15.21a2 2 0 00-1.806.547M8 4h8l-1 1v5.172a2 2 0 00.586 1.414l5 5c1.26 1.26.367 3.414-1.415 3.414H4.828c-1.782 0-2.674-2.154-1.414-3.414l5-5A2 2 0 009 10.172V5L8 4z"
              />
            </svg>
          </div>

          <p className="mt-3 text-sm font-semibold text-[var(--egise-text)]">
            Medication Tray is Empty
          </p>

          <p className="mx-auto mt-1 max-w-sm text-xs leading-5 text-[var(--egise-text-secondary)]">
            Use the search box above to add medications from the RxNorm
            database.
          </p>
        </div>
      )}
    </div>
  );
}
