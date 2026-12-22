import "dotenv/config";
import assert from "node:assert/strict";
import http from "node:http";
import express from "express";
import mongoose from "mongoose";
import { connectToDatabase } from "../database.js";
import { DailyMedEvidenceModel } from "../models/dailyMedEvidence.js";
import { InteractionHistoryModel } from "../models/interactionHistory.js";
import { DrugModel } from "../models/drug.js";
import { RxNormDrugIngredientModel } from "../models/rxNormDrugIngredient.js";
import drugRouter from "../routes/drugRoutes.js";
import interactionRouter, {
  createNamePairKey,
  evaluateMedicationPair,
  normalizeName,
} from "../routes/interactionRoutes.js";
import { parseCsvLine } from "./importDDInter.js";
import {
  extractDailyMedEvidenceForIngredients,
  resolveDrugIngredients,
} from "../services/drugInformationService.js";
import {
  buildDailyMedCandidateKeys,
  buildExactNormalizedRegexPattern,
  clearRxNormResolutionCache,
  matchDailyMedRecordToIngredient,
  resolveCanonicalIngredientIdentifier,
  resolveDrugIdentifiersBatch,
  type DatabaseIdentifierStage,
  type RxNormStoreAdapter,
} from "../services/rxNormResolutionService.js";

function createMockStoreAdapter(params: {
  stage: DatabaseIdentifierStage;
  drugs: Array<Record<string, unknown>>;
  mappings: Array<Record<string, unknown>>;
  ingredients: Array<Record<string, unknown>>;
}): RxNormStoreAdapter {
  const filterByField = (
    rows: Array<Record<string, unknown>>,
    field: string,
    values: string[],
  ) => {
    const allowed = new Set(values);
    return rows.filter((row) => {
      const val = String(row[field] ?? "").trim();
      return Boolean(val && allowed.has(val));
    });
  };

  return {
    detectStage: async () => params.stage,
    findDrugsByField: async (field, values) =>
      filterByField(params.drugs, field, values),
    findMappingsByField: async (field, values) =>
      filterByField(
        params.mappings.filter((m) => m.isActive !== false),
        field,
        values,
      ),
    findIngredientsByField: async (field, values) =>
      filterByField(
        params.ingredients.filter((i) => i.isActive !== false),
        field,
        values,
      ),
    findIngredientsByNormalizedName: async (normalizedNames) => {
      const allowed = new Set(normalizedNames);
      return params.ingredients.filter(
        (i) =>
          i.isActive !== false &&
          allowed.has(String(i.normalizedName ?? "").trim()),
      );
    },
  };
}

