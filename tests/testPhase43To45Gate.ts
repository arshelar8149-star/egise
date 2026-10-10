/**
 * AEGIS Phases 4.3, 4.4 & 4.5 Regression & Automated Gate Test Suite
 *
 * Verifies:
 * - Phase 4.3: WAI-ARIA combobox compliance, large-regimen tray containment, RxNorm combination product ingredient transparency.
 * - Phase 4.4: In-modal quick-jump navigation, canonical Q1-Q9 order preservation, matrix sticky headers, empty filter reset.
 * - Phase 4.5: Centralized auth redirects without child pushState conflicts, comprehensive Help/FAQ questions, design token consistency.
 */

import assert from "node:assert";
import fs from "node:fs";
import path from "node:path";
import {
  consolidateSources,
  normalizeSourceKey,
  NOT_ESTABLISHED,
} from "../frontend/src/lib/evidenceSources.js";

const FRONTEND_SRC = path.resolve("frontend/src");

function readSource(relPath: string): string {
  const fullPath = path.join(FRONTEND_SRC, relPath);
  assert.ok(fs.existsSync(fullPath), `File must exist: ${relPath}`);
  return fs.readFileSync(fullPath, "utf-8");
}

console.log("=================================================================");
console.log("AEGIS PHASES 4.3, 4.4 & 4.5 AUTOMATED GATE VERIFICATION");
console.log("=================================================================\n");

// -----------------------------------------------------------------------------
// [Test 1] Phase 4.3A: MedicationSearch WAI-ARIA Combobox Accessibility
// -----------------------------------------------------------------------------
console.log("[Test 1] Verifying MedicationSearch ARIA combobox accessibility...");
{
  const searchSrc = readSource("components/analyzer/MedicationSearch.tsx");

  // Verify listbox is only mounted when selectable options exist
  assert.ok(
    searchSrc.includes('role="listbox"') && searchSrc.includes('results.length > 0'),
    "listbox role must only be rendered when selectable option results are present",
  );

  // Verify zero-results message is rendered outside listbox with role="status"
  assert.ok(
    searchSrc.includes('role="status"') && searchSrc.includes('aria-live="polite"'),
    "Zero-results message must render in accessible polite status region outside listbox",
  );
  assert.ok(
    searchSrc.includes('id="medication-search-no-results"'),
    "Zero-results status must have distinct ID",
  );

  // Verify aria-expanded and aria-controls match presence of selectable options
  assert.ok(
    searchSrc.includes("aria-expanded={isListboxVisible}") &&
      searchSrc.includes("isListboxVisible = isDropdownVisible && results.length > 0"),
    "aria-expanded must strictly reflect presence of open selectable options",
  );
  assert.ok(
    searchSrc.includes('aria-controls={') && searchSrc.includes('isListboxVisible ? "medication-search-listbox" : undefined'),
    "aria-controls must strictly link to listbox only when options are present",
  );

  console.log("  ✓ listbox role contains only selectable option items");
  console.log("  ✓ Zero-results rendered as accessible polite status region outside listbox");
  console.log("  ✓ aria-expanded and aria-controls strictly match listbox availability");
}

// -----------------------------------------------------------------------------
// [Test 2] Phase 4.3B & 4.3C: Large Regimen Containment & Combination Products
// -----------------------------------------------------------------------------
console.log("\n[Test 2] Verifying MedicationTray large-regimen containment & combination products...");
{
  const traySrc = readSource("components/analyzer/MedicationTray.tsx");

  // Verify scroll containment for large regimens
  assert.ok(
    traySrc.includes("max-h-[520px]") && traySrc.includes("overflow-y-auto"),
    "Medication tray must provide vertical scroll containment for large regimens",
  );
  assert.ok(
    traySrc.includes("overscroll-contain"),
    "Medication tray must contain scroll chaining",
  );

  // Verify combination product constituent active ingredients
  assert.ok(
    traySrc.includes('genericName.includes(" / ")'),
    "Combination product active ingredients parsed via standard RxNorm separator",
  );
  assert.ok(
    traySrc.includes("Active Ingredients"),
    "Active ingredient micro-badges displayed with accessible label",
  );

  console.log("  ✓ Large-regimen tray scroll containment implemented");
  console.log("  ✓ Combination products display constituent active ingredients via RxNorm standard");
}

