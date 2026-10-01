import { useEffect, useRef, useState } from "react";

import {
  getDrugInformation,
  searchDrugs,
  type DrugInformation,
} from "../api/client";
import DosageFormVisual from "../components/common/DosageFormVisual";
import { parseRxNormConcept } from "../lib/rxNormParser";
import type { DrugSearchResult } from "../types";

type DrugInformationPageProps = {
  initialRxNormCui?: string;
};

const NOT_AVAILABLE = "Not available in the indexed AEGIS data.";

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

  useEffect(() => {
    if (!initialRxNormCui) {
      return;
    }

    void loadDrugInformation(initialRxNormCui);
  }, [initialRxNormCui]);

  async function loadDrugInformation(rxNormCui: string) {
    try {
      setLoadingDetails(true);
      setError(null);

      const information = await getDrugInformation(rxNormCui);

      setSelectedDrug(information);
      setQuery(information.displayName);
      setResults([]);
    } catch (loadError: unknown) {
      setSelectedDrug(null);

      if (loadError instanceof Error) {
        setError(loadError.message);
      } else {
        setError("Unable to retrieve medication information.");
      }
    } finally {
      setLoadingDetails(false);
    }
  }

  async function handleSearch(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();

    const trimmed = query.trim();

    if (!trimmed) {
      setResults([]);
      setSelectedDrug(null);
      setSearchStarted(false);
      setError(null);
      return;
    }

    searchControllerRef.current?.abort();

    const controller = new AbortController();
    searchControllerRef.current = controller;

    try {
      setLoadingSearch(true);
      setSearchStarted(true);
      setError(null);
      setSelectedDrug(null);

      const medications = await searchDrugs(trimmed, controller.signal);

      setResults(medications);

      if (medications.length === 0) {
        setError(
          "No matching medication was found in the indexed AEGIS data.",
        );
      }
    } catch (searchError: unknown) {
      if (searchError instanceof Error && searchError.name === "AbortError") {
        return;
      }

      if (searchError instanceof Error) {
        setError(searchError.message);
      } else {
        setError("Unable to search medications.");
      }

      setResults([]);
    } finally {
      if (!controller.signal.aborted) {
        setLoadingSearch(false);
      }
    }
  }

  function handleSelectDrug(drug: DrugSearchResult) {
    void loadDrugInformation(drug.rxNormCui);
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
              className="min-w-0 flex-1 rounded-lg border border-[var(--egise-border-strong)] bg-[var(--egise-background)] px-3 py-2.5 text-sm text-[var(--egise-text)] outline-none transition placeholder:text-[var(--egise-text-muted)] focus:border-[var(--egise-primary)] focus:ring-2 focus:ring-[var(--egise-primary-soft)]"
            />

            <button
              type="submit"
              disabled={loadingSearch}
              className="rounded-lg bg-[var(--egise-primary)] px-5 py-2.5 text-sm font-semibold text-white transition hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-60"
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
                  key={drug._id || drug.rxNormCui}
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

        {error && (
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
                      <p className="text-[11px] text-[var(--egise-text-muted)]">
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
                  value={strength || NOT_AVAILABLE}
                  mono={Boolean(strength)}
                />
              </div>
            </div>

          {/* Classification */}
          <div className="rounded-xl border border-[var(--egise-border)] bg-[var(--egise-card)] p-5 shadow-sm">
            <SectionHeading title="Classification" />

            <p className="mt-3 text-sm leading-6 text-[var(--egise-text-secondary)]">
              Therapeutic classification is{" "}
              <span className="font-semibold text-[var(--egise-text)]">
                not available in the current indexed AEGIS drug record
              </span>
              . No classification has been inferred.
            </p>
          </div>

          {/* Names and identifiers */}
          <div className="grid gap-5 lg:grid-cols-2">
            <InformationListCard
              title="Brand names"
              items={selectedDrug.brandNames}
              emptyText="No brand names are stored in the indexed record."
            />

            <InformationListCard
              title="Synonyms"
              items={selectedDrug.synonyms}
              emptyText="No synonyms are stored in the indexed record."
            />
          </div>

          {/* Related interactions */}
          <div className="rounded-xl border border-[var(--egise-border)] bg-[var(--egise-card)] p-5 shadow-sm">
            <SectionHeading title="Related Interactions" />

            <div className="mt-3 rounded-lg border border-[var(--egise-border)] bg-[var(--egise-background)] px-4 py-3">
              <p className="text-sm leading-6 text-[var(--egise-text-secondary)]">
                Related DDInter and TWOSIDES evidence is evaluated during
                polypharmacy analysis. This medication information view does
                not infer interaction results without a selected medication
                pair.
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

                    {source.sourceUrl && (
                      <a
                        href={source.sourceUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="mt-2 inline-block text-xs font-semibold text-[var(--egise-primary)] hover:underline"
                      >
                        View source
                      </a>
                    )}
                  </div>
                ))}
              </div>
            ) : (
              <p className="mt-3 text-sm text-[var(--egise-text-secondary)]">
                {NOT_AVAILABLE}
              </p>
            )}
          </div>

          {/* Source metadata */}
          {sourceMetadata.length > 0 && (
            <div className="rounded-xl border border-[var(--egise-border)] bg-[var(--egise-card)] p-5 shadow-sm">
              <SectionHeading title="Source Metadata" />

              <div className="mt-4 overflow-x-auto">
                <table className="w-full min-w-[560px] text-left text-sm">
                  <thead>
                    <tr className="border-b border-[var(--egise-border)]">
                      <th className="px-3 py-2 font-semibold text-[var(--egise-text-secondary)]">
                        Source
                      </th>

                      <th className="px-3 py-2 font-semibold text-[var(--egise-text-secondary)]">
                        Version
                      </th>

                      <th className="px-3 py-2 font-semibold text-[var(--egise-text-secondary)]">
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
                        <td className="px-3 py-3 text-[var(--egise-text)]">
                          {source.sourceName}
                        </td>

                        <td className="px-3 py-3 text-[var(--egise-text-secondary)]">
                          {source.sourceVersion ?? NOT_AVAILABLE}
                        </td>

                        <td className="px-3 py-3 text-[var(--egise-text-secondary)]">
                          {formatDate(source.retrievedAt)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      );
    })()}

      {/* Empty state */}
      {!selectedDrug && !loadingDetails && !searchStarted && (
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

function InformationListCard({
  title,
  items,
  emptyText,
}: {
  title: string;
  items: string[];
  emptyText: string;
}) {
  return (
    <div className="rounded-xl border border-[var(--egise-border)] bg-[var(--egise-card)] p-5 shadow-sm">
      <SectionHeading title={title} />

      {items.length > 0 ? (
        <div className="mt-3 flex flex-wrap gap-2">
          {items.map((item) => (
            <span
              key={item}
              className="rounded-lg border border-[var(--egise-border)] bg-[var(--egise-background)] px-2.5 py-1.5 text-xs font-medium text-[var(--egise-text-secondary)]"
            >
              {item}
            </span>
          ))}
        </div>
      ) : (
        <p className="mt-3 text-sm text-[var(--egise-text-muted)]">
          {emptyText}
        </p>
      )}
    </div>
  );
}
