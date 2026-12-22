import { useEffect, useRef, useState } from "react";
import { checkInteractions, saveHistoryApi } from "./api/client";
import { useAuth } from "./context/AuthContext";
import { getMedicationSelectionKey } from "./lib/utils";
import {
  buildHistoryPayload,
  mapHistoryMedicationToMedication,
} from "./lib/historyPayload";
import {
  clearRegimenSession,
  clearResultsSession,
  loadResultsSession,
  parsePathToView,
  saveResultsSession,
  syncBrowserUrl,
  VIEW_TITLES,
  type NavigationOptions,
} from "./lib/navigation";
import Footer from "./components/layout/Footer";
import Navbar from "./components/layout/Navbar";
import AboutPage from "./pages/AboutPage";
import AnalyzerPage from "./pages/AnalyzerPage";
import DashboardPage from "./pages/DashboardPage";
import DrugInformationPage from "./pages/DrugInformationPage";
import EvidenceCenterPage from "./pages/EvidenceCenterPage";
import HelpPage from "./pages/HelpPage";
import HistoryPage from "./pages/HistoryPage";
import HomePage from "./pages/HomePage";
import LoginPage from "./pages/LoginPage";
import ProfilePage from "./pages/ProfilePage";
import ReportPage from "./pages/ReportPage";
import ResultsPage from "./pages/ResultsPage";
import SignupPage from "./pages/SignupPage";
import type {
  ActiveView,
  DuplicateIngredientFinding,
  HistoryRecord,
  InteractionResult,
  Medication,
  PairResult,
} from "./types";

type Theme = "light" | "dark";

const THEME_STORAGE_KEY = "egise-theme";

function getInitialTheme(): Theme {
  const storedTheme = localStorage.getItem(THEME_STORAGE_KEY);

  if (storedTheme === "dark" || storedTheme === "light") {
    return storedTheme;
  }

  return "light";
}

