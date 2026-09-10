import { InferSchemaType, Schema, model } from "mongoose";

const severitySchema = new Schema(
  {
    level: { type: String, trim: true },
    sourceTerminology: { type: String, trim: true },
    sourceValue: { type: String, trim: true },
  },
  { _id: false },
);

const evidenceSchema = new Schema(
  {
    evidenceType: { type: String, trim: true },
    evidenceLevel: { type: String, trim: true },
    sourceName: { type: String, required: true, trim: true },
    sourceIdentifier: { type: String, trim: true },
    sourceUrl: { type: String, trim: true },
    sourceVersion: { type: String, trim: true },
    publishedAt: { type: Date },
    retrievedAt: { type: Date, required: true },
  },
  { _id: false },
);

const sourceMetadataSchema = new Schema(
  {
    sourceName: { type: String, required: true, trim: true },
    sourceIdentifier: { type: String, trim: true },
    sourceUrl: { type: String, trim: true },
    sourceVersion: { type: String, trim: true },
    sourceLastUpdatedAt: { type: Date },
    retrievedAt: { type: Date, required: true },
  },
  { _id: false },
);

const drugInteractionSchema = new Schema(
  {
    drugAId: {
      type: Schema.Types.ObjectId,
      ref: "Drug",
      required: true,
      immutable: true,
    },
    drugBId: {
      type: Schema.Types.ObjectId,
      ref: "Drug",
      required: true,
      immutable: true,
    },
    drugPairKey: { type: String, required: true, immutable: true },
    severity: { type: severitySchema },
    evidence: { type: [evidenceSchema], default: [] },
    sourceMetadata: { type: [sourceMetadataSchema], default: [] },
    sourceLastUpdatedAt: { type: Date },
  },
  { timestamps: true },
);

drugInteractionSchema.pre("validate", function canonicalizeDrugPair(next) {
  const drugAId = this.drugAId?.toString();
  const drugBId = this.drugBId?.toString();

  if (!drugAId || !drugBId) {
    next();
    return;
  }

  if (drugAId === drugBId) {
    this.invalidate("drugBId", "A drug interaction must reference two different drugs.");
    next();
    return;
  }

  if (drugAId > drugBId) {
    [this.drugAId, this.drugBId] = [this.drugBId, this.drugAId];
  }

  this.drugPairKey = `${this.drugAId.toString()}:${this.drugBId.toString()}`;
  next();
});

drugInteractionSchema.index({ drugPairKey: 1 }, { unique: true });
drugInteractionSchema.index({ drugAId: 1 });
drugInteractionSchema.index({ drugBId: 1 });
drugInteractionSchema.index({ sourceLastUpdatedAt: 1 });

export type DrugInteraction = InferSchemaType<typeof drugInteractionSchema>;

export const DrugInteractionModel = model("DrugInteraction", drugInteractionSchema);
