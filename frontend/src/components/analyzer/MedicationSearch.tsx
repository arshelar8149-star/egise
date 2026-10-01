import { useEffect, useRef, useState } from "react";
import { searchDrugs } from "../../api/client";
import DosageFormVisual from "../common/DosageFormVisual";
import { parseRxNormConcept } from "../../lib/rxNormParser";
import type { DrugSearchResult, Medication } from "../../types";

type MedicationSearchProps = {
  selectedMedications: Medication[];
  onSelectMedication: (medication: Medication) => void;
};

export default function MedicationSearch({
  selectedMedications,
  onSelectMedication,
}: MedicationSearchProps) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<DrugSearchResult[]>([]);
  const [isSearching, setIsSearching] = useState(false);
  const [isOpen, setIsOpen] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);

  const containerRef = useRef<HTMLDivElement>(null);
  const selectedCuis = new Set(selectedMedications.map((m) => m.rxNormCui));

  // Debounced search
  useEffect(() => {
    const trimmed = query.trim();

    if (!trimmed) {
      setResults([]);
      setIsSearching(false);
      setSearchError(null);
      setIsOpen(false);
      return;
    }

    const abortController = new AbortController();

    setIsSearching(true);
    setSearchError(null);

    const timer = setTimeout(async () => {
      try {
        const data = await searchDrugs(trimmed, abortController.signal);

        setResults(data);
        setIsOpen(true);
      } catch (err: unknown) {
        if (err instanceof Error && err.name === "AbortError") {
          return;
        }

        setSearchError(
          "Medication search temporarily unavailable. Please try again.",
        );
        setResults([]);
        setIsOpen(true);
      } finally {
        setIsSearching(false);
      }
    }, 300);

    return () => {
      clearTimeout(timer);
      abortController.abort();
    };
  }, [query]);

  // Click outside listener
  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (
        containerRef.current &&
        !containerRef.current.contains(event.target as Node)
      ) {
        setIsOpen(false);
      }
    }

    document.addEventListener("mousedown", handleClickOutside);

    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
    };
  }, []);

  function handleSelect(item: DrugSearchResult) {
    if (selectedCuis.has(item.rxNormCui)) {
      return;
    }

    const parsed = parseRxNormConcept(item.displayName);

    onSelectMedication({
      name: item.displayName,
      genericName: item.genericName,
      classification: "RxNorm Clinical Drug",
      rxNormCui: item.rxNormCui,
      dosageForm: item.dosageForm || parsed.dosageForm,
      dosageFormCategory: item.dosageFormCategory || parsed.dosageFormCategory,
      route: item.route || parsed.route,
      strength: item.strength || parsed.strength,
    });

    setQuery("");
    setResults([]);
    setSearchError(null);
    setIsOpen(false);
  }

  function handleClear() {
    setQuery("");
    setResults([]);
    setSearchError(null);
    setIsOpen(false);
  }

  return (
    <div ref={containerRef} className="relative w-full">
      {/* Label */}
      <label
        htmlFor="medication-search-input"
        className="mb-2 block text-xs font-bold uppercase tracking-wider text-[var(--egise-text)]"
      >
        Search medications
      </label>

      {/* Search Input */}
      <div className="relative">
        {/* Search Icon */}
        <div className="pointer-events-none absolute inset-y-0 left-0 flex items-center pl-4 text-[var(--egise-text-muted)]">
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
              d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z"
            />
          </svg>
        </div>

        <input
          id="medication-search-input"
          type="text"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setIsOpen(true);
          }}
          onFocus={() => {
            if (results.length > 0 || query.trim().length > 0) {
              setIsOpen(true);
            }
          }}
          placeholder="e.g. Warfarin, Aspirin, Lisinopril, Metformin..."
          autoComplete="off"
          className="w-full rounded-xl border border-[var(--egise-border-strong)] bg-[var(--egise-background)] py-3.5 pl-11 pr-12 text-sm text-[var(--egise-text)] shadow-sm outline-none transition placeholder:text-[var(--egise-text-muted)] focus:border-[var(--egise-primary)] focus:ring-2 focus:ring-[var(--egise-primary)]/15 dark:bg-slate-950/40"
        />

        {/* Clear or Spinner */}
        <div className="absolute inset-y-0 right-0 flex items-center pr-3.5">
          {isSearching ? (
            <div className="h-4 w-4 animate-spin rounded-full border-2 border-[var(--egise-primary)] border-t-transparent" />
          ) : query ? (
            <button
              type="button"
              onClick={handleClear}
              className="rounded-md p-1 text-[var(--egise-text-muted)] transition hover:bg-[var(--egise-card-hover)] hover:text-[var(--egise-text)]"
              aria-label="Clear search input"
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
                  d="M6 18L18 6M6 6l12 12"
                />
              </svg>
            </button>
          ) : null}
        </div>
      </div>

      {/* Error notification */}
      {searchError && (
        <div className="mt-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700 dark:border-rose-900/60 dark:bg-rose-950/30 dark:text-rose-200">
          {searchError}
        </div>
      )}

      {/* Results Dropdown */}
      {isOpen &&
        query.trim() !== "" &&
        !isSearching &&
        !searchError && (
          <div className="absolute z-30 mt-2 max-h-80 w-full overflow-y-auto rounded-2xl border border-[var(--egise-border)] bg-[var(--egise-card)] shadow-xl">
            {results.length > 0 ? (
              <div className="space-y-1 p-2">
                <div className="px-3 py-1.5 text-[11px] font-semibold uppercase tracking-wider text-[var(--egise-text-muted)]">
                  Medication Matches ({results.length})
                </div>

                {results.map((drug) => {
                  const isSelected = selectedCuis.has(drug.rxNormCui);

                  return (
                    <button
                      key={drug.rxNormCui}
                      type="button"
                      onClick={() => handleSelect(drug)}
                      disabled={isSelected}
                      className={`flex w-full items-center justify-between rounded-xl px-3.5 py-3 text-left transition ${
                        isSelected
                          ? "cursor-not-allowed bg-[var(--egise-card-hover)] opacity-60"
                          : "hover:bg-[var(--egise-card-hover)] hover:ring-1 hover:ring-[var(--egise-primary)]/25"
                      }`}
                    >
                      <div className="flex min-w-0 items-center gap-3 pr-3">
                        <DosageFormVisual
                          category={drug.dosageFormCategory}
                          dosageForm={drug.dosageForm}
                          size="sm"
                        />

                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span className="truncate text-sm font-semibold text-[var(--egise-text)]">
                              {drug.displayName}
                            </span>

                            {isSelected && (
                              <span className="rounded-md bg-[var(--egise-primary-soft)] px-1.5 py-0.5 text-[10px] font-bold text-[var(--egise-primary)] ring-1 ring-[var(--egise-primary)]/20">
                                Added
                              </span>
                            )}
                          </div>

                          {drug.genericName && (
                            <p className="mt-0.5 text-xs text-[var(--egise-text-secondary)]">
                              Generic: {drug.genericName}
                            </p>
                          )}
                        </div>
                      </div>

                      <div className="shrink-0 text-right">
                        <span className="rounded-md border border-[var(--egise-border)] bg-[var(--egise-background)] px-2 py-0.5 font-mono text-[11px] text-[var(--egise-primary)]">
                          CUI: {drug.rxNormCui}
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>
            ) : (
              <div className="p-6 text-center text-xs text-[var(--egise-text-secondary)]">
                <svg
                  className="mx-auto mb-2 h-6 w-6 text-[var(--egise-text-muted)]"
                  fill="none"
                  viewBox="0 0 24 24"
                  stroke="currentColor"
                >
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeWidth={1.5}
                    d="M9.172 16.172a4 4 0 015.656 0M9 10h.01M15 10h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z"
                  />
                </svg>

                No matching medications found for &ldquo;{query}&rdquo;.
              </div>
            )}
          </div>
        )}
    </div>
  );
}