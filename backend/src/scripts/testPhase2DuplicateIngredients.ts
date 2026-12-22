import "dotenv/config";
import assert from "node:assert/strict";
import http from "node:http";
import express from "express";
import mongoose from "mongoose";
import { connectToDatabase } from "../database.js";
import { RxNormDrugIngredientModel } from "../models/rxNormDrugIngredient.js";
import interactionRouter from "../routes/interactionRoutes.js";
import { detectDuplicateActiveIngredients, type DuplicateIngredientFinding } from "../services/duplicateIngredientService.js";
import type { DrugResolutionEntry } from "../services/rxNormResolutionService.js";

function makeResolvedEntry(params: {
  id: string;
  canonicalDrugCui?: string;
  legacyDrugAui?: string;
  displayName: string;
  genericName?: string;
  brandNames?: string[];
  classifications?: Array<{ className: string; system: string; code?: string }>;
  ingredients: Array<{
    rxNormCui: string;
    rxAui?: string;
    ingredientName: string;
    canonicalResolved?: boolean;
  }>;
}): DrugResolutionEntry {
  return {
    requestedIdentifier: params.id,
    requestedNamespace: "rxcui",
    requestedSource: "test_fixture",
    status: "resolved",
    resolvedNamespace: "rxcui",
    resolvedDisplayName: params.displayName,
    canonicalDrugRxNormCui: params.canonicalDrugCui ?? params.id,
    legacyDrugRxAui: params.legacyDrugAui,
    matchedDrug: {
      rxNormCui: params.canonicalDrugCui ?? params.id,
      displayName: params.displayName,
      genericName: params.genericName,
      brandNames: params.brandNames ?? [],
      classifications: params.classifications ?? [],
    },
    ingredients: params.ingredients.map((i) => ({
      rxNormCui: i.rxNormCui,
      rxAui: i.rxAui,
      ingredientName: i.ingredientName,
      storageIngredientId: i.rxNormCui,
      canonicalResolved: i.canonicalResolved ?? true,
      resolutionNamespace: "rxcui",
    })),
    resolvedViaLegacyRxAui: false,
  };
}

