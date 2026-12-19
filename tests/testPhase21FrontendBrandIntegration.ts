import assert from "node:assert/strict";

import {
  findPairResultForPair,
  getBrandDisplayState,
  getCleanGenericProductName,
  getMedicationSelectionKey,
} from "../frontend/src/lib/utils";
import {
  buildHistoryPayload,
  mapHistoryMedicationToMedication,
} from "../frontend/src/lib/historyPayload";
import type { AnalysisResponse, Medication } from "../frontend/src/types";

function runFrontendBrandIntegrationTests(): void {
  console.log("\n==================================================================");
  console.log("EGISE PHASE 2.1: FRONTEND BRAND DISPLAY & HISTORY SESSION TESTS");
  console.log("==================================================================\n");

  const aleveMed: Medication = {
    name: "naproxen sodium 220 MG Oral Tablet",
    genericName: "naproxen sodium",
    classification: "RxNorm Branded Drug",
    rxNormCui: "849728",
    canonicalRxNormCui: "849728",
    identifierNamespace: "rxcui",
    identifierSource: "rxnorm_catalog",
    conceptType: "SBD",
    selectedBrand: "Aleve",
    sbdRxNormCui: "849728",
    scdRxNormCui: "849574",
    dosageForm: "Tablet",
    strength: "220 MG",
  };

  const fioricetMed: Medication = {
    name: "acetaminophen 300 MG / butalbital 50 MG / caffeine 40 MG Oral Capsule",
    genericName: "acetaminophen / butalbital / caffeine",
    classification: "RxNorm Branded Drug",
    rxNormCui: "1432261",
    canonicalRxNormCui: "1432261",
    identifierNamespace: "rxcui",
    identifierSource: "rxnorm_catalog",
    conceptType: "SBD",
    selectedBrand: "Fioricet",
    sbdRxNormCui: "1432261",
    scdRxNormCui: "1432260",
    dosageForm: "Capsule",
    strength: "300 MG / 50 MG / 40 MG",
  };

  const genericApapMed: Medication = {
    name: "acetaminophen 500 MG Oral Capsule",
    genericName: "acetaminophen",
    classification: "RxNorm Clinical Drug",
    rxNormCui: "198439",
    canonicalRxNormCui: "198439",
    identifierNamespace: "rxcui",
    identifierSource: "rxnorm_catalog",
    conceptType: "SCD",
    brandNames: ["Tylenol", "Feverall"],
    dosageForm: "Capsule",
    strength: "500 MG",
  };

  // Colliding Stage-0 rxNormCui 1665190 across opposite namespaces
  const ativanCollisionMed: Medication = {
    name: "1 ML lorazepam 2 MG/ML Injection",
    genericName: "lorazepam",
    classification: "RxNorm Branded Drug",
    rxNormCui: "1665190",
    identifierNamespace: "rxcui",
    conceptType: "SBD",
    selectedBrand: "Ativan",
    sbdRxNormCui: "1665190",
  };
  const imatinibCollisionMed: Medication = {
    name: "imatinib 400 MG Oral Tablet",
    genericName: "imatinib",
    classification: "RxNorm Clinical Drug",
    rxNormCui: "1665190",
    identifierNamespace: "rxaui",
    conceptType: "SCD",
  };

  assert.notEqual(
    getMedicationSelectionKey(ativanCollisionMed),
    getMedicationSelectionKey(imatinibCollisionMed),
    "Colliding Stage-0 rxNormCui strings across rxcui SBD vs rxaui SCD must have distinct selectionKeys",
  );

  // Separate brand vs generic display states
  assert.deepEqual(getBrandDisplayState(aleveMed), {
    brandName: "Aleve",
    label: "Aleve",
    isIdentified: true,
  });
  assert.deepEqual(getBrandDisplayState(fioricetMed), {
    brandName: "Fioricet",
    label: "Fioricet",
    isIdentified: true,
  });
  assert.deepEqual(getBrandDisplayState(genericApapMed), {
    brandName: undefined,
    label: "Brand not identified",
    isIdentified: false,
  });
  assert.equal(
    getCleanGenericProductName("naproxen sodium 220 MG Oral Tablet [Aleve]"),
    "naproxen sodium 220 MG Oral Tablet",
  );

  // Pair lookup preserves selectionKey and brand provenance
  const mockAnalysis: AnalysisResponse = {
    selectedScdIds: ["849728", "1432261", "198439"],
    ingredientIds: ["7258", "161", "19860", "1886"],
    checkedPairs: 3,
    interactions: [],
    pairResults: [
      {
        firstMedicationRxNormCui: "849728",
        secondMedicationRxNormCui: "198439",
        firstSelectionKey: getMedicationSelectionKey(aleveMed),
        secondSelectionKey: getMedicationSelectionKey(genericApapMed),
        firstSelectedBrand: "Aleve",
        firstMedicationIngredients: ["7258"],
        secondMedicationIngredients: ["161"],
        lookupStatus: "evaluated",
      },
      {
        firstMedicationRxNormCui: "1432261",
        secondMedicationRxNormCui: "198439",
        firstSelectionKey: getMedicationSelectionKey(fioricetMed),
        secondSelectionKey: getMedicationSelectionKey(genericApapMed),
        firstSelectedBrand: "Fioricet",
        firstMedicationIngredients: ["161", "19860", "1886"],
        secondMedicationIngredients: ["161"],
        lookupStatus: "evaluated",
      },
    ],
  };

  assert.equal(
    findPairResultForPair(mockAnalysis.pairResults!, aleveMed, genericApapMed)?.firstSelectedBrand,
    "Aleve",
  );
  assert.equal(
    findPairResultForPair(mockAnalysis.pairResults!, fioricetMed, genericApapMed)?.firstSelectedBrand,
    "Fioricet",
  );

  // History save & replay preserve exact selected brand and unbranded status
  const historyPayload = buildHistoryPayload([aleveMed, fioricetMed, genericApapMed], mockAnalysis);
  assert.equal(historyPayload.medications[0].selectedBrand, "Aleve");
  assert.equal(historyPayload.medications[0].conceptType, "SBD");
  assert.equal(historyPayload.medications[0].sbdRxNormCui, "849728");
  assert.equal(historyPayload.medications[1].selectedBrand, "Fioricet");
  assert.equal(historyPayload.medications[2].selectedBrand, undefined);

  const replayedAleve = mapHistoryMedicationToMedication(historyPayload.medications[0]);
  const replayedFioricet = mapHistoryMedicationToMedication(historyPayload.medications[1]);
  const replayedGeneric = mapHistoryMedicationToMedication(historyPayload.medications[2]);

  assert.equal(replayedAleve.selectedBrand, "Aleve");
  assert.equal(replayedAleve.conceptType, "SBD");
  assert.equal(replayedFioricet.selectedBrand, "Fioricet");
  assert.equal(replayedGeneric.selectedBrand, undefined);
  assert.equal(getBrandDisplayState(replayedGeneric).label, "Brand not identified");

  console.log("  ✓ All frontend brand display, selection key, and history roundtrip assertions passed.");
  console.log("==================================================================\n");
}

runFrontendBrandIntegrationTests();
