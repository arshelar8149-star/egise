import type {
  ActiveView,
  DuplicateIngredientFinding,
  InteractionResult,
  Medication,
  PairResult,
} from "../types";

/**
 * Mapping between ActiveView identifiers and their canonical URL paths.
 */
export const VIEW_ROUTES: Record<ActiveView, string> = {
  home: "/",
  dashboard: "/dashboard",
  profile: "/profile",
  history: "/history",
  analyzer: "/analyzer",
  results: "/results",
  matrix: "/matrix",
  network: "/network",
  "drug-info": "/drug-info",
  evidence: "/evidence",
  reports: "/reports",
  about: "/about",
  help: "/help",
  login: "/login",
  signup: "/signup",
};

/**
 * Friendly document titles per view for SEO and accessibility.
 */
export const VIEW_TITLES: Record<ActiveView, string> = {
  home: "AEGIS — Drug Interaction & Polypharmacy Platform",
  dashboard: "Clinical Dashboard — AEGIS",
  profile: "Clinician Profile — AEGIS",
  history: "Interaction History — AEGIS",
  analyzer: "Polypharmacy Analyzer — AEGIS",
  results: "Analysis Results — AEGIS",
  matrix: "Interaction Matrix — AEGIS",
  network: "Interaction Network — AEGIS",
  "drug-info": "Drug Information — AEGIS",
  evidence: "Evidence Center — AEGIS",
  reports: "Clinical Report — AEGIS",
  about: "About Platform — AEGIS",
  help: "Help & FAQ — AEGIS",
  login: "Sign In — AEGIS",
  signup: "Create Account — AEGIS",
};

/**
 * Lookup table matching clean lowercase paths (and aliases) to canonical views.
 */
const PATH_TO_VIEW_LOOKUP: Record<string, ActiveView> = {
  "/": "home",
  "/home": "home",
  "/dashboard": "dashboard",
  "/profile": "profile",
  "/history": "history",
  "/analyzer": "analyzer",
  "/results": "results",
  "/matrix": "matrix",
  "/network": "network",
  "/drug-info": "drug-info",
  "/drug-information": "drug-info",
  "/evidence": "evidence",
  "/evidence-center": "evidence",
  "/reports": "reports",
  "/report": "reports",
  "/about": "about",
  "/help": "help",
  "/faq": "help",
  "/login": "login",
  "/signin": "login",
  "/signup": "signup",
  "/register": "signup",
};

export type ParsedRoute = {
  view: ActiveView;
  isFallback: boolean;
  rawPath: string;
};

/**
 * Normalizes a pathname string:
 * - strips trailing slash (except root '/')
 * - lowercases
 * - collapses duplicate slashes
 */
export function normalizePathname(pathname: string): string {
  if (!pathname || pathname === "/") {
    return "/";
  }

  const cleaned = pathname.replace(/\/+/g, "/").toLowerCase();
  return cleaned.endsWith("/") ? cleaned.slice(0, -1) : cleaned;
}

/**
 * Parses a browser pathname into an ActiveView.
 * Unknown or unsupported routes gracefully fall back to "home".
 */
export function parsePathToView(pathname: string): ParsedRoute {
  const normalized = normalizePathname(pathname);
  const matchedView = PATH_TO_VIEW_LOOKUP[normalized];

  if (matchedView) {
    return {
      view: matchedView,
      isFallback: false,
      rawPath: normalized,
    };
  }

  return {
    view: "home",
    isFallback: true,
    rawPath: normalized,
  };
}

/**
 * Constructs the canonical URL for a given view, preserving query parameters and hash fragments.
 */
export function buildViewUrl(
  view: ActiveView,
  search?: string,
  hash?: string,
): string {
  const basePath = VIEW_ROUTES[view] || "/";
  let url = basePath;

  if (search) {
    const trimmed = search.trim();
    if (trimmed && trimmed !== "?") {
      const formattedSearch = trimmed.startsWith("?") ? trimmed : `?${trimmed}`;
      url += formattedSearch;
    }
  }

  if (hash) {
    const trimmedHash = hash.trim();
    if (trimmedHash && trimmedHash !== "#") {
      const formattedHash = trimmedHash.startsWith("#") ? trimmedHash : `#${trimmedHash}`;
      url += formattedHash;
    }
  }

  return url;
}

export type NavigationOptions = {
  replace?: boolean;
  search?: string;
  hash?: string;
  state?: unknown;
};

/**
 * Updates the browser URL and history state without triggering a full page reload.
 * Ordinary navigation does not leak query strings or hashes from prior views.
 * Prevents duplicate history entries if the URL is already identical.
 */
