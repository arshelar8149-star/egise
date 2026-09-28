import DisclaimerBanner from "../components/layout/DisclaimerBanner";

export default function AboutPage() {
  return (
    <div className="space-y-12">
      {/* Header */}
      <div>
        <div className="flex items-center gap-2">
          <span className="h-2 w-2 rounded-full bg-cyan-400" />
          <p className="text-xs font-bold tracking-widest text-cyan-400 uppercase">
            Platform Dossier
          </p>
        </div>
        <h1 className="mt-1 text-2xl font-black text-white sm:text-3xl">
          About EGISE Platform
        </h1>
        <p className="mt-2 text-xs leading-relaxed text-slate-400 max-w-3xl">
          Enhanced Graph Interaction & Safety Engine (EGISE) is a dedicated research platform designed to
          illuminate combinatorial medication risks across complex polypharmacy regimens.
        </p>
      </div>

      {/* Purpose & Mission */}
      <div className="grid gap-8 lg:grid-cols-2">
        <div className="rounded-2xl border border-slate-800 bg-[#0E1522] p-6 shadow-xl space-y-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-cyan-500/10 text-cyan-400 ring-1 ring-cyan-500/30">
              <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
              </svg>
            </div>
            <h3 className="text-base font-bold text-white">
              Platform Purpose
            </h3>
          </div>
          <p className="text-xs leading-relaxed text-slate-300">
            As global populations age, concurrent administration of five or more medications (polypharmacy) has become
            standard clinical reality. However, traditional drug interaction checkers evaluate pairs in isolation,
            frequently missing multi-drug synergistic adverse event patterns.
          </p>
          <p className="text-xs leading-relaxed text-slate-300">
            EGISE provides an institutional framework to systematically evaluate all $n(n-1)/2$ combinations in a regimen,
            correlating curated peer-reviewed literature classifications with empirical post-marketing registry signals.
          </p>
        </div>

        {/* Technical Architecture */}
        <div className="rounded-2xl border border-slate-800 bg-[#0E1522] p-6 shadow-xl space-y-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-blue-500/10 text-blue-400 ring-1 ring-blue-500/30">
              <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M10 20l4-16m4 4l4 4-4 4M6 16l-4-4 4-4" />
              </svg>
            </div>
            <h3 className="text-base font-bold text-white">
              System Architecture
            </h3>
          </div>
          <p className="text-xs leading-relaxed text-slate-300">
            The platform is built on an enterprise-grade architecture:
          </p>
          <ul className="list-disc space-y-1.5 pl-4 text-xs text-slate-300">
            <li>
              <strong className="text-white">API Service:</strong> Node.js, Express 5, TypeScript, Mongoose 8.
            </li>
            <li>
              <strong className="text-white">Database Store:</strong> MongoDB hosting indexed collections for RxNorm
              clinical drugs, ingredient containment mappings, DDInter classifications, and TWOSIDES summaries.
            </li>
            <li>
              <strong className="text-white">Frontend Web Client:</strong> React 19, TypeScript, Vite 6, Tailwind CSS v4.
            </li>
            <li>
              <strong className="text-white">Ontology Standards:</strong> Unified Medical Language System (UMLS) and
              U.S. National Library of Medicine RxNorm CUIs.
            </li>
          </ul>
        </div>
      </div>

      {/* Processing Pipeline Diagram */}
      <div className="rounded-2xl border border-slate-800 bg-[#0E1522] p-6 shadow-xl space-y-5">
        <h3 className="text-base font-bold text-white">
          Data Pipeline & Interaction Resolution Flow
        </h3>

        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5 text-xs">
          <div className="rounded-xl border border-slate-800 bg-[#121A2B] p-4 text-center space-y-1.5">
            <span className="flex h-6 w-6 mx-auto items-center justify-center rounded-full bg-cyan-500/20 text-[11px] font-bold text-cyan-300">1</span>
            <p className="font-bold text-white">SCD Selection</p>
            <p className="text-[11px] text-slate-400">Search standardized RxNorm Clinical Drug terms</p>
          </div>

          <div className="rounded-xl border border-slate-800 bg-[#121A2B] p-4 text-center space-y-1.5">
            <span className="flex h-6 w-6 mx-auto items-center justify-center rounded-full bg-cyan-500/20 text-[11px] font-bold text-cyan-300">2</span>
            <p className="font-bold text-white">Ingredient Bridge</p>
            <p className="text-[11px] text-slate-400">Map clinical drugs to pharmacological active ingredients</p>
          </div>

          <div className="rounded-xl border border-slate-800 bg-[#121A2B] p-4 text-center space-y-1.5">
            <span className="flex h-6 w-6 mx-auto items-center justify-center rounded-full bg-cyan-500/20 text-[11px] font-bold text-cyan-300">3</span>
            <p className="font-bold text-white">Pair Combinatorics</p>
            <p className="text-[11px] text-slate-400">Compute canonical sorted pairs for all ingredients</p>
          </div>

          <div className="rounded-xl border border-slate-800 bg-[#121A2B] p-4 text-center space-y-1.5">
            <span className="flex h-6 w-6 mx-auto items-center justify-center rounded-full bg-cyan-500/20 text-[11px] font-bold text-cyan-300">4</span>
            <p className="font-bold text-white">Dual Verification</p>
            <p className="text-[11px] text-slate-400">Query DDInter curated DDIs and TWOSIDES PRR signals</p>
          </div>

          <div className="rounded-xl border border-slate-800 bg-[#121A2B] p-4 text-center space-y-1.5">
            <span className="flex h-6 w-6 mx-auto items-center justify-center rounded-full bg-cyan-500/20 text-[11px] font-bold text-cyan-300">5</span>
            <p className="font-bold text-white">Clinical Guidance</p>
            <p className="text-[11px] text-slate-400">Synthesize evidence-backed monitoring recommendations</p>
          </div>
        </div>
      </div>

      {/* Safety Limitations */}
      <DisclaimerBanner />
    </div>
  );
}
