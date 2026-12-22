import { Schema, model, type IndexDefinition, type IndexOptions } from "mongoose";

export const DRUG_INTERACTION_TABLE_STAGING_COLLECTION = "druginteractiontables_staging";

export type DrugInteractionTableStaging = {
  ingredientRxNormCui: string;
  ingredientName: string;
  partnerName: string;
  partnerNameNormalized: string;
  partnerDrugClass?: string;
  matchedDdinter: boolean;
  matchedDdinterPair?: boolean;
  sourceSection?: string;
  tableRef?: string;
  tableCaption?: string;
  columnHeaders: string[];
  effectOrImpact?: string;
  interventionOrRecommendation?: string;
  rawRowText: string;
  sourceName: "openFDA" | "DailyMed";
  sourceVersion: string;
  sourceUrl: string;
  setId: string;
  effectiveTime?: string;
  route?: string;
  licenseCategory: "us_public_domain" | "cc0_public_domain";
  retrievedAt: Date;
};

export const DRUG_INTERACTION_TABLE_INDEX_SPECS: Array<{
  keys: IndexDefinition;
  options: IndexOptions;
}> = [
  {
    keys: {
      ingredientRxNormCui: 1,
      partnerNameNormalized: 1,
      setId: 1,
      tableCaption: 1,
    },
    options: { name: "uniq_ing_partner_setid_caption", unique: true },
  },
  {
    keys: { ingredientRxNormCui: 1, partnerNameNormalized: 1 },
    options: { name: "ing_partner_lookup_idx" },
  },
];

const drugInteractionTableStagingSchema = new Schema<DrugInteractionTableStaging>(
  {
    ingredientRxNormCui: { type: String, required: true, trim: true },
    ingredientName: { type: String, required: true, trim: true },
    partnerName: { type: String, required: true, trim: true },
    partnerNameNormalized: { type: String, required: true, trim: true, lowercase: true },
    partnerDrugClass: { type: String, trim: true },
    matchedDdinter: { type: Boolean, required: true, default: false },
    matchedDdinterPair: { type: Boolean, default: false },
    sourceSection: { type: String, trim: true },
    tableRef: { type: String, trim: true },
    tableCaption: { type: String, trim: true },
    columnHeaders: { type: [String], default: [] },
    effectOrImpact: { type: String },
    interventionOrRecommendation: { type: String },
    rawRowText: { type: String, required: true },
    sourceName: { type: String, enum: ["openFDA", "DailyMed"], required: true },
    sourceVersion: { type: String, required: true, trim: true },
    sourceUrl: { type: String, required: true, trim: true },
    setId: { type: String, required: true, trim: true },
    effectiveTime: { type: String, trim: true },
    route: { type: String, trim: true },
    licenseCategory: {
      type: String,
      enum: ["us_public_domain", "cc0_public_domain"],
      required: true,
    },
    retrievedAt: { type: Date, required: true },
  },
  {
    timestamps: true,
    autoIndex: false,
    autoCreate: false,
  },
);

export const DrugInteractionTableStagingModel = model<DrugInteractionTableStaging>(
  "DrugInteractionTableStaging",
  drugInteractionTableStagingSchema,
  DRUG_INTERACTION_TABLE_STAGING_COLLECTION,
);
