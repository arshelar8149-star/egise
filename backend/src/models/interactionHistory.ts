import { InferSchemaType, Schema, Types, model } from "mongoose";

const medicationItemSchema = new Schema(
  {
    rxNormCui: {
      type: String,
      required: true,
      trim: true,
    },
    rxAui: {
      type: String,
      trim: true,
    },
    canonicalRxNormCui: {
      type: String,
      trim: true,
    },
    identifierNamespace: {
      type: String,
      enum: ["rxcui", "rxaui", "unknown"],
      trim: true,
    },
    conceptType: {
      type: String,
      enum: ["SCD", "SBD"],
      trim: true,
    },
    selectedBrand: {
      type: String,
      trim: true,
    },
    brandNames: {
      type: [String],
      default: undefined,
    },
    sbdRxNormCui: {
      type: String,
      trim: true,
    },
    sbdRxAui: {
      type: String,
      trim: true,
    },
    scdRxNormCui: {
      type: String,
      trim: true,
    },
    name: {
      type: String,
      required: true,
      trim: true,
    },
    genericName: {
      type: String,
      trim: true,
    },
    dosageForm: {
      type: String,
      trim: true,
    },
  },
  { _id: false },
);

const severityCountsSchema = new Schema(
  {
    major: { type: Number, required: true, default: 0, min: 0 },
    moderate: { type: Number, required: true, default: 0, min: 0 },
    minor: { type: Number, required: true, default: 0, min: 0 },
    unknown: { type: Number, required: true, default: 0, min: 0 },
    none: { type: Number, required: true, default: 0, min: 0 },
  },
  { _id: false },
);

const summaryPairSchema = new Schema(
  {
    drugA: { type: String, required: true, trim: true },
    drugB: { type: String, required: true, trim: true },
    severity: { type: String, required: true, trim: true },
    mechanismSnippet: { type: String, trim: true },
  },
  { _id: false },
);

const interactionHistorySchema = new Schema(
  {
    userId: {
      type: Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true,
    },
    medications: {
      type: [medicationItemSchema],
      required: true,
      validate: {
        validator: (meds: unknown[]) => Array.isArray(meds) && meds.length >= 1,
        message: "At least one medication is required in the interaction check.",
      },
    },
    pairCount: {
      type: Number,
      required: true,
      min: 0,
    },
    highestSeverity: {
      type: String,
      required: true,
      enum: ["Major", "Moderate", "Minor", "None", "Unknown"],
    },
    severityCounts: {
      type: severityCountsSchema,
      required: true,
    },
    summaryPairs: {
      type: [summaryPairSchema],
      default: [],
    },
  },
  {
    timestamps: true,
    collection: "interactionhistories",
  },
);

interactionHistorySchema.index({ createdAt: -1 });
interactionHistorySchema.index({ userId: 1, createdAt: -1 });

export type InteractionHistoryDocument = InferSchemaType<
  typeof interactionHistorySchema
> & {
  _id: Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
};

export const InteractionHistoryModel = model<InteractionHistoryDocument>(
  "InteractionHistory",
  interactionHistorySchema,
  "interactionhistories",
);
