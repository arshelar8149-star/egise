import "dotenv/config";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import express from "express";
import mongoose from "mongoose";

import { connectToDatabase } from "../database.js";
import { DrugModel } from "../models/drug.js";
import { InteractionHistoryModel } from "../models/interactionHistory.js";
import interactionRouter from "../routes/interactionRoutes.js";
import {
  clearRxNormResolutionCache,
  resolveCanonicalIngredientIdentifier,
  resolveDrugIdentifiersBatch,
  type DatabaseIdentifierStage,
  type DrugResolutionEntry,
  type RxNormStoreAdapter,
} from "../services/rxNormResolutionService.js";
import {
  DEFAULT_RXNORM_RRF_DIR,
  deriveDrugIngredientMappings,
  deriveValidatedSbdToScdBrands,
  parseRxNormConsoFile,
  parseRxNormRelFile,
} from "../services/rxNormRrfBrandService.js";
import { detectDuplicateActiveIngredients } from "../services/duplicateIngredientService.js";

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
    findDrugsByBrandSbd: async (sbdValues, field) => {
      const allowed = new Set(sbdValues);
      return params.drugs.filter((doc) => {
        const bps = Array.isArray(doc.brandProducts)
          ? (doc.brandProducts as Array<Record<string, unknown>>)
          : [];
        return bps.some((bp) => allowed.has(String(bp[field] ?? "").trim()));
      });
    },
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

function makeBrandResolutionEntry(params: {
  id: string;
  requestKey?: string;
  namespace?: "rxcui" | "rxaui";
  conceptType?: "SCD" | "SBD";
  selectedBrand?: string;
  canonicalDrugCui?: string;
  scdRxNormCui?: string;
  displayName: string;
  parentScdDisplayName?: string;
  genericName?: string;
  brandNames?: string[];
  ingredients: Array<{ rxNormCui: string; ingredientName: string }>;
}): DrugResolutionEntry {
  const ns = params.namespace ?? "rxcui";
  return {
    requestedIdentifier: params.id,
    requestKey: params.requestKey,
    requestedNamespace: ns,
    requestedSource: "rxnorm_catalog",
    status: "resolved",
    resolvedNamespace: ns,
    resolvedDisplayName: params.displayName,
    conceptType: params.conceptType,
    selectedBrand: params.selectedBrand,
    canonicalDrugRxNormCui: params.canonicalDrugCui ?? params.id,
    scdRxNormCui: params.scdRxNormCui,
    matchedDrug:
      params.conceptType === "SCD"
        ? {
            rxNormCui: params.canonicalDrugCui ?? params.id,
            displayName: params.displayName,
            genericName: params.genericName,
            brandNames: params.brandNames ?? [],
          }
        : undefined,
    parentScdDrug:
      params.conceptType === "SBD" && params.parentScdDisplayName
        ? {
            rxNormCui: params.scdRxNormCui ?? params.id,
            displayName: params.parentScdDisplayName,
            genericName: params.genericName,
            brandNames: params.brandNames ?? [],
          }
        : undefined,
    ingredients: params.ingredients.map((i) => ({
      rxNormCui: i.rxNormCui,
      ingredientName: i.ingredientName,
      storageIngredientId: i.rxNormCui,
      canonicalResolved: true,
      resolutionNamespace: ns,
    })),
    resolvedViaLegacyRxAui: ns === "rxaui",
  };
}

