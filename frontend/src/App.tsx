import { useEffect, useState } from "react";

type Medication = {
  name: string;
  classification: string;
  rxNormCui: string;
};

type DrugSearchResult = {
  _id: string;
  displayName: string;
  genericName?: string;
  rxNormCui: string;
};

type InteractionResult = {
  firstRxNormCui: string;
  secondRxNormCui: string;
  eventCount: number;
  conditionCount: number;
  maxPrr: number;
  maxReportingFrequency: number;
  sourceName: string;
  sourceVersion: string;
};

type RiskLevel = "High" | "Moderate" | "Lower";

function getRiskLevel(interaction: InteractionResult): RiskLevel {
  if (interaction.maxPrr >= 10 || interaction.eventCount >= 500) {
    return "High";
  }

  if (interaction.maxPrr >= 3 || interaction.eventCount >= 100) {
    return "Moderate";
  }

  return "Lower";
}

type ClinicalSource = {
  sourceName: string;
  sourceVersion: string;
  sourceUrl: string;
  sourceSection: string;
  retrievedAt: string;
};

type ClinicalInteractionExplanation = {
  firstIngredientRxNormCui: string;
  secondIngredientRxNormCui: string;
  whatMayHappen: string;
  whyItMatters: string;
  whatToWatchFor: string[];
  recommendedAction: string;
  clinicalSource: ClinicalSource;
};

type PairResult = {
  firstMedicationRxNormCui: string;
  secondMedicationRxNormCui: string;
  interaction?: InteractionResult;
  clinicalExplanation?: ClinicalInteractionExplanation;
};

const backendApiUrl = "https://drug-interaction-platform-iuew.onrender.com";

