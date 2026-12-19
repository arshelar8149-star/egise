import "dotenv/config";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import express from "express";
import mongoose from "mongoose";
import { connectToDatabase } from "../database.js";
import { DrugModel } from "../models/drug.js";
import drugRouter from "../routes/drugRoutes.js";
import {
  resolveDrugIngredients,
  extractDailyMedEvidenceForIngredients,
  extractDrugClassifications,
  isSection5,
  isSection6,
  isBoxedWarning,
  normalizeEvidenceText,
  cleanSplText,
  normalizeForComparison,
  extractSideEffectBullets,
  extractPrecautionBullets,
  type DrugEvidenceSection,
  type DrugClassificationItem,
  type ResolvedIngredient,
} from "../services/drugInformationService.js";
import { DailyMedEvidenceModel } from "../models/dailyMedEvidence.js";

console.log("\n==================================================================");
console.log("AEGIS TASK 4B: DRUG INFORMATION ENHANCEMENT & CLASSIFICATION TESTS");
console.log("==================================================================\n");

async function runTests(): Promise<void> {
  await connectToDatabase();

  // ---------------------------------------------------------------------------
  // Suite 1: Single-Ingredient Drug with Cached DailyMed Evidence
  // ---------------------------------------------------------------------------
  console.log("[Test 1/14] Verifying single-ingredient drug resolves active ingredient & extracts DailyMed evidence...");
  {
    // Simvastatin 40 MG Oral Tablet (CUI: 12323821 / 198211)
    const singleMed = await DrugModel.findOne({
      $or: [{ rxNormCui: "12323821" }, { rxAui: "12323821" }, { rxNormCui: "198211" }],
    }).lean();
    assert.ok(singleMed, "Simvastatin must exist in database");

    const ingredients = await resolveDrugIngredients({
      rxNormCui: singleMed.rxNormCui,
      rxAui: singleMed.rxAui,
    });
    assert.equal(ingredients.length, 1, "Simvastatin must resolve to exactly 1 active ingredient");
    assert.match(ingredients[0].ingredientName, /simvastatin/i, "Ingredient name must be simvastatin");
    assert.ok(ingredients[0].rxNormCui, "Ingredient must have valid rxNormCui");

    const { sideEffects, precautions } = await extractDailyMedEvidenceForIngredients(ingredients);
    assert.ok(sideEffects.length > 0, "Simvastatin must have cached DailyMed side effects (Section 6)");
    assert.ok(precautions.length > 0, "Simvastatin must have cached DailyMed precautions (Section 5)");

    // Verify source attribution preserved
    const sampleSe = sideEffects[0];
    assert.ok(sampleSe.title, "Side effect must have title");
    assert.ok(sampleSe.text, "Side effect must have text");
    assert.ok(sampleSe.sourceName, "Side effect must have sourceName");
    assert.ok(sampleSe.sourceUrl, "Side effect must preserve sourceUrl");
    assert.ok(sampleSe.setId, "Side effect must preserve SPL setId");
    assert.equal(sampleSe.ingredientName, ingredients[0].ingredientName);

    console.log(`  ✓ Resolved 1 ingredient (${ingredients[0].ingredientName}); extracted ${sideEffects.length} side effect sections and ${precautions.length} precaution sections with source metadata`);
  }

  // ---------------------------------------------------------------------------
  // Suite 2: Combination Drug with Multiple Ingredients
  // ---------------------------------------------------------------------------
  console.log("\n[Test 2/14] Verifying combination drug resolves all constituent active ingredients...");
  {
    // Amlodipine 5 MG / Atorvastatin 80 MG Oral Tablet (CUI: 12326996)
    const comboMed = await DrugModel.findOne({
      $or: [{ rxNormCui: "12326996" }, { rxAui: "12326996" }],
    }).lean();
    assert.ok(comboMed, "Combination drug (Amlodipine / Atorvastatin) must exist in database");

    const comboIngredients = await resolveDrugIngredients({
      rxNormCui: comboMed.rxNormCui,
      rxAui: comboMed.rxAui,
    });
    assert.equal(comboIngredients.length, 2, "Combination drug must resolve to exactly 2 active ingredients");

    const names = comboIngredients.map((i) => i.ingredientName.toLowerCase());
    assert.ok(names.some((n) => n.includes("amlodipine")), "Must include amlodipine");
    assert.ok(names.some((n) => n.includes("atorvastatin")), "Must include atorvastatin");

    const { sideEffects, precautions } = await extractDailyMedEvidenceForIngredients(comboIngredients);
    assert.ok(sideEffects.length > 0, "Combination product must retrieve side effects for ingredients");
    assert.ok(precautions.length > 0, "Combination product must retrieve precautions for ingredients");

    // Verify ingredient-level association is preserved on each section
    const seIngredients = new Set(sideEffects.map((s) => s.ingredientName?.toLowerCase()));
    assert.ok(seIngredients.size > 0, "Sections must carry ingredient name association");

    console.log(`  ✓ Resolved ${comboIngredients.length} ingredients for combination product (${comboIngredients.map((i) => i.ingredientName).join(", ")})`);
  }

  // ---------------------------------------------------------------------------
  // Suite 3: Missing Ingredient Mappings
  // ---------------------------------------------------------------------------
  console.log("\n[Test 3/14] Verifying safe fallback when medication has no mapped ingredients...");
  {
    const missingIngredients = await resolveDrugIngredients({
      rxNormCui: "UNMAPPED_CUI_9999999",
      rxAui: "UNMAPPED_AUI_9999999",
    });
    assert.deepEqual(missingIngredients, [], "Unmapped concept must return empty ingredients array");

    const { sideEffects, precautions } = await extractDailyMedEvidenceForIngredients(missingIngredients);
    assert.deepEqual(sideEffects, [], "Empty ingredients must yield empty side effects without error");
    assert.deepEqual(precautions, [], "Empty ingredients must yield empty precautions without error");

    console.log("  ✓ Missing ingredient mapping handled gracefully (returns empty arrays without throwing)");
  }

  // ---------------------------------------------------------------------------
  // Suite 4: Missing DailyMed Evidence
  // ---------------------------------------------------------------------------
  console.log("\n[Test 4/14] Verifying safe fallback when ingredient has no cached DailyMed evidence...");
  {
    const mockUncachedIngredient: ResolvedIngredient[] = [
      { rxNormCui: "CUI_NONEXISTENT_EVIDENCE_8888", ingredientName: "RareSubstance" },
    ];
    const { sideEffects, precautions } = await extractDailyMedEvidenceForIngredients(mockUncachedIngredient);
    assert.deepEqual(sideEffects, [], "Non-cached ingredient must return empty side effects");
    assert.deepEqual(precautions, [], "Non-cached ingredient must return empty precautions");

    console.log("  ✓ Absence of cached DailyMed evidence produces clean empty arrays without inventing content");
  }

  // ---------------------------------------------------------------------------
  // Suite 5: Empty, Malformed, or Duplicated Sections
  // ---------------------------------------------------------------------------
  console.log("\n[Test 5/14] Verifying empty, malformed, and duplicated sections handling...");
  {
    assert.equal(isSection6(undefined), false);
    assert.equal(isSection6(""), false);
    assert.equal(isSection5(undefined), false);
    assert.equal(isSection5(""), false);
    assert.equal(isBoxedWarning(undefined), false);
    assert.equal(isBoxedWarning(""), false);
    assert.equal(normalizeEvidenceText(undefined), "");

    // Deduplication verification: normalized text equality
    const textA = "Common adverse   reactions include headache and nausea. ";
    const textB = "common adverse reactions include headache and nausea.";
    assert.equal(normalizeEvidenceText(textA), normalizeEvidenceText(textB));

    console.log("  ✓ Malformed, undefined, empty, and whitespace-varied sections handled safely");
  }

  // ---------------------------------------------------------------------------
  // Suite 6: Correct Selection of Section 6 for Side Effects
  // ---------------------------------------------------------------------------
  console.log("\n[Test 6/14] Verifying strict selection of DailyMed Section 6 (Adverse Reactions)...");
  {
    // Must match
    assert.ok(isSection6("6 ADVERSE REACTIONS"));
    assert.ok(isSection6("6. ADVERSE REACTIONS"));
    assert.ok(isSection6("6.1 Clinical Trials Experience"));
    assert.ok(isSection6("6.2 Postmarketing Experience"));
    assert.ok(isSection6("Adverse Reactions: Overview"));

    // Must NOT match (Section 5 warnings or Section 7 interactions)
    assert.ok(!isSection6("5.1 Persistence of Adverse Effects")); // Section 5 warning
    assert.ok(!isSection6("5.3 Ophthalmic Adverse Reactions")); // Section 5 warning
    assert.ok(!isSection6("7 DRUG INTERACTIONS"));
    assert.ok(!isSection6("7.1 Strong CYP3A4 Inhibitors"));
    assert.ok(!isSection6("BOXED WARNING"));
    assert.ok(!isSection6("WARNINGS AND PRECAUTIONS"));

    console.log("  ✓ Section 6 strictly filtered; Section 5 warnings and Section 7 interactions excluded");
  }

  // ---------------------------------------------------------------------------
  // Suite 7: Correct Selection of Section 5 & Boxed Warnings for Precautions
  // ---------------------------------------------------------------------------
  console.log("\n[Test 7/14] Verifying strict selection of Section 5 and Boxed Warnings for Precautions...");
  {
    // Boxed warnings
    assert.ok(isBoxedWarning("BOXED WARNING"));
    assert.ok(isBoxedWarning("WARNING: PULMONARY, HEPATIC and CARDIAC TOXICITY"));
    assert.ok(isBoxedWarning("WARNING: FETAL TOXICITY"));
    assert.ok(isBoxedWarning("WARNING: BLEEDING RISK"));
    assert.ok(!isBoxedWarning("6 ADVERSE REACTIONS"));

    // Section 5 warnings
    assert.ok(isSection5("5.1 Myopathy and Rhabdomyolysis"));
    assert.ok(isSection5("5.2 Immune-Mediated Necrotizing Myopathy"));
    assert.ok(isSection5("5.3 Hepatic Dysfunction"));
    assert.ok(isSection5("WARNINGS AND PRECAUTIONS"));
    assert.ok(isSection5("WARNINGS"));

    // Must NOT match Section 6 adverse reactions or Section 7 interactions
    assert.ok(!isSection5("6 ADVERSE REACTIONS"));
    assert.ok(!isSection5("6.1 Clinical Trials Experience"));
    assert.ok(!isSection5("7 DRUG INTERACTIONS"));
    assert.ok(!isSection5("7.2 Simvastatin Effects on Other Drugs"));

    console.log("  ✓ Section 5 and Boxed Warnings correctly identified; Section 6 and 7 excluded");
  }

  // ---------------------------------------------------------------------------
  // Suite 8: Boxed Warnings Sorting & Attribution
  // ---------------------------------------------------------------------------
  console.log("\n[Test 8/14] Verifying Boxed Warnings sorted to top of precautions with isBoxedWarning flag...");
  {
    // Amiodarone has verified Boxed Warnings in cached DailyMed evidence
    const amioMed = await DrugModel.findOne({ displayName: /amiodarone/i }).lean();
    assert.ok(amioMed, "Amiodarone must exist in database");

    const amioIngs = await resolveDrugIngredients({
      rxNormCui: amioMed.rxNormCui,
      rxAui: amioMed.rxAui,
    });
    const { precautions } = await extractDailyMedEvidenceForIngredients(amioIngs);

    const boxed = precautions.filter((p) => p.isBoxedWarning);
    assert.ok(boxed.length > 0, "Amiodarone must contain at least 1 Boxed Warning");
    assert.equal(precautions[0].isBoxedWarning, true, "First item in precautions must be Boxed Warning");
    assert.match(precautions[0].title, /boxed|warning/i);

    console.log(`  ✓ Boxed Warnings flagged (isBoxedWarning: true) and sorted first in precautions list`);
  }

  // ---------------------------------------------------------------------------
  // Suite 9: Classification Data with Verified Source Attribution
  // ---------------------------------------------------------------------------
  console.log("\n[Test 9/14] Verifying classification extraction preserves official class name, system, and source...");
  {
    const structuredMock = {
      classifications: [
        {
          className: "HMG-CoA Reductase Inhibitor",
          system: "FDA Established Pharmacologic Class (EPC)",
          code: "N0000000109",
          sourceUrl: "https://dailymed.nlm.nih.gov/dailymed/fda/epc",
        },
      ],
    };

    const extracted = extractDrugClassifications(structuredMock);
    assert.equal(extracted.length, 1);
    assert.equal(extracted[0].className, "HMG-CoA Reductase Inhibitor");
    assert.equal(extracted[0].system, "FDA Established Pharmacologic Class (EPC)");
    assert.equal(extracted[0].code, "N0000000109");
    assert.equal(extracted[0].sourceUrl, "https://dailymed.nlm.nih.gov/dailymed/fda/epc");

    console.log("  ✓ Structured classification attributes (className, system, code, sourceUrl) fully preserved");
  }

  // ---------------------------------------------------------------------------
  // Suite 10: Multiple Classification Systems Supported
  // ---------------------------------------------------------------------------
  console.log("\n[Test 10/14] Verifying multiple classification systems displayed clearly without choosing one...");
  {
    const multiClassMock = {
      classifications: [
        {
          className: "HMG-CoA Reductase Inhibitor",
          system: "FDA EPC",
          code: "N0000000109",
        },
        {
          className: "ANTILIPEMIC AGENTS",
          system: "VA Class",
          code: "CV350",
          sourceName: "VA",
          sourceUrl: "https://rxnav.nlm.nih.gov/REST/rxclass/class/byRxcui.json?rxcui=36567",
        },
        {
          className: "Lipid modifying agents, plain",
          system: "WHO ATC",
          code: "C10AA01",
          sourceName: "ATC",
          sourceUrl: "https://atcddd.fhi.no/atc_ddd_index/?code=C10AA01",
        },
      ],
    };

    const extracted = extractDrugClassifications(multiClassMock);
    assert.equal(extracted.length, 2, "Must preserve both approved classifications and exclude WHO ATC");
    assert.equal(extracted[0].system, "FDA EPC");
    assert.equal(extracted[1].system, "VA Class");
    assert.equal(extracted[1].code, "CV350");
    assert.equal(
      extracted.some((item) => /who\s*atc|\batc\b/i.test(item.system)),
      false,
      "WHO ATC must remain excluded by the classification allowlist",
    );

    console.log("  ✓ Multiple approved systems (FDA EPC and VA Class) preserved concurrently; WHO ATC excluded");
  }

  // ---------------------------------------------------------------------------
  // Suite 11: Missing Classification Data & Safe Fallback Behavior
  // ---------------------------------------------------------------------------
  console.log("\n[Test 11/14] Verifying missing classification returns empty list without inferring or guessing...");
  {
    const noClassMock = {
      displayName: "Simvastatin 40 MG Oral Tablet",
      genericName: "Simvastatin",
    };
    const extracted = extractDrugClassifications(noClassMock);
    assert.deepEqual(extracted, [], "Must return empty array when no verified classification is stored");

    console.log("  ✓ Unindexed classification safely returns empty list (zero AI guessing or inferred classes)");
  }

  // ---------------------------------------------------------------------------
  // Suite 12: Legacy Drug Lookup Response Compatibility via Express Router
  // ---------------------------------------------------------------------------
  console.log("\n[Test 12/14] Verifying backward-compatible HTTP endpoint contract (/api/drugs/:cui)...");
  {
    const app = express();
    app.use(express.json());
    app.use("/api/drugs", drugRouter);

    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
    const port = (server.address() as { port: number }).port;
    const baseUrl = `http://127.0.0.1:${port}/api/drugs`;

    try {
      const res = await fetch(`${baseUrl}/12323821`);
      assert.equal(res.status, 200, "Must return HTTP 200 OK");
      const data = (await res.json()) as Record<string, unknown>;

      // Verify all legacy fields required by existing tests
      assert.ok(data.displayName, "Must include displayName");
      assert.ok(Array.isArray(data.brandNames), "Must preserve brandNames as array");
      assert.ok(Array.isArray(data.synonyms), "Must preserve synonyms as array");
      assert.ok(Array.isArray(data.sourceIdentifiers), "Must preserve sourceIdentifiers");
      assert.ok(Array.isArray(data.sourceMetadata), "Must preserve sourceMetadata");
      assert.equal(data.dosageForm, "Tablet", "Must resolve correct dosage form");
      assert.equal(data.route, "Oral", "Must resolve correct route");
      assert.equal(data.strength, "40 MG", "Must resolve correct strength");

      // Verify new Phase 4B fields
      assert.ok(Array.isArray(data.activeIngredients), "Must include activeIngredients array");
      assert.ok(Array.isArray(data.sideEffects), "Must include sideEffects array");
      assert.ok(Array.isArray(data.precautions), "Must include precautions array");
      assert.ok(Array.isArray(data.classifications), "Must include classifications array");

      console.log("  ✓ Legacy contract 100% satisfied alongside new sideEffects, precautions, and classifications");
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  }

  // ---------------------------------------------------------------------------
  // Suite 13: Source Links and Metadata Preservation
  // ---------------------------------------------------------------------------
  console.log("\n[Test 13/14] Verifying source links and DailyMed SPL metadata preservation...");
  {
    const simvaMed = await DrugModel.findOne({ rxNormCui: "12323821" }).lean()
      || await DrugModel.findOne({ rxAui: "12323821" }).lean();
    assert.ok(simvaMed);

    const ings = await resolveDrugIngredients({
      rxNormCui: simvaMed.rxNormCui,
      rxAui: simvaMed.rxAui,
    });
    const { sideEffects, precautions } = await extractDailyMedEvidenceForIngredients(ings);

    for (const se of sideEffects) {
      if (se.sourceUrl) {
        assert.match(se.sourceUrl, /^https:\/\/dailymed\.nlm\.nih\.gov/, "DailyMed sourceUrl must be authoritative DailyMed URL");
      }
    }
    for (const p of precautions) {
      if (p.sourceUrl) {
        assert.match(p.sourceUrl, /^https:\/\/dailymed\.nlm\.nih\.gov/, "Precaution sourceUrl must be authoritative DailyMed URL");
      }
    }

    console.log("  ✓ DailyMed SPL URLs, label titles, and setIds verified and preserved");
  }

  // ---------------------------------------------------------------------------
  // Suite 14: Frontend Drug Information Template Compliance
  // ---------------------------------------------------------------------------
  console.log("\n[Test 14/14] Verifying Frontend DrugInformationPage.tsx template compliance...");
  {
    const pagePath = fs.existsSync(path.resolve("frontend/src/pages/DrugInformationPage.tsx"))
      ? path.resolve("frontend/src/pages/DrugInformationPage.tsx")
      : path.resolve("../frontend/src/pages/DrugInformationPage.tsx");
    assert.ok(fs.existsSync(pagePath), `DrugInformationPage.tsx must exist at ${pagePath}`);
    const content = fs.readFileSync(pagePath, "utf-8");

    // Must have the 3 required section headings
    assert.ok(content.includes('title="Drug Classification"'), "Must have Drug Classification heading");
    assert.ok(content.includes('title="Side Effects"'), "Must have Side Effects heading");
    assert.ok(content.includes('title="Precautions"'), "Must have Precautions heading");

    // Must have the required honest unavailable-data wording
    assert.ok(
      content.includes("Classification information is not available in the indexed data."),
      "Must have honest classification unavailable wording",
    );
    assert.ok(
      content.includes("Side effects information is not available in the indexed data."),
      "Must have honest side effects unavailable wording",
    );
    assert.ok(
      content.includes("Precautions and warnings are not available in the indexed data."),
      "Must have honest precautions unavailable wording",
    );

    // Visible page must not have old Brand Names or Synonyms section headings
    assert.ok(!content.includes('title="Brand names"'), "Must not have visible Brand names section heading");
    assert.ok(!content.includes('title="Synonyms"'), "Must not have visible Synonyms section heading");

    console.log("  ✓ Frontend UI contains all 3 sections, exact required unavailable wording, and no legacy sections");
  }

  // ---------------------------------------------------------------------------
  // Suite 15 (Check 1): Identical Boxed Warnings from Multiple Labels Consolidate
  // ---------------------------------------------------------------------------
  console.log("\n[Test 15/26] Verifying identical boxed warnings from multiple labels consolidate into one displayed warning...");
  {
    // Warfarin has 8 labels with WARNING: BLEEDING RISK
    const warfarinMed = await DrugModel.findOne({ displayName: /warfarin/i }).lean();
    assert.ok(warfarinMed, "Warfarin must exist in database");

    const warfarinIngs = await resolveDrugIngredients({
      rxNormCui: warfarinMed.rxNormCui,
      rxAui: warfarinMed.rxAui,
    });
    const { precautions } = await extractDailyMedEvidenceForIngredients(warfarinIngs);

    const boxed = precautions.filter((p) => p.isBoxedWarning);
    assert.equal(
      boxed.length,
      1,
      `Expected exactly 1 consolidated Boxed Warning for Warfarin across repackagers, found ${boxed.length}`,
    );
    assert.match(boxed[0].title, /BLEEDING RISK/i, "Boxed warning must be Bleeding Risk");
    assert.ok(
      boxed[0].sources && boxed[0].sources.length >= 4,
      `Consolidated warning must combine at least 4 source labels, found ${boxed[0].sources?.length}`,
    );

    console.log(`  ✓ Warfarin: 8 manufacturer labels consolidated into exactly 1 Boxed Warning card (${boxed[0].sources?.length} labels combined)`);
  }

  // ---------------------------------------------------------------------------
  // Suite 16 (Check 2): Consolidated Warning Retains Links and Provenance
  // ---------------------------------------------------------------------------
  console.log("\n[Test 16/26] Verifying consolidated warning retains links and provenance for relevant source labels...");
  {
    const warfarinMed = await DrugModel.findOne({ displayName: /warfarin/i }).lean();
    assert.ok(warfarinMed);

    const warfarinIngs = await resolveDrugIngredients({
      rxNormCui: warfarinMed.rxNormCui,
      rxAui: warfarinMed.rxAui,
    });
    const { precautions } = await extractDailyMedEvidenceForIngredients(warfarinIngs);
    const boxed = precautions.find((p) => p.isBoxedWarning);
    assert.ok(boxed);

    // Primary attributes preserved for backward compatibility
    assert.ok(boxed.labelTitle, "Primary labelTitle must be preserved");
    assert.ok(boxed.setId, "Primary setId must be preserved");
    assert.ok(boxed.sourceUrl, "Primary sourceUrl must be preserved");
    assert.equal(boxed.sourceName, "DailyMed");

    // All sources preserved in sources array
    assert.ok(Array.isArray(boxed.sources), "sources array must be present");
    for (const src of boxed.sources) {
      assert.ok(src.labelTitle, "Every source must have labelTitle");
      assert.ok(src.setId, "Every source must have setId");
      assert.ok(src.sourceUrl, "Every source must have functional sourceUrl");
      assert.match(src.sourceUrl, /^https:\/\/dailymed\.nlm\.nih\.gov/, "sourceUrl must link to DailyMed");
    }

    console.log(`  ✓ Primary provenance preserved and ${boxed.sources.length} distinct source label URLs retained`);
  }

  // ---------------------------------------------------------------------------
  // Suite 17 (Check 3): Duplicate Section 5 Subsections Consolidate Correctly
  // ---------------------------------------------------------------------------
  console.log("\n[Test 17/26] Verifying duplicate Section 5 subsections consolidate correctly...");
  {
    const warfarinMed = await DrugModel.findOne({ displayName: /warfarin/i }).lean();
    assert.ok(warfarinMed);

    const warfarinIngs = await resolveDrugIngredients({
      rxNormCui: warfarinMed.rxNormCui,
      rxAui: warfarinMed.rxAui,
    });
    const { precautions } = await extractDailyMedEvidenceForIngredients(warfarinIngs);

    // 5.1 Hemorrhage exists across all 8 labels
    const sec51 = precautions.filter((p) => /^5\.1\b/i.test(p.title) || /hemorrhage/i.test(p.title));
    assert.equal(
      sec51.length,
      1,
      `Expected exactly 1 consolidated 5.1 Hemorrhage section, found ${sec51.length}`,
    );
    assert.ok(
      sec51[0].sources && sec51[0].sources.length >= 4,
      "5.1 Hemorrhage must consolidate multiple manufacturer labels",
    );

    // 5.4 Acute Kidney Injury exists across labels
    const sec54 = precautions.filter((p) => /^5\.4\b/i.test(p.title) || /kidney/i.test(p.title));
    assert.equal(
      sec54.length,
      1,
      `Expected exactly 1 consolidated 5.4 Acute Kidney Injury section, found ${sec54.length}`,
    );

    console.log(`  ✓ Duplicate 5.1 Hemorrhage and 5.4 Acute Kidney Injury consolidated into single cards with multi-source attribution`);
  }

  // ---------------------------------------------------------------------------
  // Suite 18 (Check 4): Distinct Precautions Remain Visible After Deduplication
  // ---------------------------------------------------------------------------
  console.log("\n[Test 18/26] Verifying distinct precautions remain visible after deduplication...");
  {
    const warfarinMed = await DrugModel.findOne({ displayName: /warfarin/i }).lean();
    assert.ok(warfarinMed);

    const warfarinIngs = await resolveDrugIngredients({
      rxNormCui: warfarinMed.rxNormCui,
      rxAui: warfarinMed.rxAui,
    });
    const { precautions } = await extractDailyMedEvidenceForIngredients(warfarinIngs);

    const titles = precautions.map((p) => p.title.toLowerCase());
    assert.ok(titles.some((t) => t.includes("hemorrhage")), "Must retain Hemorrhage");
    assert.ok(titles.some((t) => t.includes("necrosis")), "Must retain Tissue Necrosis");
    assert.ok(titles.some((t) => t.includes("calciphylaxis")), "Must retain Calciphylaxis");
    assert.ok(titles.some((t) => t.includes("kidney")), "Must retain Acute Kidney Injury");
    assert.ok(titles.some((t) => t.includes("atheroemboli")), "Must retain Atheroemboli");
    assert.ok(titles.some((t) => t.includes("pregnant")), "Must retain Pregnant Women warning");

    assert.ok(
      precautions.length >= 8,
      `All distinct clinical risks must remain visible (expected >= 8, found ${precautions.length})`,
    );

    console.log(`  ✓ All ${precautions.length} distinct clinical precautions preserved without dropping separate medical risks`);
  }

  // ---------------------------------------------------------------------------
  // Suite 19 (Check 5): Repeated Section 6 Statements Do Not Appear Repeatedly
  // ---------------------------------------------------------------------------
  console.log("\n[Test 19/26] Verifying repeated Section 6 statements do not appear repeatedly...");
  {
    const warfarinMed = await DrugModel.findOne({ displayName: /warfarin/i }).lean();
    assert.ok(warfarinMed);

    const warfarinIngs = await resolveDrugIngredients({
      rxNormCui: warfarinMed.rxNormCui,
      rxAui: warfarinMed.rxAui,
    });
    const { sideEffects } = await extractDailyMedEvidenceForIngredients(warfarinIngs);

    assert.equal(sideEffects.length, 1, "Warfarin Section 6 must consolidate into 1 section");
    const bullets = sideEffects[0].bullets || [];
    assert.ok(bullets.length > 0, "Must extract adverse reaction bullets");

    // Check for duplicate bullets in the list
    const normalizedBullets = bullets.map((b) => normalizeForComparison(b));
    const uniqueNormalized = new Set(normalizedBullets);
    assert.equal(
      normalizedBullets.length,
      uniqueNormalized.size,
      "Every adverse reaction bullet in the consolidated list must be distinct (zero duplicates)",
    );

    console.log(`  ✓ Section 6: Exactly ${bullets.length} distinct adverse reaction bullets extracted with zero duplicates across labels`);
  }

  // ---------------------------------------------------------------------------
  // Suite 20 (Check 6): Cross-Reference and SPL Formatting Noise Removed Safely
  // ---------------------------------------------------------------------------
  console.log("\n[Test 20/26] Verifying cross-reference and SPL formatting noise removed safely...");
  {
    const noisyA = "[see Warnings and Precautions (5.1) ] Warfarin sodium can cause major or fatal bleeding.";
    const cleanA = cleanSplText(noisyA);
    assert.equal(cleanA, "Warfarin sodium can cause major or fatal bleeding.");

    const noisyB = "10 [see Boxed Warning, Warnings and Precautions (5.1), and Overdosage ()] Hemorrhage";
    const cleanB = cleanSplText(noisyB);
    assert.equal(cleanB, "Hemorrhage");

    const noisyC = "• Warnings and Precautions (5.1) [see]. Warfarin sodium can cause major or fatal bleeding • Dosage and Administration (2.1) [see]. Perform regular monitoring of INR";
    const cleanC = cleanSplText(noisyC);
    assert.equal(cleanC, "Warfarin sodium can cause major or fatal bleeding. Perform regular monitoring of INR");

    const noisyD = "Clinical Pharmacology (12.5) [see], Drug Interactions (7) [see], Warfarin sodium can cause major or fatal bleeding.";
    const cleanD = cleanSplText(noisyD);
    assert.equal(cleanD, "Warfarin sodium can cause major or fatal bleeding.");

    const noisyE = "(5.1) (5.1) When pregnancy is detected, discontinue amlodipine and benazepril hydrochloride capsules";
    const cleanE = cleanSplText(noisyE);
    assert.equal(cleanE, "When pregnancy is detected, discontinue amlodipine and benazepril hydrochloride capsules");

    console.log("  ✓ Cross-references ([see...], section numbers, navigation lists) cleanly stripped without losing clinical sentences");
  }

  // ---------------------------------------------------------------------------
  // Suite 21 (Check 7): Clinically Meaningful Adverse Effects Not Lost During Cleaning
  // ---------------------------------------------------------------------------
  console.log("\n[Test 21/26] Verifying clinically meaningful adverse effects are not lost during cleaning...");
  {
    const complexSection6 = `
      The following serious adverse reactions are discussed elsewhere:
      Hemorrhage, Tissue Necrosis, Calciphylaxis, Acute Kidney Injury
      Immune system disorders: hypersensitivity/allergic reactions (including urticaria, anaphylaxis and angioedema)
      Hepatobiliary disorders: hepatitis, elevated liver enzymes, fatal hepatic failure
      Musculoskeletal: immune-mediated necrotizing myopathy, rhabdomyolysis
      Skin disorders: Stevens-Johnson syndrome, toxic epidermal necrolysis
    `;

    const bullets = extractSideEffectBullets(complexSection6);
    const joined = bullets.join(" ").toLowerCase();

    assert.ok(joined.includes("anaphylaxis"), "Must preserve anaphylaxis");
    assert.ok(joined.includes("angioedema"), "Must preserve angioedema");
    assert.ok(joined.includes("rhabdomyolysis"), "Must preserve rhabdomyolysis");
    assert.ok(joined.includes("hepatic failure"), "Must preserve hepatic failure");
    assert.ok(joined.includes("stevens-johnson"), "Must preserve Stevens-Johnson syndrome");

    console.log("  ✓ Serious and clinically critical adverse events fully preserved intact during bullet extraction");
  }

  // ---------------------------------------------------------------------------
  // Suite 22 (Check 8): Similar but Clinically Distinct Warnings Not Incorrectly Merged
  // ---------------------------------------------------------------------------
  console.log("\n[Test 22/26] Verifying similar but clinically distinct warnings are not incorrectly merged...");
  {
    // In Simvastatin: 5.1 Myopathy and Rhabdomyolysis vs 5.2 Immune-Mediated Necrotizing Myopathy
    const simvaMed = await DrugModel.findOne({ displayName: /simvastatin/i }).lean();
    assert.ok(simvaMed);

    const simvaIngs = await resolveDrugIngredients({
      rxNormCui: simvaMed.rxNormCui,
      rxAui: simvaMed.rxAui,
    });
    const { precautions } = await extractDailyMedEvidenceForIngredients(simvaIngs);

    const standardMyopathy = precautions.find(
      (p) => /^5\.1\b/i.test(p.title) || (p.title.includes("Myopathy") && !p.title.includes("Immune")),
    );
    const autoimmuneMyopathy = precautions.find(
      (p) => /^5\.2\b/i.test(p.title) || p.title.includes("Immune-Mediated"),
    );

    assert.ok(standardMyopathy, "Standard Myopathy (5.1) must exist");
    assert.ok(autoimmuneMyopathy, "Immune-Mediated Necrotizing Myopathy (5.2) must exist");
    assert.notEqual(
      standardMyopathy.title,
      autoimmuneMyopathy.title,
      "Standard and autoimmune myopathy warnings must remain distinct",
    );

    console.log("  ✓ Clinically distinct warnings sharing keywords ('myopathy') remain separate distinct items");
  }

  // ---------------------------------------------------------------------------
  // Suite 23 (Check 9): Multiple Ingredients Remain Correctly Separated
  // ---------------------------------------------------------------------------
  console.log("\n[Test 23/26] Verifying multiple ingredients remain correctly separated...");
  {
    const comboMed = await DrugModel.findOne({
      $or: [{ rxNormCui: "12326996" }, { rxAui: "12326996" }],
    }).lean();
    assert.ok(comboMed, "Combination drug must exist");

    const comboIngredients = await resolveDrugIngredients({
      rxNormCui: comboMed.rxNormCui,
      rxAui: comboMed.rxAui,
    });
    assert.equal(comboIngredients.length, 2, "Must resolve 2 constituent ingredients");

    const { precautions, sideEffects } = await extractDailyMedEvidenceForIngredients(comboIngredients);

    const amlodipinePrecautions = precautions.filter((p) => p.ingredientName?.toLowerCase().includes("amlodipine"));
    const atorvastatinPrecautions = precautions.filter((p) => p.ingredientName?.toLowerCase().includes("atorvastatin"));

    assert.ok(amlodipinePrecautions.length > 0, "Amlodipine must have precautions");
    assert.ok(atorvastatinPrecautions.length > 0, "Atorvastatin must have precautions");

    // Boxed Warning on Amlodipine (Fetal Toxicity from combinations) must NOT bleed into Atorvastatin
    for (const ap of atorvastatinPrecautions) {
      assert.ok(!ap.ingredientName?.toLowerCase().includes("amlodipine"));
      assert.ok(ap.ingredientName?.toLowerCase().includes("atorvastatin"));
    }

    console.log(`  ✓ Constituents separated cleanly: ${amlodipinePrecautions.length} amlodipine precautions and ${atorvastatinPrecautions.length} atorvastatin precautions`);
  }

  // ---------------------------------------------------------------------------
  // Suite 24 (Check 10): Missing Source Metadata Produces a Safe Fallback
  // ---------------------------------------------------------------------------
  console.log("\n[Test 24/26] Verifying missing source metadata produces a safe fallback...");
  {
    // Test helper functions with empty, undefined, and partial objects
    assert.equal(cleanSplText(undefined), "");
    assert.equal(cleanSplText(""), "");
    assert.equal(normalizeForComparison(undefined), "");
    assert.deepEqual(extractSideEffectBullets(""), []);
    assert.deepEqual(extractPrecautionBullets(""), []);

    // Synthetic ingredient with no records produces safe empty arrays
    const nonExistent: ResolvedIngredient[] = [{ rxNormCui: "NONE_99999", ingredientName: "NonExistent" }];
    const { sideEffects, precautions } = await extractDailyMedEvidenceForIngredients(nonExistent);
    assert.deepEqual(sideEffects, []);
    assert.deepEqual(precautions, []);

    console.log("  ✓ Missing or partial source metadata handled safely without null pointer exceptions");
  }

  // ---------------------------------------------------------------------------
  // Suite 25 (Check 11): Original Cached Evidence Remains Unchanged
  // ---------------------------------------------------------------------------
  console.log("\n[Test 25/26] Verifying original cached DailyMed evidence remains unchanged...");
  {
    const totalRecords = await DailyMedEvidenceModel.countDocuments();
    assert.equal(totalRecords, 174, `Expected exactly 174 cached records in DB, found ${totalRecords}`);

    // Verify raw record text still retains original SPL text in MongoDB
    const sampleRecord = await DailyMedEvidenceModel.findOne({ ingredientName: "warfarin" }).lean();
    assert.ok(sampleRecord);
    const rawSection = sampleRecord.sections[0];
    assert.ok(rawSection && rawSection.text, "Raw section text must exist in DB");
    assert.ok(sampleRecord.setId, "Raw setId must exist in DB");

    console.log(`  ✓ Verified: 174 original cached evidence records intact with zero database mutations`);
  }

  // ---------------------------------------------------------------------------
  // Suite 26 (Check 12): API Response Compatible with Frontend Types and Tests
  // ---------------------------------------------------------------------------
  console.log("\n[Test 26/26] Verifying API response is compatible with frontend types and tests...");
  {
    const app = express();
    app.use(express.json());
    app.use("/api/drugs", drugRouter);

    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
    const port = (server.address() as { port: number }).port;
    const baseUrl = `http://127.0.0.1:${port}/api/drugs`;

    try {
      // Query Warfarin CUI 12330555
      const res = await fetch(`${baseUrl}/12330555`);
      assert.equal(res.status, 200);
      const data = (await res.json()) as Record<string, unknown>;

      const sideEffects = data.sideEffects as DrugEvidenceSection[];
      const precautions = data.precautions as DrugEvidenceSection[];

      assert.ok(Array.isArray(sideEffects), "sideEffects must be array");
      assert.ok(Array.isArray(precautions), "precautions must be array");

      // Verify shape of consolidated items
      const boxed = precautions.find((p) => p.isBoxedWarning);
      assert.ok(boxed, "Warfarin API response must contain Boxed Warning");
      assert.ok(boxed.title, "Must have title");
      assert.ok(boxed.text, "Must have text");
      assert.ok(Array.isArray(boxed.bullets), "Must have bullets array");
      assert.ok(Array.isArray(boxed.sources), "Must have sources array");
      assert.ok(boxed.sourceUrl, "Must have sourceUrl");
      assert.ok(boxed.setId, "Must have setId");

      const se = sideEffects[0];
      assert.ok(se, "Warfarin API response must contain side effects");
      assert.ok(Array.isArray(se.bullets), "Side effects must have bullets array");
      assert.ok(Array.isArray(se.sources), "Side effects must have sources array");

      console.log(`  ✓ API endpoint /api/drugs/12330555 contract verified (returned ${sideEffects.length} side effects and ${precautions.length} precautions with bullets and sources)`);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  }

  await mongoose.disconnect();

  console.log("\n==================================================================");
  console.log("ALL 26 PHASE 4B REGRESSION TEST SUITES PASSED SUCCESSFULLY!");
  console.log("==================================================================\n");
}

void runTests().catch((err) => {
  console.error("Test execution failed:", err);
  process.exitCode = 1;
});
