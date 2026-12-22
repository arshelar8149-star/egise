import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function read(relPath: string): string {
  return fs.readFileSync(path.join(REPO_ROOT, relPath), "utf8");
}

function main() {
  console.log("=== Phase 30: 2 HIGH A11y + 9 MEDIUM UI/Safety Regression Tests ===");

  // 1. HIGH: InteractionMatrix keyboard/screen-reader accessibility
  const matrix = read("frontend/src/components/matrix/InteractionMatrix.tsx");
  assert.ok(matrix.includes('aria-label="Pairwise medication interaction matrix"'));
  assert.ok(matrix.includes('<caption className="sr-only">'));
  assert.ok(matrix.includes('scope="col"'));
  assert.ok(matrix.includes('scope="row"'));
  assert.ok(matrix.includes('type="button"') && matrix.includes("onClick={() => onSelectPair(pairResult, rowMed, colMed)}"));
  assert.ok(!matrix.includes("<td\n                        key={colKey}\n                        onClick="));
  assert.ok(matrix.includes("do not establish causality"));

  // 2. HIGH + MEDIUM: InteractionNetwork A11y, unmapped distinction & filter alignment
  const network = read("frontend/src/components/network/InteractionNetwork.tsx");
  assert.ok(network.includes('role="img"'));
  assert.ok(network.includes("<title>Medication interaction network graph</title>"));
  assert.ok(network.includes('role="button"') && network.includes("tabIndex={0}"));
  assert.ok(network.includes('e.key === "Enter" || e.key === " "'));
  assert.ok(network.includes('"NO_EVIDENCE"'));
  assert.ok(network.includes("Unmapped concept — ingredients not resolved"));
  assert.ok(network.includes('strokeDasharray: isUnmapped ? "6 4" : undefined'));
  assert.ok(network.includes("do not\n              establish causality") || network.includes("do not establish causality"));

  // 3 & 4. MEDIUM: DashboardPage semantic buttons (no nested interactive controls) + 375px badge
  const dashboard = read("frontend/src/pages/DashboardPage.tsx");
  assert.ok(!dashboard.includes('role="button"'), "DashboardPage must not use div role=button wrappers");
  assert.ok(dashboard.includes("<article") && dashboard.includes("min-w-0") && dashboard.includes("md:shrink-0"));

  // 5. MEDIUM: MedicationSearch abort guard before state/loading updates
  const medSearch = read("frontend/src/components/analyzer/MedicationSearch.tsx");
  assert.ok(medSearch.includes("if (abortController.signal.aborted) {\n          return;\n        }"));
  assert.ok(medSearch.includes("if (!abortController.signal.aborted) {\n          setIsSearching(false);\n        }"));

  // 6. MEDIUM: DrugInformationPage URL provenance persistence (collision safety on reload)
  const drugInfo = read("frontend/src/pages/DrugInformationPage.tsx");
  assert.ok(drugInfo.includes('params?.get("namespace")'));
  assert.ok(drugInfo.includes('currentSearch.set("namespace", resolvedNs)'));
  assert.ok(drugInfo.includes('currentSearch.set("source", provenance.source)'));
  assert.ok(drugInfo.includes('currentSearch.set("name", resolvedName)'));

  // 7. MEDIUM: HistoryPage pagination AbortController & request-id guard
  const history = read("frontend/src/pages/HistoryPage.tsx");
  const client = read("frontend/src/api/client.ts");
  assert.ok(client.includes("signal?: AbortSignal") && client.includes("signal,\n      headers:"));
  assert.ok(history.includes("historyAbortRef") && history.includes("historyRequestIdRef"));

  // 8 & 9. MEDIUM: ReportPage unmapped distinction, light-mode contrast, URL wrapping
  const report = read("frontend/src/pages/ReportPage.tsx");
  assert.ok(report.includes("Unmapped Concept"));
  assert.ok(report.includes("Pharmacovigilance evaluation unavailable"));
  assert.ok(report.includes("text-rose-700 dark:text-rose-400"));
  assert.ok(report.includes("text-orange-700 dark:text-orange-400"));
  assert.ok(report.includes("text-cyan-700 dark:text-cyan-400"));
  assert.ok(report.includes("break-all"));

  // 10. MEDIUM: ResultsPage tab ARIA & /matrix|/network pathname sync + typo fix
  const results = read("frontend/src/pages/ResultsPage.tsx");
  for (const id of ["pairs", "matrix", "network", "drugs"]) {
    assert.ok(results.includes(`id="tab-${id}"`), `Missing tab-${id}`);
    assert.ok(results.includes(`aria-controls="panel-${id}"`), `Missing aria-controls panel-${id}`);
    assert.ok(results.includes(`id="panel-${id}"`), `Missing panel-${id}`);
  }
  assert.ok(results.includes('window.location.pathname === "/matrix"'));
  assert.ok(results.includes('onSelectDrug={() => handleTabSelect("drugs")}'));
  assert.ok(!results.includes("An\n                    DDInter") && !results.includes("An DDInter"));

  console.log("  ✓ All Phase 30 HIGH A11y + MEDIUM UI/safety assertions passed.");
}

main();
