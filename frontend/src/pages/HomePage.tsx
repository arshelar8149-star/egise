import DisclaimerBanner from "../components/layout/DisclaimerBanner";
import type { ActiveView } from "../types";

type HomePageProps = {
  onNavigate: (view: ActiveView) => void;
};

export default function HomePage({ onNavigate }: HomePageProps) {
  return (
    <div className="relative space-y-12 sm:space-y-16">
      {/* =========================================================
          HERO
      ========================================================== */}

      <section
        className="
          relative
          left-1/2
          min-h-[640px]
          w-screen
          -translate-x-1/2
          overflow-hidden
        "
      >
        {/* Single hero image */}
        <div
          className="absolute inset-0 bg-cover bg-[65%_center] bg-no-repeat"
          style={{
            backgroundImage: "url('/egise-hero-bg.png')",
          }}
        />

        {/* Image readability overlay */}
        <div className="absolute inset-0 bg-slate-900/20 dark:bg-slate-950/45" />

        {/* Text readability gradient */}
        <div className="absolute inset-0 bg-gradient-to-r from-white/80 via-white/25 to-slate-900/15 dark:from-slate-950/75 dark:via-slate-950/35 dark:to-slate-950/20" />

        {/* =====================================================
            HERO CONTENT
        ====================================================== */}

        <div className="relative z-10 flex min-h-[640px] items-center">
          <div className="mx-auto w-full max-w-7xl px-6 py-16 sm:px-10 lg:px-14">
            <div className="max-w-3xl">
              {/* Eyebrow */}
              <div className="mb-6 inline-flex items-center gap-2 rounded-full border border-teal-200 bg-teal-50/95 px-3.5 py-1.5 text-xs font-semibold text-teal-700 shadow-sm backdrop-blur-sm dark:border-teal-900 dark:bg-teal-950/70 dark:text-teal-300">
                <span className="h-1.5 w-1.5 rounded-full bg-teal-600 dark:bg-teal-400" />

                <span>
                  Clinical Research &amp; Polypharmacy Decision Support
                </span>
              </div>

              {/* Main heading */}
              <h1 className="max-w-3xl text-4xl font-extrabold tracking-[-0.035em] text-[var(--egise-text)] sm:text-5xl lg:text-[3.5rem] lg:leading-[1.08]">
                Evidence-Based Drug Interaction{" "}
                <span className="text-[var(--egise-primary)]">
                  &amp; Polypharmacy Platform
                </span>
              </h1>

              {/* Description */}
              <p className="mt-6 max-w-2xl text-sm leading-7 text-[var(--egise-text-secondary)] sm:text-base">
                EGISE evaluates multi-drug regimens using normalized RxNorm
                medication concepts and evidence from DDInter and TWOSIDES.
                Results clearly separate curated interaction classifications
                from pharmacovigilance signals.
              </p>

              {/* Actions */}
              <div className="mt-8 flex flex-wrap gap-3">
                <button
                  type="button"
                  onClick={() => onNavigate("analyzer")}
                  className="inline-flex items-center gap-2 rounded-xl bg-[var(--egise-primary)] px-5 py-3.5 text-sm font-semibold text-white shadow-lg shadow-teal-900/10 transition hover:-translate-y-0.5 hover:opacity-90 active:translate-y-0"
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
                      d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2"
                    />
                  </svg>

                  Check Drug Interactions
                </button>

                <button
                  type="button"
                  onClick={() => onNavigate("evidence")}
                  className="inline-flex items-center gap-2 rounded-xl border border-[var(--egise-border)] bg-[var(--egise-card)]/90 px-5 py-3.5 text-sm font-semibold text-[var(--egise-text)] shadow-sm backdrop-blur-sm transition hover:-translate-y-0.5 hover:border-[var(--egise-primary)] hover:text-[var(--egise-primary)]"
                >
                  Explore Evidence Center

                  <svg
                    className="h-4 w-4"
                    fill="none"
                    viewBox="0 0 24 24"
                    stroke="currentColor"
                  >
                    <path
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      strokeWidth={1.8}
                      d="M14 5l7 7m0 0l-7 7m7-7H3"
                    />
                  </svg>
                </button>
              </div>

              {/* Evidence sources */}
              <div className="mt-9 flex flex-wrap gap-2">
                <EvidenceTag
                  label="RxNorm"
                  description="Medication normalization"
                />

                <EvidenceTag
                  label="DDInter"
                  description="Curated interaction evidence"
                />

                <EvidenceTag
                  label="TWOSIDES"
                  description="Pharmacovigilance signals"
                />
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* =========================================================
          EVIDENCE SOURCE STRIP
      ========================================================== */}

      <section className="grid gap-4 md:grid-cols-3">
        <SourceCard
          title="RxNorm"
          subtitle="Medication normalization"
          description="Standardized medication concepts and identifiers."
          accent="blue"
        />

        <SourceCard
          title="DDInter"
          subtitle="Curated interaction evidence"
          description="Source-derived interaction classifications."
          accent="teal"
        />

        <SourceCard
          title="TWOSIDES"
          subtitle="Pharmacovigilance signals"
          description="Potential signals from reported adverse events."
          accent="sky"
        />
      </section>

      {/* =========================================================
          PLATFORM ARCHITECTURE
      ========================================================== */}

      <section className="space-y-7">
        <div className="mx-auto max-w-2xl text-center">
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-[var(--egise-primary)]">
            Platform Architecture
          </p>

          <h2 className="mt-2 text-2xl font-bold tracking-tight text-[var(--egise-text)] sm:text-3xl">
            Designed for evidence clarity
          </h2>

          <p className="mt-3 text-sm leading-6 text-[var(--egise-text-secondary)]">
            EGISE separates medication normalization, curated interaction
            evidence, and pharmacovigilance signals so that each finding can be
            interpreted in its appropriate context.
          </p>
        </div>

        <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-4">
          <FeatureCard
            title="RxNorm Normalization"
            description="Clinical drug concepts are normalized to RxNorm identifiers and mapped to active ingredients for interaction analysis."
            icon={
              <svg
                className="h-5 w-5"
                fill="none"
                viewBox="0 0 24 24"
                stroke="currentColor"
              >
                <path
                  strokeWidth={1.8}
                  d="M19 11H5m14 0a2 2 0 012 2v6a2 2 0 01-2 2H5a2 2 0 01-2-2v-6a2 2 0 012-2m14 0V9a2 2 0 00-2-2M5 11V9a2 2 0 012-2m0 0V5a2 2 0 012-2h6a2 2 0 012 2v2M7 7h10"
                />
              </svg>
            }
          />

          <FeatureCard
            title="DDInter Evidence"
            description="Interaction pairs are checked against indexed DDInter evidence and its source-derived severity classifications."
            icon={
              <svg
                className="h-5 w-5"
                fill="none"
                viewBox="0 0 24 24"
                stroke="currentColor"
              >
                <path
                  strokeWidth={1.8}
                  d="M9 12l2 2 4-4m5.618-4.016A11.955 11.955 0 0112 2.944a11.955 11.955 0 00-8.618 3.04A12.02 12.02 0 003 9c0 5.591 3.824 10.29 9 11.622 5.176-1.332 9-6.03 9-11.622 0-1.042-.133-2.052-.382-3.016z"
                />
              </svg>
            }
          />

          <FeatureCard
            title="TWOSIDES Signals"
            description="Potential pharmacovigilance signals are presented separately from curated interaction classifications."
            icon={
              <svg
                className="h-5 w-5"
                fill="none"
                viewBox="0 0 24 24"
                stroke="currentColor"
              >
                <path
                  strokeWidth={1.8}
                  d="M13 10V3L4 14h7v7l9-11h-7z"
                />
              </svg>
            }
          />

          <FeatureCard
            title="Polypharmacy Analysis"
            description="Matrix and network views help inspect interaction evidence across multiple medications and medication pairs."
            icon={
              <svg
                className="h-5 w-5"
                fill="none"
                viewBox="0 0 24 24"
                stroke="currentColor"
              >
                <path
                  strokeWidth={1.8}
                  d="M4 6a2 2 0 012-2h2a2 2 0 012 2v2a2 2 0 01-2 2H6a2 2 0 01-2-2V6zM14 6a2 2 0 012-2h2a2 2 0 012 2v2a2 2 0 01-2 2h-2a2 2 0 01-2-2V6zM4 16a2 2 0 012-2h2a2 2 0 012 2v2a2 2 0 01-2 2H6a2 2 0 01-2-2v-2zM14 16a2 2 0 012-2h2a2 2 0 012 2v2a2 2 0 01-2 2h-2a2 2 0 01-2-2v-2z"
                />
              </svg>
            }
          />
        </div>
      </section>

      {/* =========================================================
          SAFETY
      ========================================================== */}

      <section>
        <DisclaimerBanner />
      </section>
    </div>
  );
}

