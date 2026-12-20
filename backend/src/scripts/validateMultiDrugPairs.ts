import "dotenv/config";
import mongoose from "mongoose";
import express from "express";
import { DailyMedEvidenceModel } from "../models/dailyMedEvidence.js";
import { DDInterInteractionModel } from "../models/ddinterInteraction.js";
import { buildInteractionExplanation } from "../services/interactionExplanationService.js";
import interactionRouter from "../routes/interactionRoutes.js";

interface TestPairConfig {
  label: string;
  category: string;
  nameA: string;
  cuiA: string;
  doseCuiA: string;
  nameB: string;
  cuiB: string;
  doseCuiB: string;
}

const testPairs: TestPairConfig[] = [
  {
    label: "Simvastatin + Amiodarone",
    category: "Increased drug concentration / 20 mg dose restriction",
    nameA: "simvastatin",
    cuiA: "12250576",
    doseCuiA: "12323821",
    nameB: "amiodarone",
    cuiB: "12250428",
    doseCuiB: "12342459",
  },
  {
    label: "Simvastatin + Verapamil",
    category: "Increased drug concentration / 10 mg dose restriction",
    nameA: "simvastatin",
    cuiA: "12250576",
    doseCuiA: "12323821",
    nameB: "verapamil",
    cuiB: "12253982",
    doseCuiB: "12347465",
  },
  {
    label: "Simvastatin + Gemfibrozil",
    category: "Severe rhabdomyolysis / Absolute contraindication",
    nameA: "simvastatin",
    cuiA: "12250576",
    doseCuiA: "12323821",
    nameB: "gemfibrozil",
    cuiB: "12252132",
    doseCuiB: "12325587",
  },
  {
    label: "Simvastatin + Warfarin",
    category: "Bleeding risk / Coumarin anticoagulant INR prolongation",
    nameA: "simvastatin",
    cuiA: "12250576",
    doseCuiA: "12323821",
    nameB: "warfarin",
    cuiB: "12253984",
    doseCuiB: "12330755",
  },
  {
    label: "Simvastatin + Amlodipine",
    category: "Calcium channel blocker / 20 mg dose restriction",
    nameA: "simvastatin",
    cuiA: "12250576",
    doseCuiA: "12323821",
    nameB: "amlodipine",
    cuiB: "12253390",
    doseCuiB: "12324179",
  },
];

const questionMetadata = [
  { key: "isInteraction", num: "Q1", label: "Is there an interaction?" },
  { key: "severity", num: "Q2", label: "What is the severity?" },
  { key: "mainEffect", num: "Q3", label: "What is the main effect?" },
  { key: "whyItHappens", num: "Q4", label: "Why does it happen?" },
  { key: "symptomsAndEffects", num: "Q5", label: "What symptoms/effects can occur?" },
  { key: "onset", num: "Q6", label: "How quickly can it occur?" },
  { key: "interactionType", num: "Q7", label: "What type of interaction is it?" },
  { key: "drugLevelEffect", num: "Q8", label: "What happens to drug levels?" },
  { key: "monitoring", num: "Q9", label: "What should be monitored?" },
  { key: "whatToDo", num: "Q10", label: "What should the user do?" },
  { key: "warningSymptoms", num: "Q11", label: "Are there warning symptoms?" },
  { key: "patientFactors", num: "Q12", label: "Does the patient's situation matter?" },
] as const;

