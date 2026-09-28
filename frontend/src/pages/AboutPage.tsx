import DisclaimerBanner from "../components/layout/DisclaimerBanner";

export default function AboutPage() {
  return (
    <div className="space-y-12 text-[var(--egise-text)]">
      {/* Header */}
      <div>
        <div className="flex items-center gap-2">
          <span className="h-2 w-2 rounded-full bg-[var(--egise-primary)]" />

          <p className="text-xs font-bold tracking-widest text-[var(--egise-primary)] uppercase">
            Platform Dossier
          </p>
        </div>

        <h1 className="mt-1 text-2xl font-black text-[var(--egise-text)] sm:text-3xl">
          About AEGIS Platform
        </h1>

        <p className="mt-2 max-w-3xl text-xs leading-relaxed text-[var(--egise-text-secondary)]">
          AEGIS (AEGIS) is a dedicated
          research platform designed to illuminate combinatorial medication
          risks across complex polypharmacy regimens.
        </p>
      </div>

      {/* Purpose & Mission */}
      <div className="grid gap-8 lg:grid-cols-2">
        <div className="egise-card space-y-4 rounded-2xl border p-6 shadow-sm">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-[var(--egise-primary-soft)] text-[var(--egise-primary)] ring-1 ring-[var(--egise-border)]">
              <svg
                className="h-5 w-5"
                fill="none"
                viewBox="0 0 24 24"
                stroke="currentColor"
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth={2}
                  d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z"
                />
              </svg>
            </div>

            <h3 className="text-base font-bold text-[var(--egise-text)]">
              Platform Purpose
            </h3>
          </div>

          <p className="text-xs leading-relaxed text-[var(--egise-text-secondary)]">
            As global populations age, concurrent administration of five or
            more medications (polypharmacy) has become standard clinical
            reality. However, traditional drug interaction checkers evaluate
            pairs in isolation, frequently missing multi-drug synergistic
            adverse event patterns.
          </p>

          <p className="text-xs leading-relaxed text-[var(--egise-text-secondary)]">
            AEGIS provides an institutional framework to systematically
            evaluate all $n(n-1)/2$ combinations in a regimen, correlating
            curated peer-reviewed literature classifications with empirical
            post-marketing registry signals.
          </p>
        </div>

        {/* Technical Architecture */}
        <div className="egise-card space-y-4 rounded-2xl border p-6 shadow-sm">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-[var(--egise-primary-soft)] text-[var(--egise-primary)] ring-1 ring-[var(--egise-border)]">
              <svg
                className="h-5 w-5"
                fill="none"
                viewBox="0 0 24 24"
                stroke="currentColor"
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth={2}
                  d="M10 20l4-16m4 4l4 4-4 4M6 16l-4-4 4-4"
                />
              </svg>
            </div>

            <h3 className="text-base font-bold text-[var(--egise-text)]">
              System Architecture
            </h3>
          </div>

          <p className="text-xs leading-relaxed text-[var(--egise-text-secondary)]">
            The platform is built on an enterprise-grade architecture:
          </p>

          <ul className="list-disc space-y-1.5 pl-4 text-xs text-[var(--egise-text-secondary)]">
            <li>
              <strong className="text-[var(--egise-text)]">
                API Service:
              </strong>{" "}
              Node.js, Express 5, TypeScript, Mongoose 8.
            </li>

            <li>
              <strong className="text-[var(--egise-text)]">
                Database Store:
              </strong>{" "}
              MongoDB hosting indexed collections for RxNorm clinical drugs,
              ingredient containment mappings, DDInter classifications, and
              TWOSIDES summaries.
            </li>

            <li>
              <strong className="text-[var(--egise-text)]">
                Frontend Web Client:
              </strong>{" "}
              React 19, TypeScript, Vite 6, Tailwind CSS v4.
            </li>

            <li>
              <strong className="text-[var(--egise-text)]">
                Ontology Standards:
              </strong>{" "}
              Unified Medical Language System (UMLS) and U.S. National Library
              of Medicine RxNorm CUIs.
            </li>
          </ul>
        </div>
      </div>

      {/* Processing Pipeline Diagram */}
      <div className="egise-card space-y-5 rounded-2xl border p-6 shadow-sm">
        <h3 className="text-base font-bold text-[var(--egise-text)]">
          Data Pipeline & Interaction Resolution Flow
        </h3>

        <div className="grid gap-3 text-xs sm:grid-cols-2 lg:grid-cols-5">
          <PipelineStep
            number="1"
            title="SCD Selection"
            description="Search standardized RxNorm Clinical Drug terms"
          />

          <PipelineStep
            number="2"
            title="Ingredient Bridge"
            description="Map clinical drugs to pharmacological active ingredients"
          />

          <PipelineStep
            number="3"
            title="Pair Combinatorics"
            description="Compute canonical sorted pairs for all ingredients"
          />

          <PipelineStep
            number="4"
            title="Dual Verification"
            description="Query DDInter curated DDIs and TWOSIDES PRR signals"
          />

          <PipelineStep
            number="5"
            title="Clinical Guidance"
            description="Synthesize evidence-backed monitoring recommendations"
          />
        </div>
      </div>

      {/* Safety Limitations */}
      <DisclaimerBanner />
    </div>
  );
}

function PipelineStep({
  number,
  title,
  description,
}: {
  number: string;
  title: string;
  description: string;
}) {
  return (
    <div className="egise-card space-y-1.5 rounded-xl border p-4 text-center">
      <span className="mx-auto flex h-6 w-6 items-center justify-center rounded-full bg-[var(--egise-primary-soft)] text-[11px] font-bold text-[var(--egise-primary)] ring-1 ring-[var(--egise-border)]">
        {number}
      </span>

      <p className="font-bold text-[var(--egise-text)]">{title}</p>

      <p className="text-[11px] leading-relaxed text-[var(--egise-text-muted)]">
        {description}
      </p>
    </div>
  );
}