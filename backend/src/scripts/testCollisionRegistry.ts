import "dotenv/config";
import assert from "node:assert/strict";
import http from "node:http";
import express from "express";
import mongoose from "mongoose";

import { connectToDatabase } from "../database.js";
import drugRouter from "../routes/drugRoutes.js";
import interactionRouter from "../routes/interactionRoutes.js";
import {
  clearRxNormResolutionCache,
  KNOWN_COLLISION_IDENTIFIERS,
  resolveCanonicalIngredientIdentifier,
  resolveDrugIdentifiersBatch,
  type DatabaseIdentifierStage,
  type RxNormStoreAdapter,
} from "../services/rxNormResolutionService.js";

type ConceptSideSpec = {
  /** Drug-level CUI for rxcui side, or legacy drug AUI (= collision ID) for rxaui side */
  cui: string;
  aui: string;
  drugName: string;
  conceptType: "SCD" | "SBD" | "IN";
  brandName?: string;
  parentScdCui?: string;
  parentScdAui?: string;
  parentScdName?: string;
  ingredients: Array<{
    ingCui: string;
    ingAui: string;
    ingName: string;
  }>;
};

type CollisionSpec = {
  id: string;
  rxcuiSide: ConceptSideSpec;
  rxauiSide: ConceptSideSpec;
};

const ALL_17_EXPECTED_IDS = [
  "1442128",
  "1665497",
  "1306194",
  "1665190",
  "1666622",
  "2534247",
  "1085767",
  "2180558",
  "2467167",
  "1311572",
  "2756711",
  "197395",
  "430551",
  "1087281",
  "1425220",
  "2534244",
  "2605801",
] as const;

/**
 * Verified December 7, 2026 active RxNorm cross-namespace collision pairs (SAB=RXNORM, SUPPRESS=N).
 */
