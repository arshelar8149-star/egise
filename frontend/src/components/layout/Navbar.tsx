import { useState } from "react";
import type { ActiveView, Medication } from "../../types";

type NavbarProps = {
  currentView: ActiveView;
  onNavigate: (view: ActiveView) => void;
  selectedMedications: Medication[];
  hasResults: boolean;
  theme: "light" | "dark";
  onToggleTheme: () => void;
};

export default function Navbar({
  currentView,
  onNavigate,
  selectedMedications,
  hasResults,
  theme,
  onToggleTheme,
}: NavbarProps) {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const navItems: {
    id: ActiveView;
    label: string;
    badge?: number;
    enabled?: boolean;
  }[] = [
    { id: "home", label: "Home" },
    {
      id: "analyzer",
      label: "Polypharmacy Analyzer",
      badge:
        selectedMedications.length > 0
          ? selectedMedications.length
          : undefined,
    },
    {
      id: "results",
      label: "Analysis Results",
      enabled: hasResults || selectedMedications.length >= 2,
    },
    { id: "drug-info", label: "Drug Information" },
    { id: "evidence", label: "Evidence Center" },
    { id: "reports", label: "Reports", enabled: hasResults },
    { id: "about", label: "About" },
  ];

  function handleSelect(view: ActiveView) {
    onNavigate(view);
    setMobileMenuOpen(false);
  }

  return (
    <header className="sticky top-0 z-40 w-full border-b border-[var(--egise-border)] bg-[var(--egise-card)]/95 backdrop-blur-md">
      <div className="mx-auto flex max-w-7xl items-center justify-between px-4 py-3 sm:px-6 lg:px-8">
        {/* Brand */}
        <button
          type="button"
          onClick={() => handleSelect("home")}
          className="flex cursor-pointer items-center gap-3 text-left select-none"
          aria-label="Go to EGISE home"
        >
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-[var(--egise-primary)] text-white shadow-sm dark:text-slate-950">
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
                d="M19.428 15.428a2 2 0 00-1.022-.547l-2.387-.477a6 6 0 00-3.86.517l-.318.158a6 6 0 01-3.86.517L6.05 15.21a2 2 0 00-1.806.547M8 4h8l-1 1v5.172a2 2 0 00.586 1.414l5 5c1.26 1.26.367 3.414-1.415 3.414H4.828c-1.782 0-2.674-2.154-1.414-3.414l5-5A2 2 0 009 10.172V5L8 4z"
              />
            </svg>
          </div>

          <div>
            <div className="flex items-center gap-2">
              <span className="text-lg font-bold tracking-tight text-[var(--egise-text)]">
                EGISE
              </span>

              <span className="hidden rounded border border-teal-200 bg-teal-50 px-1.5 py-0.5 text-[10px] font-semibold tracking-wide text-teal-700 uppercase sm:inline-flex dark:border-teal-800 dark:bg-teal-950/50 dark:text-teal-300">
                Clinical Research
              </span>
            </div>

            <p className="text-[11px] font-medium text-[var(--egise-text-muted)]">
              Drug Interaction &amp; Polypharmacy Platform
            </p>
          </div>
        </button>

        {/* Desktop navigation */}
        <nav className="hidden items-center gap-1 xl:flex">
          {navItems.map((item) => {
            const isActive = currentView === item.id;
            const isClickable = item.enabled !== false;

            return (
              <button
                key={item.id}
                type="button"
                onClick={() => isClickable && handleSelect(item.id)}
                disabled={!isClickable}
                className={`relative flex items-center gap-2 rounded-md px-3 py-2 text-xs font-semibold transition-colors ${
                  isActive
                    ? "bg-teal-50 text-teal-700 dark:bg-teal-950/50 dark:text-teal-300"
                    : isClickable
                      ? "text-[var(--egise-text-secondary)] hover:bg-slate-100 hover:text-[var(--egise-text)] dark:hover:bg-slate-800"
                      : "cursor-not-allowed text-slate-400 opacity-60 dark:text-slate-600"
                }`}
              >
                <span>{item.label}</span>

                {typeof item.badge === "number" && (
                  <span className="flex h-4 min-w-4 items-center justify-center rounded-full bg-teal-100 px-1 text-[10px] font-bold text-teal-700 dark:bg-teal-900 dark:text-teal-300">
                    {item.badge}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        {/* Right actions */}
        <div className="hidden items-center gap-2 xl:flex">
          {/* Theme toggle */}
          <button
            type="button"
            onClick={onToggleTheme}
            className="flex h-9 w-9 items-center justify-center rounded-md border border-[var(--egise-border)] text-[var(--egise-text-secondary)] transition-colors hover:bg-slate-100 hover:text-[var(--egise-text)] dark:hover:bg-slate-800"
            aria-label={
              theme === "light"
                ? "Switch to dark mode"
                : "Switch to light mode"
            }
            title={
              theme === "light"
                ? "Switch to dark mode"
                : "Switch to light mode"
            }
          >
            {theme === "light" ? (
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
                  d="M21 12.79A9 9 0 1111.21 3 7 7 0 0021 12.79z"
                />
              </svg>
            ) : (
              <svg
                className="h-4 w-4"
                fill="none"
                viewBox="0 0 24 24"
                stroke="currentColor"
                strokeWidth={2}
              >
                <circle cx="12" cy="12" r="4" />
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M4.93 19.07l1.41-1.41M17.66 6.34l1.41-1.41"
                />
              </svg>
            )}
          </button>

          {/* Analyze button */}
          <button
            type="button"
            onClick={() => handleSelect("analyzer")}
            className="flex items-center gap-2 rounded-md bg-[var(--egise-primary)] px-4 py-2 text-xs font-semibold text-white shadow-sm transition-colors hover:opacity-90 active:opacity-80 dark:text-slate-950"
          >
            <svg
              className="h-3.5 w-3.5"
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

            <span>Analyze Regimen</span>
          </button>
        </div>

        {/* Mobile menu button */}
        <div className="flex items-center gap-1 xl:hidden">
          {/* Mobile theme toggle */}
          <button
            type="button"
            onClick={onToggleTheme}
            className="rounded-md p-2 text-[var(--egise-text-secondary)] hover:bg-slate-100 dark:hover:bg-slate-800"
            aria-label={
              theme === "light"
                ? "Switch to dark mode"
                : "Switch to light mode"
            }
          >
            {theme === "light" ? (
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
                  d="M21 12.79A9 9 0 1111.21 3 7 7 0 0021 12.79z"
                />
              </svg>
            ) : (
              <svg
                className="h-5 w-5"
                fill="none"
                viewBox="0 0 24 24"
                stroke="currentColor"
                strokeWidth={2}
              >
                <circle cx="12" cy="12" r="4" />
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M4.93 19.07l1.41-1.41M17.66 6.34l1.41-1.41"
                />
              </svg>
            )}
          </button>

          <button
            type="button"
            onClick={() => setMobileMenuOpen(!mobileMenuOpen)}
            className="rounded-md p-2 text-[var(--egise-text-secondary)] hover:bg-slate-100 dark:hover:bg-slate-800"
            aria-label="Toggle navigation menu"
            aria-expanded={mobileMenuOpen}
          >
            {mobileMenuOpen ? (
              <svg
                className="h-6 w-6"
                fill="none"
                viewBox="0 0 24 24"
                stroke="currentColor"
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth={2}
                  d="M6 18L18 6M6 6l12 12"
                />
              </svg>
            ) : (
              <svg
                className="h-6 w-6"
                fill="none"
                viewBox="0 0 24 24"
                stroke="currentColor"
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth={2}
                  d="M4 6h16M4 12h16M4 18h16"
                />
              </svg>
            )}
          </button>
        </div>
      </div>

      {/* Mobile drawer */}
      {mobileMenuOpen && (
        <div className="border-t border-[var(--egise-border)] bg-[var(--egise-card)] px-4 py-4 xl:hidden">
          <div className="space-y-1">
            {navItems.map((item) => {
              const isActive = currentView === item.id;
              const isClickable = item.enabled !== false;

              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => isClickable && handleSelect(item.id)}
                  disabled={!isClickable}
                  className={`flex w-full items-center justify-between rounded-md px-3 py-2.5 text-sm font-semibold transition-colors ${
                    isActive
                      ? "bg-teal-50 text-teal-700 dark:bg-teal-950/50 dark:text-teal-300"
                      : isClickable
                        ? "text-[var(--egise-text-secondary)] hover:bg-slate-100 hover:text-[var(--egise-text)] dark:hover:bg-slate-800"
                        : "cursor-not-allowed text-slate-400 dark:text-slate-600"
                  }`}
                >
                  <span>{item.label}</span>

                  {typeof item.badge === "number" && (
                    <span className="rounded-full bg-teal-100 px-2 py-0.5 text-xs font-bold text-teal-700 dark:bg-teal-900 dark:text-teal-300">
                      {item.badge}
                    </span>
                  )}
                </button>
              );
            })}

            <button
              type="button"
              onClick={() => handleSelect("analyzer")}
              className="mt-3 flex w-full items-center justify-center gap-2 rounded-md bg-[var(--egise-primary)] px-4 py-2.5 text-sm font-semibold text-white dark:text-slate-950"
            >
              Analyze Regimen
            </button>
          </div>
        </div>
      )}
    </header>
  );
}