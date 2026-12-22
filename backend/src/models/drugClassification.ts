import { Schema, model, type IndexDefinition, type IndexOptions } from "mongoose";

export const DRUG_CLASSIFICATION_COLLECTION = "drugclassifications";
export const DRUG_CLASSIFICATION_STAGING_COLLECTION = "drugclassifications_staging";

export const ALLOWED_CLASS_TYPES = ["EPC", "MOA", "PE", "VA"] as const;
export type DrugClassType = (typeof ALLOWED_CLASS_TYPES)[number];

export const ALLOWED_CLASS_SOURCES = [
  "FDASPL",
  "DAILYMED",
  "MEDRT",
  "VA",
  "FMTSME",
] as const;
export type DrugClassSourceName = (typeof ALLOWED_CLASS_SOURCES)[number];

export const FORBIDDEN_CLASS_SOURCES = [
  "SNOMEDCT",
  "ATC",
  "ATCPROD",
] as const;

/**
 * Positive drug-class membership relationships only.
 * Explicitly excludes contraindication relations such as `ci_moa` and `ci_pe`
 * (e.g., verapamil ci_moa Adrenergic beta-Antagonists).
 */
export const ALLOWED_CLASS_RELAS = [
  "has_epc",
  "has_moa",
  "has_pe",
  "has_vaclass",
  "has_vaclass_extended",
] as const;

export const NLM_ATTRIBUTION_TEXT =
  "This product uses publicly available data courtesy of the U.S. National Library of Medicine (NLM), National Institutes of Health, Department of Health and Human Services.";

export type DrugClassification = {
  ingredientRxNormCui: string;
  ingredientName: string;
  classCode: string;
  className: string;
  classType: DrugClassType;
  sourceName: DrugClassSourceName;
  rela: string;
  sourceProvider: "NLM_RxClass";
  sourceVersion: string;
  apiVersion?: string;
  sourceUrl: string;
  supportingLabelUrl?: string;
  attribution: string;
  licenseCategory: "us_public_domain";
  isActive: boolean;
  retrievedAt: Date;
};

export type DrugClassificationIndexSpec = {
  keys: IndexDefinition;
  options: IndexOptions;
};

export const DRUG_CLASSIFICATION_INDEX_SPECS: DrugClassificationIndexSpec[] = [
  {
    keys: {
      ingredientRxNormCui: 1,
      classType: 1,
      sourceName: 1,
      classCode: 1,
      rela: 1,
    },
    options: {
      name: "uniq_ingredient_class_source_rela",
      unique: true,
    },
  },
  {
    keys: {
      ingredientRxNormCui: 1,
      isActive: 1,
      classType: 1,
    },
    options: {
      name: "ingredient_active_type_idx",
    },
  },
  {
    keys: {
      classType: 1,
      classCode: 1,
      isActive: 1,
    },
    options: {
      name: "class_type_code_active_idx",
    },
  },
  {
    keys: {
      sourceName: 1,
      sourceVersion: 1,
    },
    options: {
      name: "source_version_idx",
    },
  },
];

const drugClassificationSchema = new Schema<DrugClassification>(
  {
    ingredientRxNormCui: {
      type: String,
      required: true,
      trim: true,
    },
    ingredientName: {
      type: String,
      required: true,
      trim: true,
    },
    classCode: {
      type: String,
      required: true,
      trim: true,
    },
    className: {
      type: String,
      required: true,
      trim: true,
    },
    classType: {
      type: String,
      required: true,
      enum: ALLOWED_CLASS_TYPES,
    },
    sourceName: {
      type: String,
      required: true,
      enum: ALLOWED_CLASS_SOURCES,
    },
    rela: {
      type: String,
      default: "",
      trim: true,
    },
    sourceProvider: {
      type: String,
      required: true,
      enum: ["NLM_RxClass"],
      default: "NLM_RxClass",
    },
    sourceVersion: {
      type: String,
      required: true,
      trim: true,
    },
    apiVersion: {
      type: String,
      trim: true,
    },
    sourceUrl: {
      type: String,
      required: true,
      trim: true,
    },
    supportingLabelUrl: {
      type: String,
      trim: true,
    },
    attribution: {
      type: String,
      required: true,
      default: NLM_ATTRIBUTION_TEXT,
    },
    licenseCategory: {
      type: String,
      required: true,
      enum: ["us_public_domain"],
      default: "us_public_domain",
    },
    isActive: {
      type: Boolean,
      default: true,
    },
    retrievedAt: {
      type: Date,
      required: true,
    },
  },
  {
    timestamps: true,
    autoCreate: false,
    autoIndex: false,
    collection: DRUG_CLASSIFICATION_COLLECTION,
  },
);

for (const spec of DRUG_CLASSIFICATION_INDEX_SPECS) {
  drugClassificationSchema.index(spec.keys, spec.options);
}

export const DrugClassificationModel = model<DrugClassification>(
  "DrugClassification",
  drugClassificationSchema,
  DRUG_CLASSIFICATION_COLLECTION,
);

export const DrugClassificationStagingModel = model<DrugClassification>(
  "DrugClassificationStaging",
  drugClassificationSchema,
  DRUG_CLASSIFICATION_STAGING_COLLECTION,
);

/**
 * Selects the active read-time classification collection from
 * `DRUG_CLASSIFICATIONS_COLLECTION`. Defaults to `drugclassifications_staging`
 * until production cutover populates `drugclassifications`.
 */
export function resolveActiveDrugClassificationCollectionName(
  envValue: string | undefined = process.env.DRUG_CLASSIFICATIONS_COLLECTION,
): typeof DRUG_CLASSIFICATION_COLLECTION | typeof DRUG_CLASSIFICATION_STAGING_COLLECTION {
  const normalized = envValue?.trim().toLowerCase();
  if (
    normalized === "production" ||
    normalized === "prod" ||
    normalized === DRUG_CLASSIFICATION_COLLECTION
  ) {
    return DRUG_CLASSIFICATION_COLLECTION;
  }
  if (
    !normalized ||
    normalized === "staging" ||
    normalized === DRUG_CLASSIFICATION_STAGING_COLLECTION
  ) {
    return DRUG_CLASSIFICATION_STAGING_COLLECTION;
  }
  throw new Error(
    `Invalid DRUG_CLASSIFICATIONS_COLLECTION value "${envValue}". Expected "${DRUG_CLASSIFICATION_COLLECTION}" or "${DRUG_CLASSIFICATION_STAGING_COLLECTION}".`,
  );
}

export function getActiveDrugClassificationModel() {
  return resolveActiveDrugClassificationCollectionName() ===
    DRUG_CLASSIFICATION_COLLECTION
    ? DrugClassificationModel
    : DrugClassificationStagingModel;
}