async function runPhase2Tests(): Promise<void> {
  console.log("\n==================================================================");
  console.log("EGISE PHASE 2: DUPLICATE ACTIVE INGREDIENT DETECTION TESTS");
  console.log("==================================================================\n");

  // ---------------------------------------------------------------------------
  // Suite 1: Brands, Strengths, Dosage Forms, and Routes
  // ---------------------------------------------------------------------------
  console.log("[Suite 1/5] Testing duplicate detection across brands, strengths, dosage forms, and routes...");

  // 1a. Different brands and strengths (Naproxen [Aleve], [Anaprox], generic SCD)
  const brandEntries = [
    makeResolvedEntry({
      id: "849728",
      displayName: "naproxen sodium 220 MG Oral Tablet [Aleve]",
      ingredients: [{ rxNormCui: "7258", ingredientName: "naproxen" }],
    }),
    makeResolvedEntry({
      id: "849438",
      displayName: "naproxen sodium 550 MG Oral Tablet [Anaprox]",
      ingredients: [{ rxNormCui: "7258", ingredientName: "naproxen" }],
    }),
    makeResolvedEntry({
      id: "849398",
      displayName: "naproxen sodium 275 MG Oral Tablet",
      ingredients: [{ rxNormCui: "7258", ingredientName: "naproxen" }],
    }),
  ];

  const brandSummary = detectDuplicateActiveIngredients(brandEntries);
  assert.equal(brandSummary.totalDuplicateGroups, 1);
  assert.equal(brandSummary.totalMedicationsInvolved, 3);
  assert.equal(brandSummary.therapeuticClassOverlapIncluded, false);

  const naproxenFinding = brandSummary.findings[0];
  assert.equal(naproxenFinding.findingType, "exact_active_ingredient_duplication");
  assert.equal(naproxenFinding.equivalenceBasis, "canonical_rxnorm_ingredient_cui");
  assert.equal(naproxenFinding.ingredientRxNormCui, "7258");
  assert.equal(naproxenFinding.medicationCount, 3);
  assert.equal(naproxenFinding.duplicationDimensions.multipleBrandsOrProducts, true);
  assert.equal(naproxenFinding.duplicationDimensions.differentStrengths, true);
  assert.equal(naproxenFinding.medications[0].brandLabel, "Aleve");
  assert.equal(naproxenFinding.medications[1].brandLabel, "Anaprox");
  assert.equal(naproxenFinding.medications[0].strength, "220 MG");
  assert.equal(naproxenFinding.medications[1].strength, "550 MG");
  assert.match(naproxenFinding.explanation, /naproxen.*RxNorm CUI 7258/i);
  assert.equal(naproxenFinding.evidence[0].sourceName, "RxNorm");

  // 1b. Different dosage forms and routes (Oral Capsule vs Rectal Suppository)
  const formRouteEntries = [
    makeResolvedEntry({
      id: "198439",
      displayName: "acetaminophen 500 MG Oral Capsule",
      ingredients: [{ rxNormCui: "161", ingredientName: "acetaminophen" }],
    }),
    makeResolvedEntry({
      id: "198443",
      displayName: "acetaminophen 650 MG Rectal Suppository",
      ingredients: [{ rxNormCui: "161", ingredientName: "acetaminophen" }],
    }),
  ];

  const formRouteSummary = detectDuplicateActiveIngredients(formRouteEntries);
  assert.equal(formRouteSummary.totalDuplicateGroups, 1);
  const apapFormFinding = formRouteSummary.findings[0];
  assert.equal(apapFormFinding.ingredientRxNormCui, "161");
  assert.equal(apapFormFinding.duplicationDimensions.differentStrengths, true);
  assert.equal(apapFormFinding.duplicationDimensions.differentDosageForms, true);
  assert.equal(apapFormFinding.duplicationDimensions.differentRoutes, true);
  assert.ok(apapFormFinding.clinicalContextNotice, "Differing routes (Oral vs Rectal) must emit clinicalContextNotice");
  assert.match(apapFormFinding.clinicalContextNotice ?? "", /Oral vs\. Rectal|routes of administration/i);

  // 1c. Same validated canonical RxCUI across oral capsule & epolamine patch
  const diclofenacRouteEntries = [
    makeResolvedEntry({
      id: "1442128",
      displayName: "diclofenac 35 MG Oral Capsule",
      ingredients: [{ rxNormCui: "3355", ingredientName: "diclofenac" }],
    }),
    makeResolvedEntry({
      id: "855626",
      displayName: "Twice-Daily diclofenac epolamine 0.013 MG/MG Medicated Patch",
      ingredients: [{ rxNormCui: "3355", ingredientName: "diclofenac" }],
    }),
  ];
  const dicloSummary = detectDuplicateActiveIngredients(diclofenacRouteEntries);
  assert.equal(dicloSummary.totalDuplicateGroups, 1);
  assert.equal(dicloSummary.findings[0].duplicationDimensions.differentDosageForms, true);
  assert.equal(dicloSummary.findings[0].duplicationDimensions.differentRoutes, true);
  assert.ok(dicloSummary.findings[0].clinicalContextNotice);
  assert.match(dicloSummary.findings[0].clinicalContextNotice ?? "", /salt\/ester forms/i);

  console.log("  ✓ Suite 1 Passed: Branded, multi-strength, multi-form, and multi-route duplicates accurately grouped with formulation notices.");

  // ---------------------------------------------------------------------------
  // Suite 2: Combination Medications & Multi-Ingredient Products
  // ---------------------------------------------------------------------------
  console.log("\n[Suite 2/5] Testing combination product active-ingredient overlap...");

  const comboOverlapEntries = [
    makeResolvedEntry({
      id: "198439",
      displayName: "acetaminophen 500 MG Oral Capsule",
      ingredients: [{ rxNormCui: "161", ingredientName: "acetaminophen" }],
    }),
    makeResolvedEntry({
      id: "205323",
      displayName: "acetaminophen 325 MG / butalbital 50 MG Oral Tablet",
      ingredients: [
        { rxNormCui: "161", ingredientName: "acetaminophen" },
        { rxNormCui: "1815", ingredientName: "butalbital" },
      ],
    }),
  ];

  const comboSummary = detectDuplicateActiveIngredients(comboOverlapEntries);
  assert.equal(comboSummary.totalDuplicateGroups, 1);
  assert.equal(comboSummary.crossCombinationGroups, 1);
  const comboApap = comboSummary.findings[0];
  assert.equal(comboApap.ingredientRxNormCui, "161");
  assert.equal(comboApap.duplicationDimensions.involvesCombinationProduct, true);
  assert.equal(comboApap.duplicationDimensions.differentStrengths, true);
  assert.equal(comboApap.medications[1].strength, "325 MG", "Component strength must extract acetaminophen 325 MG rather than butalbital 50 MG");
  assert.equal(comboApap.medications[1].isCombinationProduct, true);

  // Two multi-ingredient combinations sharing two distinct active ingredients
  const dualComboEntries = [
    makeResolvedEntry({
      id: "COMBO_1",
      displayName: "amlodipine 5 MG / atorvastatin 20 MG Oral Tablet",
      ingredients: [
        { rxNormCui: "17767", ingredientName: "amlodipine" },
        { rxNormCui: "83367", ingredientName: "atorvastatin" },
      ],
    }),
    makeResolvedEntry({
      id: "COMBO_2",
      displayName: "amlodipine 10 MG / atorvastatin 40 MG Oral Tablet [Caduet]",
      ingredients: [
        { rxNormCui: "17767", ingredientName: "amlodipine" },
        { rxNormCui: "83367", ingredientName: "atorvastatin" },
      ],
    }),
  ];
  const dualSummary = detectDuplicateActiveIngredients(dualComboEntries);
  assert.equal(dualSummary.totalDuplicateGroups, 2);
  assert.deepEqual(
    dualSummary.findings.map((f) => f.ingredientRxNormCui).sort(),
    ["17767", "83367"].sort(),
  );

  console.log("  ✓ Suite 2 Passed: Combination product overlaps resolved accurately per constituent canonical RxCUI.");

  // ---------------------------------------------------------------------------
  // Suite 3: Negative & Boundary Guards (Distinct Salts, Class Overlap, Collisions)
  // ---------------------------------------------------------------------------
  console.log("\n[Suite 3/5] Verifying distinct salts, therapeutic-class overlap separation, and unmapped/collision guards...");

  // 3a. Distinct salts with separate canonical RxCUIs (NEVER strip salt words)
  const distinctSaltEntries = [
    makeResolvedEntry({
      id: "242590",
      displayName: "ferrous gluconate 240 MG Oral Tablet",
      ingredients: [{ rxNormCui: "24942", ingredientName: "ferrous gluconate" }],
    }),
    makeResolvedEntry({
      id: "310325",
      displayName: "ferrous sulfate 325 MG Oral Tablet",
      ingredients: [{ rxNormCui: "24947", ingredientName: "ferrous sulfate" }],
    }),
    makeResolvedEntry({
      id: "198631",
      displayName: "calcium carbonate 500 MG Oral Tablet",
      ingredients: [{ rxNormCui: "1897", ingredientName: "calcium carbonate" }],
    }),
    makeResolvedEntry({
      id: "310326",
      displayName: "calcium citrate 950 MG Oral Tablet",
      ingredients: [{ rxNormCui: "47613", ingredientName: "calcium citrate" }],
    }),
    makeResolvedEntry({
      id: "197361",
      displayName: "amlodipine 5 MG Oral Tablet",
      ingredients: [{ rxNormCui: "17767", ingredientName: "amlodipine" }],
    }),
    makeResolvedEntry({
      id: "2376950",
      displayName: "levamlodipine 2.5 MG Oral Tablet",
      ingredients: [{ rxNormCui: "2376944", ingredientName: "levamlodipine" }],
    }),
  ];
  const distinctSaltSummary = detectDuplicateActiveIngredients(distinctSaltEntries);
  assert.equal(
    distinctSaltSummary.totalDuplicateGroups,
    0,
    "Distinct salt/stereoisomer canonical CUIs must NEVER be falsely flagged as duplicate active ingredients",
  );

  // 3b. Same therapeutic class (Statins) with distinct active ingredients -> 0 exact duplicates
  const sameClassEntries = [
    makeResolvedEntry({
      id: "198211",
      displayName: "simvastatin 40 MG Oral Tablet",
      classifications: [{ className: "HMG-CoA Reductase Inhibitor", system: "FDA EPC" }],
      ingredients: [{ rxNormCui: "36567", ingredientName: "simvastatin" }],
    }),
    makeResolvedEntry({
      id: "617314",
      displayName: "atorvastatin 20 MG Oral Tablet",
      classifications: [{ className: "HMG-CoA Reductase Inhibitor", system: "FDA EPC" }],
      ingredients: [{ rxNormCui: "83367", ingredientName: "atorvastatin" }],
    }),
  ];
  const sameClassSummary = detectDuplicateActiveIngredients(sameClassEntries);
  assert.equal(
    sameClassSummary.totalDuplicateGroups,
    0,
    "Same-class distinct ingredients (Simvastatin vs Atorvastatin) must NEVER be flagged as exact ingredient duplicates",
  );

  // 3c. Unmapped / ambiguous collision / non-canonical entries must NOT be guessed into duplicates
  const unmappedAndCollisionEntries: DrugResolutionEntry[] = [
    makeResolvedEntry({
      id: "1442128-cui",
      canonicalDrugCui: "1442128",
      displayName: "diclofenac 35 MG Oral Capsule",
      ingredients: [{ rxNormCui: "3355", ingredientName: "diclofenac" }],
    }),
    {
      requestedIdentifier: "1442128",
      requestedNamespace: "unknown",
      requestedSource: "api_request",
      status: "ambiguous_namespace_collision",
      ingredients: [],
      resolvedViaLegacyRxAui: false,
      reason: "Ambiguous collision",
    },
    makeResolvedEntry({
      id: "UNMAPPED_ING",
      displayName: "Unverified Drug",
      ingredients: [{ rxNormCui: "UNVERIFIED_ID", ingredientName: "unknown", canonicalResolved: false }],
    }),
  ];
  const guardedSummary = detectDuplicateActiveIngredients(unmappedAndCollisionEntries);
  assert.equal(guardedSummary.totalDuplicateGroups, 0);

  console.log("  ✓ Suite 3 Passed: Distinct salts, therapeutic-class overlap, and ambiguous/non-canonical entries produce 0 false duplicates.");

  // ---------------------------------------------------------------------------
  // Suite 4: Live Stage-0 MongoDB & Express POST /api/interactions/check Tests
  // ---------------------------------------------------------------------------
  console.log("\n[Suite 4/5] Running live read-only MongoDB + Express API tests...");
  await connectToDatabase();

  const app = express();
  app.use(express.json());
  app.use("/api/interactions", interactionRouter);

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  const port = (server.address() as { port: number }).port;
  const checkUrl = `http://127.0.0.1:${port}/api/interactions/check`;

  try {
    // 4a. Find real Stage-0 acetaminophen products with distinct strengths/forms and combination overlap
    const apapMappings = await RxNormDrugIngredientModel.find({
      ingredientName: /^acetaminophen$/i,
      isActive: true,
    })
      .select("drugRxNormCui drugName ingredientRxNormCui")
      .limit(250)
      .lean();

    const singleApap = apapMappings.find((m) => !/\s+\/\s+/.test(m.drugName) && /capsule/i.test(m.drugName));
    const comboApapDoc =
      apapMappings.find((m) => /\s+\/\s+/.test(m.drugName) && /\[Fioricet\]/i.test(m.drugName)) ??
      apapMappings.find((m) => /\s+\/\s+/.test(m.drugName));
    const suppositoryApap = apapMappings.find(
      (m) => !/\s+\/\s+/.test(m.drugName) && /suppository/i.test(m.drugName) && m.drugRxNormCui !== singleApap?.drugRxNormCui,
    );
    assert.ok(singleApap && comboApapDoc, "Live Stage-0 DB must contain both single and combination acetaminophen SCDs");

    const apapRes = await fetch(checkUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        rxNormCuis: [singleApap.drugRxNormCui, comboApapDoc.drugRxNormCui],
      }),
    });
    assert.equal(apapRes.status, 200);
    const apapJson = (await apapRes.json()) as {
      duplicateIngredients?: DuplicateIngredientFinding[];
      duplicateIngredientSummary?: {
        totalDuplicateGroups: number;
        crossCombinationGroups: number;
        therapeuticClassOverlapIncluded: boolean;
      };
      pairResults: Array<{
        interaction?: unknown;
        ddinterInteraction?: unknown;
        clinicalExplanation?: unknown;
        ingredientPairResults?: Array<{
          firstIngredientRxNormCui: string;
          secondIngredientRxNormCui: string;
        }>;
      }>;
      mappingDiagnostics?: { selfPairsExcludedCount: number };
    };

    assert.equal(apapJson.duplicateIngredientSummary?.totalDuplicateGroups, 1);
    assert.equal(apapJson.duplicateIngredientSummary?.crossCombinationGroups, 1);
    assert.equal(apapJson.duplicateIngredientSummary?.therapeuticClassOverlapIncluded, false);
    assert.ok(apapJson.duplicateIngredients && apapJson.duplicateIngredients.length === 1);
    assert.equal(apapJson.duplicateIngredients[0].ingredientRxNormCui, "161");
    assert.equal(apapJson.duplicateIngredients[0].duplicationDimensions.involvesCombinationProduct, true);
    assert.ok((apapJson.mappingDiagnostics?.selfPairsExcludedCount ?? 0) >= 1, "Self-pair exclusion must still guard acetaminophen–acetaminophen");
    assert.ok(
      (apapJson.pairResults[0].ingredientPairResults ?? []).every(
        (ip) => ip.firstIngredientRxNormCui !== ip.secondIngredientRxNormCui,
      ),
      "Shared acetaminophen must never emit a self-ingredient pair (161, 161)",
    );

    if (suppositoryApap) {
      const formRes = await fetch(checkUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          rxNormCuis: [singleApap.drugRxNormCui, suppositoryApap.drugRxNormCui],
        }),
      });
      assert.equal(formRes.status, 200);
      const formJson = (await formRes.json()) as {
        duplicateIngredients?: DuplicateIngredientFinding[];
        pairResults: Array<{
          interaction?: unknown;
          ddinterInteraction?: unknown;
          ingredientPairResults?: unknown[];
        }>;
      };
      assert.equal(formJson.duplicateIngredients?.length, 1);
      assert.equal(formJson.duplicateIngredients?.[0].duplicationDimensions.differentDosageForms, true);
      assert.equal(formJson.duplicateIngredients?.[0].duplicationDimensions.differentRoutes, true);
      assert.ok(formJson.duplicateIngredients?.[0].clinicalContextNotice);
      assert.equal(formJson.pairResults[0].ingredientPairResults?.length, 0);
      assert.equal(formJson.pairResults[0].ddinterInteraction, undefined);
      assert.equal(formJson.pairResults[0].interaction, undefined);
    }

    // 4b. Non-duplicate interacting pair (Simvastatin 12323821 + Amiodarone 12342459): 0 duplicate ingredients + full DDI/TWOSIDES intact
    const nonDupRes = await fetch(checkUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ rxNormCuis: ["12323821", "12342459"] }),
    });
    assert.equal(nonDupRes.status, 200);
    const nonDupJson = (await nonDupRes.json()) as {
      duplicateIngredients?: DuplicateIngredientFinding[];
      duplicateIngredientSummary?: { totalDuplicateGroups: number };
      pairResults: Array<{
        interaction?: { eventCount: number };
        ddinterInteraction?: { level: string };
      }>;
    };
    assert.equal(nonDupJson.duplicateIngredientSummary?.totalDuplicateGroups, 0);
    assert.deepEqual(nonDupJson.duplicateIngredients, []);
    assert.equal(nonDupJson.pairResults[0].interaction?.eventCount, 1868);
    assert.equal(nonDupJson.pairResults[0].ddinterInteraction?.level, "Major");

    // 4c. Live DB distinct salts: ferrous gluconate vs ferrous sulfate -> 0 duplicates
    const ferrousGluc = await RxNormDrugIngredientModel.findOne({
      ingredientName: /^ferrous gluconate$/i,
      isActive: true,
    })
      .select("drugRxNormCui")
      .lean();
    const ferrousSulf = await RxNormDrugIngredientModel.findOne({
      ingredientName: /^ferrous sulfate$/i,
      isActive: true,
    })
      .select("drugRxNormCui")
      .lean();
    if (ferrousGluc && ferrousSulf) {
      const saltRes = await fetch(checkUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          rxNormCuis: [ferrousGluc.drugRxNormCui, ferrousSulf.drugRxNormCui],
        }),
      });
      assert.equal(saltRes.status, 200);
      const saltJson = (await saltRes.json()) as {
        duplicateIngredientSummary?: { totalDuplicateGroups: number };
      };
      assert.equal(saltJson.duplicateIngredientSummary?.totalDuplicateGroups, 0);
    }

    // 4d. Ambiguous collision ID 1442128 without provenance + diclofenac must NOT falsely report duplicate
    const ambRes = await fetch(checkUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        rxNormCuis: ["1442128", "12332620"],
        identifierSources: {
          "12332620": { namespace: "rxaui", source: "rxnorm_catalog" },
        },
      }),
    });
    assert.equal(ambRes.status, 200);
    const ambJson = (await ambRes.json()) as {
      duplicateIngredientSummary?: { totalDuplicateGroups: number };
      mappingDiagnostics?: { ambiguousIdentifiers: Array<{ identifier: string }> };
    };
    assert.equal(ambJson.mappingDiagnostics?.ambiguousIdentifiers[0]?.identifier, "1442128");
    assert.equal(ambJson.duplicateIngredientSummary?.totalDuplicateGroups, 0);

    console.log("  ✓ Suite 4 Passed: Live Stage-0 Express checks return accurate duplicate findings while preserving TWOSIDES, DDInter, salt separation, and collision guards.");
  } finally {
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
    await mongoose.disconnect();
  }

  console.log("\n==================================================================");
  console.log("ALL 4 EGISE PHASE 2 BACKEND VERIFICATION SUITES PASSED SUCCESSFULLY!");
  console.log("==================================================================\n");
}

void runPhase2Tests().catch((error) => {
  console.error("\n❌ Phase 2 test suite failed:", error);
  process.exitCode = 1;
});
