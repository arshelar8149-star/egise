import { Schema, model } from "mongoose";

const drugPairSummarySchema = new Schema(
  {
    firstRxNormCui: {
      type: String,
      required: true,
    },
    secondRxNormCui: {
      type: String,
      required: true,
    },
    eventCount: {
      type: Number,
      required: true,
    },
    conditionCount: {
      type: Number,
      required: true,
    },
    maxPrr: {
      type: Number,
      required: true,
    },
    maxReportingFrequency: {
      type: Number,
      required: true,
    },
    sourceName: {
      type: String,
      required: true,
      default: "TWOSIDES",
    },
    sourceVersion: {
      type: String,
      required: true,
      default: "nSIDES TWOSIDES",
    },
  },
  {
    timestamps: true,
  },
);

drugPairSummarySchema.index(
  {
    firstRxNormCui: 1,
    secondRxNormCui: 1,
  },
  {
    unique: true,
  },
);

export const DrugPairSummaryModel = model(
  "DrugPairSummary",
  drugPairSummarySchema,
  "drugpairsummaries",
);