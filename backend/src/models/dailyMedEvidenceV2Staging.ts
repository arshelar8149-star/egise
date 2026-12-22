import { Schema, model, type IndexDefinition, type IndexOptions } from "mongoose";

export const DAILYMED_EVIDENCE_V2_STAGING_COLLECTION = "dailymedevidence_v2_staging";

export const EVIDENCE_V2_ATTRIBUTION_OPENFDA =
  "Data provided by openFDA (U.S. Food and Drug Administration), released under CC0 1.0 Universal Public Domain Dedication.";
export const EVIDENCE_V2_ATTRIBUTION_DAILYMED =
  "Data provided by DailyMed, U.S. National Library of Medicine (NLM), National Institutes of Health.";

export type EvidenceV2SourceName = "openFDA" | "DailyMed";
export type EvidenceV2ProductType = "RX" | "OTC" | "OTHER";

export type DailyMedEvidenceV2Section = {
  title: string;
  sectionKey: string;
  text: string;
};

export type EvidenceV2IdentityMethod =
  | "rxcui_bridge"
  | "substance_exact"
  | "inn_usan_alias"
  | "dailymed_rxcui"
  | "dailymed_name";

export type DailyMedEvidenceV2Staging = {
  ingredientRxNormCui: string;
  ingredientName: string;
  setId: string;
  labelTitle: string;
  sourceName: EvidenceV2SourceName;
  sourceVersion: string;
  sourceUrl: string;
  licenseCategory: "us_public_domain" | "cc0_public_domain";
  attribution: string;
  publishedDate?: string;
  effectiveTime?: string;
  productType: EvidenceV2ProductType;
  route?: string;
  dosageForm?: string;
  isCombination: boolean;
  isRepackager: boolean;
  splVersion?: number;
  openfdaRxcuis: string[];
  identityResolutionMethod?: EvidenceV2IdentityMethod;
  hasDrugInteractions: boolean;
  hasDrugInteractionTable: boolean;
  interactionTableCount: number;
  qualityScore: number;
  sections: DailyMedEvidenceV2Section[];
  retrievedAt: Date;
};

export const DAILYMED_EVIDENCE_V2_INDEX_SPECS: Array<{
  keys: IndexDefinition;
  options: IndexOptions;
}> = [
  {
    keys: { ingredientRxNormCui: 1, setId: 1, sourceName: 1 },
    options: { name: "uniq_ing_setid_source", unique: true },
  },
  {
    keys: { ingredientRxNormCui: 1, isCombination: 1, route: 1 },
    options: { name: "ing_combo_route_idx" },
  },
];

const sectionSchema = new Schema<DailyMedEvidenceV2Section>(
  {
    title: { type: String, required: true, trim: true },
    sectionKey: { type: String, required: true, trim: true },
    text: { type: String, required: true },
  },
  { _id: false },
);

const dailyMedEvidenceV2StagingSchema = new Schema<DailyMedEvidenceV2Staging>(
  {
    ingredientRxNormCui: { type: String, required: true, trim: true },
    ingredientName: { type: String, required: true, trim: true },
    setId: { type: String, required: true, trim: true },
    labelTitle: { type: String, required: true, trim: true },
    sourceName: { type: String, enum: ["openFDA", "DailyMed"], required: true },
    sourceVersion: { type: String, required: true, trim: true },
    sourceUrl: { type: String, required: true, trim: true },
    licenseCategory: {
      type: String,
      enum: ["us_public_domain", "cc0_public_domain"],
      required: true,
    },
    attribution: { type: String, required: true },
    publishedDate: { type: String, trim: true },
    effectiveTime: { type: String, trim: true },
    productType: { type: String, enum: ["RX", "OTC", "OTHER"], required: true, default: "OTHER" },
    route: { type: String, trim: true },
    dosageForm: { type: String, trim: true },
    isCombination: { type: Boolean, required: true, default: false },
    isRepackager: { type: Boolean, required: true, default: false },
    splVersion: { type: Number },
    openfdaRxcuis: { type: [String], default: [] },
    identityResolutionMethod: {
      type: String,
      enum: ["rxcui_bridge", "substance_exact", "inn_usan_alias", "dailymed_rxcui", "dailymed_name"],
    },
    hasDrugInteractions: { type: Boolean, required: true, default: false },
    hasDrugInteractionTable: { type: Boolean, required: true, default: false },
    interactionTableCount: { type: Number, required: true, default: 0 },
    qualityScore: { type: Number, required: true, default: 0 },
    sections: { type: [sectionSchema], default: [] },
    retrievedAt: { type: Date, required: true },
  },
  {
    timestamps: true,
    autoIndex: false,
    autoCreate: false,
  },
);

export const DailyMedEvidenceV2StagingModel = model<DailyMedEvidenceV2Staging>(
  "DailyMedEvidenceV2Staging",
  dailyMedEvidenceV2StagingSchema,
  DAILYMED_EVIDENCE_V2_STAGING_COLLECTION,
);
