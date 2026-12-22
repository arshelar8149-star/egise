import { useEffect, useMemo, useState } from "react";
import {
  buildPairResultLookupMap,
  generateUniquePairs,
  getBrandDisplayState,
  getCleanGenericProductName,
  getMedicationSelectionKey,
  lookupPairResult,
} from "../lib/utils";
import { parseRxNormConcept } from "../lib/rxNormParser";
import { VIEW_ROUTES } from "../lib/navigation";
import type {
  ActiveView,
  DuplicateIngredientFinding,
  Medication,
  PairResult,
} from "../types";

import DosageFormVisual from "../components/common/DosageFormVisual";
import InteractionMatrix from "../components/matrix/InteractionMatrix";
import InteractionNetwork from "../components/network/InteractionNetwork";
import AnalysisMetrics from "../components/results/AnalysisMetrics";
import DuplicateIngredientsCard from "../components/results/DuplicateIngredientsCard";
import InteractionDetailsModal from "../components/results/InteractionDetailsModal";
import PairCard from "../components/results/PairCard";

type ResultsPageProps = {
  selectedMedications: Medication[];
  pairResults: PairResult[];
  twosidesCount: number;
  duplicateIngredients?: DuplicateIngredientFinding[];
  onNavigate: (view: ActiveView) => void;
  initialTab?: ResultTab;
  hasAnalyzed?: boolean;
};

type ResultTab = "pairs" | "matrix" | "network" | "drugs";

type SeverityFilter =
  | "ALL"
  | "MAJOR"
  | "MODERATE"
  | "MINOR"
  | "UNKNOWN"
  | "EVIDENCE_NOT_AVAILABLE";

const FILTER_LABELS: Record<SeverityFilter, string> = {
  ALL: "All",
  MAJOR: "Major",
  MODERATE: "Moderate",
  MINOR: "Minor",
  UNKNOWN: "Unknown",
  EVIDENCE_NOT_AVAILABLE: "Evidence Not Available",
};

