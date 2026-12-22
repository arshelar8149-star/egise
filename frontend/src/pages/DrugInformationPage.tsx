import { useEffect, useRef, useState } from "react";

import {
  getDrugInformation,
  searchDrugs,
  type DrugClassificationItem,
  type DrugEvidenceSection,
  type DrugInformation,
} from "../api/client";
import DosageFormVisual from "../components/common/DosageFormVisual";
import { parseRxNormConcept } from "../lib/rxNormParser";
import { getMedicationSelectionKey, safeHttpUrl } from "../lib/utils";
import type { DrugSearchResult } from "../types";

type DrugInformationPageProps = {
  initialRxNormCui?: string;
};

const NOT_AVAILABLE = "Information not available";

export default function DrugInformationPage({
  initialRxNormCui,
}: DrugInformationPageProps) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<DrugSearchResult[]>([]);
  const [selectedDrug, setSelectedDrug] = useState<DrugInformation | null>(
    null,
  );
  const [loadingSearch, setLoadingSearch] = useState(false);
  const [loadingDetails, setLoadingDetails] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [searchStarted, setSearchStarted] = useState(false);

  const searchControllerRef = useRef<AbortController | null>(null);
  const searchRequestIdRef = useRef(0);
  const detailControllerRef = useRef<AbortController | null>(null);
  const detailRequestIdRef = useRef(0);

  useEffect(() => {
    return () => {
      searchControllerRef.current?.abort();
      detailControllerRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    const params =
      typeof window !== "undefined"
        ? new URLSearchParams(window.location.search)
        : null;
    const cuiToLoad = initialRxNormCui || params?.get("cui") || undefined;

    if (!cuiToLoad) {
      return;
    }

    const nsParam = params?.get("namespace");
    const namespace: DrugSearchResult["identifierNamespace"] | undefined =
      nsParam === "rxcui" || nsParam === "rxaui" ? nsParam : undefined;
    const sourceParam = params?.get("source");
    const source: DrugSearchResult["identifierSource"] | undefined =
      sourceParam === "rxnorm_cui_explicit" ||
      sourceParam === "rxnorm_aui_explicit" ||
      sourceParam === "history_record" ||
      sourceParam === "url_param"
        ? sourceParam
        : undefined;
    const nameParam = params?.get("name")?.trim() || undefined;

    void loadDrugInformation(cuiToLoad, {
      namespace,
      source,
      name: nameParam,
    });

    return () => {
      detailControllerRef.current?.abort();
    };
  }, [initialRxNormCui]);

  function isAbortError(value: unknown): boolean {
    return (
      (value instanceof DOMException && value.name === "AbortError") ||
      (value instanceof Error && value.name === "AbortError")
    );
  }

  async function loadDrugInformation(
    rxNormCui: string,
    provenance?: {
      namespace?: DrugSearchResult["identifierNamespace"];
      source?: DrugSearchResult["identifierSource"];
      name?: string;
    },
  ) {
    detailControllerRef.current?.abort();
    const controller = new AbortController();
    detailControllerRef.current = controller;
    const requestId = ++detailRequestIdRef.current;

    try {
      setLoadingDetails(true);
      setError(null);

      const information = await getDrugInformation(rxNormCui, {
        ...provenance,
        signal: controller.signal,
      });

      if (controller.signal.aborted || requestId !== detailRequestIdRef.current) {
        return;
      }

      setSelectedDrug(information);
      setQuery(information.displayName);
      setResults([]);

      if (typeof window !== "undefined" && window.history) {
        const currentSearch = new URLSearchParams(window.location.search);
        currentSearch.set("cui", rxNormCui);
        const resolvedNs =
          provenance?.namespace === "rxcui" || provenance?.namespace === "rxaui"
            ? provenance.namespace
            : information.identifierNamespace === "rxcui" ||
                information.identifierNamespace === "rxaui"
              ? information.identifierNamespace
              : undefined;
        if (resolvedNs) {
          currentSearch.set("namespace", resolvedNs);
        } else {
          currentSearch.delete("namespace");
        }
        if (provenance?.source) {
          currentSearch.set("source", provenance.source);
        } else {
          currentSearch.delete("source");
        }
        const resolvedName = provenance?.name?.trim() || information.displayName?.trim();
        if (resolvedName) {
          currentSearch.set("name", resolvedName);
        } else {
          currentSearch.delete("name");
        }
        window.history.replaceState(
          window.history.state,
          "",
          `${window.location.pathname}?${currentSearch.toString()}`,
        );
      }
    } catch (loadError: unknown) {
      if (
        controller.signal.aborted ||
        requestId !== detailRequestIdRef.current ||
        isAbortError(loadError)
      ) {
        return;
      }

      setSelectedDrug(null);

      if (loadError instanceof Error) {
        setError(loadError.message);
      } else {
        setError("Detailed information is not currently available for this medication in the indexed AEGIS data.");
      }
    } finally {
      if (!controller.signal.aborted && requestId === detailRequestIdRef.current) {
        detailControllerRef.current = null;
        setLoadingDetails(false);
      }
    }
  }

  async function handleSearch(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();

    const trimmed = query.trim();

    if (!trimmed) {
      searchControllerRef.current?.abort();
      detailControllerRef.current?.abort();
      setLoadingSearch(false);
      setLoadingDetails(false);
      setResults([]);
      setSelectedDrug(null);
      setSearchStarted(false);
      setError(null);
      return;
    }

    detailControllerRef.current?.abort();
    detailRequestIdRef.current++;
    setLoadingDetails(false);

    searchControllerRef.current?.abort();

    const controller = new AbortController();
    searchControllerRef.current = controller;
    const requestId = ++searchRequestIdRef.current;

    try {
      setLoadingSearch(true);
      setSearchStarted(true);
      setError(null);
      setSelectedDrug(null);

      const medications = await searchDrugs(trimmed, controller.signal);

      if (controller.signal.aborted || requestId !== searchRequestIdRef.current) {
        return;
      }

      setResults(medications);
    } catch (searchError: unknown) {
      if (
        controller.signal.aborted ||
        requestId !== searchRequestIdRef.current ||
        isAbortError(searchError)
      ) {
        return;
      }

      if (searchError instanceof Error) {
        setError(searchError.message);
      } else {
        setError("Unable to search medications.");
      }

      setResults([]);
    } finally {
      if (!controller.signal.aborted && requestId === searchRequestIdRef.current) {
        searchControllerRef.current = null;
        setLoadingSearch(false);
      }
    }
  }

  function handleSelectDrug(drug: DrugSearchResult) {
    void loadDrugInformation(drug.rxNormCui, {
      namespace: drug.identifierNamespace,
      source: drug.identifierSource ?? "rxnorm_catalog",
      name: drug.displayName,
    });
  }

  function formatDate(value?: string) {
    if (!value) {
      return NOT_AVAILABLE;
    }

    const date = new Date(value);

    if (Number.isNaN(date.getTime())) {
      return value;
    }

    return new Intl.DateTimeFormat("en", {
      year: "numeric",
      month: "short",
      day: "numeric",
    }).format(date);
  }

  const sourceMetadata = selectedDrug?.sourceMetadata ?? [];
  const sourceIdentifiers = selectedDrug?.sourceIdentifiers ?? [];

  return (
    <section className="space-y-6 text-[var(--egise-text)]">
      {/* Header */}
      <div>
        <p className="text-sm font-semibold text-[var(--egise-primary)]">
          Medication reference
        </p>

        <h1 className="mt-1 text-3xl font-bold tracking-tight text-[var(--egise-text)]">
          Drug Information
        </h1>

        <p className="mt-2 max-w-3xl text-sm leading-6 text-[var(--egise-text-secondary)]">
          Search for a medication to view its identifiers, available
          information, and evidence sources.
        </p>
      </div>

      {/* Search */}
      <div className="rounded-xl border border-[var(--egise-border)] bg-[var(--egise-card)] p-5 shadow-sm">
        <form onSubmit={handleSearch}>
          <label
            htmlFor="drug-information-search"
            className="block text-sm font-semibold text-[var(--egise-text)]"
          >
            Search medication
          </label>

          <div className="mt-2 flex flex-col gap-3 sm:flex-row">
            <input
              id="drug-information-search"
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Enter a medication name"
              className="min-w-0 flex-1 rounded-xl border border-[var(--egise-border-strong)] bg-[var(--egise-background)] px-3.5 py-2.5 text-sm text-[var(--egise-text)] outline-none transition placeholder:text-[var(--egise-text-muted)] focus:border-[var(--egise-primary)] focus:ring-2 focus:ring-[var(--egise-primary-soft)]"
            />

            <button
              type="submit"
              disabled={loadingSearch}
              className="rounded-xl bg-[var(--egise-primary)] px-5 py-2.5 text-sm font-semibold text-white transition hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {loadingSearch ? "Searching..." : "Search"}
            </button>
          </div>
        </form>

        {/* Search results */}
        {searchStarted && results.length > 0 && !selectedDrug && (
          <div className="mt-5 border-t border-[var(--egise-border)] pt-4">
            <p className="mb-3 text-xs font-semibold uppercase tracking-wide text-[var(--egise-text-muted)]">
              Matching medications
            </p>

            <div className="divide-y divide-[var(--egise-border)] overflow-hidden rounded-lg border border-[var(--egise-border)]">
              {results.map((drug) => (
                <button
                  key={drug._id || getMedicationSelectionKey(drug)}
                  type="button"
                  onClick={() => handleSelectDrug(drug)}
                  className="flex w-full items-center justify-between gap-4 bg-[var(--egise-card)] px-4 py-3 text-left transition hover:bg-[var(--egise-card-hover)]"
                >
                  <div className="flex min-w-0 items-center gap-3">
                    <DosageFormVisual
                      category={drug.dosageFormCategory}
                      dosageForm={drug.dosageForm}
                      size="sm"
                    />

                    <div className="min-w-0">
                      <p className="truncate text-sm font-semibold text-[var(--egise-text)]">
                        {drug.displayName}
                      </p>

                      {drug.genericName && (
                        <p className="mt-0.5 text-xs text-[var(--egise-text-muted)]">
                          {drug.genericName}
                        </p>
                      )}
                    </div>
                  </div>

                  <span className="shrink-0 font-mono text-xs text-[var(--egise-text-muted)]">
                    {drug.rxNormCui}
                  </span>
                </button>
              ))}
            </div>
          </div>
        )}

        {error && selectedDrug && (
          <div className="mt-4 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-amber-200">
            {error}
          </div>
        )}
      </div>

      {/* Loading details */}
      {loadingDetails && (
        <div className="rounded-xl border border-[var(--egise-border)] bg-[var(--egise-card)] p-6 shadow-sm">
          <div className="animate-pulse space-y-4">
            <div className="h-5 w-48 rounded bg-[var(--egise-border)]" />
            <div className="h-4 w-72 rounded bg-[var(--egise-border)]" />

            <div className="grid gap-4 md:grid-cols-3">
              <div className="h-20 rounded bg-[var(--egise-border)]" />
              <div className="h-20 rounded bg-[var(--egise-border)]" />
              <div className="h-20 rounded bg-[var(--egise-border)]" />
            </div>
          </div>
        </div>
      )}

      {/* Drug details */}
      {selectedDrug && !loadingDetails && (() => {
        const parsed = parseRxNormConcept(selectedDrug.displayName);
        const dosageForm = selectedDrug.dosageForm || parsed.dosageForm;
        const dosageFormCategory =
          selectedDrug.dosageFormCategory || parsed.dosageFormCategory;
        const route = selectedDrug.route || parsed.route;
        const strength = selectedDrug.strength || parsed.strength;
        const classificationList: (string | DrugClassificationItem)[] =
          selectedDrug.classifications && selectedDrug.classifications.length > 0
            ? selectedDrug.classifications
            : selectedDrug.classification
              ? Array.isArray(selectedDrug.classification)
                ? selectedDrug.classification
                : [selectedDrug.classification]
              : [];
        const sideEffectsList: (string | DrugEvidenceSection)[] =
          selectedDrug.sideEffects ?? [];
        const precautionsList: (string | DrugEvidenceSection)[] =
          selectedDrug.precautions ?? [];
        const contraindicationsList: (string | DrugEvidenceSection)[] =
          selectedDrug.contraindications ?? [];
        const matchSummary = selectedDrug.dailyMedMatchSummary;
        const excludedLabelCount =
          matchSummary?.excludedIncompatibleLabelCount ?? 0;

        return (
          <div className="space-y-5">
            {/* Overview */}
            <div className="overflow-hidden rounded-xl border border-[var(--egise-border)] bg-[var(--egise-card)] shadow-sm">
              <div className="border-b border-[var(--egise-border)] px-5 py-4">
                <p className="text-xs font-semibold uppercase tracking-wide text-[var(--egise-primary)]">
                  Overview
                </p>

                <h2 className="mt-1 text-xl font-bold text-[var(--egise-text)]">
                  {selectedDrug.displayName}
                </h2>

                {selectedDrug.genericName && (
                  <p className="mt-1 text-sm text-[var(--egise-text-secondary)]">
                    Generic name: {selectedDrug.genericName}
                  </p>
                )}
              </div>

              <div className="grid gap-px bg-[var(--egise-border)] sm:grid-cols-2 lg:grid-cols-3">
                <InformationCell
                  label="RxNorm CUI"
                  value={selectedDrug.rxNormCui ?? NOT_AVAILABLE}
                  mono
                />

                <InformationCell
                  label="Record status"
                  value={
                    typeof selectedDrug.isActive === "boolean"
                      ? selectedDrug.isActive
                        ? "Active"
                        : "Inactive"
                      : NOT_AVAILABLE
                  }
                />

                <InformationCell
                  label="Generic name"
                  value={selectedDrug.genericName ?? NOT_AVAILABLE}
                />

                {selectedDrug.activeIngredients && selectedDrug.activeIngredients.length > 0 && (
                  <InformationCell
                    label="Active Ingredients"
                    value={selectedDrug.activeIngredients.map((i) => i.ingredientName).join(", ")}
                  />
                )}
              </div>
            </div>

            {/* Formulation & Administration */}
            <div className="overflow-hidden rounded-xl border border-[var(--egise-border)] bg-[var(--egise-card)] shadow-sm">
              <div className="border-b border-[var(--egise-border)] px-5 py-4">
                <p className="text-xs font-semibold uppercase tracking-wide text-[var(--egise-primary)]">
                  Formulation & Route
                </p>

                <h3 className="mt-1 text-base font-bold text-[var(--egise-text)]">
                  Dosage Form & Administration
                </h3>
              </div>

              <div className="grid gap-px bg-[var(--egise-border)] sm:grid-cols-3">
                {/* Dosage Form */}
                <div className="bg-[var(--egise-card)] px-5 py-4">
                  <p className="text-xs font-semibold uppercase tracking-wide text-[var(--egise-text-muted)]">
                    Dosage Form
                  </p>

                  <div className="mt-2 flex items-center gap-3">
                    <DosageFormVisual
                      category={dosageFormCategory}
                      dosageForm={dosageForm}
                      size="md"
                      accessibleLabel={`${dosageForm || "Medication"} dosage form`}
                    />

                    <div>
                      <p className="text-sm font-bold text-[var(--egise-text)]">
                        {dosageForm || "Dosage form not established"}
                      </p>
                      <p className="text-xs text-[var(--egise-text-muted)]">
                        {parsed.rawDoseForm || "Formulation not established"}
                      </p>
                    </div>
                  </div>
                </div>

                {/* Route */}
                <InformationCell
                  label="Route"
                  value={route || "Route not established"}
                />

                {/* Strength */}
                <InformationCell
                  label="Strength"
                  value={strength || "Strength not established"}
                  mono={Boolean(strength)}
                />
              </div>
            </div>

            {/* 1. Drug Classification */}
            <DrugClassificationSection
              key={selectedDrug.rxNormCui || selectedDrug.displayName}
              classificationList={classificationList}
              activeIngredients={selectedDrug.activeIngredients}
              attribution={selectedDrug.classificationAttribution}
            />

            {/* 2. Side Effects */}
            <div className="rounded-xl border border-[var(--egise-border)] bg-[var(--egise-card)] p-5 shadow-sm">
              <SectionHeading title="Side Effects" />

              {sideEffectsList.length > 0 ? (
                <div className="mt-3 space-y-3">
                  {sideEffectsList.map((effect, idx) =>
                    typeof effect === "string" ? (
                      <span
                        key={effect}
                        className="inline-block rounded-lg border border-[var(--egise-border)] bg-[var(--egise-background)] px-2.5 py-1.5 text-xs font-medium text-[var(--egise-text-secondary)]"
                      >
                        {effect}
                      </span>
                    ) : (
                      <EvidenceSectionCard
                        key={`${effect.setId || ""}-${effect.title}-${idx}`}
                        section={effect}
                      />
                    ),
                  )}
                </div>
              ) : (
                <div className="mt-3 rounded-lg border border-[var(--egise-border)] bg-[var(--egise-background)] p-4">
                  <p className="text-sm font-semibold text-[var(--egise-text)]">
                    Side Effects Information Not Available
                  </p>

                  <p className="mt-1 text-xs leading-5 text-[var(--egise-text-secondary)]">
                    Side effects information is not available in the indexed data.
                  </p>

                  {excludedLabelCount > 0 && (
                    <p className="mt-2 text-xs leading-5 text-amber-700 dark:text-amber-300">
                      {excludedLabelCount} DailyMed label(s) for a different route of administration were excluded to avoid mixing unrelated formulations.
                    </p>
                  )}

                  <p className="mt-2 text-xs leading-5 text-[var(--egise-text-muted)]">
                    Absence of indexed side effect listings does not imply that this medication is free of adverse effects. Always consult official drug labeling or a licensed healthcare provider.
                  </p>
                </div>
              )}
            </div>

            {/* 3. Precautions */}
            <div className="rounded-xl border border-[var(--egise-border)] bg-[var(--egise-card)] p-5 shadow-sm">
              <SectionHeading title="Precautions" />

              {precautionsList.length > 0 ? (
                <div className="mt-3 space-y-3">
                  {precautionsList.map((precaution, idx) =>
                    typeof precaution === "string" ? (
                      <div
                        key={idx}
                        className="rounded-lg border border-[var(--egise-border)] bg-[var(--egise-background)] p-3 text-xs leading-5 text-[var(--egise-text-secondary)]"
                      >
                        {precaution}
                      </div>
                    ) : (
                      <EvidenceSectionCard
                        key={`${precaution.setId || ""}-${precaution.title}-${idx}`}
                        section={precaution}
                        variant={precaution.isBoxedWarning ? "boxed" : "standard"}
                      />
                    ),
                  )}
                </div>
              ) : (
                <div className="mt-3 rounded-lg border border-[var(--egise-border)] bg-[var(--egise-background)] p-4">
                  <p className="text-sm font-semibold text-[var(--egise-text)]">
                    Precautions Not Available
                  </p>

                  <p className="mt-1 text-xs leading-5 text-[var(--egise-text-secondary)]">
                    Precautions and warnings are not available in the indexed data.
                  </p>

                  {excludedLabelCount > 0 && (
                    <p className="mt-2 text-xs leading-5 text-amber-700 dark:text-amber-300">
                      {excludedLabelCount} DailyMed label(s) for a different route of administration were excluded to avoid mixing unrelated formulations.
                    </p>
                  )}

                  <p className="mt-2 text-xs leading-5 text-[var(--egise-text-muted)]">
                    Absence of precautions in this reference does not indicate that the medication has no warnings, contraindications, or required clinical monitoring.
                  </p>
                </div>
              )}
            </div>

            {/* 4. Contraindications */}
            <div className="rounded-xl border border-[var(--egise-border)] bg-[var(--egise-card)] p-5 shadow-sm">
              <SectionHeading title="Contraindications" />

              {contraindicationsList.length > 0 ? (
                <div className="mt-3 space-y-3">
                  {contraindicationsList.map((item, idx) =>
                    typeof item === "string" ? (
                      <div
                        key={idx}
                        className="rounded-lg border border-[var(--egise-border)] bg-[var(--egise-background)] p-3 text-xs leading-5 text-[var(--egise-text-secondary)]"
                      >
                        {item}
                      </div>
                    ) : (
                      <EvidenceSectionCard
                        key={`${item.setId || ""}-${item.title}-${idx}`}
                        section={item}
                        variant="contraindication"
                      />
                    ),
                  )}
                </div>
              ) : (
                <div className="mt-3 rounded-lg border border-[var(--egise-border)] bg-[var(--egise-background)] p-4">
                  <p className="text-sm font-semibold text-[var(--egise-text)]">
                    Contraindications Not Available
                  </p>

                  <p className="mt-1 text-xs leading-5 text-[var(--egise-text-secondary)]">
                    Contraindications (DailyMed Section 4) are not available in the matched source labeling for this medication.
                  </p>

                  {excludedLabelCount > 0 && (
                    <p className="mt-2 text-xs leading-5 text-amber-700 dark:text-amber-300">
                      {excludedLabelCount} DailyMed label(s) for a different route of administration were excluded to avoid mixing unrelated formulations.
                    </p>
                  )}

                  <p className="mt-2 text-xs leading-5 text-[var(--egise-text-muted)]">
                    Absence of contraindications in this reference does not indicate that this medication has no contraindications or is safe for every patient. Always consult official drug labeling or a licensed healthcare provider.
                  </p>
                </div>
              )}
            </div>

            {/* Related interactions */}
            <div className="rounded-xl border border-[var(--egise-border)] bg-[var(--egise-card)] p-5 shadow-sm">
              <SectionHeading title="Related Interactions" />

              <div className="mt-3 rounded-lg border border-[var(--egise-border)] bg-[var(--egise-background)] p-4">
                <p className="text-sm font-semibold text-[var(--egise-text)]">
                  Pair-Specific Evaluation Required
                </p>

                <p className="mt-1 text-xs leading-5 text-[var(--egise-text-secondary)]">
                  Related DDInter and TWOSIDES evidence is evaluated during
                  polypharmacy analysis for paired medications. This medication
                  reference view does not evaluate interactions without a
                  selected medication pair.
                </p>

                <p className="mt-2 text-xs leading-5 text-[var(--egise-text-muted)]">
                  Absence of interaction listings here does not indicate that this
                  medication has no interactions or is safe to co-administer with
                  other drugs.
                </p>
              </div>
            </div>

            {/* Evidence */}
            <div className="rounded-xl border border-[var(--egise-border)] bg-[var(--egise-card)] p-5 shadow-sm">
              <SectionHeading title="Evidence" />

              {sourceIdentifiers.length > 0 ? (
                <div className="mt-4 space-y-3">
                  {sourceIdentifiers.map((source, index) => (
                    <div
                      key={`${source.sourceName}-${source.identifier}-${index}`}
                      className="rounded-lg border border-[var(--egise-border)] bg-[var(--egise-background)] p-4"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <p className="text-sm font-semibold text-[var(--egise-text)]">
                          {source.sourceName}
                        </p>

                        <span className="font-mono text-xs text-[var(--egise-text-muted)]">
                          {source.identifier}
                        </span>
                      </div>

                      {source.sourceVersion && (
                        <p className="mt-1 text-xs text-[var(--egise-text-muted)]">
                          Version: {source.sourceVersion}
                        </p>
                      )}

                      {safeHttpUrl(source.sourceUrl) && (
                        <a
                          href={safeHttpUrl(source.sourceUrl)}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="mt-2 inline-block text-xs font-semibold text-[var(--egise-primary)] hover:underline"
                        >
                          View source
                        </a>
                      )}
                    </div>
                  ))}
                </div>
              ) : (
                <div className="mt-3 rounded-lg border border-[var(--egise-border)] bg-[var(--egise-background)] p-4">
                  <p className="text-sm font-semibold text-[var(--egise-text)]">
                    Source Evidence Not Available
                  </p>

                  <p className="mt-1 text-xs leading-5 text-[var(--egise-text-secondary)]">
                    No external repository identifiers (such as DailyMed, DDInter, or TWOSIDES) are currently indexed for this medication concept.
                  </p>

                  <p className="mt-2 text-xs leading-5 text-[var(--egise-text-muted)]">
                    This does not establish that no clinical evidence exists or that the medication is free of interaction risk.
                  </p>
                </div>
              )}
            </div>

            {/* Source metadata */}
            <div className="rounded-xl border border-[var(--egise-border)] bg-[var(--egise-card)] p-5 shadow-sm">
              <SectionHeading title="Source Metadata" />

              {sourceMetadata.length > 0 ? (
                <div className="mt-4 overflow-x-auto">
                  <table className="w-full table-auto text-left text-xs sm:text-sm">
                    <thead>
                      <tr className="border-b border-[var(--egise-border)]">
                        <th scope="col" className="px-2 py-2 font-semibold text-[var(--egise-text-secondary)] sm:px-3">
                          Source
                        </th>

                        <th scope="col" className="px-2 py-2 font-semibold text-[var(--egise-text-secondary)] sm:px-3">
                          Version
                        </th>

                        <th scope="col" className="px-2 py-2 font-semibold text-[var(--egise-text-secondary)] sm:px-3">
                          Retrieved
                        </th>
                      </tr>
                    </thead>

                    <tbody>
                      {sourceMetadata.map((source, index) => (
                        <tr
                          key={`${source.sourceName}-${source.retrievedAt}-${index}`}
                          className="border-b border-[var(--egise-border)] last:border-0"
                        >
                          <td className="px-2 py-2.5 align-top text-[var(--egise-text)] break-words sm:px-3 sm:py-3">
                            {source.sourceName}
                          </td>

                          <td className="px-2 py-2.5 align-top text-[var(--egise-text-secondary)] break-words sm:px-3 sm:py-3">
                            {source.sourceVersion ?? "Information not available"}
                          </td>

                          <td className="px-2 py-2.5 align-top text-[var(--egise-text-secondary)] whitespace-nowrap sm:px-3 sm:py-3">
                            {formatDate(source.retrievedAt)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <div className="mt-3 rounded-lg border border-[var(--egise-border)] bg-[var(--egise-background)] p-4">
                  <p className="text-sm font-semibold text-[var(--egise-text)]">
                    Metadata Not Available
                  </p>

                  <p className="mt-1 text-xs leading-5 text-[var(--egise-text-secondary)]">
                    Source ingestion metadata is not available for this medication record.
                  </p>
                </div>
              )}
            </div>
          </div>
        );
      })()}

      {/* Drug Not Found State */}
      {!selectedDrug && !loadingDetails && searchStarted && !loadingSearch && results.length === 0 && !error && (
        <div className="rounded-xl border border-[var(--egise-border)] bg-[var(--egise-card)] px-6 py-12 text-center shadow-sm">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-amber-50 text-amber-600 dark:bg-amber-950/30 dark:text-amber-400">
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
                d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z"
              />
            </svg>
          </div>

          <h2 className="mt-4 text-base font-semibold text-[var(--egise-text)]">
            Medication Not Found
          </h2>

          <p className="mx-auto mt-2 max-w-md text-sm leading-6 text-[var(--egise-text-secondary)]">
            No medication concept matching &ldquo;<span className="font-semibold text-[var(--egise-text)]">{query.trim()}</span>&rdquo; was found in the indexed AEGIS database.
          </p>

          <div className="mx-auto mt-4 max-w-lg rounded-lg border border-[var(--egise-border)] bg-[var(--egise-background)] p-3 text-xs leading-5 text-[var(--egise-text-muted)]">
            <strong className="font-semibold text-[var(--egise-text)]">Clinical Caution:</strong>{" "}
            Absence from indexed search results does not establish that the medication is safe, inactive, or free of interaction risk. Verify the medication spelling or consult clinical reference sources.
          </div>
        </div>
      )}

      {/* Detailed Information Unavailable / Error State */}
      {!selectedDrug && !loadingDetails && error && (
        <div className="rounded-xl border border-[var(--egise-border)] bg-[var(--egise-card)] px-6 py-12 text-center shadow-sm">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-[var(--egise-primary-soft)] text-[var(--egise-primary)]">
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
                d="M13 16h-1v-4h-1m1-4h.01M12 3a9 9 0 100 18 9 9 0 000-18z"
              />
            </svg>
          </div>

          <h2 className="mt-4 text-base font-semibold text-[var(--egise-text)]">
            Detailed Information Not Available
          </h2>

          <p className="mx-auto mt-2 max-w-md text-sm leading-6 text-[var(--egise-text-secondary)]">
            {error}
          </p>

          <div className="mx-auto mt-4 max-w-lg rounded-lg border border-[var(--egise-border)] bg-[var(--egise-background)] p-3 text-xs leading-5 text-[var(--egise-text-muted)]">
            <strong className="font-semibold text-[var(--egise-text)]">Clinical Caution:</strong>{" "}
            Unavailability of detailed drug records in AEGIS does not indicate that no interaction or clinical risk exists for this medication.
          </div>
        </div>
      )}

      {/* Initial Search Prompt */}
      {!selectedDrug && !loadingDetails && !searchStarted && !error && (
        <div className="rounded-xl border border-dashed border-[var(--egise-border-strong)] bg-[var(--egise-card)] px-6 py-12 text-center">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-[var(--egise-primary-soft)] text-[var(--egise-primary)]">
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
                d="M9 3h6m-7 0v4.172a2 2 0 01-.586 1.414l-3.5 3.5A2 2 0 005.328 15H18.672a2 2 0 001.414-2.914l-3.5-3.5A2 2 0 0116 7.172V3M8 18h8m-7 3h6"
              />
            </svg>
          </div>

          <h2 className="mt-4 text-lg font-semibold text-[var(--egise-text)]">
            Search for a medication
          </h2>

          <p className="mx-auto mt-2 max-w-md text-sm leading-6 text-[var(--egise-text-secondary)]">
            Search for a medication to view its identifiers, names, available
            information, and evidence sources.
          </p>
        </div>
      )}
    </section>
  );
}

function SectionHeading({ title }: { title: string }) {
  return (
    <h2 className="text-base font-bold text-[var(--egise-text)]">{title}</h2>
  );
}

function InformationCell({
  label,
  value,
  mono = false,
}: {
  label: string;
  value: string;
  mono?: boolean;
}) {
  return (
    <div className="bg-[var(--egise-card)] px-5 py-4">
      <p className="text-xs font-semibold uppercase tracking-wide text-[var(--egise-text-muted)]">
        {label}
      </p>

      <p
        className={`mt-1 break-words text-sm font-semibold text-[var(--egise-text)] ${
          mono ? "font-mono" : ""
        }`}
      >
        {value}
      </p>
    </div>
  );
}

function DrugClassificationSection({
  classificationList,
  activeIngredients,
  attribution,
}: {
  classificationList: (string | DrugClassificationItem)[];
  activeIngredients?: Array<{ rxNormCui: string; ingredientName: string }>;
  attribution?: string;
}) {
  const [expanded, setExpanded] = useState(false);

  if (classificationList.length === 0) {
    return (
      <div className="rounded-xl border border-[var(--egise-border)] bg-[var(--egise-card)] p-5 shadow-sm">
        <SectionHeading title="Drug Classification" />
        <div className="mt-3 rounded-lg border border-[var(--egise-border)] bg-[var(--egise-background)] p-4">
          <p className="text-sm font-semibold text-[var(--egise-text)]">
            Classification Not Available
          </p>

          <p className="mt-1 text-xs leading-5 text-[var(--egise-text-secondary)]">
            Classification information is not available in the indexed data.
          </p>

          <p className="mt-2 text-xs leading-5 text-[var(--egise-text-muted)]">
            Therapeutic classification has not been inferred from the medication name. This does not indicate that the drug lacks pharmacological action or interaction risk.
          </p>
        </div>
      </div>
    );
  }

  const structuredItems = classificationList.filter(
    (item): item is DrugClassificationItem => typeof item !== "string",
  );
  const distinctIngKeys = new Set(
    structuredItems.map((i) => i.ingredientRxNormCui || "").filter(Boolean),
  );
  const isCombination =
    (activeIngredients && activeIngredients.length > 1) ||
    distinctIngKeys.size > 1;

  const resolvedAttribution =
    attribution ||
    structuredItems.find((i) => i.attribution)?.attribution ||
    "This product uses publicly available data courtesy of the U.S. National Library of Medicine (NLM), National Institutes of Health, Department of Health and Human Services.";

  // Build ingredient groups when displaying combination products
  const ingredientGroups: Array<{
    key: string;
    ingredientName: string;
    ingredientRxNormCui?: string;
    items: (string | DrugClassificationItem)[];
  }> = [];

  if (isCombination && structuredItems.length === classificationList.length) {
    const grouped = new Map<string, DrugClassificationItem[]>();
    for (const item of structuredItems) {
      const k = item.ingredientRxNormCui || item.ingredientName || "other";
      const list = grouped.get(k) ?? [];
      list.push(item);
      grouped.set(k, list);
    }

    const seenKeys = new Set<string>();
    for (const ing of activeIngredients ?? []) {
      const k = ing.rxNormCui || ing.ingredientName;
      seenKeys.add(k);
      ingredientGroups.push({
        key: k,
        ingredientName: ing.ingredientName,
        ingredientRxNormCui: ing.rxNormCui,
        items: grouped.get(ing.rxNormCui) ?? [],
      });
    }
    for (const [k, items] of grouped.entries()) {
      if (!seenKeys.has(k)) {
        ingredientGroups.push({
          key: k,
          ingredientName: items[0]?.ingredientName || k,
          ingredientRxNormCui: items[0]?.ingredientRxNormCui,
          items,
        });
      }
    }
  }

  const MAX_INITIAL_PER_GROUP = isCombination ? 4 : 6;

  function renderLimitedItems(items: (string | DrugClassificationItem)[]) {
    if (expanded || items.length <= MAX_INITIAL_PER_GROUP) {
      return items;
    }
    const primaryCount = items.filter(
      (it) =>
        typeof it !== "string" &&
        (it.classType === "EPC" || it.classType === "VA"),
    ).length;
    const cap = Math.max(MAX_INITIAL_PER_GROUP, primaryCount);
    return items.slice(0, cap);
  }

  const hiddenCount = isCombination
    ? ingredientGroups.reduce(
        (sum, g) => sum + (g.items.length - renderLimitedItems(g.items).length),
        0,
      )
    : classificationList.length - renderLimitedItems(classificationList).length;

  return (
    <div className="rounded-xl border border-[var(--egise-border)] bg-[var(--egise-card)] p-5 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <SectionHeading title="Drug Classification" />
        <span className="rounded-md border border-[var(--egise-border)] bg-[var(--egise-background)] px-2 py-0.5 text-[11px] font-medium text-[var(--egise-text-muted)]">
          Priority: FDA EPC → VA → MOA → PE
        </span>
      </div>

      {isCombination && ingredientGroups.length > 0 ? (
        <div className="mt-3 space-y-4">
          {ingredientGroups.map((group) => {
            const visible = renderLimitedItems(group.items);
            return (
              <div
                key={group.key}
                className="rounded-lg border border-[var(--egise-border)] bg-[var(--egise-background)]/50 p-3"
              >
                <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-bold text-[var(--egise-text)]">
                    Ingredient: {group.ingredientName}
                  </span>
                  {group.ingredientRxNormCui && (
                    <span className="font-mono text-[10px] text-[var(--egise-text-muted)]">
                      RxCUI {group.ingredientRxNormCui}
                    </span>
                  )}
                </div>

                {visible.length > 0 ? (
                  <div className="space-y-2">
                    {visible.map((item, idx) => (
                      <ClassificationItemView
                        key={
                          typeof item === "string"
                            ? item
                            : `${group.key}-${item.classType || item.system}-${item.code || idx}`
                        }
                        item={item}
                      />
                    ))}
                  </div>
                ) : (
                  <p className="text-xs text-[var(--egise-text-muted)]">
                    Classification not available for this ingredient.
                  </p>
                )}
              </div>
            );
          })}
        </div>
      ) : (
        <div className="mt-3 space-y-2">
          {renderLimitedItems(classificationList).map((item, idx) => (
            <ClassificationItemView
              key={
                typeof item === "string"
                  ? item
                  : `${item.classType || item.system}-${item.code || item.className}-${idx}`
              }
              item={item}
            />
          ))}
        </div>
      )}

      {(hiddenCount > 0 || expanded) && (
        <div className="mt-3">
          <button
            type="button"
            onClick={() => setExpanded(!expanded)}
            className="text-xs font-semibold text-[var(--egise-primary)] hover:underline focus:outline-none"
          >
            {expanded
              ? "Show fewer classifications"
              : `Show all ${classificationList.length} classifications`}
          </button>
        </div>
      )}

      <p className="mt-3 border-t border-[var(--egise-border)] pt-2.5 text-[11px] leading-4 text-[var(--egise-text-muted)]">
        {resolvedAttribution}
      </p>
    </div>
  );
}

function ClassificationItemView({
  item,
}: {
  item: string | DrugClassificationItem;
}) {
  if (typeof item === "string") {
    return (
      <span className="inline-block rounded-lg border border-[var(--egise-border)] bg-[var(--egise-background)] px-2.5 py-1.5 text-xs font-semibold text-[var(--egise-primary)]">
        {item}
      </span>
    );
  }

  const sourceLabel = item.sourceName
    ? `NLM RxClass / ${item.sourceName}${item.sourceVersion ? ` (${item.sourceVersion})` : ""}`
    : item.sourceVersion
      ? `NLM RxClass (${item.sourceVersion})`
      : undefined;

  return (
    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 rounded-lg border border-[var(--egise-border)] bg-[var(--egise-background)] p-3 text-xs">
      <div className="min-w-0 flex-1 space-y-1">
        <div className="flex flex-wrap items-center gap-2">
          <span className="rounded-md border border-[var(--egise-border)] bg-[var(--egise-card)] px-2 py-0.5 text-[11px] font-bold uppercase tracking-wider text-[var(--egise-primary)]">
            {item.system}
          </span>
          <span className="font-semibold text-[var(--egise-text)]">
            {item.className}
          </span>
          {item.code && (
            <span className="font-mono text-xs text-[var(--egise-text-muted)]">
              [{item.code}]
            </span>
          )}
        </div>

        {sourceLabel && (
          <p className="text-[11px] text-[var(--egise-text-muted)]">
            Source: {sourceLabel}
          </p>
        )}
      </div>

      {safeHttpUrl(item.sourceUrl) && (
        <a
          href={safeHttpUrl(item.sourceUrl)}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center text-xs font-semibold text-[var(--egise-primary)] hover:underline shrink-0"
        >
          View source
        </a>
      )}
    </div>
  );
}

function EvidenceSectionCard({
  section,
  variant = "standard",
}: {
  section: DrugEvidenceSection;
  variant?: "standard" | "boxed" | "contraindication";
}) {
  const [showOriginal, setShowOriginal] = useState(false);
  const [showAllSources, setShowAllSources] = useState(false);
  const isBoxed = variant === "boxed" || Boolean(section.isBoxedWarning);
  const isContraindication =
    variant === "contraindication" || section.category === "contraindication";
  const isMonitoring = section.category === "monitoring";
  const hasBullets = Boolean(section.bullets && section.bullets.length > 0);
  const allSources = section.sources && section.sources.length > 0 ? section.sources : [];
  const primarySource = allSources[0] || {
    labelTitle: section.labelTitle,
    setId: section.setId,
    sourceName: section.sourceName || "DailyMed",
    sourceUrl: section.sourceUrl,
  };

  return (
    <div
      className={`rounded-xl border p-4 transition ${
        isBoxed
          ? "border-amber-400/80 bg-amber-50/60 dark:border-amber-700/60 dark:bg-amber-950/20"
          : isContraindication
            ? "border-rose-300/80 bg-rose-50/45 dark:border-rose-800/60 dark:bg-rose-950/20"
            : isMonitoring
              ? "border-blue-300/80 bg-blue-50/40 dark:border-blue-900/50 dark:bg-blue-950/15"
              : "border-[var(--egise-border)] bg-[var(--egise-background)]"
      }`}
    >
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          {isBoxed && (
            <span className="rounded-md bg-amber-600 px-2 py-0.5 text-[11px] font-bold uppercase tracking-wider text-white dark:bg-amber-700">
              Boxed Warning
            </span>
          )}
          {isContraindication && (
            <span className="rounded-md bg-rose-600 px-2 py-0.5 text-[11px] font-bold uppercase tracking-wider text-white dark:bg-rose-700">
              Contraindication
            </span>
          )}
          {isMonitoring && (
            <span className="rounded-md bg-blue-600 px-2 py-0.5 text-[11px] font-bold uppercase tracking-wider text-white dark:bg-blue-700">
              Monitoring & Risk Factors
            </span>
          )}
          <h3 className="text-sm font-bold text-[var(--egise-text)]">
            {section.title}
          </h3>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {section.evidenceScope === "formulation_specific" && (
            <span
              className="rounded-md border border-emerald-300 bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-800 dark:border-emerald-800/70 dark:bg-emerald-950/30 dark:text-emerald-300"
              title={section.formulationMatchReason}
            >
              Formulation-matched
            </span>
          )}
          {section.evidenceScope === "ingredient_general" && (
            <span
              className="rounded-md border border-slate-300 bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-700 dark:border-slate-700 dark:bg-slate-800/60 dark:text-slate-300"
              title={section.formulationMatchReason}
            >
              General ingredient info
            </span>
          )}
          {section.isCombinationLabel && (
            <span className="rounded-md border border-[var(--egise-border)] bg-[var(--egise-card)] px-2 py-0.5 text-[11px] font-medium text-[var(--egise-text-muted)]">
              Combo label
            </span>
          )}
          {section.ingredientName && (
            <span className="rounded-md border border-[var(--egise-border)] bg-[var(--egise-card)] px-2 py-0.5 text-xs font-semibold text-[var(--egise-primary)]">
              Ingredient: {section.ingredientName}
            </span>
          )}
        </div>
      </div>

      {/* Bullets or concise text */}
      {hasBullets && section.bullets ? (
        <ul className="mt-2.5 space-y-1.5 text-xs leading-relaxed text-[var(--egise-text-secondary)]">
          {section.bullets.map((bullet, idx) => (
            <li key={idx} className="flex items-start gap-2">
              <span className="mt-1 h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--egise-primary)]" />
              <span className="flex-1 text-[var(--egise-text)]">{bullet}</span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-2 text-xs leading-relaxed text-[var(--egise-text-secondary)] whitespace-pre-line">
          {section.text}
        </p>
      )}

      {/* Expandable original source details */}
      {section.originalText && section.originalText !== section.text && (
        <div className="mt-2.5">
          <button
            type="button"
            onClick={() => setShowOriginal(!showOriginal)}
            className="text-xs font-semibold text-[var(--egise-primary)] hover:underline focus:outline-none"
          >
            {showOriginal ? "Hide original DailyMed text" : "View original DailyMed text"}
          </button>

          {showOriginal && (
            <div className="mt-2 rounded-lg border border-[var(--egise-border)] bg-[var(--egise-card)] p-3 text-xs leading-relaxed text-[var(--egise-text-secondary)]">
              <p className="mb-1 text-[11px] font-bold uppercase tracking-wider text-[var(--egise-text-muted)]">
                Original DailyMed SPL Excerpt
              </p>
              <p className="whitespace-pre-line text-xs font-mono">{section.originalText}</p>
            </div>
          )}
        </div>
      )}

      {/* Provenance & Source Label links */}
      <div className="mt-3 min-w-0 border-t border-[var(--egise-border)] pt-2 text-[11px] text-[var(--egise-text-muted)]">
        <div className="flex min-w-0 flex-wrap items-start justify-between gap-2">
          <div className="flex min-w-0 max-w-full flex-wrap items-center gap-x-2 gap-y-1">
            {allSources.length > 1 ? (
              <span className="font-medium text-[var(--egise-text)]">
                Consolidated across {allSources.length} manufacturer labels
              </span>
            ) : primarySource.labelTitle ? (
              <span className="min-w-0 max-w-full break-words font-medium leading-snug text-[var(--egise-text)]">
                Label: {primarySource.labelTitle}
              </span>
            ) : (
              <span>Source: DailyMed</span>
            )}

            {primarySource.setId && (
              <span className="font-mono">
                Set ID: {primarySource.setId.slice(0, 8)}…
              </span>
            )}
          </div>

          <div className="flex items-center gap-3">
            {allSources.length > 1 && (
              <button
                type="button"
                onClick={() => setShowAllSources(!showAllSources)}
                className="font-semibold text-[var(--egise-primary)] hover:underline focus:outline-none"
              >
                {showAllSources ? "Hide all sources" : `View all ${allSources.length} sources`}
              </button>
            )}

            {safeHttpUrl(primarySource.sourceUrl) && (
              <a
                href={safeHttpUrl(primarySource.sourceUrl)}
                target="_blank"
                rel="noopener noreferrer"
                className="font-semibold text-[var(--egise-primary)] hover:underline shrink-0"
              >
                View DailyMed label
              </a>
            )}
          </div>
        </div>

        {/* Expanded list of contributing manufacturer labels */}
        {showAllSources && allSources.length > 1 && (
          <div className="mt-2 space-y-1.5 rounded-lg border border-[var(--egise-border)] bg-[var(--egise-card)] p-2.5">
            <p className="text-[11px] font-bold uppercase tracking-wider text-[var(--egise-text-muted)]">
              Contributing Manufacturer Labels ({allSources.length})
            </p>
            <div className="divide-y divide-[var(--egise-border)]">
              {allSources.map((src, sIdx) => (
                <div key={src.setId || sIdx} className="flex flex-wrap items-center justify-between gap-2 py-1.5 text-xs">
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-medium text-[var(--egise-text)]">
                      {src.labelTitle || "DailyMed Label"}
                    </p>
                    {src.setId && (
                      <p className="font-mono text-[10px] text-[var(--egise-text-muted)]">
                        Set ID: {src.setId}
                      </p>
                    )}
                  </div>
                  {safeHttpUrl(src.sourceUrl) && (
                    <a
                      href={safeHttpUrl(src.sourceUrl)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="font-semibold text-[var(--egise-primary)] hover:underline shrink-0"
                    >
                      View label
                    </a>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