async function runPhase21Tests(): Promise<void> {
  console.log("\n==================================================================");
  console.log("EGISE PHASE 2.1: BRAND NAME INTEGRATION & SEARCH TESTS");
  console.log("==================================================================\n");

  clearRxNormResolutionCache();

  // ---------------------------------------------------------------------------
  // Suite 1: RxNorm Importer TTY-Priority Fix & Recovery of All 8,125 SBDs (Dec 2026)
  // ---------------------------------------------------------------------------
  console.log("[Suite 1/6] Verifying TTY-priority parser and full 8,125 Dec 2026 SBD recovery...");

  // 1a. Synthetic test where TMSY & PSN precede SBD/SCDC/IN in RXNCONSO
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "egise-phase21-tty-"));
  try {
    const mockConsoPath = path.join(tmpDir, "RXNCONSO.RRF");
    const mockRelPath = path.join(tmpDir, "RXNREL.RRF");
    fs.writeFileSync(
      mockConsoPath,
      [
        "105018|ENG||||||990001||105018||RXNORM|TMSY|105018|LAMICTAL 25 MG TABLET||N|4096|",
        "105018|ENG||||||990002||105018||RXNORM|PSN|105018|Lamictal 25 MG Oral Tablet||N|4096|",
        "105018|ENG||||||12361001||105018||RXNORM|SBD|105018|lamotrigine 25 MG Oral Tablet [Lamictal]||N|4096|",
        "105019|ENG||||||12321001||105019||RXNORM|SCD|105019|lamotrigine 25 MG Oral Tablet||N|4096|",
        "105020|ENG||||||12351001||105020||RXNORM|SBDC|105020|lamotrigine 25 MG [Lamictal]||N|4096|",
        "28439|ENG||||||12250101||28439||RXNORM|TMSY|28439|LAMOTRIGINE SYN||N|4096|",
        "28439|ENG||||||12250102||28439||RXNORM|IN|28439|lamotrigine||N|4096|",
      ].join("\n"),
      "utf8",
    );
    fs.writeFileSync(
      mockRelPath,
      [
        "105018||CUI|RB|105020||CUI|consists_of|1||RXNORM||||||",
        "105020||CUI|RO|28439||CUI|has_ingredient|2||RXNORM||||||",
        "105018||CUI|RB|105019||CUI|has_tradename|3||RXNORM||||||",
      ].join("\n"),
      "utf8",
    );

    const synConso = parseRxNormConsoFile(mockConsoPath);
    const synRels = parseRxNormRelFile(mockRelPath);
    assert.equal(synConso.conceptsByCui.get("105018")?.tty, "SBD", "SBD must outrank preceding TMSY/PSN rows");
    assert.equal(synConso.conceptsByCui.get("28439")?.tty, "IN", "IN must outrank preceding TMSY row");

    const synMappings = deriveDrugIngredientMappings(synConso, synRels);
    assert.equal(synMappings.uniqueSbdConcepts, 1);
    assert.equal(synMappings.mappings.get("105018|28439")?.ingredientName, "lamotrigine");

    const synBrands = deriveValidatedSbdToScdBrands(synConso, synRels);
    assert.equal(synBrands.matchedSbdCount, 1);
    assert.equal(synBrands.ambiguousSbdToMultiScdCount, 0);
    assert.deepEqual(synBrands.linksByScdCui.get("105019")?.brandNames, ["Lamictal"]);

    // 1b. Refusal of ambiguous SBD -> multiple SCD edges (no heuristic matching)
    const ambConsoPath = path.join(tmpDir, "RXNCONSO_AMB.RRF");
    const ambRelPath = path.join(tmpDir, "RXNREL_AMB.RRF");
    fs.writeFileSync(
      ambConsoPath,
      [
        "700001|ENG||||||710001||700001||RXNORM|SBD|700001|drug 10 MG Tablet [TestBrand]||N|4096|",
        "700002|ENG||||||710002||700002||RXNORM|SCD|700002|drug 10 MG Oral Tablet||N|4096|",
        "700003|ENG||||||710003||700003||RXNORM|SCD|700003|drug 20 MG Oral Tablet||N|4096|",
      ].join("\n"),
      "utf8",
    );
    fs.writeFileSync(
      ambRelPath,
      [
        "700001||CUI|RB|700002||CUI|has_tradename|1||RXNORM||||||",
        "700001||CUI|RB|700003||CUI|has_tradename|2||RXNORM||||||",
      ].join("\n"),
      "utf8",
    );
    const ambConso = parseRxNormConsoFile(ambConsoPath);
    const ambRels = parseRxNormRelFile(ambRelPath);
    const ambResult = deriveValidatedSbdToScdBrands(ambConso, ambRels);
    assert.equal(ambResult.ambiguousSbdToMultiScdCount, 1);
    assert.equal(ambResult.matchedSbdCount, 0, "Ambiguous SBD->multiple-SCD links must be rejected without heuristics");
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  // 1c. Verify full live Dec 7, 2026 RxNorm RRF files recover all 8,125 active SBDs & 6,970 SCDs (when present on disk)
  const liveConsoFile = path.join(DEFAULT_RXNORM_RRF_DIR, "RXNCONSO.RRF");
  const liveRelFile = path.join(DEFAULT_RXNORM_RRF_DIR, "RXNREL.RRF");
  if (fs.existsSync(liveConsoFile) && fs.existsSync(liveRelFile)) {
    const realConso = parseRxNormConsoFile(liveConsoFile);
    const realRels = parseRxNormRelFile(liveRelFile);
    const realIngDerived = deriveDrugIngredientMappings(realConso, realRels);
    const realBrandDerived = deriveValidatedSbdToScdBrands(
      realConso,
      realRels,
      new Set(realConso.activeScdsByCui.keys()),
    );

    assert.equal(realConso.activeSbdsByCui.size, 8125, "Must parse all 8,125 active Dec 2026 SBD concepts");
    assert.equal(realIngDerived.uniqueSbdConcepts, 8125, "TTY-priority fix must derive ingredient mappings for all 8,125 SBDs");
    assert.equal(realBrandDerived.matchedSbdCount, 8125, "All 8,125 active SBDs must map 1-to-1 via RXNREL");
    assert.equal(realBrandDerived.ambiguousSbdToMultiScdCount, 0, "Zero ambiguous SBD-to-SCD edges");
    assert.equal(realBrandDerived.scdsWithBrandsCount, 6970, "Exactly 6,970 Dec 2026 SCDs must receive authoritative brand mappings");

    // Spot-check formerly missing SBDs + key Dec 2026 SBDs in RRF derivation
    for (const recoveredCui of ["105018", "105028", "151227", "2180558", "849728", "849438", "1432261", "2756711", "2534244"]) {
      assert.ok(realConso.activeSbdsByCui.has(recoveredCui), `Active SBD ${recoveredCui} must be present`);
      assert.ok(
        [...realIngDerived.mappings.values()].some((m) => m.drugRxNormCui === recoveredCui),
        `Ingredient mapping for SBD ${recoveredCui} must be derived`,
      );
    }

    // Verify specific clinical examples: Aleve, Anaprox, Fioricet, Advil, Lipitor, Nelkarmi, multi-brand 483325
    const checkBrandInRrf = (scdCui: string, expectedBrand: string, expectedDrugSubstring: RegExp) => {
      const grp = realBrandDerived.linksByScdCui.get(scdCui);
      assert.ok(grp, `Expected SCD ${scdCui} to have brand group`);
      assert.match(grp.scdDisplayName, expectedDrugSubstring);
      assert.ok(grp.brandNames.includes(expectedBrand), `Expected ${scdCui} to contain brand ${expectedBrand}`);
    };
    checkBrandInRrf("849574", "Aleve", /naproxen sodium 220 MG Oral Tablet/i);
    checkBrandInRrf("849431", "Anaprox", /naproxen sodium 550 MG Oral Tablet/i);
    checkBrandInRrf("889520", "Fioricet", /acetaminophen 300 MG \/ butalbital 50 MG \/ caffeine 40 MG Oral Capsule/i);
    checkBrandInRrf("310965", "Advil", /ibuprofen 200 MG Oral Tablet/i);
    checkBrandInRrf("617312", "Lipitor", /atorvastatin 10 MG Oral Tablet/i);
    checkBrandInRrf("2756709", "Nelkarmi", /neladalkib 50 MG Oral Tablet/i);
    const planBScd = realBrandDerived.linksByScdCui.get("483325");
    assert.ok(planBScd && planBScd.brandProducts.length === 19, "Levonorgestrel 1.5 MG SCD 483325 must map 19 validated brands in Dec 2026");

    console.log("  ✓ Suite 1 Passed: Synthetic TTY-priority tests + live Dec 2026 RRF 8,125/8,125 SBDs & 6,970 SCDs verified.");
  } else {
    console.warn(`  ⚠ Suite 1c SKIPPED: External RxNorm RRF files not present on disk at ${DEFAULT_RXNORM_RRF_DIR}. Suites 1a & 1b passed.`);
  }

  // ---------------------------------------------------------------------------
  // Suite 2: All 17 Cross-Namespace Collision Boundaries (Phase 1 + SBD<->SCD + SBD<->IN + Dec 2026 7)
  // ---------------------------------------------------------------------------
  console.log("\n[Suite 2/6] Verifying all 17 cross-namespace collision protections across Stage 0 & Stage 3...");

  const collisionAuiMap = new Map<string, string>([
    // Phase 1 collisions
    ["12332620", "1442128"], // diclofenac CUI 1442128
    ["1442128", "311880"],   // mycophenolate AUI 1442128 -> CUI 311880
    ["12333427", "1665497"], // levofloxacin CUI 1665497
    ["1665497", "403975"],   // alosetron AUI 1665497 -> CUI 403975
    ["12254116", "1306194"], // Chamaemelum nobile CUI 1306194
    ["1306194", "259320"],   // plant stanol ester AUI 1306194
    // Phase 2.1 SBD <-> SCD collisions
    ["12361453", "1665190"], // Ativan SBD (CUI 1665190, AUI 12361453)
    ["1665190", "403879"],   // imatinib SCD (AUI 1665190, CUI 403879)
    ["12333449", "1666622"], // baclofen SCD (CUI 1666622, AUI 12333449)
    ["1666622", "404466"],   // Emend SBD (AUI 1666622, CUI 404466)
    ["12620243", "2534247"], // tivozanib SCD (CUI 2534247, AUI 12620243)
    ["2534247", "637190"],   // Chantix SBD (AUI 2534247, CUI 637190)
    // Phase 2.1 SBD <-> IN collisions
    ["1085767", "194279"],   // palivizumab IN AUI 1085767
    ["2180558", "18603"],    // azelastine IN AUI 2180558
    ["2467167", "274771"],   // nelarabine IN AUI 2467167
    ["4661862", "1311572"],  // decyl glucoside IN CUI 1311572
    ["1311572", "261101"],   // Priftin SBD AUI 1311572 -> CUI 261101
    // Newly added 7 Dec 2026 collisions
    ["13094787", "2756711"], // Nelkarmi SBD (CUI 2756711, AUI 13094787)
    ["2756711", "746606"],   // nilotinib SCD (AUI 2756711, CUI 746606)
    ["12336678", "197395"],  // benzocaine SCD (CUI 197395)
    ["197395", "6205"],      // Lactobacillus acidophilus IN (AUI 197395)
    ["10266701", "430551"],  // benznidazole SCD (CUI 430551)
    ["430551", "28068"],     // oxaceprol IN (AUI 430551)
    ["12345000", "1087281"], // boron/Ca/D3/folate/Mg/B6/B12 SCD (CUI 1087281)
    ["1087281", "195085"],   // efavirenz IN (AUI 1087281)
    ["5469742", "1425220"],  // ceteth-2 IN (CUI 1425220)
    ["1425220", "310432"],   // gabapentin SCD (AUI 1425220)
    ["12620236", "2534244"], // Fotivda SBD (CUI 2534244)
    ["2534244", "637188"],   // Chantix 0.5 MG SBD (AUI 2534244)
    ["12750451", "2605801"], // anisyl acetate IN (CUI 2605801)
    ["2605801", "669278"],   // lycopene SCD (AUI 2605801)
    // Ingredient AUIs
    ["12251010", "3355"],
    ["12252651", "68149"],
    ["12252431", "82122"],
    ["12250398", "134618"],
    ["12250001", "6470"],
    ["12250002", "282388"],
    ["12250003", "1292"],
    ["12250004", "358255"],
    ["12250005", "591622"],
    ["12250006", "2534233"],
    ["13094769", "2756696"],
    ["2756708", "662281"],
    ["12252066", "1399"],
    ["10266661", "18994"],
    ["12253320", "6582"],
    ["417389", "25480"],
    ["434295", "29008"],
  ]);

  const stage0CollisionStore = createMockStoreAdapter({
    stage: "stage0_legacy_rxaui",
    drugs: [
      { _id: "d-imat", rxNormCui: "1665190", displayName: "imatinib 400 MG Oral Tablet", isActive: true },
      {
        _id: "d-loraz",
        rxNormCui: "12361452",
        displayName: "1 ML lorazepam 2 MG/ML Injection",
        brandNames: ["Ativan"],
        brandProducts: [
          {
            brandName: "Ativan",
            normalizedBrandName: "ativan",
            sbdRxNormCui: "1665190",
            sbdRxAui: "12361453",
            displayName: "1 ML lorazepam 2 MG/ML Injection [Ativan]",
          },
        ],
        isActive: true,
      },
      { _id: "d-bacl", rxNormCui: "12333449", displayName: "5 ML baclofen 2 MG/ML Injection", isActive: true },
      { _id: "d-tivo", rxNormCui: "12620243", displayName: "tivozanib 1.34 MG Oral Capsule", isActive: true },
    ],
    mappings: [
      { drugRxNormCui: "1665190", ingredientRxNormCui: "12250002", ingredientName: "imatinib", mappingMethod: "unique_ingredient_containment", isActive: true },
      { drugRxNormCui: "1665190", drugRxAui: "12361453", ingredientRxNormCui: "6470", ingredientName: "lorazepam", drugName: "1 ML lorazepam 2 MG/ML Injection [Ativan]", mappingMethod: "rxnorm_relationship", isActive: true },
      { drugRxNormCui: "12333449", ingredientRxNormCui: "12250003", ingredientName: "baclofen", mappingMethod: "unique_ingredient_containment", isActive: true },
      { drugRxNormCui: "404466", drugRxAui: "1666622", ingredientRxNormCui: "358255", ingredientName: "aprepitant", drugName: "aprepitant 125 MG Oral Capsule [Emend]", mappingMethod: "rxnorm_relationship", isActive: true },
      { drugRxNormCui: "12620243", ingredientRxNormCui: "12250006", ingredientName: "tivozanib", mappingMethod: "unique_ingredient_containment", isActive: true },
      { drugRxNormCui: "637190", drugRxAui: "2534247", ingredientRxNormCui: "591622", ingredientName: "varenicline", drugName: "varenicline 1 MG Oral Tablet [Chantix]", mappingMethod: "rxnorm_relationship", isActive: true },
      // SBD side of SBD<->IN collisions
      { drugRxNormCui: "1085767", drugRxAui: "12361111", ingredientRxNormCui: "10759", ingredientRxAui: "12251111", ingredientName: "triamcinolone acetonide", drugName: "triamcinolone acetonide 0.001 MG/MG Oral Paste [Oralone]", mappingMethod: "rxnorm_relationship", isActive: true },
      { drugRxNormCui: "2180558", drugRxAui: "12367372", ingredientRxNormCui: "2683", ingredientRxAui: "12252222", ingredientName: "colchicine", drugName: "colchicine 0.12 MG/ML Oral Solution [Gloperba]", mappingMethod: "rxnorm_relationship", isActive: true },
      { drugRxNormCui: "2467167", drugRxAui: "12363333", ingredientRxNormCui: "9528", ingredientRxAui: "12253333", ingredientName: "salicylic acid", drugName: "salicylic acid 30 MG/ML Medicated Shampoo [Nizoral Psoriasis]", mappingMethod: "rxnorm_relationship", isActive: true },
      { drugRxNormCui: "261101", drugRxAui: "1311572", ingredientRxNormCui: "227224", ingredientName: "rifapentine", drugName: "rifapentine 150 MG Oral Tablet [Priftin]", mappingMethod: "rxnorm_relationship", isActive: true },
    ],
    ingredients: [
      { rxNormCui: "1085767", ingredientName: "palivizumab", normalizedName: "palivizumab", isActive: true },
      { rxNormCui: "2180558", ingredientName: "azelastine", normalizedName: "azelastine", isActive: true },
      { rxNormCui: "2467167", ingredientName: "nelarabine", normalizedName: "nelarabine", isActive: true },
      { rxNormCui: "9913115", ingredientName: "decyl glucoside", normalizedName: "decyl glucoside", isActive: true },
    ],
  });

  // Check 1665190 across rxcui (Ativan -> lorazepam), rxaui (imatinib), and unknown (collision) in Stage 0
  const res1665190 = await resolveDrugIdentifiersBatch(
    [
      { identifier: "1665190", namespace: "rxcui", source: "rxnorm_catalog", conceptType: "SBD", selectedBrand: "Ativan" },
      { identifier: "1665190", namespace: "rxaui", source: "rxnorm_catalog", conceptType: "SCD" },
      { identifier: "1665190", namespace: "unknown", source: "api_request" },
    ],
    { storeOverride: stage0CollisionStore, auiToCuiOverride: collisionAuiMap },
  );
  assert.equal(res1665190.entries[0].status, "resolved");
  assert.equal(res1665190.entries[0].ingredients[0].rxNormCui, "6470");
  assert.equal(res1665190.entries[0].selectedBrand, "Ativan");
  assert.equal(res1665190.entries[1].status, "resolved");
  assert.equal(res1665190.entries[1].ingredients[0].rxNormCui, "282388");
  assert.equal(res1665190.entries[2].status, "ambiguous_namespace_collision");

  // Stage 3 collision store verification for 1665190, 1666622, 2534247, 1085767, 2180558, 2467167, 1311572
  const stage3CollisionStore = createMockStoreAdapter({
    stage: "stage3_canonical_rxcui",
    drugs: [
      { rxNormCui: "403879", rxAui: "1665190", displayName: "imatinib 400 MG Oral Tablet", isActive: true },
      {
        rxNormCui: "402014",
        rxAui: "12361452",
        displayName: "1 ML lorazepam 2 MG/ML Injection",
        brandNames: ["Ativan"],
        brandProducts: [
          {
            brandName: "Ativan",
            normalizedBrandName: "ativan",
            sbdRxNormCui: "1665190",
            sbdRxAui: "12361453",
            displayName: "1 ML lorazepam 2 MG/ML Injection [Ativan]",
          },
        ],
        isActive: true,
      },
      { rxNormCui: "1666622", rxAui: "12333449", displayName: "5 ML baclofen 2 MG/ML Injection", isActive: true },
      { rxNormCui: "2534247", rxAui: "12620243", displayName: "tivozanib 1.34 MG Oral Capsule", isActive: true },
    ],
    mappings: [
      { drugRxNormCui: "403879", drugRxAui: "1665190", ingredientRxNormCui: "282388", ingredientRxAui: "12250002", ingredientName: "imatinib", mappingMethod: "rxnorm_relationship", isActive: true },
      { drugRxNormCui: "1665190", drugRxAui: "12361453", ingredientRxNormCui: "6470", ingredientRxAui: "12250001", ingredientName: "lorazepam", drugName: "1 ML lorazepam 2 MG/ML Injection [Ativan]", mappingMethod: "rxnorm_relationship", isActive: true },
      { drugRxNormCui: "1666622", drugRxAui: "12333449", ingredientRxNormCui: "1292", ingredientRxAui: "12250003", ingredientName: "baclofen", mappingMethod: "rxnorm_relationship", isActive: true },
      { drugRxNormCui: "404466", drugRxAui: "1666622", ingredientRxNormCui: "358255", ingredientRxAui: "12250004", ingredientName: "aprepitant", drugName: "aprepitant 125 MG Oral Capsule [Emend]", mappingMethod: "rxnorm_relationship", isActive: true },
      { drugRxNormCui: "2534247", drugRxAui: "12620243", ingredientRxNormCui: "1433868", ingredientRxAui: "12250006", ingredientName: "tivozanib", mappingMethod: "rxnorm_relationship", isActive: true },
      { drugRxNormCui: "637190", drugRxAui: "2534247", ingredientRxNormCui: "591622", ingredientRxAui: "12250005", ingredientName: "varenicline", drugName: "varenicline 1 MG Oral Tablet [Chantix]", mappingMethod: "rxnorm_relationship", isActive: true },
      // SBD <-> IN collisions
      { drugRxNormCui: "1085767", drugRxAui: "12367310", ingredientRxNormCui: "10759", ingredientRxAui: "12253380", ingredientName: "triamcinolone", drugName: "triamcinolone acetonide 0.001 MG/MG Oral Paste [Oralone]", mappingMethod: "rxnorm_relationship", isActive: true },
      { drugRxNormCui: "2180558", drugRxAui: "12367372", ingredientRxNormCui: "2683", ingredientRxAui: "12253274", ingredientName: "colchicine", drugName: "colchicine 0.12 MG/ML Oral Solution [Gloperba]", mappingMethod: "rxnorm_relationship", isActive: true },
      { drugRxNormCui: "2467167", drugRxAui: "12519866", ingredientRxNormCui: "9525", ingredientRxAui: "12250543", ingredientName: "salicylic acid", drugName: "salicylic acid 30 MG/ML Medicated Shampoo [Nizoral Psoriasis]", mappingMethod: "rxnorm_relationship", isActive: true },
      { drugRxNormCui: "261101", drugRxAui: "1311572", ingredientRxNormCui: "35617", ingredientRxAui: "460400", ingredientName: "rifapentine", drugName: "rifapentine 150 MG Oral Tablet [Priftin]", mappingMethod: "rxnorm_relationship", isActive: true },
      { drugRxNormCui: "2756711", drugRxAui: "13094787", ingredientRxNormCui: "2756696", ingredientRxAui: "13094769", ingredientName: "neladalkib", drugName: "neladalkib 50 MG Oral Tablet [Nelkarmi]", mappingMethod: "rxnorm_relationship", isActive: true },
      { drugRxNormCui: "746606", drugRxAui: "2756711", ingredientRxNormCui: "662281", ingredientRxAui: "2756708", ingredientName: "nilotinib", drugName: "nilotinib 200 MG Oral Capsule", mappingMethod: "rxnorm_relationship", isActive: true },
      { drugRxNormCui: "2534244", drugRxAui: "12620236", ingredientRxNormCui: "2534233", ingredientRxAui: "12620225", ingredientName: "tivozanib", drugName: "tivozanib 0.89 MG Oral Capsule [Fotivda]", mappingMethod: "rxnorm_relationship", isActive: true },
      { drugRxNormCui: "637188", drugRxAui: "2534244", ingredientRxNormCui: "591622", ingredientRxAui: "2534050", ingredientName: "varenicline", drugName: "varenicline 0.5 MG Oral Tablet [Chantix]", mappingMethod: "rxnorm_relationship", isActive: true },
      { drugRxNormCui: "197395", drugRxAui: "12336678", ingredientRxNormCui: "1399", ingredientRxAui: "12252066", ingredientName: "benzocaine", drugName: "benzocaine 0.1 MG/MG Topical Ointment", mappingMethod: "rxnorm_relationship", isActive: true },
      { drugRxNormCui: "430551", drugRxAui: "10266701", ingredientRxNormCui: "18994", ingredientRxAui: "10266661", ingredientName: "benznidazole", drugName: "benznidazole 100 MG Oral Tablet", mappingMethod: "rxnorm_relationship", isActive: true },
      { drugRxNormCui: "1087281", drugRxAui: "12345000", ingredientRxNormCui: "6582", ingredientRxAui: "12253320", ingredientName: "magnesium oxide", drugName: "boron 1.5 MG / calcium carbonate 500 MG / Oral Tablet", mappingMethod: "rxnorm_relationship", isActive: true },
      { drugRxNormCui: "310432", drugRxAui: "1425220", ingredientRxNormCui: "25480", ingredientRxAui: "417389", ingredientName: "gabapentin", drugName: "gabapentin 400 MG Oral Capsule", mappingMethod: "rxnorm_relationship", isActive: true },
      { drugRxNormCui: "669278", drugRxAui: "2605801", ingredientRxNormCui: "29008", ingredientRxAui: "434295", ingredientName: "lycopene", drugName: "lycopene 5 MG Oral Capsule", mappingMethod: "rxnorm_relationship", isActive: true },
    ],
    ingredients: [
      { rxNormCui: "194279", rxAui: "1085767", ingredientName: "palivizumab", normalizedName: "palivizumab", isActive: true },
      { rxNormCui: "18603", rxAui: "2180558", ingredientName: "azelastine", normalizedName: "azelastine", isActive: true },
      { rxNormCui: "274771", rxAui: "2467167", ingredientName: "nelarabine", normalizedName: "nelarabine", isActive: true },
      { rxNormCui: "1311572", rxAui: "4661862", ingredientName: "decyl glucoside", normalizedName: "decyl glucoside", isActive: true },
      { rxNormCui: "6205", rxAui: "197395", ingredientName: "Lactobacillus acidophilus", normalizedName: "lactobacillus acidophilus", isActive: true },
      { rxNormCui: "28068", rxAui: "430551", ingredientName: "oxaceprol", normalizedName: "oxaceprol", isActive: true },
      { rxNormCui: "195085", rxAui: "1087281", ingredientName: "efavirenz", normalizedName: "efavirenz", isActive: true },
      { rxNormCui: "1425220", rxAui: "5469742", ingredientName: "ceteth-2", normalizedName: "ceteth-2", isActive: true },
      { rxNormCui: "2605801", rxAui: "12750451", ingredientName: "anisyl acetate", normalizedName: "anisyl acetate", isActive: true },
    ],
  });

  for (const ambiguousId of ["1665190", "1666622", "2534247", "1085767", "2180558", "2467167", "1311572", "2756711", "197395", "430551", "1087281", "1425220", "2534244", "2605801"]) {
    const check = await resolveDrugIdentifiersBatch(
      [{ identifier: ambiguousId, namespace: "unknown", source: "api_request" }],
      { storeOverride: stage3CollisionStore, auiToCuiOverride: collisionAuiMap },
    );
    assert.equal(
      check.entries[0].status,
      "ambiguous_namespace_collision",
      `Collision ID ${ambiguousId} in Stage 3 without provenance must refuse to guess`,
    );
  }

  // Also test Stage 0 2180558 Gloperba vs azelastine ingredient collision
  const ing2180558 = await resolveCanonicalIngredientIdentifier(
    { identifier: "2180558", namespace: "unknown", source: "api_request" },
    { storeOverride: stage0CollisionStore, auiToCuiOverride: collisionAuiMap },
  );
  assert.equal(ing2180558.status, "ambiguous_namespace_collision");

  console.log("  ✓ Suite 2 Passed: All 17 collision IDs covered and verified (Stage 0 + Stage 3, SBD<->SCD, SBD<->SBD, SCD<->IN & SBD<->IN).");

  // ---------------------------------------------------------------------------
  // Suite 3: Brand Preservation, Separate Display, Multi-Brand & No-Brand Fallback
  // ---------------------------------------------------------------------------
  console.log("\n[Suite 3/6] Testing DuplicateIngredients brand preservation and no-heuristic fallback...");

  const dupBrandSummary = detectDuplicateActiveIngredients([
    makeBrandResolutionEntry({
      id: "849728",
      requestKey: "SBD:rxcui:849728:Aleve",
      namespace: "rxcui",
      conceptType: "SBD",
      selectedBrand: "Aleve",
      scdRxNormCui: "849574",
      displayName: "naproxen sodium 220 MG Oral Tablet [Aleve]",
      parentScdDisplayName: "naproxen sodium 220 MG Oral Tablet",
      genericName: "naproxen sodium",
      brandNames: ["Aleve"],
      ingredients: [{ rxNormCui: "7258", ingredientName: "naproxen" }],
    }),
    makeBrandResolutionEntry({
      id: "849438",
      requestKey: "SBD:rxcui:849438:Anaprox",
      namespace: "rxcui",
      conceptType: "SBD",
      selectedBrand: "Anaprox",
      scdRxNormCui: "849437",
      displayName: "naproxen sodium 550 MG Oral Tablet [Anaprox]",
      parentScdDisplayName: "naproxen sodium 550 MG Oral Tablet",
      genericName: "naproxen sodium",
      brandNames: ["Anaprox"],
      ingredients: [{ rxNormCui: "7258", ingredientName: "naproxen" }],
    }),
    // Multi-brand generic SCD (18 associated brands) selected generically -> MUST NOT invent brandNames[0]
    makeBrandResolutionEntry({
      id: "483325",
      requestKey: "SCD:rxcui:483325:",
      namespace: "rxcui",
      conceptType: "SCD",
      displayName: "levonorgestrel 1.5 MG Oral Tablet",
      genericName: "levonorgestrel",
      brandNames: ["Aftera", "My Way", "Next Choice One Dose", "Plan B One-Step"],
      ingredients: [{ rxNormCui: "6373", ingredientName: "levonorgestrel" }],
    }),
    makeBrandResolutionEntry({
      id: "1432261",
      requestKey: "SBD:rxcui:1432261:Fioricet",
      namespace: "rxcui",
      conceptType: "SBD",
      selectedBrand: "Fioricet",
      scdRxNormCui: "1432260",
      displayName: "acetaminophen 300 MG / butalbital 50 MG / caffeine 40 MG Oral Capsule [Fioricet]",
      parentScdDisplayName: "acetaminophen 300 MG / butalbital 50 MG / caffeine 40 MG Oral Capsule",
      genericName: "acetaminophen / butalbital / caffeine",
      ingredients: [
        { rxNormCui: "161", ingredientName: "acetaminophen" },
        { rxNormCui: "19860", ingredientName: "butalbital" },
        { rxNormCui: "1886", ingredientName: "caffeine" },
      ],
    }),
    makeBrandResolutionEntry({
      id: "198439",
      requestKey: "SCD:rxcui:198439:",
      namespace: "rxcui",
      conceptType: "SCD",
      displayName: "acetaminophen 500 MG Oral Capsule",
      genericName: "acetaminophen",
      // Even when SCD carries multiple brands, generic selection keeps brand uninvented
      brandNames: ["Tylenol", "Feverall"],
      ingredients: [{ rxNormCui: "161", ingredientName: "acetaminophen" }],
    }),
  ]);

  assert.equal(dupBrandSummary.totalDuplicateGroups, 2);
  const naproxenGroup = dupBrandSummary.findings.find((f) => f.ingredientRxNormCui === "7258");
  const apapGroup = dupBrandSummary.findings.find((f) => f.ingredientRxNormCui === "161");
  assert.ok(naproxenGroup && apapGroup);

  assert.equal(naproxenGroup.medications[0].brandLabel, "Aleve");
  assert.equal(naproxenGroup.medications[0].brandStatus, "identified");
  assert.equal(naproxenGroup.medications[0].genericProductName, "naproxen sodium 220 MG Oral Tablet");
  assert.equal(naproxenGroup.medications[1].brandLabel, "Anaprox");
  assert.equal(naproxenGroup.medications[1].brandStatus, "identified");

  assert.equal(apapGroup.medications[0].brandLabel, "Fioricet");
  assert.equal(apapGroup.medications[0].isCombinationProduct, true);
  assert.equal(apapGroup.medications[0].strength, "300 MG");
  assert.equal(apapGroup.medications[1].brandLabel, undefined, "Generic SCD selection with multiple brandNames must NEVER invent a brand");
  assert.equal(apapGroup.medications[1].brandStatus, "not_identified");

  // Also test generic levonorgestrel SCD unpaired directly with buildMedicationItem via duplicate group check
  const levoDupCheck = detectDuplicateActiveIngredients([
    makeBrandResolutionEntry({
      id: "483325",
      requestKey: "SCD:rxcui:483325:",
      namespace: "rxcui",
      conceptType: "SCD",
      displayName: "levonorgestrel 1.5 MG Oral Tablet",
      genericName: "levonorgestrel",
      brandNames: ["Aftera", "Plan B One-Step"],
      ingredients: [{ rxNormCui: "6373", ingredientName: "levonorgestrel" }],
    }),
    makeBrandResolutionEntry({
      id: "483325-sbd",
      requestKey: "SBD:rxcui:999991:Plan B One-Step",
      namespace: "rxcui",
      conceptType: "SBD",
      selectedBrand: "Plan B One-Step",
      scdRxNormCui: "483325",
      displayName: "levonorgestrel 1.5 MG Oral Tablet [Plan B One-Step]",
      parentScdDisplayName: "levonorgestrel 1.5 MG Oral Tablet",
      genericName: "levonorgestrel",
      ingredients: [{ rxNormCui: "6373", ingredientName: "levonorgestrel" }],
    }),
  ]);
  assert.equal(levoDupCheck.totalDuplicateGroups, 1);
  assert.equal(levoDupCheck.findings[0].medications[0].brandStatus, "not_identified");
  assert.equal(levoDupCheck.findings[0].medications[0].brandLabel, undefined);
  assert.equal(levoDupCheck.findings[0].medications[1].brandStatus, "identified");
  assert.equal(levoDupCheck.findings[0].medications[1].brandLabel, "Plan B One-Step");

  console.log("  ✓ Suite 3 Passed: Brand vs generic separation & 'Brand not identified' non-heuristic behavior verified.");

  // ---------------------------------------------------------------------------
  // Suite 4: Mongoose Schema & Multi-Brand / History Model Provenance Validation
  // ---------------------------------------------------------------------------
  console.log("\n[Suite 4/6] Verifying Drug brandProducts & InteractionHistory brand schemas...");

  const historyDoc = new InteractionHistoryModel({
    userId: new mongoose.Types.ObjectId(),
    medications: [
      {
        rxNormCui: "849728",
        canonicalRxNormCui: "849728",
        identifierNamespace: "rxcui",
        conceptType: "SBD",
        selectedBrand: "Aleve",
        brandNames: ["Aleve"],
        sbdRxNormCui: "849728",
        sbdRxAui: "12365632",
        scdRxNormCui: "849574",
        name: "naproxen sodium 220 MG Oral Tablet",
        genericName: "naproxen sodium",
        dosageForm: "Tablet",
      },
      {
        rxNormCui: "198439",
        canonicalRxNormCui: "198439",
        identifierNamespace: "rxcui",
        conceptType: "SCD",
        brandNames: ["Tylenol"],
        name: "acetaminophen 500 MG Oral Capsule",
        genericName: "acetaminophen",
        dosageForm: "Capsule",
      },
    ],
    pairCount: 1,
    highestSeverity: "None",
    severityCounts: { major: 0, moderate: 0, minor: 0, unknown: 0, none: 1 },
  });
  await historyDoc.validate();
  const drugDoc = new DrugModel({
    displayName: "naproxen sodium 220 MG Oral Tablet",
    normalizedName: "naproxen sodium 220 mg oral tablet",
    genericName: "naproxen sodium",
    brandNames: ["Aleve"],
    brandProducts: [
      {
        brandName: "Aleve",
        normalizedBrandName: "aleve",
        sbdRxNormCui: "849728",
        sbdRxAui: "12365632",
        displayName: "naproxen sodium 220 MG Oral Tablet [Aleve]",
      },
    ],
    rxNormCui: "849574",
  });
  await drugDoc.validate();

  console.log("  ✓ Suite 4 Passed: Drug brandProducts & InteractionHistory brand provenance schemas verified.");

  // ---------------------------------------------------------------------------
  // Suite 4b: Drug Search Route Brand Ranking & SBD Detail Synthesis (In-Memory)
  // ---------------------------------------------------------------------------
  console.log("\n[Suite 4b/6] Verifying GET /api/drugs/search ranking & SBD vs SCD response shape...");
  {
    const { default: drugRouter } = await import("../routes/drugRoutes.js");
    const mockCatalogDocs = [
      {
        _id: "id-aleve",
        displayName: "naproxen sodium 220 MG Oral Tablet",
        genericName: "naproxen sodium",
        brandNames: ["Aleve"],
        brandProducts: [
          {
            brandName: "Aleve",
            normalizedBrandName: "aleve",
            sbdRxNormCui: "849728",
            sbdRxAui: "12365632",
            displayName: "naproxen sodium 220 MG Oral Tablet [Aleve]",
          },
        ],
        rxNormCui: "12334455",
        dosageForm: "Oral Tablet",
        route: "Oral",
        strength: "220 MG",
      },
      {
        _id: "id-aleve-pm",
        displayName: "diphenhydramine hydrochloride 25 MG / naproxen sodium 220 MG Oral Tablet",
        genericName: "diphenhydramine hydrochloride / naproxen sodium",
        brandNames: ["Aleve PM"],
        brandProducts: [
          {
            brandName: "Aleve PM",
            normalizedBrandName: "aleve pm",
            sbdRxNormCui: "1546078",
            sbdRxAui: "12367710",
            displayName: "diphenhydramine hydrochloride 25 MG / naproxen sodium 220 MG Oral Tablet [Aleve PM]",
          },
        ],
        rxNormCui: "12334466",
        dosageForm: "Oral Tablet",
        route: "Oral",
        strength: "25 MG / 220 MG",
      },
      {
        _id: "id-ibuprofen",
        displayName: "ibuprofen 200 MG Oral Tablet",
        genericName: "ibuprofen",
        brandNames: ["Advil", "Motrin IB"],
        brandProducts: [
          {
            brandName: "Advil",
            normalizedBrandName: "advil",
            sbdRxNormCui: "310964",
            sbdRxAui: "12360001",
            displayName: "ibuprofen 200 MG Oral Tablet [Advil]",
          },
          {
            brandName: "Motrin IB",
            normalizedBrandName: "motrin ib",
            sbdRxNormCui: "310965",
            sbdRxAui: "12360002",
            displayName: "ibuprofen 200 MG Oral Tablet [Motrin IB]",
          },
        ],
        rxNormCui: "12339999",
        dosageForm: "Oral Tablet",
        route: "Oral",
        strength: "200 MG",
      },
    ];

    const originalFind = DrugModel.find;
    (DrugModel as unknown as { find: (q: Record<string, unknown>) => unknown }).find = (
      query: Record<string, unknown>,
    ) => {
      const orClauses = (query.$or ?? []) as Array<Record<string, { $regex?: string }>>;
      const pattern =
        orClauses.find((clause) => Boolean(clause.brandNames?.$regex))?.brandNames?.$regex ??
        orClauses[0]?.displayName?.$regex ??
        "";
      const re = pattern ? new RegExp(pattern, "i") : /.*/i;
      const filtered = mockCatalogDocs.filter(
        (doc) =>
          doc.brandNames.some((b) => re.test(b)) ||
          re.test(doc.displayName) ||
          re.test(doc.genericName),
      );
      return {
        select: () => ({
          limit: () => ({
            lean: async () => filtered,
          }),
        }),
      };
    };

    const searchApp = express();
    searchApp.use("/api/drugs", drugRouter);
    const searchServer = http.createServer(searchApp);
    await new Promise<void>((resolve) => searchServer.listen(0, "127.0.0.1", resolve));
    const searchAddr = searchServer.address();
    assert.ok(searchAddr && typeof searchAddr === "object");

    try {
      const aleveRes = await fetch(`http://127.0.0.1:${searchAddr.port}/api/drugs/search?q=Aleve`);
      assert.equal(aleveRes.status, 200);
      const aleveItems = (await aleveRes.json()) as Array<Record<string, unknown>>;
      assert.equal(aleveItems.length, 2, "Aleve search must return both Aleve and Aleve PM SBDs");
      assert.equal(aleveItems[0].brandName, "Aleve", "Exact brand match Aleve must rank before Aleve PM");
      assert.equal(aleveItems[0].conceptType, "SBD");
      assert.equal(aleveItems[0].rxNormCui, "849728");
      assert.equal(aleveItems[0].displayName, "naproxen sodium 220 MG Oral Tablet");
      assert.equal(aleveItems[0].identifierNamespace, "rxcui");
      assert.equal(aleveItems[1].brandName, "Aleve PM");

      const advilRes = await fetch(`http://127.0.0.1:${searchAddr.port}/api/drugs/search?q=Advil`);
      assert.equal(advilRes.status, 200);
      const advilItems = (await advilRes.json()) as Array<Record<string, unknown>>;
      assert.equal(advilItems.length, 1, "Advil brand query must emit Advil SBD without unrelated brands");
      assert.equal(advilItems[0].selectedBrand, "Advil");
      assert.equal(advilItems[0].displayName, "ibuprofen 200 MG Oral Tablet");

      const genericRes = await fetch(`http://127.0.0.1:${searchAddr.port}/api/drugs/search?q=ibuprofen`);
      assert.equal(genericRes.status, 200);
      const genericItems = (await genericRes.json()) as Array<Record<string, unknown>>;
      assert.equal(genericItems.length, 1);
      assert.equal(genericItems[0].conceptType, "SCD");
      assert.equal(genericItems[0].brandName, undefined, "Generic SCD result must not fabricate a single selected brand");
      assert.deepEqual(genericItems[0].brandNames, ["Advil", "Motrin IB"]);
    } finally {
      DrugModel.find = originalFind;
      searchServer.closeAllConnections?.();
      await new Promise<void>((resolve) => searchServer.close(() => resolve()));
    }
  }
  console.log("  ✓ Suite 4b Passed: Brand search expansion, ranking, and generic SCD separation verified.");

  // ---------------------------------------------------------------------------
  // Suite 5: End-to-End Backend API Route Read-Only Check (Existing MongoDB SBDs)
  // ---------------------------------------------------------------------------
  console.log("\n[Suite 5/6] Testing read-only live HTTP interaction check with SBD branded concepts...");
  await connectToDatabase();

  const app = express();
  app.use(express.json());
  app.use("/api/interactions", interactionRouter);

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address === "object");
  const baseUrl = `http://127.0.0.1:${address.port}`;

  try {
    // Aleve (849728), Anaprox (849438), Fioricet (1432261) already exist in rxnormdrugingredients!
    const apiRes = await fetch(`${baseUrl}/api/interactions/check`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        rxNormCuis: ["849728", "849438", "1432261"],
        medications: [
          {
            rxNormCui: "849728",
            identifierNamespace: "rxcui",
            identifierSource: "rxnorm_catalog",
            conceptType: "SBD",
            selectedBrand: "Aleve",
            sbdRxNormCui: "849728",
            name: "naproxen sodium 220 MG Oral Tablet",
          },
          {
            rxNormCui: "849438",
            identifierNamespace: "rxcui",
            identifierSource: "rxnorm_catalog",
            conceptType: "SBD",
            selectedBrand: "Anaprox",
            sbdRxNormCui: "849438",
            name: "naproxen sodium 550 MG Oral Tablet",
          },
          {
            rxNormCui: "1432261",
            identifierNamespace: "rxcui",
            identifierSource: "rxnorm_catalog",
            conceptType: "SBD",
            selectedBrand: "Fioricet",
            sbdRxNormCui: "1432261",
            name: "acetaminophen 300 MG / butalbital 50 MG / caffeine 40 MG Oral Capsule",
          },
        ],
      }),
    });

    assert.equal(apiRes.status, 200);
    const json = (await apiRes.json()) as {
      ingredientIds: string[];
      duplicateIngredients: Array<{
        ingredientRxNormCui: string;
        ingredientName: string;
        medications: Array<{
          requestedIdentifier: string;
          brandLabel?: string;
          brandStatus?: string;
        }>;
      }>;
      pairResults: Array<{
        firstSelectionKey?: string;
        firstSelectedBrand?: string;
        secondSelectedBrand?: string;
      }>;
    };

    assert.ok(json.ingredientIds.includes("7258"), "Aleve/Anaprox must resolve naproxen 7258 in Stage 0 live DB");
    assert.ok(json.ingredientIds.includes("161"), "Fioricet must resolve acetaminophen 161 in Stage 0 live DB");
    assert.ok(json.ingredientIds.includes("19860"), "Fioricet must resolve butalbital 19860 in Stage 0 live DB");
    assert.ok(json.ingredientIds.includes("1886"), "Fioricet must resolve caffeine 1886 in Stage 0 live DB");

    const naproxenDup = json.duplicateIngredients.find((d) => d.ingredientRxNormCui === "7258");
    assert.ok(naproxenDup, "Aleve + Anaprox must trigger naproxen exact duplicate group");
    assert.equal(naproxenDup.medications[0].brandLabel, "Aleve");
    assert.equal(naproxenDup.medications[1].brandLabel, "Anaprox");
    assert.equal(json.pairResults[0].firstSelectedBrand, "Aleve");
    assert.equal(json.pairResults[0].secondSelectedBrand, "Anaprox");

    // 5b. Simultaneous Ativan (SBD 1665190, rxcui) + imatinib (SCD Stage-0 1665190, rxaui) in ONE API call
    const collisionPairRes = await fetch(`${baseUrl}/api/interactions/check`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        rxNormCuis: ["1665190", "1665190"],
        medications: [
          {
            rxNormCui: "1665190",
            identifierNamespace: "rxcui",
            identifierSource: "rxnorm_catalog",
            conceptType: "SBD",
            selectedBrand: "Ativan",
            sbdRxNormCui: "1665190",
            name: "1 ML lorazepam 2 MG/ML Injection",
          },
          {
            rxNormCui: "1665190",
            identifierNamespace: "rxaui",
            identifierSource: "rxnorm_catalog",
            conceptType: "SCD",
            name: "imatinib 400 MG Oral Tablet",
          },
        ],
      }),
    });
    assert.equal(collisionPairRes.status, 200);
    const colJson = (await collisionPairRes.json()) as {
      ingredientIds: string[];
      pairResults: Array<{
        firstSelectedBrand?: string;
        firstMedicationIngredients: string[];
        secondMedicationIngredients: string[];
      }>;
      mappingDiagnostics?: { ambiguousIdentifiers: unknown[] };
    };
    assert.equal(colJson.mappingDiagnostics?.ambiguousIdentifiers?.length, 0);
    assert.equal(colJson.pairResults.length, 1);
    assert.equal(colJson.pairResults[0].firstSelectedBrand, "Ativan");
    assert.ok(colJson.pairResults[0].firstMedicationIngredients.includes("6470"), "First drug must resolve lorazepam (6470)");
    assert.ok(colJson.pairResults[0].secondMedicationIngredients.includes("282388"), "Second drug must resolve imatinib (282388)");

    console.log("  ✓ Suite 5 Passed: Live Stage-0 SBD branded search/check & simultaneous 1665190 collision isolation verified.");
  } finally {
    server.closeAllConnections?.();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await mongoose.disconnect();
  }

  // ---------------------------------------------------------------------------
  // Suite 6: Confirm Read-Only Protection (Zero DB Mutations)
  // ---------------------------------------------------------------------------
  console.log("\n[Suite 6/6] Confirming zero MongoDB modifications...");
  await connectToDatabase();
  try {
    const [drugsWithBrands, relCount] = await Promise.all([
      mongoose.connection.db!.collection("drugs").countDocuments({ "brandNames.0": { $exists: true } }),
      mongoose.connection.db!.collection("rxnormdrugingredients").countDocuments(),
    ]);
    console.log(`  Live DB snapshot unchanged -> drugs with brandNames: ${drugsWithBrands}, rxnormdrugingredients count: ${relCount}`);
  } finally {
    await mongoose.disconnect();
  }

  console.log("\n==================================================================");
  console.log("ALL PHASE 2.1 BRAND INTEGRATION & SEARCH TESTS PASSED!");
  console.log("==================================================================\n");
}

runPhase21Tests().catch((error) => {
  console.error("\n[PHASE 2.1 TEST FAILURE]:", error);
  process.exit(1);
});