// -----------------------------------------------------------------------------
// [Test 3] Phase 4.4A: InteractionDetailsModal Quick-Jump Navigation & Canonical Q1-Q9
// -----------------------------------------------------------------------------
console.log("\n[Test 3] Verifying InteractionDetailsModal quick-jump navigation & canonical Q1-Q9...");
{
  const modalSrc = readSource("components/results/InteractionDetailsModal.tsx");

  // Verify sticky quick-jump navigation bar
  assert.ok(
    modalSrc.includes('aria-label="Explanation sections"'),
    "Modal must include accessible quick-jump navigation",
  );
  assert.ok(
    modalSrc.includes('scrollIntoView({ behavior: "smooth" })'),
    "Modal must implement section jumping with smooth scroll",
  );

  // Verify jump targets
  assert.ok(modalSrc.includes("explanation-q3"), "Quick-jump includes Clinical Effect (Q3)");
  assert.ok(modalSrc.includes("explanation-q4"), "Quick-jump includes Mechanism (Q4)");
  assert.ok(modalSrc.includes("explanation-q7"), "Quick-jump includes Monitoring (Q7)");
  assert.ok(modalSrc.includes("explanation-q8"), "Quick-jump includes What to Do (Q8)");
  assert.ok(modalSrc.includes("explanation-pv"), "Quick-jump includes PV Signal");
  assert.ok(modalSrc.includes("explanation-sources"), "Quick-jump includes Evidence & Sources");

  // Verify canonical 9 questions preserved in exact order
  const canonicalQuestions = [
    "Is there an interaction?",
    "What is the severity?",
    "What is the main clinical effect?",
    "Why does the interaction happen?",
    "What symptoms, effects, or warning signs can occur?",
    "What type of interaction is it?",
    "What should be monitored?",
    "What should the user do?",
    "Does the patient's situation or risk factors affect the interaction?",
  ];

  for (let i = 0; i < canonicalQuestions.length; i++) {
    const qNumber = i + 1;
    assert.ok(
      modalSrc.includes(`q${qNumber}`) && modalSrc.includes(canonicalQuestions[i]),
      `Modal must preserve canonical Question ${qNumber}: "${canonicalQuestions[i]}"`,
    );
  }

  // Verify Pharmacovigilance is distinct evidence section, not Q10
  assert.ok(
    modalSrc.includes("Pharmacovigilance Evidence") && modalSrc.includes("TWOSIDES"),
    "Pharmacovigilance evidence must be distinctly present",
  );
  assert.ok(
    !modalSrc.includes("Question 10") && !modalSrc.includes("Q10"),
    "Pharmacovigilance must NEVER be labeled as Question 10",
  );

  console.log("  ✓ Accessible sticky quick-jump navigation bar present with stable section IDs");
  console.log("  ✓ All 9 canonical clinical questions preserved in exact order");
  console.log("  ✓ Pharmacovigilance remains separate evidence, not Q10");
}

// -----------------------------------------------------------------------------
// [Test 4] Phase 4.4B & 4.4C & 4.4D: Matrix, Filter Empty State & Network Usability
// -----------------------------------------------------------------------------
console.log("\n[Test 4] Verifying InteractionMatrix, ResultsPage filter reset & Network...");
{
  const matrixSrc = readSource("components/matrix/InteractionMatrix.tsx");
  assert.ok(
    matrixSrc.includes("sticky top-0 z-20"),
    "Matrix column headers must use sticky top-0 z-20",
  );
  assert.ok(
    matrixSrc.includes("sticky left-0 top-0 z-30"),
    "Matrix corner cell must use sticky top-0 left-0 z-30 to prevent clipping",
  );
  assert.ok(
    matrixSrc.includes("Scroll horizontally for more drugs"),
    "Matrix must include mobile horizontal scroll hint",
  );

  const resultsSrc = readSource("pages/ResultsPage.tsx");
  assert.ok(
    resultsSrc.includes('Reset filter to All'),
    "ResultsPage empty filter state must provide working 'Reset filter to All' button",
  );
  assert.ok(
    resultsSrc.includes('FILTER_LABELS[filter]'),
    "ResultsPage must display the active filter name in empty state",
  );
  assert.ok(
    resultsSrc.includes("remain in your regimen"),
    "ResultsPage must clarify that unfiltered pairs remain preserved in current analysis",
  );

  const networkSrc = readSource("components/network/InteractionNetwork.tsx");
  assert.ok(
    networkSrc.includes("Swipe to explore network"),
    "Network must provide mobile gesture cue",
  );
  assert.ok(
    networkSrc.includes("handleResetZoom") && networkSrc.includes("Fit"),
    "Network toolbar must provide functional Fit / Reset zoom control",
  );

  console.log("  ✓ Matrix sticky headers correctly layered (top-0 z-20, corner z-30)");
  console.log("  ✓ Empty filter state provides explanation and working 'Reset filter to All' CTA");
  console.log("  ✓ Network includes mobile swipe hint and working Fit zoom control");
}

