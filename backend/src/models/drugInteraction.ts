import { Schema, model } from "mongoose";

export type DrugInteraction = {
  firstRxNormCui: string;
  secondRxNormCui: string;

  conditionMeddraId: string;
  conditionName: string;

  severity: "minor" | "moderate" | "major" | "unknown";

  description: string;
  management?: string;
  mechanism?: string;
  evidenceLevel?: string;

  a: number;
  b: number;
  c: number;
  d: number;
  prr: number;
  prrError: number;
  meanReportingFrequency: number;

  sourceName: string;
  sourceVersion: string;
  references: string[];

  isActive: boolean;
};

const drugInteractionSchema = new Schema<DrugInteraction>(
  {
    firstRxNormCui: { type: String, required: true, index: true },
    secondRxNormCui: { type: String, required: true, index: true },

    conditionMeddraId: { type: String, required: true, index: true },
    conditionName: { type: String, required: true, trim: true },

    severity: {
      type: String,
      enum: ["minor", "moderate", "major", "unknown"],
      required: true,
      default: "unknown",
    },

    description: { type: String, required: true, trim: true },
    management: { type: String, trim: true },
    mechanism: { type: String, trim: true },
    evidenceLevel: { type: String, trim: true },

    a: { type: Number, required: true },
    b: { type: Number, required: true },
    c: { type: Number, required: true },
    d: { type: Number, required: true },
    prr: { type: Number, required: true },
    prrError: { type: Number, required: true },
    meanReportingFrequency: { type: Number, required: true },

    sourceName: { type: String, required: true, trim: true },
    sourceVersion: { type: String, required: true, trim: true },
    references: { type: [String], default: [] },

    isActive: { type: Boolean, default: true, index: true },
  },
  { timestamps: true },
);

drugInteractionSchema.index(
  {
    firstRxNormCui: 1,
    secondRxNormCui: 1,
    conditionMeddraId: 1,
  },
  { unique: true },
);

export const DrugInteractionModel = model<DrugInteraction>(
  "DrugInteraction",
  drugInteractionSchema,
);