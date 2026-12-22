import { CANONICAL_QUESTION_DEFS } from "../lib/evidenceSources";

export default function EvidenceCenterPage() {
  return (
    <div className="space-y-12">
      {/* Page Header */}
      <header>
        <div className="flex items-center gap-2">
          <span aria-hidden="true" className="h-2 w-2 rounded-full bg-[var(--egise-primary)]" />

          <p className="text-xs font-bold uppercase tracking-widest text-[var(--egise-primary)]">
            Evidence Sources
          </p>
        </div>

        <h1 className="mt-1 text-2xl font-black text-[var(--egise-text)] sm:text-3xl">
          AEGIS Evidence Center
        </h1>

        <p className="mt-2 max-w-3xl text-xs leading-relaxed text-[var(--egise-text-secondary)]">
          Explore the evidence sources used by AEGIS to identify and explain
          potential drug interactions.
        </p>
      </header>

      {/* Comparative Matrix of Data Sources */}
      <section
        aria-labelledby="evidence-sources-matrix-heading"
        className="space-y-4 rounded-2xl border border-[var(--egise-border)] bg-[var(--egise-card)] p-6 shadow-sm"
      >
        <h2
          id="evidence-sources-matrix-heading"
          className="text-base font-bold text-[var(--egise-text)]"
        >
          Evidence Sources
        </h2>

        <div className="overflow-x-auto">
          <table className="w-full min-w-[600px] border-collapse text-left text-xs">
            <caption className="sr-only">
              Comparative overview of evidence sources used by AEGIS
            </caption>
            <thead>
              <tr className="border-b border-[var(--egise-border)] font-bold uppercase tracking-wider text-[var(--egise-text-muted)]">
                <th scope="col" className="py-3 pr-4">Source</th>
                <th scope="col" className="px-4 py-3">Purpose</th>
                <th scope="col" className="px-4 py-3">Evidence</th>
                <th scope="col" className="px-4 py-3">How to interpret it</th>
              </tr>
            </thead>

            <tbody className="divide-y divide-[var(--egise-border)] text-[var(--egise-text-secondary)]">
              <tr>
                <td className="py-3.5 pr-4 font-bold text-[var(--egise-primary)]">
                  RxNorm (NLM)
                </td>

                <td className="px-4 py-3.5">
                  Medication identification
                </td>

                <td className="px-4 py-3.5">
                  Medication standard
                </td>

                <td className="px-4 py-3.5 text-[var(--egise-text-muted)]">
                  Standardizes medication names and identifiers so medications
                  can be consistently matched during interaction analysis.
                </td>
              </tr>

              <tr>
                <td className="py-3.5 pr-4 font-bold text-emerald-700 dark:text-emerald-300">
                  DDInter
                </td>

                <td className="px-4 py-3.5">
                  Interaction evidence
                </td>

                <td className="px-4 py-3.5">
                  Curated source
                </td>

                <td className="px-4 py-3.5 text-[var(--egise-text-muted)]">
                  Provides source-derived severity classifications (Major,
                  Moderate, Minor).
                </td>
              </tr>

              <tr>
                <td className="py-3.5 pr-4 font-bold text-amber-700 dark:text-amber-300">
                  TWOSIDES (nSIDES)
                </td>

                <td className="px-4 py-3.5">
                  Safety signal detection
                </td>

                <td className="px-4 py-3.5">
                  Reported adverse-event patterns
                </td>

                <td className="px-4 py-3.5 text-[var(--egise-text-muted)]">
                  Uses PRR to identify safety signals. A pharmacovigilance
                  signal is not proof that one medication caused an adverse
                  event.
                </td>
              </tr>

              <tr>
                <td className="py-3.5 pr-4 font-bold text-indigo-700 dark:text-indigo-300">
                  FDA DailyMed (SPL)
                </td>

                <td className="px-4 py-3.5">
                  Drug-label evidence
                </td>

                <td className="px-4 py-3.5">
                  Official FDA package inserts
                </td>

                <td className="px-4 py-3.5 text-[var(--egise-text-muted)]">
                  Provides label-grounded drug-interaction statements and
                  section traceability for structured nine-question answers
                  (Q1–Q9).
                </td>
              </tr>

              <tr>
                <td className="py-3.5 pr-4 font-bold text-teal-700 dark:text-teal-300">
                  NLM RxClass
                </td>

                <td className="px-4 py-3.5">
                  Therapeutic classifications
                </td>

                <td className="px-4 py-3.5">
                  FDA EPC, VA, MED-RT (MOA/PE)
                </td>

                <td className="px-4 py-3.5 text-[var(--egise-text-muted)]">
                  Maps canonical RxNorm ingredients to approved public-domain
                  pharmacologic and therapeutic classes. SNOMED CT and WHO ATC
                  are excluded.
                </td>
              </tr>

              <tr>
                <td className="py-3.5 pr-4 font-bold text-rose-700 dark:text-rose-300">
                  Duplicate Active Ingredient Check
                </td>

                <td className="px-4 py-3.5">
                  Exact ingredient overlap
                </td>

                <td className="px-4 py-3.5">
                  Canonical RxNorm CUIs
                </td>

                <td className="px-4 py-3.5 text-[var(--egise-text-muted)]">
                  Flags two or more medications in the regimen that share the
                  exact same active ingredient (including combination products).
                  Therapeutic-class overlap is not included.
                </td>
              </tr>

              <tr>
                <td className="py-3.5 pr-4 font-bold text-indigo-700 dark:text-indigo-300">
                  Clinical Explanations (Q1–Q9)
                </td>

                <td className="px-4 py-3.5">
                  Interaction explanations
                </td>

                <td className="px-4 py-3.5">
                  Nine-question structured guidance
                </td>

                <td className="px-4 py-3.5 text-[var(--egise-text-muted)]">
                  Presents exactly nine standardized questions (Q1–Q9), with
                  symptoms, effects, and warning signs combined in Q5 and all
                  citations consolidated in Evidence &amp; Sources.
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>

      {/* Deep Dives */}
      <section aria-label="Evidence source methodology details" className="grid gap-8 lg:grid-cols-2">
        {/* RxNorm Deep Dive */}
        <div className="space-y-3 rounded-2xl border border-[var(--egise-border)] bg-[var(--egise-card)] p-6">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg border border-blue-200 bg-blue-50 text-[var(--egise-primary)] dark:border-blue-900/60 dark:bg-blue-950/30 dark:text-blue-300">
              <span className="text-xs font-bold">Rx</span>
            </div>

            <h4 className="text-base font-bold text-[var(--egise-text)]">
              1. RxNorm Medication Identification
            </h4>
          </div>

          <p className="text-xs leading-relaxed text-[var(--egise-text-secondary)]">
            Standardizes medication names and identifiers so medications can
            be consistently matched during interaction analysis.
          </p>

          <div className="space-y-1.5 rounded-xl border border-blue-200 bg-blue-50/70 p-3 text-xs text-slate-700 dark:border-blue-900/60 dark:bg-blue-950/20 dark:text-slate-300">
            <span className="font-semibold text-[var(--egise-primary)]">
              How AEGIS uses it:
            </span>

            <p>
              AEGIS uses standardized medication information to match the
              selected medications with interaction evidence.
            </p>
          </div>
        </div>

        {/* DDInter Deep Dive */}
        <div className="space-y-3 rounded-2xl border border-[var(--egise-border)] bg-[var(--egise-card)] p-6">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg border border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900/60 dark:bg-emerald-950/30 dark:text-emerald-300">
              <span className="text-xs font-bold">DI</span>
            </div>

            <h4 className="text-base font-bold text-[var(--egise-text)]">
              2. DDInter Interaction Evidence
            </h4>
          </div>

          <p className="text-xs leading-relaxed text-[var(--egise-text-secondary)]">
            A curated source of drug–drug interaction evidence with severity
            classifications.
          </p>

          <div className="space-y-2 text-xs">
            <div className="flex items-start gap-2">
              <span className="shrink-0 rounded border border-rose-200 bg-rose-50 px-2 py-0.5 text-xs font-bold text-rose-800 dark:border-rose-900/60 dark:bg-rose-950/30 dark:text-rose-300">
                Major
              </span>

              <span className="text-[var(--egise-text-secondary)]">
                High clinical risk where combination may be contraindicated or
                requires substantial clinical intervention.
              </span>
            </div>

            <div className="flex items-start gap-2">
              <span className="shrink-0 rounded border border-orange-200 bg-orange-50 px-2 py-0.5 text-xs font-bold text-orange-800 dark:border-orange-900/60 dark:bg-orange-950/30 dark:text-orange-300">
                Moderate
              </span>

              <span className="text-[var(--egise-text-secondary)]">
                Moderate clinical risk where monitoring of serum levels or
                clinical parameters is advised.
              </span>
            </div>

            <div className="flex items-start gap-2">
              <span className="shrink-0 rounded border border-amber-200 bg-amber-50 px-2 py-0.5 text-xs font-bold text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-amber-300">
                Minor
              </span>

              <span className="text-[var(--egise-text-secondary)]">
                Minor clinical risk where effects are minimal or easily
                managed without treatment cessation.
              </span>
            </div>
          </div>
        </div>

        {/* TWOSIDES Deep Dive */}
        <div className="space-y-3 rounded-2xl border border-[var(--egise-border)] bg-[var(--egise-card)] p-6">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg border border-amber-200 bg-amber-50 text-amber-700 dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-amber-300">
              <span className="text-xs font-bold">TS</span>
            </div>

            <h4 className="text-base font-bold text-[var(--egise-text)]">
              3. TWOSIDES Pharmacovigilance Signals
            </h4>
          </div>

          <p className="text-xs leading-relaxed text-[var(--egise-text-secondary)]">
            Derived from the nSIDES project and post-marketing surveillance
            reports submitted to the FDA Adverse Event Reporting System
            (FAERS), TWOSIDES contains statistical associations for drug pairs
            and adverse events.
          </p>

          <div className="space-y-2 rounded-xl border border-[var(--egise-border)] bg-[var(--egise-background)] p-3 text-xs text-[var(--egise-text-secondary)]">
            <div>
              <strong className="text-[var(--egise-primary)]">
                Proportional Reporting Ratio (PRR):
              </strong>

              <p className="mt-0.5 text-[var(--egise-text-muted)]">
                Measures whether a particular adverse reaction is reported
                more frequently in individuals taking both drugs together
                compared to other regimens.
              </p>
            </div>

            <div>
              <strong className="text-[var(--egise-primary)]">
                Reporting Frequency:
              </strong>

              <p className="mt-0.5 text-[var(--egise-text-muted)]">
                Total observed co-occurrence events in registry records. High
                counts indicate frequent clinical coexistence in real-world
                patient reports.
              </p>
            </div>
          </div>

          <p className="text-xs leading-relaxed text-[var(--egise-text-secondary)]">
            A pharmacovigilance signal is not proof that one medication caused
            an adverse event.
          </p>
        </div>

        {/* Clinical Explanations Deep Dive */}
        <div className="space-y-3 rounded-2xl border border-[var(--egise-border)] bg-[var(--egise-card)] p-6">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg border border-indigo-200 bg-indigo-50 text-indigo-700 dark:border-indigo-900/60 dark:bg-indigo-950/30 dark:text-indigo-300">
              <span className="text-xs font-bold">CG</span>
            </div>

            <h4 className="text-base font-bold text-[var(--egise-text)]">
              4. Evidence-Backed Nine-Question Explanations (Q1–Q9)
            </h4>
          </div>

          <p className="text-xs leading-relaxed text-[var(--egise-text-secondary)]">
            AEGIS presents exactly nine standardized questions for every drug
            pair. Symptoms, effects, and warning signs are combined in Q5, with
            all citations grouped in one consolidated Evidence &amp; Sources
            section rather than per-question footers.
          </p>

          <ol className="list-decimal space-y-1 pl-4 text-xs text-[var(--egise-text-secondary)]">
            {CANONICAL_QUESTION_DEFS.map((q) => (
              <li key={q.key}>
                <strong className="text-[var(--egise-text)]">{q.label}</strong>
              </li>
            ))}
          </ol>
        </div>

        {/* DailyMed & RxClass Deep Dive */}
        <div className="space-y-3 rounded-2xl border border-[var(--egise-border)] bg-[var(--egise-card)] p-6">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg border border-teal-200 bg-teal-50 text-teal-700 dark:border-teal-900/60 dark:bg-teal-950/30 dark:text-teal-300">
              <span className="text-xs font-bold">DM</span>
            </div>

            <h4 className="text-base font-bold text-[var(--egise-text)]">
              5. FDA DailyMed &amp; NLM RxClass
            </h4>
          </div>

          <p className="text-xs leading-relaxed text-[var(--egise-text-secondary)]">
            Structured package-insert excerpts from FDA DailyMed ground
            drug-interaction statements with traceable SPL sections, while NLM
            RxClass supplies approved public-domain therapeutic classifications
            (FDA EPC, VA, and MED-RT MOA/PE) joined by canonical RxNorm
            ingredient CUI.
          </p>

          <p className="text-xs leading-relaxed text-[var(--egise-text-muted)]">
            This product uses publicly available data courtesy of the U.S.
            National Library of Medicine (NLM), National Institutes of Health,
            Department of Health and Human Services.
          </p>
        </div>

        {/* Duplicate Active Ingredient Detection Deep Dive */}
        <div className="space-y-3 rounded-2xl border border-[var(--egise-border)] bg-[var(--egise-card)] p-6">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg border border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-900/60 dark:bg-rose-950/30 dark:text-rose-300">
              <span className="text-xs font-bold">DUP</span>
            </div>

            <h4 className="text-base font-bold text-[var(--egise-text)]">
              6. Duplicate Active Ingredient Detection
            </h4>
          </div>

          <p className="text-xs leading-relaxed text-[var(--egise-text-secondary)]">
            Flags exact active-ingredient duplication across single- and
            multi-ingredient medications using canonical RxNorm ingredient CUIs
            so overlapping brand, generic, or combination products are surfaced
            clearly. Therapeutic-class overlap is not included.
          </p>
        </div>
      </section>
    </div>
  );
}