const COLLISION_SPECS: CollisionSpec[] = [
  {
    id: "1442128",
    rxcuiSide: {
      cui: "1442128",
      aui: "12332620",
      drugName: "diclofenac 35 MG Oral Capsule",
      conceptType: "SCD",
      ingredients: [{ ingCui: "3355", ingAui: "12252099", ingName: "diclofenac" }],
    },
    rxauiSide: {
      cui: "311880",
      aui: "1442128",
      drugName: "mycophenolate mofetil 200 MG/ML Oral Suspension",
      conceptType: "SCD",
      ingredients: [
        { ingCui: "68149", ingAui: "605300", ingName: "mycophenolate mofetil" },
      ],
    },
  },
  {
    id: "1665497",
    rxcuiSide: {
      cui: "1665497",
      aui: "12333427",
      drugName: "50 ML levofloxacin 5 MG/ML Injection",
      conceptType: "SCD",
      ingredients: [
        { ingCui: "82122", ingAui: "12251711", ingName: "levofloxacin" },
      ],
    },
    rxauiSide: {
      cui: "403975",
      aui: "1665497",
      drugName: "alosetron 0.5 MG Oral Tablet",
      conceptType: "SCD",
      ingredients: [{ ingCui: "85248", ingAui: "680615", ingName: "alosetron" }],
    },
  },
  {
    id: "1306194",
    rxcuiSide: {
      cui: "1306194",
      aui: "12254116",
      drugName: "Chamaemelum nobile flower extract",
      conceptType: "IN",
      ingredients: [
        {
          ingCui: "1306194",
          ingAui: "12254116",
          ingName: "Chamaemelum nobile flower extract",
        },
      ],
    },
    rxauiSide: {
      cui: "259320",
      aui: "1306194",
      drugName: "plant stanol ester",
      conceptType: "IN",
      ingredients: [
        { ingCui: "259320", ingAui: "1306194", ingName: "plant stanol ester" },
      ],
    },
  },
  {
    id: "1665190",
    rxcuiSide: {
      cui: "1665190",
      aui: "12361453",
      drugName: "1 ML lorazepam 2 MG/ML Injection [Ativan]",
      conceptType: "SBD",
      brandName: "Ativan",
      parentScdCui: "1665188",
      parentScdAui: "12361452",
      parentScdName: "1 ML lorazepam 2 MG/ML Injection",
      ingredients: [{ ingCui: "6470", ingAui: "12253907", ingName: "lorazepam" }],
    },
    rxauiSide: {
      cui: "403879",
      aui: "1665190",
      drugName: "imatinib 400 MG Oral Tablet",
      conceptType: "SCD",
      ingredients: [
        { ingCui: "282388", ingAui: "1350146", ingName: "imatinib" },
      ],
    },
  },
  {
    id: "1666622",
    rxcuiSide: {
      cui: "1666622",
      aui: "12333449",
      drugName: "5 ML baclofen 2 MG/ML Injection",
      conceptType: "SCD",
      ingredients: [{ ingCui: "1292", ingAui: "12254393", ingName: "baclofen" }],
    },
    rxauiSide: {
      cui: "404466",
      aui: "1666622",
      drugName: "aprepitant 125 MG Oral Capsule [Emend]",
      conceptType: "SBD",
      brandName: "Emend",
      parentScdCui: "404465",
      parentScdAui: "1560220",
      parentScdName: "aprepitant 125 MG Oral Capsule",
      ingredients: [
        { ingCui: "358255", ingAui: "1560223", ingName: "aprepitant" },
      ],
    },
  },
  {
    id: "2534247",
    rxcuiSide: {
      cui: "2534247",
      aui: "12620243",
      drugName: "tivozanib 1.34 MG Oral Capsule",
      conceptType: "SCD",
      ingredients: [
        { ingCui: "2534233", ingAui: "12620225", ingName: "tivozanib" },
      ],
    },
    rxauiSide: {
      cui: "637190",
      aui: "2534247",
      drugName: "varenicline 1 MG Oral Tablet [Chantix]",
      conceptType: "SBD",
      brandName: "Chantix",
      parentScdCui: "637189",
      parentScdAui: "2534245",
      parentScdName: "varenicline 1 MG Oral Tablet",
      ingredients: [
        { ingCui: "591622", ingAui: "2534050", ingName: "varenicline" },
      ],
    },
  },
  {
    id: "1085767",
    rxcuiSide: {
      cui: "1085767",
      aui: "12367310",
      drugName: "triamcinolone acetonide 0.001 MG/MG Oral Paste [Oralone]",
      conceptType: "SBD",
      brandName: "Oralone",
      parentScdCui: "1085766",
      parentScdAui: "12367309",
      parentScdName: "triamcinolone acetonide 0.001 MG/MG Oral Paste",
      ingredients: [
        { ingCui: "10759", ingAui: "12253380", ingName: "triamcinolone" },
      ],
    },
    rxauiSide: {
      cui: "194279",
      aui: "1085767",
      drugName: "palivizumab",
      conceptType: "IN",
      ingredients: [
        { ingCui: "194279", ingAui: "1085767", ingName: "palivizumab" },
      ],
    },
  },
  {
    id: "2180558",
    rxcuiSide: {
      cui: "2180558",
      aui: "12367372",
      drugName: "colchicine 0.12 MG/ML Oral Solution [Gloperba]",
      conceptType: "SBD",
      brandName: "Gloperba",
      parentScdCui: "2180554",
      parentScdAui: "12367371",
      parentScdName: "colchicine 0.12 MG/ML Oral Solution",
      ingredients: [
        { ingCui: "2683", ingAui: "12253274", ingName: "colchicine" },
      ],
    },
    rxauiSide: {
      cui: "18603",
      aui: "2180558",
      drugName: "azelastine",
      conceptType: "IN",
      ingredients: [
        { ingCui: "18603", ingAui: "2180558", ingName: "azelastine" },
      ],
    },
  },
  {
    id: "2467167",
    rxcuiSide: {
      cui: "2467167",
      aui: "12519866",
      drugName: "salicylic acid 30 MG/ML Medicated Shampoo [Nizoral Psoriasis]",
      conceptType: "SBD",
      brandName: "Nizoral Psoriasis",
      parentScdCui: "2467165",
      parentScdAui: "12519865",
      parentScdName: "salicylic acid 30 MG/ML Medicated Shampoo",
      ingredients: [
        { ingCui: "9525", ingAui: "12250543", ingName: "salicylic acid" },
      ],
    },
    rxauiSide: {
      cui: "274771",
      aui: "2467167",
      drugName: "nelarabine",
      conceptType: "IN",
      ingredients: [
        { ingCui: "274771", ingAui: "2467167", ingName: "nelarabine" },
      ],
    },
  },
  {
    id: "1311572",
    rxcuiSide: {
      cui: "1311572",
      aui: "4661862",
      drugName: "decyl glucoside",
      conceptType: "IN",
      ingredients: [
        { ingCui: "1311572", ingAui: "4661862", ingName: "decyl glucoside" },
      ],
    },
    rxauiSide: {
      cui: "261101",
      aui: "1311572",
      drugName: "rifapentine 150 MG Oral Tablet [Priftin]",
      conceptType: "SBD",
      brandName: "Priftin",
      parentScdCui: "198332",
      parentScdAui: "460405",
      parentScdName: "rifapentine 150 MG Oral Tablet",
      ingredients: [
        { ingCui: "35617", ingAui: "460400", ingName: "rifapentine" },
      ],
    },
  },
  {
    id: "2756711",
    rxcuiSide: {
      cui: "2756711",
      aui: "13094787",
      drugName: "neladalkib 50 MG Oral Tablet [Nelkarmi]",
      conceptType: "SBD",
      brandName: "Nelkarmi",
      parentScdCui: "2756709",
      parentScdAui: "13094785",
      parentScdName: "neladalkib 50 MG Oral Tablet",
      ingredients: [
        { ingCui: "2756696", ingAui: "13094769", ingName: "neladalkib" },
      ],
    },
    rxauiSide: {
      cui: "746606",
      aui: "2756711",
      drugName: "nilotinib 200 MG Oral Capsule",
      conceptType: "SCD",
      ingredients: [
        { ingCui: "662281", ingAui: "2756708", ingName: "nilotinib" },
      ],
    },
  },
  {
    id: "197395",
    rxcuiSide: {
      cui: "197395",
      aui: "12336678",
      drugName: "benzocaine 0.1 MG/MG Topical Ointment",
      conceptType: "SCD",
      ingredients: [
        { ingCui: "1399", ingAui: "12252066", ingName: "benzocaine" },
      ],
    },
    rxauiSide: {
      cui: "6205",
      aui: "197395",
      drugName: "Lactobacillus acidophilus",
      conceptType: "IN",
      ingredients: [
        {
          ingCui: "6205",
          ingAui: "197395",
          ingName: "Lactobacillus acidophilus",
        },
      ],
    },
  },
  {
    id: "430551",
    rxcuiSide: {
      cui: "430551",
      aui: "10266701",
      drugName: "benznidazole 100 MG Oral Tablet",
      conceptType: "SCD",
      ingredients: [
        { ingCui: "18994", ingAui: "10266661", ingName: "benznidazole" },
      ],
    },
    rxauiSide: {
      cui: "28068",
      aui: "430551",
      drugName: "oxaceprol",
      conceptType: "IN",
      ingredients: [{ ingCui: "28068", ingAui: "430551", ingName: "oxaceprol" }],
    },
  },
  {
    id: "1087281",
    rxcuiSide: {
      cui: "1087281",
      aui: "12345000",
      drugName:
        "boron 1.5 MG / calcium carbonate 500 MG / cholecalciferol 300 UNT / folic acid 1.1 MG / magnesium oxide 100 MG / pyridoxine 12.5 MG / vitamin B12 0.25 MG Oral Tablet",
      conceptType: "SCD",
      ingredients: [
        { ingCui: "1897", ingAui: "12250435", ingName: "calcium carbonate" },
        { ingCui: "11248", ingAui: "12253385", ingName: "vitamin B12" },
        { ingCui: "1705", ingAui: "12251543", ingName: "boron" },
        { ingCui: "6582", ingAui: "12253320", ingName: "magnesium oxide" },
        { ingCui: "2418", ingAui: "12254422", ingName: "cholecalciferol" },
        { ingCui: "4511", ingAui: "12253303", ingName: "folic acid" },
        { ingCui: "684879", ingAui: "2760584", ingName: "pyridoxine" },
      ],
    },
    rxauiSide: {
      cui: "195085",
      aui: "1087281",
      drugName: "efavirenz",
      conceptType: "IN",
      ingredients: [
        { ingCui: "195085", ingAui: "1087281", ingName: "efavirenz" },
      ],
    },
  },
  {
    id: "1425220",
    rxcuiSide: {
      cui: "1425220",
      aui: "5469742",
      drugName: "ceteth-2",
      conceptType: "IN",
      ingredients: [
        { ingCui: "1425220", ingAui: "5469742", ingName: "ceteth-2" },
      ],
    },
    rxauiSide: {
      cui: "310432",
      aui: "1425220",
      drugName: "gabapentin 400 MG Oral Capsule",
      conceptType: "SCD",
      ingredients: [
        { ingCui: "25480", ingAui: "417389", ingName: "gabapentin" },
      ],
    },
  },
  {
    id: "2534244",
    rxcuiSide: {
      cui: "2534244",
      aui: "12620236",
      drugName: "tivozanib 0.89 MG Oral Capsule [Fotivda]",
      conceptType: "SBD",
      brandName: "Fotivda",
      parentScdCui: "2534243",
      parentScdAui: "12620234",
      parentScdName: "tivozanib 0.89 MG Oral Capsule",
      ingredients: [
        { ingCui: "2534233", ingAui: "12620225", ingName: "tivozanib" },
      ],
    },
    rxauiSide: {
      cui: "637188",
      aui: "2534244",
      drugName: "varenicline 0.5 MG Oral Tablet [Chantix]",
      conceptType: "SBD",
      brandName: "Chantix",
      parentScdCui: "637187",
      parentScdAui: "2534240",
      parentScdName: "varenicline 0.5 MG Oral Tablet",
      ingredients: [
        { ingCui: "591622", ingAui: "2534050", ingName: "varenicline" },
      ],
    },
  },
  {
    id: "2605801",
    rxcuiSide: {
      cui: "2605801",
      aui: "12750451",
      drugName: "anisyl acetate",
      conceptType: "IN",
      ingredients: [
        { ingCui: "2605801", ingAui: "12750451", ingName: "anisyl acetate" },
      ],
    },
    rxauiSide: {
      cui: "669278",
      aui: "2605801",
      drugName: "lycopene 5 MG Oral Capsule",
      conceptType: "SCD",
      ingredients: [
        { ingCui: "29008", ingAui: "434295", ingName: "lycopene" },
      ],
    },
  },
];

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

