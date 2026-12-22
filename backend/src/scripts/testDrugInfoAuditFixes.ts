import assert from "node:assert/strict";
import http from "node:http";
import "dotenv/config";
import express from "express";
import mongoose from "mongoose";
import { DailyMedEvidenceModel } from "../models/dailyMedEvidence.js";
import drugRouter from "../routes/drugRoutes.js";
import {
  assessFormulationCompatibility,
  clearLiveDailyMedCache,
  inferDailyMedLabelFormulation,
  isCombinationDailyMedLabel,
  labelTitleMatchesIngredient,
} from "../services/dailymedService.js";
import {
  clearDrugInfoDailyMedCache,
  extractDailyMedEvidenceForIngredients,
  isBoxedWarning,
  isSection4,
  isSection5,
  isSection6,
} from "../services/drugInformationService.js";

async function main() {
  console.log("=== Drug Information Audit Fixes Regression Test ===");

  // 1. Section 4 / 5 / 6 heading classification
  console.log("\n[1/7] Checking isSection4 / isSection5 / isSection6 / isBoxedWarning...");
  for (const h of [
    "4 CONTRAINDICATIONS",
    "4. CONTRAINDICATIONS",
    "4.1 Active Bleeding",
    "4.2 Hypersensitivity",
    "CONTRAINDICATIONS",
    "CONTRAINDICATIONS:",
  ]) {
    assert.equal(isSection4(h), true, `isSection4 should match "${h}"`);
    assert.equal(isSection5(h), false, `isSection5 must reject "${h}"`);
    assert.equal(isSection6(h), false, `isSection6 must reject "${h}"`);
  }
  assert.equal(isSection4(undefined), false);
  assert.equal(isSection4(""), false);
  assert.equal(isSection4("5 WARNINGS AND PRECAUTIONS"), false);
  assert.equal(isSection4("6 ADVERSE REACTIONS"), false);
  assert.equal(isSection4("7 DRUG INTERACTIONS"), false);

  for (const h of [
    "5.1 Persistence of Adverse Effects",
    "5.3 Ophthalmic Adverse Reactions",
    "PRECAUTIONS",
    "Precautions:",
    "Liver warning:",
    "Liver warning",
    "Stomach bleeding warning:",
    "Medication overuse headache warning:",
    "Caffeine warning",
    "Overdose warning",
    "5.1 Myopathy and Rhabdomyolysis",
    "WARNINGS AND PRECAUTIONS",
    "WARNINGS",
  ]) {
    assert.equal(isSection5(h), true, `isSection5 should match "${h}"`);
    assert.equal(isSection6(h), false, `isSection6 must reject "${h}"`);
  }
  assert.equal(isSection5("6 ADVERSE REACTIONS"), false);
  assert.equal(isSection5("6.1 Clinical Trials Experience"), false);
  assert.equal(isSection5("7 DRUG INTERACTIONS"), false);
  assert.equal(isSection5("7.3 Drug interaction warning"), false);
  assert.equal(isBoxedWarning("BOXED WARNING"), true);
  assert.equal(isBoxedWarning("WARNING: PULMONARY, HEPATIC and CARDIAC TOXICITY"), true);
  console.log("  ✓ Heading classification verified (zero dead-zone drops)");

  // 2. Formulation inference & compatibility checks
  console.log("\n[2/7] Checking route/dosage-form validation & combo detection...");
  assert.deepEqual(
    inferDailyMedLabelFormulation("BETAMETHASONE DIPROPIONATE OINTMENT [E. FOUGERA & CO.]"),
    { route: "topical", dosageForm: "ointment" },
  );
  assert.deepEqual(
    inferDailyMedLabelFormulation("NEXTERONE (AMIODARONE HYDROCHLORIDE) INJECTION, SOLUTION [BAXTER]"),
    { route: "injectable", dosageForm: "injection" },
  );
  assert.deepEqual(
    inferDailyMedLabelFormulation("AMIODARONE HYDROCHLORIDE TABLET [MAJOR PHARMACEUTICALS]"),
    { route: "oral", dosageForm: "tablet" },
  );
  assert.deepEqual(
    inferDailyMedLabelFormulation("SIMVASTATIN TABLET, FILM COATED [NORTHSTAR RX LLC]"),
    { route: "oral", dosageForm: "tablet" },
  );
  assert.deepEqual(
    inferDailyMedLabelFormulation("METFORMIN HYDROCHLORIDE SOLUTION [VISTAPHARM, LLC]"),
    { route: undefined, dosageForm: "solution" },
  );

  // Conflicting routes must be excluded
  assert.equal(
    assessFormulationCompatibility({ route: "Injectable", dosageForm: "Injection" }, "BETAMETHASONE DIPROPIONATE CREAM [REDPHARM]").compatible,
    false,
  );
  assert.equal(
    assessFormulationCompatibility({ route: "Oral", dosageForm: "Tablet" }, "NEXTERONE (AMIODARONE HYDROCHLORIDE) INJECTION, SOLUTION [BAXTER]").compatible,
    false,
  );
  assert.equal(
    assessFormulationCompatibility({ route: "Injectable", dosageForm: "Injection" }, "AMIODARONE HYDROCHLORIDE TABLET [MAJOR]").compatible,
    false,
  );
  assert.equal(
    assessFormulationCompatibility({ route: "Rectal", dosageForm: "Suppository" }, "ASPIRIN TABLET, FILM COATED [CVS]").compatible,
    false,
  );
  assert.equal(
    assessFormulationCompatibility({ route: "Nasal", dosageForm: "Nasal spray" }, "VANTREX (CYANOCOBALAMIN) TABLET [TRIVIA]").compatible,
    false,
  );

  // Exact match vs same-route general vs unspecified-route general
  const simTab = assessFormulationCompatibility({ route: "Oral", dosageForm: "Tablet" }, "SIMVASTATIN TABLET, FILM COATED [NORTHSTAR]");
  assert.equal(simTab.compatible, true);
  assert.equal(simTab.evidenceScope, "formulation_specific");

  const simSusp = assessFormulationCompatibility({ route: "Oral", dosageForm: "Suspension" }, "SIMVASTATIN TABLET, FILM COATED [NORTHSTAR]");
  assert.equal(simSusp.compatible, true);
  assert.equal(simSusp.evidenceScope, "ingredient_general");

  const metSol = assessFormulationCompatibility({ route: "Oral", dosageForm: "Tablet" }, "METFORMIN HYDROCHLORIDE SOLUTION [VISTAPHARM]");
  assert.equal(metSol.compatible, true);
  assert.equal(metSol.evidenceScope, "ingredient_general");

  assert.equal(isCombinationDailyMedLabel("EZETIMIBE AND SIMVASTATIN TABLET [NORTHSTAR]", "simvastatin"), true);
  assert.equal(isCombinationDailyMedLabel("SIMVASTATIN TABLET, FILM COATED [NORTHSTAR]", "simvastatin"), false);
  assert.equal(isCombinationDailyMedLabel("HEADACHE RELIEF (ACETAMINOPHEN, ASPIRIN, CAFFEINE) TABLET [MEIJER]", "aspirin"), true);
  assert.equal(labelTitleMatchesIngredient("ADVIL (IBUPROFEN) TABLET [HALEON]", "ibuprofen"), true);
  assert.equal(labelTitleMatchesIngredient("ACETAMINOPHEN TABLET [CVS]", "ibuprofen"), false);
  console.log("  ✓ Formulation compatibility & combo detection verified");

  // 3. Deterministic ordering offline mock test (reversing DB doc order must produce identical output)
  console.log("\n[3/7] Checking deterministic sorting across reversed DailyMed record order...");
  const mockDocs = [
    {
      _id: "b",
      ingredientRxNormCui: "999001",
      ingredientName: "testdrug",
      setId: "bbbb-2222",
      labelTitle: "TESTDRUG TABLET [MAKER B]",
      publishedDate: "2026-01-01",
      sections: [
        { title: "5.1 Risk Alpha", text: "Monitor hepatic enzymes carefully in all adult patients taking testdrug." },
        { title: "4 CONTRAINDICATIONS", text: "Contraindicated in patients with severe hypersensitivity to testdrug." },
      ],
      source: { sourceName: "DailyMed", sourceUrl: "https://dailymed.nlm.nih.gov/dailymed/drugInfo.cfm?setid=bbbb-2222" },
    },
    {
      _id: "a",
      ingredientRxNormCui: "999001",
      ingredientName: "testdrug",
      setId: "aaaa-1111",
      labelTitle: "TESTDRUG TABLET [MAKER A]",
      publishedDate: "2026-02-01",
      sections: [
        { title: "5.1 Risk Alpha", text: "Monitor hepatic enzymes carefully in all adult patients taking testdrug tablets." },
        { title: "4 CONTRAINDICATIONS", text: "Contraindicated in patients with severe hypersensitivity to testdrug." },
      ],
      source: { sourceName: "DailyMed", sourceUrl: "https://dailymed.nlm.nih.gov/dailymed/drugInfo.cfm?setid=aaaa-1111" },
    },
  ];
  const origFind = DailyMedEvidenceModel.find;
  try {
    let returnReversed = false;
    (DailyMedEvidenceModel as unknown as { find: () => unknown }).find = () => ({
      select: () => ({
        lean: async () => (returnReversed ? [...mockDocs].reverse() : [...mockDocs]),
      }),
    });
    const ing = [{ rxNormCui: "999001", ingredientName: "testdrug", canonicalResolved: true }];
    const rFwd = await extractDailyMedEvidenceForIngredients(ing, {
      stageOverride: "stage3_canonical_rxcui",
      bypassCache: true,
      selectedRoute: "Oral",
      selectedDosageForm: "Tablet",
    });
    returnReversed = true;
    const rRev = await extractDailyMedEvidenceForIngredients(ing, {
      stageOverride: "stage3_canonical_rxcui",
      bypassCache: true,
      selectedRoute: "Oral",
      selectedDosageForm: "Tablet",
    });
    assert.deepEqual(rFwd, rRev, "Output must be identical regardless of MongoDB return order");
    assert.equal(rFwd.contraindications.length, 1);
    assert.equal(rFwd.precautions[0].setId, "aaaa-1111", "Lower setId must win deterministically");
    assert.equal(rFwd.precautions[0].evidenceScope, "formulation_specific");
  } finally {
    (DailyMedEvidenceModel as unknown as { find: typeof origFind }).find = origFind;
    clearDrugInfoDailyMedCache();
  }
  console.log("  ✓ Deterministic setId ordering verified");

  // 4. Live read-only MongoDB + Express HTTP checks (strictly zero DB writes!)
  if (!process.env.MONGODB_URI) {
    console.log("\n[SKIP] MONGODB_URI not set; skipping live read-only Atlas/HTTP checks.");
    return;
  }

  process.env.DRUG_CLASSIFICATIONS_COLLECTION = "drugclassifications";
  await mongoose.connect(process.env.MONGODB_URI, {
    autoIndex: false,
    autoCreate: false,
    readPreference: "secondaryPreferred",
  });
  const db = mongoose.connection.db!;
  const dmCountBefore = await db.collection("dailymedevidence").countDocuments();

  const app = express();
  app.use("/api/drugs", drugRouter);
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  const { port } = server.address() as { port: number };
  const baseUrl = `http://127.0.0.1:${port}`;

  async function getJson(route: string) {
    const res = await fetch(`${baseUrl}${route}`);
    assert.equal(res.status, 200, `Expected HTTP 200 for ${route}, got ${res.status}`);
    return (await res.json()) as Record<string, unknown>;
  }

  try {
    // 5. Simvastatin determinism & contraindications & single-ingredient priority
    console.log("\n[4/7] Verifying Simvastatin determinism, contraindications, and scope...");
    clearDrugInfoDailyMedCache();
    const simApi = await getJson("/api/drugs/312961?namespace=rxcui");
    const simDirect = await extractDailyMedEvidenceForIngredients(
      [{ rxNormCui: "36567", ingredientName: "simvastatin", canonicalResolved: true }],
      {
        stageOverride: "stage3_canonical_rxcui",
        bypassCache: true,
        selectedRoute: "Oral",
        selectedDosageForm: "Tablet",
        selectedIngredientCount: 1,
      },
    );
    const simApiPrec = simApi.precautions as Array<Record<string, unknown>>;
    const simApiContra = simApi.contraindications as Array<Record<string, unknown>>;
    const simApiSe = simApi.sideEffects as Array<Record<string, unknown>>;
    assert.equal(simApiPrec.length, simDirect.precautions.length, "Simvastatin precaution count must be 100% deterministic");
    assert.equal(simApiContra.length, simDirect.contraindications.length);
    assert.equal(simApiSe.length, simDirect.sideEffects.length);
    assert.ok(simApiContra.length > 0, "Simvastatin must expose Section 4 contraindications");
    assert.equal(simApi.strength, "20 MG", "Strength must remain preserved");
    assert.equal(simApi.dosageForm, "Tablet", "Dosage form must remain preserved");
    assert.equal(simApi.route, "Oral", "Route must remain preserved");
    assert.equal(simApi.rxNormCui, "312961", "RxCUI must remain preserved");
    assert.equal(simApiPrec[0].evidenceScope, "formulation_specific");
    assert.equal(simApiPrec[0].isCombinationLabel, false, "Single-ingredient Simvastatin labels must rank ahead of Ezetimibe/Simvastatin");
    console.log(`  ✓ Simvastatin 312961: prec=${simApiPrec.length} (exact parity), se=${simApiSe.length}, contra=${simApiContra.length}`);

    // 6. Cross-formulation isolation (Amiodarone, Betamethasone, Aspirin, Verapamil, Furosemide, Vitamin B12)
    console.log("\n[5/7] Verifying cross-formulation isolation & newly recovered sections...");
    // Amiodarone Oral Tablet (833528) vs Injectable (833532)
    const amioOral = await getJson("/api/drugs/833528?namespace=rxcui");
    const amioOralPrec = amioOral.precautions as Array<{ title: string; labelRoute?: string; setId?: string }>;
    assert.ok(amioOralPrec.some((p) => /5\.1 Persistence of Adverse Effects/i.test(p.title)), "Amiodarone must recover 5.1 Persistence of Adverse Effects");
    assert.ok(amioOralPrec.every((p) => p.labelRoute !== "injectable"), "Oral Amiodarone must exclude injectable NEXTERONE label");
    assert.ok(((amioOral.dailyMedMatchSummary as { excludedIncompatibleLabelCount: number }).excludedIncompatibleLabelCount) >= 1);

    const amioInj = await getJson("/api/drugs/833532?namespace=rxcui");
    const amioInjPrec = amioInj.precautions as Array<{ title: string; labelRoute?: string; setId?: string }>;
    assert.ok(amioInjPrec.length > 0, "Injectable Amiodarone must retain NEXTERONE");
    assert.ok(amioInjPrec.every((p) => p.labelRoute === "injectable"), "Injectable Amiodarone must NOT mix Oral tablet labels");
    assert.ok(((amioInj.dailyMedMatchSummary as { excludedIncompatibleLabelCount: number }).excludedIncompatibleLabelCount) >= 7);

    // Betamethasone Topical (197408) recovers 5.3 Ophthalmic Adverse Reactions + PRECAUTIONS
    const betaTop = await getJson("/api/drugs/197408?namespace=rxcui");
    const betaTopPrec = betaTop.precautions as Array<{ title: string; labelRoute?: string }>;
    assert.ok(betaTopPrec.some((p) => /5\.3 Ophthalmic Adverse Reactions/i.test(p.title)), "Betamethasone topical must recover 5.3 Ophthalmic Adverse Reactions");
    assert.ok(betaTopPrec.some((p) => /^precautions?$/i.test(p.title.trim())), "Betamethasone topical must recover legacy PRECAUTIONS");
    assert.ok((betaTop.contraindications as unknown[]).length > 0, "Betamethasone topical must expose contraindications");

    // Betamethasone Injectable (578803) cache-only must exclude all 8 Topical labels
    const betaInjCacheOnly = await extractDailyMedEvidenceForIngredients(
      [{ rxNormCui: "1514", ingredientName: "betamethasone", canonicalResolved: true }],
      {
        stageOverride: "stage3_canonical_rxcui",
        bypassCache: true,
        selectedRoute: "Injectable",
        selectedDosageForm: "Injection",
        allowLiveDailyMedFallback: false,
      },
    );
    assert.equal(betaInjCacheOnly.precautions.length, 0, "Injectable Betamethasone must NOT receive topical Betamethasone cache labels");
    assert.equal(betaInjCacheOnly.sideEffects.length, 0);
    assert.equal(betaInjCacheOnly.contraindications.length, 0);
    assert.equal(betaInjCacheOnly.dailyMedMatchSummary.excludedIncompatibleLabelCount, 8);

    // Aspirin Oral (212033) recovers OTC warning headings
    const aspOral = await getJson("/api/drugs/212033?namespace=rxcui");
    const aspPrec = aspOral.precautions as Array<{ title: string }>;
    assert.ok(
      aspPrec.some((p) => /liver warning|stomach bleeding warning|overdose warning/i.test(p.title)),
      "Aspirin oral must recover OTC warning headings",
    );

    // Aspirin Rectal Suppository (search or direct via service) excludes Oral labels
    const aspRectalCache = await extractDailyMedEvidenceForIngredients(
      [{ rxNormCui: "1191", ingredientName: "aspirin", canonicalResolved: true }],
      {
        stageOverride: "stage3_canonical_rxcui",
        bypassCache: true,
        selectedRoute: "Rectal",
        selectedDosageForm: "Suppository",
        allowLiveDailyMedFallback: false,
      },
    );
    assert.equal(aspRectalCache.precautions.length, 0, "Rectal Aspirin must NOT receive oral Aspirin labels");
    assert.equal(aspRectalCache.dailyMedMatchSummary.excludedIncompatibleLabelCount, 16);

    // Verapamil Oral vs Injectable
    const verapOral = await extractDailyMedEvidenceForIngredients(
      [{ rxNormCui: "11170", ingredientName: "verapamil", canonicalResolved: true }],
      { stageOverride: "stage3_canonical_rxcui", bypassCache: true, selectedRoute: "Oral", selectedDosageForm: "Tablet" },
    );
    assert.ok(verapOral.contraindications.length > 0);
    assert.equal(verapOral.dailyMedMatchSummary.excludedIncompatibleLabelCount, 6, "Oral Verapamil must exclude 6 Injectable labels");

    const verapInj = await extractDailyMedEvidenceForIngredients(
      [{ rxNormCui: "11170", ingredientName: "verapamil", canonicalResolved: true }],
      { stageOverride: "stage3_canonical_rxcui", bypassCache: true, selectedRoute: "Injectable", selectedDosageForm: "Injection" },
    );
    assert.ok(verapInj.precautions.some((p) => /^precautions?$/i.test(p.title.trim())), "Injectable Verapamil must recover PRECAUTIONS");
    assert.equal(verapInj.dailyMedMatchSummary.excludedIncompatibleLabelCount, 2, "Injectable Verapamil must exclude 2 Oral labels");

    // Furosemide Oral recovers PRECAUTIONS and excludes 4 Injectable labels (incl. FUROSCIX)
    const furoOral = await extractDailyMedEvidenceForIngredients(
      [{ rxNormCui: "4603", ingredientName: "furosemide", canonicalResolved: true }],
      { stageOverride: "stage3_canonical_rxcui", bypassCache: true, selectedRoute: "Oral", selectedDosageForm: "Tablet" },
    );
    assert.ok(furoOral.precautions.some((p) => /^precautions?$/i.test(p.title.trim())), "Oral Furosemide must recover PRECAUTIONS");
    assert.ok(furoOral.contraindications.length > 0);
    assert.equal(furoOral.dailyMedMatchSummary.excludedIncompatibleLabelCount, 4);

    // Vitamin B12 Oral recovers Precautions: while Nasal excludes Oral labels
    const b12Oral = await extractDailyMedEvidenceForIngredients(
      [{ rxNormCui: "11248", ingredientName: "vitamin B12", canonicalResolved: true }],
      { stageOverride: "stage3_canonical_rxcui", bypassCache: true, selectedRoute: "Oral", selectedDosageForm: "Tablet" },
    );
    assert.ok(b12Oral.precautions.some((p) => /^precautions?:?$/i.test(p.title.trim())), "Oral B12 must recover Precautions:");

    const b12Nasal = await extractDailyMedEvidenceForIngredients(
      [{ rxNormCui: "11248", ingredientName: "vitamin B12", canonicalResolved: true }],
      { stageOverride: "stage3_canonical_rxcui", bypassCache: true, selectedRoute: "Nasal", selectedDosageForm: "Nasal spray", allowLiveDailyMedFallback: false },
    );
    assert.equal(b12Nasal.precautions.length, 0);
    assert.equal(b12Nasal.dailyMedMatchSummary.excludedIncompatibleLabelCount, 7);

    console.log("  ✓ Cross-formulation isolation & 5.1/5.3/PRECAUTIONS/OTC warnings verified");

    // 7. Live read-only DailyMed fallback verification for Morphine and Advil/Ibuprofen
    console.log("\n[6/7] Verifying live read-only DailyMed retrieval for Morphine & Advil/Ibuprofen...");
    clearLiveDailyMedCache();

    // Find an oral Morphine SCD
    const morphineDoc = await db.collection("drugs").findOne({
      genericName: { $regex: "^morphine", $options: "i" },
      route: "Oral",
      dosageForm: "Tablet",
    });
    assert.ok(morphineDoc, "Oral Morphine tablet must exist in drugs");
    const morphineApi = await getJson(`/api/drugs/${morphineDoc.rxNormCui}?namespace=rxcui`);
    assert.equal(morphineApi.displayName, morphineDoc.displayName, "Display name must match DB record");
    assert.equal(morphineApi.strength, morphineDoc.strength, "Strength must match DB record");
    assert.equal(morphineApi.dosageForm, morphineDoc.dosageForm, "Dosage form must match DB record");
    assert.equal(morphineApi.route, morphineDoc.route, "Route must match DB record");
    assert.equal(morphineApi.rxNormCui, morphineDoc.rxNormCui, "RxCUI must match DB record");
    const morphSummary = morphineApi.dailyMedMatchSummary as { matchedLabelCount: number; retrievalSources: string[] };
    console.log(
      `  Morphine (${morphineDoc.rxNormCui} "${morphineDoc.displayName}"): labels=${morphSummary.matchedLabelCount}, sources=${morphSummary.retrievalSources.join(",")}, se=${(morphineApi.sideEffects as unknown[]).length}, prec=${(morphineApi.precautions as unknown[]).length}, contra=${(morphineApi.contraindications as unknown[]).length}`,
    );

    // Verify Advil (731535, Ibuprofen 100mg oral tablet SBD)
    const advilApi = await getJson("/api/drugs/731535?namespace=rxcui");
    assert.equal(advilApi.strength, "100 MG", "Advil strength must stay preserved");
    assert.equal(advilApi.dosageForm, "Tablet", "Advil dosage form must stay preserved");
    assert.equal(advilApi.route, "Oral", "Advil route must stay preserved");
    assert.equal(advilApi.rxNormCui, "731535", "Advil RxCUI must stay preserved");
    assert.equal((advilApi.classifications as unknown[]).length, 7, "Advil clean classifications must stay intact");
    const advilSummary = advilApi.dailyMedMatchSummary as { matchedLabelCount: number; retrievalSources: string[] };
    console.log(
      `  Advil/Ibuprofen (731535): labels=${advilSummary.matchedLabelCount}, sources=${advilSummary.retrievalSources.join(",")}, cls=${(advilApi.classifications as unknown[]).length}, se=${(advilApi.sideEffects as unknown[]).length}, prec=${(advilApi.precautions as unknown[]).length}, contra=${(advilApi.contraindications as unknown[]).length}`,
    );

    // Verify zero MongoDB writes!
    console.log("\n[7/7] Verifying zero MongoDB writes...");
    const dmCountAfter = await db.collection("dailymedevidence").countDocuments();
    assert.equal(dmCountAfter, dmCountBefore, `dailymedevidence count must remain ${dmCountBefore}, got ${dmCountAfter}`);
    console.log(`  ✓ Zero MongoDB writes confirmed (dailymedevidence=${dmCountAfter})`);
  } finally {
    server.close();
    await mongoose.disconnect();
    clearDrugInfoDailyMedCache();
    clearLiveDailyMedCache();
  }

  console.log("\nALL DRUG INFO AUDIT FIXES TESTS PASSED!");
}

main().catch((err) => {
  console.error("TEST FAILED:", err);
  process.exit(1);
});
