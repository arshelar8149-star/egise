import { Schema, model } from "mongoose";

const dailyMedEvidenceSchema = new Schema(
  {
    ingredientRxNormCui: {
      type: String,
      required: true,
    },

    ingredientName: {
      type: String,
      required: true,
    },

    setId: {
      type: String,
      required: true,
    },

    labelTitle: {
      type: String,
      required: true,
    },

    publishedDate: {
      type: String,
    },

    sections: [
      {
        title: {
          type: String,
          required: true,
        },

        text: {
          type: String,
          required: true,
        },
      },
    ],

    source: {
      sourceName: {
        type: String,
        required: true,
        default: "DailyMed",
      },

      sourceUrl: {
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

dailyMedEvidenceSchema.index(
  {
    ingredientRxNormCui: 1,
    setId: 1,
  },
  {
    unique: true,
  },
);

export const DailyMedEvidenceModel = model(
  "DailyMedEvidence",
  dailyMedEvidenceSchema,
  "dailymedevidence",
);