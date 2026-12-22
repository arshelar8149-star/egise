import { useEffect, useState } from "react";

type LoadingSkeletonProps = {
  className?: string;
};

export default function LoadingSkeleton({ className = "h-4 w-full" }: LoadingSkeletonProps) {
  return (
    <div
      className={`animate-pulse rounded-lg bg-[var(--egise-border)] ${className}`}
      aria-hidden="true"
    />
  );
}

type AnalysisLoadingStateProps = {
  onCancel?: () => void;
};

export function AnalysisLoadingState({ onCancel }: AnalysisLoadingStateProps) {
  const [elapsedSeconds, setElapsedSeconds] = useState(0);

  useEffect(() => {
    const timer = window.setInterval(() => {
      setElapsedSeconds((prev) => prev + 1);
    }, 1000);
    return () => window.clearInterval(timer);
  }, []);

  return (
    <div className="flex flex-col items-center justify-center rounded-2xl border border-[var(--egise-border)] bg-[var(--egise-card)] p-12 text-center shadow-lg transition-colors">
      <div className="relative mb-5 flex h-16 w-16 items-center justify-center">
        <div className="absolute inset-0 rounded-full border-2 border-[var(--egise-primary)]/20" />
        <div className="absolute inset-0 animate-spin rounded-full border-2 border-transparent border-t-[var(--egise-primary)] border-r-[var(--egise-primary)]" />
        <svg
          className="h-7 w-7 text-[var(--egise-primary)] animate-pulse"
          fill="none"
          viewBox="0 0 24 24"
          stroke="currentColor"
          strokeWidth={2}
        >
          <path
            strokeLinecap="round"
            strokeLinejoin="round"
            d="M19.428 15.428a2 2 0 00-1.022-.547l-2.387-.477a6 6 0 00-3.86.517l-.318.158a6 6 0 01-3.86.517L6.05 15.21a2 2 0 00-1.806.547M8 4h8l-1 1v5.172a2 2 0 00.586 1.414l5 5c1.26 1.26.367 3.414-1.415 3.414H4.828c-1.782 0-2.674-2.154-1.414-3.414l5-5A2 2 0 009 10.172V5L8 4z"
          />
        </svg>
      </div>

      <h4 className="text-base font-bold text-[var(--egise-text)]">
        Cross-Referencing Polypharmacy Evidence
      </h4>
      <p className="mt-1.5 max-w-sm text-xs text-[var(--egise-text-secondary)]">
        Mapping RxNorm clinical drugs to active ingredients, interrogating DDInter curated DDI databases,
        and querying TWOSIDES pharmacovigilance signals...
      </p>

      <p className="mt-3 text-xs font-medium text-[var(--egise-text-muted)]" aria-live="polite">
        Elapsed: {elapsedSeconds}s
        {elapsedSeconds >= 10
          ? " · Server may be waking up or evaluating a larger regimen."
          : ""}
      </p>

      <div className="mt-4 flex items-center gap-2">
        <span className="h-2 w-2 rounded-full bg-[var(--egise-primary)] animate-bounce" />
        <span className="h-2 w-2 rounded-full bg-[var(--egise-secondary)] animate-bounce [animation-delay:0.2s]" />
        <span className="h-2 w-2 rounded-full bg-[var(--egise-primary)]/60 animate-bounce [animation-delay:0.4s]" />
      </div>

      {onCancel && (
        <button
          type="button"
          onClick={onCancel}
          className="mt-6 rounded-lg border border-[var(--egise-border)] bg-[var(--egise-background)] px-4 py-2 text-xs font-semibold text-[var(--egise-text-secondary)] transition hover:border-rose-300 hover:bg-rose-50 hover:text-rose-700 dark:hover:border-rose-900 dark:hover:bg-rose-950/30 dark:hover:text-rose-300"
        >
          Cancel Analysis
        </button>
      )}
    </div>
  );
}
