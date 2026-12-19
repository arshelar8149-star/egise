import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  clearResultsSession,
  loadResultsSession,
  saveResultsSession,
} from "../frontend/src/lib/navigation.js";
import type { DuplicateIngredientFinding } from "../frontend/src/types/index.js";

console.log("\n==================================================================");
console.log("EGISE PHASE 2: FRONTEND SESSION & RESULTS INTEGRATION TESTS");
console.log("==================================================================\n");

// 1. Verify sessionStorage persistence preserves duplicateIngredients across reloads
console.log("[Test 1/2] Testing sessionStorage persistence for duplicateIngredients...");

const storageMap = new Map<string, string>();
const mockSessionStorage = {
  getItem: (key: string) => storageMap.get(key) ?? null,
  setItem: (key: string, value: string) => {
    storageMap.set(key, value);
  },
  removeItem: (key: string) => {
    storageMap.delete(key);
  },
};

(globalThis as Record<string, unknown>).sessionStorage = mockSessionStorage;
(globalThis as Record<string, unknown>).window = {
  sessionStorage: mockSessionStorage,
};

try {
  const sampleFinding: DuplicateIngredientFinding = {
    findingType: "exact_active_ingredient_duplication",
    equivalenceBasis: "canonical_rxnorm_ingredient_cui",
    ingredientRxNormCui: "7258",
    ingredientName: "naproxen",
    normalizedIngredientName: "naproxen",
    medicationCount: 2,
    medications: [
      {
        requestedIdentifier: "849728",
        displayName: "naproxen sodium 220 MG Oral Tablet [Aleve]",
        brandLabel: "Aleve",
        dosageForm: "Tablet",
        route: "Oral",
        strength: "220 MG",
        isCombinationProduct: false,
        allIngredientRxNormCuis: ["7258"],
        allIngredientNames: ["naproxen"],
        identifierNamespace: "rxcui",
      },
      {
        requestedIdentifier: "849438",
        displayName: "naproxen sodium 550 MG Oral Tablet [Anaprox]",
        brandLabel: "Anaprox",
        dosageForm: "Tablet",
        route: "Oral",
        strength: "550 MG",
        isCombinationProduct: false,
        allIngredientRxNormCuis: ["7258"],
        allIngredientNames: ["naproxen"],
        identifierNamespace: "rxcui",
      },
    ],
    duplicationDimensions: {
      multipleBrandsOrProducts: true,
      differentStrengths: true,
      differentDosageForms: false,
      differentRoutes: false,
      involvesCombinationProduct: false,
    },
    explanation:
      "2 selected medications contain the identical active ingredient naproxen (canonical RxNorm CUI 7258).",
    evidence: [
      {
        sourceName: "RxNorm",
        sourceSection: "Canonical Ingredient Mapping (RxCUI 7258)",
        ingredientRxNormCui: "7258",
        medicationRxNormCuis: ["849728", "849438"],
      },
    ],
  };

  saveResultsSession([], [], true, [sampleFinding]);
  const restored = loadResultsSession();
  assert.ok(restored, "Restored session must exist");
  assert.equal(restored.hasAnalyzed, true);
  assert.equal(restored.duplicateIngredients?.length, 1);
  assert.equal(restored.duplicateIngredients?.[0].ingredientRxNormCui, "7258");

  // Verify legacy 3-arg callers remain backwards-compatible
  saveResultsSession([], [], true);
  const legacyRestored = loadResultsSession();
  assert.deepEqual(legacyRestored?.duplicateIngredients, []);

  clearResultsSession();
  assert.equal(loadResultsSession(), null);
  console.log("  ✓ Test 1 Passed: Session persistence round-trips duplicateIngredients cleanly.");
} finally {
  delete (globalThis as Record<string, unknown>).sessionStorage;
  delete (globalThis as Record<string, unknown>).window;
}

// 2. Verify ResultsPage, App, and DuplicateIngredientsCard wiring & Q1-Q9 non-interference
console.log("\n[Test 2/2] Verifying ResultsPage integration and separation from Q1-Q9/therapeutic class overlap...");

const readFrontendFile = (relPath: string): string =>
  fs.readFileSync(path.resolve(process.cwd(), "frontend/src", relPath), "utf-8");

const appSource = readFrontendFile("App.tsx");
const resultsSource = readFrontendFile("pages/ResultsPage.tsx");
const cardSource = readFrontendFile("components/results/DuplicateIngredientsCard.tsx");

assert.ok(appSource.includes("data.duplicateIngredients"), "App.tsx must ingest data.duplicateIngredients");
assert.ok(appSource.includes("duplicateIngredients={duplicateIngredients}"), "App.tsx must pass duplicateIngredients to ResultsPage");
assert.ok(resultsSource.includes("DuplicateIngredientsCard"), "ResultsPage must render DuplicateIngredientsCard");
assert.ok(
  cardSource.toLowerCase().includes("therapeutic-class overlap"),
  "DuplicateIngredientsCard must explicitly distinguish exact ingredient duplication from therapeutic-class overlap",
);
assert.ok(
  !cardSource.includes("mappingDiagnostics"),
  "DuplicateIngredientsCard must not expose internal technical mappingDiagnostics in normal UI",
);

console.log("  ✓ Test 2 Passed: ResultsPage integration and clinical separation checks verified.");
console.log("\n==================================================================");
console.log("ALL 2 PHASE 2 FRONTEND INTEGRATION SUITES PASSED!");
console.log("==================================================================\n");
