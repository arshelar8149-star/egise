export default function EvidenceCenterPage() {
  return (
    <div className="space-y-12">
      {/* Page Header */}
      <div>
        <div className="flex items-center gap-2">
          <span className="h-2 w-2 rounded-full bg-[var(--egise-primary)]" />

          <p className="text-xs font-bold uppercase tracking-widest text-[var(--egise-primary)]">
            Scientific Methodology &amp; Standards
          </p>
        </div>

        <h1 className="mt-1 text-2xl font-black text-[var(--egise-text)] sm:text-3xl">
          AEGIS Evidence Center
        </h1>

        <p className="mt-2 max-w-3xl text-xs leading-relaxed text-[var(--egise-text-secondary)]">
          AEGIS integrates multiple distinct medical ontologies and
          pharmacological data assets. To maintain scientific integrity and
          clinical safety, each data source is maintained with strict
          ontological separation. Below is an overview of the data pipelines
          and their interpretation boundaries.
        </p>
      </div>

      {/* Comparative Matrix of Data Sources */}
      <div className="space-y-4 rounded-2xl border border-[var(--egise-border)] bg-[var(--egise-card)] p-6 shadow-sm">
        <h3 className="text-base font-bold text-[var(--egise-text)]">
          Data Source Classification &amp; Purpose
        </h3>

        <div className="overflow-x-auto">
          <table className="w-full min-w-[600px] border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-[var(--egise-border)] font-bold uppercase tracking-wider text-[var(--egise-text-muted)]">
                <th className="py-3 pr-4">Data Source</th>
                <th className="px-4 py-3">Primary Function</th>
                <th className="px-4 py-3">Evidence Nature</th>
                <th className="px-4 py-3">
                  Clinical Interpretation Boundary
                </th>
              </tr>
            </thead>

            <tbody className="divide-y divide-[var(--egise-border)] text-[var(--egise-text-secondary)]">
              <tr>
                <td className="py-3.5 pr-4 font-bold text-[var(--egise-primary)]">
                  RxNorm (NLM)
                </td>

                <td className="px-4 py-3.5">
                  Concept Normalization &amp; Ingredient Bridge
                </td>

                <td className="px-4 py-3.5">
                  Semantic Standard
                </td>

                <td className="px-4 py-3.5 text-[var(--egise-text-muted)]">
                  Normalizes branded and generic formulations to standardized
                  Concept Unique Identifiers (CUIs).
                </td>
              </tr>

              <tr>
                <td className="py-3.5 pr-4 font-bold text-emerald-700 dark:text-emerald-300">
                  DDInter
                </td>

                <td className="px-4 py-3.5">
                  Curated Clinical DDI Database
                </td>

                <td className="px-4 py-3.5">
                  Literature Review &amp; Clinical Corpus
                </td>

                <td className="px-4 py-3.5 text-[var(--egise-text-muted)]">
                  Classifies interactions by research severity (Major,
                  Moderate, Minor) based on verified publications.
                </td>
              </tr>

              <tr>
                <td className="py-3.5 pr-4 font-bold text-amber-700 dark:text-amber-300">
                  TWOSIDES (nSIDES)
                </td>

                <td className="px-4 py-3.5">
                  Adverse Event Signal Detection
                </td>

                <td className="px-4 py-3.5">
                  Post-Marketing FAERS Registry
                </td>

                <td className="px-4 py-3.5 text-[var(--egise-text-muted)]">
                  Quantifies reporting disproportionality (PRR). Identifies
                  safety signals, not confirmed medical causation.
                </td>
              </tr>

              <tr>
                <td className="py-3.5 pr-4 font-bold text-indigo-700 dark:text-indigo-300">
                  Clinical Guides
                </td>

                <td className="px-4 py-3.5">
                  Structured Explanatory Guidance
                </td>

                <td className="px-4 py-3.5">
                  Peer-Reviewed Clinical Text
                </td>

                <td className="px-4 py-3.5 text-[var(--egise-text-muted)]">
                  Provides actionable monitoring recommendations, symptoms to
                  observe, and primary citation anchors.
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>

      {/* Deep Dives */}
      <div className="grid gap-8 lg:grid-cols-2">
        {/* RxNorm Deep Dive */}
        <div className="space-y-3 rounded-2xl border border-[var(--egise-border)] bg-[var(--egise-card)] p-6">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg border border-blue-200 bg-blue-50 text-[var(--egise-primary)] dark:border-blue-900/60 dark:bg-blue-950/30 dark:text-blue-300">
              <span className="text-xs font-bold">Rx</span>
            </div>

            <h4 className="text-base font-bold text-[var(--egise-text)]">
              1. RxNorm Drug Ontology &amp; Ingredient Containment
            </h4>
          </div>

          <p className="text-xs leading-relaxed text-[var(--egise-text-secondary)]">
            Maintained by the U.S. National Library of Medicine (NLM), RxNorm
            provides normalized names for clinical drugs and links its names to
            many of the drug vocabularies commonly used in pharmacy management
            and healthcare IT.
          </p>

          <div className="space-y-1.5 rounded-xl border border-blue-200 bg-blue-50/70 p-3 text-xs text-slate-700 dark:border-blue-900/60 dark:bg-blue-950/20 dark:text-slate-300">
            <span className="font-semibold text-[var(--egise-primary)]">
              AEGIS Implementation:
            </span>

            <p>
              Users search by Semantic Clinical Drug (SCD) terms (e.g.
              &ldquo;Warfarin Sodium 5 MG Oral Tablet&rdquo;). The backend
              maps this SCD CUI to active ingredient CUIs via a verified
              containment bridge before querying interaction databases.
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
              2. DDInter Curated DDI Knowledgebase
            </h4>
          </div>

          <p className="text-xs leading-relaxed text-[var(--egise-text-secondary)]">
            DDInter is an extensively curated database dedicated to drug-drug
            interactions, categorizing interactions by clinical severity
            tiers.
          </p>

          <div className="space-y-2 text-xs">
            <div className="flex items-start gap-2">
              <span className="shrink-0 rounded border border-rose-200 bg-rose-50 px-2 py-0.5 text-[10px] font-bold text-rose-800 dark:border-rose-900/60 dark:bg-rose-950/30 dark:text-rose-300">
                Major
              </span>

              <span className="text-[var(--egise-text-secondary)]">
                High clinical risk where combination may be contraindicated or
                requires substantial clinical intervention.
              </span>
            </div>

            <div className="flex items-start gap-2">
              <span className="shrink-0 rounded border border-orange-200 bg-orange-50 px-2 py-0.5 text-[10px] font-bold text-orange-800 dark:border-orange-900/60 dark:bg-orange-950/30 dark:text-orange-300">
                Moderate
              </span>

              <span className="text-[var(--egise-text-secondary)]">
                Moderate clinical risk where monitoring of serum levels or
                clinical parameters is advised.
              </span>
            </div>

            <div className="flex items-start gap-2">
              <span className="shrink-0 rounded border border-amber-200 bg-amber-50 px-2 py-0.5 text-[10px] font-bold text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-amber-300">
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
        </div>

        {/* Clinical Explanations Deep Dive */}
        <div className="space-y-3 rounded-2xl border border-[var(--egise-border)] bg-[var(--egise-card)] p-6">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg border border-indigo-200 bg-indigo-50 text-indigo-700 dark:border-indigo-900/60 dark:bg-indigo-950/30 dark:text-indigo-300">
              <span className="text-xs font-bold">CG</span>
            </div>

            <h4 className="text-base font-bold text-[var(--egise-text)]">
              4. Evidence-Backed Clinical Explanations
            </h4>
          </div>

          <p className="text-xs leading-relaxed text-[var(--egise-text-secondary)]">
            To make statistical signals and curated categories actionable for
            clinical researchers, AEGIS indexes structured explanatory guides
            linked directly to primary sources.
          </p>

          <ul className="list-disc space-y-1 pl-4 text-xs text-[var(--egise-text-secondary)]">
            <li>
              <strong className="text-[var(--egise-text)]">
                What may happen:
              </strong>{" "}
              Concrete physiological effect (e.g. enhanced platelet
              inhibition).
            </li>

            <li>
              <strong className="text-[var(--egise-text)]">
                Why it matters:
              </strong>{" "}
              Clinical impact and pathophysiological mechanism.
            </li>

            <li>
              <strong className="text-[var(--egise-text)]">
                What to watch for:
              </strong>{" "}
              Key signs, laboratory biomarkers, and patient complaints.
            </li>

            <li>
              <strong className="text-[var(--egise-text)]">
                What to do:
              </strong>{" "}
              Evidence-based monitoring or alternative therapeutic avenues.
            </li>
          </ul>
        </div>
      </div>
    </div>
  );
}