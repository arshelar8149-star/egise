import "dotenv/config";
import mongoose from "mongoose";
import { ClinicalInteractionExplanationModel } from "../models/clinicalInteractionExplanation.js";

const mongoUri = process.env.MONGODB_URI;

if (!mongoUri) {
  throw new Error("MONGODB_URI is required.");
}

async function seedClinicalExplanation(): Promise<void> {
  await mongoose.connect(mongoUri!);

  await ClinicalInteractionExplanationModel.findOneAndUpdate(
    {
      firstIngredientRxNormCui: "1191",
      secondIngredientRxNormCui: "136411",
      "clinicalSource.sourceName": "DailyMed",
      "clinicalSource.sourceVersion": "SPL 20230517",
    },
    {
      firstIngredientRxNormCui: "1191",
      secondIngredientRxNormCui: "136411",

      whatMayHappen:
        "The reviewed sildenafil labeling does not establish a bleeding-time interaction with aspirin. In human data, sildenafil had no effect on bleeding time when taken alone or with aspirin.",

      whyItMatters:
        "TWOSIDES pharmacovigilance evidence should not by itself be interpreted as proof of a causal clinical interaction. The reviewed sildenafil labeling specifically reports no effect on bleeding time when sildenafil is taken with aspirin.",

      whatToWatchFor: [
        "The reviewed sildenafil labeling does not provide an aspirin-specific monitoring recommendation.",
      ],

      recommendedAction:
        "Do not interpret the TWOSIDES signal as a confirmed causal interaction based on this labeling alone. Use current prescribing information and patient-specific clinical assessment when evaluating the combination.",

      clinicalSource: {
        sourceName: "DailyMed",
        sourceVersion: "SPL 20230517",
        sourceUrl:
          "https://dailymed.nlm.nih.gov/dailymed/drugInfo.cfm?setid=2916e6c4-bc68-c4d6-e063-6394a90aba79",
        sourceSection: "5.8 Effects on Bleeding",
        retrievedAt: new Date(),
      },
    },
    {
      upsert: true,
      new: true,
    },
  );

  console.info("Clinical explanation seeded successfully.");

  await mongoose.disconnect();
}

seedClinicalExplanation().catch(async (error) => {
  console.error("Failed to seed clinical explanation:", error);
  await mongoose.disconnect();
  process.exit(1);
});