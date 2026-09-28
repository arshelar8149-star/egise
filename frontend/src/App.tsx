import { useEffect, useState } from "react";
import { checkInteractions } from "./api/client";
import Footer from "./components/layout/Footer";
import Navbar from "./components/layout/Navbar";
import AboutPage from "./pages/AboutPage";
import AnalyzerPage from "./pages/AnalyzerPage";
import DrugInformationPage from "./pages/DrugInformationPage";
import EvidenceCenterPage from "./pages/EvidenceCenterPage";
import HomePage from "./pages/HomePage";
import ReportPage from "./pages/ReportPage";
import ResultsPage from "./pages/ResultsPage";
import type {
  ActiveView,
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
  const [currentView, setCurrentView] = useState<ActiveView>("home");

  const [theme, setTheme] = useState<Theme>(() => getInitialTheme());

  const [selectedMedications, setSelectedMedications] = useState<Medication[]>(
    [],
  );

  const [pairResults, setPairResults] = useState<PairResult[]>([]);

  const [interactionResults, setInteractionResults] = useState<
    InteractionResult[]
  >([]);

  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [analysisError, setAnalysisError] = useState<string | null>(null);
  const [hasAnalyzed, setHasAnalyzed] = useState(false);

  useEffect(() => {
    document.documentElement.classList.toggle("dark", theme === "dark");

    localStorage.setItem(THEME_STORAGE_KEY, theme);
  }, [theme]);

  function handleToggleTheme() {
    setTheme((current) => (current === "light" ? "dark" : "light"));
  }

  function handleNavigate(view: ActiveView) {
    setCurrentView(view);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function handleSelectMedication(medication: Medication) {
    setSelectedMedications((current) => {
      if (current.some((m) => m.rxNormCui === medication.rxNormCui)) {
        return current;
      }

      return [...current, medication];
    });

    setAnalysisError(null);
  }

  function handleRemoveMedication(rxNormCui: string) {
    setSelectedMedications((current) =>
      current.filter((m) => m.rxNormCui !== rxNormCui),
    );

    setAnalysisError(null);
  }

  function handleClearAll() {
    setSelectedMedications([]);
    setPairResults([]);
    setInteractionResults([]);
    setHasAnalyzed(false);
    setAnalysisError(null);
  }

  async function handleAnalyze() {
    if (selectedMedications.length < 2) {
      setAnalysisError(
        "At least two medications are required for polypharmacy analysis.",
      );
      return;
    }

    try {
      setIsAnalyzing(true);
      setAnalysisError(null);

      const scdCuis = selectedMedications.map((m) => m.rxNormCui);
      const data = await checkInteractions(scdCuis);

      setPairResults(data.pairResults ?? []);
      setInteractionResults(data.interactions ?? []);
      setHasAnalyzed(true);

      handleNavigate("results");
    } catch (error: unknown) {
      if (error instanceof Error) {
        setAnalysisError(error.message);
      } else {
        setAnalysisError(
          "An unexpected error occurred during interaction analysis.",
        );
      }
    } finally {
      setIsAnalyzing(false);
    }
  }

  return (
    <div className="flex min-h-screen flex-col bg-[var(--egise-background)] text-[var(--egise-text)]">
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
              isAnalyzing={isAnalyzing}
              error={analysisError}
              hasAnalyzed={hasAnalyzed}
              onViewResults={() => handleNavigate("results")}
            />
          )}

          {currentView === "drug-info" && <DrugInformationPage />}

          {currentView === "results" && (
            <ResultsPage
              selectedMedications={selectedMedications}
              pairResults={pairResults}
              twosidesCount={interactionResults.length}
              onNavigate={handleNavigate}
            />
          )}

          {currentView === "evidence" && <EvidenceCenterPage />}

          {currentView === "reports" && (
            <ReportPage
              selectedMedications={selectedMedications}
              pairResults={pairResults}
              twosidesCount={interactionResults.length}
              onNavigate={handleNavigate}
            />
          )}

          {currentView === "about" && <AboutPage />}
        </div>
      </main>

      {/* Institutional Footer */}
      <Footer onNavigate={handleNavigate} />
    </div>
  );
}