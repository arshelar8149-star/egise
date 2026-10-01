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

      answers: {
        isInteraction: {
          answer:
            "The reviewed sildenafil labeling does not establish a clinically confirmed interaction with aspirin.",
          evidenceSource: "DailyMed, Section 5.8 Effects on Bleeding",
        },

        severity: {
          answer:
            "Not established in the reviewed DailyMed labeling.",
          evidenceSource: "DailyMed, Section 5.8 Effects on Bleeding",
        },

        mainEffect: {
          answer:
            "The reviewed labeling reports no effect on bleeding time when sildenafil is taken alone or with aspirin.",
          evidenceSource: "DailyMed, Section 5.8 Effects on Bleeding",
        },

        whyItHappens: {
          answer:
            "Not established as a clinically significant interaction in the reviewed labeling.",
          evidenceSource: "DailyMed, Section 5.8 Effects on Bleeding",
        },

        symptomsAndEffects: {
          answer:
            "The reviewed labeling does not establish aspirin-specific interaction symptoms.",
          evidenceSource: "DailyMed, Section 5.8 Effects on Bleeding",
        },

        onset: {
          answer: "Not established in the reviewed evidence.",
          evidenceSource: "DailyMed, Section 5.8 Effects on Bleeding",
        },

        interactionType: {
          answer: "Not established in the reviewed evidence.",
          evidenceSource: "DailyMed, Section 5.8 Effects on Bleeding",
        },

        drugLevelEffect: {
          answer: "Not established in the reviewed evidence.",
          evidenceSource: "DailyMed, Section 5.8 Effects on Bleeding",
        },

        monitoring: {
          answer:
            "The reviewed sildenafil labeling does not provide an aspirin-specific monitoring recommendation.",
          evidenceSource: "DailyMed, Section 5.8 Effects on Bleeding",
        },

        whatToDo: {
          answer:
            "Use current prescribing information and patient-specific clinical assessment when evaluating the combination.",
          evidenceSource: "DailyMed, Section 5.8 Effects on Bleeding",
        },

        warningSymptoms: {
          answer:
            "Not established as aspirin-specific interaction warning symptoms in the reviewed evidence.",
          evidenceSource: "DailyMed, Section 5.8 Effects on Bleeding",
        },

        patientFactors: {
          answer: "Not established in the reviewed evidence.",
          evidenceSource: "DailyMed, Section 5.8 Effects on Bleeding",
        },
      },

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