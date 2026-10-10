import { useCallback, useEffect, useState } from "react";
import { deleteHistoryApi, getHistoryApi } from "../api/client";
import DeleteHistoryModal from "../components/common/DeleteHistoryModal";
import SeverityBadge from "../components/common/SeverityBadge";
import { useAuth } from "../context/AuthContext";
import { formatHistoryDate, formatRelativeTime } from "../lib/dateUtils";
import {
  getHistoryRecordDisplaySeverity,
  getHistorySeverityBreakdown,
} from "../lib/historyPayload";
import type { ActiveView, HistoryRecord, HistorySeverity } from "../types";

type DashboardPageProps = {
  onNavigate: (view: ActiveView) => void;
  onReplay?: (record: HistoryRecord) => void;
};

export default function DashboardPage({
  onNavigate,
  onReplay,
}: DashboardPageProps) {
  const { user, isAuthenticated, isLoading } = useAuth();

  const [recentHistory, setRecentHistory] = useState<HistoryRecord[]>([]);
  const [isHistoryLoading, setIsHistoryLoading] = useState<boolean>(true);
  const [historyError, setHistoryError] = useState<string | null>(null);

  // Delete confirmation state
  const [recordToDelete, setRecordToDelete] = useState<HistoryRecord | null>(null);
  const [isDeleting, setIsDeleting] = useState<boolean>(false);
  const [deleteErrorMessage, setDeleteErrorMessage] = useState<string | null>(null);


  const loadRecentHistory = useCallback(async () => {
    if (!isAuthenticated) return;

    try {
      setIsHistoryLoading(true);
      setHistoryError(null);
      const data = await getHistoryApi(1, 5);
      setRecentHistory(data.records ?? []);
    } catch {
      setHistoryError("Unable to retrieve recent activity.");
    } finally {
      setIsHistoryLoading(false);
    }
  }, [isAuthenticated]);

  useEffect(() => {
    if (isAuthenticated) {
      void loadRecentHistory();
    }
  }, [isAuthenticated, loadRecentHistory]);

  const handleKeyDownAction = (
    e: React.KeyboardEvent,
    action: () => void,
  ) => {
    if (e.target === e.currentTarget && (e.key === "Enter" || e.key === " ")) {
      e.preventDefault();
      action();
    }
  };

  async function handleConfirmDelete() {
    if (!recordToDelete) return;

    try {
      setIsDeleting(true);
      setDeleteErrorMessage(null);

      await deleteHistoryApi(recordToDelete._id);

      setRecentHistory((prev) => prev.filter((r) => r._id !== recordToDelete._id));
      setRecordToDelete(null);
    } catch {
      setDeleteErrorMessage(
        "Unable to delete this interaction history record. Please try again.",
      );
    } finally {
      setIsDeleting(false);
    }
  }

  if (isLoading) {
    return (
      <div className="flex min-h-[400px] items-center justify-center">
        <div className="flex flex-col items-center gap-3">
          <svg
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
            Loading clinical workspace...
          </p>
        </div>
      </div>
    );
  }

  if (!isAuthenticated || !user) {
    return null;
  }

  // Personalized welcome greeting
  const displayName = user.name || "Clinician";
  const greeting = `Welcome back, ${displayName}`;

  return (
    <div className="space-y-8">
      {/* =========================================================
          1. DASHBOARD HEADER & CLINICIAN PROFILE SUMMARY
      ========================================================== */}
      <section className="rounded-2xl border border-[var(--egise-border)] bg-[var(--egise-card)] p-6 shadow-xs sm:p-8">
        <div className="flex flex-col justify-between gap-6 md:flex-row md:items-center">
          <div className="space-y-2">
            <div className="inline-flex items-center gap-2 rounded-full border border-[var(--egise-primary)]/30 bg-[var(--egise-primary-soft)] px-3 py-1 text-xs font-semibold text-[var(--egise-primary)]">
              <span className="h-1.5 w-1.5 rounded-full bg-[var(--egise-primary)]" />
              <span>Clinical Decision Workspace</span>
            </div>

            <h1 className="text-2xl font-bold tracking-tight text-[var(--egise-text)] sm:text-3xl">
              {greeting}
            </h1>

            <p className="max-w-2xl text-xs text-[var(--egise-text-secondary)] sm:text-sm">
              Review medication interactions and continue your clinical workflow
              with multi-drug polypharmacy risk analysis and FDA label evidence.
            </p>
          </div>

          {/* Clinician badge details */}
          <div className="flex shrink-0 items-center gap-3.5 rounded-xl border border-[var(--egise-border)] bg-[var(--egise-background)] p-3 sm:p-4">
            <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-[var(--egise-primary)] text-base font-bold text-white shadow-xs">
              {displayName.charAt(0).toUpperCase()}
            </div>
            <div className="min-w-0">
              <p className="truncate text-xs font-bold text-[var(--egise-text)] sm:text-sm">
                {displayName}
              </p>
              <p className="truncate text-xs text-[var(--egise-text-muted)]">
                {user.email}
              </p>
              <span className="mt-1 inline-flex items-center gap-1 text-xs font-semibold text-emerald-600 dark:text-emerald-400">
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                Authenticated Session
              </span>
            </div>
          </div>
        </div>
      </section>

      {/* =========================================================
          2. PRIMARY WORKSPACE ACTION (HERO CARD)
      ========================================================== */}
      <section className="relative overflow-hidden rounded-2xl border border-[var(--egise-primary)]/40 bg-gradient-to-br from-[var(--egise-card)] via-[var(--egise-card)] to-[var(--egise-primary-soft)]/50 p-6 shadow-xs sm:p-8">
        <div className="relative z-10 max-w-2xl space-y-4">
          <div className="inline-flex items-center gap-1.5 rounded-md bg-[var(--egise-primary-soft)] px-2.5 py-1 text-xs font-bold text-[var(--egise-primary)] uppercase tracking-wider">
            Primary Workflow
          </div>
          <h2 className="text-xl font-bold text-[var(--egise-text)] sm:text-2xl">
            Check Drug Interactions
          </h2>
          <p className="text-xs leading-relaxed text-[var(--egise-text-secondary)] sm:text-sm">
            Screen patient regimens across RxNorm clinical drugs, cross-referenced
            against the DDInter clinical interaction repository and FDA DailyMed
            package inserts for high-confidence interaction severity grading.
          </p>
          <div className="pt-2">
            <button
              type="button"
              onClick={() => onNavigate("analyzer")}
              className="inline-flex w-full cursor-pointer items-center justify-center gap-2 rounded-xl bg-[var(--egise-primary)] px-5 py-2.5 text-xs font-bold text-white shadow-xs transition hover:opacity-90 active:opacity-80 dark:text-slate-950 sm:w-auto sm:text-sm"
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
                  d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z"
                />
              </svg>
              <span>Launch Polypharmacy Analyzer</span>
              <span aria-hidden="true">→</span>
            </button>
          </div>
        </div>
      </section>

      {/* =========================================================
          3. QUICK ACTIONS
      ========================================================== */}
      <section className="space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-bold text-[var(--egise-text)] sm:text-lg">
            Quick Actions
          </h2>
          <span className="text-xs text-[var(--egise-text-muted)]">
            Clinical Tools
          </span>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          {/* Action 1: Check Interactions */}
          <div
            role="button"
            tabIndex={0}
            aria-label="Check Drug Interactions"
            onClick={() => onNavigate("analyzer")}
            onKeyDown={(e) => handleKeyDownAction(e, () => onNavigate("analyzer"))}
            className="group flex cursor-pointer flex-col justify-between rounded-xl border border-[var(--egise-border)] bg-[var(--egise-card)] p-5 transition-all hover:border-[var(--egise-primary)]/50 hover:bg-[var(--egise-card-hover)] hover:shadow-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--egise-primary)]"
          >
            <div className="space-y-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-[var(--egise-primary-soft)] text-[var(--egise-primary)] transition group-hover:scale-105">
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
                    d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2"
                  />
                </svg>
              </div>
              <h3 className="text-sm font-bold text-[var(--egise-text)] group-hover:text-[var(--egise-primary)]">
                Check Drug Interactions
              </h3>
              <p className="text-xs text-[var(--egise-text-secondary)]">
                Evaluate 2 or more medications for pairwise clinical risk and DDInter evidence.
              </p>
            </div>
            <span className="mt-4 inline-flex items-center gap-1 text-xs font-semibold text-[var(--egise-primary)]">
              Open Analyzer →
            </span>
          </div>

          {/* Action 2: Search Drug Information */}
          <div
            role="button"
            tabIndex={0}
            aria-label="Search Drug Information"
            onClick={() => onNavigate("drug-info")}
            onKeyDown={(e) => handleKeyDownAction(e, () => onNavigate("drug-info"))}
            className="group flex cursor-pointer flex-col justify-between rounded-xl border border-[var(--egise-border)] bg-[var(--egise-card)] p-5 transition-all hover:border-[var(--egise-primary)]/50 hover:bg-[var(--egise-card-hover)] hover:shadow-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--egise-primary)]"
          >
            <div className="space-y-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-[var(--egise-primary-soft)] text-[var(--egise-primary)] transition group-hover:scale-105">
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
                    d="M19 11H5m14 0a2 2 0 012 2v6a2 2 0 01-2 2H5a2 2 0 01-2-2v-6a2 2 0 012-2m14 0V9a2 2 0 00-2-2M5 11V9a2 2 0 012-2m0 0V5a2 2 0 012-2h6a2 2 0 012 2v2M7 7h10"
                  />
                </svg>
              </div>
              <h3 className="text-sm font-bold text-[var(--egise-text)] group-hover:text-[var(--egise-primary)]">
                Search Drug Information
              </h3>
              <p className="text-xs text-[var(--egise-text-secondary)]">
                Look up RxNorm concepts, dosage forms, routes of administration, and brand names.
              </p>
            </div>
            <span className="mt-4 inline-flex items-center gap-1 text-xs font-semibold text-[var(--egise-primary)]">
              Explore Catalog →
            </span>
          </div>

          {/* Action 3: View Interaction Evidence */}
          <div
            role="button"
            tabIndex={0}
            aria-label="View Interaction Evidence"
            onClick={() => onNavigate("evidence")}
            onKeyDown={(e) => handleKeyDownAction(e, () => onNavigate("evidence"))}
            className="group flex cursor-pointer flex-col justify-between rounded-xl border border-[var(--egise-border)] bg-[var(--egise-card)] p-5 transition-all hover:border-[var(--egise-primary)]/50 hover:bg-[var(--egise-card-hover)] hover:shadow-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--egise-primary)]"
          >
            <div className="space-y-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-[var(--egise-primary-soft)] text-[var(--egise-primary)] transition group-hover:scale-105">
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
                    d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z"
                  />
                </svg>
              </div>
              <h3 className="text-sm font-bold text-[var(--egise-text)] group-hover:text-[var(--egise-primary)]">
                View Interaction Evidence
              </h3>
              <p className="text-xs text-[var(--egise-text-secondary)]">
                Inspect structured evidence categories, FDA package insert excerpts, and clinical rationale.
              </p>
            </div>
            <span className="mt-4 inline-flex items-center gap-1 text-xs font-semibold text-[var(--egise-primary)]">
              Evidence Center →
            </span>
          </div>
        </div>
      </section>

      {/* =========================================================
          4. RECENT ACTIVITY (REAL INTERACTION HISTORY FEED)
      ========================================================== */}
      <section className="space-y-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <h2 className="text-base font-bold text-[var(--egise-text)] sm:text-lg">
              Recent Activity
            </h2>
            {!isHistoryLoading && recentHistory.length > 0 && (
              <span className="rounded-full bg-[var(--egise-primary-soft)] px-2.5 py-0.5 text-xs font-semibold text-[var(--egise-primary)]">
                {recentHistory.length} latest
              </span>
            )}
          </div>

          <button
            type="button"
            onClick={() => onNavigate("history")}
            className="inline-flex cursor-pointer items-center gap-1.5 text-xs font-semibold text-[var(--egise-primary)] hover:underline"
          >
            <span>View All History</span>
            <span aria-hidden="true">→</span>
          </button>
        </div>

        {isHistoryLoading ? (
          <div className="flex min-h-[160px] items-center justify-center rounded-2xl border border-[var(--egise-border)] bg-[var(--egise-card)] p-6">
            <div className="flex items-center gap-2.5 text-xs font-semibold text-[var(--egise-text-secondary)]">
              <svg
                className="h-4 w-4 animate-spin text-[var(--egise-primary)]"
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
              <span>Loading recent activity...</span>
            </div>
          </div>
        ) : historyError ? (
          <div className="rounded-2xl border border-[var(--egise-border)] bg-[var(--egise-card)] p-6 text-center text-xs">
            <p className="text-[var(--egise-text-muted)]">{historyError}</p>
            <button
              type="button"
              onClick={() => void loadRecentHistory()}
              className="mt-2 font-semibold text-[var(--egise-primary)] hover:underline"
            >
              Try again
            </button>
          </div>
        ) : recentHistory.length === 0 ? (
          <div className="rounded-2xl border border-[var(--egise-border)] bg-[var(--egise-card)] p-8 text-center sm:p-10">
            <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-xl bg-[var(--egise-primary-soft)] text-[var(--egise-primary)]">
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
                  d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z"
                />
              </svg>
            </div>
            <h3 className="text-sm font-bold text-[var(--egise-text)] sm:text-base">
              Your recent interaction checks will appear here.
            </h3>
            <p className="mx-auto mt-1 max-w-md text-xs text-[var(--egise-text-secondary)]">
              Interaction checks and patient regimen audits will be logged to your
              clinician account as you run them.
            </p>
            <div className="mt-4">
              <button
                type="button"
                onClick={() => onNavigate("analyzer")}
                className="cursor-pointer rounded-xl border border-[var(--egise-border)] bg-[var(--egise-background)] px-4 py-2 text-xs font-semibold text-[var(--egise-primary)] transition hover:bg-[var(--egise-card-hover)]"
              >
                Start New Interaction Check
              </button>
            </div>
          </div>
        ) : (
          <div className="space-y-3">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {recentHistory.map((item) => {
                const displaySeverity = getHistoryRecordDisplaySeverity(item);
                const breakdown = getHistorySeverityBreakdown(item);

                return (
                  <div
                    key={item._id}
                    role="button"
                    tabIndex={0}
                    aria-label={`View history record for ${item.medications.map((m) => m.name).join(" and ")}`}
                    onClick={() => onNavigate("history")}
                    onKeyDown={(e) => handleKeyDownAction(e, () => onNavigate("history"))}
                    className="group flex cursor-pointer flex-col justify-between rounded-xl border border-[var(--egise-border)] bg-[var(--egise-card)] p-4 transition hover:border-[var(--egise-primary)]/50 hover:bg-[var(--egise-card-hover)] hover:shadow-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--egise-primary)]"
                  >
                    <div className="space-y-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-medium text-[var(--egise-text-muted)]">
                          {formatRelativeTime(item.createdAt) || formatHistoryDate(item.createdAt)}
                        </span>
                        <SeverityBadge
                          type="history"
                          severity={displaySeverity}
                          size="sm"
                        />
                      </div>

                      <div>
                        <p className="text-xs font-bold text-[var(--egise-text)] group-hover:text-[var(--egise-primary)]">
                          {item.medications.map((m) => m.name).join(" + ")}
                        </p>
                        <p className="mt-1 text-xs text-[var(--egise-text-secondary)]">
                          {item.pairCount} {item.pairCount === 1 ? "pair" : "pairs"} •{" "}
                          {breakdown.classifiedCount > 0 ? (
                            <span className="font-semibold text-rose-600 dark:text-rose-400">
                              {breakdown.classifiedCount} {breakdown.classifiedCount === 1 ? "classified interaction" : "classified interactions"}
                            </span>
                          ) : (
                            <span className="text-[var(--egise-text-secondary)]">
                              0 classified interactions identified
                            </span>
                          )}
                          {breakdown.hasDistinctPvCounts ? (
                            <>
                              {breakdown.pvCount > 0 && (
                                <span className="text-sky-700 dark:text-sky-300">
                                  {" "}• {breakdown.pvCount} {breakdown.pvCount === 1 ? "PV signal" : "PV signals"}
                                </span>
                              )}
                              {breakdown.unclassifiedCount > 0 && (
                                <span className="text-slate-600 dark:text-slate-400">
                                  {" "}• {breakdown.unclassifiedCount} unclassified
                                </span>
                              )}
                            </>
                          ) : (
                            breakdown.unclassifiedCount > 0 && (
                              <span className="text-sky-700 dark:text-sky-300">
                                {" "}• {breakdown.unclassifiedCount} {breakdown.unclassifiedCount === 1 ? "PV signal / unclassified" : "PV signals / unclassified"}
                              </span>
                            )
                          )}
                        </p>
                      </div>
                    </div>

                    <div className="mt-3 flex items-center justify-between border-t border-[var(--egise-border)] pt-2.5">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onReplay?.(item);
                      }}
                      onKeyDown={(e) => e.stopPropagation()}
                      className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-[var(--egise-primary)]/40 bg-[var(--egise-primary-soft)] px-2.5 py-1 text-xs font-bold text-[var(--egise-primary)] transition hover:bg-[var(--egise-primary)] hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--egise-primary)] dark:hover:text-slate-950"
                      title="Replay this analysis in the Analyzer"
                    >
                      <svg
                        className="h-3 w-3"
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
                      <span>Replay</span>
                    </button>

                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setDeleteErrorMessage(null);
                        setRecordToDelete(item);
                      }}
                      onKeyDown={(e) => e.stopPropagation()}
                      className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-[var(--egise-border)] px-2.5 py-1 text-xs font-semibold text-[var(--egise-text-secondary)] transition hover:border-rose-300 hover:bg-rose-50 hover:text-rose-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500 dark:hover:border-rose-900/60 dark:hover:bg-rose-950/30 dark:hover:text-rose-300"
                      title="Delete this record"
                    >
                      <svg
                        className="h-3 w-3"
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
              );
            })}
          </div>

          <p className="text-xs leading-relaxed text-[var(--egise-text-muted)]">
            Clinical Notice: Absence of indexed evidence does not prove that no interaction exists. Pharmacovigilance (PV) signals represent reporting associations and do not confirm clinical interaction or causation.
          </p>
        </div>
      )}
    </section>

      {/* =========================================================
          5. CLINICAL CAPABILITIES SUMMARY
      ========================================================== */}
      <section className="space-y-4">
        <h2 className="text-base font-bold text-[var(--egise-text)] sm:text-lg">
          Platform Capabilities
        </h2>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <div className="rounded-xl border border-[var(--egise-border)] bg-[var(--egise-card)] p-5">
            <div className="mb-2 text-xs font-bold text-[var(--egise-primary)] uppercase tracking-wider">
              Pairwise Matrix
            </div>
            <h4 className="text-sm font-bold text-[var(--egise-text)]">
              Interactive Interaction Grid
            </h4>
            <p className="mt-1 text-xs leading-relaxed text-[var(--egise-text-secondary)]">
              At-a-glance matrix classification (Major, Moderate, Minor) identifying high-risk drug pairs.
            </p>
          </div>

          <div className="rounded-xl border border-[var(--egise-border)] bg-[var(--egise-card)] p-5">
            <div className="mb-2 text-xs font-bold text-[var(--egise-primary)] uppercase tracking-wider">
              Network Graph
            </div>
            <h4 className="text-sm font-bold text-[var(--egise-text)]">
              Polypharmacy Topology
            </h4>
            <p className="mt-1 text-xs leading-relaxed text-[var(--egise-text-secondary)]">
              Visual dependency network showing how multiple concurrent medications interact.
            </p>
          </div>

          <div className="rounded-xl border border-[var(--egise-border)] bg-[var(--egise-card)] p-5">
            <div className="mb-2 text-xs font-bold text-[var(--egise-primary)] uppercase tracking-wider">
              Clinical Explanations
            </div>
            <h4 className="text-sm font-bold text-[var(--egise-text)]">
              12-Factor Mechanism Synthesis
            </h4>
            <p className="mt-1 text-xs leading-relaxed text-[var(--egise-text-secondary)]">
              Evidence-based answers addressing mechanisms, clinical monitoring, and warning symptoms.
            </p>
          </div>

          <div className="rounded-xl border border-[var(--egise-border)] bg-[var(--egise-card)] p-5">
            <div className="mb-2 text-xs font-bold text-[var(--egise-primary)] uppercase tracking-wider">
              Evidence Citations
            </div>
            <h4 className="text-sm font-bold text-[var(--egise-text)]">
              FDA DailyMed Labels
            </h4>
            <p className="mt-1 text-xs leading-relaxed text-[var(--egise-text-secondary)]">
              Direct citations from official FDA SPL package inserts with section and paragraph traceability.
            </p>
          </div>

          <div className="rounded-xl border border-[var(--egise-border)] bg-[var(--egise-card)] p-5">
            <div className="mb-2 text-xs font-bold text-[var(--egise-primary)] uppercase tracking-wider">
              Formulation Analysis
            </div>
            <h4 className="text-sm font-bold text-[var(--egise-text)]">
              Dosage Form Visualization
            </h4>
            <p className="mt-1 text-xs leading-relaxed text-[var(--egise-text-secondary)]">
              Form-specific visual indicators (tablets, solutions, inhalers, patches) from RxNorm concepts.
            </p>
          </div>

          <div className="rounded-xl border border-[var(--egise-border)] bg-[var(--egise-card)] p-5">
            <div className="mb-2 text-xs font-bold text-[var(--egise-primary)] uppercase tracking-wider">
              Clinical Reports
            </div>
            <h4 className="text-sm font-bold text-[var(--egise-text)]">
              Printable Documentation
            </h4>
            <p className="mt-1 text-xs leading-relaxed text-[var(--egise-text-secondary)]">
              Comprehensive clinical regimen summaries ready for medical records and patient consultation.
            </p>
          </div>
        </div>
      </section>

      {/* Delete Confirmation Dialog */}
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