function addSideRecordsToFixture(params: {
  stage: DatabaseIdentifierStage;
  collisionId: string;
  namespace: "rxcui" | "rxaui";
  side: ConceptSideSpec;
  drugs: Array<Record<string, unknown>>;
  mappings: Array<Record<string, unknown>>;
  ingredients: Array<Record<string, unknown>>;
  auiToCui: Map<string, string>;
}): void {
  const { stage, collisionId, namespace, side, drugs, mappings, ingredients, auiToCui } =
    params;

  auiToCui.set(side.aui, side.cui);
  if (side.parentScdAui && side.parentScdCui) {
    auiToCui.set(side.parentScdAui, side.parentScdCui);
  }
  for (const ing of side.ingredients) {
    auiToCui.set(ing.ingAui, ing.ingCui);
  }

  if (side.conceptType === "SBD") {
    const parentCui = side.parentScdCui ?? `${side.cui}00`;
    const parentAui = side.parentScdAui ?? `${side.aui}00`;
    const parentName =
      side.parentScdName ?? side.drugName.replace(/\s*\[[^\]]+\]\s*$/, "").trim();

    drugs.push({
      _id: `drug-${namespace}-${collisionId}`,
      rxNormCui: stage === "stage0_legacy_rxaui" ? parentAui : parentCui,
      ...(stage === "stage3_canonical_rxcui" ? { rxAui: parentAui } : {}),
      displayName: parentName,
      brandNames: side.brandName ? [side.brandName] : [],
      brandProducts: side.brandName
        ? [
            {
              brandName: side.brandName,
              normalizedBrandName: side.brandName.toLowerCase(),
              sbdRxNormCui: side.cui,
              sbdRxAui: side.aui,
              displayName: side.drugName,
            },
          ]
        : [],
      isActive: true,
    });

    for (const ing of side.ingredients) {
      mappings.push({
        drugRxNormCui: stage === "stage0_legacy_rxaui" ? side.aui : side.cui,
        ...(stage === "stage3_canonical_rxcui"
          ? { drugRxAui: side.aui, ingredientRxAui: ing.ingAui }
          : {}),
        drugName: side.drugName,
        ingredientRxNormCui:
          stage === "stage0_legacy_rxaui" ? ing.ingAui : ing.ingCui,
        ingredientName: ing.ingName,
        mappingMethod: "rxnorm_relationship",
        isActive: true,
      });
    }
    return;
  }

  if (side.conceptType === "SCD") {
    drugs.push({
      _id: `drug-${namespace}-${collisionId}`,
      rxNormCui: stage === "stage0_legacy_rxaui" ? side.aui : side.cui,
      ...(stage === "stage3_canonical_rxcui" ? { rxAui: side.aui } : {}),
      displayName: side.drugName,
      isActive: true,
    });

    for (const ing of side.ingredients) {
      mappings.push({
        drugRxNormCui: stage === "stage0_legacy_rxaui" ? side.aui : side.cui,
        ...(stage === "stage3_canonical_rxcui"
          ? { drugRxAui: side.aui, ingredientRxAui: ing.ingAui }
          : {}),
        drugName: side.drugName,
        ingredientRxNormCui:
          stage === "stage0_legacy_rxaui" ? ing.ingAui : ing.ingCui,
        ingredientName: ing.ingName,
        mappingMethod: "unique_ingredient_containment",
        isActive: true,
      });
    }
    return;
  }

  // Concept type === "IN"
  for (const ing of side.ingredients) {
    ingredients.push({
      _id: `ing-${namespace}-${collisionId}`,
      rxNormCui: stage === "stage0_legacy_rxaui" ? ing.ingAui : ing.ingCui,
      ...(stage === "stage3_canonical_rxcui" ? { rxAui: ing.ingAui } : {}),
      ingredientName: ing.ingName,
      normalizedName: ing.ingName.toLowerCase(),
      isActive: true,
    });
  }
}