export function syncBrowserUrl(
  view: ActiveView,
  options?: NavigationOptions,
): void {
  if (typeof window === "undefined" || !window.history) {
    return;
  }

  const search = options?.search;
  const hash = options?.hash;
  const targetUrl = buildViewUrl(view, search, hash);

  const currentUrl =
    window.location.pathname + window.location.search + window.location.hash;

  // Update browser document title
  if (VIEW_TITLES[view]) {
    document.title = VIEW_TITLES[view];
  }

  // Prevent duplicate history entries when the URL is identical
  if (currentUrl === targetUrl) {
    return;
  }

  const historyState = {
    view,
    ...(options?.state && typeof options.state === "object"
      ? (options.state as Record<string, unknown>)
      : {}),
  };

  if (options?.replace) {
    window.history.replaceState(historyState, "", targetUrl);
  } else {
    window.history.pushState(historyState, "", targetUrl);
  }
}

/* =====================================================================
   ACTIVE REGIMEN & ANALYSIS SESSION PERSISTENCE
   Ensures active analysis results survive refreshes and navigation
   without placing sensitive clinical or patient data in URLs.
===================================================================== */

const REGIMEN_SESSION_KEY = "egise_active_regimen";
const RESULTS_SESSION_KEY = "egise_active_results";

export type StoredSessionResults = {
  pairResults: PairResult[];
  interactionResults: InteractionResult[];
  duplicateIngredients?: DuplicateIngredientFinding[];
  analyzedMedications?: Medication[];
  hasAnalyzed: boolean;
};

/**
 * Persists the active medication regimen to tab-isolated sessionStorage.
 */
export function saveRegimenSession(medications: Medication[]): void {
  if (typeof window === "undefined" || !window.sessionStorage) return;
  try {
    sessionStorage.setItem(REGIMEN_SESSION_KEY, JSON.stringify(medications));
  } catch (error) {
    console.warn("Unable to save medication regimen to sessionStorage:", error);
  }
}

/**
 * Restores the active medication regimen from sessionStorage if present.
 */
export function loadRegimenSession(): Medication[] {
  if (typeof window === "undefined" || !window.sessionStorage) return [];
  try {
    const raw = sessionStorage.getItem(REGIMEN_SESSION_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch (error) {
    console.warn("Unable to restore medication regimen from sessionStorage:", error);
    return [];
  }
}

const MAX_RESULTS_SESSION_BYTES = 4 * 1024 * 1024;

/**
 * Persists interaction results to tab-isolated sessionStorage.
 * Guards against browser storage quota limits so large regimens never stall or crash.
 */
export function saveResultsSession(
  pairResults: PairResult[],
  interactionResults: InteractionResult[],
  hasAnalyzed: boolean,
  duplicateIngredients: DuplicateIngredientFinding[] = [],
  analyzedMedications: Medication[] = [],
): void {
  if (typeof window === "undefined" || !window.sessionStorage) return;
  try {
    const payload: StoredSessionResults = {
      pairResults,
      interactionResults,
      duplicateIngredients,
      analyzedMedications,
      hasAnalyzed,
    };
    const serialized = JSON.stringify(payload);
    if (serialized.length > MAX_RESULTS_SESSION_BYTES) {
      clearResultsSession();
      console.warn(
        `Analysis results (${serialized.length} chars) exceed the safe sessionStorage threshold; cleared stale session snapshot (active in-memory results remain intact).`,
      );
      return;
    }
    sessionStorage.setItem(RESULTS_SESSION_KEY, serialized);
  } catch (error) {
    clearResultsSession();
    const isQuotaError =
      error instanceof DOMException &&
      (error.name === "QuotaExceededError" || error.code === 22);
    console.warn(
      isQuotaError
        ? "sessionStorage quota exceeded; active analysis results remain available in memory for this view."
        : "Unable to save analysis results to sessionStorage:",
      isQuotaError ? undefined : error,
    );
  }
}

/**
 * Restores interaction results from sessionStorage if present.
 */
export function loadResultsSession(): StoredSessionResults | null {
  if (typeof window === "undefined" || !window.sessionStorage) return null;
  try {
    const raw = sessionStorage.getItem(RESULTS_SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === "object" && Array.isArray(parsed.pairResults)) {
      return parsed as StoredSessionResults;
    }
    return null;
  } catch (error) {
    console.warn("Unable to restore analysis results from sessionStorage:", error);
    return null;
  }
}

/**
 * Clears analysis results from sessionStorage without removing the active regimen.
 */
export function clearResultsSession(): void {
  if (typeof window === "undefined" || !window.sessionStorage) return;
  try {
    sessionStorage.removeItem(RESULTS_SESSION_KEY);
  } catch (error) {
    console.warn("Unable to clear sessionStorage results:", error);
  }
}

/**
 * Clears active regimen and analysis results from sessionStorage (e.g. on Clear All).
 */
export function clearRegimenSession(): void {
  if (typeof window === "undefined" || !window.sessionStorage) return;
  try {
    sessionStorage.removeItem(REGIMEN_SESSION_KEY);
    clearResultsSession();
  } catch (error) {
    console.warn("Unable to clear sessionStorage regimen:", error);
  }
}
