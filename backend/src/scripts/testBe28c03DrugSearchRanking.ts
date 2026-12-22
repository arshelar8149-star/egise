import assert from "node:assert/strict";
import http from "node:http";
import express from "express";
import { DrugModel } from "../models/drug.js";
import drugRouter, {
  rankDrugSearchResults,
  type SearchCandidateDrug,
} from "../routes/drugRoutes.js";

async function main() {
  console.log("=== BE-28C-03: Drug Search Ranking & Validation Tests ===");

  const auiToCui = new Map<string, string>();

  // 1. Exact brand match ranks #1 without duplicate entries
  const lipitorCandidates: SearchCandidateDrug[] = [
    {
      _id: "c1",
      displayName: "atorvastatin 20 MG Oral Tablet",
      genericName: "atorvastatin",
      rxNormCui: "617318",
      rxAui: "A1",
      brandNames: ["Lipitor", "Lipitor"],
      brandProducts: [
        { brandName: "Lipitor", displayName: "atorvastatin 20 MG Oral Tablet [Lipitor]", sbdRxNormCui: "617314", sbdRxAui: "SA1" },
        { brandName: "lipitor", displayName: "atorvastatin 20 MG Oral Tablet [Lipitor]", sbdRxNormCui: "617314", sbdRxAui: "SA1" },
      ],
    },
    {
      _id: "c2",
      displayName: "Lipitorium 10 MG Oral Tablet",
      genericName: "lipitorium",
      rxNormCui: "999001",
      rxAui: "A2",
    },
  ];
  const lipitorRanked = rankDrugSearchResults(lipitorCandidates, "Lipitor", "stage3_canonical_rxcui", auiToCui);
  assert.equal(lipitorRanked.length, 2, "Duplicate brand entry must be deduplicated");
  assert.equal(lipitorRanked[0].conceptType, "SBD");
  assert.equal(lipitorRanked[0].selectedBrand, "Lipitor");
  assert.equal(lipitorRanked[0].rxNormCui, "617314");
  assert.equal(lipitorRanked[0].scdRxNormCui, "617318", "RxNorm parent SCD mapping must be preserved");

  // 2. Exact generic match MUST NOT be starved by 15+ substring brand matches
  const starvationCandidates: SearchCandidateDrug[] = [
    ...Array.from({ length: 20 }, (_, i) => ({
      _id: `sub-${i}`,
      displayName: `unrelated ${i} 10 MG Oral Tablet`,
      genericName: `unrelated-${i}`,
      rxNormCui: String(5000 + i),
      rxAui: `AS${i}`,
      brandProducts: [
        {
          brandName: `BrandXSimvastatin${i}`,
          displayName: `unrelated ${i} [BrandXSimvastatin${i}]`,
          sbdRxNormCui: String(8000 + i),
          sbdRxAui: `BAS${i}`,
        },
      ],
    })),
    {
      _id: "exact-combo",
      displayName: "ezetimibe 10 MG / simvastatin 20 MG Oral Tablet",
      genericName: "ezetimibe / simvastatin",
      rxNormCui: "617423",
      rxAui: "AC1",
    },
    {
      _id: "exact-simva",
      displayName: "simvastatin 40 MG Oral Tablet",
      genericName: "simvastatin",
      rxNormCui: "198211",
      rxAui: "A198",
    },
  ];
  const simvaRanked = rankDrugSearchResults(starvationCandidates, "simvastatin", "stage3_canonical_rxcui", auiToCui);
  assert.equal(simvaRanked.length, 15);
  assert.equal(simvaRanked[0].rxNormCui, "198211", "Exact single-ingredient generic must rank #1 over substring brands");
  assert.equal(simvaRanked[0].conceptType, "SCD");
  assert.equal(simvaRanked[1].rxNormCui, "617423", "Token-prefix multi-ingredient generic must rank above substring brands");

  // 3. Partial search ("simva") ranks prefix generic/brand cleanly
  const partialRanked = rankDrugSearchResults(
    [
      { _id: "p1", displayName: "xsimva 10 MG Oral Tablet", genericName: "xsimva", rxNormCui: "101", rxAui: "AP1" },
      { _id: "p2", displayName: "simvastatin 20 MG Oral Tablet", genericName: "simvastatin", rxNormCui: "198211", rxAui: "AP2" },
      { _id: "p3", displayName: "atorvastatin 10 MG Oral Tablet", genericName: "atorvastatin", rxNormCui: "617318", rxAui: "AP3", synonyms: ["simva-alias-unrelated"] },
    ],
    "simva",
    "stage3_canonical_rxcui",
    auiToCui,
  );
  assert.equal(partialRanked[0].rxNormCui, "198211", "Prefix generic must outrank substring and synonym hits");

  // 4. Ingredient search inside combination product
  const ingredientRanked = rankDrugSearchResults(
    [
      {
        _id: "ing1",
        displayName: "acetaminophen 325 MG / diphenhydramine 25 MG Oral Tablet",
        genericName: "acetaminophen / diphenhydramine",
        rxNormCui: "1291711",
        rxAui: "AI1",
      },
      {
        _id: "ing2",
        displayName: "other 5 MG Oral Tablet",
        genericName: "other",
        rxNormCui: "222",
        rxAui: "AI2",
        brandProducts: [{ brandName: "PlusDiphenhydramineX", sbdRxNormCui: "333", sbdRxAui: "ABI2" }],
      },
    ],
    "diphenhydramine",
    "stage3_canonical_rxcui",
    auiToCui,
  );
  assert.equal(ingredientRanked[0].rxNormCui, "1291711", "Token-prefix ingredient match must outrank substring brand");

  // 5. Duplicate candidate deduplication & ambiguous deterministic ordering
  const dupAndAmbiguous: SearchCandidateDrug[] = [
    { _id: "d1", displayName: "alpha 10 MG Oral Tablet", genericName: "alpha", rxNormCui: "200", rxAui: "AD1" },
    { _id: "d1", displayName: "alpha 10 MG Oral Tablet", genericName: "alpha", rxNormCui: "200", rxAui: "AD1" },
    { _id: "d2", displayName: "alpha 10 MG Oral Tablet", genericName: "alpha", rxNormCui: "100", rxAui: "AD2" },
  ];
  const ambRanked1 = rankDrugSearchResults(dupAndAmbiguous, "alpha", "stage3_canonical_rxcui", auiToCui);
  const ambRanked2 = rankDrugSearchResults([...dupAndAmbiguous].reverse(), "alpha", "stage3_canonical_rxcui", auiToCui);
  assert.equal(ambRanked1.length, 2, "Duplicate SCDs must be deduplicated");
  assert.deepEqual(
    ambRanked1.map((r) => r.rxNormCui),
    ["100", "200"],
    "Ambiguous ties must sort deterministically by rxNormCui",
  );
  assert.deepEqual(ambRanked1, ambRanked2, "Ordering must be independent of DB input order");

  // 6. Route-level tests: invalid queries, pre-rank exact/prefix fetch, untrusted client ranking params ignored
  const app = express();
  app.use("/api/drugs", drugRouter);
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const addr = server.address() as { port: number };
  const baseUrl = `http://127.0.0.1:${addr.port}/api/drugs`;

  const originalFind = DrugModel.find;
  let capturedCalls = 0;

  try {
    // 6a. Repeated ?q=a&q=b rejected with 400
    assert.equal((await fetch(`${baseUrl}/search?q=aspirin&q=warfarin`)).status, 400);

    // 6b. Oversized query (>120 chars) rejected with 400
    assert.equal((await fetch(`${baseUrl}/search?q=${"a".repeat(121)}`)).status, 400);

    // 6c. Empty/whitespace returns []
    assert.deepEqual(await (await fetch(`${baseUrl}/search?q=%20`)).json(), []);

    // 6d. Exact match rescued from prefix query even when broad query returns unrelated substring rows
    (DrugModel as unknown as Record<string, unknown>).find = (query: { $or?: Array<Record<string, { $regex?: string }>> }) => {
      capturedCalls++;
      const isPrefix = Boolean(query.$or?.some((c) => Object.values(c)[0]?.$regex?.startsWith("^")));
      return {
        select: () => ({
          limit: () => ({
            lean: async () =>
              isPrefix
                ? [
                    {
                      _id: "rescued",
                      displayName: "aspirin 81 MG Oral Tablet",
                      genericName: "aspirin",
                      rxNormCui: "243670",
                      rxAui: "A243",
                    },
                  ]
                : Array.from({ length: 40 }, (_, i) => ({
                    _id: `noise-${i}`,
                    displayName: `xaspirin ${i} Oral Tablet`,
                    genericName: `xaspirin-${i}`,
                    rxNormCui: String(9000 + i),
                    rxAui: `AN${i}`,
                  })),
          }),
        }),
      };
    };

    // Pass untrusted client ranking/source overrides; they must be ignored
    const res = await fetch(`${baseUrl}/search?q=aspirin&sort=asc&source=rxnorm_catalog&stage=stage0_legacy_rxaui`);
    assert.equal(res.status, 200);
    const data = (await res.json()) as Array<{ rxNormCui: string; identifierNamespace: string }>;
    assert.equal(capturedCalls, 2, "Search must combine prefix and broad bounded candidate queries");
    assert.equal(data[0].rxNormCui, "243670", "Exact generic match must be rescued from prefix query and ranked #1");
    assert.equal(data[0].identifierNamespace, "rxcui", "Untrusted stage query param must not override namespace");

    console.log("  ✓ All BE-28C-03 drug search ranking & validation assertions passed.");

    // 7. Multi-token combination drug search regression tests (Batch 1)
    const comboDrugDocs: SearchCandidateDrug[] = [
      {
        _id: "combo-amox-clav-500",
        displayName: "amoxicillin 500 MG / clavulanate 125 MG Oral Tablet",
        genericName: "amoxicillin / clavulanate",
        rxNormCui: "824190",
        rxAui: "AC824",
        brandNames: ["Augmentin"],
        brandProducts: [
          {
            brandName: "Augmentin",
            displayName: "amoxicillin 500 MG / clavulanate 125 MG Oral Tablet [Augmentin]",
            sbdRxNormCui: "824191",
            sbdRxAui: "SAC824",
          },
        ],
      },
      {
        _id: "single-amox-500",
        displayName: "amoxicillin 500 MG Oral Tablet",
        genericName: "amoxicillin",
        rxNormCui: "308192",
        rxAui: "AA308",
      },
      {
        _id: "single-simva-40",
        displayName: "simvastatin 40 MG Oral Tablet",
        genericName: "simvastatin",
        rxNormCui: "198211",
        rxAui: "AS198",
      },
    ];

    for (const q of [
      "amoxicillin clavulanate",
      "amoxicillin / clavulanate",
      "amoxicillin-clavulanate",
    ]) {
      const ranked = rankDrugSearchResults(comboDrugDocs, q, "stage3_canonical_rxcui", auiToCui);
      assert.equal(ranked.length, 1, `Query "${q}" must match combo product only`);
      assert.equal(ranked[0].rxNormCui, "824190", `Query "${q}" must return amoxicillin/clavulanate`);
      assert.equal(ranked[0].conceptType, "SCD");
    }

    // Strength and dosage-form multi-token searches must also work
    const strengthRanked = rankDrugSearchResults(comboDrugDocs, "simvastatin 40", "stage3_canonical_rxcui", auiToCui);
    assert.equal(strengthRanked[0].rxNormCui, "198211", "Strength query must rank matching simvastatin 40 MG #1");
    const formRanked = rankDrugSearchResults(comboDrugDocs, "amoxicillin tablet", "stage3_canonical_rxcui", auiToCui);
    assert.ok(formRanked.some((r) => r.rxNormCui === "308192"), "Dosage-form query must match amoxicillin oral tablet");

    // Brand query must continue ranking SBD first
    const brandRanked = rankDrugSearchResults(comboDrugDocs, "Augmentin", "stage3_canonical_rxcui", auiToCui);
    assert.equal(brandRanked[0].conceptType, "SBD");
    assert.equal(brandRanked[0].selectedBrand, "Augmentin");

    // Route-level check: tokenized $and query executes for all 3 failing combo variants
    for (const q of [
      "amoxicillin clavulanate",
      "amoxicillin / clavulanate",
      "amoxicillin-clavulanate",
    ]) {
      let sawAndQuery = false;
      (DrugModel as unknown as Record<string, unknown>).find = (query: {
        $and?: Array<{ $or?: Array<Record<string, { $regex?: string }>> }>;
      }) => {
        if (Array.isArray(query.$and) && query.$and.length === 2) {
          sawAndQuery = true;
          return {
            select: () => ({
              limit: () => ({
                lean: async () => [comboDrugDocs[0]],
              }),
            }),
          };
        }
        return {
          select: () => ({
            limit: () => ({
              lean: async () => [],
            }),
          }),
        };
      };

      const comboRes = await fetch(`${baseUrl}/search?q=${encodeURIComponent(q)}`);
      assert.equal(comboRes.status, 200);
      const comboData = (await comboRes.json()) as Array<{ rxNormCui: string }>;
      assert.equal(sawAndQuery, true, `Route must run tokenized $and fallback for "${q}"`);
      assert.equal(comboData.length, 1, `Route must return combo hit for "${q}"`);
      assert.equal(comboData[0].rxNormCui, "824190");
    }

    // 8. Combination product strength preservation (no truncation to last ingredient only)
    const comboStrengthDocs: SearchCandidateDrug[] = [
      {
        _id: "combo-562251",
        displayName: "amoxicillin 250 MG / clavulanate 125 MG Oral Tablet",
        genericName: "amoxicillin 250 MG / clavulanate 125 MG Oral Tablet",
        rxNormCui: "562251",
        rxAui: "AC562",
        strength: "125 MG", // legacy truncated DB field
      },
      {
        _id: "combo-1291711",
        displayName: "acetaminophen 500 MG / diphenhydramine hydrochloride 25 MG / pseudoephedrine hydrochloride 30 MG Oral Tablet",
        genericName: "acetaminophen 500 MG / diphenhydramine hydrochloride 25 MG / pseudoephedrine hydrochloride 30 MG Oral Tablet",
        rxNormCui: "1291711",
        rxAui: "AC129",
        strength: "30 MG",
      },
      {
        _id: "combo-617423",
        displayName: "amoxicillin 40 MG/ML / clavulanate 5.7 MG/ML Oral Suspension",
        genericName: "amoxicillin 40 MG/ML / clavulanate 5.7 MG/ML Oral Suspension",
        rxNormCui: "617423",
        rxAui: "AC617",
        strength: "5.7 MG/ML",
      },
    ];
    const ranked562 = rankDrugSearchResults(comboStrengthDocs, "amoxicillin clavulanate", "stage3_canonical_rxcui", auiToCui);
    assert.equal(ranked562.find((r) => r.rxNormCui === "562251")?.strength, "250 MG / 125 MG");
    assert.equal(ranked562.find((r) => r.rxNormCui === "617423")?.strength, "40 MG/ML / 5.7 MG/ML");
    const ranked129 = rankDrugSearchResults(comboStrengthDocs, "acetaminophen diphenhydramine", "stage3_canonical_rxcui", auiToCui);
    assert.equal(ranked129[0].strength, "500 MG / 25 MG / 30 MG");

    console.log("  ✓ Multi-token combination drug search & combined strength regression assertions passed.");
  } finally {
    (DrugModel as unknown as Record<string, unknown>).find = originalFind;
    await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