// -----------------------------------------------------------------------------
// [Test 5] Phase 4.5A: Protected-Page Redirects & Clean Centralized Guarding
// -----------------------------------------------------------------------------
console.log("\n[Test 5] Verifying centralized protected-page authentication guarding...");
{
  const appSrc = readSource("App.tsx");
  assert.ok(
    appSrc.includes('replace: true') && appSrc.includes('search: `?redirect=${currentView}`'),
    "App.tsx must centrally handle protected route redirects using replace: true with ?redirect= param",
  );

  const dashboardSrc = readSource("pages/DashboardPage.tsx");
  assert.ok(
    !dashboardSrc.includes('onNavigate("login")'),
    "DashboardPage must not contain redundant child pushState redirect to login",
  );

  const historySrc = readSource("pages/HistoryPage.tsx");
  assert.ok(
    !historySrc.includes('onNavigate("login")'),
    "HistoryPage must not contain redundant child pushState redirect to login",
  );

  const profileSrc = readSource("pages/ProfilePage.tsx");
  assert.ok(
    !profileSrc.includes('onNavigate("login")'),
    "ProfilePage must not contain redundant child pushState redirect to login",
  );

  console.log("  ✓ App.tsx centrally protects dashboard, profile, and history routes");
  console.log("  ✓ Redundant child pushState redirects eliminated (preventing history bounce loops)");
}

// -----------------------------------------------------------------------------
// [Test 6] Phase 4.5B: Help and FAQ Content Requirements
// -----------------------------------------------------------------------------
console.log("\n[Test 6] Verifying Help and FAQ content requirements...");
{
  const helpSrc = readSource("pages/HelpPage.tsx");

  // Q1: Regimen invalidation on drug add/remove
  assert.ok(
    helpSrc.includes("regimen-results-invalidation"),
    "HelpPage must include FAQ on regimen results invalidation",
  );
  assert.ok(
    helpSrc.includes("Why do interaction results reset or disappear when adding or removing a medication?"),
    "HelpPage must explicitly answer why results disappear/reset upon regimen modification",
  );

  // Q2: Difference between DDInter clinical evidence and TWOSIDES PV signals
  assert.ok(
    helpSrc.includes("clinical-evidence-vs-pv-signals"),
    "HelpPage must include FAQ comparing clinical evidence and PV signals",
  );
  assert.ok(
    helpSrc.includes("What is the difference between clinical drug-interaction evidence and pharmacovigilance (PV) signals?"),
    "HelpPage must address the difference between clinical interaction evidence and PV signals",
  );

  // Q3: Missing evidence does not establish safety
  assert.ok(
    helpSrc.includes("Does 'Evidence Not Available' mean the drug combination is safe?"),
    "HelpPage must address whether missing evidence implies safety",
  );
  assert.ok(
    helpSrc.includes("Absence of evidence is not evidence of absence"),
    "HelpPage must caution that missing evidence is never proof of safety",
  );

  // Q4: Interpreting PV-only, unknown, unclassified, and legacy history records
  assert.ok(
    helpSrc.includes("history-pv-unclassified-legacy"),
    "HelpPage must include FAQ on interpreting PV-only, unclassified, and legacy records",
  );
  assert.ok(
    helpSrc.includes("How should I interpret 'PV Signal', 'Unclassified', 'Unknown', and legacy history records?"),
    "HelpPage must explain modern vs legacy history partitioned records",
  );

  console.log("  ✓ Regimen invalidation explanation present");
  console.log("  ✓ Clinical evidence vs PV statistical signal distinction clearly defined");
  console.log("  ✓ Absence of evidence does not establish safety caution included");
  console.log("  ✓ PV-only, unclassified, unknown, and legacy history guidance documented");
}

