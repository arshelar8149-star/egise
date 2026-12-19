import { InferSchemaType, Schema, model } from "mongoose";

const sourceIdentifierSchema = new Schema(
  {
    sourceName: { type: String, required: true, trim: true },
    identifier: { type: String, required: true, trim: true },
    sourceVersion: { type: String, trim: true },
    sourceUrl: { type: String, trim: true },
  },
  { _id: false },
);

const sourceMetadataSchema = new Schema(
  {
    sourceName: { type: String, required: true, trim: true },
    sourceVersion: { type: String, trim: true },
    retrievedAt: { type: Date, required: true },
    sourceLastUpdatedAt: { type: Date },
  },
  { _id: false },
);

const brandProductSchema = new Schema(
  {
    brandName: { type: String, required: true, trim: true },
    normalizedBrandName: {
      type: String,
      required: true,
      trim: true,
      lowercase: true,
    },
    sbdRxNormCui: { type: String, required: true, trim: true },
    sbdRxAui: { type: String, trim: true },
    displayName: { type: String, required: true, trim: true },
  },
  { _id: false },
);

const drugSchema = new Schema(
  {
    displayName: { type: String, required: true, trim: true },
    normalizedName: {
      type: String,
      required: true,
      trim: true,
      lowercase: true,
    },
    genericName: { type: String, trim: true },
    brandNames: { type: [String], default: [] },
    brandProducts: { type: [brandProductSchema], default: [] },
    synonyms: { type: [String], default: [] },
    rxNormCui: { type: String, trim: true },
    rxAui: { type: String, trim: true },
    dosageForm: { type: String, trim: true },
    route: { type: String, trim: true },
    strength: { type: String, trim: true },
    sourceIdentifiers: {
      type: [sourceIdentifierSchema],
      default: [],
    },
    sourceMetadata: {
      type: [sourceMetadataSchema],
      default: [],
    },
    classifications: {
      type: [
        new Schema(
          {
            className: { type: String, required: true, trim: true },
            system: { type: String, required: true, trim: true },
            code: { type: String, trim: true },
            sourceUrl: { type: String, trim: true },
          },
          { _id: false },
        ),
      ],
    },
    classification: {
      type: Schema.Types.Mixed,
    },
    isActive: { type: Boolean },
  },
  { timestamps: true },
);

drugSchema.index({ rxNormCui: 1 }, { unique: true, sparse: true });
drugSchema.index({ rxAui: 1 }, { sparse: true });
drugSchema.index({ normalizedName: 1 });
drugSchema.index({ brandNames: 1 });
drugSchema.index({ "brandProducts.normalizedBrandName": 1 });
drugSchema.index({ "brandProducts.sbdRxNormCui": 1 }, { sparse: true });
drugSchema.index({
  displayName: "text",
  genericName: "text",
  synonyms: "text",
});
drugSchema.index({
  "sourceIdentifiers.sourceName": 1,
  "sourceIdentifiers.identifier": 1,
});

export type Drug = InferSchemaType<typeof drugSchema>;

export const DrugModel = model("Drug", drugSchema);