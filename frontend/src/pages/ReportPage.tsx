import { useMemo } from "react";
import { consolidateSources, normalizeSourceKey } from "../lib/evidenceSources";
import {
  buildPairResultLookupMap,
  generateUniquePairs,
  getRiskLevel,
  lookupPairResult,
} from "../lib/utils";
import { VIEW_ROUTES } from "../lib/navigation";
import type { ActiveView, Medication, PairResult } from "../types";
import SeverityBadge from "../components/common/SeverityBadge";

type ReportPageProps = {
  selectedMedications: Medication[];
  pairResults: PairResult[];
  twosidesCount: number;
  hasAnalyzed: boolean;
  onNavigate: (view: ActiveView) => void;
};

export default function ReportPage({
  selectedMedications,
  pairResults,
  twosidesCount,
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
    const byKey = new Map<string, { sourceName: string; sourceVersion?: string; sourceUrl?: string }>();
    for (const pr of pairResults) {
      for (const src of consolidateSources({
        ddinter: pr.ddinterInteraction,
        twosides: pr.interaction,
        clinicalSource: pr.clinicalExplanation?.clinicalSource,
        structuredAnswers: pr.clinicalExplanation?.answers,
      })) {
        const key = normalizeSourceKey(src.sourceName, src.sourceUrl, undefined);
        if (!byKey.has(key)) {
          byKey.set(key, {
            sourceName: src.sourceName,
            sourceVersion: src.sourceVersion,
            sourceUrl: src.sourceUrl,
          });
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
      <div className="space-y-4 rounded-2xl border border-[var(--egise-border)] bg-[var(--egise-card)] p-12 text-center shadow-sm">
        <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-[var(--egise-primary-soft)] text-[var(--egise-primary)]">
          <svg className="h-7 w-7" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeWidth={1.8}
              d="M9 17v-2m3 2v-4m3 4v-6m2 10H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z"
            />
          </svg>
        </div>
        <h2 className="text-xl font-bold text-[var(--egise-text)]">
          No Medication Analysis to Report
        </h2>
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
      </div>
    );
  }

  return (
    <div className="space-y-8">
      {/* Action Bar (Hidden on print) */}
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[var(--egise-border)] pb-4 print:hidden">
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
            className="rounded-xl border border-[var(--egise-border)] bg-[var(--egise-card)] px-4 py-2 text-xs font-semibold text-[var(--egise-text-secondary)] transition hover:bg-[var(--egise-card-hover)]"
          >
            ← Back to Results
          </a>
          <button
            type="button"
            onClick={handlePrint}
            className="flex items-center gap-2 rounded-xl bg-[var(--egise-primary)] px-4 py-2 text-xs font-bold text-white shadow-sm transition hover:opacity-90 active:scale-95"
          >
            <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M17 17h2a2 2 0 002-2v-4a2 2 0 00-2-2H5a2 2 0 00-2 2v4a2 2 0 002 2h2m2 4h6a2 2 0 002-2v-4a2 2 0 00-2-2H9a2 2 0 00-2 2v4a2 2 0 002 2zm8-12V5a2 2 0 00-2-2H9a2 2 0 00-2 2v4h10z" />
            </svg>
            <span>Print / Export PDF</span>
          </button>
        </div>
      </div>

      {/* Printable Report Canvas */}
      <div className="space-y-8 rounded-2xl border border-[var(--egise-border)] bg-[var(--egise-card)] p-8 shadow-sm print:border-none print:bg-white print:p-0 print:text-black">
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
        <div className="space-y-3">
          <h3 className="text-sm font-semibold text-[var(--egise-text)] print:text-black">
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
              <span className="text-xs font-semibold text-rose-400 print:text-red-600">{majorCount} Major, {moderateCount} Moderate</span>
            </div>
            <div className="rounded-xl border border-[var(--egise-border)] bg-[var(--egise-background)] p-4 print:border-slate-300 print:bg-slate-50">
              <span className="text-xs font-bold uppercase text-[var(--egise-text-secondary)] print:text-slate-600">TWOSIDES signals</span>
              <p className="mt-1 text-2xl font-black text-[var(--egise-text)] print:text-black">{twosidesCount}</p>
            </div>
          </div>
        </div>

        {/* Section 2: Regimen Medication Roster */}
        <div className="space-y-3">
          <h3 className="text-sm font-semibold text-[var(--egise-text)] print:text-black">
            Medications Analyzed
          </h3>
          <div className="overflow-x-auto rounded-xl border border-[var(--egise-border)] print:border-slate-300">
            <table className="w-full min-w-[480px] text-left text-xs border-collapse">
              <thead className="border-b border-[var(--egise-border)] bg-[var(--egise-background)] text-[var(--egise-text)] print:border-slate-300 print:bg-slate-100 print:text-black">
                <tr>
                  <th className="p-3">#</th>
                  <th className="p-3">Medication</th>
                  <th className="p-3">Generic Name</th>
                  <th className="p-3">RxNorm CUI</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--egise-border)] text-[var(--egise-text-secondary)] print:divide-slate-200 print:text-black">
                {selectedMedications.map((med, i) => (
                  <tr key={med.rxNormCui}>
                    <td className="p-3 font-bold text-[var(--egise-text-muted)] print:text-slate-600">{i + 1}</td>
                    <td className="p-3 font-semibold text-[var(--egise-text)] print:text-black">{med.name}</td>
                    <td className="p-3 text-[var(--egise-text-secondary)] print:text-slate-600">{med.genericName || "—"}</td>
                    <td className="p-3 font-mono text-[var(--egise-primary)] print:text-blue-700">{med.rxNormCui}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        {/* Section 3: Pairwise Evidence Findings */}
        <div className="space-y-3">
          <h3 className="text-sm font-semibold text-[var(--egise-text)] print:text-black">
            Interaction Evidence
          </h3>
          <div className="space-y-4">
            {pairs.map((pair, idx) => {
              const pairResult = lookupPairResult(pairResultLookup, pair.first, pair.second);
              const ddinter = pairResult?.ddinterInteraction;
              const twosides = pairResult?.interaction;
              const clinicalExplanation = pairResult?.clinicalExplanation;
              const risk = getRiskLevel(twosides);

              return (
                <div
                  key={`${pair.first.rxNormCui}-${pair.second.rxNormCui}`}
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
                      ) : (
                        <span className="text-xs text-[var(--egise-text-muted)]">No supported evidence</span>
                      )}
                    </div>
                  </div>

                  {/* Findings breakdown */}
                  <div className="grid gap-4 sm:grid-cols-2 text-xs">
                    {/* DDInter */}
                    <div className="rounded-lg border border-[var(--egise-border)] bg-[var(--egise-background)] p-3 print:border-slate-200 print:bg-slate-50">
                      <span className="font-bold text-orange-400 print:text-orange-700">DDInter Clinical Evidence</span>
                      {ddinter ? (
                        <p className="mt-1 text-[var(--egise-text-secondary)] print:text-slate-800">
                          Identified interaction between {ddinter.drugA} and {ddinter.drugB} ({ddinter.level}).
                        </p>
                      ) : (
                        <p className="mt-1 italic text-[var(--egise-text-muted)]">No supported interaction record found in DDInter.</p>
                      )}
                    </div>

                    {/* TWOSIDES */}
                    <div className="rounded-lg border border-[var(--egise-border)] bg-[var(--egise-background)] p-3 print:border-slate-200 print:bg-slate-50">
                      <span className="font-bold text-cyan-400 print:text-blue-700">TWOSIDES Pharmacovigilance Signal</span>
                      {twosides ? (
                        <p className="mt-1 text-[var(--egise-text-secondary)] print:text-slate-800">
                          {twosides.eventCount.toLocaleString()} events across {twosides.conditionCount} conditions. Max PRR: {twosides.maxPrr}.
                        </p>
                      ) : (
                        <p className="mt-1 italic text-[var(--egise-text-muted)]">No pharmacovigilance signal found in TWOSIDES.</p>
                      )}
                    </div>
                  </div>

                  {/* Clinical explanation if available */}
                  {clinicalExplanation && (
                    <div className="space-y-1 rounded-lg border border-[var(--egise-primary)]/25 bg-[var(--egise-primary-soft)] p-3 text-xs print:border-slate-200 print:bg-slate-50">
                      <span className="font-bold text-[var(--egise-primary)] print:text-blue-800">Clinical Narrative:</span>
                      <p className="text-[var(--egise-text-secondary)] print:text-slate-800">{clinicalExplanation.whatMayHappen}</p>
                      <p className="text-[var(--egise-text-muted)] print:text-slate-600">Action: {clinicalExplanation.recommendedAction}</p>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>

        {/* Section 4: Consolidated Evidence & Sources */}
        {consolidatedReportSources.length > 0 && (
          <div className="space-y-3 border-t border-[var(--egise-border)] pt-6 print:border-slate-300">
            <h3 className="text-sm font-semibold text-[var(--egise-text)] print:text-black">
              Evidence &amp; Sources
            </h3>
            <ul className="space-y-1.5 text-xs text-[var(--egise-text-secondary)] print:text-slate-700">
              {consolidatedReportSources.map((src) => (
                <li key={`${src.sourceName}-${src.sourceUrl ?? ""}`}>
                  <strong className="text-[var(--egise-text)] print:text-black">{src.sourceName}</strong>
                  {src.sourceVersion ? ` (${src.sourceVersion})` : ""}
                  {src.sourceUrl ? ` — ${src.sourceUrl}` : ""}
                </li>
              ))}
            </ul>
          </div>
        )}

        {/* Section 5: Institutional Disclaimer */}
        <div className="border-t border-[var(--egise-border)] pt-6 text-xs leading-relaxed text-[var(--egise-text-secondary)] print:border-slate-300 print:text-slate-600">
          <p>
            <strong className="text-[var(--egise-text)] print:text-black">Important:</strong>{" "}
            This report summarizes indexed drug-interaction and pharmacovigilance evidence. It does not replace professional medical advice, diagnosis, or treatment decisions.
          </p>
        </div>
      </div>
    </div>
  );
}