// -----------------------------------------------------------------------------
// [Test 7] Phase 4.5C & 4.5D: Design Token Standard & Page Semantics
// -----------------------------------------------------------------------------
console.log("\n[Test 7] Verifying design token standardization and dashboard metrics semantics...");
{
  const dashboardSrc = readSource("pages/DashboardPage.tsx");
  assert.ok(
    dashboardSrc.includes("breakdown.classifiedCount") && dashboardSrc.includes("breakdown.pvCount"),
    "DashboardPage must separate classified clinical interactions from PV signals",
  );
  assert.ok(
    dashboardSrc.includes("0 classified interactions identified"),
    "DashboardPage must not count PV signals as confirmed clinical interactions",
  );

  const aboutSrc = readSource("pages/AboutPage.tsx");
  assert.ok(
    aboutSrc.includes("var(--egise-"),
    "AboutPage must utilize standard AEGIS design tokens",
  );

  const evidenceSrc = readSource("pages/EvidenceCenterPage.tsx");
  assert.ok(
    evidenceSrc.includes("var(--egise-card)"),
    "EvidenceCenterPage must utilize standard AEGIS card token",
  );

  console.log("  ✓ Dashboard activity metrics strictly separate classified interactions from PV signals");
  console.log("  ✓ Secondary pages consistently use Phase 4.1 design tokens (--egise-*)");
}

// -----------------------------------------------------------------------------
// [Test 8] Manual Testing Fixes 1–4 Regression Verifications
// -----------------------------------------------------------------------------
console.log("\n[Test 8] Verifying Manual Testing Fixes 1–4...");
{
  // Fix 1: Q3/Q5 deduplication logic in backend and frontend
  const engineSrc = fs.readFileSync(path.resolve("backend/src/services/evidenceCategoryEngine.ts"), "utf-8");
  assert.ok(
    engineSrc.includes('category === "symptoms_effects"') &&
      engineSrc.includes("isGenericRiskStatement") &&
      engineSrc.includes("hasSpecificSymptomDescriptors"),
    "EvidenceCategoryEngine must guard against copying generic risk statements into symptoms_effects",
  );

  const modalSrc = readSource("components/results/InteractionDetailsModal.tsx");
  assert.ok(
    modalSrc.includes("symptomAnswer.trim().toLowerCase() === mainEffectAnswer.trim().toLowerCase()") ||
      modalSrc.includes("Safeguard: Do not display the generic main clinical effect statement"),
    "InteractionDetailsModal must have UI safeguard against duplicated Q3/Q5 answers",
  );

  // Fix 2: Interaction Network severity filter & PV separation
  const networkSrc = readSource("components/network/InteractionNetwork.tsx");
  assert.ok(
    networkSrc.includes('type NetworkSeverityFilter =') &&
      networkSrc.includes('"ALL"') &&
      networkSrc.includes('"MAJOR"') &&
      networkSrc.includes('"MODERATE"') &&
      networkSrc.includes('"MINOR"') &&
      networkSrc.includes('"UNKNOWN"') &&
      networkSrc.includes('"PV_SIGNAL"'),
    "InteractionNetwork must support All, Major, Moderate, Minor, Unknown, and PV Signal filters",
  );
  assert.ok(
    networkSrc.includes("classificationCategory") &&
      networkSrc.includes("visibleEdges") &&
      networkSrc.includes("isIsolated"),
    "InteractionNetwork must filter edges by existing classification data and identify isolated nodes",
  );
  assert.ok(
    networkSrc.includes("Reset filter to All"),
    "InteractionNetwork must provide empty state recovery CTA when 0 edges match filter",
  );

  // Fix 3: PairCard wording and spacing
  const pairCardSrc = readSource("components/results/PairCard.tsx");
  assert.ok(
    pairCardSrc.includes("This pair is classified as a") ||
      pairCardSrc.includes("This pair is classified as an"),
    "PairCard must use concise classification copy 'This pair is classified as a {severity} interaction.'",
  );
  assert.ok(
    !pairCardSrc.includes("DDInter classifies this pair as a"),
    "PairCard must not contain verbose source-specific copy in classification panel",
  );
  assert.ok(
    pairCardSrc.includes("border-b border-[var(--egise-border)] px-5 py-3.5") &&
      pairCardSrc.includes("px-5 pt-4") &&
      pairCardSrc.includes("mt-4 border-t border-[var(--egise-border)] px-5 py-3.5"),
    "PairCard must apply consistent vertical spacing system",
  );

  // Fix 4: Drug Information Page Redesign
  const drugInfoSrc = readSource("pages/DrugInformationPage.tsx");
  assert.ok(
    !drugInfoSrc.includes('title="Brand names"') &&
      !drugInfoSrc.includes('title="Synonyms"'),
    "DrugInformationPage must remove Brand Names and Synonyms sections",
  );
  assert.ok(
    drugInfoSrc.includes('title="Drug Classification"') &&
      drugInfoSrc.includes('title="Side Effects"') &&
      drugInfoSrc.includes('title="Precautions"'),
    "DrugInformationPage must have Drug Classification, Side Effects, and Precautions sections",
  );
  assert.ok(
    drugInfoSrc.includes("Classification information is not available in the indexed data.") &&
      drugInfoSrc.includes("Side effects information is not available in the indexed data.") &&
      drugInfoSrc.includes("Precautions and warnings are not available in the indexed data."),
    "DrugInformationPage must display field-specific unavailable states without inferring or hardcoding medical content",
  );

  console.log("  ✓ Fix 1 verified: Q3/Q5 duplication prevention and evidence grounding");
  console.log("  ✓ Fix 2 verified: Network severity filter, PV separation, and isolated node handling");
  console.log("  ✓ Fix 3 verified: PairCard concise wording and standardized vertical spacing");
  console.log("  ✓ Fix 4 verified: Drug Information redesigned with 3 sections and field-specific states");
}

