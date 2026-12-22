import { useState, useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { useAuth } from "../../context/AuthContext";
import { VIEW_ROUTES } from "../../lib/navigation";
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
  const { user, isAuthenticated, logout } = useAuth();
  const userInitial = user?.name?.trim().charAt(0).toUpperCase() || "U";
  const accountLabel = user?.name?.trim() ? `Account (${user.name.trim()})` : "Account";
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [drawerTop, setDrawerTop] = useState(61);
  const headerRef = useRef<HTMLElement | null>(null);
  const drawerRef = useRef<HTMLDivElement | null>(null);
  const menuButtonRef = useRef<HTMLButtonElement | null>(null);

  // Measure the pinned header height so the portaled mobile drawer always opens directly below it
  useEffect(() => {
    if (!mobileMenuOpen) return;

    function updateDrawerTop() {
      const bottom = Math.round(
        headerRef.current?.getBoundingClientRect().bottom ?? 61,
      );
      setDrawerTop(Math.max(0, bottom));
    }

    updateDrawerTop();
    if (drawerRef.current) {
      drawerRef.current.scrollTop = 0;
    }

    window.addEventListener("resize", updateDrawerTop);
    window.addEventListener("scroll", updateDrawerTop, { passive: true });

    return () => {
      window.removeEventListener("resize", updateDrawerTop);
      window.removeEventListener("scroll", updateDrawerTop);
    };
  }, [mobileMenuOpen]);

  // Prevent background page scrolling while the mobile drawer is open
  useEffect(() => {
    if (!mobileMenuOpen) return;

    const originalOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    return () => {
      document.body.style.overflow = originalOverflow;
    };
  }, [mobileMenuOpen]);

  // Handle Escape key and outside click/tap
  useEffect(() => {
    if (!mobileMenuOpen) return;

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        setMobileMenuOpen(false);
        menuButtonRef.current?.focus();
      }
    }

    function handlePointerDown(event: PointerEvent) {
      if (
        drawerRef.current &&
        !drawerRef.current.contains(event.target as Node) &&
        menuButtonRef.current &&
        !menuButtonRef.current.contains(event.target as Node)
      ) {
        setMobileMenuOpen(false);
      }
    }

    document.addEventListener("keydown", handleKeyDown);
    document.addEventListener("pointerdown", handlePointerDown);

    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      document.removeEventListener("pointerdown", handlePointerDown);
    };
  }, [mobileMenuOpen]);

  // Close drawer if viewport expands to desktop width (>= 1280px)
  useEffect(() => {
    function handleResize() {
      if (window.innerWidth >= 1280) {
        setMobileMenuOpen(false);
      }
    }

    window.addEventListener("resize", handleResize);
    return () => window.removeEventListener("resize", handleResize);
  }, []);

  const navItems: {
    id: ActiveView;
    label: string;
    shortLabel?: string;
    badge?: number;
    enabled?: boolean;
  }[] = [
    { id: "home", label: "Home", shortLabel: "Home" },
    {
      id: "analyzer",
      label: "Polypharmacy Analyzer",
      shortLabel: "Analyzer",
      badge:
        selectedMedications.length > 0
          ? selectedMedications.length
          : undefined,
    },
    {
      id: "results",
      label: "Analysis Results",
      shortLabel: "Results",
      enabled: hasResults || selectedMedications.length >= 2,
    },
    { id: "drug-info", label: "Drug Information", shortLabel: "Drug Info" },
    { id: "evidence", label: "Evidence Center", shortLabel: "Evidence" },
    { id: "dashboard", label: "Dashboard", shortLabel: "Dashboard" },
    { id: "history", label: "History", shortLabel: "History" },
    { id: "reports", label: "Reports", shortLabel: "Reports", enabled: hasResults },
    { id: "profile", label: "Profile", shortLabel: "Profile" },
    { id: "about", label: "About", shortLabel: "About" },
    { id: "help", label: "Help", shortLabel: "Help" },
  ];

  function handleSelect(view: ActiveView) {
    onNavigate(view);
    setMobileMenuOpen(false);
  }

  return (
    <>
      <header
        ref={headerRef}
        className="sticky top-0 z-40 w-full border-b border-[var(--egise-border)] bg-[var(--egise-card)]/95 backdrop-blur-md"
      >
      <div className="mx-auto flex w-full max-w-[1720px] items-center justify-between px-3 py-2 sm:px-5 lg:px-4 xl:px-5 2xl:px-6">
        {/* Brand */}
        <a
          href={VIEW_ROUTES.home}
          onClick={(e) => {
            e.preventDefault();
            handleSelect("home");
          }}
          className="flex shrink-0 cursor-pointer items-center gap-2.5 text-left select-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--egise-primary)] rounded-lg p-1"
          aria-label="Go to AEGIS home"
        >
          {/* Actual AEGIS Logo */}
          <div className="flex h-9 w-9 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-white ring-1 ring-[var(--egise-border)] sm:h-10 sm:w-10">
            <img
              src="/egise-logo.png"
              alt="AEGIS"
              className="h-12 w-12 max-w-none object-contain sm:h-14 sm:w-14"
            />
          </div>

          <div className="min-w-0">
            <div className="flex items-center gap-1.5 sm:gap-2">
              <span className="text-base font-bold tracking-tight text-[var(--egise-text)] sm:text-lg">
                AEGIS
              </span>

              <span className="hidden rounded border border-[var(--egise-primary)]/30 bg-[var(--egise-primary-soft)] px-1.5 py-0.5 text-[10px] font-semibold tracking-wide text-[var(--egise-primary)] uppercase sm:inline-flex">
                Clinical Research
              </span>
            </div>

            <p className="hidden text-xs font-medium whitespace-nowrap text-[var(--egise-text-muted)] sm:block">
              Drug Interaction &amp; Polypharmacy Platform
            </p>
          </div>
        </a>

        {/* Desktop navigation: functional, non-wrapping and non-overflowing across all viewports */}
        <nav
          className="hidden items-center gap-0.5 xl:flex xl:gap-1 min-[1400px]:gap-1.5 2xl:gap-2"
          aria-label="Main navigation"
        >
          {navItems.map((item) => {
            const isActive = currentView === item.id;
            const isClickable = item.enabled !== false;
            const href = VIEW_ROUTES[item.id] || "/";

            if (!isClickable) {
              return (
                <span
                  key={item.id}
                  aria-disabled="true"
                  className="relative flex cursor-not-allowed items-center gap-1.5 rounded-md px-1.5 py-1.5 text-xs font-semibold whitespace-nowrap text-[var(--egise-text-muted)] opacity-50 select-none xl:px-2 min-[1400px]:px-2.5"
                >
                  <span className="hidden min-[1400px]:inline">{item.label}</span>
                  <span className="min-[1400px]:hidden">
                    {item.shortLabel ?? item.label}
                  </span>
                </span>
              );
            }

            return (
              <a
                key={item.id}
                href={href}
                onClick={(e) => {
                  e.preventDefault();
                  handleSelect(item.id);
                }}
                aria-current={isActive ? "page" : undefined}
                className={`relative flex items-center gap-1.5 rounded-md px-1.5 py-1.5 text-xs font-semibold whitespace-nowrap transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--egise-primary)] xl:px-2 min-[1400px]:px-2.5 ${
                  isActive
                    ? "bg-[var(--egise-primary-soft)] text-[var(--egise-primary)] font-bold shadow-2xs"
                    : "text-[var(--egise-text-secondary)] hover:bg-[var(--egise-card-hover)] hover:text-[var(--egise-text)]"
                }`}
              >
                {/* Full label on wide desktop (>=1400px); short label on narrower desktop */}
                <span className="hidden min-[1400px]:inline">{item.label}</span>
                <span className="min-[1400px]:hidden">
                  {item.shortLabel ?? item.label}
                </span>

                {typeof item.badge === "number" && (
                  <span className="flex h-4 min-w-4 items-center justify-center rounded-full bg-[var(--egise-primary-soft)] px-1 text-[10px] font-bold text-[var(--egise-primary)]">
                    {item.badge}
                  </span>
                )}
              </a>
            );
          })}
        </nav>

        {/* Right actions: Theme toggle & Clinician Auth */}
        <div className="hidden shrink-0 items-center gap-2 xl:flex xl:gap-2.5">
          {/* Theme toggle */}
          <button
            type="button"
            onClick={onToggleTheme}
            className="flex h-8 w-8 items-center justify-center rounded-md border border-[var(--egise-border)] text-[var(--egise-text-secondary)] transition-colors hover:bg-[var(--egise-card-hover)] hover:text-[var(--egise-text)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--egise-primary)] sm:h-9 sm:w-9"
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

          {/* Authentication actions */}
          {isAuthenticated ? (
            <>
              {/* Circular user avatar displaying authenticated user's initial */}
              <a
                href={VIEW_ROUTES.dashboard}
                onClick={(e) => {
                  e.preventDefault();
                  handleSelect("dashboard");
                }}
                className={`flex h-8 w-8 sm:h-9 sm:w-9 shrink-0 cursor-pointer items-center justify-center rounded-full bg-[var(--egise-primary)] text-xs font-bold text-white transition-opacity hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--egise-primary)] ${
                  currentView === "dashboard"
                    ? "ring-2 ring-[var(--egise-primary)] ring-offset-2 ring-offset-[var(--egise-card)]"
                    : ""
                }`}
                aria-label={accountLabel}
                title={accountLabel}
              >
                {userInitial}
              </a>

              {/* Log Out button */}
              <button
                type="button"
                onClick={() => {
                  logout();
                  handleSelect("home");
                }}
                className="cursor-pointer rounded-md border border-[var(--egise-border)] px-2.5 py-1.5 text-xs font-semibold text-[var(--egise-text-secondary)] transition-colors hover:bg-[var(--egise-card-hover)] hover:text-[var(--egise-text)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--egise-primary)]"
                title="Log Out"
              >
                Log Out
              </button>
            </>
          ) : (
            <a
              href={VIEW_ROUTES.login}
              onClick={(e) => {
                e.preventDefault();
                handleSelect("login");
              }}
              className={`cursor-pointer rounded-md border border-[var(--egise-border)] px-3 py-1.5 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--egise-primary)] hover:bg-[var(--egise-card-hover)] ${
                currentView === "login" || currentView === "signup"
                  ? "bg-[var(--egise-primary-soft)] text-[var(--egise-primary)] border-[var(--egise-primary)]/40 font-bold"
                  : "text-[var(--egise-text)]"
              }`}
            >
              Sign In
            </a>
          )}
        </div>

        {/* Mobile menu controls (< 1280px) */}
        <div className="flex items-center gap-1 xl:hidden">
          {/* Mobile theme toggle */}
          <button
            type="button"
            onClick={onToggleTheme}
            className="rounded-md p-2 text-[var(--egise-text-secondary)] transition-colors hover:bg-[var(--egise-card-hover)] hover:text-[var(--egise-text)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--egise-primary)]"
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

          {/* Mobile menu button */}
          <button
            ref={menuButtonRef}
            type="button"
            onClick={() => setMobileMenuOpen(!mobileMenuOpen)}
            className="rounded-md p-2 text-[var(--egise-text-secondary)] transition-colors hover:bg-[var(--egise-card-hover)] hover:text-[var(--egise-text)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--egise-primary)]"
            aria-label={
              mobileMenuOpen
                ? "Close navigation menu"
                : "Open navigation menu"
            }
            aria-expanded={mobileMenuOpen}
            aria-controls="mobile-navigation-drawer"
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

      </header>

      {/* Mobile drawer and backdrop rendered via portal outside <header> so backdrop-blur cannot trap fixed positioning */}
      {mobileMenuOpen &&
        typeof document !== "undefined" &&
        createPortal(
          <>
            {/* Backdrop overlay */}
            <div
              className="fixed inset-x-0 bottom-0 z-40 bg-black/40 backdrop-blur-xs xl:hidden"
              style={{ top: `${drawerTop}px` }}
              onClick={() => setMobileMenuOpen(false)}
              aria-hidden="true"
            />

            {/* Mobile drawer: fixed directly below the pinned header, independently scrollable */}
            <div
              ref={drawerRef}
              id="mobile-navigation-drawer"
              role="dialog"
              aria-modal="true"
              aria-label="Navigation menu"
              className="fixed inset-x-0 z-40 overflow-y-auto overscroll-contain border-t border-[var(--egise-border)] bg-[var(--egise-card)] px-4 py-4 shadow-xl xl:hidden"
              style={{
                top: `${drawerTop}px`,
                maxHeight: `calc(100dvh - ${drawerTop}px)`,
              }}
            >
            <div className="space-y-1">
              {navItems.map((item) => {
                const isActive = currentView === item.id;
                const isClickable = item.enabled !== false;
                const href = VIEW_ROUTES[item.id] || "/";

                if (!isClickable) {
                  return (
                    <div
                      key={item.id}
                      aria-disabled="true"
                      className="flex w-full items-center justify-between rounded-md px-3 py-2.5 text-sm font-semibold text-[var(--egise-text-muted)] opacity-50 select-none cursor-not-allowed"
                    >
                      <span>{item.label}</span>
                    </div>
                  );
                }

                return (
                  <a
                    key={item.id}
                    href={href}
                    onClick={(e) => {
                      e.preventDefault();
                      handleSelect(item.id);
                    }}
                    aria-current={isActive ? "page" : undefined}
                    className={`flex w-full items-center justify-between rounded-md px-3 py-2.5 text-sm font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--egise-primary)] ${
                      isActive
                        ? "bg-[var(--egise-primary-soft)] text-[var(--egise-primary)] font-bold"
                        : "text-[var(--egise-text-secondary)] hover:bg-[var(--egise-card-hover)] hover:text-[var(--egise-text)]"
                    }`}
                  >
                    <span>{item.label}</span>

                    {typeof item.badge === "number" && (
                      <span className="rounded-full bg-[var(--egise-primary-soft)] px-2 py-0.5 text-xs font-bold text-[var(--egise-primary)]">
                        {item.badge}
                      </span>
                    )}
                  </a>
                );
              })}

              {/* Mobile Theme Toggle (item 9 logged out, item 12 logged in) */}
              <div className="mt-4 border-t border-[var(--egise-border)] pt-3">
                <button
                  type="button"
                  onClick={onToggleTheme}
                  className="flex w-full items-center justify-between rounded-md px-3 py-2.5 text-sm font-semibold text-[var(--egise-text-secondary)] transition-colors hover:bg-[var(--egise-card-hover)] hover:text-[var(--egise-text)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--egise-primary)]"
                  aria-label={
                    theme === "light"
                      ? "Switch to dark mode"
                      : "Switch to light mode"
                  }
                >
                  <span className="flex items-center gap-2">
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
                    <span>Theme</span>
                  </span>
                  <span className="text-xs font-medium text-[var(--egise-text-muted)]">
                    {theme === "light" ? "Light Mode" : "Dark Mode"}
                  </span>
                </button>
              </div>

              {/* Mobile Auth Actions */}
              <div className="mt-2 border-t border-[var(--egise-border)] pt-3">
                {isAuthenticated ? (
                  <div className="flex items-center justify-between gap-3">
                    <a
                      href={VIEW_ROUTES.dashboard}
                      onClick={(e) => {
                        e.preventDefault();
                        handleSelect("dashboard");
                      }}
                      className="flex min-w-0 cursor-pointer items-center gap-2.5 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--egise-primary)] rounded-md p-1"
                      aria-label={accountLabel}
                      title={accountLabel}
                    >
                      <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[var(--egise-primary)] text-xs font-bold text-white">
                        {userInitial}
                      </span>
                    </a>
                    <button
                      type="button"
                      onClick={() => {
                        logout();
                        handleSelect("home");
                      }}
                      className="shrink-0 cursor-pointer rounded-md border border-[var(--egise-border)] px-2.5 py-1 text-xs font-semibold text-[var(--egise-text-secondary)] hover:bg-[var(--egise-card-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--egise-primary)]"
                    >
                      Log Out
                    </button>
                  </div>
                ) : (
                  <div className="grid grid-cols-2 gap-2">
                    <a
                      href={VIEW_ROUTES.login}
                      onClick={(e) => {
                        e.preventDefault();
                        handleSelect("login");
                      }}
                      className="flex w-full cursor-pointer items-center justify-center rounded-md border border-[var(--egise-border)] px-3 py-2 text-xs font-semibold text-[var(--egise-text)] transition-colors hover:bg-[var(--egise-card-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--egise-primary)]"
                    >
                      Sign In
                    </a>
                    <a
                      href={VIEW_ROUTES.signup}
                      onClick={(e) => {
                        e.preventDefault();
                        handleSelect("signup");
                      }}
                      className="flex w-full cursor-pointer items-center justify-center rounded-md bg-[var(--egise-primary-soft)] px-3 py-2 text-xs font-semibold text-[var(--egise-primary)] transition-colors hover:bg-[var(--egise-card-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--egise-primary)]"
                    >
                      Create Account
                    </a>
                  </div>
                )}
              </div>
              </div>
            </div>
          </>,
          document.body,
        )}
    </>
  );
}