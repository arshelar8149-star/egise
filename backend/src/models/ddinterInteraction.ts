import { Schema, model } from "mongoose";

export type DDInterInteraction = {
  ddinterIdA: string;
  drugA: string;
  drugANormalized?: string;

  ddinterIdB: string;
  drugB: string;
  drugBNormalized?: string;

  level: "Minor" | "Moderate" | "Major" | "Unknown";

  firstDrugRxNormCui?: string;
  secondDrugRxNormCui?: string;

  sourceName: string;
  sourceVersion: string;

  isActive: boolean;
};

const ddinterInteractionSchema = new Schema<DDInterInteraction>(
  {
    ddinterIdA: {
      type: String,
      required: true,
      trim: true,
      index: true,
    },

    drugA: {
      type: String,
      required: true,
      trim: true,
      index: true,
    },

    drugANormalized: {
      type: String,
      trim: true,
      lowercase: true,
    },

    ddinterIdB: {
      type: String,
      required: true,
      trim: true,
      index: true,
    },

    drugB: {
      type: String,
      required: true,
      trim: true,
      index: true,
    },

    drugBNormalized: {
      type: String,
      trim: true,
      lowercase: true,
    },

    level: {
      type: String,
      enum: ["Minor", "Moderate", "Major", "Unknown"],
      required: true,
      default: "Unknown",
    },

    firstDrugRxNormCui: {
      type: String,
      trim: true,
      index: true,
    },

    secondDrugRxNormCui: {
      type: String,
      trim: true,
      index: true,
    },

    sourceName: {
      type: String,
      required: true,
      trim: true,
    },

    sourceVersion: {
      type: String,
      required: true,
      trim: true,
    },

    isActive: {
      type: Boolean,
      default: true,
      index: true,
    },
  },
  { timestamps: true },
);

ddinterInteractionSchema.index(
  {
    ddinterIdA: 1,
    ddinterIdB: 1,
  },
  { unique: true },
);

ddinterInteractionSchema.index({
  isActive: 1,
  drugANormalized: 1,
  drugBNormalized: 1,
});

ddinterInteractionSchema.index({
  isActive: 1,
  drugBNormalized: 1,
});

export const DDInterInteractionModel =
  model<DDInterInteraction>(
    "DDInterInteraction",
    ddinterInteractionSchema,
  );