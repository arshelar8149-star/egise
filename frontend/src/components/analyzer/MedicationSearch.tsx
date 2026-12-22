import { useEffect, useRef, useState } from "react";
import { searchDrugs } from "../../api/client";
import DosageFormVisual from "../common/DosageFormVisual";
import { parseRxNormConcept } from "../../lib/rxNormParser";
import {
  getBrandDisplayState,
  getCleanGenericProductName,
  getMedicationSelectionKey,
} from "../../lib/utils";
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
  const [highlightedIndex, setHighlightedIndex] = useState<number>(-1);

  const containerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listboxRef = useRef<HTMLDivElement>(null);
  const selectedKeys = new Set(
    selectedMedications.map((m) => getMedicationSelectionKey(m)),
  );

  // Reset highlighted option when results change or dropdown closes
  useEffect(() => {
    setHighlightedIndex(-1);
  }, [results, isOpen]);

  // Keep highlighted option visible within scrollable listbox
  useEffect(() => {
    if (highlightedIndex >= 0 && listboxRef.current) {
      const activeEl = listboxRef.current.querySelector(
        `[data-index="${highlightedIndex}"]`
      ) as HTMLElement | null;
      if (activeEl) {
        activeEl.scrollIntoView({ block: "nearest" });
      }
    }
  }, [highlightedIndex]);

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
        if (abortController.signal.aborted) {
          return;
        }

        setResults(data);
        setIsOpen(true);
      } catch (err: unknown) {
        if (
          abortController.signal.aborted ||
          (err instanceof DOMException && err.name === "AbortError") ||
          (err instanceof Error && err.name === "AbortError")
        ) {
          return;
        }

        setSearchError(
          "Medication search temporarily unavailable. Please try again.",
        );
        setResults([]);
        setIsOpen(true);
      } finally {
        if (!abortController.signal.aborted) {
          setIsSearching(false);
        }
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
        setHighlightedIndex(-1);
      }
    }

    document.addEventListener("mousedown", handleClickOutside);

    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
    };
  }, []);

  function handleSelect(item: DrugSearchResult) {
    const selectionKey = getMedicationSelectionKey(item);
    if (selectedKeys.has(selectionKey)) {
      return;
    }

    const cleanGenericProductName = getCleanGenericProductName(item.displayName);
    const parsed = parseRxNormConcept(cleanGenericProductName);
    const brandState = getBrandDisplayState(item);
    const resolvedStrength =
      parsed.ingredients && parsed.ingredients.length > 1 && parsed.strength
        ? parsed.strength
        : item.strength || parsed.strength;

    onSelectMedication({
      name: cleanGenericProductName,
      genericName: item.genericName,
      classification:
        item.conceptType === "SBD" || brandState.isIdentified
          ? "RxNorm Branded Drug"
          : "RxNorm Clinical Drug",
      rxNormCui: item.rxNormCui,
      rxAui: item.rxAui,
      canonicalRxNormCui: item.canonicalRxNormCui,
      identifierNamespace: item.identifierNamespace,
      identifierSource: item.identifierSource ?? "rxnorm_catalog",
      conceptType: item.conceptType ?? (brandState.isIdentified ? "SBD" : "SCD"),
      selectedBrand: brandState.brandName,
      brandNames: item.brandNames,
      sbdRxNormCui: item.sbdRxNormCui,
      sbdRxAui: item.sbdRxAui,
      scdRxNormCui: item.scdRxNormCui,
      scdStorageRxNormCui: item.scdStorageRxNormCui,
      selectionKey,
      dosageForm: item.dosageForm || parsed.dosageForm,
      dosageFormCategory: item.dosageFormCategory || parsed.dosageFormCategory,
      route: item.route || parsed.route,
      strength: resolvedStrength,
    });

    setQuery("");
    setResults([]);
    setSearchError(null);
    setIsOpen(false);
    setHighlightedIndex(-1);
  }

  function handleClear() {
    setQuery("");
    setResults([]);
    setSearchError(null);
    setIsOpen(false);
    setHighlightedIndex(-1);
    inputRef.current?.focus();
  }

  function handleKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (isOpen && results.length > 0) {
      switch (e.key) {
        case "ArrowDown": {
          e.preventDefault();
          setHighlightedIndex((prev) =>
            prev < results.length - 1 ? prev + 1 : 0
          );
          break;
        }
        case "ArrowUp": {
          e.preventDefault();
          setHighlightedIndex((prev) =>
            prev > 0 ? prev - 1 : results.length - 1
          );
          break;
        }
        case "Home": {
          e.preventDefault();
          setHighlightedIndex(0);
          break;
        }
        case "End": {
          e.preventDefault();
          setHighlightedIndex(results.length - 1);
          break;
        }
        case "Enter": {
          if (highlightedIndex >= 0 && highlightedIndex < results.length) {
            e.preventDefault();
            handleSelect(results[highlightedIndex]);
          }
          break;
        }
        case "Escape": {
          e.preventDefault();
          setIsOpen(false);
          setHighlightedIndex(-1);
          break;
        }
        case "Tab": {
          setIsOpen(false);
          setHighlightedIndex(-1);
          break;
        }
        default:
          break;
      }
      return;
    }

    if (!isOpen && results.length > 0 && e.key === "ArrowDown") {
      e.preventDefault();
      setIsOpen(true);
      setHighlightedIndex(0);
      return;
    }

    if (isOpen && e.key === "Escape") {
      e.preventDefault();
      setIsOpen(false);
      setHighlightedIndex(-1);
      return;
    }
  }

  const isDropdownVisible =
    isOpen && query.trim() !== "" && !isSearching && !searchError;
  const isListboxVisible = isDropdownVisible && results.length > 0;
  const activeOptionId =
    isListboxVisible && highlightedIndex >= 0 && results[highlightedIndex]
      ? `medication-option-${encodeURIComponent(getMedicationSelectionKey(results[highlightedIndex]))}`
      : undefined;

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
          ref={inputRef}
          id="medication-search-input"
          type="text"
          role="combobox"
          aria-expanded={isListboxVisible}
          aria-controls={
            isListboxVisible ? "medication-search-listbox" : undefined
          }
          aria-autocomplete="list"
          aria-activedescendant={activeOptionId}
          aria-label="Search medications"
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
          onKeyDown={handleKeyDown}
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

      {/* Listbox Dropdown when matches exist — header kept outside role="listbox" so options are direct owned children */}
      {isListboxVisible && (
        <div className="absolute z-30 mt-2 w-full overflow-hidden rounded-2xl border border-[var(--egise-border)] bg-[var(--egise-card)] shadow-xl">
          <div className="border-b border-[var(--egise-border)] px-5 py-2 text-xs font-semibold uppercase tracking-wider text-[var(--egise-text-muted)]">
            Medication Matches ({results.length})
          </div>
          <div className="sr-only" role="status" aria-live="polite">
            {results.length} matching {results.length === 1 ? "medication" : "medications"} available. Use up and down arrow keys to navigate and Enter to select.
          </div>
          <div
            ref={listboxRef}
            id="medication-search-listbox"
            role="listbox"
            aria-label="Medication search results"
            className="max-h-80 space-y-1 overflow-y-auto p-2"
          >
            {results.map((drug, index) => {
              const selectionKey = getMedicationSelectionKey(drug);
              const isSelected = selectedKeys.has(selectionKey);
              const isHighlighted = highlightedIndex === index;
              const brandState = getBrandDisplayState(drug);
              const genericProductName = getCleanGenericProductName(drug.displayName);
              const extraBrands =
                !brandState.isIdentified &&
                Array.isArray(drug.brandNames) &&
                drug.brandNames.length > 0
                  ? drug.brandNames.slice(0, 3)
                  : [];
              const optionLabel = brandState.isIdentified
                ? `${brandState.label}, ${genericProductName}`
                : extraBrands.length > 0
                  ? `Generic, ${genericProductName}, associated brands ${extraBrands.join(", ")}`
                  : genericProductName;

              return (
                <div
                  key={selectionKey}
                  id={`medication-option-${encodeURIComponent(selectionKey)}`}
                  role="option"
                  aria-selected={isHighlighted}
                  aria-disabled={isSelected}
                  aria-label={optionLabel}
                  data-index={index}
                  onClick={() => handleSelect(drug)}
                  onMouseEnter={() => setHighlightedIndex(index)}
                  className={`flex w-full cursor-pointer flex-col gap-2 rounded-xl p-3 text-left transition sm:flex-row sm:items-center sm:justify-between sm:px-3.5 sm:py-3 ${
                    isSelected
                      ? "cursor-not-allowed bg-[var(--egise-card-hover)] opacity-60"
                      : isHighlighted
                        ? "bg-[var(--egise-card-hover)] ring-2 ring-[var(--egise-primary)]/40"
                        : "hover:bg-[var(--egise-card-hover)] hover:ring-1 hover:ring-[var(--egise-primary)]/25"
                  }`}
                >
                  <div className="flex min-w-0 items-start gap-3 sm:items-center">
                    <div className="mt-0.5 shrink-0 sm:mt-0">
                      <DosageFormVisual
                        category={drug.dosageFormCategory}
                        dosageForm={drug.dosageForm}
                        size="sm"
                      />
                    </div>

                    <div className="min-w-0 flex-1">
                      <div className="mb-1 flex flex-wrap items-center gap-1.5">
                        {brandState.isIdentified ? (
                          <span className="inline-flex items-center rounded-md border border-[var(--egise-primary)]/25 bg-[var(--egise-primary-soft)] px-2 py-0.5 text-[11px] font-bold text-[var(--egise-primary)]">
                            Brand: {brandState.label}
                          </span>
                        ) : extraBrands.length > 0 ? (
                          <span className="inline-flex items-center rounded-md border border-[var(--egise-border)] bg-[var(--egise-background)] px-2 py-0.5 text-[11px] font-medium text-[var(--egise-text-secondary)]">
                            Generic (SCD)
                          </span>
                        ) : (
                          <span className="inline-flex items-center rounded-md border border-[var(--egise-border)] bg-[var(--egise-background)] px-2 py-0.5 text-[11px] font-medium text-[var(--egise-text-muted)]">
                            {brandState.label}
                          </span>
                        )}

                        {drug.conceptType === "SBD" && (
                          <span className="inline-flex items-center rounded border border-sky-200 bg-sky-50 px-1.5 py-0.5 text-[10px] font-semibold text-sky-800 dark:border-sky-900/60 dark:bg-sky-950/30 dark:text-sky-300">
                            Branded Product
                          </span>
                        )}

                        {isSelected && (
                          <span className="shrink-0 rounded-md bg-[var(--egise-primary-soft)] px-2 py-0.5 text-xs font-semibold text-[var(--egise-primary)] ring-1 ring-[var(--egise-primary)]/20">
                            Added
                          </span>
                        )}
                      </div>

                      <div className="text-sm font-semibold text-[var(--egise-text)] break-words">
                        {genericProductName}
                      </div>

                      {drug.genericName && (
                        <p className="mt-0.5 text-xs text-[var(--egise-text-secondary)] break-words">
                          Active ingredient(s): {drug.genericName}
                        </p>
                      )}

                      {extraBrands.length > 0 && (
                        <p className="mt-0.5 text-[11px] text-[var(--egise-text-muted)] break-words">
                          Associated brands: {extraBrands.join(", ")}
                          {drug.brandNames && drug.brandNames.length > 3
                            ? ` (+${drug.brandNames.length - 3} more)`
                            : ""}
                        </p>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center justify-end pl-10 sm:pl-0 sm:shrink-0 sm:text-right">
                    <span className="rounded-md border border-[var(--egise-border)] bg-[var(--egise-background)] px-2 py-0.5 font-mono text-xs text-[var(--egise-primary)]">
                      {drug.conceptType === "SBD" ? "SBD" : "CUI"}: {drug.rxNormCui}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Accessible Status Feedback when no matches exist */}
      {isDropdownVisible && results.length === 0 && (
        <div
          id="medication-search-no-results"
          role="status"
          aria-live="polite"
          className="absolute z-30 mt-2 w-full rounded-2xl border border-[var(--egise-border)] bg-[var(--egise-card)] p-6 text-center text-xs text-[var(--egise-text-secondary)] shadow-xl"
        >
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
  );
}