export default function ResultsPage({
  selectedMedications,
  pairResults,
  twosidesCount,
  duplicateIngredients = [],
  onNavigate,
  initialTab,
  hasAnalyzed = false,
}: ResultsPageProps) {
  const [activeTab, setActiveTab] = useState<ResultTab>(() => {
    if (initialTab) return initialTab;
    if (typeof window !== "undefined") {
      const tabParam = new URLSearchParams(window.location.search).get("tab");
      if (
        tabParam === "pairs" ||
        tabParam === "matrix" ||
        tabParam === "network" ||
        tabParam === "drugs"
      ) {
        return tabParam;
      }
    }
    return "pairs";
  });

  useEffect(() => {
    if (initialTab && initialTab !== activeTab) {
      setActiveTab(initialTab);
    }
  }, [initialTab]);

  useEffect(() => {
    function handleResultsPopState() {
      if (typeof window !== "undefined") {
        const tabParam = new URLSearchParams(window.location.search).get("tab");
        if (
          tabParam === "pairs" ||
          tabParam === "matrix" ||
          tabParam === "network" ||
          tabParam === "drugs"
        ) {
          setActiveTab(tabParam);
        } else if (!tabParam) {
          setActiveTab(initialTab || "pairs");
        }
      }
    }

    window.addEventListener("popstate", handleResultsPopState);
    return () => window.removeEventListener("popstate", handleResultsPopState);
  }, [initialTab]);

  function handleTabSelect(tab: ResultTab) {
    setActiveTab(tab);
    if (typeof window !== "undefined" && window.history) {
      const searchParams = new URLSearchParams(window.location.search);
      if (tab === "pairs") {
        searchParams.delete("tab");
      } else {
        searchParams.set("tab", tab);
      }
      const nextPath =
        window.location.pathname === "/matrix" ||
        window.location.pathname === "/network"
          ? VIEW_ROUTES.results
          : window.location.pathname;
      const newSearch = searchParams.toString();
      const newUrl = `${nextPath}${newSearch ? `?${newSearch}` : ""}${window.location.hash}`;
      window.history.replaceState(window.history.state, "", newUrl);
    }
  }

  const [filter, setFilter] = useState<SeverityFilter>("ALL");

  const [selectedPairData, setSelectedPairData] = useState<{
    pairResult: PairResult;
    first: Medication;
    second: Medication;
  } | null>(null);

  const medicationCount = selectedMedications.length;

  const pairs = useMemo(
    () => generateUniquePairs(selectedMedications),
    [selectedMedications],
  );
  const pairCount = pairs.length;
  const pairResultLookup = useMemo(
    () => buildPairResultLookupMap(pairResults),
    [pairResults],
  );

  /*
   * Filter pairwise results.
   *
   * Semantics:
   * - "ALL": Shows all interaction results.
   * - "MAJOR": Shows only Major DDInter results.
   * - "MODERATE": Shows only Moderate DDInter results.
   * - "MINOR": Shows only Minor DDInter results.
   * - "UNKNOWN": An interaction/result exists, but its severity cannot be confidently classified
   *   (DDInter level Unknown or TWOSIDES PV signal).
   * - "EVIDENCE_NOT_AVAILABLE": Shows only results whose existing data represents insufficient
   *   supported evidence (!ddinter && !twosides).
   */
  const filteredPairs = pairs.filter((pair) => {
    if (filter === "ALL") {
      return true;
    }

    const pairResult = lookupPairResult(
      pairResultLookup,
      pair.first,
      pair.second,
    );

    const ddinter = pairResult?.ddinterInteraction;
    const twosides = pairResult?.interaction;

    if (filter === "MAJOR") {
      return ddinter?.level === "Major";
    }

    if (filter === "MODERATE") {
      return ddinter?.level === "Moderate";
    }

    if (filter === "MINOR") {
      return ddinter?.level === "Minor";
    }

    if (filter === "UNKNOWN") {
      return (
        (Boolean(ddinter) &&
          ddinter?.level !== "Major" &&
          ddinter?.level !== "Moderate" &&
          ddinter?.level !== "Minor") ||
        (!ddinter && Boolean(twosides))
      );
    }

    if (filter === "EVIDENCE_NOT_AVAILABLE") {
      const hasClinicalAnswers = Boolean(
        pairResult?.clinicalExplanation?.answers &&
          Object.values(pairResult.clinicalExplanation.answers).some(
            (ans) =>
              ans &&
              !ans.isFallback &&
              (ans.evidenceScope === "exact_pair" || ans.evidenceScope === "drug_class") &&
              Array.isArray(ans.evidence) &&
              ans.evidence.length > 0,
          ),
      );
      return !ddinter && !twosides && !hasClinicalAnswers;
    }

    return true;
  });

  function handleOpenDetails(
    pairResult: PairResult,
    first: Medication,
    second: Medication,
  ) {
    setSelectedPairData({
      pairResult,
      first,
      second,
    });
  }

  return (
    <div className="space-y-8">
      {/* =========================================================
          RESULTS HEADER
      ========================================================= */}
      <div className="border-b border-[var(--egise-border)] pb-6">
        <div className="flex flex-col gap-5 lg:flex-row lg:items-end lg:justify-between">
          <div>
            <div className="flex items-center gap-2">
              <span
                className={`h-2 w-2 rounded-full ${
                  hasAnalyzed ? "bg-[var(--egise-primary)]" : "bg-amber-500"
                }`}
              />

              <p
                className={`text-xs font-semibold uppercase tracking-[0.16em] ${
                  hasAnalyzed
                    ? "text-[var(--egise-primary)]"
                    : "text-amber-600 dark:text-amber-400"
                }`}
              >
                {hasAnalyzed ? "Analysis Complete" : "No Active Analysis"}
              </p>
            </div>

            <h1 className="mt-2 text-2xl font-semibold tracking-tight text-[var(--egise-text)] sm:text-3xl">
              Interaction Analysis Results
            </h1>

            <p className="mt-2 max-w-2xl text-sm leading-6 text-[var(--egise-text-secondary)]">
              {hasAnalyzed
                ? `AEGIS reviewed available evidence for ${medicationCount} medications and ${pairCount} medication pairs.`
                : medicationCount >= 2
                  ? `A regimen of ${medicationCount} medications is currently selected, but has not yet been analyzed for interactions. Run an analysis in the Polypharmacy Analyzer to evaluate interaction evidence.`
                  : "No medication regimen has been evaluated yet. Use the Polypharmacy Analyzer to assemble a regimen and check for interactions."}
            </p>
          </div>

          <div className="flex flex-wrap gap-2">
            <a
              href={VIEW_ROUTES.analyzer}
              onClick={(e) => {
                e.preventDefault();
                onNavigate("analyzer");
              }}
              className={
                hasAnalyzed
                  ? "inline-flex items-center gap-2 rounded-lg border border-[var(--egise-border)] bg-[var(--egise-card)] px-3.5 py-2 text-sm font-medium text-[var(--egise-text-secondary)] transition hover:border-[var(--egise-border-strong)] hover:bg-[var(--egise-card-hover)] hover:text-[var(--egise-text)]"
                  : "inline-flex items-center gap-2 rounded-lg bg-[var(--egise-primary)] px-4 py-2 text-sm font-medium text-white transition hover:opacity-90"
              }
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
                  d="M11 17l-5-5m0 0l5-5m-5 5h12"
                />
              </svg>

              {hasAnalyzed ? "Modify Analysis" : "Open Analyzer"}
            </a>

            {hasAnalyzed && (
              <a
                href={VIEW_ROUTES.reports}
                onClick={(e) => {
                  e.preventDefault();
                  onNavigate("reports");
                }}
                className="inline-flex items-center gap-2 rounded-lg bg-[var(--egise-primary)] px-3.5 py-2 text-sm font-medium text-white transition hover:opacity-90"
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
                    d="M9 17v-2m3 2v-4m3 4v-6m2 10H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z"
                  />
                </svg>

                Generate Report
              </a>
            )}
          </div>
        </div>
      </div>

      {/* =========================================================
          ANALYSIS METRICS OR UNANALYSED NOTICE
      ========================================================= */}
      {hasAnalyzed ? (
        <>
          <AnalysisMetrics
            medicationCount={medicationCount}
            pairCount={pairCount}
            pairResults={pairResults}
            twosidesCount={twosidesCount}
          />
          <DuplicateIngredientsCard
            duplicateIngredients={duplicateIngredients}
            hasAnalyzed={hasAnalyzed}
          />
        </>
      ) : (
        <div className="rounded-2xl border border-[var(--egise-border)] bg-[var(--egise-card)] p-6 shadow-sm">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="space-y-1">
              <div className="flex items-center gap-2">
                <span className="inline-flex items-center rounded-md bg-amber-50 px-2 py-0.5 text-xs font-semibold text-amber-700 ring-1 ring-amber-600/20 dark:bg-amber-950/30 dark:text-amber-300">
                  Unanalysed Regimen
                </span>
                <span className="text-xs text-[var(--egise-text-muted)]">
                  {medicationCount === 0
                    ? "No medications in regimen"
                    : `${medicationCount} medication${medicationCount === 1 ? "" : "s"} assembled (${pairCount} pair${pairCount === 1 ? "" : "s"} to evaluate)`}
                </span>
              </div>
              <p className="text-sm text-[var(--egise-text-secondary)]">
                {medicationCount >= 2
                  ? "Your selected medications have not yet been evaluated for drug interactions. Run polypharmacy analysis to view interaction classifications and evidence."
                  : "No medication regimen has been evaluated. To check for potential drug interactions, add at least two medications in the analyzer."}
              </p>
              <p className="text-xs text-[var(--egise-text-muted)]">
                Note: This is an unanalysed state, distinguishing it from an analysis where zero interactions were found.
              </p>
            </div>
            <a
              href={VIEW_ROUTES.analyzer}
              onClick={(e) => {
                e.preventDefault();
                onNavigate("analyzer");
              }}
              className="inline-flex shrink-0 items-center justify-center gap-2 rounded-xl bg-[var(--egise-primary)] px-5 py-2.5 text-xs font-bold text-white shadow-sm transition hover:opacity-90"
            >
              Go to Polypharmacy Analyzer →
            </a>
          </div>
        </div>
      )}

      {/* =========================================================
          RESULTS TABS + FILTERS
      ========================================================= */}
      <div className="border-b border-[var(--egise-border)] pb-3">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          {/* Tabs */}
          <div className="max-w-full">
            <div
              className="flex flex-wrap items-center gap-1.5"
              role="tablist"
              aria-label="Analysis Results Tabs"
            >
              <button
                type="button"
                role="tab"
                id="tab-pairs"
                aria-selected={activeTab === "pairs"}
                aria-controls="panel-pairs"
                onClick={() => handleTabSelect("pairs")}
                className={`shrink-0 whitespace-nowrap rounded-lg px-3 py-2 text-xs font-medium transition sm:px-4 sm:text-sm ${
                  activeTab === "pairs"
                    ? "bg-[var(--egise-primary)] text-white shadow-xs"
                    : "text-[var(--egise-text-secondary)] hover:bg-[var(--egise-card-hover)] hover:text-[var(--egise-text)]"
                }`}
              >
                Pairwise Findings ({hasAnalyzed ? pairs.length : 0})
              </button>

              <button
                type="button"
                role="tab"
                id="tab-matrix"
                aria-selected={activeTab === "matrix"}
                aria-controls="panel-matrix"
                onClick={() => handleTabSelect("matrix")}
                className={`shrink-0 whitespace-nowrap rounded-lg px-3 py-2 text-xs font-medium transition sm:px-4 sm:text-sm ${
                  activeTab === "matrix"
                    ? "bg-[var(--egise-primary)] text-white shadow-xs"
                    : "text-[var(--egise-text-secondary)] hover:bg-[var(--egise-card-hover)] hover:text-[var(--egise-text)]"
                }`}
              >
                Interaction Matrix
              </button>

              <button
                type="button"
                role="tab"
                id="tab-network"
                aria-selected={activeTab === "network"}
                aria-controls="panel-network"
                onClick={() => handleTabSelect("network")}
                className={`shrink-0 whitespace-nowrap rounded-lg px-3 py-2 text-xs font-medium transition sm:px-4 sm:text-sm ${
                  activeTab === "network"
                    ? "bg-[var(--egise-primary)] text-white shadow-xs"
                    : "text-[var(--egise-text-secondary)] hover:bg-[var(--egise-card-hover)] hover:text-[var(--egise-text)]"
                }`}
              >
                Interaction Network
              </button>

              <button
                type="button"
                role="tab"
                id="tab-drugs"
                aria-selected={activeTab === "drugs"}
                aria-controls="panel-drugs"
                onClick={() => handleTabSelect("drugs")}
                className={`shrink-0 whitespace-nowrap rounded-lg px-3 py-2 text-xs font-medium transition sm:px-4 sm:text-sm ${
                  activeTab === "drugs"
                    ? "bg-[var(--egise-primary)] text-white shadow-xs"
                    : "text-[var(--egise-text-secondary)] hover:bg-[var(--egise-card-hover)] hover:text-[var(--egise-text)]"
                }`}
              >
                Medication Details ({medicationCount})
              </button>
            </div>
          </div>

          {/* Filters */}
          {hasAnalyzed && activeTab === "pairs" && (
            <div className="max-w-full">
              <div
                role="group"
                aria-label="Filter interaction findings by severity"
                className="flex flex-wrap items-center gap-1.5 text-xs"
              >
                <span className="shrink-0 mr-1 font-medium text-[var(--egise-text-muted)]">
                  Filter:
                </span>

                {[
                  {
                    id: "ALL",
                    label: "All",
                  },
                  {
                    id: "MAJOR",
                    label: "Major",
                  },
                  {
                    id: "MODERATE",
                    label: "Moderate",
                  },
                  {
                    id: "MINOR",
                    label: "Minor",
                  },
                  {
                    id: "UNKNOWN",
                    label: "Unknown",
                  },
                  {
                    id: "EVIDENCE_NOT_AVAILABLE",
                    label: "Evidence Not Available",
                  },
                ].map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() =>
                      setFilter(item.id as SeverityFilter)
                    }
                    className={`shrink-0 whitespace-nowrap rounded-md border px-2.5 py-1.5 font-medium transition ${
                      filter === item.id
                        ? "border-[var(--egise-primary)] bg-[var(--egise-primary-soft)] text-[var(--egise-primary)]"
                        : "border-[var(--egise-border)] bg-[var(--egise-card)] text-[var(--egise-text-secondary)] hover:border-[var(--egise-border-strong)] hover:bg-[var(--egise-card-hover)] hover:text-[var(--egise-text)]"
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* =========================================================
          PAIRWISE FINDINGS
      ========================================================= */}
      {activeTab === "pairs" && (
        hasAnalyzed ? (
          <div id="panel-pairs" role="tabpanel" aria-labelledby="tab-pairs" className="space-y-5">
            {/* Explanation */}
            <div className="rounded-xl border border-[var(--egise-border)] bg-[var(--egise-card)] p-4 shadow-sm">
              <div className="flex items-start gap-3">
                <div className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-[var(--egise-primary-soft)] text-[var(--egise-primary)]">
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
                      d="M13 16h-1v-4h-1m1-4h.01M12 3a9 9 0 100 18 9 9 0 000-18z"
                    />
                  </svg>
                </div>

                <div>
                  <h2 className="text-sm font-semibold text-[var(--egise-text)]">
                    How to read these findings
                  </h2>

                  <p className="mt-1 text-xs leading-5 text-[var(--egise-text-secondary)]">
                    Each card represents one unique medication pair. DDInter
                    provides an interaction classification when evidence is
                    available. A TWOSIDES PV Signal is a statistical safety
                    signal. If neither appears, no supported evidence was found
                    in the currently indexed AEGIS sources.
                  </p>
                </div>
              </div>
            </div>

            {filteredPairs.length > 0 ? (
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                {filteredPairs.map((pair) => {
                  const pairResult = lookupPairResult(
                    pairResultLookup,
                    pair.first,
                    pair.second,
                  );

                  return (
                    <PairCard
                      key={`${getMedicationSelectionKey(pair.first)}:::${getMedicationSelectionKey(pair.second)}`}
                      pair={pair}
                      pairResult={pairResult}
                      onOpenDetails={handleOpenDetails}
                    />
                  );
                })}
              </div>
            ) : (
              <div className="rounded-xl border border-[var(--egise-border)] bg-[var(--egise-card)] p-10 text-center shadow-sm">
                <div className="mx-auto flex h-10 w-10 items-center justify-center rounded-xl bg-[var(--egise-primary-soft)] text-[var(--egise-primary)]">
                  <svg
                    className="h-5 w-5"
                    fill="none"
                    viewBox="0 0 24 24"
                    stroke="currentColor"
                  >
                    <path
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      strokeWidth={1.5}
                      d="M3 4a1 1 0 011-1h16a1 1 0 011 1v2.586a1 1 0 01-.293.707l-6.414 6.414a1 1 0 00-.293.707V17l-4 4v-6.586a1 1 0 00-.293-.707L3.293 7.293A1 1 0 013 6.586V4z"
                    />
                  </svg>
                </div>
                <h3 className="mt-3 text-sm font-semibold text-[var(--egise-text)]">
                  No medication pairs match the &ldquo;{FILTER_LABELS[filter]}&rdquo; filter
                </h3>

                <p className="mt-1 text-xs text-[var(--egise-text-secondary)]">
                  All {pairs.length} evaluated medication pair{pairs.length === 1 ? "" : "s"} remain in your regimen.
                  This filter narrows visible results without modifying your analysis.
                </p>

                <div className="mt-4">
                  <button
                    type="button"
                    onClick={() => setFilter("ALL")}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--egise-primary)] px-3.5 py-1.5 text-xs font-medium text-white transition hover:opacity-90"
                  >
                    Reset filter to All
                  </button>
                </div>
              </div>
            )}
          </div>
        ) : (
          <div className="rounded-2xl border border-[var(--egise-border)] bg-[var(--egise-card)] p-12 text-center shadow-sm">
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
            <h3 className="mt-4 text-base font-bold text-[var(--egise-text)]">
              No Analysis Results Available
            </h3>
            <p className="mx-auto mt-2 max-w-md text-xs leading-5 text-[var(--egise-text-secondary)]">
              AEGIS has not evaluated any medication pairs for this session yet. This distinguishes an unanalysed state from a completed evaluation with zero detected findings.
            </p>
            <div className="mt-6">
              <a
                href={VIEW_ROUTES.analyzer}
                onClick={(e) => {
                  e.preventDefault();
                  onNavigate("analyzer");
                }}
                className="inline-flex items-center gap-2 rounded-xl bg-[var(--egise-primary)] px-5 py-2.5 text-xs font-bold text-white shadow-sm transition hover:opacity-90"
              >
                Open Polypharmacy Analyzer
              </a>
            </div>
          </div>
        )
      )}

      {/* =========================================================
          MATRIX VIEW
      ========================================================= */}
      {activeTab === "matrix" && (
        hasAnalyzed ? (
          <div id="panel-matrix" role="tabpanel" aria-labelledby="tab-matrix" className="space-y-4">
            <div className="rounded-xl border border-[var(--egise-border)] bg-[var(--egise-card)] p-4 shadow-sm">
              <h2 className="text-sm font-semibold text-[var(--egise-text)]">
                Interaction Matrix
              </h2>

              <p className="mt-1 text-xs leading-5 text-[var(--egise-text-secondary)]">
                Each row and column is a selected medication. A cell shows the
                evidence for that pair. Diagonal cells compare a medication with
                itself, so they are not interaction pairs.
              </p>
            </div>

            <InteractionMatrix
              medications={selectedMedications}
              pairResults={pairResults}
              onSelectPair={handleOpenDetails}
            />
          </div>
        ) : (
          <div className="rounded-2xl border border-[var(--egise-border)] bg-[var(--egise-card)] p-12 text-center shadow-sm">
            <h3 className="text-base font-bold text-[var(--egise-text)]">
              Interaction Matrix Unavailable
            </h3>
            <p className="mx-auto mt-2 max-w-md text-xs leading-5 text-[var(--egise-text-secondary)]">
              Matrix visualization requires a completed analysis. Please assemble a regimen and check interactions first.
            </p>
            <div className="mt-6">
              <a
                href={VIEW_ROUTES.analyzer}
                onClick={(e) => {
                  e.preventDefault();
                  onNavigate("analyzer");
                }}
                className="inline-flex items-center gap-2 rounded-xl bg-[var(--egise-primary)] px-5 py-2.5 text-xs font-bold text-white shadow-sm transition hover:opacity-90"
              >
                Open Polypharmacy Analyzer
              </a>
            </div>
          </div>
        )
      )}

      {/* =========================================================
          NETWORK VIEW
      ========================================================= */}
      {activeTab === "network" && (
        hasAnalyzed ? (
          <div id="panel-network" role="tabpanel" aria-labelledby="tab-network" className="space-y-4">
            <div className="rounded-xl border border-[var(--egise-border)] bg-[var(--egise-card)] p-4 shadow-sm">
              <h2 className="text-sm font-semibold text-[var(--egise-text)]">
                Interaction Network
              </h2>

              <p className="mt-1 text-xs leading-5 text-[var(--egise-text-secondary)]">
                Each node represents a selected medication. Every evaluated
                medication pair is shown in the network. Colored lines indicate
                supported evidence, while neutral lines indicate that the pair was
                evaluated but no supported interaction evidence was identified.
              </p>
            </div>

            <InteractionNetwork
              medications={selectedMedications}
              pairResults={pairResults}
              onSelectPair={handleOpenDetails}
              onSelectDrug={() => handleTabSelect("drugs")}
            />
          </div>
        ) : (
          <div className="rounded-2xl border border-[var(--egise-border)] bg-[var(--egise-card)] p-12 text-center shadow-sm">
            <h3 className="text-base font-bold text-[var(--egise-text)]">
              Interaction Network Unavailable
            </h3>
            <p className="mx-auto mt-2 max-w-md text-xs leading-5 text-[var(--egise-text-secondary)]">
              Network graph visualization is generated after analyzing polypharmacy interactions. Please run an analysis to view the network.
            </p>
            <div className="mt-6">
              <a
                href={VIEW_ROUTES.analyzer}
                onClick={(e) => {
                  e.preventDefault();
                  onNavigate("analyzer");
                }}
                className="inline-flex items-center gap-2 rounded-xl bg-[var(--egise-primary)] px-5 py-2.5 text-xs font-bold text-white shadow-sm transition hover:opacity-90"
              >
                Open Polypharmacy Analyzer
              </a>
            </div>
          </div>
        )
      )}

      {/* =========================================================
          MEDICATION DETAILS
      ========================================================= */}
      {activeTab === "drugs" && (
        selectedMedications.length === 0 ? (
          <div className="rounded-2xl border border-[var(--egise-border)] bg-[var(--egise-card)] p-12 text-center shadow-sm">
            <h3 className="text-base font-bold text-[var(--egise-text)]">
              No Medications Selected
            </h3>
            <p className="mx-auto mt-2 max-w-md text-xs leading-5 text-[var(--egise-text-secondary)]">
              Assemble a medication regimen in the Polypharmacy Analyzer to view drug details and clinical concepts.
            </p>
            <div className="mt-6">
              <a
                href={VIEW_ROUTES.analyzer}
                onClick={(e) => {
                  e.preventDefault();
                  onNavigate("analyzer");
                }}
                className="inline-flex items-center gap-2 rounded-xl bg-[var(--egise-primary)] px-5 py-2.5 text-xs font-bold text-white shadow-sm transition hover:opacity-90"
              >
                Open Polypharmacy Analyzer
              </a>
            </div>
          </div>
        ) : (
          <div id="panel-drugs" role="tabpanel" aria-labelledby="tab-drugs" className="space-y-5">
            <div className="rounded-xl border border-[var(--egise-border)] bg-[var(--egise-card)] p-5 shadow-sm">
              <h2 className="text-base font-semibold text-[var(--egise-text)]">
                Medication Details
              </h2>

              <p className="mt-1 text-xs leading-5 text-[var(--egise-text-secondary)]">
                {hasAnalyzed
                  ? "These are the medications selected for this analysis and the active ingredients AEGIS uses when checking interaction evidence."
                  : "These are the medications currently in your regimen. Run polypharmacy analysis to check interaction evidence."}
              </p>
            </div>

            <div className="grid gap-4 md:grid-cols-2">
              {selectedMedications.map((drug) => {
                const selectionKey = getMedicationSelectionKey(drug);
                const genericProductName = getCleanGenericProductName(drug.name);
                const brandState = getBrandDisplayState(drug);
                const parsed = parseRxNormConcept(genericProductName);
                const dosageForm = drug.dosageForm || parsed.dosageForm;
                const route = drug.route || parsed.route;
                const strength =
                  parsed.ingredients && parsed.ingredients.length > 1 && parsed.strength
                    ? parsed.strength
                    : drug.strength || parsed.strength;
                const category =
                  drug.dosageFormCategory || parsed.dosageFormCategory || "Other";

                const involvedPairs = pairResults.filter(
                  (p) =>
                    (p.firstSelectionKey && p.firstSelectionKey === selectionKey) ||
                    (p.secondSelectionKey && p.secondSelectionKey === selectionKey) ||
                    (!p.firstSelectionKey &&
                      (p.firstMedicationRxNormCui === drug.rxNormCui ||
                        p.secondMedicationRxNormCui === drug.rxNormCui)),
                );

                const firstMatchingPair = involvedPairs[0];

                const mappedIngredients =
                  firstMatchingPair?.firstSelectionKey
                    ? firstMatchingPair.firstSelectionKey === selectionKey
                      ? firstMatchingPair.firstMedicationIngredients
                      : firstMatchingPair.secondMedicationIngredients
                    : firstMatchingPair?.firstMedicationRxNormCui === drug.rxNormCui
                      ? firstMatchingPair?.firstMedicationIngredients
                      : firstMatchingPair?.secondMedicationIngredients;

                const ddinterCount = involvedPairs.filter((p) =>
                  Boolean(p.ddinterInteraction),
                ).length;

                const twosidesCountForDrug = involvedPairs.filter((p) =>
                  Boolean(p.interaction),
                ).length;

                return (
                  <div
                    key={selectionKey}
                    className="rounded-xl border border-[var(--egise-border)] bg-[var(--egise-card)] p-5 shadow-sm"
                  >
                    <div>
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <DosageFormVisual
                            category={category}
                            dosageForm={dosageForm}
                            size="sm"
                          />
                          <span className="rounded-md bg-[var(--egise-primary-soft)] px-2 py-1 text-xs font-semibold uppercase tracking-wide text-[var(--egise-primary)]">
                            {dosageForm || "Medication record"}
                          </span>
                        </div>

                        <span className="font-mono text-xs text-[var(--egise-text-muted)]">
                          {drug.conceptType === "SBD" ? "SBD CUI" : "CUI"}:{" "}
                          <strong className="text-[var(--egise-primary)]">
                            {drug.rxNormCui}
                          </strong>
                        </span>
                      </div>

                      <div className="mt-3 flex flex-wrap items-center gap-1.5">
                        {brandState.isIdentified ? (
                          <span className="inline-flex items-center rounded-md border border-[var(--egise-primary)]/25 bg-[var(--egise-primary-soft)] px-2 py-0.5 text-[11px] font-bold text-[var(--egise-primary)]">
                            Brand: {brandState.label}
                          </span>
                        ) : (
                          <span className="inline-flex items-center rounded-md border border-[var(--egise-border)] bg-[var(--egise-background)] px-2 py-0.5 text-[11px] font-medium text-[var(--egise-text-muted)]">
                            {brandState.label}
                          </span>
                        )}
                      </div>

                      <h3 className="mt-2 text-sm font-semibold text-[var(--egise-text)] break-words">
                        {genericProductName}
                      </h3>

                      <div className="mt-2 flex flex-wrap gap-2 text-xs">
                        {strength && (
                          <span className="rounded-md border border-[var(--egise-border)] bg-[var(--egise-background)] px-2 py-0.5 font-medium text-[var(--egise-primary)]">
                            Strength: {strength}
                          </span>
                        )}
                        <span className="rounded-md border border-[var(--egise-border)] bg-[var(--egise-background)] px-2 py-0.5 text-[var(--egise-text-secondary)]">
                          Route: {route || "Route not established"}
                        </span>
                      </div>

                      {drug.genericName && (
                        <p className="mt-2 text-xs text-[var(--egise-text-secondary)]">
                          Generic name:{" "}
                          <span className="text-[var(--egise-text)]">
                            {drug.genericName}
                          </span>
                        </p>
                      )}
                    </div>

                    <div className="mt-4 space-y-2 border-t border-[var(--egise-border)] pt-4 text-xs">
                      {hasAnalyzed ? (
                        <>
                          <div className="flex items-start justify-between gap-4">
                            <span className="text-[var(--egise-text-secondary)]">
                              Active ingredients used for matching
                            </span>

                            <span className="max-w-[60%] text-right font-mono text-[var(--egise-text)]">
                              {mappedIngredients?.length
                                ? mappedIngredients.join(", ")
                                : "Pending bridge"}
                            </span>
                          </div>

                          <div className="flex items-center justify-between gap-4">
                            <span className="text-[var(--egise-text-secondary)]">
                              Interaction Classified pairs
                            </span>

                            <span className="font-semibold text-orange-700 dark:text-orange-400">
                              {ddinterCount}
                            </span>
                          </div>

                          <div className="flex items-center justify-between gap-4">
                            <span className="text-[var(--egise-text-secondary)]">
                              TWOSIDES PV Signal pairs
                            </span>

                            <span className="font-semibold text-sky-700 dark:text-sky-400">
                              {twosidesCountForDrug}
                            </span>
                          </div>
                        </>
                      ) : (
                        <>
                          <div className="flex items-start justify-between gap-4">
                            <span className="text-[var(--egise-text-secondary)]">
                              Active ingredient concept
                            </span>

                            <span className="max-w-[60%] text-right font-mono text-[var(--egise-text)]">
                              {drug.genericName || "Standard concept"}
                            </span>
                          </div>

                          <div className="flex items-center justify-between gap-4">
                            <span className="text-[var(--egise-text-secondary)]">
                              Analysis Status
                            </span>

                            <span className="font-semibold text-amber-600 dark:text-amber-400">
                              Awaiting polypharmacy analysis
                            </span>
                          </div>
                        </>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )
      )}

      {/* =========================================================
          INTERACTION DETAILS MODAL
      ========================================================= */}
      <InteractionDetailsModal
        isOpen={Boolean(selectedPairData)}
        onClose={() => setSelectedPairData(null)}
        pairResult={selectedPairData?.pairResult}
        firstMedication={selectedPairData?.first}
        secondMedication={selectedPairData?.second}
      />
    </div>
  );
}
