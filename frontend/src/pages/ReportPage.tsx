import { useMemo } from "react";
import {
  buildCanonicalNineQuestions,
  consolidateSources,
  normalizeSourceKey,
} from "../lib/evidenceSources";
import {
  buildPairResultLookupMap,
  generateUniquePairs,
  getMedicationSelectionKey,
  getRiskLevel,
  lookupPairResult,
  safeHttpUrl,
} from "../lib/utils";
import { VIEW_ROUTES } from "../lib/navigation";
import type {
  ActiveView,
  DuplicateIngredientFinding,
  Medication,
  PairResult,
} from "../types";
import SeverityBadge from "../components/common/SeverityBadge";

type ReportPageProps = {
  selectedMedications: Medication[];
  pairResults: PairResult[];
  twosidesCount: number;
  duplicateIngredients?: DuplicateIngredientFinding[];
  hasAnalyzed: boolean;
  onNavigate: (view: ActiveView) => void;
};

export default function ReportPage({
  selectedMedications,
  pairResults,
  twosidesCount,
  duplicateIngredients = [],
  hasAnalyzed,
  onNavigate,
}: ReportPageProps) {
  const hasData = hasAnalyzed && selectedMedications.length >= 2;
  const count = selectedMedications.length;
  const pairs = useMemo(
    () => generateUniquePairs(selectedMedications),
    [selectedMedications],
  );
  const pairCount = pairs.length;
  const pairResultLookup = useMemo(
    () => buildPairResultLookupMap(pairResults),
    [pairResults],
  );

  const ddinterPairs = pairResults.filter((p) => Boolean(p.ddinterInteraction));
  const majorCount = ddinterPairs.filter((p) => p.ddinterInteraction?.level === "Major").length;
  const moderateCount = ddinterPairs.filter((p) => p.ddinterInteraction?.level === "Moderate").length;

  const consolidatedReportSources = (() => {
    const byKey = new Map<
      string,
      {
        sourceName: string;
        sourceVersion?: string;
        sourceUrl?: string;
        sourceSection?: string;
      }
    >();
    for (const pr of pairResults) {
      const candidates = [
        {
          ddinter: pr.ddinterInteraction,
          twosides: pr.interaction,
          clinicalSource: pr.clinicalExplanation?.clinicalSource,
          structuredAnswers: pr.clinicalExplanation?.answers,
        },
        ...((pr.ingredientPairResults?.length ?? 0) > 1
          ? pr.ingredientPairResults!.map((ip) => ({
              ddinter: ip.ddinterInteraction,
              twosides: ip.interaction,
              clinicalSource: ip.clinicalExplanation?.clinicalSource,
              structuredAnswers: ip.clinicalExplanation?.answers,
            }))
          : []),
      ];
      for (const candidate of candidates) {
        for (const src of consolidateSources(candidate)) {
          const key = normalizeSourceKey(
            src.sourceName,
            src.sourceUrl,
            src.sourceSection,
          );
          if (!byKey.has(key)) {
            byKey.set(key, {
              sourceName: src.sourceName,
              sourceVersion: src.sourceVersion,
              sourceUrl: src.sourceUrl,
              sourceSection: src.sourceSection,
            });
          }
        }
      }
    }
    return [...byKey.values()];
  })();

  function handlePrint() {
    window.print();
  }

  if (!hasData) {
    return (
      <section
        role="status"
        aria-labelledby="report-empty-heading"
        className="space-y-4 rounded-2xl border border-[var(--egise-border)] bg-[var(--egise-card)] p-12 text-center shadow-sm"
      >
        <div
          aria-hidden="true"
          className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-[var(--egise-primary-soft)] text-[var(--egise-primary)]"
        >
          <svg aria-hidden="true" className="h-7 w-7" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeWidth={1.8}
              d="M9 17v-2m3 2v-4m3 4v-6m2 10H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z"
            />
          </svg>
        </div>
        <h1 id="report-empty-heading" className="text-xl font-bold text-[var(--egise-text)]">
          No Medication Analysis to Report
        </h1>
        <p className="mx-auto max-w-md text-xs text-[var(--egise-text-secondary)]">
          Add at least 2 medications and run an interaction check to create a
          report.
        </p>
        <a
          href={VIEW_ROUTES.analyzer}
          onClick={(e) => {
            e.preventDefault();
            onNavigate("analyzer");
          }}
          className="inline-block rounded-xl bg-[var(--egise-primary)] px-5 py-2.5 text-xs font-bold text-white transition hover:opacity-90"
        >
          Go to Medication Analyzer →
        </a>
      </section>
    );
  }

  return (
    <div className="space-y-8">
      {/* Action Bar (Hidden on print) */}
      <div
        role="region"
        aria-label="Report actions"
        className="flex flex-wrap items-center justify-between gap-4 border-b border-[var(--egise-border)] pb-4 print:hidden"
      >
        <div>
          <h1 className="text-2xl font-semibold text-[var(--egise-text)]">
            Medication Interaction Report
          </h1>
          <p className="text-xs text-[var(--egise-text-secondary)]">
            Review the medication interaction evidence from this analysis.
          </p>
        </div>

        <div className="flex items-center gap-3">
          <a
            href={VIEW_ROUTES.results}
            onClick={(e) => {
              e.preventDefault();
              onNavigate("results");
            }}
            aria-label="Back to interaction results"
            className="rounded-xl border border-[var(--egise-border)] bg-[var(--egise-card)] px-4 py-2 text-xs font-semibold text-[var(--egise-text-secondary)] transition hover:bg-[var(--egise-card-hover)]"
          >
            ← Back to Results
          </a>
          <button
            type="button"
            onClick={handlePrint}
            aria-label="Print or export medication interaction report as PDF"
            className="flex cursor-pointer items-center gap-2 rounded-xl bg-[var(--egise-primary)] px-4 py-2 text-xs font-bold text-white shadow-sm transition hover:opacity-90 active:scale-95"
          >
            <svg aria-hidden="true" className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M17 17h2a2 2 0 002-2v-4a2 2 0 00-2-2H5a2 2 0 00-2 2v4a2 2 0 002 2h2m2 4h6a2 2 0 002-2v-4a2 2 0 00-2-2H9a2 2 0 00-2 2v4a2 2 0 002 2zm8-12V5a2 2 0 00-2-2H9a2 2 0 00-2 2v4h10z" />
            </svg>
            <span>Print / Export PDF</span>
          </button>
        </div>
      </div>

      {/* Printable Report Canvas */}
      <article
        aria-label="Printable medication interaction report"
        className="space-y-8 rounded-2xl border border-[var(--egise-border)] bg-[var(--egise-card)] p-8 shadow-sm print:border-none print:bg-white print:p-0 print:text-black"
      >
        {/* Report Header */}
        <div className="border-b border-[var(--egise-border)] pb-6 print:border-slate-300">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
            <div>
              <h2 className="text-xl font-semibold tracking-tight text-[var(--egise-text)] print:text-black">
                AEGIS — Drug Interaction Report
              </h2>
              <p className="mt-1 text-xs text-[var(--egise-text-secondary)] print:text-slate-600">
                Medication interaction analysis and evidence summary
              </p>
            </div>

            <div className="text-right text-xs text-[var(--egise-text-secondary)] print:text-slate-600">
              <p>Generated: <strong className="text-[var(--egise-text)] print:text-black">{new Date().toLocaleString()}</strong></p>
            </div>
          </div>
        </div>

        {/* Section 1: Executive Summary */}
        <section aria-labelledby="report-summary-heading" className="space-y-3">
          <h3 id="report-summary-heading" className="text-sm font-semibold text-[var(--egise-text)] print:text-black">
            Analysis Summary
          </h3>
          <div className="grid gap-4 sm:grid-cols-4 text-xs">
            <div className="rounded-xl border border-[var(--egise-border)] bg-[var(--egise-background)] p-4 print:border-slate-300 print:bg-slate-50">
              <span className="text-xs font-bold uppercase text-[var(--egise-text-secondary)] print:text-slate-600">Medications</span>
              <p className="mt-1 text-2xl font-black text-[var(--egise-text)] print:text-black">{count}</p>
            </div>
            <div className="rounded-xl border border-[var(--egise-border)] bg-[var(--egise-background)] p-4 print:border-slate-300 print:bg-slate-50">
              <span className="text-xs font-bold uppercase text-[var(--egise-text-secondary)] print:text-slate-600">Medication pairs checked</span>
              <p className="mt-1 text-2xl font-black text-[var(--egise-text)] print:text-black">{pairCount}</p>
            </div>
            <div className="rounded-xl border border-[var(--egise-border)] bg-[var(--egise-background)] p-4 print:border-slate-300 print:bg-slate-50">
              <span className="text-xs font-bold uppercase text-[var(--egise-text-secondary)] print:text-slate-600">DDInter findings</span>
              <p className="mt-1 text-2xl font-black text-[var(--egise-text)] print:text-black">{ddinterPairs.length}</p>
              <span className="text-xs font-semibold text-rose-700 dark:text-rose-400 print:text-red-600">{majorCount} Major, {moderateCount} Moderate</span>
            </div>
            <div className="rounded-xl border border-[var(--egise-border)] bg-[var(--egise-background)] p-4 print:border-slate-300 print:bg-slate-50">
              <span className="text-xs font-bold uppercase text-[var(--egise-text-secondary)] print:text-slate-600">TWOSIDES signals</span>
              <p className="mt-1 text-2xl font-black text-[var(--egise-text)] print:text-black">{twosidesCount}</p>
            </div>
          </div>
        </section>

        {/* Section 2: Regimen Medication Roster */}
        <section aria-labelledby="report-medications-heading" className="space-y-3">
          <h3 id="report-medications-heading" className="text-sm font-semibold text-[var(--egise-text)] print:text-black">
            Medications Analyzed
          </h3>
          <div className="overflow-x-auto rounded-xl border border-[var(--egise-border)] print:border-slate-300">
            <table className="w-full min-w-[480px] text-left text-xs border-collapse">
              <caption className="sr-only">
                Medications included in this interaction report
              </caption>
              <thead className="border-b border-[var(--egise-border)] bg-[var(--egise-background)] text-[var(--egise-text)] print:border-slate-300 print:bg-slate-100 print:text-black">
                <tr>
                  <th scope="col" className="p-3">#</th>
                  <th scope="col" className="p-3">Medication</th>
                  <th scope="col" className="p-3">Generic Name</th>
                  <th scope="col" className="p-3">RxNorm CUI</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--egise-border)] text-[var(--egise-text-secondary)] print:divide-slate-200 print:text-black">
                {selectedMedications.map((med, i) => (
                  <tr key={getMedicationSelectionKey(med)}>
                    <td className="p-3 font-bold text-[var(--egise-text-muted)] print:text-slate-600">{i + 1}</td>
                    <td className="p-3 font-semibold text-[var(--egise-text)] print:text-black">{med.name}</td>
                    <td className="p-3 text-[var(--egise-text-secondary)] print:text-slate-600">{med.genericName || "—"}</td>
                    <td className="p-3 font-mono text-[var(--egise-primary)] print:text-blue-700">{med.rxNormCui}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        {/* Section 2b: Duplicate Active Ingredients */}
        {duplicateIngredients.length > 0 && (
          <div className="space-y-3">
            <h3 className="text-sm font-semibold text-[var(--egise-text)] print:text-black">
              Duplicate Active Ingredients ({duplicateIngredients.length})
            </h3>
            <div className="space-y-2.5">
              {duplicateIngredients.map((finding) => (
                <div
                  key={finding.ingredientRxNormCui}
                  className="rounded-xl border border-amber-300 bg-amber-50/70 p-4 text-xs dark:border-amber-900/60 dark:bg-amber-950/20 print:border-amber-400 print:bg-amber-50 print:text-black"
                >
                  <p className="font-bold text-[var(--egise-text)] print:text-black">
                    {finding.ingredientName} (RxCUI {finding.ingredientRxNormCui}) —{" "}
                    {finding.medicationCount} medications
                  </p>
                  <p className="mt-1 text-[var(--egise-text-secondary)] print:text-slate-700">
                    {finding.explanation}
                  </p>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Section 3: Pairwise Evidence Findings */}
        <section aria-labelledby="report-evidence-heading" className="space-y-3">
          <h3 id="report-evidence-heading" className="text-sm font-semibold text-[var(--egise-text)] print:text-black">
            Interaction Evidence
          </h3>
          <div className="space-y-4">
            {pairs.map((pair, idx) => {
              const pairResult = lookupPairResult(pairResultLookup, pair.first, pair.second);
              const ddinter = pairResult?.ddinterInteraction;
              const twosides = pairResult?.interaction;
              const clinicalExplanation = pairResult?.clinicalExplanation;
              const risk = getRiskLevel(twosides);
              const isUnmapped =
                !pairResult ||
                pairResult.lookupStatus === "unmapped_ingredient" ||
                !pairResult.firstMedicationIngredients?.length ||
                !pairResult.secondMedicationIngredients?.length;
              const canonicalQuestions = buildCanonicalNineQuestions({
                ddinter,
                twosides,
                clinicalExplanation,
                firstName: pair.first.name,
                secondName: pair.second.name,
                isUnmapped,
              });

              return (
                <div
                  key={`${getMedicationSelectionKey(pair.first)}-${getMedicationSelectionKey(pair.second)}`}
                  className="space-y-3 rounded-xl border border-[var(--egise-border)] bg-[var(--egise-card)] p-5 print:border-slate-300 print:bg-white"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--egise-border)] pb-3 print:border-slate-200">
                    <div className="text-sm font-bold text-[var(--egise-text)] break-words print:text-black">
                      Pair #{idx + 1}: {pair.first.name} × {pair.second.name}
                    </div>
                    <div className="flex items-center gap-2">
                      {ddinter ? (
                        <SeverityBadge type="ddinter" level={ddinter.level} size="sm" />
                      ) : twosides ? (
                        <SeverityBadge type="twosides" risk={risk} size="sm" />
                      ) : isUnmapped ? (
                        <span className="rounded-md border border-amber-300 bg-amber-50 px-2 py-0.5 text-xs font-semibold text-amber-800 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-300 print:border-amber-500 print:text-amber-900">
                          Unmapped Concept
                        </span>
                      ) : (
                        <span className="text-xs text-[var(--egise-text-muted)]">No supported evidence</span>
                      )}
                    </div>
                  </div>

                  {/* Findings breakdown */}
                  <div className="grid gap-4 sm:grid-cols-2 text-xs">
                    {/* DDInter */}
                    <div className="rounded-lg border border-[var(--egise-border)] bg-[var(--egise-background)] p-3 print:border-slate-200 print:bg-slate-50">
                      <span className="font-bold text-orange-700 dark:text-orange-400 print:text-orange-700">DDInter Clinical Evidence</span>
                      {ddinter ? (
                        <p className="mt-1 text-[var(--egise-text-secondary)] print:text-slate-800">
                          Identified interaction between {ddinter.drugA} and {ddinter.drugB} ({ddinter.level}).
                        </p>
                      ) : isUnmapped ? (
                        <p className="mt-1 italic text-[var(--egise-text-muted)]">Unmapped concept — active ingredients could not be resolved to query DDInter.</p>
                      ) : (
                        <p className="mt-1 italic text-[var(--egise-text-muted)]">No supported interaction record found in DDInter.</p>
                      )}
                    </div>

                    {/* TWOSIDES */}
                    <div className="rounded-lg border border-[var(--egise-border)] bg-[var(--egise-background)] p-3 print:border-slate-200 print:bg-slate-50">
                      <span className="font-bold text-cyan-700 dark:text-cyan-400 print:text-blue-700">TWOSIDES Pharmacovigilance Signal</span>
                      {twosides ? (
                        <>
                          <p className="mt-1 text-[var(--egise-text-secondary)] print:text-slate-800">
                            {twosides.eventCount.toLocaleString()} events across {twosides.conditionCount} conditions. Max PRR: {twosides.maxPrr}.
                          </p>
                          <p className="mt-1 text-[11px] text-[var(--egise-text-muted)] print:text-slate-600">
                            Statistical reporting signal only; does not establish causality or a clinical contraindication.
                          </p>
                        </>
                      ) : isUnmapped ? (
                        <p className="mt-1 italic text-[var(--egise-text-muted)]">Pharmacovigilance evaluation unavailable — active ingredients could not be resolved.</p>
                      ) : (
                        <p className="mt-1 italic text-[var(--egise-text-muted)]">No pharmacovigilance signal found in TWOSIDES.</p>
                      )}
                    </div>
                  </div>

                  {/* Canonical Nine-Question Clinical Explanation (Q1–Q9) */}
                  <div className="space-y-2 rounded-lg border border-[var(--egise-primary)]/25 bg-[var(--egise-primary-soft)] p-3 text-xs print:border-slate-200 print:bg-slate-50">
                    <span className="font-bold text-[var(--egise-primary)] print:text-blue-800">
                      Structured Clinical Explanation (Q1–Q9)
                    </span>
                    <dl className="grid gap-2 sm:grid-cols-1">
                      {canonicalQuestions.map((item) => (
                        <div
                          key={item.key}
                          className="rounded-md border border-[var(--egise-border)] bg-[var(--egise-card)] p-2.5 print:border-slate-200 print:bg-white"
                        >
                          <dt className="flex flex-wrap items-center justify-between gap-2 font-semibold text-[var(--egise-text)] print:text-black">
                            <span>{item.question}</span>
                            {item.scope === "drug_class" && (
                              <span className="rounded border border-indigo-200 bg-indigo-50 px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wide text-indigo-700 print:border-indigo-400 print:text-indigo-800">
                                Drug class
                              </span>
                            )}
                            {item.scope === "exact_pair" && !item.isFallback && (
                              <span className="rounded border border-emerald-200 bg-emerald-50 px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wide text-emerald-700 print:border-emerald-400 print:text-emerald-800">
                                Exact pair
                              </span>
                            )}
                            {(item.isFallback || item.scope === "not_reported") && (
                              <span className="rounded border border-[var(--egise-border)] bg-[var(--egise-background)] px-1.5 py-0.5 text-[9px] font-medium uppercase tracking-wide text-[var(--egise-text-muted)] print:border-slate-300 print:text-slate-600">
                                Info fallback
                              </span>
                            )}
                          </dt>
                          <dd className="mt-0.5 leading-relaxed text-[var(--egise-text-secondary)] print:text-slate-800">
                            {item.answer}
                          </dd>
                        </div>
                      ))}
                    </dl>
                  </div>

                  {/* Combination-Product Constituent Ingredient Pairs (RC-11) */}
                  {pairResult?.ingredientPairResults && pairResult.ingredientPairResults.length > 1 && (
                    <div className="space-y-2 rounded-lg border border-[var(--egise-border)] bg-[var(--egise-background)] p-3 text-xs print:border-slate-200 print:bg-white">
                      <span className="font-bold text-[var(--egise-text)] print:text-black">
                        Constituent Ingredient Pairs ({pairResult.ingredientPairResults.length})
                      </span>
                      <div className="space-y-2">
                        {pairResult.ingredientPairResults.map((ip) => {
                          const ipQuestions = buildCanonicalNineQuestions({
                            ddinter: ip.ddinterInteraction,
                            twosides: ip.interaction,
                            clinicalExplanation: ip.clinicalExplanation,
                            firstName: ip.firstIngredientName || ip.firstIngredientRxNormCui,
                            secondName: ip.secondIngredientName || ip.secondIngredientRxNormCui,
                            isUnmapped: false,
                            isIngredientPairSelected: true,
                          });
                          return (
                            <div
                              key={`${ip.firstIngredientRxNormCui}-${ip.secondIngredientRxNormCui}`}
                              className="rounded border border-[var(--egise-border)] bg-[var(--egise-card)] p-2.5 print:border-slate-200"
                            >
                              <div className="flex flex-wrap items-center justify-between gap-2 pb-1.5">
                                <span className="font-semibold text-[var(--egise-text)] print:text-black">
                                  {ip.firstIngredientName || ip.firstIngredientRxNormCui} ×{" "}
                                  {ip.secondIngredientName || ip.secondIngredientRxNormCui}
                                </span>
                                {ip.ddinterInteraction ? (
                                  <SeverityBadge type="ddinter" level={ip.ddinterInteraction.level} size="sm" />
                                ) : (
                                  <span className="text-[11px] text-[var(--egise-text-muted)]">No DDInter record</span>
                                )}
                              </div>
                              <dl className="space-y-1 text-[11px]">
                                {ipQuestions.map((iq) => (
                                  <div key={iq.key}>
                                    <dt className="inline font-semibold text-[var(--egise-text)] print:text-black">
                                      Q{iq.qNumber}:{" "}
                                    </dt>
                                    <dd className="inline text-[var(--egise-text-secondary)] print:text-slate-700">
                                      {iq.answer}
                                    </dd>
                                  </div>
                                ))}
                              </dl>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </section>

        {/* Section 4: Consolidated Evidence & Sources */}
        {consolidatedReportSources.length > 0 && (
          <section
            aria-labelledby="report-sources-heading"
            className="space-y-3 border-t border-[var(--egise-border)] pt-6 print:border-slate-300"
          >
            <h3 id="report-sources-heading" className="text-sm font-semibold text-[var(--egise-text)] print:text-black">
              Evidence &amp; Sources
            </h3>
            <ul className="space-y-1.5 text-xs text-[var(--egise-text-secondary)] print:text-slate-700">
              {consolidatedReportSources.map((src, index) => {
                const href = safeHttpUrl(src.sourceUrl);
                return (
                  <li key={`${src.sourceName}-${src.sourceUrl ?? ""}-${src.sourceSection ?? ""}-${index}`}>
                    <strong className="text-[var(--egise-text)] print:text-black">{src.sourceName}</strong>
                    {src.sourceVersion ? ` (${src.sourceVersion})` : ""}
                    {src.sourceSection ? ` — ${src.sourceSection}` : ""}
                    {href ? (
                      <>
                        {" — "}
                        <a
                          href={href}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="break-all font-medium text-[var(--egise-primary)] underline print:text-blue-700"
                        >
                          {href}
                        </a>
                      </>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          </section>
        )}

        {/* Section 5: Institutional Disclaimer */}
        <aside
          aria-label="Clinical disclaimer"
          className="border-t border-[var(--egise-border)] pt-6 text-xs leading-relaxed text-[var(--egise-text-secondary)] print:border-slate-300 print:text-slate-600"
        >
          <p>
            <strong className="text-[var(--egise-text)] print:text-black">Important:</strong>{" "}
            This report summarizes indexed drug-interaction and pharmacovigilance evidence. It does not replace professional medical advice, diagnosis, or treatment decisions.
          </p>
        </aside>
      </article>
    </div>
  );
}