async function runPhase1Tests(): Promise<void> {
  console.log("\n==================================================================");
  console.log("EGISE PHASE 1: IDENTIFIER NAMESPACE & INGREDIENT RESOLUTION TESTS");
  console.log("==================================================================\n");

  clearRxNormResolutionCache();

  // ---------------------------------------------------------------------------
  // Suite 1: Explicit Regression Tests for Collision IDs (1442128, 1665497, 1306194)
  // Tested under BOTH Stage 0 (RxAUI DB) and Stage 3 (Canonical RxCUI DB)
  // ---------------------------------------------------------------------------
  console.log("[Suite 1/5] Testing collision IDs (1442128, 1665497, 1306194) across Stage 0 & Stage 3...");

  const mockAuiToCui = new Map<string, string>([
    // Drug collision 1442128: diclofenac CUI (AUI 12332620) vs mycophenolate AUI (CUI 311880)
    ["12332620", "1442128"],
    ["1442128", "311880"],
    // Drug collision 1665497: levofloxacin CUI (AUI 12333427) vs alosetron AUI (CUI 403975)
    ["12333427", "1665497"],
    ["1665497", "403975"],
    // Ingredient collision 1306194: Chamaemelum nobile CUI (AUI 12254116) vs plant stanol ester AUI (CUI 259320)
    ["12254116", "1306194"],
    ["1306194", "259320"],
    // Ingredient mappings for the colliding SCDs
    ["12251010", "3355"],   // diclofenac
    ["12252651", "68149"],  // mycophenolate mofetil
    ["12252431", "82122"],  // levofloxacin
    ["12250398", "134618"], // alosetron
  ]);

  const stage0Store = createMockStoreAdapter({
    stage: "stage0_legacy_rxaui",
    drugs: [
      { _id: "d-diclo", rxNormCui: "12332620", displayName: "diclofenac 35 MG Oral Capsule", isActive: true },
      { _id: "d-myco", rxNormCui: "1442128", displayName: "mycophenolate mofetil 200 MG/ML Oral Suspension", isActive: true },
      { _id: "d-levo", rxNormCui: "12333427", displayName: "50 ML levofloxacin 5 MG/ML Injection", isActive: true },
      { _id: "d-alos", rxNormCui: "1665497", displayName: "alosetron 0.5 MG Oral Tablet", isActive: true },
    ],
    mappings: [
      { drugRxNormCui: "12332620", ingredientRxNormCui: "12251010", ingredientName: "diclofenac", isActive: true },
      { drugRxNormCui: "1442128", ingredientRxNormCui: "12252651", ingredientName: "mycophenolate mofetil", isActive: true },
      { drugRxNormCui: "12333427", ingredientRxNormCui: "12252431", ingredientName: "levofloxacin", isActive: true },
      { drugRxNormCui: "1665497", ingredientRxNormCui: "12250398", ingredientName: "alosetron", isActive: true },
    ],
    ingredients: [
      { _id: "i-cham", rxNormCui: "12254116", ingredientName: "Chamaemelum nobile flower extract", normalizedName: "chamaemelum nobile flower extract", isActive: true },
      { _id: "i-stanol", rxNormCui: "1306194", ingredientName: "plant stanol ester", normalizedName: "plant stanol ester", isActive: true },
    ],
  });

  const stage3Store = createMockStoreAdapter({
    stage: "stage3_canonical_rxcui",
    drugs: [
      { _id: "d-diclo", rxNormCui: "1442128", rxAui: "12332620", displayName: "diclofenac 35 MG Oral Capsule", isActive: true },
      { _id: "d-myco", rxNormCui: "311880", rxAui: "1442128", displayName: "mycophenolate mofetil 200 MG/ML Oral Suspension", isActive: true },
      { _id: "d-levo", rxNormCui: "1665497", rxAui: "12333427", displayName: "50 ML levofloxacin 5 MG/ML Injection", isActive: true },
      { _id: "d-alos", rxNormCui: "403975", rxAui: "1665497", displayName: "alosetron 0.5 MG Oral Tablet", isActive: true },
    ],
    mappings: [
      { drugRxNormCui: "1442128", drugRxAui: "12332620", ingredientRxNormCui: "3355", ingredientRxAui: "12251010", ingredientName: "diclofenac", isActive: true },
      { drugRxNormCui: "311880", drugRxAui: "1442128", ingredientRxNormCui: "68149", ingredientRxAui: "12252651", ingredientName: "mycophenolate mofetil", isActive: true },
      { drugRxNormCui: "1665497", drugRxAui: "12333427", ingredientRxNormCui: "82122", ingredientRxAui: "12252431", ingredientName: "levofloxacin", isActive: true },
      { drugRxNormCui: "403975", drugRxAui: "1665497", ingredientRxNormCui: "134618", ingredientRxAui: "12250398", ingredientName: "alosetron", isActive: true },
    ],
    ingredients: [
      { _id: "i-cham", rxNormCui: "1306194", rxAui: "12254116", ingredientName: "Chamaemelum nobile flower extract", normalizedName: "chamaemelum nobile flower extract", isActive: true },
      { _id: "i-stanol", rxNormCui: "259320", rxAui: "1306194", ingredientName: "plant stanol ester", normalizedName: "plant stanol ester", isActive: true },
    ],
  });

  for (const [label, stage, store] of [
    ["Stage 0", "stage0_legacy_rxaui", stage0Store],
    ["Stage 3", "stage3_canonical_rxcui", stage3Store],
  ] as const) {
    const opts = { stageOverride: stage, storeOverride: store, auiToCuiOverride: mockAuiToCui };

    // 1a. Collision 1442128: explicit namespaces
    const col1Explicit = await resolveDrugIdentifiersBatch(
      [
        { identifier: "1442128", namespace: "rxcui", source: "rxnorm_cui_explicit" },
        { identifier: "1442128", namespace: "rxaui", source: "rxnorm_aui_explicit" },
        { identifier: "1665497", namespace: "rxcui", source: "rxnorm_cui_explicit" },
        { identifier: "1665497", namespace: "rxaui", source: "rxnorm_aui_explicit" },
        { identifier: "1306194", namespace: "rxcui", source: "rxnorm_cui_explicit" },
        { identifier: "1306194", namespace: "rxaui", source: "rxnorm_aui_explicit" },
      ],
      opts,
    );

    assert.equal(col1Explicit.entries[0].matchedDrug?.displayName, "diclofenac 35 MG Oral Capsule", `${label}: 1442128 as rxcui must be diclofenac`);
    assert.equal(col1Explicit.entries[0].ingredients[0].rxNormCui, "3355", `${label}: 1442128 rxcui canonical ingredient must be 3355`);
    assert.equal(col1Explicit.entries[1].matchedDrug?.displayName, "mycophenolate mofetil 200 MG/ML Oral Suspension", `${label}: 1442128 as rxaui must be mycophenolate mofetil`);
    assert.equal(col1Explicit.entries[1].ingredients[0].rxNormCui, "68149", `${label}: 1442128 rxaui canonical ingredient must be 68149`);

    assert.equal(col1Explicit.entries[2].matchedDrug?.displayName, "50 ML levofloxacin 5 MG/ML Injection", `${label}: 1665497 as rxcui must be levofloxacin`);
    assert.equal(col1Explicit.entries[3].matchedDrug?.displayName, "alosetron 0.5 MG Oral Tablet", `${label}: 1665497 as rxaui must be alosetron`);

    assert.equal(col1Explicit.entries[4].ingredients[0].ingredientName, "Chamaemelum nobile flower extract", `${label}: 1306194 as rxcui must be Chamaemelum`);
    assert.equal(col1Explicit.entries[4].ingredients[0].rxNormCui, "1306194");
    assert.equal(col1Explicit.entries[5].ingredients[0].ingredientName, "plant stanol ester", `${label}: 1306194 as rxaui must be plant stanol ester`);
    assert.equal(col1Explicit.entries[5].ingredients[0].rxNormCui, "259320");

    // 1b. Unknown namespace WITHOUT provenance -> MUST report ambiguous_namespace_collision (never guess!)
    const colUnknown = await resolveDrugIdentifiersBatch(
      [
        { identifier: "1442128", namespace: "unknown", source: "api_request" },
        { identifier: "1665497", namespace: "unknown", source: "url_param" },
        { identifier: "1306194", namespace: "unknown", source: "api_request" },
      ],
      opts,
    );
    for (const [idx, colId] of ["1442128", "1665497", "1306194"].entries()) {
      assert.equal(colUnknown.entries[idx].status, "ambiguous_namespace_collision", `${label}: unknown-namespace ${colId} must report ambiguous_namespace_collision`);
      assert.equal(colUnknown.entries[idx].ingredients.length, 0, `${label}: ambiguous ${colId} must not guess ingredients`);
      assert.equal(colUnknown.entries[idx].ambiguousCandidates?.length, 2, `${label}: ambiguous ${colId} must enumerate both candidates`);
    }

    // 1c. Catalog source provenance tracks database stage deterministically
    const colCatalog = await resolveDrugIdentifiersBatch(
      [{ identifier: "1442128", namespace: "unknown", source: "rxnorm_catalog" }],
      opts,
    );
    if (stage === "stage0_legacy_rxaui") {
      assert.match(String(colCatalog.entries[0].matchedDrug?.displayName), /mycophenolate/i, "Stage 0 catalog provenance must resolve to rxaui concept");
    } else {
      assert.match(String(colCatalog.entries[0].matchedDrug?.displayName), /diclofenac/i, "Stage 3 catalog provenance must resolve to rxcui concept");
    }

    // 1d. History expectedName disambiguates 1442128 cleanly across BOTH Stage 0 & Stage 3
    const colHistory = await resolveDrugIdentifiersBatch(
      [
        { identifier: "1442128", namespace: "unknown", source: "history_record", expectedName: "mycophenolate mofetil 200 MG/ML Oral Suspension" },
        { identifier: "1442128", namespace: "unknown", source: "history_record", expectedName: "diclofenac 35 MG Oral Capsule" },
      ],
      opts,
    );
    assert.match(String(colHistory.entries[0].matchedDrug?.displayName), /mycophenolate/i, `${label}: history name provenance resolves mycophenolate`);
    assert.match(String(colHistory.entries[1].matchedDrug?.displayName), /diclofenac/i, `${label}: history name provenance resolves diclofenac`);
  }

  // Also test resolveCanonicalIngredientIdentifier for ingredient collision 1306194
  const ingAmb = await resolveCanonicalIngredientIdentifier(
    { identifier: "1306194", namespace: "unknown", source: "api_request" },
    { stageOverride: "stage3_canonical_rxcui", storeOverride: stage3Store, auiToCuiOverride: mockAuiToCui },
  );
  assert.equal(ingAmb.status, "ambiguous_namespace_collision", "Direct ingredient resolution on 1306194 with unknown namespace must report ambiguity");
  assert.equal(ingAmb.canonicalIngredientRxNormCui, undefined);

  console.log("  ✓ Suite 1 Passed: All 3 collision IDs (1442128, 1665497, 1306194) verified under explicit, catalog-stage, history-name, and unknown-ambiguous paths in Stage 0 & Stage 3.");

  // ---------------------------------------------------------------------------
  // Suite 2: Live MongoDB + Express API Route Tests
  // ---------------------------------------------------------------------------
  console.log("\n[Suite 2/5] Running live read-only Express API tests (TWOSIDES canonicalization, collisions, clinical explanations, diagnostics)...");
  await connectToDatabase();

  const app = express();
  app.use(express.json());
  app.use("/api/drugs", drugRouter);
  app.use("/api/interactions", interactionRouter);

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  const port = (server.address() as { port: number }).port;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    // 2a. Collision HTTP checks on GET /api/drugs/:rxNormCui
    const colNoNsRes = await fetch(`${baseUrl}/api/drugs/1442128`);
    assert.equal(colNoNsRes.status, 409, "GET /api/drugs/1442128 without namespace provenance must return 409 Conflict");
    const colNoNsJson = (await colNoNsRes.json()) as { candidates?: unknown[] };
    assert.equal(colNoNsJson.candidates?.length, 2, "409 response must return both collision candidates");

    const colCuiRes = await fetch(`${baseUrl}/api/drugs/1442128?namespace=rxcui`);
    assert.equal(colCuiRes.status, 200);
    const colCuiJson = (await colCuiRes.json()) as { displayName: string; canonicalRxNormCui?: string };
    assert.match(colCuiJson.displayName, /diclofenac/i);
    assert.equal(colCuiJson.canonicalRxNormCui, "1442128");

    const colAuiRes = await fetch(`${baseUrl}/api/drugs/1442128?namespace=rxaui`);
    assert.equal(colAuiRes.status, 200);
    const colAuiJson = (await colAuiRes.json()) as { displayName: string; canonicalRxNormCui?: string };
    assert.match(colAuiJson.displayName, /mycophenolate mofetil/i);
    assert.equal(colAuiJson.canonicalRxNormCui, "311880");

    const col2NoNsRes = await fetch(`${baseUrl}/api/drugs/1665497`);
    assert.equal(col2NoNsRes.status, 409, "GET /api/drugs/1665497 without namespace provenance must return 409 Conflict");
    const col2CuiRes = await fetch(`${baseUrl}/api/drugs/1665497?namespace=rxcui`);
    assert.equal(col2CuiRes.status, 200);
    assert.match(((await col2CuiRes.json()) as { displayName: string }).displayName, /levofloxacin/i);
    const col2AuiRes = await fetch(`${baseUrl}/api/drugs/1665497?namespace=rxaui`);
    assert.equal(col2AuiRes.status, 200);
    assert.match(((await col2AuiRes.json()) as { displayName: string }).displayName, /alosetron/i);

    // 2b. Search includes provenance metadata
    const searchRes = await fetch(`${baseUrl}/api/drugs/search?q=simvastatin`);
    assert.equal(searchRes.status, 200);
    const searchItems = (await searchRes.json()) as Array<{
      rxNormCui: string;
      identifierNamespace?: string;
      identifierSource?: string;
      canonicalRxNormCui?: string;
    }>;
    assert.ok(searchItems.length > 0);
    assert.ok(searchItems[0].identifierNamespace === "rxaui" || searchItems[0].identifierNamespace === "rxcui");
    assert.equal(searchItems[0].identifierSource, "rxnorm_catalog");

    // 2c. POST /api/interactions/check with Stage-0 RxAUIs resolves TWOSIDES canonically!
    // Simvastatin (AUI 12323821 -> CUI 198211 -> ing CUI 36567) + Amiodarone (AUI 12342459 -> CUI 833528 -> ing CUI 703)
    const checkSimvaAmioRes = await fetch(`${baseUrl}/api/interactions/check`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ rxNormCuis: ["12323821", "12342459"] }),
    });
    assert.equal(checkSimvaAmioRes.status, 200);
    const simvaAmioData = (await checkSimvaAmioRes.json()) as {
      ingredientIds: string[];
      pairResults: Array<{
        firstMedicationRxNormCui: string;
        secondMedicationRxNormCui: string;
        firstMedicationIngredients: string[];
        secondMedicationIngredients: string[];
        interaction?: { eventCount: number; firstRxNormCui: string; secondRxNormCui: string };
        ddinterInteraction?: { level: string };
      }>;
      interactions: Array<{ eventCount: number }>;
      dailyMedEvidence: Array<{ ingredientRxNormCui: string }>;
      mappingDiagnostics?: {
        twosidesCanonicalOnlyEnforced: boolean;
        ambiguousIdentifiers: unknown[];
        resolvedViaLegacyRxAui: string[];
      };
    };

    assert.deepEqual(
      [...simvaAmioData.ingredientIds].sort(),
      ["36567", "703"].sort(),
      "ingredientIds returned by /check must be canonical ingredient RxCUIs (36567, 703)",
    );
    assert.equal(simvaAmioData.pairResults.length, 1);
    assert.ok(simvaAmioData.pairResults[0].interaction, "TWOSIDES interaction must resolve in live Stage-0 DB using canonical ingredient CUIs");
    assert.equal(simvaAmioData.pairResults[0].interaction?.eventCount, 1868, "Simvastatin + Amiodarone TWOSIDES eventCount must equal 1868");
    assert.equal(simvaAmioData.pairResults[0].ddinterInteraction?.level, "Major");
    assert.ok(simvaAmioData.dailyMedEvidence.length > 0, "DailyMed evidence must still match live Stage-0 labels cleanly");
    assert.ok(
      simvaAmioData.dailyMedEvidence.some((d) => d.ingredientRxNormCui === "36567"),
      "Returned DailyMed evidence must normalize cleanly to canonical ingredient CUI 36567",
    );
    assert.equal(simvaAmioData.mappingDiagnostics?.twosidesCanonicalOnlyEnforced, true);

    // 2d. POST /api/interactions/check with unknown-namespace collision ID 1442128 flags ambiguity instead of guessing
    const ambCheckRes = await fetch(`${baseUrl}/api/interactions/check`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ rxNormCuis: ["1442128", "12323821"] }),
    });
    assert.equal(ambCheckRes.status, 200);
    const ambCheckData = (await ambCheckRes.json()) as {
      pairResults: Array<{ lookupStatus?: string; firstMedicationIngredients: string[] }>;
      mappingDiagnostics?: { ambiguousIdentifiers: Array<{ identifier: string }> };
    };
    assert.equal(ambCheckData.mappingDiagnostics?.ambiguousIdentifiers.length, 1);
    assert.equal(ambCheckData.mappingDiagnostics?.ambiguousIdentifiers[0].identifier, "1442128");
    assert.equal(ambCheckData.pairResults[0].lookupStatus, "unmapped_ingredient");
    assert.deepEqual(ambCheckData.pairResults[0].firstMedicationIngredients, []);

    // Same 1442128 with explicit provenance resolves deterministically
    const resolvedWithProvRes = await fetch(`${baseUrl}/api/interactions/check`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        rxNormCuis: ["1442128", "12323821"],
        identifierSources: {
          "1442128": {
            namespace: "rxaui",
            source: "history_record",
            name: "mycophenolate mofetil 200 MG/ML Oral Suspension",
          },
        },
      }),
    });
    assert.equal(resolvedWithProvRes.status, 200);
    const resolvedWithProvData = (await resolvedWithProvRes.json()) as {
      mappingDiagnostics?: { ambiguousIdentifiers: unknown[] };
      pairResults: Array<{ firstMedicationIngredients: string[]; lookupStatus?: string }>;
    };
    assert.equal(resolvedWithProvData.mappingDiagnostics?.ambiguousIdentifiers.length, 0);
    assert.equal(resolvedWithProvData.pairResults[0].lookupStatus, "evaluated");
    assert.deepEqual(resolvedWithProvData.pairResults[0].firstMedicationIngredients, ["68149"]);

    // 2e. ClinicalInteractionExplanation canonical CUI lookup (aspirin 1191 + sildenafil 136411)
    const aspirinMapping = await RxNormDrugIngredientModel.findOne({
      ingredientName: /^aspirin$/i,
      isActive: true,
    })
      .select("drugRxNormCui")
      .lean();
    const sildenafilMapping = await RxNormDrugIngredientModel.findOne({
      ingredientName: /^sildenafil$/i,
      isActive: true,
    })
      .select("drugRxNormCui")
      .lean();
    if (aspirinMapping && sildenafilMapping) {
      const cieRes = await fetch(`${baseUrl}/api/interactions/check`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          rxNormCuis: [aspirinMapping.drugRxNormCui, sildenafilMapping.drugRxNormCui],
        }),
      });
      assert.equal(cieRes.status, 200);
      const cieData = (await cieRes.json()) as {
        clinicalExplanations: Array<{ firstIngredientRxNormCui: string; secondIngredientRxNormCui: string }>;
        dailyMedEvidence: Array<{ ingredientRxNormCui: string }>;
      };
      assert.ok(cieData.clinicalExplanations.length >= 1, "ClinicalInteractionExplanation (1191 + 136411) must resolve cleanly from Stage-0 SCDs");
      assert.ok(
        cieData.dailyMedEvidence.some((d) => d.ingredientRxNormCui === "1191"),
        "All aspirin DailyMed records (including the 8 extra Stage-0 labels) must resolve onto canonical CUI 1191",
      );
    }

    console.log("  ✓ Suite 2 Passed: HTTP routes enforce namespace separation, resolve TWOSIDES (1868 events), preserve DailyMed, and emit diagnostics.");

    // ---------------------------------------------------------------------------
    // Suite 3: False Self-Interaction Fix
    // ---------------------------------------------------------------------------
    console.log("\n[Suite 3/5] Verifying false self-interaction prevention (evaluateMedicationPair & API)...");

    const selfEval = evaluateMedicationPair({
      firstMedication: "MED_SIMVA_20",
      secondMedication: "MED_SIMVA_40",
      firstIngredients: ["36567"],
      secondIngredients: ["36567"],
      interactions: [],
      clinicalExplanations: [],
      ddinterByPairKey: new Map(),
      dailyMedEvidence: [
        {
          ingredientRxNormCui: "36567",
          ingredientName: "Simvastatin",
          setId: "set-simva",
          sections: [{ title: "7 Drug Interactions", text: "Simvastatin interacts with strong CYP3A4 inhibitors." }],
        },
      ],
      ingredientNames: new Map([["36567", "simvastatin"]]),
    });
    assert.equal(selfEval.ingredientPairResults?.length, 0, "Shared identical ingredient pair (36567, 36567) must be skipped");
    assert.equal(selfEval.clinicalExplanation, undefined, "No self-interaction clinicalExplanation must be fabricated");
    assert.equal(selfEval.lookupStatus, "evaluated");

    // Live API test with two distinct Simvastatin products sharing active ingredient simvastatin
    const simvaDocs = await RxNormDrugIngredientModel.find({
      ingredientRxNormCui: "12250576",
      isActive: true,
    })
      .select("drugRxNormCui")
      .limit(2)
      .lean();
    if (simvaDocs.length === 2) {
      const selfApiRes = await fetch(`${baseUrl}/api/interactions/check`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          rxNormCuis: [simvaDocs[0].drugRxNormCui, simvaDocs[1].drugRxNormCui],
        }),
      });
      assert.equal(selfApiRes.status, 200);
      const selfApiData = (await selfApiRes.json()) as {
        pairResults: Array<{ ingredientPairResults?: unknown[]; interaction?: unknown; ddinterInteraction?: unknown }>;
        mappingDiagnostics?: { selfPairsExcludedCount: number };
      };
      assert.equal(selfApiData.pairResults[0].ingredientPairResults?.length, 0);
      assert.equal(selfApiData.pairResults[0].interaction, undefined);
      assert.equal(selfApiData.pairResults[0].ddinterInteraction, undefined);
      assert.ok((selfApiData.mappingDiagnostics?.selfPairsExcludedCount ?? 0) >= 1);
    }

    console.log("  ✓ Suite 3 Passed: Shared active-ingredient self-pairs are excluded cleanly without fabricated interaction evidence.");

    // ---------------------------------------------------------------------------
    // Suite 4: DDInter Quote-Aware CSV Parsing & Safe Exact Normalization
    // ---------------------------------------------------------------------------
    console.log("\n[Suite 4/5] Verifying DDInter quote-aware CSV parsing & rejection of unsafe salt/parenthetical stripping...");

    const quotedRow = parseCsvLine('DDInter300,"Antihemophilic factor, human recombinant",DDInter299,Amiodarone,Moderate');
    assert.deepEqual(quotedRow, [
      "DDInter300",
      "Antihemophilic factor, human recombinant",
      "DDInter299",
      "Amiodarone",
      "Moderate",
    ]);

    const escapedQuoteRow = parseCsvLine('DDInter1,"Drug ""Alpha"", 10mg",DDInter2,Warfarin,Major');
    assert.deepEqual(escapedQuoteRow, [
      "DDInter1",
      'Drug "Alpha", 10mg',
      "DDInter2",
      "Warfarin",
      "Major",
    ]);

    // Unsafe stripping guards
    assert.notEqual(
      normalizeName("Betamethasone"),
      normalizeName("Betamethasone (topical)"),
      "Parenthetical qualifiers must NEVER be stripped blindly",
    );
    assert.notEqual(
      normalizeName("Sodium glycerophosphate"),
      normalizeName("calcium glycerophosphate"),
      "Salt forms must NEVER be stripped blindly",
    );
    assert.notEqual(
      normalizeName("Sodium cellulose phosphate"),
      normalizeName("cellulose"),
      "Salt/ester qualifiers must NEVER be stripped blindly",
    );
    assert.equal(
      createNamePairKey("  Amiodarone   hydrochloride ", "Simvastatin"),
      createNamePairKey("simvastatin", "amiodarone hydrochloride"),
      "Safe whitespace & case normalization must remain commutative",
    );
    const spacedRegex = new RegExp(buildExactNormalizedRegexPattern("Vitamin   B12"), "i");
    assert.ok(spacedRegex.test("vitamin b12"));
    assert.equal(spacedRegex.test("vitamin b12 (topical)"), false);

    console.log("  ✓ Suite 4 Passed: DDInter quote-aware CSV parser and safe normalization checks verified.");

    // ---------------------------------------------------------------------------
    // Suite 5: DailyMed 174 Records & Legacy History Preservation
    // ---------------------------------------------------------------------------
    console.log("\n[Suite 5/5] Verifying DailyMed 174 record preservation, Stage-0 collision safety, and history RxAUI resolution...");

    const dailyMedCount = await DailyMedEvidenceModel.countDocuments();
    assert.equal(dailyMedCount, 174, "All 174 live DailyMed records must remain intact in MongoDB");

    // Verify DailyMed collision guard (1306194 plant stanol ester vs Chamaemelum nobile)
    const { cuiToExpectedAuis } = buildDailyMedCandidateKeys(
      [{ rxNormCui: "1306194", rxAui: "12254116", ingredientName: "Chamaemelum nobile flower extract" }],
      mockAuiToCui,
    );
    assert.equal(
      matchDailyMedRecordToIngredient(
        { ingredientRxNormCui: "1306194", ingredientName: "plant stanol ester" },
        { rxNormCui: "1306194", rxAui: "12254116", ingredientName: "Chamaemelum nobile flower extract" },
        cuiToExpectedAuis,
        "stage0_legacy_rxaui",
      ),
      false,
      "Stage-0 AUI 1306194 (plant stanol ester) must never leak onto CUI 1306194 (Chamaemelum nobile)",
    );

    // Check aspirin + metformin DailyMed retrieval using resolved canonical ingredients
    const aspirinMed = await DrugModel.findOne({ displayName: /aspirin/i }).lean();
    if (aspirinMed) {
      const aspIngs = await resolveDrugIngredients({
        rxNormCui: aspirinMed.rxNormCui,
        rxAui: aspirinMed.rxAui,
        expectedName: aspirinMed.displayName,
      });
      const aspDaily = await extractDailyMedEvidenceForIngredients(aspIngs);
      assert.ok(
        aspDaily.sideEffects.length > 0 || aspDaily.precautions.length > 0,
        "Aspirin canonical ingredient resolution must still match live DailyMed labels",
      );
    }

    // Verify all existing interactionhistories items resolve cleanly
    const histories = await InteractionHistoryModel.find({}).lean();
    assert.ok(histories.length > 0, "Existing interactionhistories records must remain preserved");
    const historyInputs = histories.flatMap((h) =>
      (h.medications ?? []).map((m) => ({
        identifier: String(m.rxNormCui ?? "").trim(),
        namespace: "unknown" as const,
        source: "history_record" as const,
        expectedName: m.name,
      })),
    );
    const historyResolution = await resolveDrugIdentifiersBatch(historyInputs);
    const unresolvedHistory = historyResolution.entries.filter(
      (e) => e.status === "ambiguous_namespace_collision" || e.status === "not_found",
    );
    assert.equal(
      unresolvedHistory.length,
      0,
      `All ${historyInputs.length} existing history medication items must resolve cleanly without ambiguity or data loss`,
    );

    console.log(`  ✓ Suite 5 Passed: 174 DailyMed records preserved and all ${historyInputs.length} history medication items resolved cleanly.`);

    console.log("\n==================================================================");
    console.log("ALL 5 EGISE PHASE 1 VERIFICATION SUITES PASSED SUCCESSFULLY!");
    console.log("==================================================================\n");
  } finally {
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
    await mongoose.disconnect();
  }
}

void runPhase1Tests().catch((error) => {
  console.error("\n❌ Phase 1 test suite failed:", error);
  process.exitCode = 1;
});
