import { VIEW_ROUTES } from "../../lib/navigation";
import type { ActiveView } from "../../types";

type FooterProps = {
  onNavigate: (view: ActiveView) => void;
};

export default function Footer({ onNavigate }: FooterProps) {
  return (
    <footer className="mt-20 border-t border-[var(--egise-border)] bg-[var(--egise-background)] text-[var(--egise-text-secondary)]">
      <div className="mx-auto max-w-7xl px-4 py-12 sm:px-6 lg:px-8">
        <div className="grid grid-cols-1 gap-8 md:grid-cols-4">
          {/* Brand info */}
          <div className="space-y-3 md:col-span-2">
            <div className="flex items-center gap-2.5">
              <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-[var(--egise-primary-soft)] text-[var(--egise-primary)] ring-1 ring-[var(--egise-border)]">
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
                    d="M19.428 15.428a2 2 0 00-1.022-.547l-2.387-.477a6 6 0 00-3.86.517l-.318.158a6 6 0 01-3.86.517L6.05 15.21a2 2 0 00-1.806.547M8 4h8l-1 1v5.172a2 2 0 00.586 1.414l5 5c1.26 1.26.367 3.414-1.415 3.414H4.828c-1.782 0-2.674-2.154-1.414-3.414l5-5A2 2 0 009 10.172V5L8 4z"
                  />
                </svg>
              </div>

              <span className="text-base font-extrabold tracking-tight text-[var(--egise-text)]">
                AEGIS Platform
              </span>
            </div>

            <p className="max-w-md text-xs leading-relaxed text-[var(--egise-text-secondary)]">
              AEGIS is a research-oriented platform for exploring drug
              interaction and polypharmacy evidence.
            </p>
          </div>

          {/* Quick Links */}
          <div className="space-y-3">
            <h5 className="text-xs font-bold tracking-wider text-[var(--egise-text)] uppercase">
              Platform Views
            </h5>

            <ul className="space-y-2 text-xs">
              <li>
                <a
                  href={VIEW_ROUTES.home}
                  onClick={(e) => {
                    e.preventDefault();
                    onNavigate("home");
                  }}
                  className="text-[var(--egise-text-secondary)] transition hover:text-[var(--egise-primary)]"
                >
                  Home &amp; Overview
                </a>
              </li>

              <li>
                <a
                  href={VIEW_ROUTES.analyzer}
                  onClick={(e) => {
                    e.preventDefault();
                    onNavigate("analyzer");
                  }}
                  className="text-[var(--egise-text-secondary)] transition hover:text-[var(--egise-primary)]"
                >
                  Polypharmacy Analyzer
                </a>
              </li>

              <li>
                <a
                  href={VIEW_ROUTES.evidence}
                  onClick={(e) => {
                    e.preventDefault();
                    onNavigate("evidence");
                  }}
                  className="text-[var(--egise-text-secondary)] transition hover:text-[var(--egise-primary)]"
                >
                  Evidence Center
                </a>
              </li>

              <li>
                <a
                  href={VIEW_ROUTES.reports}
                  onClick={(e) => {
                    e.preventDefault();
                    onNavigate("reports");
                  }}
                  className="text-[var(--egise-text-secondary)] transition hover:text-[var(--egise-primary)]"
                >
                  Clinical Report View
                </a>
              </li>

              <li>
                <a
                  href={VIEW_ROUTES.about}
                  onClick={(e) => {
                    e.preventDefault();
                    onNavigate("about");
                  }}
                  className="text-[var(--egise-text-secondary)] transition hover:text-[var(--egise-primary)]"
                >
                  About AEGIS
                </a>
              </li>

              <li>
                <a
                  href={VIEW_ROUTES.help}
                  onClick={(e) => {
                    e.preventDefault();
                    onNavigate("help");
                  }}
                  className="text-[var(--egise-text-secondary)] transition hover:text-[var(--egise-primary)]"
                >
                  Help &amp; FAQ
                </a>
              </li>
            </ul>
          </div>

          {/* Evidence Data Sources */}
          <div className="space-y-3">
            <h5 className="text-xs font-bold tracking-wider text-[var(--egise-text)] uppercase">
              Integrated Standards
            </h5>

            <ul className="space-y-2 text-xs text-[var(--egise-text-secondary)]">
              <li className="flex items-center gap-2">
                <span className="h-1.5 w-1.5 rounded-full bg-[var(--egise-primary)]" />
                <span>RxNorm (U.S. NLM)</span>
              </li>

              <li className="flex items-center gap-2">
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                <span>DDInter Curated DDI</span>
              </li>

              <li className="flex items-center gap-2">
                <span className="h-1.5 w-1.5 rounded-full bg-amber-500" />
                <span>TWOSIDES (nSIDES / FAERS)</span>
              </li>

              <li className="flex items-center gap-2">
                <span className="h-1.5 w-1.5 rounded-full bg-indigo-500" />
                <span>Curated Clinical Guidelines</span>
              </li>
            </ul>
          </div>
        </div>

        <div className="mt-10 flex flex-col items-center justify-between border-t border-[var(--egise-border)] pt-6 text-xs text-[var(--egise-text-muted)] sm:flex-row">
          <p>
            © {new Date().getFullYear()} AEGIS Research Platform.
            Research-oriented platform for drug interaction and polypharmacy education.
          </p>

          <p className="mt-2 sm:mt-0">
            Not intended for acute clinical diagnosis or emergency management.
          </p>
        </div>
      </div>
    </footer>
  );
}
