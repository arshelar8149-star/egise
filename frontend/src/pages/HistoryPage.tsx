import { useCallback, useEffect, useRef, useState } from "react";
import { ApiError, deleteHistoryApi, getHistoryApi } from "../api/client";
import DeleteHistoryModal from "../components/common/DeleteHistoryModal";
import SeverityBadge from "../components/common/SeverityBadge";
import { useAuth } from "../context/AuthContext";
import { formatHistoryDate, formatRelativeTime } from "../lib/dateUtils";
import {
  getHistoryRecordDisplaySeverity,
  getHistorySeverityBreakdown,
} from "../lib/historyPayload";
import {
  getBrandDisplayState,
  getCleanGenericProductName,
  getMedicationSelectionKey,
} from "../lib/utils";
import type {
  ActiveView,
  HistoryRecord,
  PaginatedHistoryResponse,
} from "../types";

type HistoryPageProps = {
  onNavigate: (view: ActiveView) => void;
  onReplay: (record: HistoryRecord) => void;
};

type HistoryRecordCardProps = {
  record: HistoryRecord;
  onReplay: (record: HistoryRecord) => void;
  onRequestDelete: (record: HistoryRecord) => void;
};

function HistoryRecordCard({
  record,
  onReplay,
  onRequestDelete,
}: HistoryRecordCardProps) {
  const [isExpanded, setIsExpanded] = useState(false);
  const summaryPanelId = `history-summary-${record._id}`;

  const displaySeverity = getHistoryRecordDisplaySeverity(record);
  const breakdown = getHistorySeverityBreakdown(record);

  const dateFormatted = formatHistoryDate(record.createdAt);
  const relativeTime = formatRelativeTime(record.createdAt);

  return (
    <article
      aria-label={`Interaction check from ${dateFormatted} with ${record.medications.length} medications, severity ${displaySeverity}`}
      className="overflow-hidden rounded-2xl border border-[var(--egise-border)] bg-[var(--egise-card)] shadow-xs transition hover:border-[var(--egise-border-strong)] hover:shadow-sm"
    >
      {/* Card Header */}
      <div className="border-b border-[var(--egise-border)] px-5 py-4 sm:px-6">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-3">
            <span
              aria-hidden="true"
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[var(--egise-primary-soft)] text-[var(--egise-primary)]"
            >
              <svg
                aria-hidden="true"
                className="h-4 w-4"
                fill="none"
                viewBox="0 0 24 24"
                stroke="currentColor"
                strokeWidth={2}
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z"
                />
              </svg>
            </span>
            <div>
              <p className="text-xs font-semibold text-[var(--egise-text)] sm:text-sm">
                {dateFormatted}
              </p>
              {relativeTime && (
                <p className="text-xs text-[var(--egise-text-muted)]">
                  {relativeTime}
                </p>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2">
            <SeverityBadge
              type="history"
              severity={displaySeverity}
              size="md"
            />
          </div>
        </div>
      </div>

      {/* Card Body */}
      <div className="p-5 sm:p-6 space-y-4">
        {/* Medication Chips */}
        <div>
          <p className="text-xs font-bold uppercase tracking-wider text-[var(--egise-text-muted)]">
            Medications Analyzed ({record.medications.length})
          </p>
          <div className="mt-2 flex flex-wrap gap-2">
            {record.medications.map((med, idx) => {
              const brandState = getBrandDisplayState(med);
              const genericProductName = getCleanGenericProductName(med.name);
              const medKey = getMedicationSelectionKey(med);
              return (
                <div
                  key={`${medKey}-${idx}`}
                  className="inline-flex max-w-full flex-col rounded-xl border border-[var(--egise-border)] bg-[var(--egise-background)] px-3 py-1.5 text-xs text-[var(--egise-text)] shadow-2xs"
                >
                  <div className="flex flex-wrap items-center gap-1.5">
                    {brandState.isIdentified ? (
                      <span className="rounded bg-[var(--egise-primary-soft)] px-1.5 py-0.5 text-[10px] font-bold text-[var(--egise-primary)]">
                        Brand: {brandState.label}
                      </span>
                    ) : (
                      <span className="rounded border border-[var(--egise-border)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--egise-text-muted)]">
                        {brandState.label}
                      </span>
                    )}
                    <span className="font-semibold truncate">{genericProductName}</span>
                  </div>
                  {(med.genericName || med.dosageForm) && (
                    <span className="mt-0.5 text-xs text-[var(--egise-text-muted)] truncate">
                      {[med.genericName, med.dosageForm].filter(Boolean).join(" • ")}
                    </span>
                  )}
                </div>
              );
            })}
          </div>
        </div>

        {/* Summary Statistics Bar */}
        <div className="flex flex-wrap items-center gap-x-6 gap-y-2 rounded-xl border border-[var(--egise-border)] bg-[var(--egise-background)]/60 px-4 py-2.5 text-xs">
          <div className="flex items-center gap-2 text-[var(--egise-text-secondary)]">
            <span className="font-bold text-[var(--egise-text)]">
              {record.pairCount}
            </span>
            <span>{record.pairCount === 1 ? "pair evaluated" : "pairs evaluated"}</span>
          </div>

          <div className="h-3 w-px bg-[var(--egise-border)] hidden sm:block" />

          <div className="flex items-center gap-2 text-[var(--egise-text-secondary)]">
            <span
              className={`font-bold ${
                breakdown.classifiedCount > 0
                  ? "text-rose-600 dark:text-rose-400"
                  : "text-[var(--egise-text-secondary)]"
              }`}
            >
              {breakdown.classifiedCount}
            </span>
            <span>
              {breakdown.classifiedCount === 0
                ? "classified interactions identified"
                : breakdown.classifiedCount === 1
                  ? "classified interaction"
                  : "classified interactions"}
            </span>
          </div>

          {breakdown.hasDistinctPvCounts ? (
            <>
              {breakdown.pvCount > 0 && (
                <>
                  <div className="h-3 w-px bg-[var(--egise-border)] hidden sm:block" />
                  <div className="flex items-center gap-2 text-[var(--egise-text-secondary)]">
                    <span className="font-bold text-sky-700 dark:text-sky-300">
                      {breakdown.pvCount}
                    </span>
                    <span>
                      {breakdown.pvCount === 1 ? "PV signal" : "PV signals"}
                    </span>
                  </div>
                </>
              )}
              {breakdown.unclassifiedCount > 0 && (
                <>
                  <div className="h-3 w-px bg-[var(--egise-border)] hidden sm:block" />
                  <div className="flex items-center gap-2 text-[var(--egise-text-secondary)]">
                    <span className="font-bold text-slate-600 dark:text-slate-400">
                      {breakdown.unclassifiedCount}
                    </span>
                    <span>
                      {breakdown.unclassifiedCount === 1 ? "unclassified" : "unclassified"}
                    </span>
                  </div>
                </>
              )}
            </>
          ) : (
            breakdown.unclassifiedCount > 0 && (
              <>
                <div className="h-3 w-px bg-[var(--egise-border)] hidden sm:block" />
                <div className="flex items-center gap-2 text-[var(--egise-text-secondary)]">
                  <span className="font-bold text-sky-700 dark:text-sky-300">
                    {breakdown.unclassifiedCount}
                  </span>
                  <span>
                    {breakdown.unclassifiedCount === 1
                      ? "PV signal / unclassified"
                      : "PV signals / unclassified"}
                  </span>
                </div>
              </>
            )
          )}

          {/* Severity counts pills */}
          {record.severityCounts && (
            <div className="flex flex-wrap items-center gap-2 text-xs sm:ml-auto">
              {(record.severityCounts.major ?? 0) > 0 && (
                <span className="font-semibold text-rose-600 dark:text-rose-400">
                  {record.severityCounts.major} Major
                </span>
              )}
              {(record.severityCounts.moderate ?? 0) > 0 && (
                <span className="font-semibold text-orange-600 dark:text-orange-400">
                  {record.severityCounts.moderate} Moderate
                </span>
              )}
              {(record.severityCounts.minor ?? 0) > 0 && (
                <span className="font-semibold text-amber-600 dark:text-amber-400">
                  {record.severityCounts.minor} Minor
                </span>
              )}
              {breakdown.hasDistinctPvCounts ? (
                <>
                  {breakdown.pvCount > 0 && (
                    <span className="font-semibold text-sky-700 dark:text-sky-300">
                      {breakdown.pvCount} PV Signal
                    </span>
                  )}
                  {breakdown.unclassifiedCount > 0 && (
                    <span className="font-semibold text-slate-600 dark:text-slate-400">
                      {breakdown.unclassifiedCount} Unclassified
                    </span>
                  )}
                </>
              ) : (
                (record.severityCounts.unknown ?? 0) > 0 && (
                  <span className="font-semibold text-sky-700 dark:text-sky-300">
                    {record.severityCounts.unknown} PV / Unclassified
                  </span>
                )
              )}
            </div>
          )}
        </div>

        {/* Summary Pairs Breakdown (Collapsible) */}
        {record.summaryPairs && record.summaryPairs.length > 0 && (
          <div className="pt-1">
            <button
              type="button"
              aria-expanded={isExpanded}
              aria-controls={summaryPanelId}
              aria-label={`${isExpanded ? "Hide" : "View"} pair summaries for interaction check from ${dateFormatted}`}
              onClick={() => setIsExpanded((prev) => !prev)}
              className="inline-flex cursor-pointer items-center gap-1.5 text-xs font-semibold text-[var(--egise-primary)] hover:underline"
            >
              <span>{isExpanded ? "Hide Pair Summaries" : "View Pair Summaries"}</span>
              <svg
                aria-hidden="true"
                className={`h-3.5 w-3.5 transition-transform ${isExpanded ? "rotate-180" : ""}`}
                fill="none"
                viewBox="0 0 24 24"
                stroke="currentColor"
                strokeWidth={2}
              >
                <path strokeLinecap="round" strokeLinejoin="round" d="M19 9l-7 7-7-7" />
              </svg>
            </button>

            {isExpanded && (
              <div
                id={summaryPanelId}
                role="region"
                aria-label={`Pair summaries for interaction check from ${dateFormatted}`}
                className="mt-3 space-y-2 border-t border-[var(--egise-border)] pt-3"
              >
                {record.summaryPairs.map((pair, idx) => (
                  <div
                    key={`${pair.drugA}-${pair.drugB}-${idx}`}
                    className="rounded-xl border border-[var(--egise-border)] bg-[var(--egise-card)] p-3 text-xs"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-semibold text-[var(--egise-text)]">
                        {pair.drugA} × {pair.drugB}
                      </span>
                      <SeverityBadge
                        type="history"
                        severity={pair.severity}
                        size="md"
                      />
                    </div>
                    {pair.mechanismSnippet && (
                      <p className="mt-2 text-xs leading-relaxed text-[var(--egise-text-secondary)]">
                        {pair.mechanismSnippet}
                      </p>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Card Actions (Replay Analysis & Delete) */}
        <div className="flex items-center justify-between border-t border-[var(--egise-border)] pt-4">
          <button
            type="button"
            onClick={() => onReplay(record)}
            aria-label={`Replay analysis for interaction check from ${dateFormatted}`}
            className="inline-flex cursor-pointer items-center gap-2 rounded-xl border border-[var(--egise-primary)]/40 bg-[var(--egise-primary-soft)] px-3.5 py-2 text-xs font-bold text-[var(--egise-primary)] transition hover:bg-[var(--egise-primary)] hover:text-white dark:hover:text-slate-950"
            title="Restore medications to Analyzer for a fresh interaction analysis"
          >
            <svg
              aria-hidden="true"
              className="h-4 w-4"
              fill="none"
              viewBox="0 0 24 24"
              stroke="currentColor"
              strokeWidth={2}
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15"
              />
            </svg>
            <span>Replay Analysis</span>
          </button>

          <button
            type="button"
            onClick={() => onRequestDelete(record)}
            aria-label={`Delete interaction check from ${dateFormatted}`}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-[var(--egise-border)] px-3.5 py-2 text-xs font-semibold text-[var(--egise-text-secondary)] transition hover:border-rose-300 hover:bg-rose-50 hover:text-rose-700 dark:hover:border-rose-900/60 dark:hover:bg-rose-950/30 dark:hover:text-rose-300"
            title="Delete this history record"
          >
            <svg
              aria-hidden="true"
              className="h-3.5 w-3.5"
              fill="none"
              viewBox="0 0 24 24"
              stroke="currentColor"
              strokeWidth={1.8}
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16"
              />
            </svg>
            <span>Delete</span>
          </button>
        </div>
      </div>
    </article>
  );
}

export default function HistoryPage({ onNavigate, onReplay }: HistoryPageProps) {
  const { isAuthenticated, isLoading: isAuthLoading } = useAuth();

  const [records, setRecords] = useState<HistoryRecord[]>([]);
  const [currentPage, setCurrentPage] = useState<number>(1);
  const [totalPages, setTotalPages] = useState<number>(1);
  const [totalCount, setTotalCount] = useState<number>(0);
  const [isFetching, setIsFetching] = useState<boolean>(true);
  const [fetchError, setFetchError] = useState<string | null>(null);

  // Delete confirmation modal state
  const [recordToDelete, setRecordToDelete] = useState<HistoryRecord | null>(null);
  const [isDeleting, setIsDeleting] = useState<boolean>(false);
  const [deleteErrorMessage, setDeleteErrorMessage] = useState<string | null>(null);


  const historyAbortRef = useRef<AbortController | null>(null);
  const historyRequestIdRef = useRef(0);

  useEffect(() => {
    return () => {
      historyAbortRef.current?.abort();
    };
  }, []);

  const loadHistory = useCallback(
    async (pageToLoad: number) => {
      if (!isAuthenticated) return;

      historyAbortRef.current?.abort();
      const controller = new AbortController();
      historyAbortRef.current = controller;
      const requestId = ++historyRequestIdRef.current;

      try {
        setIsFetching(true);
        setFetchError(null);

        const response: PaginatedHistoryResponse = await getHistoryApi(
          pageToLoad,
          10,
          undefined,
          controller.signal,
        );

        if (controller.signal.aborted || requestId !== historyRequestIdRef.current) {
          return;
        }

        setRecords(response.records ?? []);
        setCurrentPage(response.page);
        setTotalPages(response.totalPages);
        setTotalCount(response.total);
      } catch (error) {
        if (
          controller.signal.aborted ||
          requestId !== historyRequestIdRef.current ||
          (error instanceof DOMException && error.name === "AbortError") ||
          (error instanceof Error && error.name === "AbortError")
        ) {
          return;
        }
        if (error instanceof ApiError && error.status === 401) {
          return;
        }
        setFetchError(
          "Unable to load interaction history. Please check your connection and try again.",
        );
      } finally {
        if (!controller.signal.aborted && requestId === historyRequestIdRef.current) {
          historyAbortRef.current = null;
          setIsFetching(false);
        }
      }
    },
    [isAuthenticated],
  );

  useEffect(() => {
    if (isAuthenticated) {
      void loadHistory(currentPage);
    }
  }, [isAuthenticated, currentPage, loadHistory]);

  async function handleConfirmDelete() {
    if (!recordToDelete) return;

    try {
      setIsDeleting(true);
      setDeleteErrorMessage(null);

      await deleteHistoryApi(recordToDelete._id);

      // Successfully deleted on backend: update local state without full reload
      const updatedRecords = records.filter((r) => r._id !== recordToDelete._id);
      setRecords(updatedRecords);
      const newTotal = Math.max(0, totalCount - 1);
      setTotalCount(newTotal);

      // If page became empty and there is a preceding page, go to previous page
      if (updatedRecords.length === 0 && currentPage > 1) {
        setCurrentPage((p) => p - 1);
      } else {
        const newTotalPages = Math.ceil(newTotal / 10) || 1;
        setTotalPages(newTotalPages);
      }

      setRecordToDelete(null);
    } catch {
      setDeleteErrorMessage(
        "Unable to delete this interaction history record. Please try again.",
      );
    } finally {
      setIsDeleting(false);
    }
  }

  if (isAuthLoading) {
    return (
      <div
        role="status"
        aria-live="polite"
        className="flex min-h-[400px] items-center justify-center"
      >
        <div className="flex flex-col items-center gap-3">
          <svg
            aria-hidden="true"
            className="h-7 w-7 animate-spin text-[var(--egise-primary)]"
            fill="none"
            viewBox="0 0 24 24"
          >
            <circle
              className="opacity-25"
              cx="12"
              cy="12"
              r="10"
              stroke="currentColor"
              strokeWidth="4"
            />
            <path
              className="opacity-75"
              fill="currentColor"
              d="M4 12a8 8 0 018-8v8H4z"
            />
          </svg>
          <p className="text-xs font-medium text-[var(--egise-text-secondary)]">
            Verifying clinician credentials...
          </p>
        </div>
      </div>
    );
  }

  if (!isAuthenticated) {
    return null;
  }

  return (
    <div className="space-y-8">
      {/* =========================================================
          PAGE HEADER
      ========================================================== */}
      <section
        aria-labelledby="history-page-heading"
        className="rounded-2xl border border-[var(--egise-border)] bg-[var(--egise-card)] p-6 shadow-xs sm:p-8"
      >
        <div className="flex flex-col justify-between gap-5 sm:flex-row sm:items-center">
          <div className="space-y-1.5">
            <div className="inline-flex items-center gap-2 rounded-full border border-[var(--egise-primary)]/30 bg-[var(--egise-primary-soft)] px-3 py-0.5 text-xs font-semibold text-[var(--egise-primary)]">
              <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-[var(--egise-primary)]" />
              <span>Activity Log</span>
            </div>
            <h1
              id="history-page-heading"
              className="text-2xl font-bold tracking-tight text-[var(--egise-text)] sm:text-3xl"
            >
              Interaction History
            </h1>
            <p className="max-w-2xl text-xs text-[var(--egise-text-secondary)] sm:text-sm">
              Review saved polypharmacy interaction analyses, clinical risk
              assessments, and medication regimens evaluated during your authenticated sessions.
            </p>
          </div>

          <div className="shrink-0">
            <button
              type="button"
              onClick={() => onNavigate("analyzer")}
              className="inline-flex cursor-pointer items-center gap-2 rounded-xl bg-[var(--egise-primary)] px-4 py-2.5 text-xs font-bold text-white shadow-xs transition hover:opacity-90 active:opacity-80 dark:text-slate-950 sm:text-sm"
            >
              <svg
                aria-hidden="true"
                className="h-4 w-4"
                fill="none"
                viewBox="0 0 24 24"
                stroke="currentColor"
                strokeWidth={2}
              >
                <path strokeLinecap="round" strokeLinejoin="round" d="M12 4v16m8-8H4" />
              </svg>
              <span>New Interaction Check</span>
            </button>
          </div>
        </div>
      </section>

      {/* Clinical Research Notice */}
      <aside
        aria-label="Clinical research notice"
        className="rounded-xl border border-[var(--egise-border)] bg-[var(--egise-card)] px-4 py-3 text-xs leading-relaxed text-[var(--egise-text-secondary)] shadow-2xs"
      >
        <p>
          <strong className="font-semibold text-[var(--egise-text)]">Clinical Research Notice:</strong>{" "}
          Absence of indexed evidence does not prove that no interaction exists. Pharmacovigilance (PV) signals represent post-marketing reporting associations and do not confirm clinical interaction or causation.
        </p>
      </aside>

      {/* =========================================================
          MAIN CONTENT AREA (LOADING, ERROR, EMPTY, OR LIST)
      ========================================================== */}
      {isFetching ? (
        <div
          role="status"
          aria-live="polite"
          className="flex min-h-[300px] flex-col items-center justify-center rounded-2xl border border-[var(--egise-border)] bg-[var(--egise-card)] p-8"
        >
          <svg
            aria-hidden="true"
            className="h-8 w-8 animate-spin text-[var(--egise-primary)]"
            fill="none"
            viewBox="0 0 24 24"
          >
            <circle
              className="opacity-25"
              cx="12"
              cy="12"
              r="10"
              stroke="currentColor"
              strokeWidth="4"
            />
            <path
              className="opacity-75"
              fill="currentColor"
              d="M4 12a8 8 0 018-8v8H4z"
            />
          </svg>
          <p className="mt-3 text-xs font-semibold text-[var(--egise-text-secondary)]">
            Loading interaction history...
          </p>
        </div>
      ) : fetchError ? (
        <div
          role="alert"
          className="rounded-2xl border border-rose-200 bg-rose-50/70 p-6 text-center dark:border-rose-900/60 dark:bg-rose-950/20 sm:p-8"
        >
          <p className="text-sm font-bold text-rose-800 dark:text-rose-300">
            {fetchError}
          </p>
          <div className="mt-4">
            <button
              type="button"
              onClick={() => void loadHistory(currentPage)}
              className="cursor-pointer rounded-xl border border-rose-300 bg-white px-4 py-2 text-xs font-bold text-rose-800 shadow-xs transition hover:bg-rose-50 dark:border-rose-800 dark:bg-slate-900 dark:text-rose-300"
            >
              Try Again
            </button>
          </div>
        </div>
      ) : records.length === 0 ? (
        <div
          role="status"
          className="rounded-2xl border border-[var(--egise-border)] bg-[var(--egise-card)] p-10 text-center sm:p-12"
        >
          <div
            aria-hidden="true"
            className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-[var(--egise-primary-soft)] text-[var(--egise-primary)]"
          >
            <svg
              aria-hidden="true"
              className="h-7 w-7"
              fill="none"
              viewBox="0 0 24 24"
              stroke="currentColor"
              strokeWidth={1.8}
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2"
              />
            </svg>
          </div>
          <h2 className="text-base font-bold text-[var(--egise-text)] sm:text-lg">
            No interaction checks recorded yet.
          </h2>
          <p className="mx-auto mt-1.5 max-w-md text-xs leading-relaxed text-[var(--egise-text-secondary)] sm:text-sm">
            Run a polypharmacy analysis and your completed checks will appear here for review.
          </p>
          <div className="mt-5">
            <button
              type="button"
              onClick={() => onNavigate("analyzer")}
              className="inline-flex cursor-pointer items-center gap-2 rounded-xl bg-[var(--egise-primary)] px-5 py-2.5 text-xs font-bold text-white shadow-xs transition hover:opacity-90 active:opacity-80 dark:text-slate-950 sm:text-sm"
            >
              Start Interaction Check
            </button>
          </div>
        </div>
      ) : (
        <div className="space-y-4">
          <div
            role="status"
            aria-live="polite"
            className="flex items-center justify-between text-xs text-[var(--egise-text-muted)]"
          >
            <span>
              Showing {records.length} of {totalCount} records
            </span>
            <span>Page {currentPage} of {totalPages}</span>
          </div>

          <div role="list" aria-label="Saved interaction history records" className="space-y-4">
            {records.map((record) => (
              <div role="listitem" key={record._id}>
                <HistoryRecordCard
                  record={record}
                  onReplay={onReplay}
                  onRequestDelete={(rec) => {
                    setDeleteErrorMessage(null);
                    setRecordToDelete(rec);
                  }}
                />
              </div>
            ))}
          </div>

          {/* Pagination Controls */}
          {totalPages > 1 && (
            <nav
              aria-label="Interaction history pagination"
              className="flex items-center justify-between border-t border-[var(--egise-border)] pt-4"
            >
              <button
                type="button"
                disabled={currentPage <= 1 || isFetching}
                aria-label="Go to previous page of interaction history"
                onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-[var(--egise-border)] bg-[var(--egise-card)] px-3.5 py-2 text-xs font-semibold text-[var(--egise-text)] shadow-2xs transition hover:bg-[var(--egise-card-hover)] disabled:cursor-not-allowed disabled:opacity-40"
              >
                ← Previous
              </button>

              <span
                aria-current="page"
                className="text-xs font-medium text-[var(--egise-text-secondary)]"
              >
                Page {currentPage} of {totalPages}
              </span>

              <button
                type="button"
                disabled={currentPage >= totalPages || isFetching}
                aria-label="Go to next page of interaction history"
                onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-[var(--egise-border)] bg-[var(--egise-card)] px-3.5 py-2 text-xs font-semibold text-[var(--egise-text)] shadow-2xs transition hover:bg-[var(--egise-card-hover)] disabled:cursor-not-allowed disabled:opacity-40"
              >
                Next →
              </button>
            </nav>
          )}
        </div>
      )}

      {/* =========================================================
          DELETE CONFIRMATION MODAL
      ========================================================== */}
      <DeleteHistoryModal
        isOpen={Boolean(recordToDelete)}
        record={recordToDelete}
        onClose={() => {
          setRecordToDelete(null);
          setDeleteErrorMessage(null);
        }}
        onConfirm={handleConfirmDelete}
        isDeleting={isDeleting}
        errorMessage={deleteErrorMessage}
      />
    </div>
  );
}
