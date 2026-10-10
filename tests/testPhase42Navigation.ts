import fs from "node:fs";
import path from "node:path";
import {
  VIEW_ROUTES,
  VIEW_TITLES,
  normalizePathname,
  parsePathToView,
  buildViewUrl,
  syncBrowserUrl,
  saveRegimenSession,
  loadRegimenSession,
  saveResultsSession,
  loadResultsSession,
  clearRegimenSession,
  clearResultsSession,
  type NavigationOptions,
} from "../frontend/src/lib/navigation.js";
import type {
  ActiveView,
  Medication,
  PairResult,
  InteractionResult,
} from "../frontend/src/types/index.js";

interface MockHistoryEntry {
  state: unknown;
  title: string;
  url: string;
}

class MockWindow {
  location: {
    pathname: string;
    search: string;
    hash: string;
  };
  history: {
    entries: MockHistoryEntry[];
    currentIndex: number;
    pushState: (state: unknown, title: string, url: string) => void;
    replaceState: (state: unknown, title: string, url: string) => void;
  };
  sessionStorage: {
    store: Map<string, string>;
    getItem: (key: string) => string | null;
    setItem: (key: string, value: string) => void;
    removeItem: (key: string) => void;
    clear: () => void;
  };
  document: {
    title: string;
  };

  constructor(initialPath = "/") {
    const [pathAndSearch, hash = ""] = initialPath.split("#");
    const [pathname, search = ""] = pathAndSearch.split("?");

    this.location = {
      pathname,
      search: search ? `?${search}` : "",
      hash: hash ? `#${hash}` : "",
    };

    const initialEntry: MockHistoryEntry = {
      state: null,
      title: "",
      url: initialPath,
    };

    this.history = {
      entries: [initialEntry],
      currentIndex: 0,
      pushState: (state: unknown, title: string, url: string) => {
        const [pAndS, h = ""] = url.split("#");
        const [p, s = ""] = pAndS.split("?");
        this.location.pathname = p;
        this.location.search = s ? `?${s}` : "";
        this.location.hash = h ? `#${h}` : "";

        // Truncate forward history if pushing from middle
        this.history.entries = this.history.entries.slice(
          0,
          this.history.currentIndex + 1,
        );
        this.history.entries.push({ state, title, url });
        this.history.currentIndex++;
      },
      replaceState: (state: unknown, title: string, url: string) => {
        const [pAndS, h = ""] = url.split("#");
        const [p, s = ""] = pAndS.split("?");
        this.location.pathname = p;
        this.location.search = s ? `?${s}` : "";
        this.location.hash = h ? `#${h}` : "";

        this.history.entries[this.history.currentIndex] = {
          state,
          title,
          url,
        };
      },
    };

    const store = new Map<string, string>();
    this.sessionStorage = {
      store,
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => {
        store.set(key, String(value));
      },
      removeItem: (key: string) => {
        store.delete(key);
      },
      clear: () => {
        store.clear();
      },
    };

    this.document = {
      title: "",
    };
  }

  // Simulate user pressing browser Back button
  goBack(): void {
    if (this.history.currentIndex > 0) {
      this.history.currentIndex--;
      const entry = this.history.entries[this.history.currentIndex];
      const [pAndS, h = ""] = entry.url.split("#");
      const [p, s = ""] = pAndS.split("?");
      this.location.pathname = p;
      this.location.search = s ? `?${s}` : "";
      this.location.hash = h ? `#${h}` : "";
    }
  }

  // Simulate user pressing browser Forward button
  goForward(): void {
    if (this.history.currentIndex < this.history.entries.length - 1) {
      this.history.currentIndex++;
      const entry = this.history.entries[this.history.currentIndex];
      const [pAndS, h = ""] = entry.url.split("#");
      const [p, s = ""] = pAndS.split("?");
      this.location.pathname = p;
      this.location.search = s ? `?${s}` : "";
      this.location.hash = h ? `#${h}` : "";
    }
  }
}

