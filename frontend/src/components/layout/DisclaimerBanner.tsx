type DisclaimerBannerProps = {
  compact?: boolean;
  simplified?: boolean;
};

export default function DisclaimerBanner({
  compact = false,
  simplified = false,
}: DisclaimerBannerProps) {
  if (compact) {
    return (
      <div className="rounded-xl border border-blue-200 bg-blue-50 px-4 py-3 text-xs leading-relaxed text-slate-600 shadow-sm dark:border-blue-900/60 dark:bg-blue-950/30 dark:text-slate-300">
        <div className="flex items-start gap-2.5">
          <svg
            className="mt-0.5 h-4 w-4 shrink-0 text-[var(--egise-primary)]"
            fill="none"
            viewBox="0 0 24 24"
            stroke="currentColor"
            strokeWidth={2}
          >
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z"
            />
          </svg>

          <p>
            <strong className="font-semibold text-[var(--egise-primary)]">
              Clinical Research Notice:
            </strong>{" "}
            Evidence is compiled from scientific repositories (DDInter,
            TWOSIDES, RxNorm). UI severity tags are research indicators, not
            medical advice. Always consult a licensed clinical specialist.
          </p>
        </div>
      </div>
    );
  }

  if (simplified) {
    return (
      <div className="rounded-2xl border border-blue-200 bg-blue-50/80 p-5 shadow-sm dark:border-blue-900/60 dark:bg-blue-950/30">
        <div className="flex items-start gap-3.5">
          <div className="rounded-xl border border-blue-200 bg-blue-100 p-2 text-[var(--egise-primary)] dark:border-blue-800 dark:bg-blue-900/50 dark:text-blue-300">
            <svg
              className="h-5 w-5"
              fill="none"
              viewBox="0 0 24 24"
              stroke="currentColor"
              strokeWidth={2}
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z"
              />
            </svg>
          </div>

          <div className="space-y-1.5 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
            <h4 className="text-sm font-bold text-blue-800 dark:text-blue-300">
              Clinical Research Notice
            </h4>

            <p>
              AEGIS summarizes curated interaction evidence and
              pharmacovigilance signals for research and learning.
            </p>

            <ul className="list-disc space-y-1 pl-4 text-slate-600 dark:text-slate-300">
              <li>
                Pharmacovigilance signals are based on reported adverse-event
                patterns and do not establish causation.
              </li>

              <li>
                Curated interaction evidence and severity classifications are
                source-derived, not individualized patient advice.
              </li>

              <li>
                No matching evidence does not prove that an interaction does
                not exist.
              </li>
            </ul>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="rounded-2xl border border-blue-200 bg-blue-50/80 p-5 shadow-sm dark:border-blue-900/60 dark:bg-blue-950/30">
      <div className="flex items-start gap-3.5">
        {/* Medical warning icon */}
        <div className="rounded-xl border border-blue-200 bg-blue-100 p-2 text-[var(--egise-primary)] dark:border-blue-800 dark:bg-blue-900/50 dark:text-blue-300">
          <svg
            className="h-5 w-5"
            fill="none"
            viewBox="0 0 24 24"
            stroke="currentColor"
            strokeWidth={2}
          >
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z"
            />
          </svg>
        </div>

        <div className="space-y-1.5 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
          {/* Header */}
          <div className="flex flex-wrap items-center gap-2">
            <h4 className="text-sm font-bold text-blue-800 dark:text-blue-300">
              Institutional Medical &amp; Regulatory Safety Notice
            </h4>

            <span className="rounded-md bg-blue-800 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-white dark:bg-blue-500 dark:text-slate-950">
              Research Prototype
            </span>
          </div>

          {/* Introduction */}
          <p>
            AEGIS provides research-oriented polypharmacy analysis synthesized
            from NIH RxNorm ontologies, curated peer-reviewed DDI databases
            (DDInter), and statistical adverse event pharmacovigilance data
            (TWOSIDES).
          </p>

          {/* Safety points */}
          <ul className="list-disc space-y-1 pl-4 text-slate-600 dark:text-slate-300">
            <li>
              <strong className="text-blue-700 dark:text-blue-300">
                Pharmacovigilance signals:
              </strong>{" "}
              TWOSIDES results reflect reporting disproportionality in
              post-marketing registries (FDA FAERS). A signal does not
              establish causation or verify an in-vivo clinical interaction.
            </li>

            <li>
              <strong className="text-blue-700 dark:text-blue-300">
                Curated DDI evidence:
              </strong>{" "}
              DDInter records summarize literature findings and mechanism
              studies. Severity tiers (Major, Moderate, Minor) represent
              catalog classifications, not an individualized patient risk
              diagnosis.
            </li>

            <li>
              <strong className="text-blue-700 dark:text-blue-300">
                Absence of evidence:
              </strong>{" "}
              The absence of a matched pair record does not imply that an
              interaction does not exist. Novel or uncataloged drug pairs may
              still carry risks.
            </li>
          </ul>
        </div>
      </div>
    </div>
  );
}
