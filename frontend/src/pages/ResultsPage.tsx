import { useState } from "react";
import { findPairResultForPair, generateUniquePairs } from "../lib/utils";
import type { ActiveView, Medication, PairResult } from "../types";

import InteractionMatrix from "../components/matrix/InteractionMatrix";
import InteractionNetwork from "../components/network/InteractionNetwork";
import AnalysisMetrics from "../components/results/AnalysisMetrics";
import InteractionDetailsModal from "../components/results/InteractionDetailsModal";
import PairCard from "../components/results/PairCard";

type ResultsPageProps = {
  selectedMedications: Medication[];
  pairResults: PairResult[];
  twosidesCount: number;
  onNavigate: (view: ActiveView) => void;
};

type ResultTab = "pairs" | "matrix" | "network" | "drugs";

type SeverityFilter =
  | "ALL"
  | "MAJOR"
  | "MODERATE"
  | "MINOR"
  | "PV_ONLY"
  | "NONE";

export default function ResultsPage({
  selectedMedications,
  pairResults,
  twosidesCount,
  onNavigate,
}: ResultsPageProps) {
  const [activeTab, setActiveTab] = useState<ResultTab>("pairs");
  const [filter, setFilter] = useState<SeverityFilter>("ALL");

  const [selectedPairData, setSelectedPairData] = useState<{
    pairResult: PairResult;
    first: Medication;
    second: Medication;
  } | null>(null);

  const medicationCount = selectedMedications.length;

  const pairs = generateUniquePairs(selectedMedications);
  const pairCount = pairs.length;

  /*
   * Filter pairwise results.
   *
   * Important:
   * "NONE" means that no supported DDInter or TWOSIDES evidence
   * was returned by the currently indexed EGISE sources.
   *
   * It does NOT mean that an interaction is clinically impossible.
   */
  const filteredPairs = pairs.filter((pair) => {
    if (filter === "ALL") {
      return true;
    }

    const pairResult = findPairResultForPair(
      pairResults,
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

    if (filter === "PV_ONLY") {
      return !ddinter && Boolean(twosides);
    }

    if (filter === "NONE") {
      return !ddinter && !twosides;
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
              <span className="h-2 w-2 rounded-full bg-[var(--egise-primary)]" />

              <p className="text-xs font-semibold uppercase tracking-[0.16em] text-[var(--egise-primary)]">
                Analysis Complete
              </p>
            </div>

            <h1 className="mt-2 text-2xl font-semibold tracking-tight text-[var(--egise-text)] sm:text-3xl">
              Interaction Analysis Results
            </h1>

            <p className="mt-2 max-w-2xl text-sm leading-6 text-[var(--egise-text-secondary)]">
              Evidence from the currently indexed EGISE sources was evaluated
              across {medicationCount} medications and {pairCount} unique drug
              pairs.
            </p>
          </div>

          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => onNavigate("analyzer")}
              className="inline-flex items-center gap-2 rounded-lg border border-[var(--egise-border)] bg-[var(--egise-card)] px-3.5 py-2 text-sm font-medium text-[var(--egise-text-secondary)] transition hover:border-[var(--egise-border-strong)] hover:bg-[var(--egise-card-hover)] hover:text-[var(--egise-text)]"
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

              Modify Analysis
            </button>

            <button
              type="button"
              onClick={() => onNavigate("reports")}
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
            </button>
          </div>
        </div>
      </div>

      {/* =========================================================
          ANALYSIS METRICS
      ========================================================= */}
      <AnalysisMetrics
        medicationCount={medicationCount}
        pairCount={pairCount}
        pairResults={pairResults}
        twosidesCount={twosidesCount}
      />

      {/* =========================================================
          RESULTS TABS + FILTERS
      ========================================================= */}
      <div className="border-b border-[var(--egise-border)] pb-3">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          {/* Tabs */}
          <div className="flex items-center gap-1 overflow-x-auto">
            <button
              type="button"
              onClick={() => setActiveTab("pairs")}
              className={`whitespace-nowrap rounded-lg px-4 py-2 text-sm font-medium transition ${
                activeTab === "pairs"
                  ? "bg-[var(--egise-primary)] text-white"
                  : "text-[var(--egise-text-secondary)] hover:bg-[var(--egise-card-hover)] hover:text-[var(--egise-text)]"
              }`}
            >
              Pairwise Findings ({pairs.length})
            </button>

            <button
              type="button"
              onClick={() => setActiveTab("matrix")}
              className={`whitespace-nowrap rounded-lg px-4 py-2 text-sm font-medium transition ${
                activeTab === "matrix"
                  ? "bg-[var(--egise-primary)] text-white"
                  : "text-[var(--egise-text-secondary)] hover:bg-[var(--egise-card-hover)] hover:text-[var(--egise-text)]"
              }`}
            >
              Interaction Matrix
            </button>

            <button
              type="button"
              onClick={() => setActiveTab("network")}
              className={`whitespace-nowrap rounded-lg px-4 py-2 text-sm font-medium transition ${
                activeTab === "network"
                  ? "bg-[var(--egise-primary)] text-white"
                  : "text-[var(--egise-text-secondary)] hover:bg-[var(--egise-card-hover)] hover:text-[var(--egise-text)]"
              }`}
            >
              Interaction Network
            </button>

            <button
              type="button"
              onClick={() => setActiveTab("drugs")}
              className={`whitespace-nowrap rounded-lg px-4 py-2 text-sm font-medium transition ${
                activeTab === "drugs"
                  ? "bg-[var(--egise-primary)] text-white"
                  : "text-[var(--egise-text-secondary)] hover:bg-[var(--egise-card-hover)] hover:text-[var(--egise-text)]"
              }`}
            >
              Medication Details ({medicationCount})
            </button>
          </div>

          {/* Filters */}
          {activeTab === "pairs" && (
            <div className="flex items-center gap-1.5 overflow-x-auto text-xs">
              <span className="mr-1 font-medium text-[var(--egise-text-muted)]">
                Filter:
              </span>

              {[
                {
                  id: "ALL",
                  label: "All Pairs",
                },
                {
                  id: "MAJOR",
                  label: "Interaction Classified: Major",
                },
                {
                  id: "MODERATE",
                  label: "Interaction Classified: Moderate",
                },
                {
                  id: "MINOR",
                  label: "Interaction Classified: Minor",
                },
                {
                  id: "PV_ONLY",
                  label: "TWOSIDES PV Signal",
                },
                {
                  id: "NONE",
                  label: "No Supported Evidence",
                },
              ].map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() =>
                    setFilter(item.id as SeverityFilter)
                  }
                  className={`whitespace-nowrap rounded-md border px-2.5 py-1.5 font-medium transition ${
                    filter === item.id
                      ? "border-[var(--egise-primary)] bg-[var(--egise-primary-soft)] text-[var(--egise-primary)]"
                      : "border-[var(--egise-border)] bg-[var(--egise-card)] text-[var(--egise-text-secondary)] hover:border-[var(--egise-border-strong)] hover:bg-[var(--egise-card-hover)] hover:text-[var(--egise-text)]"
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* =========================================================
          PAIRWISE FINDINGS
      ========================================================= */}
      {activeTab === "pairs" && (
        <div className="space-y-5">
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
                  Each card represents one unique medication pair. An
                  interaction classification comes from the indexed DDInter
                  evidence. A TWOSIDES PV Signal represents a statistical
                  pharmacovigilance signal. A pair without either source means
                  that no supported evidence was found in the currently
                  indexed EGISE sources.
                </p>
              </div>
            </div>
          </div>

          {filteredPairs.length > 0 ? (
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {filteredPairs.map((pair) => {
                const pairResult = findPairResultForPair(
                  pairResults,
                  pair.first,
                  pair.second,
                );

                return (
                  <PairCard
                    key={`${pair.first.rxNormCui}-${pair.second.rxNormCui}`}
                    pair={pair}
                    pairResult={pairResult}
                    onOpenDetails={handleOpenDetails}
                  />
                );
              })}
            </div>
          ) : (
            <div className="rounded-xl border border-[var(--egise-border)] bg-[var(--egise-card)] p-10 text-center shadow-sm">
              <p className="text-sm font-medium text-[var(--egise-text)]">
                No medication pairs match this filter.
              </p>

              <p className="mt-1 text-xs text-[var(--egise-text-secondary)]">
                Try another evidence filter to view the evaluated pairs.
              </p>
            </div>
          )}
        </div>
      )}

      {/* =========================================================
          MATRIX VIEW
      ========================================================= */}
      {activeTab === "matrix" && (
        <div className="space-y-4">
          <div className="rounded-xl border border-[var(--egise-border)] bg-[var(--egise-card)] p-4 shadow-sm">
            <h2 className="text-sm font-semibold text-[var(--egise-text)]">
              Interaction Matrix
            </h2>

            <p className="mt-1 text-xs leading-5 text-[var(--egise-text-secondary)]">
              Rows and columns represent the selected medications. Each cell
              summarizes the evidence available for that medication pair.
              Diagonal cells represent a medication compared with itself and
              are not interaction pairs.
            </p>
          </div>

          <InteractionMatrix
            medications={selectedMedications}
            pairResults={pairResults}
            onSelectPair={handleOpenDetails}
          />
        </div>
      )}

      {/* =========================================================
          NETWORK VIEW
      ========================================================= */}
      {activeTab === "network" && (
        <div className="space-y-4">
          <div className="rounded-xl border border-[var(--egise-border)] bg-[var(--egise-card)] p-4 shadow-sm">
            <h2 className="text-sm font-semibold text-[var(--egise-text)]">
              Interaction Network
            </h2>

            <p className="mt-1 text-xs leading-5 text-[var(--egise-text-secondary)]">
              Each node represents a selected medication. An edge is shown
              only when the currently indexed evidence supports a relationship
              between two medications. Pairs with no supported evidence are
              evaluated but are not drawn as interaction edges.
            </p>
          </div>

          <InteractionNetwork
            medications={selectedMedications}
            pairResults={pairResults}
            onSelectPair={handleOpenDetails}
            onSelectDrug={() => setActiveTab("drugs")}
          />
        </div>
      )}

      {/* =========================================================
          MEDICATION DETAILS
      ========================================================= */}
      {activeTab === "drugs" && (
        <div className="space-y-5">
          <div className="rounded-xl border border-[var(--egise-border)] bg-[var(--egise-card)] p-5 shadow-sm">
            <h2 className="text-base font-semibold text-[var(--egise-text)]">
              Medication Inventory & Ingredient Mapping
            </h2>

            <p className="mt-1 text-xs leading-5 text-[var(--egise-text-secondary)]">
              These are the RxNorm concepts selected for this analysis and the
              ingredient mappings used by EGISE when evaluating interaction
              evidence.
            </p>
          </div>

          <div className="grid gap-4 md:grid-cols-2">
            {selectedMedications.map((drug) => {
              const involvedPairs = pairResults.filter(
                (p) =>
                  p.firstMedicationRxNormCui === drug.rxNormCui ||
                  p.secondMedicationRxNormCui === drug.rxNormCui,
              );

              const firstMatchingPair = involvedPairs[0];

              const mappedIngredients =
                firstMatchingPair?.firstMedicationRxNormCui ===
                drug.rxNormCui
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
                  key={drug.rxNormCui}
                  className="rounded-xl border border-[var(--egise-border)] bg-[var(--egise-card)] p-5 shadow-sm"
                >
                  <div>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="rounded-md bg-[var(--egise-primary-soft)] px-2 py-1 text-[10px] font-semibold uppercase tracking-wide text-[var(--egise-primary)]">
                        RxNorm SCD Concept
                      </span>

                      <span className="font-mono text-xs text-[var(--egise-text-muted)]">
                        CUI:{" "}
                        <strong className="text-[var(--egise-primary)]">
                          {drug.rxNormCui}
                        </strong>
                      </span>
                    </div>

                    <h3 className="mt-3 text-sm font-semibold text-[var(--egise-text)]">
                      {drug.name}
                    </h3>

                    {drug.genericName && (
                      <p className="mt-1 text-xs text-[var(--egise-text-secondary)]">
                        Generic name:{" "}
                        <span className="text-[var(--egise-text)]">
                          {drug.genericName}
                        </span>
                      </p>
                    )}
                  </div>

                  <div className="mt-4 space-y-2 border-t border-[var(--egise-border)] pt-4 text-xs">
                    <div className="flex items-start justify-between gap-4">
                      <span className="text-[var(--egise-text-secondary)]">
                        Resolved active ingredients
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
                  </div>
                </div>
              );
            })}
          </div>
        </div>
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