function buildFixture(params: {
  stage: DatabaseIdentifierStage;
  includeRxcuiSide: boolean;
  includeRxauiSide: boolean;
}): {
  store: RxNormStoreAdapter;
  auiToCui: Map<string, string>;
} {
  const drugs: Array<Record<string, unknown>> = [
    // Control non-colliding legacy drug to ensure single-sided non-collision IDs still resolve
    {
      _id: "drug-control-noncollision",
      rxNormCui:
        params.stage === "stage0_legacy_rxaui" ? "99900011" : "88800011",
      ...(params.stage === "stage3_canonical_rxcui" ? { rxAui: "99900011" } : {}),
      displayName: "atorvastatin 20 MG Oral Tablet",
      isActive: true,
    },
  ];
  const mappings: Array<Record<string, unknown>> = [
    {
      drugRxNormCui:
        params.stage === "stage0_legacy_rxaui" ? "99900011" : "88800011",
      ...(params.stage === "stage3_canonical_rxcui"
        ? { drugRxAui: "99900011", ingredientRxAui: "99900012" }
        : {}),
      drugName: "atorvastatin 20 MG Oral Tablet",
      ingredientRxNormCui:
        params.stage === "stage0_legacy_rxaui" ? "99900012" : "83367",
      ingredientName: "atorvastatin",
      mappingMethod: "unique_ingredient_containment",
      isActive: true,
    },
  ];
  const ingredients: Array<Record<string, unknown>> = [];
  const auiToCui = new Map<string, string>([
    ["99900011", "88800011"],
    ["99900012", "83367"],
  ]);

  for (const spec of COLLISION_SPECS) {
    if (params.includeRxcuiSide) {
      addSideRecordsToFixture({
        stage: params.stage,
        collisionId: spec.id,
        namespace: "rxcui",
        side: spec.rxcuiSide,
        drugs,
        mappings,
        ingredients,
        auiToCui,
      });
    }
    if (params.includeRxauiSide) {
      addSideRecordsToFixture({
        stage: params.stage,
        collisionId: spec.id,
        namespace: "rxaui",
        side: spec.rxauiSide,
        drugs,
        mappings,
        ingredients,
        auiToCui,
      });
    }
  }

  return {
    store: createMockStoreAdapter({
      stage: params.stage,
      drugs,
      mappings,
      ingredients,
    }),
    auiToCui,
  };
}

