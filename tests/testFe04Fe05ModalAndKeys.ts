import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { getMedicationSelectionKey } from "../frontend/src/lib/utils.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, "..");

console.log("=== FE-04 & FE-05: Modal Reset & SelectionKey Consistency Tests ===");

// 1. FE-05: Distinct selection keys for same rxNormCui across brand/generic or different brands
const brandA = getMedicationSelectionKey({
  rxNormCui: "2180558",
  conceptType: "SBD",
  identifierNamespace: "rxcui",
  selectedBrand: "Gloperba",
});
const brandB = getMedicationSelectionKey({
  rxNormCui: "2180558",
  conceptType: "SBD",
  identifierNamespace: "rxcui",
  selectedBrand: "AltBrand",
});
const generic = getMedicationSelectionKey({
  rxNormCui: "2118892",
  conceptType: "SCD",
  identifierNamespace: "rxcui",
});
const collidingNs = getMedicationSelectionKey({
  rxNormCui: "2180558",
  conceptType: "SCD",
  identifierNamespace: "rxaui",
});

assert.notEqual(brandA, brandB, "Different brands sharing an RxCUI must produce distinct selection keys");
assert.notEqual(brandA, collidingNs, "Same numeric ID in different namespaces must produce distinct selection keys");
assert.notEqual(brandA, generic, "Brand SBD and generic SCD must produce distinct selection keys");

// 2. FE-04: InteractionDetailsModal resets selectedIngredientPairIndex on pairResult / isOpen change
const modalSrc = fs.readFileSync(
  path.resolve(REPO_ROOT, "frontend/src/components/results/InteractionDetailsModal.tsx"),
  "utf8",
);
assert.match(
  modalSrc,
  /useEffect\(\(\)\s*=>\s*\{\s*setSelectedIngredientPairIndex\(null\);\s*\},\s*\[pairResult,\s*isOpen\]\);/,
  "InteractionDetailsModal must reset selectedIngredientPairIndex when pairResult or isOpen changes",
);
assert.match(
  modalSrc,
  /pairResult\.firstSelectionKey\s*\?\s*pairResult\.firstSelectionKey\s*===\s*getMedicationSelectionKey\(firstMedication\)/,
  "InteractionDetailsModal must compare firstSelectionKey using getMedicationSelectionKey",
);

// 3. FE-05: Network, ReportPage, and DrugInformationPage use getMedicationSelectionKey
const networkSrc = fs.readFileSync(
  path.resolve(REPO_ROOT, "frontend/src/components/network/InteractionNetwork.tsx"),
  "utf8",
);
assert.ok(!networkSrc.includes("key={med.rxNormCui}"), "InteractionNetwork must not key nodes on bare rxNormCui");
assert.ok(!networkSrc.includes("id: `${first.rxNormCui}-${second.rxNormCui}`"), "InteractionNetwork must not build edge IDs from bare rxNormCui");
assert.ok(networkSrc.includes("key={getMedicationSelectionKey(med)}"));

const reportSrc = fs.readFileSync(
  path.resolve(REPO_ROOT, "frontend/src/pages/ReportPage.tsx"),
  "utf8",
);
assert.ok(!reportSrc.includes("key={med.rxNormCui}"), "ReportPage must not key medications on bare rxNormCui");
assert.ok(!reportSrc.includes("key={`${pair.first.rxNormCui}-${pair.second.rxNormCui}`}"), "ReportPage must not key pairs on bare rxNormCui");
assert.ok(reportSrc.includes("key={getMedicationSelectionKey(med)}"));

const drugInfoSrc = fs.readFileSync(
  path.resolve(REPO_ROOT, "frontend/src/pages/DrugInformationPage.tsx"),
  "utf8",
);
assert.ok(drugInfoSrc.includes("getMedicationSelectionKey(drug)"), "DrugInformationPage must use getMedicationSelectionKey fallback");

console.log("  ✓ All FE-04 & FE-05 regression assertions passed.");