/* ===============================================================
   EVIDENCE TAG
================================================================= */

type EvidenceTagProps = {
  label: string;
  description: string;
};

function EvidenceTag({ label, description }: EvidenceTagProps) {
  return (
    <div className="group rounded-xl border border-white/70 bg-white/75 px-3.5 py-2 shadow-sm backdrop-blur-md transition hover:bg-white dark:border-slate-700/70 dark:bg-slate-900/70 dark:hover:bg-slate-900">
      <p className="text-xs font-bold text-[var(--egise-text)]">
        {label}
      </p>

      <p className="mt-0.5 text-[10px] text-[var(--egise-text-muted)]">
        {description}
      </p>
    </div>
  );
}

/* ===============================================================
   SOURCE CARD
================================================================= */

type SourceCardProps = {
  title: string;
  subtitle: string;
  description: string;
  accent: "blue" | "teal" | "sky";
};

function SourceCard({
  title,
  subtitle,
  description,
  accent,
}: SourceCardProps) {
  const accentClasses = {
    blue: "bg-blue-50 text-blue-700 dark:bg-blue-950/40 dark:text-blue-300",
    teal: "bg-teal-50 text-teal-700 dark:bg-teal-950/40 dark:text-teal-300",
    sky: "bg-sky-50 text-sky-700 dark:bg-sky-950/40 dark:text-sky-300",
  };

  return (
    <article className="group rounded-2xl border border-[var(--egise-border)] bg-[var(--egise-card)] p-5 shadow-sm transition duration-200 hover:-translate-y-0.5 hover:shadow-md">
      <div className="flex items-start gap-4">
        <div
          className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl ${accentClasses[accent]}`}
        >
          <svg
            className="h-5 w-5"
            fill="none"
            viewBox="0 0 24 24"
            stroke="currentColor"
          >
            <circle
              cx="12"
              cy="12"
              r="8"
              strokeWidth="1.8"
            />

            <path
              strokeWidth="1.8"
              strokeLinecap="round"
              d="M9 12h6"
            />
          </svg>
        </div>

        <div className="min-w-0">
          <p className="text-sm font-bold text-[var(--egise-text)]">
            {title}
          </p>

          <p className="mt-0.5 text-xs font-medium text-[var(--egise-secondary)]">
            {subtitle}
          </p>

          <p className="mt-2 text-xs leading-5 text-[var(--egise-text-muted)]">
            {description}
          </p>
        </div>

        <svg
          className="ml-auto mt-1 h-4 w-4 shrink-0 text-[var(--egise-text-muted)] transition group-hover:translate-x-0.5 group-hover:text-[var(--egise-primary)]"
          fill="none"
          viewBox="0 0 24 24"
          stroke="currentColor"
        >
          <path
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeWidth={1.8}
            d="M9 5l7 7-7 7"
          />
        </svg>
      </div>
    </article>
  );
}

/* ===============================================================
   FEATURE CARD
================================================================= */

type FeatureCardProps = {
  title: string;
  description: string;
  icon: React.ReactNode;
};

function FeatureCard({
  title,
  description,
  icon,
}: FeatureCardProps) {
  return (
    <article className="group rounded-2xl border border-[var(--egise-border)] bg-[var(--egise-card)] p-5 shadow-sm transition duration-200 hover:-translate-y-0.5 hover:shadow-md">
      <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[var(--egise-background)] text-[var(--egise-primary)] ring-1 ring-[var(--egise-border)]">
        {icon}
      </div>

      <h3 className="mt-4 text-sm font-bold text-[var(--egise-text)]">
        {title}
      </h3>

      <p className="mt-2 text-xs leading-5 text-[var(--egise-text-secondary)]">
        {description}
      </p>
    </article>
  );
}