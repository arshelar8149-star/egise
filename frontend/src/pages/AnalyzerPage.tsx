import MedicationSearch from "../components/analyzer/MedicationSearch";
import MedicationTray from "../components/analyzer/MedicationTray";
import { AnalysisLoadingState } from "../components/common/LoadingSkeleton";
import DisclaimerBanner from "../components/layout/DisclaimerBanner";
import type { Medication } from "../types";

type AnalyzerPageProps = {
  selectedMedications: Medication[];
  onSelectMedication: (medication: Medication) => void;
  onRemoveMedication: (rxNormCui: string) => void;
  onClearAll: () => void;
  onAnalyze: () => void;
  onCancelAnalysis?: () => void;
  isAnalyzing: boolean;
  error: string | null;
  hasAnalyzed: boolean;
  onViewResults: () => void;
  regimenNotice?: string | null;
};

export default function AnalyzerPage({
  selectedMedications,
  onSelectMedication,
  onRemoveMedication,
  onClearAll,
  onAnalyze,
  onCancelAnalysis,
  isAnalyzing,
  error,
  hasAnalyzed,
  onViewResults,
  regimenNotice,
}: AnalyzerPageProps) {
  const count = selectedMedications.length;
  const pairCount = (count * (count - 1)) / 2;
  const canAnalyze = count >= 2 && !isAnalyzing;

  return (
    <div className="space-y-8">
      {/* =========================================================
          PAGE HEADER
      ========================================================== */}
      <div>
        <div className="flex items-center gap-2">
          <span className="h-2 w-2 rounded-full bg-[var(--egise-primary)]" />

          <p className="text-xs font-bold uppercase tracking-widest text-[var(--egise-primary)]">
            Interactive Regimen Workflow
          </p>
        </div>

        <h1 className="mt-2 text-2xl font-black tracking-tight text-[var(--egise-text)] sm:text-3xl">
          Polypharmacy Interaction Analyzer
        </h1>

        <p className="mt-2 max-w-3xl text-sm leading-6 text-[var(--egise-text-secondary)]">
          Search and select medications to check for potential drug
          interactions.
        </p>
      </div>

      {/* =========================================================
          MAIN ANALYSIS BUILDER
      ========================================================== */}
      <div className="grid gap-6 lg:grid-cols-12">
        {/* =======================================================
            LEFT COLUMN
        ======================================================== */}
        <div className="space-y-6 lg:col-span-5">
          {/* Search Card */}
          <div className="rounded-2xl border border-[var(--egise-border)] bg-[var(--egise-card)] p-5 shadow-sm sm:p-6">
            <MedicationSearch
              selectedMedications={selectedMedications}
              onSelectMedication={onSelectMedication}
            />

            <div className="mt-6 border-t border-[var(--egise-border)] pt-4 text-xs leading-5 text-[var(--egise-text-secondary)]">
              <span className="font-semibold text-[var(--egise-text)]">
                Search Guidance:
              </span>

              <p className="mt-1">
                Search by medication brand or generic name, then select the
                medication you want to analyze.
              </p>
            </div>
          </div>

          {/* Clinical Disclaimer */}
          <DisclaimerBanner compact />
        </div>

        {/* =======================================================
            RIGHT COLUMN
        ======================================================== */}
        <div className="space-y-6 lg:col-span-7">
          {/* Medication Tray */}
          <div className="rounded-2xl border border-[var(--egise-border)] bg-[var(--egise-card)] shadow-sm">
            <MedicationTray
              selectedMedications={selectedMedications}
              onRemoveMedication={onRemoveMedication}
              onClearAll={onClearAll}
            />
          </div>

          {/* =====================================================
              REGIMEN MODIFIED NOTICE BANNER
          ====================================================== */}
          {regimenNotice && !error && (
            <div
              role="status"
              className="rounded-2xl border border-sky-200 bg-sky-50/90 p-4 text-xs text-sky-900 shadow-sm dark:border-sky-900/60 dark:bg-sky-950/30 dark:text-sky-200"
            >
              <div className="flex items-start gap-2.5">
                <svg
                  className="mt-0.5 h-4 w-4 shrink-0 text-sky-600 dark:text-sky-400"
                  fill="none"
                  viewBox="0 0 24 24"
                  stroke="currentColor"
                >
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeWidth={2}
                    d="M13 16h-1v-4h-1m1-4h.01M12 3a9 9 0 100 18 9 9 0 000-18z"
                  />
                </svg>

                <div>
                  <p className="font-bold text-sky-950 dark:text-sky-200">
                    Regimen Modified
                  </p>

                  <p className="mt-1 text-sky-800 dark:text-sky-300">
                    {regimenNotice}
                  </p>
                </div>
              </div>
            </div>
          )}

          {/* =====================================================
              ERROR BANNER
          ====================================================== */}
          {error && (
            <div className="rounded-2xl border border-rose-200 bg-rose-50 p-4 text-xs text-rose-700 dark:border-rose-900/60 dark:bg-rose-950/30 dark:text-rose-200">
              <div className="flex items-start gap-2.5">
                <svg
                  className="mt-0.5 h-4 w-4 shrink-0 text-rose-600 dark:text-rose-400"
                  fill="none"
                  viewBox="0 0 24 24"
                  stroke="currentColor"
                >
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeWidth={2}
                    d="M12 8v4m0 4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z"
                  />
                </svg>

                <div>
                  <p className="font-bold text-rose-700 dark:text-rose-300">
                    Analysis Request Notice
                  </p>

                  <p className="mt-1 text-rose-700/80 dark:text-rose-200/80">
                    {error}
                  </p>
                </div>
              </div>
            </div>
          )}

          {/* =====================================================
              ANALYSIS ACTION CONTROLS
          ====================================================== */}
          <div className="flex flex-col items-center justify-between gap-4 rounded-2xl border border-[var(--egise-border)] bg-[var(--egise-card)] p-5 shadow-sm sm:flex-row">
            <div className="text-xs leading-5 text-[var(--egise-text-secondary)]">
              {count < 2 ? (
                <span>
                  Add at least{" "}
                  <strong className="font-semibold text-[var(--egise-text)]">
                    2 medications
                  </strong>{" "}
                  to enable polypharmacy analysis.
                </span>
              ) : (
                <span>
                  Ready to check{" "}
                  <strong className="font-semibold text-[var(--egise-text)]">
                    {pairCount} medication pairs
                  </strong>{" "}
                  across {count} selected medications.
                </span>
              )}
            </div>

            <div className="flex w-full items-center gap-3 sm:w-auto">
              {/* Existing Results */}
              {hasAnalyzed && (
                <button
                  type="button"
                  onClick={onViewResults}
                  className="rounded-xl border border-[var(--egise-border)] bg-[var(--egise-background)] px-4 py-3 text-xs font-semibold text-[var(--egise-text-secondary)] transition hover:border-[var(--egise-primary)] hover:text-[var(--egise-primary)]"
                >
                  View Existing Results →
                </button>
              )}

              {/* Analyze Button */}
              <button
                type="button"
                onClick={onAnalyze}
                disabled={!canAnalyze}
                className="flex flex-1 items-center justify-center gap-2 rounded-xl bg-[var(--egise-primary)] px-6 py-3 text-xs font-bold text-white shadow-sm transition hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40 active:scale-[0.98] sm:flex-initial"
              >
                {isAnalyzing ? (
                  <>
                    <div className="h-4 w-4 animate-spin rounded-full border-2 border-white border-t-transparent" />

                    <span>Analyzing Regimen...</span>
                  </>
                ) : (
                  <>
                    <svg
                      className="h-4 w-4"
                      fill="none"
                      viewBox="0 0 24 24"
                      stroke="currentColor"
                    >
                      <path
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        strokeWidth={2.5}
                        d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z"
                      />
                    </svg>

                    <span>Check Polypharmacy Interactions</span>
                  </>
                )}
              </button>
            </div>
          </div>

          {/* Loading Animation */}
          {isAnalyzing && <AnalysisLoadingState onCancel={onCancelAnalysis} />}
        </div>
      </div>
    </div>
  );
}