async function runTests(): Promise<void> {
  console.log("=== Task 2 Collision Registry & Resolver Regression Suite ===");
  clearRxNormResolutionCache();

  // ---------------------------------------------------------------------------
  // 1. Registry completeness check
  // ---------------------------------------------------------------------------
  console.log("\n[1/5] Verifying KNOWN_COLLISION_IDENTIFIERS contains all 17 verified IDs...");
  assert.equal(KNOWN_COLLISION_IDENTIFIERS.length, 17);
  for (const id of ALL_17_EXPECTED_IDS) {
    assert.ok(
      (KNOWN_COLLISION_IDENTIFIERS as readonly string[]).includes(id),
      `Missing collision ID in KNOWN_COLLISION_IDENTIFIERS: ${id}`,
    );
  }
  console.log("  ✓ All 17 verified collision identifiers are registered.");

  // ---------------------------------------------------------------------------
  // 2. Both-sided mock stores across Stage 0 and Stage 3 (all 17 IDs)
  // ---------------------------------------------------------------------------
  console.log(
    "\n[2/5] Testing all 17 collisions in both-sided Stage 0 & Stage 3 stores...",
  );
  for (const stage of [
    "stage0_legacy_rxaui",
    "stage3_canonical_rxcui",
  ] as const) {
    const { store, auiToCui } = buildFixture({
      stage,
      includeRxcuiSide: true,
      includeRxauiSide: true,
    });
    const opts = { storeOverride: store, auiToCuiOverride: auiToCui };

    for (const spec of COLLISION_SPECS) {
      const res = await resolveDrugIdentifiersBatch(
        [
          { identifier: spec.id, namespace: "rxcui", source: "rxnorm_cui_explicit" },
          { identifier: spec.id, namespace: "rxaui", source: "rxnorm_aui_explicit" },
          { identifier: spec.id, namespace: "unknown", source: "rxnorm_catalog" },
          { identifier: spec.id, namespace: "unknown", source: "api_request" },
          {
            identifier: spec.id,
            namespace: "unknown",
            source: "history_record",
            expectedName: spec.rxcuiSide.drugName,
          },
          {
            identifier: spec.id,
            namespace: "unknown",
            source: "history_record",
            expectedName: spec.rxauiSide.drugName,
          },
        ],
        opts,
      );

      // Explicit RxCUI -> strictly CUI side
      assert.equal(res.entries[0].status, "resolved", `${stage} ${spec.id} explicit rxcui`);
      assert.equal(res.entries[0].resolvedNamespace, "rxcui");
      assert.equal(res.entries[0].canonicalDrugRxNormCui, spec.rxcuiSide.cui);
      assert.equal(
        res.entries[0].ingredients[0].rxNormCui,
        spec.rxcuiSide.ingredients[0].ingCui,
      );

      // Explicit RxAUI -> strictly AUI side
      assert.equal(res.entries[1].status, "resolved", `${stage} ${spec.id} explicit rxaui`);
      assert.equal(res.entries[1].resolvedNamespace, "rxaui");
      assert.equal(res.entries[1].legacyDrugRxAui, spec.id);
      assert.equal(
        res.entries[1].ingredients[0].rxNormCui,
        spec.rxauiSide.ingredients[0].ingCui,
      );

      // Strict rxnorm_catalog provenance
      assert.equal(res.entries[2].status, "resolved", `${stage} ${spec.id} rxnorm_catalog`);
      if (stage === "stage0_legacy_rxaui") {
        assert.equal(res.entries[2].resolvedNamespace, "rxaui");
        assert.equal(
          res.entries[2].ingredients[0].rxNormCui,
          spec.rxauiSide.ingredients[0].ingCui,
        );
      } else {
        assert.equal(res.entries[2].resolvedNamespace, "rxcui");
        assert.equal(
          res.entries[2].ingredients[0].rxNormCui,
          spec.rxcuiSide.ingredients[0].ingCui,
        );
      }

      // Unknown namespace api_request -> ambiguous_namespace_collision
      assert.equal(
        res.entries[3].status,
        "ambiguous_namespace_collision",
        `${stage} ${spec.id} unknown api_request must collide`,
      );
      assert.equal(res.entries[3].ingredients.length, 0);
      assert.equal(res.entries[3].ambiguousCandidates?.length, 2);

      // expectedName disambiguation for both sides
      assert.equal(res.entries[4].status, "resolved");
      assert.equal(res.entries[4].resolvedNamespace, "rxcui");
      assert.equal(res.entries[5].status, "resolved");
      assert.equal(res.entries[5].resolvedNamespace, "rxaui");

      // selectedBrand disambiguation when only one side carries that brand
      if (spec.rxcuiSide.brandName && !spec.rxauiSide.brandName) {
        const brandRes = await resolveDrugIdentifiersBatch(
          [
            {
              identifier: spec.id,
              namespace: "unknown",
              source: "api_request",
              selectedBrand: spec.rxcuiSide.brandName,
            },
          ],
          opts,
        );
        assert.equal(brandRes.entries[0].status, "resolved");
        assert.equal(brandRes.entries[0].resolvedNamespace, "rxcui");
      }
      if (spec.rxauiSide.brandName && !spec.rxcuiSide.brandName) {
        const brandRes = await resolveDrugIdentifiersBatch(
          [
            {
              identifier: spec.id,
              namespace: "unknown",
              source: "api_request",
              selectedBrand: spec.rxauiSide.brandName,
            },
          ],
          opts,
        );
        assert.equal(brandRes.entries[0].status, "resolved");
        assert.equal(brandRes.entries[0].resolvedNamespace, "rxaui");
      }

      // resolveCanonicalIngredientIdentifier across unknown & explicit namespaces
      const ingUnknown = await resolveCanonicalIngredientIdentifier(
        { identifier: spec.id, namespace: "unknown", source: "api_request" },
        opts,
      );
      assert.equal(
        ingUnknown.status,
        "ambiguous_namespace_collision",
        `${stage} ${spec.id} ingredient unknown must collide`,
      );
      assert.equal(ingUnknown.canonicalResolved, false);

      const ingExplicitCui = await resolveCanonicalIngredientIdentifier(
        {
          identifier: spec.id,
          namespace: "rxcui",
          source: "rxnorm_cui_explicit",
        },
        opts,
      );
      assert.equal(ingExplicitCui.status, "resolved");
      assert.equal(ingExplicitCui.resolvedNamespace, "rxcui");

      const ingExplicitAui = await resolveCanonicalIngredientIdentifier(
        {
          identifier: spec.id,
          namespace: "rxaui",
          source: "rxnorm_aui_explicit",
        },
        opts,
      );
      assert.equal(ingExplicitAui.status, "resolved");
      assert.equal(ingExplicitAui.resolvedNamespace, "rxaui");
    }
  }
  console.log(
    "  ✓ All 17 both-sided collision scenarios passed in Stage 0 and Stage 3.",
  );

  // ---------------------------------------------------------------------------
  // 3. Single-sided collision protection across Stage 0 and Stage 3 (all 17 IDs)
  // ---------------------------------------------------------------------------
  console.log(
    "\n[3/5] Testing single-sided collision guard (Stage 0 & Stage 3, RxAUI-only & RxCUI-only, incl. 2180558 & 2756711)...",
  );
  const singleSidedCases = [
    { stage: "stage0_legacy_rxaui" as const, presentSide: "rxaui" as const },
    { stage: "stage0_legacy_rxaui" as const, presentSide: "rxcui" as const },
    { stage: "stage3_canonical_rxcui" as const, presentSide: "rxcui" as const },
    { stage: "stage3_canonical_rxcui" as const, presentSide: "rxaui" as const },
  ];

  for (const sc of singleSidedCases) {
    const { store, auiToCui } = buildFixture({
      stage: sc.stage,
      includeRxcuiSide: sc.presentSide === "rxcui",
      includeRxauiSide: sc.presentSide === "rxaui",
    });
    const opts = { storeOverride: store, auiToCuiOverride: auiToCui };

    // Control non-collision single-sided lookup must still resolve cleanly
    const controlRes = await resolveDrugIdentifiersBatch(
      [{ identifier: "99900011", namespace: "unknown", source: "api_request" }],
      opts,
    );
    assert.equal(controlRes.entries[0].status, "resolved");
    assert.equal(controlRes.entries[0].ingredients[0].rxNormCui, "83367");

    for (const spec of COLLISION_SPECS) {
      const presentSpec =
        sc.presentSide === "rxcui" ? spec.rxcuiSide : spec.rxauiSide;
      const missingSpec =
        sc.presentSide === "rxcui" ? spec.rxauiSide : spec.rxcuiSide;

      const batch = await resolveDrugIdentifiersBatch(
        [
          // 0: unknown + api_request without provenance -> MUST NOT resolve silently!
          { identifier: spec.id, namespace: "unknown", source: "api_request" },
          // 1: unknown + url_param -> MUST NOT resolve silently!
          { identifier: spec.id, namespace: "unknown", source: "url_param" },
          // 2: unknown + opposing expectedName -> MUST NOT resolve silently!
          {
            identifier: spec.id,
            namespace: "unknown",
            source: "api_request",
            expectedName: missingSpec.drugName,
          },
          // 3: unknown + matching expectedName -> legitimate disambiguation allowed
          {
            identifier: spec.id,
            namespace: "unknown",
            source: "history_record",
            expectedName: presentSpec.drugName,
          },
          // 4: explicit rxcui
          {
            identifier: spec.id,
            namespace: "rxcui",
            source: "rxnorm_cui_explicit",
          },
          // 5: explicit rxaui
          {
            identifier: spec.id,
            namespace: "rxaui",
            source: "rxnorm_aui_explicit",
          },
          // 6: rxnorm_catalog (strict provenance for DB stage, NO cross-namespace fallback!)
          {
            identifier: spec.id,
            namespace: "unknown",
            source: "rxnorm_catalog",
          },
        ],
        opts,
      );

      assert.equal(
        batch.entries[0].status,
        "ambiguous_namespace_collision",
        `${sc.stage} (${sc.presentSide}-only) ${spec.id} unknown api_request must refuse single-side resolution`,
      );
      assert.equal(batch.entries[0].ingredients.length, 0);
      assert.equal(batch.entries[0].ambiguousCandidates?.length, 1);
      assert.equal(batch.entries[0].ambiguousCandidates?.[0].namespace, sc.presentSide);

      assert.equal(batch.entries[1].status, "ambiguous_namespace_collision");
      assert.equal(batch.entries[1].ingredients.length, 0);

      assert.equal(
        batch.entries[2].status,
        "ambiguous_namespace_collision",
        `${sc.stage} (${sc.presentSide}-only) ${spec.id} with opposing name "${missingSpec.drugName}" must refuse single-side resolution`,
      );
      assert.equal(batch.entries[2].ingredients.length, 0);

      assert.equal(
        batch.entries[3].status,
        "resolved",
        `${sc.stage} (${sc.presentSide}-only) ${spec.id} with matching expectedName "${presentSpec.drugName}" should resolve`,
      );
      assert.equal(batch.entries[3].resolvedNamespace, sc.presentSide);

      if (sc.presentSide === "rxcui") {
        assert.equal(batch.entries[4].status, "resolved");
        assert.equal(batch.entries[5].status, "not_found");
      } else {
        assert.equal(batch.entries[4].status, "not_found");
        assert.equal(batch.entries[5].status, "resolved");
      }

      const stageMatchesPresentSide =
        (sc.stage === "stage0_legacy_rxaui" && sc.presentSide === "rxaui") ||
        (sc.stage === "stage3_canonical_rxcui" && sc.presentSide === "rxcui");
      assert.equal(
        batch.entries[6].status,
        stageMatchesPresentSide ? "resolved" : "not_found",
        `${sc.stage} (${sc.presentSide}-only) ${spec.id} rxnorm_catalog must never fall back cross-namespace`,
      );

      // Single-sided selectedBrand tests (e.g., 2180558 Gloperba vs azelastine, 2756711 Nelkarmi vs nilotinib)
      if (missingSpec.brandName) {
        const wrongBrandRes = await resolveDrugIdentifiersBatch(
          [
            {
              identifier: spec.id,
              namespace: "unknown",
              source: "api_request",
              selectedBrand: missingSpec.brandName,
            },
          ],
          opts,
        );
        assert.equal(
          wrongBrandRes.entries[0].status,
          "ambiguous_namespace_collision",
        );
        assert.equal(wrongBrandRes.entries[0].ingredients.length, 0);
      }

      if (presentSpec.brandName) {
        const rightBrandRes = await resolveDrugIdentifiersBatch(
          [
            {
              identifier: spec.id,
              namespace: "unknown",
              source: "api_request",
              selectedBrand: presentSpec.brandName,
            },
          ],
          opts,
        );
        assert.equal(rightBrandRes.entries[0].status, "resolved");
        assert.equal(rightBrandRes.entries[0].resolvedNamespace, sc.presentSide);
      }

      // resolveCanonicalIngredientIdentifier single-sided guard
      const ingSingleUnknown = await resolveCanonicalIngredientIdentifier(
        { identifier: spec.id, namespace: "unknown", source: "api_request" },
        opts,
      );
      assert.equal(
        ingSingleUnknown.status,
        "ambiguous_namespace_collision",
        `${sc.stage} (${sc.presentSide}-only) ${spec.id} ingredient unknown must collide`,
      );
      assert.equal(ingSingleUnknown.canonicalResolved, false);
    }

    // Explicit regression assertions specifically for 2180558 (Gloperba vs azelastine) & 2756711 (Nelkarmi vs nilotinib)
    if (sc.presentSide === "rxaui") {
      const explicitCriticalCheck = await resolveDrugIdentifiersBatch(
        [
          { identifier: "2180558", namespace: "unknown", source: "api_request" },
          {
            identifier: "2180558",
            namespace: "unknown",
            source: "api_request",
            expectedName: "Gloperba",
            selectedBrand: "Gloperba",
          },
          { identifier: "2756711", namespace: "unknown", source: "api_request" },
          {
            identifier: "2756711",
            namespace: "unknown",
            source: "api_request",
            expectedName: "Nelkarmi",
            selectedBrand: "Nelkarmi",
          },
        ],
        opts,
      );
      for (const entry of explicitCriticalCheck.entries) {
        assert.equal(entry.status, "ambiguous_namespace_collision");
        assert.equal(entry.ingredients.length, 0);
      }
    }
  }
  console.log(
    "  ✓ All 17 single-sided collision scenarios (including 2180558 -> Gloperba/azelastine and 2756711 -> Nelkarmi/nilotinib) passed.",
  );

  // ---------------------------------------------------------------------------
  // 4. Live Stage 3 (Post-Cutover) Read-Only MongoDB Resolver Assertions (All 17 IDs)
  // ---------------------------------------------------------------------------
  console.log(
    "\n[4/5] Verifying live Stage 3 MongoDB read-only resolution across all 17 IDs...",
  );
  await connectToDatabase();
  clearRxNormResolutionCache();

  const liveUnknownBatch = await resolveDrugIdentifiersBatch(
    ALL_17_EXPECTED_IDS.map((identifier) => ({
      identifier,
      namespace: "unknown",
      source: "api_request",
    })),
  );
  assert.equal(liveUnknownBatch.databaseStage, "stage3_canonical_rxcui");
  for (const entry of liveUnknownBatch.entries) {
    assert.equal(
      entry.status,
      "ambiguous_namespace_collision",
      `Live Stage 3 unknown request for ${entry.requestedIdentifier} must return ambiguous_namespace_collision (got ${entry.status})`,
    );
    assert.equal(entry.ingredients.length, 0);
  }

  const liveIng2180558 = await resolveCanonicalIngredientIdentifier({
    identifier: "2180558",
    namespace: "unknown",
    source: "api_request",
  });
  assert.equal(liveIng2180558.status, "ambiguous_namespace_collision");
  assert.equal(liveIng2180558.canonicalResolved, false);

  const liveIng2756711 = await resolveCanonicalIngredientIdentifier({
    identifier: "2756711",
    namespace: "unknown",
    source: "api_request",
  });
  assert.equal(liveIng2756711.status, "ambiguous_namespace_collision");
  assert.equal(liveIng2756711.canonicalResolved, false);

  console.log(
    "  ✓ Live Stage 3 MongoDB returns ambiguous_namespace_collision for all 17 unknown-namespace IDs.",
  );

  // ---------------------------------------------------------------------------
  // 5. Live Stage 3 Read-Only Express API Route Assertions
  // ---------------------------------------------------------------------------
  console.log(
    "\n[5/5] Testing read-only live Express drug & interaction endpoints...",
  );
  const app = express();
  app.use(express.json());
  app.use("/api/drugs", drugRouter);
  app.use("/api/interactions", interactionRouter);

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address === "object");
  const baseUrl = `http://127.0.0.1:${address.port}`;

  try {
    // Unknown namespace on single-sided and both-sided registered collisions -> HTTP 409
    for (const id of ["2180558", "2756711", "1087281", "1425220", "197395", "430551", "2534244", "2605801", "1665190"]) {
      const res = await fetch(`${baseUrl}/api/drugs/${id}`);
      assert.equal(
        res.status,
        409,
        `GET /api/drugs/${id} without namespace must return HTTP 409`,
      );
    }

    // Post-cutover Stage 3: distinctive matching brand names disambiguate cleanly to rxcui side
    const gloperbaRes = await fetch(`${baseUrl}/api/drugs/2180558?name=Gloperba`);
    assert.equal(gloperbaRes.status, 200);
    const gloperbaByNameBody = (await gloperbaRes.json()) as {
      displayName: string;
      identifierNamespace: string;
    };
    assert.match(gloperbaByNameBody.displayName.toLowerCase(), /colchicine/);
    assert.equal(gloperbaByNameBody.identifierNamespace, "rxcui");

    const nelkarmiRes = await fetch(`${baseUrl}/api/drugs/2756711?name=Nelkarmi`);
    assert.equal(nelkarmiRes.status, 200);
    const nelkarmiByNameBody = (await nelkarmiRes.json()) as {
      displayName: string;
      identifierNamespace: string;
    };
    assert.match(nelkarmiByNameBody.displayName.toLowerCase(), /neladalkib/);
    assert.equal(nelkarmiByNameBody.identifierNamespace, "rxcui");

    // Explicit RxAUI and explicit RxCUI both resolve to their exact respective namespaces (no cross-namespace leak)
    const azelastineAuiRes = await fetch(
      `${baseUrl}/api/drugs/2180558?namespace=rxaui&source=rxnorm_aui_explicit`,
    );
    assert.equal(azelastineAuiRes.status, 200);
    const azelastineBody = (await azelastineAuiRes.json()) as {
      displayName: string;
      identifierNamespace: string;
    };
    assert.match(azelastineBody.displayName.toLowerCase(), /azelastine/);
    assert.equal(azelastineBody.identifierNamespace, "rxaui");

    const gloperbaCuiRes = await fetch(
      `${baseUrl}/api/drugs/2180558?namespace=rxcui&source=rxnorm_cui_explicit`,
    );
    assert.equal(gloperbaCuiRes.status, 200);
    const gloperbaCuiBody = (await gloperbaCuiRes.json()) as {
      displayName: string;
      identifierNamespace: string;
    };
    assert.match(gloperbaCuiBody.displayName.toLowerCase(), /colchicine/);
    assert.equal(gloperbaCuiBody.identifierNamespace, "rxcui");

    const nilotinibAuiRes = await fetch(
      `${baseUrl}/api/drugs/2756711?namespace=rxaui&source=rxnorm_aui_explicit`,
    );
    assert.equal(nilotinibAuiRes.status, 200);
    const nilotinibBody = (await nilotinibAuiRes.json()) as {
      displayName: string;
      identifierNamespace: string;
    };
    assert.match(nilotinibBody.displayName.toLowerCase(), /nilotinib/);
    assert.equal(nilotinibBody.identifierNamespace, "rxaui");

    const nelkarmiCuiRes = await fetch(
      `${baseUrl}/api/drugs/2756711?namespace=rxcui&source=rxnorm_cui_explicit`,
    );
    assert.equal(nelkarmiCuiRes.status, 200);
    const nelkarmiCuiBody = (await nelkarmiCuiRes.json()) as {
      displayName: string;
      identifierNamespace: string;
    };
    assert.match(nelkarmiCuiBody.displayName.toLowerCase(), /neladalkib/);
    assert.equal(nelkarmiCuiBody.identifierNamespace, "rxcui");

    // Legitimate name disambiguation when matching concept exists
    const nilotinibByName = await fetch(
      `${baseUrl}/api/drugs/2756711?name=${encodeURIComponent("nilotinib 200 MG Oral Capsule")}`,
    );
    assert.equal(nilotinibByName.status, 200);

    // Interaction check endpoint must flag unknown 2180558 & 2756711 as ambiguous without guessing
    const interactionRes = await fetch(`${baseUrl}/api/interactions/check`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        rxNormCuis: ["2180558", "2756711"],
      }),
    });
    assert.equal(interactionRes.status, 200);
    const interactionBody = (await interactionRes.json()) as {
      ingredientIds: string[];
      mappingDiagnostics: {
        ambiguousIdentifiers: Array<{ identifier: string }>;
      };
    };
    assert.equal(interactionBody.ingredientIds.length, 0);
    const flagged = interactionBody.mappingDiagnostics.ambiguousIdentifiers.map(
      (a) => a.identifier,
    );
    assert.ok(flagged.includes("2180558"));
    assert.ok(flagged.includes("2756711"));

    console.log("  ✓ Live Express drug & interaction collision endpoints verified.");
  } finally {
    server.close();
  }

  console.log("\n=== All 5 Collision Registry Test Suites Passed ===");
}

runTests()
  .catch((error) => {
    console.error("Collision Registry Test Suite failed:", error);
    process.exitCode = 1;
  })
  .finally(async () => {
    if (mongoose.connection.readyState !== 0) {
      await mongoose.disconnect();
    }
  });