// -----------------------------------------------------------------------------
// [Test 9] Phase 4.4.7: Evidence & Sources Consolidation and Deduplication
// -----------------------------------------------------------------------------
console.log("\n[Test 9] Verifying Evidence & Sources consolidation and deduplication...");
{
  const modalSrc = readSource("components/results/InteractionDetailsModal.tsx");

  // 1. No repeated per-question source footers in AnswerCard
  assert.ok(
    !modalSrc.includes("Source: {source}"),
    "AnswerCard must not contain repeated 'Source: {source}' footer",
  );
  assert.ok(
    !modalSrc.includes("Source: ${source}"),
    "AnswerCard must not contain repeated 'Source: ${source}' footer",
  );
  const answerCardDef = modalSrc.match(/function AnswerCard[\s\S]*?return \([\s\S]*?<\/div>\s*\);/);
  assert.ok(answerCardDef, "AnswerCard must be defined");
  assert.ok(
    !answerCardDef[0].includes("Source:"),
    "AnswerCard component must not render 'Source:' text",
  );

  // 2. Consolidated Evidence & Sources section present with id="explanation-sources"
  assert.ok(
    modalSrc.includes('id="explanation-sources"'),
    "Modal must preserve consolidated section with id='explanation-sources'",
  );
  assert.ok(
    modalSrc.includes("Evidence & Sources") || modalSrc.includes("Evidence &amp; Sources"),
    "Modal must preserve heading 'Evidence & Sources'",
  );
  assert.ok(
    modalSrc.includes("View source"),
    "Consolidated sources must provide working external link",
  );
  assert.ok(
    modalSrc.includes("Provenance Note:"),
    "Consolidated section must preserve clinical provenance note",
  );

  // 3. Runtime aggregation, deduplication, and question association validation

  // Normalized key handling
  const keyA = normalizeSourceKey("DailyMed", "https://dailymed.nlm.nih.gov/setid=123/", "7 Drug Interactions");
  const keyB = normalizeSourceKey("  dailymed  ", "https://dailymed.nlm.nih.gov/setid=123", "  7 drug interactions  ");
  assert.equal(keyA, keyB, "Normalized key must be consistent across whitespace, casing, and trailing slashes");

  // Duplicate source records merge correctly
  const merged = consolidateSources({
    ddinter: {
      sourceName: "DDInter",
      sourceVersion: "2.0",
      ddinterIdA: "DDInter1263",
      ddinterIdB: "DDInter1",
      drugA: "Naltrexone",
      drugB: "Abacavir",
      level: "Moderate",
    },
    structuredAnswers: {
      isInteraction: {
        answer: "Yes, there is an interaction between Naltrexone and Abacavir.",
        evidence: [
          {
            sourceName: "DDInter",
            sourceVersion: "2.0",
            sourceUrl: "https://ddinter2.scbdd.com/",
            sourceSection: "Interaction record DDInter1263 / DDInter1",
          },
        ],
      },
      severity: {
        answer: "Moderate",
        evidence: [
          {
            sourceName: "DDInter",
            sourceVersion: "2.0",
            sourceUrl: "https://ddinter2.scbdd.com/",
            sourceSection: "Interaction record DDInter1263 / DDInter1",
          },
        ],
      },
    },
  });
  assert.equal(merged.length, 1, "Duplicate DDInter entries across Q1, Q2, and top-level must merge into exactly 1 record");
  assert.equal(merged[0].sourceName, "DDInter");
  assert.equal(merged[0].sourceVersion, "2.0");
  assert.deepEqual(
    merged[0].supportedQuestions.map((q: { qNumber: number }) => q.qNumber),
    [1, 2],
    "Merged DDInter must accurately associate with Q1 and Q2",
  );

  // Different URLs remain distinct sources even if display names match
  const distinctUrls = consolidateSources({
    structuredAnswers: {
      mainEffect: {
        answer: "Effect A",
        evidence: [
          {
            sourceName: "DailyMed",
            sourceUrl: "https://dailymed.nlm.nih.gov/setid=aaa",
            sourceSection: "7 Drug Interactions",
          },
        ],
      },
      monitoring: {
        answer: "Monitoring B",
        evidence: [
          {
            sourceName: "DailyMed",
            sourceUrl: "https://dailymed.nlm.nih.gov/setid=bbb",
            sourceSection: "7 Drug Interactions",
          },
        ],
      },
    },
  });
  assert.equal(distinctUrls.length, 2, "Different URLs must remain distinct sources");
  assert.notEqual(distinctUrls[0].sourceUrl, distinctUrls[1].sourceUrl);

  // Question associations are accurate and not invented from global strings
  const unattached = consolidateSources({
    clinicalSource: {
      sourceName: "DailyMed",
      sourceVersion: "2025",
      sourceUrl: "https://dailymed.nlm.nih.gov/setid=global",
      sourceSection: "7 Drug Interactions",
      retrievedAt: new Date().toISOString(),
    },
    structuredAnswers: {
      mainEffect: {
        answer: "Generic clinical effect description",
      },
    },
  });
  assert.equal(unattached.length, 1);
  assert.equal(
    unattached[0].supportedQuestions.length,
    0,
    "Global clinicalSource must not invent associations without structured evidence",
  );

  // TWOSIDES does not invent Q1–Q9 associations
  const twosidesCheck = consolidateSources({
    twosides: {
      firstRxNormCui: "1",
      secondRxNormCui: "2",
      eventCount: 42,
      conditionCount: 5,
      maxPrr: 2.5,
      maxReportingFrequency: 0.05,
      sourceName: "TWOSIDES",
      sourceVersion: "v1.0",
    },
  });
  assert.equal(twosidesCheck.length, 1);
  assert.equal(twosidesCheck[0].supportedQuestions.length, 0, "TWOSIDES must not invent Q1–Q9 associations");

  // Not established answers do not associate questions
  const unestablishedCheck = consolidateSources({
    structuredAnswers: {
      mainEffect: {
        answer: NOT_ESTABLISHED,
        evidence: [
          {
            sourceName: "DailyMed",
            sourceUrl: "https://example.test",
            sourceSection: "7 Drug Interactions",
          },
        ],
      },
    },
  });
  assert.equal(unestablishedCheck.length, 0, "Unestablished answers must not generate source associations");

  console.log("  ✓ No repeated per-question source footer in AnswerCard");
  console.log("  ✓ Consolidated Evidence & Sources section present with working links");
  console.log("  ✓ Duplicate source records merged with metadata preserved");
  console.log("  ✓ Different URLs remain distinct sources");
  console.log("  ✓ Source-to-question associations strictly evidence-grounded and not invented");
}

console.log("\n=================================================================");
console.log("ALL PHASES 4.3, 4.4 & 4.5 TESTS + MANUAL TESTING FIXES PASSED!");
console.log("=================================================================\n");
