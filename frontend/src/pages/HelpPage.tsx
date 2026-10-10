import { useId, useState } from "react";
import DisclaimerBanner from "../components/layout/DisclaimerBanner";
import type { ActiveView } from "../types";

type HelpPageProps = {
  onNavigate: (view: ActiveView) => void;
};

type FaqCategory =
  | "all"
  | "general"
  | "interactions"
  | "evidence"
  | "visualizations"
  | "account";

type FaqItem = {
  id: string;
  question: string;
  category: FaqCategory;
  categoryLabel: string;
  summary: string;
  details?: string[];
  callout?: {
    type: "caution" | "info";
    text: string;
  };
};

const FAQ_DATA: FaqItem[] = [
  {
    id: "what-is-aegis",
    category: "general",
    categoryLabel: "General",
    question: "What is AEGIS?",
    summary:
      "AEGIS is a research and clinical decision support platform designed to help clinicians, pharmacists, and healthcare professionals evaluate potential drug-drug interactions and polypharmacy risks across complex multi-medication regimens.",
    details: [
      "Translates clinical medication terms into standardized RxNorm concepts.",
      "Cross-references multiple biomedical repositories simultaneously (DDInter, TWOSIDES, DailyMed).",
      "Provides both pairwise breakdown and holistic multi-drug network visualizations.",
    ],
  },
  {
    id: "what-does-checker-do",
    category: "interactions",
    categoryLabel: "Interactions",
    question: "What does the Drug Interaction Checker do?",
    summary:
      "The interaction checker evaluates medication regimens by mapping clinical drug concepts and cross-referencing them against established biomedical interaction repositories to identify known pharmacological interactions, severity classifications, and adverse-event reporting signals.",
    details: [
      "DDInter curated interaction data: Evidence-backed clinical interaction levels (Major, Moderate, Minor).",
      "TWOSIDES pharmacovigilance signals: Real-world statistical post-marketing surveillance signals (PRR and event frequencies).",
      "FDA DailyMed package inserts: High-confidence product label prescribing guidance and mechanistic explanations.",
    ],
  },
  {
    id: "how-to-check-interactions",
    category: "interactions",
    categoryLabel: "Interactions",
    question: "How do I check interactions between medications?",
    summary:
      "Navigate to the Polypharmacy Analyzer from the top menu. Use the search bar to find medications by brand or generic name, add two or more medications to your regimen tray, and click 'Analyze Medication Regimen'.",
    details: [
      "Step 1: Type the medication name (e.g., Warfarin, Lisinopril, Aspirin) into the search input.",
      "Step 2: Select the matching drug concept from the RxNorm dropdown list.",
      "Step 3: Add at least two medications to the Selected Medication Regimen tray.",
      "Step 4: Click 'Analyze Medication Regimen' to compute all pairwise interactions.",
    ],
  },
  {
    id: "check-more-than-two",
    category: "interactions",
    categoryLabel: "Interactions",
    question: "Can I check more than two medications at once?",
    summary:
      "Yes. AEGIS is explicitly architected for polypharmacy regimens consisting of three or more concurrent medications. When you submit a regimen, AEGIS automatically calculates all unique pairwise combinations and presents them systematically.",
    details: [
      "Combinatorial evaluation: A 4-drug regimen evaluates 6 unique pairs; a 5-drug regimen evaluates 10 unique pairs.",
      "Holistic analysis: Explore cumulative risks in the Interaction Matrix and Interaction Network instead of checking isolated pairs manually.",
    ],
  },
  {
    id: "regimen-results-invalidation",
    category: "interactions",
    categoryLabel: "Interactions",
    question: "Why do interaction results reset or disappear when adding or removing a medication?",
    summary:
      "When you add, remove, or modify a drug in your regimen tray, previous interaction calculations become stale because polypharmacy evaluation depends on the exact set of concurrent medications. AEGIS automatically clears outdated results to ensure you never make clinical decisions based on mismatched findings.",
    details: [
      "Polypharmacy calculations evaluate every unique combination among the assembled drugs.",
      "Adding or removing even one drug introduces new pairs or eliminates evaluated relationships, altering the cumulative regimen context.",
      "Click 'Analyze Medication Regimen' in the Polypharmacy Analyzer to generate refreshed, verified findings for your updated regimen.",
    ],
  },
  {
    id: "severity-meaning",
    category: "evidence",
    categoryLabel: "Evidence",
    question: "What does the interaction severity mean?",
    summary:
      "Severity levels indicate the clinically documented degree of risk associated with a specific medication pair, derived directly from the curated DDInter database.",
    details: [
      "Major: Substantial clinical risk. Concomitant use frequently requires alternative therapies, strict clinical monitoring, or dosage adjustments.",
      "Moderate: Moderate clinical consequence. Concomitant use may alter drug efficacy or elevate adverse side effects; clinical oversight is warranted.",
      "Minor: Mild or negligible interaction risk. Usually does not require treatment alteration.",
      "TWOSIDES PV Signal: A statistical pharmacovigilance safety signal from adverse-event reporting systems indicating an increased reporting frequency, not a proven causal contraindication.",
    ],
  },
  {
    id: "clinical-evidence-vs-pv-signals",
    category: "evidence",
    categoryLabel: "Evidence",
    question: "What is the difference between clinical drug-interaction evidence and pharmacovigilance (PV) signals?",
    summary:
      "DDInter interactions represent curated clinical pharmacological evidence derived from literature, clinical trials, and pharmacology consensus with established severity (Major, Moderate, Minor). In contrast, TWOSIDES pharmacovigilance signals represent statistical reporting associations from post-marketing spontaneous adverse event reports (FDA FAERS).",
    details: [
      "Clinical evidence (DDInter): Identifies established pharmacological mechanisms, verified interactions, and actionable clinical monitoring or dosing guidance.",
      "Pharmacovigilance signals (TWOSIDES): Uses disproportionality metrics (e.g., Proportional Reporting Ratio / PRR) to identify adverse events reported more frequently than expected when two drugs are taken together.",
      "PV signals do NOT establish a confirmed interaction or determine clinical severity; they highlight potential safety signals that warrant further investigation.",
      "AEGIS strictly maintains PV signals in a distinct evidence section and never conflates them with curated clinical interaction levels.",
    ],
  },
  {
    id: "evidence-not-available",
    category: "evidence",
    categoryLabel: "Evidence",
    question: "Does 'Evidence Not Available' mean the drug combination is safe?",
    summary:
      "No. When a result shows 'Evidence Not Available' (or 'No Supported Evidence'), it indicates only that no indexed clinical interactions or pharmacovigilance signals exist for that specific medication pair in current AEGIS data sources (DDInter, TWOSIDES, and FDA DailyMed). Missing evidence is never proof of safety.",
    details: [
      "Absence of indexed evidence does NOT prove that no interaction exists or that concurrent use is without risk.",
      "Newly approved drugs, less common combinations, or undocumented metabolic pathways may interact despite the absence of an indexed record.",
      "Clinicians should always consult comprehensive primary medical literature, clinical pharmacology references, and official product labels when evaluating unindexed combinations.",
    ],
    callout: {
      type: "caution",
      text: "IMPORTANT: Missing evidence must never be interpreted as proof that a medication combination is safe. Absence of evidence is not evidence of absence.",
    },
  },
  {
    id: "data-sources",
    category: "evidence",
    categoryLabel: "Evidence",
    question: "Where does AEGIS get interaction/evidence information?",
    summary:
      "AEGIS synthesizes information exclusively from vetted biomedical and governmental databases without generating ungrounded claims.",
    details: [
      "RxNorm (U.S. National Library of Medicine): Standardized medical nomenclature, clinical drug concepts, and active ingredients.",
      "DDInter: Curated clinical interaction database created through systematic literature review and clinical pharmacology consensus.",
      "TWOSIDES (nSIDES / FDA FAERS): Data-driven pharmacovigilance repository documenting multi-drug adverse reaction signals.",
      "FDA DailyMed: Official FDA package inserts, manufacturer prescribing labels, and contraindication warnings.",
    ],
  },
  {
    id: "interaction-network",
    category: "visualizations",
    categoryLabel: "Visualizations",
    question: "What is the Interaction Network?",
    summary:
      "The Interaction Network is an interactive topological graph visualization of your patient's medication regimen. Each medication appears as a node, and detected interactions appear as connecting edges color-coded by severity.",
    details: [
      "Spot polypharmacy hubs: Easily identify which medications participate in multiple interactions simultaneously.",
      "Interactive graph: Click or touch nodes to inspect connected medication pairs and view underlying clinical mechanisms.",
      "Responsive layout: Adapts to desktop and mobile screens, with horizontal scrolling or swiping available when larger regimen layouts exceed the viewport width.",
    ],
  },
  {
    id: "interaction-matrix",
    category: "visualizations",
    categoryLabel: "Visualizations",
    question: "What is the Interaction Matrix?",
    summary:
      "The Interaction Matrix is a compact grid layout that plots every medication in your regimen against every other medication, providing an immediate overview of interaction density across the entire regimen.",
    details: [
      "Color-coded grid cells reflect interaction severity at a glance.",
      "Click any cell in the matrix to navigate directly to detailed clinical evidence for that pair.",
    ],
  },
  {
    id: "interaction-history",
    category: "account",
    categoryLabel: "Account & History",
    question: "What is Interaction History?",
    summary:
      "When you are logged in to your clinician account, every completed regimen analysis is automatically saved to your private Interaction History. You can revisit past analyses at any time from the Clinical Dashboard or History page.",
    details: [
      "Stores analyzed medications, timestamp, pair counts, and highest detected severity.",
      "Provides quick collapsible access to summary pairwise findings and mechanism snippets.",
      "Strictly private and associated exclusively with your authenticated clinician account.",
    ],
  },
  {
    id: "history-pv-unclassified-legacy",
    category: "account",
    categoryLabel: "Account & History",
    question: "How should I interpret 'PV Signal', 'Unclassified', 'Unknown', and legacy history records?",
    summary:
      "AEGIS distinguishes between verified clinical severities and statistical pharmacovigilance findings. Modern records partition these metrics clearly, while historical records preserved from earlier platform versions may display unified legacy categories.",
    details: [
      "Modern partitioned records: Clearly separate classified clinical severities (Major, Moderate, Minor) from dedicated 'PV Signal' counts (TWOSIDES statistical signals) and 'Unclassified' pairs.",
      "Legacy history records: Analyses saved prior to Phase 4.1 display a combined 'PV / Unclassified' badge to honestly indicate that the underlying legacy record stored these counts together before the modern schema partition.",
      "'Unknown' in current filtering: Represents medication pairs where an interaction or safety signal exists in indexed sources, but cannot be classified into a standard Major, Moderate, or Minor clinical severity tier.",
      "PV-only findings are never counted as confirmed clinical interactions in modern history summaries or dashboard metrics.",
    ],
  },
  {
    id: "replay-analysis",
    category: "account",
    categoryLabel: "Account & History",
    question: "Can I replay an interaction analysis from History?",
    summary:
      "Yes. On any record in your History page or Recent Activity on your Dashboard, click the 'Replay Analysis' button.",
    details: [
      "Automatically restores all previously analyzed medications into the Polypharmacy Analyzer tray.",
      "Allows you to add new medications, adjust existing choices, or rerun the analysis with one click.",
    ],
  },
  {
    id: "delete-history",
    category: "account",
    categoryLabel: "Account & History",
    question: "Can I delete an item from Interaction History?",
    summary:
      "Yes. You can delete any individual history record at any time. Click the 'Delete' button on the history card, and confirm the deletion dialog. The record is permanently removed from the database immediately.",
  },
  {
    id: "update-profile",
    category: "account",
    categoryLabel: "Account & History",
    question: "How can I update my profile?",
    summary:
      "Authenticated users can access their Profile page by clicking their name in the top navigation or selecting 'View Profile' from the Clinical Dashboard.",
    details: [
      "View your registered institutional email address and account creation date.",
      "Edit your clinician display name or professional title (e.g., Dr. Jane Doe, PharmD).",
      "Click 'Save Profile' to commit changes instantly across all sessions.",
    ],
  },
  {
    id: "replacement-for-doctor",
    category: "general",
    categoryLabel: "General",
    question: "Is AEGIS a replacement for a doctor or pharmacist?",
    summary:
      "No. AEGIS is strictly an evidence-based informational and decision-support tool. It is not an automated medical diagnostic service and does not replace the professional clinical judgment of a licensed physician, clinical pharmacist, or healthcare provider.",
    callout: {
      type: "caution",
      text: "Never modify, start, or discontinue any prescription medication regimen without direct guidance and oversight from a qualified healthcare professional.",
    },
  },
];