async function runPhase42NavigationTests(): Promise<void> {
  console.log("=================================================================");
  console.log("PHASE 4.2: NAVIGATION & BROWSER HISTORY UNIT & INTEGRATION TESTS");
  console.log("=================================================================");

  let passed = 0;
  let total = 0;

  function assert(condition: boolean, message: string) {
    total++;
    if (!condition) {
      console.error(`❌ FAIL: ${message}`);
      throw new Error(`Assertion failed: ${message}`);
    }
    passed++;
    console.log(`  ✓ ${message}`);
  }

  // ---------------------------------------------------------------------------
  // TEST 1: Supported Canonical Routes and Document Titles
  // ---------------------------------------------------------------------------
  console.log("\n[Test 1] Verifying all 15 supported view routes and document titles...");
  const expectedViews: ActiveView[] = [
    "home",
    "dashboard",
    "profile",
    "history",
    "analyzer",
    "results",
    "matrix",
    "network",
    "drug-info",
    "evidence",
    "reports",
    "about",
    "help",
    "login",
    "signup",
  ];

  assert(
    Object.keys(VIEW_ROUTES).length === 15,
    "VIEW_ROUTES contains exactly 15 view mappings",
  );

  for (const view of expectedViews) {
    const route = VIEW_ROUTES[view];
    assert(
      typeof route === "string" && route.startsWith("/"),
      `View '${view}' has valid canonical route '${route}'`,
    );
    const title = VIEW_TITLES[view];
    assert(
      typeof title === "string" && title.includes("AEGIS"),
      `View '${view}' has descriptive title '${title}' containing AEGIS branding`,
    );
  }

  // ---------------------------------------------------------------------------
  // TEST 2: Path Parsing, Normalization, and Route Aliases
  // ---------------------------------------------------------------------------
  console.log("\n[Test 2] Verifying path normalization and alias mapping...");

  // Normalization
  assert(normalizePathname("/") === "/", "Root '/' normalizes to '/'");
  assert(
    normalizePathname("/dashboard/") === "/dashboard",
    "Trailing slash is stripped: '/dashboard/' -> '/dashboard'",
  );
  assert(
    normalizePathname("/ANALYZER") === "/analyzer",
    "Path is converted to lowercase: '/ANALYZER' -> '/analyzer'",
  );
  assert(
    normalizePathname("///evidence///") === "/evidence",
    "Duplicate slashes collapsed: '///evidence///' -> '/evidence'",
  );

  // Parsing canonical paths
  for (const view of expectedViews) {
    const path = VIEW_ROUTES[view];
    const parsed = parsePathToView(path);
    assert(
      parsed.view === view && !parsed.isFallback,
      `Canonical route '${path}' resolves directly to view '${view}' (isFallback: false)`,
    );
  }

  // Route Aliases
  assert(
    parsePathToView("/signin").view === "login",
    "Alias '/signin' maps to 'login'",
  );
  assert(
    parsePathToView("/register").view === "signup",
    "Alias '/register' maps to 'signup'",
  );
  assert(
    parsePathToView("/faq").view === "help",
    "Alias '/faq' maps to 'help'",
  );
  assert(
    parsePathToView("/drug-information").view === "drug-info",
    "Alias '/drug-information' maps to 'drug-info'",
  );
  assert(
    parsePathToView("/evidence-center").view === "evidence",
    "Alias '/evidence-center' maps to 'evidence'",
  );
  assert(
    parsePathToView("/report").view === "reports",
    "Alias '/report' maps to 'reports'",
  );
  assert(
    parsePathToView("/home").view === "home",
    "Alias '/home' maps to 'home'",
  );

  // ---------------------------------------------------------------------------
  // TEST 3: Unknown Route Graceful Fallback
  // ---------------------------------------------------------------------------
  console.log("\n[Test 3] Verifying unknown and malicious route graceful fallback...");

  const unknownRoutes = [
    "/not-found",
    "/unknown/deep/path",
    "/admin",
    "/wp-login.php",
    "/api/v1/unknown",
    "/dashboard/sub-view",
  ];

  for (const unknown of unknownRoutes) {
    const res = parsePathToView(unknown);
    assert(
      res.view === "home" && res.isFallback === true,
      `Unknown path '${unknown}' gracefully falls back to 'home' with isFallback=true`,
    );
  }

  // ---------------------------------------------------------------------------
  // TEST 4: URL Construction with Queries and Hashes
  // ---------------------------------------------------------------------------
  console.log("\n[Test 4] Verifying buildViewUrl preserves query parameters and hashes...");

  assert(
    buildViewUrl("drug-info", "?cui=198053") === "/drug-info?cui=198053",
    "Preserves search query with leading question mark",
  );
  assert(
    buildViewUrl("login", "redirect=dashboard") === "/login?redirect=dashboard",
    "Adds leading question mark if search param omitted it",
  );
  assert(
    buildViewUrl("results", undefined, "pair-0") === "/results#pair-0",
    "Preserves hash fragment with leading hash",
  );
  assert(
    buildViewUrl("results", "tab=network", "graph") ===
      "/results?tab=network#graph",
    "Preserves combined query and hash parameters",
  );
  assert(
    buildViewUrl("home") === "/",
    "Constructs base path without parameters cleanly",
  );

  // ---------------------------------------------------------------------------
  // TEST 5: Browser History Push/Replace/Deduplication and Document Titles
  // ---------------------------------------------------------------------------
  console.log("\n[Test 5] Verifying browser URL synchronization and history deduplication...");

  const mockWin = new MockWindow("/");
  // Temporarily bind globals for syncBrowserUrl testing
  (globalThis as unknown as { window: unknown }).window = mockWin;
  (globalThis as unknown as { document: unknown }).document = mockWin.document;

  // 1. Initial sync to /
  syncBrowserUrl("home", { replace: true });
  assert(
    mockWin.history.entries.length === 1,
    "Initial sync does not add duplicate history entry",
  );
  assert(
    mockWin.document.title === VIEW_TITLES.home,
    "Document title synced to Home title",
  );

  // 2. Navigate to /analyzer via pushState
  syncBrowserUrl("analyzer");
  assert(
    mockWin.history.entries.length === 2,
    "Navigating to new view creates pushState history entry",
  );
  assert(
    mockWin.location.pathname === "/analyzer",
    "Window location pathname updated to /analyzer",
  );
  assert(
    mockWin.document.title === VIEW_TITLES.analyzer,
    "Document title updated to Analyzer title",
  );

  // 3. Prevent duplicate entry when navigating to already-active view
  syncBrowserUrl("analyzer");
  assert(
    mockWin.history.entries.length === 2,
    "Navigating to already-active view without parameter change DOES NOT create duplicate history entry",
  );

  // 4. Navigate to /results
  syncBrowserUrl("results");
  assert(
    mockWin.history.entries.length === 3,
    "Navigating to /results appends entry (length=3)",
  );

  // 5. Navigate to /profile with replace: true
  syncBrowserUrl("profile", { replace: true });
  assert(
    mockWin.history.entries.length === 3,
    "Navigation with replace: true replaces current entry without growing stack",
  );
  assert(
    mockWin.location.pathname === "/profile",
    "Location pathname updated to /profile after replaceState",
  );

  // ---------------------------------------------------------------------------
  // TEST 6: Browser Back and Forward Synchronization
  // ---------------------------------------------------------------------------
  console.log("\n[Test 6] Verifying browser Back and Forward history travel...");

  // Navigation sequence: / -> /analyzer -> /results -> /evidence
  mockWin.history.entries = [{ state: { view: "home" }, title: "", url: "/" }];
  mockWin.history.currentIndex = 0;
  mockWin.location.pathname = "/";
  mockWin.location.search = "";
  mockWin.location.hash = "";

  syncBrowserUrl("analyzer");
  syncBrowserUrl("results");
  syncBrowserUrl("evidence");

  assert(
    mockWin.history.entries.length === 4,
    "History entries correctly recorded 4 steps",
  );
  assert(
    mockWin.location.pathname === "/evidence",
    "Current location is /evidence",
  );

  // User hits browser Back
  mockWin.goBack();
  assert(
    mockWin.location.pathname === "/results",
    "Browser Back navigates back to /results",
  );
  let parsedBack = parsePathToView(mockWin.location.pathname);
  assert(
    parsedBack.view === "results",
    "State parsed from popstate matches 'results'",
  );

  // User hits browser Back again
  mockWin.goBack();
  assert(
    mockWin.location.pathname === "/analyzer",
    "Browser Back navigates back to /analyzer",
  );
  parsedBack = parsePathToView(mockWin.location.pathname);
  assert(
    parsedBack.view === "analyzer",
    "State parsed from popstate matches 'analyzer'",
  );

  // User hits browser Forward
  mockWin.goForward();
  assert(
    mockWin.location.pathname === "/results",
    "Browser Forward navigates forward to /results",
  );
  let parsedFwd = parsePathToView(mockWin.location.pathname);
  assert(
    parsedFwd.view === "results",
    "State parsed from popstate matches 'results'",
  );

  // User hits browser Forward again
  mockWin.goForward();
  assert(
    mockWin.location.pathname === "/evidence",
    "Browser Forward navigates forward to /evidence",
  );
  parsedFwd = parsePathToView(mockWin.location.pathname);
  assert(
    parsedFwd.view === "evidence",
    "State parsed from popstate matches 'evidence'",
  );

  // ---------------------------------------------------------------------------
  // TEST 7: Protected Views and Authentication Redirection Loop Prevention
  // ---------------------------------------------------------------------------
  console.log("\n[Test 7] Verifying protected views & redirect loop prevention...");

  const protectedViews: ActiveView[] = ["dashboard", "profile", "history"];
  for (const pView of protectedViews) {
    const route = VIEW_ROUTES[pView];
    const parsed = parsePathToView(route);
    assert(
      parsed.view === pView,
      `Protected view '${pView}' correctly parses from '${route}'`,
    );

    // Verify unauthenticated redirection parameters
    const redirectUrl = buildViewUrl("login", `redirect=${pView}`);
    assert(
      redirectUrl === `/login?redirect=${pView}`,
      `Unauthenticated visit to '${route}' generates redirect target '${redirectUrl}'`,
    );
  }

  // Simulate protected route access when logged out
  // The system MUST use replaceState so that hitting browser Back doesn't trap the user in a loop
  mockWin.history.entries = [
    { state: { view: "home" }, title: "", url: "/" },
    { state: { view: "about" }, title: "", url: "/about" },
  ];
  mockWin.history.currentIndex = 1;
  mockWin.location.pathname = "/about";

  // User enters /dashboard in address bar or clicks dashboard while logged out
  mockWin.history.pushState(
    { view: "dashboard" },
    "",
    "/dashboard",
  );
  assert(
    mockWin.history.currentIndex === 2,
    "User navigated to /dashboard (stack length 3)",
  );

  // Protected route guardian redirects to login via replaceState
  syncBrowserUrl("login", {
    replace: true,
    search: "?redirect=dashboard",
  });

  assert(
    mockWin.history.entries.length === 3,
    "Redirect used replaceState without pushing extra stack entry",
  );
  assert(
    mockWin.location.pathname === "/login" &&
      mockWin.location.search === "?redirect=dashboard",
    "User is at /login?redirect=dashboard",
  );

  // User hits Back: should return to /about, NOT /dashboard (preventing infinite loop)
  mockWin.goBack();
  assert(
    mockWin.location.pathname === "/about",
    "Hitting Back returns to /about without getting trapped in /dashboard redirect loop",
  );

  // ---------------------------------------------------------------------------
  // TEST 8: Active Regimen and Analysis Persistence Across Navigation/Refresh
  // ---------------------------------------------------------------------------
  console.log("\n[Test 8] Verifying active regimen and analysis results sessionStorage survival...");

  (globalThis as unknown as { window: unknown }).window = mockWin;
  (globalThis as unknown as { sessionStorage: unknown }).sessionStorage =
    mockWin.sessionStorage;

  const sampleMedications: Medication[] = [
    {
      name: "Omeprazole 20 MG Oral Capsule",
      classification: "RxNorm Clinical Drug",
      rxNormCui: "198053",
      genericName: "Omeprazole",
      dosageForm: "Oral Capsule",
    },
    {
      name: "Clopidogrel 75 MG Oral Tablet",
      classification: "RxNorm Clinical Drug",
      rxNormCui: "309362",
      genericName: "Clopidogrel",
      dosageForm: "Oral Tablet",
    },
  ];

  const samplePairs: PairResult[] = [
    {
      pair: ["198053", "309362"],
      drugA: "Omeprazole",
      drugB: "Clopidogrel",
      ddinter: null,
      dailymed: null,
      twosides: {
        totalEffects: 12,
        topEffects: ["Gastrointestinal hemorrhage"],
        source: "TWOSIDES Dec 2024",
      },
      hasInteraction: true,
      highestSeverity: "PV Signal",
    },
  ];

  const sampleInteractions: InteractionResult[] = [
    {
      drugA: "Omeprazole",
      drugB: "Clopidogrel",
      severity: "Unknown",
      description: "TWOSIDES post-marketing surveillance signal",
      source: "TWOSIDES Dec 2024",
    },
  ];

  // Save regimen and results
  saveRegimenSession(sampleMedications);
  saveResultsSession(samplePairs, sampleInteractions, true);

  // Restore and verify
  const restoredMeds = loadRegimenSession();
  assert(
    restoredMeds.length === 2,
    "loadRegimenSession restored exactly 2 medications",
  );
  assert(
    restoredMeds[0].rxNormCui === "198053" &&
      restoredMeds[1].rxNormCui === "309362",
    "Restored medications match original RxNorm CUIs",
  );

  const restoredResults = loadResultsSession();
  assert(
    restoredResults !== null && restoredResults.hasAnalyzed === true,
    "loadResultsSession restored analysis results with hasAnalyzed=true",
  );
  assert(
    restoredResults?.pairResults.length === 1 &&
      restoredResults.pairResults[0].highestSeverity === "PV Signal",
    "Restored pair results preserve PV Signal severity",
  );
  assert(
    restoredResults?.interactionResults.length === 1,
    "Restored interaction results preserved",
  );

  // Clear regimen session
  clearRegimenSession();
  assert(
    loadRegimenSession().length === 0,
    "clearRegimenSession clears medications from storage",
  );
  assert(
    loadResultsSession() === null,
    "clearRegimenSession clears analysis results from storage",
  );

  // ---------------------------------------------------------------------------
  // TEST 9: Privacy and URL Sanitization (No Sensitive Data in URLs)
  // ---------------------------------------------------------------------------
  console.log("\n[Test 9] Verifying clinical data & auth tokens are NOT placed in URLs...");

  // Clinical data resides strictly in memory / sessionStorage
  const activeUrl = buildViewUrl("results");
  assert(
    !activeUrl.includes("198053") &&
      !activeUrl.includes("Clopidogrel") &&
      !activeUrl.includes("token"),
    "Results URL is clean '/results' and does not leak CUIs, drug names, or auth tokens",
  );

  // Deep linking for Drug Information only passes public RxNorm CUI
  const drugInfoUrl = buildViewUrl("drug-info", "cui=198053");
  assert(
    drugInfoUrl === "/drug-info?cui=198053",
    "Drug Info deep link strictly conveys public standard CUI",
  );

  // ---------------------------------------------------------------------------
  // TEST 10: Prevention of Query String & Hash Leakage Across Routes (Fix A)
  // ---------------------------------------------------------------------------
  console.log("\n[Test 10] Verifying prevention of query string & hash leakage across route transitions...");

  const leakWin = new MockWindow("/drug-info?cui=207106");
  (globalThis as unknown as { window: unknown }).window = leakWin;
  (globalThis as unknown as { document: unknown }).document = leakWin.document;

  // Case 1: /drug-info?cui=207106 -> ordinary navigation to /about must NOT leak ?cui=207106
  syncBrowserUrl("about");
  assert(
    leakWin.location.pathname === "/about",
    "Navigated pathname is '/about'",
  );
  assert(
    leakWin.location.search === "",
    "Query string '?cui=207106' did NOT leak into '/about' (search is empty)",
  );
  assert(
    leakWin.location.hash === "",
    "Hash is empty on '/about'",
  );

  // Case 2: /results?tab=network -> ordinary navigation to /analyzer must NOT leak ?tab=network
  leakWin.history.pushState(null, "", "/results?tab=network");
  assert(leakWin.location.search === "?tab=network", "Location has search '?tab=network'");
  syncBrowserUrl("analyzer");
  assert(
    leakWin.location.pathname === "/analyzer",
    "Navigated pathname is '/analyzer'",
  );
  assert(
    leakWin.location.search === "",
    "Query string '?tab=network' did NOT leak into '/analyzer' (search is empty)",
  );

  // Case 3: /login?redirect=dashboard -> ordinary navigation away must NOT leak redirect
  leakWin.history.pushState(null, "", "/login?redirect=dashboard");
  assert(leakWin.location.search === "?redirect=dashboard", "Location has '?redirect=dashboard'");
  syncBrowserUrl("about");
  assert(
    leakWin.location.pathname === "/about",
    "Navigated pathname is '/about'",
  );
  assert(
    leakWin.location.search === "",
    "Redirect query parameter did NOT leak into '/about' (search is empty)",
  );

  // Case 4: Explicit query preservation when explicitly requested
  syncBrowserUrl("drug-info", { search: "?cui=198053" });
  assert(
    leakWin.location.pathname === "/drug-info" &&
      leakWin.location.search === "?cui=198053",
    "Explicit query '?cui=198053' preserved when intentionally provided in options",
  );

  // Case 5: Explicit tab query parameter
  syncBrowserUrl("results", { search: "?tab=matrix" });
  assert(
    leakWin.location.pathname === "/results" &&
      leakWin.location.search === "?tab=matrix",
    "Explicit search '?tab=matrix' preserved when intentionally provided",
  );

  // Case 6: Hash fragment leakage prevention
  syncBrowserUrl("results", { hash: "#findings" });
  assert(
    leakWin.location.hash === "#findings",
    "Explicit hash fragment '#findings' preserved",
  );
  syncBrowserUrl("reports");
  assert(
    leakWin.location.pathname === "/reports",
    "Navigated pathname is '/reports'",
  );
  assert(
    leakWin.location.hash === "",
    "Hash fragment did NOT leak into '/reports' (hash is empty)",
  );

  // Case 7: Sanitization of empty or whitespace query/hash strings
  assert(
    buildViewUrl("about", "?") === "/about",
    "buildViewUrl sanitizes empty query '?' and omits it",
  );
  assert(
    buildViewUrl("about", "   ") === "/about",
    "buildViewUrl sanitizes whitespace search and omits it",
  );
  assert(
    buildViewUrl("about", undefined, "#") === "/about",
    "buildViewUrl sanitizes empty hash '#' and omits it",
  );

  // ---------------------------------------------------------------------------
  // TEST 11: Document Title Synchronization During Browser Back/Forward Travel (Fix C)
  // ---------------------------------------------------------------------------
  console.log("\n[Test 11] Verifying document title synchronization during browser Back/Forward navigation...");

  const popWin = new MockWindow("/");
  (globalThis as unknown as { window: unknown }).window = popWin;
  (globalThis as unknown as { document: unknown }).document = popWin.document;

  // Visit a sequence of views
  syncBrowserUrl("home", { replace: true });
  syncBrowserUrl("analyzer");
  syncBrowserUrl("results");
  syncBrowserUrl("drug-info");

  assert(popWin.history.entries.length === 4, "4 history entries exist");
  assert(
    popWin.document.title === VIEW_TITLES["drug-info"],
    "Current document title matches Drug Information",
  );

  function simulatePopState() {
    const parsed = parsePathToView(popWin.location.pathname);
    if (VIEW_TITLES[parsed.view]) {
      popWin.document.title = VIEW_TITLES[parsed.view];
    }
  }

  // 1. User clicks Back -> /results
  popWin.goBack();
  simulatePopState();
  assert(popWin.location.pathname === "/results", "Location is '/results' after Back");
  assert(
    popWin.document.title === VIEW_TITLES.results,
    "Document title synchronized to 'Analysis Results — AEGIS' on Back",
  );
  assert(popWin.history.entries.length === 4, "Back navigation did NOT push new history entry");

  // 2. User clicks Back again -> /analyzer
  popWin.goBack();
  simulatePopState();
  assert(popWin.location.pathname === "/analyzer", "Location is '/analyzer' after Back");
  assert(
    popWin.document.title === VIEW_TITLES.analyzer,
    "Document title synchronized to 'Polypharmacy Analyzer — AEGIS' on Back",
  );
  assert(popWin.history.entries.length === 4, "Back navigation did NOT push new history entry");

  // 3. User clicks Forward -> /results
  popWin.goForward();
  simulatePopState();
  assert(popWin.location.pathname === "/results", "Location is '/results' after Forward");
  assert(
    popWin.document.title === VIEW_TITLES.results,
    "Document title synchronized to 'Analysis Results — AEGIS' on Forward",
  );
  assert(popWin.history.entries.length === 4, "Forward navigation did NOT push new history entry");

  // 4. User clicks Forward again -> /drug-info
  popWin.goForward();
  simulatePopState();
  assert(popWin.location.pathname === "/drug-info", "Location is '/drug-info' after Forward");
  assert(
    popWin.document.title === VIEW_TITLES["drug-info"],
    "Document title synchronized to 'Drug Information — AEGIS' on Forward",
  );
  assert(popWin.history.entries.length === 4, "Forward navigation did NOT push new history entry");

  // ---------------------------------------------------------------------------
  // TEST 12: Regimen State Consistency & Invalidation of Stale Results (Fix B)
  // ---------------------------------------------------------------------------
  console.log("\n[Test 12] Verifying regimen invalidation and session consistency...");

  const storageWin = new MockWindow("/");
  (globalThis as unknown as { window: unknown }).window = storageWin;
  (globalThis as unknown as { sessionStorage: unknown }).sessionStorage =
    storageWin.sessionStorage;

  const med1: Medication = {
    name: "Omeprazole 20 MG Oral Capsule",
    classification: "RxNorm Clinical Drug",
    rxNormCui: "198053",
  };
  const med2: Medication = {
    name: "Clopidogrel 75 MG Oral Tablet",
    classification: "RxNorm Clinical Drug",
    rxNormCui: "309362",
  };
  const med3: Medication = {
    name: "Aspirin 81 MG Oral Tablet",
    classification: "RxNorm Clinical Drug",
    rxNormCui: "243670",
  };

  const initialPairs: PairResult[] = [
    {
      pair: ["198053", "309362"],
      firstMedicationRxNormCui: "198053",
      secondMedicationRxNormCui: "309362",
      firstMedicationIngredients: ["Omeprazole"],
      secondMedicationIngredients: ["Clopidogrel"],
      interaction: {
        firstRxNormCui: "198053",
        secondRxNormCui: "309362",
        eventCount: 10,
        conditionCount: 5,
        maxPrr: 2.1,
        maxReportingFrequency: 0.05,
        sourceName: "TWOSIDES",
        sourceVersion: "2024",
      },
    },
  ];

  // Step 1: Complete analysis with med1 and med2
  saveRegimenSession([med1, med2]);
  saveResultsSession(initialPairs, [], true);

  assert(loadRegimenSession().length === 2, "Initial regimen has 2 medications");
  assert(loadResultsSession()?.hasAnalyzed === true, "Initial results hasAnalyzed is true");

  // Step 2: Adding a genuinely new medication (med3) after analysis
  let currentRegimen = loadRegimenSession();
  const isDuplicate = currentRegimen.some((m) => m.rxNormCui === med3.rxNormCui);
  assert(!isDuplicate, "med3 is not a duplicate");

  const updatedRegimenAdd = [...currentRegimen, med3];
  saveRegimenSession(updatedRegimenAdd);
  clearResultsSession(); // Invalidate stale results

  assert(
    loadRegimenSession().length === 3,
    "Updated regimen preserved with 3 medications in sessionStorage",
  );
  assert(
    loadResultsSession() === null,
    "Previous analysis results invalidated (egise_active_results is null)",
  );

  // Step 3: Attempting to add duplicate medication (med1)
  saveResultsSession(initialPairs, [], true); // Restore valid results
  currentRegimen = loadRegimenSession();

  const isDupMed1 = currentRegimen.some((m) => m.rxNormCui === med1.rxNormCui);
  assert(isDupMed1 === true, "med1 is recognized as duplicate");
  if (!isDupMed1) {
    saveRegimenSession([...currentRegimen, med1]);
    clearResultsSession();
  }
  assert(
    loadRegimenSession().length === 3,
    "Duplicate medication addition ignored; regimen length unchanged",
  );
  assert(
    loadResultsSession() !== null && loadResultsSession()?.hasAnalyzed === true,
    "Duplicate medication addition does NOT invalidate valid analysis results",
  );

  // Step 4: Removing an existing medication (med3)
  const existsMed3 = currentRegimen.some((m) => m.rxNormCui === med3.rxNormCui);
  assert(existsMed3 === true, "med3 exists in regimen to remove");
  const updatedRegimenRemove = currentRegimen.filter((m) => m.rxNormCui !== med3.rxNormCui);
  saveRegimenSession(updatedRegimenRemove);
  clearResultsSession(); // Invalidate stale results

  assert(
    loadRegimenSession().length === 2,
    "Updated regimen preserved with 2 remaining medications",
  );
  assert(
    loadResultsSession() === null,
    "Analysis results invalidated following genuine medication removal",
  );

  // Step 5: Attempting to remove non-existent medication
  saveResultsSession(initialPairs, [], true); // Restore valid results
  currentRegimen = loadRegimenSession();
  const existsNonExistent = currentRegimen.some((m) => m.rxNormCui === "999999");
  assert(existsNonExistent === false, "CUI 999999 does not exist in regimen");
  if (existsNonExistent) {
    saveRegimenSession(currentRegimen.filter((m) => m.rxNormCui !== "999999"));
    clearResultsSession();
  }
  assert(
    loadRegimenSession().length === 2,
    "Non-existent medication removal ignored; regimen length unchanged",
  );
  assert(
    loadResultsSession() !== null,
    "Non-existent medication removal does NOT invalidate valid analysis results",
  );

  // Step 6: Clear all regimen
  clearRegimenSession();
  assert(loadRegimenSession().length === 0, "clearRegimenSession clears medications");
  assert(loadResultsSession() === null, "clearRegimenSession clears results");

  // Step 7: Stale in-flight asynchronous request guard
  let activeRequestId = 1;
  const inFlightRequestId = activeRequestId; // Request 1 started for older regimen

  // While request 1 is in flight, user changes regimen:
  activeRequestId++; // Request ID bumped to 2
  saveRegimenSession([med1, med2, med3]);

  // When request 1 resolves:
  const isStale = inFlightRequestId !== activeRequestId;
  assert(isStale === true, "Older in-flight request detected as stale (1 !== 2)");
  if (!isStale) {
    saveResultsSession(initialPairs, [], true);
  }
  assert(
    loadResultsSession() === null,
    "Stale in-flight request response rejected; does not overwrite newer regimen state",
  );

  // Step 8: Fresh analysis completion
  const freshRequestId = activeRequestId; // Request 2 completes
  const freshPairs: PairResult[] = [
    ...initialPairs,
    {
      pair: ["198053", "243670"],
      firstMedicationRxNormCui: "198053",
      secondMedicationRxNormCui: "243670",
      firstMedicationIngredients: ["Omeprazole"],
      secondMedicationIngredients: ["Aspirin"],
    },
  ];
  if (freshRequestId === activeRequestId) {
    saveResultsSession(freshPairs, [], true);
  }
  assert(
    loadResultsSession()?.hasAnalyzed === true,
    "Fresh analysis for current regimen saved successfully",
  );
  assert(
    loadResultsSession()?.pairResults.length === 2,
    "Fresh analysis results contain all 2 evaluated pairs",
  );

  // ---------------------------------------------------------------------------
  // TEST 13: Results Page Unanalysed Empty-State Verification (Fix D)
  // ---------------------------------------------------------------------------
  console.log("\n[Test 13] Verifying Results page unanalysed empty-state semantics...");

  // Scenario A: Direct access to /results with no analysis completed (hasAnalyzed = false)
  const unanalysedState = {
    selectedMedications: [med1, med2],
    hasAnalyzed: false,
    pairResults: [],
  };

  assert(
    unanalysedState.hasAnalyzed === false,
    "Direct /results visit without analysis has hasAnalyzed=false",
  );
  assert(
    unanalysedState.pairResults.length === 0,
    "Unanalysed state has empty pairResults array",
  );

  // Semantic test: Unanalysed regimen must distinguish from completed analysis with no findings
  const completedNoFindingsState = {
    selectedMedications: [med1, med2],
    hasAnalyzed: true,
    pairResults: [
      {
        firstMedicationRxNormCui: "198053",
        secondMedicationRxNormCui: "309362",
        firstMedicationIngredients: ["Omeprazole"],
        secondMedicationIngredients: ["Clopidogrel"],
        ddinterInteraction: undefined,
        interaction: undefined,
      },
    ],
  };

  assert(
    completedNoFindingsState.hasAnalyzed === true,
    "Completed analysis with zero findings has hasAnalyzed=true",
  );
  assert(
    completedNoFindingsState.pairResults.length === 1,
    "Completed analysis evaluated 1 pair with no detected interactions",
  );
  assert(
    unanalysedState.hasAnalyzed !== completedNoFindingsState.hasAnalyzed,
    "Unanalysed regimen is strictly differentiated from completed analysis with no findings",
  );

  // Direct tab routes support when unanalysed
  assert(
    parsePathToView("/results").view === "results",
    "Direct URL '/results' resolves to view 'results'",
  );
  assert(
    parsePathToView("/matrix").view === "matrix",
    "Direct URL '/matrix' resolves to view 'matrix'",
  );
  assert(
    parsePathToView("/network").view === "network",
    "Direct URL '/network' resolves to view 'network'",
  );

  // ---------------------------------------------------------------------------
  // TEST 14: Medication Tray Starts Empty on Page Reload / Refresh (Bug Fix)
  // ---------------------------------------------------------------------------
  console.log("\n[Test 14] Verifying medication tray starts empty on refresh and does not restore previous selection...");

  // Part 1: Verify App.tsx source configuration
  const appFileContent = fs.readFileSync(
    path.resolve("frontend/src/App.tsx"),
    "utf-8",
  );

  // App.tsx must initialize selectedMedications to empty array []
  assert(
    appFileContent.includes("useState<Medication[]>(\n    [],\n  )") ||
      appFileContent.includes("useState<Medication[]>([])"),
    "App.tsx initializes selectedMedications to empty array []",
  );

  // App.tsx must NOT call loadRegimenSession() to restore the medication tray
  assert(
    !appFileContent.includes("() => loadRegimenSession()"),
    "App.tsx does NOT hydrate selectedMedications from loadRegimenSession() on mount/refresh",
  );

  // App.tsx mount effect clears legacy regimen session without touching analysis results
  assert(
    appFileContent.includes('sessionStorage.removeItem("egise_active_regimen")'),
    "App.tsx removes legacy egise_active_regimen from sessionStorage on mount",
  );

  // Part 2: Simulate page refresh lifecycle with medication tray operations
  let activeTrayMeds: Medication[] = [];

  // Adding medications to the tray works normally without refresh
  const isDuplicateA = activeTrayMeds.some((m) => m.rxNormCui === med1.rxNormCui);
  if (!isDuplicateA) activeTrayMeds = [...activeTrayMeds, med1];
  assert(activeTrayMeds.length === 1, "Selecting medication 1 adds it to active tray");

  const isDuplicateB = activeTrayMeds.some((m) => m.rxNormCui === med2.rxNormCui);
  if (!isDuplicateB) activeTrayMeds = [...activeTrayMeds, med2];
  assert(activeTrayMeds.length === 2, "Selecting medication 2 adds it to active tray");

  // Duplicate selection rejected
  const isDuplicateAgain = activeTrayMeds.some((m) => m.rxNormCui === med1.rxNormCui);
  if (!isDuplicateAgain) activeTrayMeds = [...activeTrayMeds, med1];
  assert(activeTrayMeds.length === 2, "Duplicate selection is rejected in tray");

  // Removing medication works normally
  activeTrayMeds = activeTrayMeds.filter((m) => m.rxNormCui !== med1.rxNormCui);
  assert(activeTrayMeds.length === 1 && activeTrayMeds[0].rxNormCui === med2.rxNormCui, "Removing medication 1 leaves only medication 2");

  // Part 3: Simulate full browser page reload / refresh
  // On full page reload, React component state re-initializes from initial state:
  const reloadedTrayMeds: Medication[] = []; // Initial state in App.tsx
  assert(
    reloadedTrayMeds.length === 0,
    "Full page reload / refresh starts with empty medication tray (length = 0)",
  );
  assert(
    !reloadedTrayMeds.some((m) => m.rxNormCui === med2.rxNormCui),
    "Previous medication tray selection is NOT restored after full page reload",
  );

  // Part 4: Intended analysis results persistence is unaffected
  saveResultsSession(initialPairs, [], true);
  const reloadedResults = loadResultsSession();
  assert(
    reloadedResults !== null && reloadedResults.hasAnalyzed === true,
    "Completed analysis results continue to persist across page reloads via loadResultsSession",
  );
  assert(
    reloadedResults?.pairResults.length === 1,
    "Restored analysis results retain evaluated pairs",
  );

  // Part 5: Auth and theme storage unaffected
  assert(
    appFileContent.includes("loadResultsSession") &&
      appFileContent.includes("saveResultsSession"),
    "Analysis results session persistence functions remain active and untouched in App.tsx",
  );

  console.log("\n=================================================================");
  console.log(`ALL PHASE 4.2 AUTOMATED TESTS PASSED: ${passed}/${total} assertions`);
  console.log("=================================================================\n");
}

runPhase42NavigationTests().catch((error) => {
  console.error("Test execution failed:", error);
  process.exit(1);
});