export default function App() {
  const [searchText, setSearchText] = useState("");
  const [searchResults, setSearchResults] = useState<Medication[]>([]);
  const [selectedMedications, setSelectedMedications] = useState<Medication[]>(
    [],
  );
  const [showResults, setShowResults] = useState(false);
  const [isSearching, setIsSearching] = useState(false);
  const [interactionResults, setInteractionResults] = useState<
    InteractionResult[]
  >([]);
  const [pairResults, setPairResults] = useState<PairResult[]>([]);
  const [isCheckingInteractions, setIsCheckingInteractions] = useState(false);
  const [interactionError, setInteractionError] = useState("");
  const [hasCompletedAnalysis, setHasCompletedAnalysis] = useState(false);

  useEffect(() => {
    const search = searchText.trim();

    if (!search) {
      setSearchResults([]);
      setIsSearching(false);
      return;
    }

    const searchMedications = async () => {
      try {
        setIsSearching(true);

        const response = await fetch(
          `${backendApiUrl}/api/drugs/search?q=${encodeURIComponent(search)}`,
        );

        if (!response.ok) {
          throw new Error("Medication search failed.");
        }

        const medications: DrugSearchResult[] = await response.json();

        const selectedNames = new Set(
          selectedMedications.map((medication) => medication.name),
        );

        const formattedResults = medications
          .map((medication) => ({
            name: medication.displayName,
            classification: "RxNorm Clinical Drug",
            rxNormCui: medication.rxNormCui,
          }))
          .filter((medication) => !selectedNames.has(medication.name));

        setSearchResults(formattedResults);
      } catch (error) {
        console.error("Medication search failed:", error);
        setSearchResults([]);
      } finally {
        setIsSearching(false);
      }
    };

    const searchDelay = window.setTimeout(searchMedications, 300);

    return () => {
      window.clearTimeout(searchDelay);
    };
  }, [searchText, selectedMedications]);

  function addMedication(medication: Medication) {
    setSelectedMedications((current) => [...current, medication]);
    setSearchText("");
    setSearchResults([]);
    setShowResults(false);
    setInteractionResults([]);
    setPairResults([]);
    setInteractionError("");
    setHasCompletedAnalysis(false);
  }

  function removeMedication(medicationName: string) {
    setSelectedMedications((current) =>
      current.filter((medication) => medication.name !== medicationName),
    );
    setShowResults(false);
    setInteractionResults([]);
    setPairResults([]);
    setHasCompletedAnalysis(false);
    setInteractionError("");
  }

  async function checkPolypharmacy() {
    if (selectedMedications.length < 2) {
      return;
    }

    try {
      setIsCheckingInteractions(true);
      setInteractionError("");
      setShowResults(true);
      setInteractionResults([]);
      setPairResults([]);
      setHasCompletedAnalysis(false);

      const response = await fetch(
        `${backendApiUrl}/api/interactions/check`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            rxNormCuis: selectedMedications.map(
              (medication) => medication.rxNormCui,
            ),
          }),
        },
      );

      if (!response.ok) {
        throw new Error("Interaction check failed.");
      }

      const data: {
        selectedScdIds: string[];
        ingredientIds: string[];
        checkedPairs: number;
        interactions: InteractionResult[];
        clinicalExplanations?: ClinicalInteractionExplanation[];
        pairResults?: PairResult[];
      } = await response.json();

      setInteractionResults(data.interactions);
      setPairResults(data.pairResults ?? []);
      setHasCompletedAnalysis(true);
    } catch (error) {
      console.error("Interaction check failed:", error);
      setInteractionError(
        "Unable to check interactions. Please make sure the backend is running.",
      );
    } finally {
      setIsCheckingInteractions(false);
    }
  }

  const medicationCount = selectedMedications.length;
  const pairCount = (medicationCount * (medicationCount - 1)) / 2;

  const medicationPairs: { first: Medication; second: Medication }[] = [];

  for (
    let firstIndex = 0;
    firstIndex < selectedMedications.length;
    firstIndex++
  ) {
    for (
      let secondIndex = firstIndex + 1;
      secondIndex < selectedMedications.length;
      secondIndex++
    ) {
      medicationPairs.push({
        first: selectedMedications[firstIndex],
        second: selectedMedications[secondIndex],
      });
    }
  }

  function findInteractionForPair(
    first: Medication,
    second: Medication,
  ): InteractionResult | undefined {
    const pairResult = pairResults.find(
      (pair) =>
        (pair.firstMedicationRxNormCui === first.rxNormCui &&
          pair.secondMedicationRxNormCui === second.rxNormCui) ||
        (pair.firstMedicationRxNormCui === second.rxNormCui &&
          pair.secondMedicationRxNormCui === first.rxNormCui),
    );

    return pairResult?.interaction;
  }

  function findClinicalExplanationForPair(
    first: Medication,
    second: Medication,
  ): ClinicalInteractionExplanation | undefined {
    const pairResult = pairResults.find(
      (pair) =>
        (pair.firstMedicationRxNormCui === first.rxNormCui &&
          pair.secondMedicationRxNormCui === second.rxNormCui) ||
        (pair.firstMedicationRxNormCui === second.rxNormCui &&
          pair.secondMedicationRxNormCui === first.rxNormCui),
    );

    return pairResult?.clinicalExplanation;
  }

  return (
    <main className="min-h-screen bg-slate-50 px-4 py-6 text-slate-900 sm:px-6 sm:py-10">
      <div className="mx-auto max-w-6xl">
        <header className="mb-8">
          <p className="text-sm font-semibold text-blue-600">
            DRUG SAFETY PLATFORM
          </p>

          <h1 className="mt-2 text-3xl font-bold tracking-tight sm:text-4xl">
            Polypharmacy Checker
          </h1>

          <p className="mt-3 max-w-2xl text-sm leading-6 text-slate-600 sm:text-base">
            Search real RxNorm medications and select multiple drugs for
            polypharmacy analysis.
          </p>
        </header>

        <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
          <div>
            <h2 className="text-xl font-semibold">Add Medications</h2>

            <p className="mt-1 text-sm text-slate-500">
              Search medication names from the RxNorm database.
            </p>
          </div>

          <div className="relative mt-5">
            <input
              type="text"
              value={searchText}
              onChange={(event) => {
                setSearchText(event.target.value);
                setShowResults(true);
              }}
              placeholder="Search medication..."
              className="w-full rounded-xl border border-slate-300 px-4 py-3 text-sm outline-none transition focus:border-blue-500 focus:ring-2 focus:ring-blue-100"
            />

            {isSearching && searchText.trim() !== "" && (
              <div className="mt-2 rounded-xl border border-slate-200 bg-white p-4 text-sm text-slate-500 shadow-sm">
                Searching RxNorm...
              </div>
            )}

            {showResults && !isSearching && searchResults.length > 0 && (
              <div className="absolute z-20 mt-2 max-h-80 w-full overflow-y-auto rounded-xl border border-slate-200 bg-white shadow-lg">
                {searchResults.map((medication) => (
                  <button
                    key={medication.rxNormCui}
                    type="button"
                    onClick={() => addMedication(medication)}
                    className="block w-full border-b border-slate-100 px-4 py-3 text-left transition last:border-b-0 hover:bg-slate-50"
                  >
                    <p className="font-semibold">{medication.name}</p>

                    <p className="mt-1 text-sm text-slate-500">
                      {medication.classification}
                    </p>

                    <p className="mt-1 text-xs text-slate-400">
                      RxNorm CUI: {medication.rxNormCui}
                    </p>
                  </button>
                ))}
              </div>
            )}

            {showResults &&
              !isSearching &&
              searchText.trim() !== "" &&
              searchResults.length === 0 && (
                <div className="mt-2 rounded-xl border border-slate-200 bg-white p-4 text-sm text-slate-500 shadow-sm">
                  No medication found.
                </div>
              )}
          </div>

          {selectedMedications.length > 0 && (
            <div className="mt-6">
              <div className="flex items-center justify-between">
                <h3 className="font-semibold">Selected Medications</h3>

                <span className="rounded-full bg-blue-50 px-3 py-1 text-xs font-semibold text-blue-600">
                  {medicationCount} selected
                </span>
              </div>

              <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {selectedMedications.map((medication) => (
                  <div
                    key={medication.rxNormCui}
                    className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50 p-4"
                  >
                    <div className="min-w-0">
                      <p className="font-semibold">{medication.name}</p>

                      <p className="mt-1 text-sm text-slate-500">
                        {medication.classification}
                      </p>

                      <p className="mt-1 text-xs text-slate-400">
                        RxNorm CUI: {medication.rxNormCui}
                      </p>
                    </div>

                    <button
                      type="button"
                      onClick={() => removeMedication(medication.name)}
                      className="shrink-0 rounded-lg px-2 py-1 text-sm font-medium text-red-600 transition hover:bg-red-50"
                    >
                      Remove
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}
        </section>

        <section className="mt-6 grid gap-4 sm:grid-cols-3">
          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
            <p className="text-sm text-slate-500">Medications</p>
            <p className="mt-2 text-3xl font-bold">{medicationCount}</p>
          </div>

          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
            <p className="text-sm text-slate-500">Pairs to Analyze</p>
            <p className="mt-2 text-3xl font-bold">{pairCount}</p>
          </div>

          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
            <p className="text-sm text-slate-500">Analysis Status</p>

            <p
              className={`mt-2 text-lg font-semibold ${
                hasCompletedAnalysis
                  ? "text-green-600"
                  : "text-amber-600"
              }`}
            >
              {hasCompletedAnalysis ? "Completed" : "Ready"}
            </p>
          </div>
        </section>

        <section className="mt-6 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
          <h2 className="text-xl font-semibold">Polypharmacy Analysis</h2>

          <p className="mt-2 text-sm leading-6 text-slate-500">
            The system generates every unique medication pair and checks them
            against the TWOSIDES evidence database.
          </p>

          <button
            type="button"
            onClick={checkPolypharmacy}
            disabled={medicationCount < 2 || isCheckingInteractions}
            className="mt-5 w-full rounded-xl bg-slate-900 px-5 py-3 font-semibold text-white transition hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-40"
          >
            {medicationCount < 2
              ? "Add at Least 2 Medications"
              : isCheckingInteractions
                ? "Checking Interactions..."
                : "Check Polypharmacy"}
          </button>

          {interactionError && (
            <div className="mt-5 rounded-xl border border-red-200 bg-red-50 p-4">
              <p className="text-sm font-semibold text-red-800">
                Interaction Check Failed
              </p>

              <p className="mt-1 text-sm text-red-700">
                {interactionError}
              </p>
            </div>
          )}

          {showResults && medicationCount >= 2 && (
            <div className="mt-6">
              <div className="rounded-xl border border-blue-100 bg-blue-50 p-4">
                <p className="text-sm font-semibold text-blue-900">
                  Analysis Summary
                </p>

                <p className="mt-1 text-sm text-blue-700">
                  {medicationCount} medications produced{" "}
                  {medicationPairs.length} unique pairs.
                </p>

                {!isCheckingInteractions && (
                  <p className="mt-1 text-sm text-blue-700">
                    {interactionResults.length} pair
                    {interactionResults.length === 1 ? "" : "s"} matched
                    TWOSIDES evidence.
                  </p>
                )}
              </div>

              <div className="mt-5">
                <div className="flex flex-col justify-between gap-2 sm:flex-row sm:items-center">
                  <h3 className="font-semibold">Medication Pairs</h3>

                  <span className="w-fit rounded-full bg-blue-100 px-3 py-1 text-xs font-semibold text-blue-700">
                    TWOSIDES Results
                  </span>
                </div>

                <div className="mb-4 mt-4 rounded-xl border border-slate-200 bg-slate-50 p-4">
                  <p className="text-sm font-semibold text-slate-800">
                    How to interpret results
                  </p>

                  <p className="mt-1 text-sm leading-6 text-slate-600">
                    A Pharmacovigilance Signal indicates that the TWOSIDES
                    database identified an observed reporting signal. It does
                    not by itself confirm that the medications cause a
                    clinical interaction. Evidence-backed clinical explanations
                    are shown only when a verified clinical source is available.
                  </p>
                </div>

                <div className="mb-4 rounded-xl border border-slate-200 bg-white p-4">
                  <p className="text-sm font-semibold text-slate-800">
                    Risk Priority Legend
                  </p>

                  <div className="mt-3 flex flex-wrap gap-3">
                    <span className="rounded-lg bg-red-100 px-3 py-1 text-xs font-semibold text-red-700">
                      High-priority signal
                    </span>

                    <span className="rounded-lg bg-orange-100 px-3 py-1 text-xs font-semibold text-orange-700">
                      Moderate-priority signal
                    </span>

                    <span className="rounded-lg bg-yellow-100 px-3 py-1 text-xs font-semibold text-yellow-700">
                      Lower-priority signal
                    </span>

                    <span className="rounded-lg bg-slate-200 px-3 py-1 text-xs font-semibold text-slate-600">
                      No Matching Evidence
                    </span>
                  </div>

                  <p className="mt-3 text-xs leading-5 text-slate-500">
                    Priority reflects the strength of the available TWOSIDES
                    reporting signal and is not a clinical severity
                    classification.
                  </p>
                </div>

                <div className="mt-4 space-y-3">
                  {medicationPairs.map((pair) => {
                    const interaction = findInteractionForPair(
                      pair.first,
                      pair.second,
                    );

                    const clinicalExplanation =
                      findClinicalExplanationForPair(
                        pair.first,
                        pair.second,
                      );

                    return (
                      <div
                        key={`${pair.first.rxNormCui}-${pair.second.rxNormCui}`}
                        className="rounded-xl border border-slate-200 bg-slate-50 p-4"
                      >
                        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                          <div>
                            <p className="font-semibold">
                              {pair.first.name}{" "}
                              <span className="text-slate-400">↔</span>{" "}
                              {pair.second.name}
                            </p>

                            <p className="mt-1 text-sm text-slate-500">
                              RxNorm {pair.first.rxNormCui} ×{" "}
                              {pair.second.rxNormCui}
                            </p>
                          </div>

                          <span
                            className={`w-fit rounded-lg px-3 py-1 text-xs font-semibold ${
                              interaction
                                ? "bg-red-100 text-red-700"
                                : "bg-slate-200 text-slate-600"
                            }`}
                          >
                            {interaction
                              ? "Pharmacovigilance Signal"
                              : "No Matching Evidence"}
                          </span>
                        </div>

                        {interaction ? (
                          <>
                            <div className="mb-4 mt-4">
                              <span
                                className={`inline-flex rounded-lg px-3 py-1 text-xs font-semibold ${
                                  getRiskLevel(interaction) === "High"
                                    ? "bg-red-100 text-red-700"
                                    : getRiskLevel(interaction) === "Moderate"
                                      ? "bg-orange-100 text-orange-700"
                                      : "bg-yellow-100 text-yellow-700"
                                }`}
                              >
                                {getRiskLevel(interaction)}-priority signal
                              </span>
                            </div>

                            <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                              <div className="rounded-lg border border-slate-200 bg-white p-3">
                                <p className="text-xs text-slate-500">
                                  Reported Events
                                </p>

                                <p className="mt-1 text-lg font-bold">
                                  {interaction.eventCount.toLocaleString()}
                                </p>
                              </div>

                              <div className="rounded-lg border border-slate-200 bg-white p-3">
                                <p className="text-xs text-slate-500">
                                  Conditions
                                </p>

                                <p className="mt-1 text-lg font-bold">
                                  {interaction.conditionCount.toLocaleString()}
                                </p>
                              </div>

                              <div className="rounded-lg border border-slate-200 bg-white p-3">
                                <p className="text-xs text-slate-500">
                                  Max PRR
                                </p>

                                <p className="mt-1 text-lg font-bold">
                                  {interaction.maxPrr}
                                </p>
                              </div>

                              <div className="rounded-lg border border-slate-200 bg-white p-3">
                                <p className="text-xs text-slate-500">
                                  Max Reporting Frequency
                                </p>

                                <p className="mt-1 text-lg font-bold">
                                  {interaction.maxReportingFrequency}
                                </p>
                              </div>
                            </div>
                          </>
                        ) : (
                          <p className="mt-3 text-sm leading-5 text-slate-500">
                            No matching TWOSIDES pair-level evidence was found
                            for this medication pair.
                          </p>
                        )}

                        {interaction && (
                          <p className="mt-3 text-xs text-slate-400">
                            Evidence source: {interaction.sourceName} (
                            {interaction.sourceVersion})
                          </p>
                        )}

                        {interaction && !clinicalExplanation && (
                          <div className="mt-4 rounded-xl border border-amber-200 bg-amber-50 p-4">
                            <p className="text-sm font-semibold text-amber-900">
                              Clinical explanation unavailable
                            </p>

                            <p className="mt-1 text-sm leading-6 text-amber-800">
                              No pair-specific clinical-source explanation has
                              been verified for this medication combination.
                              The TWOSIDES result is a pharmacovigilance signal
                              and should not be interpreted as a confirmed
                              clinical interaction.
                            </p>
                          </div>
                        )}

                        {clinicalExplanation && (
                          <div className="mt-5 rounded-xl border border-blue-200 bg-white p-5">
                            <div className="flex items-center justify-between gap-3">
                              <h4 className="font-semibold text-blue-900">
                                Clinical Explanation
                              </h4>

                              <span className="rounded-full bg-blue-50 px-3 py-1 text-xs font-semibold text-blue-700">
                                Evidence-backed
                              </span>
                            </div>

                            <div className="mt-4 space-y-4">
                              <div>
                                <p className="text-sm font-semibold text-slate-800">
                                  What may happen
                                </p>

                                <p className="mt-1 text-sm leading-6 text-slate-600">
                                  {clinicalExplanation.whatMayHappen}
                                </p>
                              </div>

                              <div>
                                <p className="text-sm font-semibold text-slate-800">
                                  Why it matters
                                </p>

                                <p className="mt-1 text-sm leading-6 text-slate-600">
                                  {clinicalExplanation.whyItMatters}
                                </p>
                              </div>

                              <div>
                                <p className="text-sm font-semibold text-slate-800">
                                  What to watch for
                                </p>

                                <ul className="mt-1 list-disc space-y-1 pl-5 text-sm leading-6 text-slate-600">
                                  {clinicalExplanation.whatToWatchFor.map(
                                    (item, index) => (
                                      <li key={index}>{item}</li>
                                    ),
                                  )}
                                </ul>
                              </div>

                              <div>
                                <p className="text-sm font-semibold text-slate-800">
                                  What to do
                                </p>

                                <p className="mt-1 text-sm leading-6 text-slate-600">
                                  {clinicalExplanation.recommendedAction}
                                </p>
                              </div>

                              <div className="border-t border-slate-100 pt-4">
                                <p className="text-sm font-semibold text-slate-800">
                                  Clinical Evidence
                                </p>

                                <p className="mt-1 text-sm text-slate-600">
                                  {clinicalExplanation.clinicalSource.sourceName}{" "}
                                  •{" "}
                                  {
                                    clinicalExplanation.clinicalSource
                                      .sourceVersion
                                  }
                                </p>

                                <p className="mt-1 text-sm text-slate-500">
                                  Section:{" "}
                                  {
                                    clinicalExplanation.clinicalSource
                                      .sourceSection
                                  }
                                </p>

                                <a
                                  href={
                                    clinicalExplanation.clinicalSource
                                      .sourceUrl
                                  }
                                  target="_blank"
                                  rel="noreferrer"
                                  className="mt-2 inline-block text-sm font-semibold text-blue-600 hover:text-blue-800"
                                >
                                  View clinical source →
                                </a>
                              </div>
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          )}
        </section>

        <div className="mt-6 rounded-xl border border-amber-200 bg-amber-50 p-4">
          <p className="text-center text-xs leading-5 text-amber-800">
            Prototype interface only. TWOSIDES results represent
            pharmacovigilance evidence signals and are not clinical advice.
            Clinical interpretation requires appropriate medical review.
          </p>
        </div>

        <p className="mt-6 text-center text-xs text-slate-400">
          Drug Safety Platform • RxNorm Polypharmacy Prototype
        </p>
      </div>
    </main>
  );
}