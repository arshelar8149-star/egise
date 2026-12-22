import "dotenv/config";
import http from "node:http";
import mongoose from "mongoose";
import express from "express";
import { connectToDatabase } from "../database.js";
import { DrugModel } from "../models/drug.js";
import drugRouter from "../routes/drugRoutes.js";
import { parseRxNormConcept } from "../utils/rxNormParser.js";

async function testDosageFormVisualization() {
  console.log("================================================================");
  console.log("EGISE — DOSAGE FORM VISUALIZATION VERIFICATION");
  console.log("================================================================\n");

  await connectToDatabase();

  try {
    /*
     * 1. Test Simvastatin 40 MG Oral Tablet (Stage 3 canonical RxCUI 198211; legacy RxAUI 12323821)
     */
    const simva = await DrugModel.findOne({
      $or: [{ rxNormCui: "198211" }, { rxAui: "12323821" }],
    }).lean();
    console.log("1. Simvastatin (canonical CUI 198211 / legacy RxAUI 12323821):");
    if (!simva) {
      throw new Error("Simvastatin not found in database.");
    }
    const simvaParsed = parseRxNormConcept(simva.displayName);
    console.log("   Display Name:     ", simva.displayName);
    console.log("   RxNorm CUI:       ", simva.rxNormCui);
    console.log("   Clean Drug Name:  ", simvaParsed.cleanDrugName);
    console.log("   Dosage Form:      ", simva.dosageForm || simvaParsed.dosageForm);
    console.log("   Category:         ", simvaParsed.dosageFormCategory);
    console.log("   Route:            ", simva.route || simvaParsed.route);
    console.log("   Strength:         ", simva.strength || simvaParsed.strength);

    if (
      (simva.dosageForm || simvaParsed.dosageForm) !== "Tablet" ||
      (simva.route || simvaParsed.route) !== "Oral" ||
      (simva.strength || simvaParsed.strength) !== "40 MG"
    ) {
      throw new Error("Simvastatin dosage form/route/strength verification failed!");
    }
    console.log("   -> PASS: Simvastatin = Tablet, Oral, 40 MG\n");

    /*
     * 2. Test Amiodarone hydrochloride 200 MG Oral Tablet (Stage 3 canonical RxCUI 833528; legacy RxAUI 12342459)
     */
    const amio = await DrugModel.findOne({
      $or: [{ rxNormCui: "833528" }, { rxAui: "12342459" }],
    }).lean();
    console.log("2. Amiodarone (canonical CUI 833528 / legacy RxAUI 12342459):");
    if (!amio) {
      throw new Error("Amiodarone not found in database.");
    }
    const amioParsed = parseRxNormConcept(amio.displayName);
    console.log("   Display Name:     ", amio.displayName);
    console.log("   RxNorm CUI:       ", amio.rxNormCui);
    console.log("   Clean Drug Name:  ", amioParsed.cleanDrugName);
    console.log("   Dosage Form:      ", amio.dosageForm || amioParsed.dosageForm);
    console.log("   Category:         ", amioParsed.dosageFormCategory);
    console.log("   Route:            ", amio.route || amioParsed.route);
    console.log("   Strength:         ", amio.strength || amioParsed.strength);

    if (
      (amio.dosageForm || amioParsed.dosageForm) !== "Tablet" ||
      (amio.route || amioParsed.route) !== "Oral" ||
      (amio.strength || amioParsed.strength) !== "200 MG"
    ) {
      throw new Error("Amiodarone dosage form/route/strength verification failed!");
    }
    console.log("   -> PASS: Amiodarone = Tablet, Oral, 200 MG\n");

  /*
   * 3. Test Capsule from actual imported database records
   */
  const capsuleDrug = await DrugModel.findOne({
    displayName: /Oral Capsule/i,
  }).lean();
  console.log("3. Real Capsule Drug from MongoDB:");
  if (capsuleDrug) {
    const capsParsed = parseRxNormConcept(capsuleDrug.displayName);
    console.log("   Display Name:     ", capsuleDrug.displayName);
    console.log("   Dosage Form:      ", capsuleDrug.dosageForm || capsParsed.dosageForm);
    console.log("   Category:         ", capsParsed.dosageFormCategory);
    console.log("   Route:            ", capsuleDrug.route || capsParsed.route);
    console.log("   Strength:         ", capsuleDrug.strength || capsParsed.strength);
    if (capsParsed.dosageFormCategory !== "Capsule") {
      throw new Error("Capsule category mapping failed!");
    }
    console.log("   -> PASS: Real Capsule mapped to Capsule category\n");
  } else {
    console.log("   No capsule drug found in database.\n");
  }

  /*
   * 4. Test Injection from actual imported database records
   */
  const injectionDrug = await DrugModel.findOne({
    displayName: /Injection/i,
  }).lean();
  console.log("4. Real Injection Drug from MongoDB:");
  if (injectionDrug) {
    const injParsed = parseRxNormConcept(injectionDrug.displayName);
    console.log("   Display Name:     ", injectionDrug.displayName);
    console.log("   Dosage Form:      ", injectionDrug.dosageForm || injParsed.dosageForm);
    console.log("   Category:         ", injParsed.dosageFormCategory);
    console.log("   Route:            ", injectionDrug.route || injParsed.route);
    console.log("   Strength:         ", injectionDrug.strength || injParsed.strength);
    if (injParsed.dosageFormCategory !== "Injection") {
      throw new Error("Injection category mapping failed!");
    }
    console.log("   -> PASS: Real Injection mapped to Injection category\n");
  } else {
    console.log("   No injection drug found in database.\n");
  }

  /*
   * 5. Test Topical Cream from actual imported database records
   */
  const creamDrug = await DrugModel.findOne({
    displayName: /Topical Cream/i,
  }).lean();
  console.log("5. Real Topical Cream Drug from MongoDB:");
  if (creamDrug) {
    const creamParsed = parseRxNormConcept(creamDrug.displayName);
    console.log("   Display Name:     ", creamDrug.displayName);
    console.log("   Dosage Form:      ", creamDrug.dosageForm || creamParsed.dosageForm);
    console.log("   Category:         ", creamParsed.dosageFormCategory);
    console.log("   Route:            ", creamDrug.route || creamParsed.route);
    console.log("   Strength:         ", creamDrug.strength || creamParsed.strength);
    if (creamParsed.dosageFormCategory !== "Cream" || creamParsed.route !== "Topical") {
      throw new Error("Cream category/route mapping failed!");
    }
    console.log("   -> PASS: Real Cream mapped to Cream category, Topical route\n");
  }

  /*
   * 6. Test Safe Fallback for Missing/Unknown Dosage Form
   */
  console.log("6. Safe Fallback Handling for Missing/Unknown Concept:");
  const emptyParsed = parseRxNormConcept("Experimental Substance XYZ");
  console.log("   Input: 'Experimental Substance XYZ'");
  console.log("   Dosage Form:      ", emptyParsed.dosageForm ?? "undefined");
  console.log("   Category:         ", emptyParsed.dosageFormCategory ?? "undefined");
  console.log("   Route:            ", emptyParsed.route ?? "undefined");
  console.log("   Strength:         ", emptyParsed.strength ?? "undefined");
  if (
    emptyParsed.dosageForm !== undefined ||
    emptyParsed.route !== undefined ||
    emptyParsed.strength !== undefined
  ) {
    throw new Error("Missing dosage form was incorrectly guessed!");
  }
  console.log("   -> PASS: Unknown/missing form returns undefined (no guessing/hallucination)\n");

  /*
   * 7. Live HTTP API Test for GET /api/drugs/search and GET /api/drugs/:cui
   */
  console.log("7. Live HTTP API Endpoints Test:");
  const app = express();
  app.use(express.json());
  app.use("/api/drugs", drugRouter);

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, resolve));
  const address = server.address();
  const port = typeof address === "object" && address ? address.port : 0;
  console.log(`   Test server listening on port ${port}`);

  try {
    // A. Search test
    const searchRes = await fetch(`http://127.0.0.1:${port}/api/drugs/search?q=simvastatin`);
    if (!searchRes.ok) {
      throw new Error(`Search request failed with status ${searchRes.status}`);
    }
    const searchData = (await searchRes.json()) as Array<{
      displayName: string;
      rxNormCui: string;
      dosageForm?: string;
      dosageFormCategory?: string;
      route?: string;
      strength?: string;
    }>;

    console.log(`   Search API returned ${searchData.length} medications for 'simvastatin'`);
    const simvaSearchItem = searchData.find((d) => d.rxNormCui === simva.rxNormCui);
    if (!simvaSearchItem) {
      throw new Error(`Simvastatin ${simva.rxNormCui} not found in search results!`);
    }
    console.log(`   Search Item for ${simva.rxNormCui}:`, {
      displayName: simvaSearchItem.displayName,
      dosageForm: simvaSearchItem.dosageForm,
      dosageFormCategory: simvaSearchItem.dosageFormCategory,
      route: simvaSearchItem.route,
      strength: simvaSearchItem.strength,
    });
    if (
      simvaSearchItem.dosageForm !== "Tablet" ||
      simvaSearchItem.route !== "Oral" ||
      simvaSearchItem.strength !== "40 MG"
    ) {
      throw new Error("Search API did not return correct dosageForm, route, and strength!");
    }
    console.log("   -> PASS: Search API returns dosageForm, route, and strength");

    if (!simva.rxNormCui) {
      throw new Error("Simvastatin record is missing rxNormCui.");
    }
    const simvaCui = simva.rxNormCui;

    // B. Details lookup test
    const detailsRes = await fetch(`http://127.0.0.1:${port}/api/drugs/${encodeURIComponent(simvaCui)}`);
    if (!detailsRes.ok) {
      throw new Error(`Details request failed with status ${detailsRes.status}`);
    }
    const detailsData = (await detailsRes.json()) as {
      displayName: string;
      rxNormCui: string;
      dosageForm?: string;
      dosageFormCategory?: string;
      route?: string;
      strength?: string;
    };
    console.log(`   Details API for ${simva.rxNormCui}:`, {
      displayName: detailsData.displayName,
      dosageForm: detailsData.dosageForm,
      dosageFormCategory: detailsData.dosageFormCategory,
      route: detailsData.route,
      strength: detailsData.strength,
    });
    if (
      detailsData.dosageForm !== "Tablet" ||
      detailsData.route !== "Oral" ||
      detailsData.strength !== "40 MG"
    ) {
      throw new Error("Details API did not return correct dosageForm, route, and strength!");
    }
    console.log("   -> PASS: Details API returns dosageForm, route, and strength");
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }

  console.log("\n================================================================");
  console.log("ALL DOSAGE FORM TESTS PASSED SUCCESSFULLY!");
  console.log("================================================================");
  } finally {
    if (mongoose.connection.readyState !== 0) {
      await mongoose.disconnect();
    }
  }
}

testDosageFormVisualization().catch((err) => {
  console.error("Test failed:", err);
  process.exitCode = 1;
});
