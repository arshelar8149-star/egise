import { useEffect, useMemo, useState } from "react";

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

const backendApiUrl = "http://localhost:3000";

export default function App() {
  const [searchText, setSearchText] = useState("");
  const [searchResults, setSearchResults] = useState<Medication[]>([]);
  const [selectedMedications, setSelectedMedications] = useState<Medication[]>(
    [],
  );
  const [showResults, setShowResults] = useState(false);
  const [isSearching, setIsSearching] = useState(false);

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
  }

  function removeMedication(medicationName: string) {
    setSelectedMedications((current) =>
      current.filter((medication) => medication.name !== medicationName),
    );
    setShowResults(false);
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
            <p className="mt-2 text-lg font-semibold text-amber-600">
              Prototype
            </p>
          </div>
        </section>

        <section className="mt-6 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
          <h2 className="text-xl font-semibold">Polypharmacy Analysis</h2>

          <p className="mt-2 text-sm leading-6 text-slate-500">
            The system generates every unique medication pair for analysis.
          </p>

          <button
            type="button"
            onClick={() => setShowResults(true)}
            disabled={medicationCount < 2}
            className="mt-5 w-full rounded-xl bg-slate-900 px-5 py-3 font-semibold text-white transition hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-40"
          >
            {medicationCount < 2
              ? "Add at Least 2 Medications"
              : "Check Polypharmacy"}
          </button>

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
              </div>

              <div className="mt-5">
                <div className="flex flex-col justify-between gap-2 sm:flex-row sm:items-center">
                  <h3 className="font-semibold">Medication Pairs</h3>

                  <span className="w-fit rounded-full bg-amber-100 px-3 py-1 text-xs font-semibold text-amber-700">
                    Demo Results
                  </span>
                </div>

                <div className="mt-4 space-y-3">
                  {medicationPairs.map((pair) => (
                    <div
                      key={`${pair.first.rxNormCui}-${pair.second.rxNormCui}`}
                      className="rounded-xl border border-slate-200 bg-slate-50 p-4"
                    >
                      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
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

                        <span className="w-fit rounded-lg bg-slate-200 px-3 py-1 text-xs font-medium text-slate-600">
                          Pending Verification
                        </span>
                      </div>

                      <p className="mt-3 text-sm leading-5 text-slate-500">
                        Clinical interaction information will be connected
                        from verified medical sources.
                      </p>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}
        </section>

        <div className="mt-6 rounded-xl border border-amber-200 bg-amber-50 p-4">
          <p className="text-center text-xs leading-5 text-amber-800">
            Prototype interface only. Interaction results are not currently
            being presented as clinical advice. Verified medical data sources
            will be connected in the next stage.
          </p>
        </div>

        <p className="mt-6 text-center text-xs text-slate-400">
          Drug Safety Platform • RxNorm Polypharmacy Prototype
        </p>
      </div>
    </main>
  );
}