export default function App() {
  const { isAuthenticated, isLoading: isAuthLoading } = useAuth();

  // Initialize view from browser URL path
  const [currentView, setCurrentView] = useState<ActiveView>(() => {
    if (typeof window !== "undefined") {
      const parsed = parsePathToView(window.location.pathname);
      return parsed.view;
    }
    return "home";
  });

  const [theme, setTheme] = useState<Theme>(() => getInitialTheme());

  // Medication tray in the Polypharmacy Checker starts empty on initial load/refresh
  const [selectedMedications, setSelectedMedications] = useState<Medication[]>(
    [],
  );

  const initialResults = loadResultsSession();
  const hasHydratedResults = Boolean(
    initialResults?.hasAnalyzed &&
      Array.isArray(initialResults.analyzedMedications) &&
      initialResults.analyzedMedications.length >= 2 &&
      initialResults.pairResults.length > 0,
  );

  const [analyzedMedications, setAnalyzedMedications] = useState<Medication[]>(
    () => (hasHydratedResults ? initialResults?.analyzedMedications ?? [] : []),
  );

  const [pairResults, setPairResults] = useState<PairResult[]>(
    () => (hasHydratedResults ? initialResults?.pairResults ?? [] : []),
  );

  const [interactionResults, setInteractionResults] = useState<
    InteractionResult[]
  >(() => (hasHydratedResults ? initialResults?.interactionResults ?? [] : []));

  const [duplicateIngredients, setDuplicateIngredients] = useState<
    DuplicateIngredientFinding[]
  >(() =>
    hasHydratedResults ? initialResults?.duplicateIngredients ?? [] : [],
  );

  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [analysisError, setAnalysisError] = useState<string | null>(null);
  const [hasAnalyzed, setHasAnalyzed] = useState<boolean>(
    () => hasHydratedResults,
  );
  const [regimenNotice, setRegimenNotice] = useState<string | null>(null);
  const analysisRequestIdRef = useRef(0);
  const analysisAbortControllerRef = useRef<AbortController | null>(null);
  const wasAuthenticatedRef = useRef(false);

  function cancelInFlightAnalysis() {
    analysisRequestIdRef.current++;
    if (analysisAbortControllerRef.current) {
      analysisAbortControllerRef.current.abort();
      analysisAbortControllerRef.current = null;
    }
    setIsAnalyzing(false);
  }

  function invalidateAnalysisState(notice?: string) {
    setAnalyzedMedications([]);
    setPairResults([]);
    setInteractionResults([]);
    setDuplicateIngredients([]);
    setHasAnalyzed(false);
    clearResultsSession();
    setRegimenNotice(notice ?? null);
  }

  // Ensure medication tray starts empty on refresh/load, discarding any legacy
  // persisted regimen without modifying completed analysis results, auth, or theme
  useEffect(() => {
    if (typeof window !== "undefined" && window.sessionStorage) {
      try {
        sessionStorage.removeItem("egise_active_regimen");
      } catch {
        // Storage access may be restricted
      }
    }
  }, []);

  // Synchronize initial URL and document title on mount
  useEffect(() => {
    if (typeof window !== "undefined") {
      const parsed = parsePathToView(window.location.pathname);
      if (parsed.isFallback) {
        // Unknown route: gracefully normalize URL to home without pushing duplicate entry
        syncBrowserUrl("home", { replace: true });
        setCurrentView("home");
      } else {
        syncBrowserUrl(parsed.view, {
          replace: true,
          search: window.location.search,
          hash: window.location.hash,
        });
      }
    }
  }, []);

  // Listen to browser Back/Forward (popstate)
  useEffect(() => {
    function handlePopState() {
      const parsed = parsePathToView(window.location.pathname);
      // Synchronize view state from popstate event without pushing a new history entry
      setCurrentView(parsed.view);
      if (VIEW_TITLES[parsed.view]) {
        document.title = VIEW_TITLES[parsed.view];
      }
      window.scrollTo({ top: 0, behavior: "smooth" });
    }

    window.addEventListener("popstate", handlePopState);
    return () => window.removeEventListener("popstate", handlePopState);
  }, []);

  // Theme synchronization
  useEffect(() => {
    document.documentElement.classList.toggle("dark", theme === "dark");
    localStorage.setItem(THEME_STORAGE_KEY, theme);
  }, [theme]);

  // Clear authenticated session UI and sessionStorage on logout or 401 expiry
  // without touching unrelated preferences such as localStorage theme.
  useEffect(() => {
    if (isAuthenticated) {
      wasAuthenticatedRef.current = true;
      return;
    }

    if (!isAuthLoading && wasAuthenticatedRef.current) {
      wasAuthenticatedRef.current = false;
      cancelInFlightAnalysis();
      setSelectedMedications([]);
      invalidateAnalysisState();
      setAnalysisError(null);
      clearRegimenSession();
    }
  }, [isAuthenticated, isAuthLoading]);

  // Protected route guardian: redirect unauthenticated visitors from protected views using replaceState
  useEffect(() => {
    if (!isAuthLoading && !isAuthenticated) {
      if (
        currentView === "dashboard" ||
        currentView === "profile" ||
        currentView === "history"
      ) {
        handleNavigate("login", {
          replace: true,
          search: `?redirect=${currentView}`,
        });
      }
    }
  }, [isAuthLoading, isAuthenticated, currentView]);

  function handleToggleTheme() {
    setTheme((current) => (current === "light" ? "dark" : "light"));
  }

  function handleNavigate(view: ActiveView, options?: NavigationOptions) {
    // If the view is already active and no query/hash changes, do not create duplicate history entries
    if (
      view === currentView &&
      !options?.search &&
      !options?.hash &&
      !options?.replace
    ) {
      window.scrollTo({ top: 0, behavior: "smooth" });
      return;
    }

    syncBrowserUrl(view, options);
    setCurrentView(view);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function handleSelectMedication(medication: Medication) {
    const incomingKey = getMedicationSelectionKey(medication);
    if (
      selectedMedications.some(
        (m) => getMedicationSelectionKey(m) === incomingKey,
      )
    ) {
      return;
    }

    const updated = [...selectedMedications, medication];
    setSelectedMedications(updated);

    if (hasAnalyzed || pairResults.length > 0) {
      invalidateAnalysisState(
        "Medication added to regimen. Previous analysis results have been reset. Run analysis again to evaluate interactions for the updated regimen.",
      );
    }
    setAnalysisError(null);
    cancelInFlightAnalysis();
  }

  function handleRemoveMedication(rxNormCuiOrKey: string) {
    const matchesBySelectionKey = selectedMedications.some(
      (m) => getMedicationSelectionKey(m) === rxNormCuiOrKey,
    );
    const exists = matchesBySelectionKey
      ? true
      : selectedMedications.some((m) => m.rxNormCui === rxNormCuiOrKey);

    if (!exists) {
      return;
    }

    const updated = matchesBySelectionKey
      ? selectedMedications.filter(
          (m) => getMedicationSelectionKey(m) !== rxNormCuiOrKey,
        )
      : selectedMedications.filter((m) => m.rxNormCui !== rxNormCuiOrKey);
    setSelectedMedications(updated);

    if (hasAnalyzed || pairResults.length > 0) {
      invalidateAnalysisState(
        "Medication removed from regimen. Previous analysis results have been reset. Run analysis again to evaluate interactions for the updated regimen.",
      );
    }
    setAnalysisError(null);
    cancelInFlightAnalysis();
  }

  function handleClearAll() {
    setSelectedMedications([]);
    invalidateAnalysisState();
    setAnalysisError(null);
    clearRegimenSession();
    cancelInFlightAnalysis();
  }

  function handleReplay(record: HistoryRecord) {
    const restoredMeds = record.medications.map(
      mapHistoryMedicationToMedication,
    );
    setSelectedMedications(restoredMeds);
    invalidateAnalysisState();
    setAnalysisError(null);
    handleNavigate("analyzer");
    cancelInFlightAnalysis();
  }

  async function handleAnalyze() {
    if (selectedMedications.length < 2) {
      setAnalysisError(
        "At least two medications are required for polypharmacy analysis.",
      );
      return;
    }

    cancelInFlightAnalysis();
    const currentRequestId = ++analysisRequestIdRef.current;
    const abortController = new AbortController();
    analysisAbortControllerRef.current = abortController;
    const requestedCuis = selectedMedications.map((m) => m.rxNormCui);
    const requestedMeds = [...selectedMedications];

    try {
      setIsAnalyzing(true);
      setAnalysisError(null);
      setRegimenNotice(null);

      const data = await checkInteractions(
        requestedCuis,
        requestedMeds,
        abortController.signal,
      );

      if (currentRequestId !== analysisRequestIdRef.current) {
        return;
      }

      const nextPairs = data.pairResults ?? [];
      const nextInteractions = data.interactions ?? [];
      const nextDuplicateIngredients = data.duplicateIngredients ?? [];

      setAnalyzedMedications(requestedMeds);
      setPairResults(nextPairs);
      setInteractionResults(nextInteractions);
      setDuplicateIngredients(nextDuplicateIngredients);
      setHasAnalyzed(true);

      // Persist active analysis and its analyzed medication snapshot to sessionStorage
      saveResultsSession(
        nextPairs,
        nextInteractions,
        true,
        nextDuplicateIngredients,
        requestedMeds,
      );

      handleNavigate("results");

      // Non-blocking interaction history recording for authenticated users
      if (isAuthenticated) {
        try {
          const payload = buildHistoryPayload(requestedMeds, data);
          void saveHistoryApi(payload).catch((historyError) => {
            console.warn(
              "Interaction analysis completed, but background history recording encountered an error:",
              historyError,
            );
          });
        } catch (payloadError) {
          console.warn(
            "Failed to construct interaction history payload:",
            payloadError,
          );
        }
      }
    } catch (error: unknown) {
      if (
        currentRequestId !== analysisRequestIdRef.current ||
        (error instanceof Error && error.name === "AbortError")
      ) {
        return;
      }

      setAnalyzedMedications([]);
      setPairResults([]);
      setInteractionResults([]);
      setDuplicateIngredients([]);
      setHasAnalyzed(false);
      clearResultsSession();

      if (error instanceof Error) {
        setAnalysisError(error.message);
      } else {
        setAnalysisError(
          "An unexpected error occurred during interaction analysis.",
        );
      }
    } finally {
      if (currentRequestId === analysisRequestIdRef.current) {
        analysisAbortControllerRef.current = null;
        setIsAnalyzing(false);
      }
    }
  }

  // Extract query parameters for deep linking
  const searchParams =
    typeof window !== "undefined"
      ? new URLSearchParams(window.location.search)
      : new URLSearchParams();
  const initialDrugCui = searchParams.get("cui") || undefined;
  const redirectTarget = searchParams.get("redirect") || undefined;

  function handleAuthSuccess() {
    if (
      redirectTarget === "dashboard" ||
      redirectTarget === "profile" ||
      redirectTarget === "history" ||
      redirectTarget === "analyzer" ||
      redirectTarget === "results"
    ) {
      handleNavigate(redirectTarget, { replace: true, search: "" });
    } else {
      handleNavigate("dashboard", { replace: true, search: "" });
    }
  }

  // Determine initial results tab if navigated via /matrix or /network
  const resultsInitialTab =
    currentView === "matrix"
      ? "matrix"
      : currentView === "network"
        ? "network"
        : undefined;

  const resultsMedications =
    hasAnalyzed && analyzedMedications.length >= 2
      ? analyzedMedications
      : selectedMedications;

  return (
    <div className="flex min-h-screen flex-col overflow-x-clip bg-[var(--egise-background)] text-[var(--egise-text)]">
      {/* Universal Navbar */}
      <Navbar
        currentView={currentView}
        onNavigate={handleNavigate}
        selectedMedications={selectedMedications}
        hasResults={hasAnalyzed}
        theme={theme}
        onToggleTheme={handleToggleTheme}
      />

      {/* Main Viewport */}
      <main className="flex-1">
        <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-8">
          {currentView === "home" && (
            <HomePage onNavigate={handleNavigate} />
          )}

          {currentView === "analyzer" && (
            <AnalyzerPage
              selectedMedications={selectedMedications}
              onSelectMedication={handleSelectMedication}
              onRemoveMedication={handleRemoveMedication}
              onClearAll={handleClearAll}
              onAnalyze={handleAnalyze}
              onCancelAnalysis={cancelInFlightAnalysis}
              isAnalyzing={isAnalyzing}
              error={analysisError}
              hasAnalyzed={hasAnalyzed}
              onViewResults={() => handleNavigate("results")}
              regimenNotice={regimenNotice}
            />
          )}

          {currentView === "drug-info" && (
            <DrugInformationPage initialRxNormCui={initialDrugCui} />
          )}

          {(currentView === "results" ||
            currentView === "matrix" ||
            currentView === "network") && (
            <ResultsPage
              selectedMedications={resultsMedications}
              pairResults={pairResults}
              twosidesCount={interactionResults.length}
              duplicateIngredients={duplicateIngredients}
              onNavigate={handleNavigate}
              initialTab={resultsInitialTab}
              hasAnalyzed={hasAnalyzed}
            />
          )}

          {currentView === "evidence" && <EvidenceCenterPage />}

          {currentView === "reports" && (
            <ReportPage
              selectedMedications={resultsMedications}
              pairResults={pairResults}
              twosidesCount={interactionResults.length}
              duplicateIngredients={duplicateIngredients}
              hasAnalyzed={hasAnalyzed}
              onNavigate={handleNavigate}
            />
          )}

          {currentView === "about" && <AboutPage />}
          {currentView === "help" && (
            <HelpPage onNavigate={handleNavigate} />
          )}

          {currentView === "dashboard" && (
            <DashboardPage
              onNavigate={handleNavigate}
              onReplay={handleReplay}
            />
          )}

          {currentView === "profile" && (
            <ProfilePage onNavigate={handleNavigate} />
          )}

          {currentView === "history" && (
            <HistoryPage
              onNavigate={handleNavigate}
              onReplay={handleReplay}
            />
          )}

          {currentView === "login" && (
            <LoginPage
              onNavigate={handleNavigate}
              onSuccess={handleAuthSuccess}
            />
          )}

          {currentView === "signup" && (
            <SignupPage
              onNavigate={handleNavigate}
              onSuccess={handleAuthSuccess}
            />
          )}
        </div>
      </main>

      {/* Institutional Footer */}
      <Footer onNavigate={handleNavigate} />
    </div>
  );
}