async function runValidation() {
  console.log("================================================================================");
  console.log("CLINICAL EVIDENCE-CATEGORY MULTI-DRUG-PAIR VALIDATION");
  console.log("================================================================================\n");

  await mongoose.connect(process.env.MONGODB_URI!, { autoIndex: false });

  // Phase 1: Direct Engine Evaluation on 5 clinical pairs
  console.log("--- PHASE 1: DIRECT ENGINE EVALUATION (buildInteractionExplanation) ---\n");

  for (const pair of testPairs) {
    console.log("--------------------------------------------------------------------------------");
    console.log(`PAIR: ${pair.label} [${pair.category}]`);
    console.log(`Ingredient CUIs: ${pair.nameA} (${pair.cuiA}) + ${pair.nameB} (${pair.cuiB})`);
    console.log(`Clinical Product CUIs: ${pair.nameA} (${pair.doseCuiA}) + ${pair.nameB} (${pair.doseCuiB})`);
    console.log("--------------------------------------------------------------------------------");

    const ddinter = await DDInterInteractionModel.findOne({
      $or: [
        { drugA: new RegExp(`^${pair.nameA}$`, "i"), drugB: new RegExp(`^${pair.nameB}$`, "i") },
        { drugA: new RegExp(`^${pair.nameB}$`, "i"), drugB: new RegExp(`^${pair.nameA}$`, "i") },
      ],
      isActive: true,
    }).lean();

    const dailyEvidence = await DailyMedEvidenceModel.find({
      ingredientRxNormCui: { $in: [pair.cuiA, pair.cuiB] },
    }).lean();

    const ingredientNames = new Map([
      [pair.cuiA, pair.nameA],
      [pair.cuiB, pair.nameB],
    ]);

    const explanation = buildInteractionExplanation(
      pair.cuiA,
      pair.cuiB,
      ddinter as any,
      dailyEvidence as any,
      ingredientNames,
    );

    console.log(`DDInter Record: ${ddinter ? `${ddinter.drugA} + ${ddinter.drugB} [Level: ${ddinter.level}]` : "None"}`);
    console.log(`DailyMed Labels Found: ${dailyEvidence.length}`);
    console.log("\nQ1–Q12 RESULTS:");

    for (const q of questionMetadata) {
      const item = (explanation.answers as any)[q.key];
      console.log(`\n  ${q.num}: ${q.label}`);
      console.log(`    Answer:   ${item.answer}`);
      console.log(`    Source:   ${item.evidenceSource ?? "None"}`);
      if (item.evidence && item.evidence.length > 0) {
        for (const e of item.evidence) {
          console.log(`    Citation: [${e.sourceName} | ${e.sourceVersion}] ${e.sourceSection}`);
        }
      }
    }
    console.log("\n");
  }

  // Phase 2: Live HTTP API Route Test (POST /api/interactions/check)
  console.log("================================================================================");
  console.log("--- PHASE 2: LIVE HTTP API INTEGRATION TEST (POST /api/interactions/check) ---");
  console.log("================================================================================\n");

  const app = express();
  app.use(express.json());
  app.use("/api/interactions", interactionRouter);

  const server = app.listen(0);
  const port = (server.address() as any).port;
  console.log(`Ephemeral test API server listening on port ${port}`);

  const apiPairsToTest = [
    { name: "Simvastatin 40mg + Amiodarone 200mg", cuis: ["12323821", "12342459"] },
    { name: "Simvastatin 40mg + Verapamil 100mg", cuis: ["12323821", "12347465"] },
    { name: "Simvastatin 40mg + Warfarin 1mg", cuis: ["12323821", "12330755"] },
  ];

  for (const testCase of apiPairsToTest) {
    console.log(`\nTesting API endpoint for: ${testCase.name}`);
    console.log(`Payload CUIs: ${JSON.stringify(testCase.cuis)}`);

    const response = await fetch(`http://localhost:${port}/api/interactions/check`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ rxNormCuis: testCase.cuis }),
    });

    console.log(`HTTP Status: ${response.status}`);
    const data = await response.json();
    console.log(`Checked Pairs count: ${data.checkedPairs}`);
    console.log(`Pair Results count: ${data.pairResults?.length}`);

    const firstPair = data.pairResults?.[0];
    if (firstPair) {
      const ingrA = firstPair.firstMedicationIngredients?.join(", ");
      const ingrB = firstPair.secondMedicationIngredients?.join(", ");
      console.log(`Pair: Ingr [${ingrA}] (Med CUI: ${firstPair.firstMedicationRxNormCui}) + Ingr [${ingrB}] (Med CUI: ${firstPair.secondMedicationRxNormCui})`);
      console.log(`DDInter Severity: ${firstPair.ddinterInteraction?.level ?? "None"}`);
      console.log(`Clinical Explanation attached: ${!!firstPair.clinicalExplanation}`);
      if (firstPair.clinicalExplanation) {
        console.log(`Q1 isInteraction: ${firstPair.clinicalExplanation.answers.isInteraction.answer}`);
        console.log(`Q2 severity:      ${firstPair.clinicalExplanation.answers.severity.answer}`);
        console.log(`Q3 mainEffect:    ${firstPair.clinicalExplanation.answers.mainEffect.answer}`);
        console.log(`Q4 whyItHappens:  ${firstPair.clinicalExplanation.answers.whyItHappens.answer}`);
        console.log(`Q7 type:          ${firstPair.clinicalExplanation.answers.interactionType.answer}`);
        console.log(`Q8 drugLevel:     ${firstPair.clinicalExplanation.answers.drugLevelEffect.answer}`);
        console.log(`Q9 monitoring:    ${firstPair.clinicalExplanation.answers.monitoring.answer}`);
        console.log(`Q10 whatToDo:     ${firstPair.clinicalExplanation.answers.whatToDo.answer}`);
        console.log(`Q11 warning:      ${firstPair.clinicalExplanation.answers.warningSymptoms.answer}`);
        console.log(`Q12 factors:      ${firstPair.clinicalExplanation.answers.patientFactors.answer}`);
      }
    } else {
      console.warn("No pair result returned!", data);
    }
  }

  server.close();
  await mongoose.disconnect();
  console.log("\nValidation run completed successfully.");
}

void runValidation();