const CATEGORIES: { id: FaqCategory; label: string }[] = [
  { id: "all", label: "All Questions" },
  { id: "general", label: "General & Safety" },
  { id: "interactions", label: "Interactions & Regimens" },
  { id: "evidence", label: "Evidence & Classification" },
  { id: "visualizations", label: "Visualizations" },
  { id: "account", label: "Account & History" },
];

export default function HelpPage({ onNavigate }: HelpPageProps) {
  const [selectedCategory, setSelectedCategory] = useState<FaqCategory>("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [openIds, setOpenIds] = useState<Set<string>>(
    new Set(["what-is-aegis", "what-does-checker-do"]),
  );

  const baseInputId = useId();

  // Filter FAQs based on category and search query
  const filteredFaqs = FAQ_DATA.filter((faq) => {
    const matchesCategory =
      selectedCategory === "all" || faq.category === selectedCategory;

    const query = searchQuery.trim().toLowerCase();
    if (!query) {
      return matchesCategory;
    }

    const matchesQuery =
      faq.question.toLowerCase().includes(query) ||
      faq.summary.toLowerCase().includes(query) ||
      faq.details?.some((d) => d.toLowerCase().includes(query)) ||
      faq.callout?.text.toLowerCase().includes(query);

    return matchesCategory && matchesQuery;
  });

  function toggleFaq(id: string) {
    setOpenIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  }

  function handleExpandAll() {
    setOpenIds(new Set(filteredFaqs.map((f) => f.id)));
  }

  function handleCollapseAll() {
    setOpenIds(new Set());
  }

  return (
    <div className="space-y-10 text-[var(--egise-text)]">
      {/* =========================================================
          HEADER
      ========================================================= */}
      <div className="border-b border-[var(--egise-border)] pb-8">
        <div className="flex items-center gap-2">
          <span className="h-2 w-2 rounded-full bg-[var(--egise-primary)]" />
          <p className="text-xs font-bold uppercase tracking-widest text-[var(--egise-primary)]">
            Knowledge &amp; Support
          </p>
        </div>

        <h1 className="mt-2 text-2xl font-black tracking-tight text-[var(--egise-text)] sm:text-3xl lg:text-4xl">
          Help &amp; FAQ
        </h1>

        <p className="mt-2 max-w-2xl text-xs leading-relaxed text-[var(--egise-text-secondary)] sm:text-sm">
          Find answers to common questions about using AEGIS, understanding
          drug interaction severity, interpreting biomedical evidence, and
          managing your clinical workspace.
        </p>

        {/* Quick Search Bar */}
        <div className="mt-6 max-w-xl">
          <div className="relative">
            <div className="pointer-events-none absolute inset-y-0 left-0 flex items-center pl-3.5 text-[var(--egise-text-muted)]">
              <svg
                className="h-4 w-4"
                fill="none"
                viewBox="0 0 24 24"
                stroke="currentColor"
                strokeWidth={2}
                aria-hidden="true"
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z"
                />
              </svg>
            </div>

            <input
              id={`${baseInputId}-search`}
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search questions (e.g. severity, history, replay, evidence)..."
              className="w-full rounded-xl border border-[var(--egise-border-strong)] bg-[var(--egise-card)] py-2.5 pl-10 pr-10 text-xs text-[var(--egise-text)] shadow-xs transition placeholder:text-[var(--egise-text-muted)] focus:border-[var(--egise-primary)] focus:outline-none focus:ring-2 focus:ring-[var(--egise-primary)]/15 sm:text-sm"
              aria-label="Search FAQs"
            />

            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery("")}
                className="absolute inset-y-0 right-0 flex items-center pr-3 text-xs text-[var(--egise-text-muted)] hover:text-[var(--egise-text)]"
                aria-label="Clear search query"
              >
                Clear
              </button>
            )}
          </div>
        </div>
      </div>

      {/* =========================================================
          CATEGORY FILTER TABS & BULK CONTROLS
      ========================================================= */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        {/* Category Pills (horizontally scrollable on mobile) */}
        <div className="relative max-w-full">
          <div
            className="flex items-center gap-1.5 overflow-x-auto pb-1 text-xs [scrollbar-width:none] [-webkit-overflow-scrolling:touch]"
            role="tablist"
            aria-label="FAQ Categories"
          >
            {CATEGORIES.map((cat) => {
              const isSelected = selectedCategory === cat.id;
              return (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => setSelectedCategory(cat.id)}
                  role="tab"
                  aria-selected={isSelected}
                  className={`shrink-0 whitespace-nowrap rounded-lg px-3 py-1.5 font-semibold transition ${
                    isSelected
                      ? "bg-[var(--egise-primary)] text-white shadow-xs"
                      : "border border-[var(--egise-border)] bg-[var(--egise-card)] text-[var(--egise-text-secondary)] hover:border-[var(--egise-border-strong)] hover:bg-[var(--egise-card-hover)] hover:text-[var(--egise-text)]"
                  }`}
                >
                  {cat.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* Expand / Collapse Controls */}
        <div className="flex shrink-0 items-center gap-2 text-xs">
          <button
            type="button"
            onClick={handleExpandAll}
            className="rounded-md border border-[var(--egise-border)] bg-[var(--egise-card)] px-2.5 py-1 font-medium text-[var(--egise-text-secondary)] transition hover:bg-[var(--egise-card-hover)] hover:text-[var(--egise-text)] active:bg-[var(--egise-card-hover)]"
          >
            Expand All
          </button>
          <button
            type="button"
            onClick={handleCollapseAll}
            className="rounded-md border border-[var(--egise-border)] bg-[var(--egise-card)] px-2.5 py-1 font-medium text-[var(--egise-text-secondary)] transition hover:bg-[var(--egise-card-hover)] hover:text-[var(--egise-text)] active:bg-[var(--egise-card-hover)]"
          >
            Collapse All
          </button>
        </div>
      </div>

      {/* =========================================================
          FAQ ACCORDION LIST
      ========================================================= */}
      {filteredFaqs.length > 0 ? (
        <div className="space-y-3.5" role="list">
          {filteredFaqs.map((faq, index) => {
            const isOpen = openIds.has(faq.id);
            const questionId = `faq-q-${faq.id}`;
            const answerId = `faq-a-${faq.id}`;

            return (
              <div
                key={faq.id}
                role="listitem"
                className={`overflow-hidden rounded-2xl border transition-all duration-200 ${
                  isOpen
                    ? "border-[var(--egise-border-strong)] bg-[var(--egise-card)] shadow-xs"
                    : "border-[var(--egise-border)] bg-[var(--egise-card)] hover:border-[var(--egise-border-strong)] hover:bg-[var(--egise-card-hover)]"
                }`}
              >
                {/* Accordion Header Button */}
                <button
                  id={questionId}
                  type="button"
                  onClick={() => toggleFaq(faq.id)}
                  aria-expanded={isOpen}
                  aria-controls={answerId}
                  className="flex w-full cursor-pointer items-start justify-between gap-3 px-4 py-4 text-left transition focus:outline-none focus:ring-2 focus:ring-[var(--egise-primary)]/40 sm:px-6 sm:py-4.5"
                >
                  <div className="flex min-w-0 flex-1 items-start gap-3">
                    <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[var(--egise-primary-soft)] text-xs font-bold text-[var(--egise-primary)] ring-1 ring-[var(--egise-border)]">
                      {index + 1}
                    </span>

                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-semibold text-[var(--egise-text)] break-words sm:text-base">
                          {faq.question}
                        </span>

                        <span className="shrink-0 rounded-md bg-[var(--egise-primary-soft)] px-2 py-0.5 text-xs font-bold uppercase tracking-wider text-[var(--egise-primary)]">
                          {faq.categoryLabel}
                        </span>
                      </div>
                    </div>
                  </div>

                  {/* Toggle Indicator Icon */}
                  <span
                    className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[var(--egise-background)] text-[var(--egise-text-muted)] transition-transform duration-200 ${
                      isOpen
                        ? "rotate-180 text-[var(--egise-primary)]"
                        : "text-[var(--egise-text-muted)]"
                    }`}
                    aria-hidden="true"
                  >
                    <svg
                      className="h-4 w-4"
                      fill="none"
                      viewBox="0 0 24 24"
                      stroke="currentColor"
                      strokeWidth={2}
                    >
                      <path
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        d="M19 9l-7 7-7-7"
                      />
                    </svg>
                  </span>
                </button>

                {/* Accordion Body */}
                {isOpen && (
                  <div
                    id={answerId}
                    role="region"
                    aria-labelledby={questionId}
                    className="border-t border-[var(--egise-border)] bg-[var(--egise-background)]/60 px-4 pt-3.5 pb-5 text-xs text-[var(--egise-text-secondary)] sm:px-6 sm:pb-6 sm:text-sm"
                  >
                    <div className="space-y-3 pl-9 sm:pl-9">
                      <p className="leading-relaxed text-[var(--egise-text)] break-words">
                        {faq.summary}
                      </p>

                      {faq.details && faq.details.length > 0 && (
                        <ul className="space-y-1.5 pt-1 text-xs text-[var(--egise-text-secondary)]">
                          {faq.details.map((detail, idx) => (
                            <li key={idx} className="flex items-start gap-2">
                              <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--egise-primary)]" />
                              <span className="break-words leading-relaxed">
                                {detail}
                              </span>
                            </li>
                          ))}
                        </ul>
                      )}

                      {faq.callout && (
                        <div
                          className={`mt-3 rounded-xl border p-3.5 text-xs leading-relaxed ${
                            faq.callout.type === "caution"
                              ? "border-amber-300 bg-amber-50/80 text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-amber-200"
                              : "border-blue-200 bg-blue-50/80 text-blue-900 dark:border-blue-900/60 dark:bg-blue-950/30 dark:text-blue-200"
                          }`}
                        >
                          <div className="flex items-start gap-2.5">
                            <svg
                              className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400"
                              fill="none"
                              viewBox="0 0 24 24"
                              stroke="currentColor"
                              strokeWidth={2}
                              aria-hidden="true"
                            >
                              <path
                                strokeLinecap="round"
                                strokeLinejoin="round"
                                d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z"
                              />
                            </svg>
                            <p className="break-words">{faq.callout.text}</p>
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      ) : (
        /* Empty State */
        <div className="rounded-2xl border border-dashed border-[var(--egise-border)] bg-[var(--egise-card)] p-10 text-center">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl bg-[var(--egise-primary-soft)] text-[var(--egise-primary)]">
            <svg
              className="h-6 w-6"
              fill="none"
              viewBox="0 0 24 24"
              stroke="currentColor"
              strokeWidth={1.8}
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                d="M9.172 16.172a4 4 0 015.656 0M9 10h.01M15 10h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z"
              />
            </svg>
          </div>

          <p className="mt-3 text-sm font-semibold text-[var(--egise-text)]">
            No matching questions found
          </p>

          <p className="mt-1 text-xs text-[var(--egise-text-secondary)]">
            No FAQs matched &ldquo;{searchQuery}&rdquo;. Try another term or
            clear your search filter.
          </p>

          <button
            type="button"
            onClick={() => {
              setSearchQuery("");
              setSelectedCategory("all");
            }}
            className="mt-4 inline-flex items-center gap-1.5 rounded-lg bg-[var(--egise-primary)] px-3.5 py-1.5 text-xs font-semibold text-white transition hover:opacity-90 dark:text-slate-950"
          >
            Reset Filters
          </button>
        </div>
      )}

      {/* =========================================================
          ACTION CARDS (QUICK NAVIGATION)
      ========================================================= */}
      <div className="grid gap-4 pt-4 sm:grid-cols-2">
        <div className="rounded-2xl border border-[var(--egise-border)] bg-[var(--egise-card)] p-6 shadow-xs">
          <h3 className="text-sm font-bold text-[var(--egise-text)] sm:text-base">
            Ready to evaluate a medication regimen?
          </h3>
          <p className="mt-1 text-xs text-[var(--egise-text-secondary)]">
            Screen multi-drug combinations with our high-performance
            Polypharmacy Analyzer.
          </p>
          <div className="mt-4">
            <button
              type="button"
              onClick={() => onNavigate("analyzer")}
              className="inline-flex cursor-pointer items-center gap-2 rounded-xl bg-[var(--egise-primary)] px-4 py-2 text-xs font-bold text-white shadow-xs transition hover:opacity-90 active:opacity-80 dark:text-slate-950"
            >
              <span>Launch Analyzer</span>
              <span aria-hidden="true">→</span>
            </button>
          </div>
        </div>

        <div className="rounded-2xl border border-[var(--egise-border)] bg-[var(--egise-card)] p-6 shadow-xs">
          <h3 className="text-sm font-bold text-[var(--egise-text)] sm:text-base">
            Explore biomedical evidence sources
          </h3>
          <p className="mt-1 text-xs text-[var(--egise-text-secondary)]">
            Learn more about DDInter classifications, TWOSIDES signals, and
            FDA DailyMed package inserts.
          </p>
          <div className="mt-4">
            <button
              type="button"
              onClick={() => onNavigate("evidence")}
              className="inline-flex cursor-pointer items-center gap-2 rounded-xl border border-[var(--egise-border-strong)] bg-[var(--egise-background)] px-4 py-2 text-xs font-bold text-[var(--egise-text)] shadow-xs transition hover:bg-[var(--egise-card-hover)]"
            >
              <span>View Evidence Center</span>
              <span aria-hidden="true">→</span>
            </button>
          </div>
        </div>
      </div>

      {/* =========================================================
          SAFETY DISCLAIMER BANNER
      ========================================================= */}
      <div className="pt-2">
        <DisclaimerBanner />
      </div>
    </div>
  );
}
