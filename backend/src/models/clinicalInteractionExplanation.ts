import { Schema, model } from "mongoose";

const clinicalInteractionExplanationSchema = new Schema(
  {
    firstIngredientRxNormCui: {
      type: String,
      required: true,
    },

    secondIngredientRxNormCui: {
      type: String,
      required: true,
    },

    whatMayHappen: {
      type: String,
      required: true,
    },

    whyItMatters: {
      type: String,
      required: true,
    },

    whatToWatchFor: {
      type: [String],
      required: true,
      default: [],
    },

    recommendedAction: {
      type: String,
      required: true,
    },

    clinicalSource: {
      sourceName: {
        type: String,
        required: true,
      },

      sourceVersion: {
        type: String,
        required: true,
      },

      sourceUrl: {
        type: String,
        required: true,
      },

      sourceSection: {
        type: String,
        required: true,
      },

      retrievedAt: {
        type: Date,
        required: true,
      },
    },
  },
  {
    timestamps: true,
  },
);

clinicalInteractionExplanationSchema.index(
  {
    firstIngredientRxNormCui: 1,
    secondIngredientRxNormCui: 1,
    "clinicalSource.sourceName": 1,
    "clinicalSource.sourceVersion": 1,
  },
  {
    unique: true,
  },
);

export const ClinicalInteractionExplanationModel = model(
  "ClinicalInteractionExplanation",
  clinicalInteractionExplanationSchema,
  "clinicalinteractionexplanations",
);