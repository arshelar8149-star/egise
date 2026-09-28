import { findPairResultForPair, generateUniquePairs, getRiskLevel } from "../lib/utils";
import type { ActiveView, Medication, PairResult } from "../types";
import SeverityBadge from "../components/common/SeverityBadge";

type ReportPageProps = {
  selectedMedications: Medication[];
  pairResults: PairResult[];
  twosidesCount: number;
  onNavigate: (view: ActiveView) => void;
};

export default function ReportPage({
  selectedMedications,
  pairResults,
  twosidesCount,
  onNavigate,
}: ReportPageProps) {
  const hasData = selectedMedications.length >= 2;
  const count = selectedMedications.length;
  const pairs = generateUniquePairs(selectedMedications);
  const pairCount = pairs.length;

  const ddinterPairs = pairResults.filter((p) => Boolean(p.ddinterInteraction));
  const majorCount = ddinterPairs.filter((p) => p.ddinterInteraction?.level === "Major").length;
  const moderateCount = ddinterPairs.filter((p) => p.ddinterInteraction?.level === "Moderate").length;

  function handlePrint() {
    window.print();
  }

  if (!hasData) {
    return (
      <div className="rounded-3xl border border-slate-800 bg-[#0E1522] p-12 text-center space-y-4">
        <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-cyan-500/10 text-cyan-400">
          <svg className="h-7 w-7" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeWidth={1.8}
              d="M9 17v-2m3 2v-4m3 4v-6m2 10H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z"
            />
          </svg>
        </div>
        <h2 className="text-xl font-bold text-white">
          No Active Polypharmacy Regimen to Report
        </h2>
        <p className="mx-auto max-w-md text-xs text-slate-400">
          Please add at least 2 medications in the Polypharmacy Analyzer and run an interaction check
          to generate an institutional summary report.
        </p>
        <button
          type="button"
          onClick={() => onNavigate("analyzer")}
          className="rounded-xl bg-cyan-600 px-5 py-2.5 text-xs font-bold text-white shadow-lg hover:bg-cyan-500 transition"
        >
          Go to Polypharmacy Analyzer →
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-8">
      {/* Action Bar (Hidden on print) */}
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-800 pb-4 print:hidden">
        <div>
          <h1 className="text-2xl font-black text-white">
            Polypharmacy Evaluation Report
          </h1>
          <p className="text-xs text-slate-400">
            Clinical research summary formatted for review and documentation.
          </p>
        </div>

        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => onNavigate("results")}
            className="rounded-xl border border-slate-700 bg-slate-800 px-4 py-2 text-xs font-semibold text-slate-300 hover:bg-slate-700 transition"
          >
            ← Back to Results
          </button>
          <button
            type="button"
            onClick={handlePrint}
            className="flex items-center gap-2 rounded-xl bg-gradient-to-r from-cyan-600 to-blue-600 px-4 py-2 text-xs font-bold text-white shadow-lg hover:from-cyan-500 hover:to-blue-500 transition active:scale-95"
          >
            <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M17 17h2a2 2 0 002-2v-4a2 2 0 00-2-2H5a2 2 0 00-2 2v4a2 2 0 002 2h2m2 4h6a2 2 0 002-2v-4a2 2 0 00-2-2H9a2 2 0 00-2 2v4a2 2 0 002 2zm8-12V5a2 2 0 00-2-2H9a2 2 0 00-2 2v4h10z" />
            </svg>
            <span>Print / Export PDF</span>
          </button>
        </div>
      </div>

      {/* Printable Report Canvas */}
      <div className="rounded-3xl border border-slate-800 bg-[#0E1522] p-8 shadow-2xl space-y-8 print:border-none print:bg-white print:p-0 print:text-black">
        {/* Report Header */}
        <div className="border-b border-slate-800 pb-6 print:border-slate-300">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
            <div>
              <div className="flex items-center gap-2">
                <span className="text-xl font-black tracking-tight text-white print:text-black">
                  EGISE PLATFORM
                </span>
                <span className="rounded bg-cyan-950 px-2 py-0.5 text-[10px] font-bold text-cyan-400 uppercase ring-1 ring-cyan-800 print:text-blue-800 print:bg-blue-50 print:ring-blue-300">
                  Polypharmacy Dossier
                </span>
              </div>
              <p className="text-xs text-slate-400 print:text-slate-600 mt-1">
                Enhanced Graph Interaction & Safety Engine • Research Decision-Support
              </p>
            </div>

            <div className="text-right text-xs text-slate-400 print:text-slate-600">
              <p>Generated: <strong className="text-slate-200 print:text-black">{new Date().toLocaleString()}</strong></p>
              <p className="font-mono text-[11px]">Evaluation Engine: v0.1.0-clinical</p>
            </div>
          </div>
        </div>

        {/* Section 1: Executive Summary */}
        <div className="space-y-3">
          <h3 className="text-xs font-bold tracking-wider uppercase text-cyan-400 print:text-blue-700">
            1. Regimen Overview & Synthesis Metrics
          </h3>
          <div className="grid gap-4 sm:grid-cols-4 text-xs">
            <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-4 print:border-slate-300 print:bg-slate-50">
              <span className="text-slate-400 print:text-slate-600 text-[10px] uppercase font-bold">Medications</span>
              <p className="text-2xl font-black text-white print:text-black mt-1">{count}</p>
            </div>
            <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-4 print:border-slate-300 print:bg-slate-50">
              <span className="text-slate-400 print:text-slate-600 text-[10px] uppercase font-bold">Pairs Evaluated</span>
              <p className="text-2xl font-black text-white print:text-black mt-1">{pairCount}</p>
            </div>
            <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-4 print:border-slate-300 print:bg-slate-50">
              <span className="text-slate-400 print:text-slate-600 text-[10px] uppercase font-bold">DDInter Findings</span>
              <p className="text-2xl font-black text-white print:text-black mt-1">{ddinterPairs.length}</p>
              <span className="text-[10px] text-rose-400 print:text-red-600">{majorCount} Major, {moderateCount} Moderate</span>
            </div>
            <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-4 print:border-slate-300 print:bg-slate-50">
              <span className="text-slate-400 print:text-slate-600 text-[10px] uppercase font-bold">TWOSIDES Signals</span>
              <p className="text-2xl font-black text-white print:text-black mt-1">{twosidesCount}</p>
              <span className="text-[10px] text-cyan-400 print:text-blue-600">FAERS Registry Matches</span>
            </div>
          </div>
        </div>

        {/* Section 2: Regimen Medication Roster */}
        <div className="space-y-3">
          <h3 className="text-xs font-bold tracking-wider uppercase text-cyan-400 print:text-blue-700">
            2. Included Medications (RxNorm SCD Roster)
          </h3>
          <div className="rounded-xl border border-slate-800 overflow-hidden print:border-slate-300">
            <table className="w-full text-left text-xs border-collapse">
              <thead className="bg-[#121A2B] print:bg-slate-100 text-slate-300 print:text-black border-b border-slate-800 print:border-slate-300">
                <tr>
                  <th className="p-3">#</th>
                  <th className="p-3">Medication Name</th>
                  <th className="p-3">Generic Name</th>
                  <th className="p-3">RxNorm CUI</th>
                  <th className="p-3">Classification</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/80 print:divide-slate-200 text-slate-300 print:text-black">
                {selectedMedications.map((med, i) => (
                  <tr key={med.rxNormCui}>
                    <td className="p-3 font-bold text-slate-400 print:text-slate-600">{i + 1}</td>
                    <td className="p-3 font-semibold text-white print:text-black">{med.name}</td>
                    <td className="p-3 text-slate-400 print:text-slate-600">{med.genericName || "—"}</td>
                    <td className="p-3 font-mono text-cyan-300 print:text-blue-700">{med.rxNormCui}</td>
                    <td className="p-3 text-slate-400 print:text-slate-600">{med.classification}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        {/* Section 3: Pairwise Evidence Findings */}
        <div className="space-y-3">
          <h3 className="text-xs font-bold tracking-wider uppercase text-cyan-400 print:text-blue-700">
            3. Detailed Pairwise Interaction Analysis
          </h3>
          <div className="space-y-4">
            {pairs.map((pair, idx) => {
              const pairResult = findPairResultForPair(pairResults, pair.first, pair.second);
              const ddinter = pairResult?.ddinterInteraction;
              const twosides = pairResult?.interaction;
              const clinicalExplanation = pairResult?.clinicalExplanation;
              const risk = getRiskLevel(twosides);

              return (
                <div
                  key={`${pair.first.rxNormCui}-${pair.second.rxNormCui}`}
                  className="rounded-xl border border-slate-800 bg-[#121A2B]/80 p-5 space-y-3 print:border-slate-300 print:bg-white"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800/80 pb-3 print:border-slate-200">
                    <div className="font-bold text-sm text-white print:text-black">
                      Pair #{idx + 1}: {pair.first.name} × {pair.second.name}
                    </div>
                    <div className="flex items-center gap-2">
                      {ddinter ? (
                        <SeverityBadge type="ddinter" level={ddinter.level} size="sm" />
                      ) : twosides ? (
                        <SeverityBadge type="twosides" risk={risk} size="sm" />
                      ) : (
                        <span className="text-xs text-slate-500">No supported evidence</span>
                      )}
                    </div>
                  </div>

                  {/* Findings breakdown */}
                  <div className="grid gap-4 sm:grid-cols-2 text-xs">
                    {/* DDInter */}
                    <div className="rounded-lg border border-slate-800 bg-slate-900/60 p-3 print:border-slate-200 print:bg-slate-50">
                      <span className="font-bold text-orange-400 print:text-orange-700">DDInter Clinical Evidence</span>
                      {ddinter ? (
                        <p className="mt-1 text-slate-300 print:text-slate-800">
                          Identified interaction between {ddinter.drugA} and {ddinter.drugB} ({ddinter.level}). Source: {ddinter.sourceName}.
                        </p>
                      ) : (
                        <p className="mt-1 text-slate-500 italic">No entry in DDInter repository.</p>
                      )}
                    </div>

                    {/* TWOSIDES */}
                    <div className="rounded-lg border border-slate-800 bg-slate-900/60 p-3 print:border-slate-200 print:bg-slate-50">
                      <span className="font-bold text-cyan-400 print:text-blue-700">TWOSIDES Pharmacovigilance Signal</span>
                      {twosides ? (
                        <p className="mt-1 text-slate-300 print:text-slate-800">
                          {twosides.eventCount.toLocaleString()} events across {twosides.conditionCount} conditions. Max PRR: {twosides.maxPrr}.
                        </p>
                      ) : (
                        <p className="mt-1 text-slate-500 italic">No co-reporting signal in TWOSIDES.</p>
                      )}
                    </div>
                  </div>

                  {/* Clinical explanation if available */}
                  {clinicalExplanation && (
                    <div className="rounded-lg border border-cyan-900/40 bg-cyan-950/20 p-3 text-xs space-y-1 print:border-slate-200 print:bg-slate-50">
                      <span className="font-bold text-cyan-300 print:text-blue-800">Clinical Narrative:</span>
                      <p className="text-slate-300 print:text-slate-800">{clinicalExplanation.whatMayHappen}</p>
                      <p className="text-slate-400 print:text-slate-600">Action: {clinicalExplanation.recommendedAction}</p>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>

        {/* Section 4: Institutional Disclaimer */}
        <div className="border-t border-slate-800 pt-6 text-[11px] text-slate-400 print:border-slate-300 print:text-slate-600 leading-relaxed space-y-2">
          <p className="font-bold text-slate-300 print:text-black">Institutional Research Disclaimer:</p>
          <p>
            This document is automatically compiled by the EGISE Drug Interaction & Polypharmacy Platform for academic
            research and clinical decision-support. Information is synthesized from NIH RxNorm, DDInter, and TWOSIDES
            databases. Pharmacovigilance signals reflect reporting registries and do not establish clinical causality.
            This report does not constitute a prescription, clinical diagnosis, or replacement for evaluation by a qualified medical professional.
          </p>
        </div>
      </div>
    </div>
  );
}
