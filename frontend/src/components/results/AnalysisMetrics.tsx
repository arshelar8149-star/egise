import type { PairResult } from "../../types";

type AnalysisMetricsProps = {
  medicationCount: number;
  pairCount: number;
  pairResults: PairResult[];
  twosidesCount: number;
};

export default function AnalysisMetrics({
  medicationCount,
  pairCount,
  pairResults,
  twosidesCount,
}: AnalysisMetricsProps) {
  const ddinterPairs = pairResults.filter((p) => Boolean(p.ddinterInteraction));

  const ddinterMajor = ddinterPairs.filter(
    (p) => p.ddinterInteraction?.level === "Major",
  ).length;

  const ddinterModerate = ddinterPairs.filter(
    (p) => p.ddinterInteraction?.level === "Moderate",
  ).length;

  const ddinterMinor = ddinterPairs.filter(
    (p) => p.ddinterInteraction?.level === "Minor",
  ).length;

  const clinicalExplanationsCount = pairResults.filter((p) =>
    Boolean(p.clinicalExplanation),
  ).length;

  return (
    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
      {/* Total Medications */}
      <div className="flex h-full min-h-[140px] flex-col rounded-2xl border border-[var(--egise-border)] bg-[var(--egise-card)] p-5 shadow-sm transition hover:bg-[var(--egise-card-hover)]">
        <div className="flex items-center justify-between">
          <p className="text-xs font-bold uppercase tracking-wider text-[var(--egise-text-secondary)]">
            Medications
          </p>

          <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-[var(--egise-primary-soft)] text-[var(--egise-primary)]">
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
                d="M19 11H5m14 0a2 2 0 012 2v6a2 2 0 01-2 2H5a2 2 0 01-2-2v-6a2 2 0 012-2m14 0V9a2 2 0 00-2-2M5 11V9a2 2 0 012-2m0 0V5a2 2 0 012-2h6a2 2 0 012 2v2M7 7h10"
              />
            </svg>
          </span>
        </div>

        <div className="mt-3 flex items-baseline gap-2">
          <p className="text-3xl font-black text-[var(--egise-text)]">
            {medicationCount}
          </p>

          <span className="text-xs text-[var(--egise-text-muted)]">
            Medications analyzed
          </span>
        </div>

        <p className="mt-auto pt-2 text-xs text-[var(--egise-text-secondary)]">
          Active regimen drugs analyzed
        </p>
      </div>

      {/* Pairs Evaluated */}
      <div className="flex h-full min-h-[140px] flex-col rounded-2xl border border-[var(--egise-border)] bg-[var(--egise-card)] p-5 shadow-sm transition hover:bg-[var(--egise-card-hover)]">
        <div className="flex items-center justify-between">
          <p className="text-xs font-bold uppercase tracking-wider text-[var(--egise-text-secondary)]">
            Pairs Evaluated
          </p>

          <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-[var(--egise-primary-soft)] text-[var(--egise-primary)]">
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
                d="M8 7h12m0 0l-4-4m4 4l-4 4m0 6H4m0 0l4 4m-4-4l4-4"
              />
            </svg>
          </span>
        </div>

        <div className="mt-3 flex items-baseline gap-2">
          <p className="text-3xl font-black text-[var(--egise-text)]">
            {pairCount}
          </p>

          <span className="text-xs text-[var(--egise-text-muted)]">
            Combinations
          </span>
        </div>
      </div>

      {/* DDInter Clinical Findings */}
      <div className="flex h-full min-h-[140px] flex-col rounded-2xl border border-[var(--egise-border)] bg-[var(--egise-card)] p-5 shadow-sm transition hover:bg-[var(--egise-card-hover)]">
        <div className="flex items-center justify-between">
          <p className="text-xs font-bold uppercase tracking-wider text-[var(--egise-text-secondary)]">
            DDInter Curated DDIs
          </p>

          <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-rose-50 text-rose-600 dark:bg-rose-950/30 dark:text-rose-300">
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
                d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z"
              />
            </svg>
          </span>
        </div>

        <div className="mt-3 flex items-baseline gap-2">
          <p className="text-3xl font-black text-[var(--egise-text)]">
            {ddinterPairs.length}
          </p>

          <span className="text-xs text-[var(--egise-text-muted)]">
            Evidence identified
          </span>
        </div>

        <div className="mt-auto flex flex-wrap items-center gap-1.5 pt-2 text-xs">
          {ddinterMajor > 0 && (
            <span className="font-semibold text-rose-600 dark:text-rose-400">
              {ddinterMajor} Major
            </span>
          )}

          {ddinterModerate > 0 && (
            <span className="font-semibold text-amber-600 dark:text-amber-400">
              {ddinterModerate} Moderate
            </span>
          )}

          {ddinterMinor > 0 && (
            <span className="font-semibold text-yellow-700 dark:text-yellow-400">
              {ddinterMinor} Minor
            </span>
          )}

          {ddinterPairs.length === 0 && (
            <span className="text-[var(--egise-text-muted)]">
              0 curated interactions
            </span>
          )}
        </div>
      </div>

      {/* TWOSIDES Pharmacovigilance */}
      <div className="flex h-full min-h-[140px] flex-col rounded-2xl border border-[var(--egise-border)] bg-[var(--egise-card)] p-5 shadow-sm transition hover:bg-[var(--egise-card-hover)]">
        <div className="flex items-center justify-between">
          <p className="text-xs font-bold uppercase tracking-wider text-[var(--egise-text-secondary)]">
            TWOSIDES PV Signals
          </p>

          <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-[var(--egise-primary-soft)] text-[var(--egise-primary)]">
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
                d="M9 19v-6a2 2 0 00-2-2H5a2 2 0 00-2 2v6a2 2 0 002 2h2a2 2 0 002-2zm0 0V9a2 2 0 012-2h2a2 2 0 012 2v10m-6 0a2 2 0 002 2h2a2 2 0 002-2m0 0V5a2 2 0 012-2h2a2 2 0 012 2v14a2 2 0 01-2 2h-2a2 2 0 01-2-2z"
              />
            </svg>
          </span>
        </div>

        <div className="mt-3 flex items-baseline gap-2">
          <p className="text-3xl font-black text-[var(--egise-text)]">
            {twosidesCount}
          </p>

          <span className="text-xs text-[var(--egise-text-muted)]">
            Signals matched
          </span>
        </div>

        <p className="mt-auto pt-2 text-xs text-[var(--egise-text-secondary)]">
          {clinicalExplanationsCount} structured clinical guides
        </p>
      </div>
    </div>
  );
}
