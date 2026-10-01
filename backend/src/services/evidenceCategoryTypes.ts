export type EvidenceCategory =
  | "interaction"
  | "severity"
  | "main_effect"
  | "mechanism"
  | "symptoms_effects"
  | "onset"
  | "interaction_type"
  | "drug_level_effect"
  | "monitoring"
  | "recommended_action"
  | "warning_symptoms"
  | "patient_factors";

export const ALL_EVIDENCE_CATEGORIES: EvidenceCategory[] = [
  "interaction",
  "severity",
  "main_effect",
  "mechanism",
  "symptoms_effects",
  "onset",
  "interaction_type",
  "drug_level_effect",
  "monitoring",
  "recommended_action",
  "warning_symptoms",
  "patient_factors",
];

export type EvidenceRef = {
  sourceName: string;
  sourceVersion: string;
  sourceUrl: string;
  sourceSection: string;
};

export type EvidenceUnit = {
  sourceName: string;
  sourceVersion: string;
  sourceUrl: string;
  sourceSection: string;
  sectionNumber?: string;
  text: string;
  context?: string;
  mentionsOtherDrug: boolean;
  mentionsOwnDrug: boolean;
};

export type CategoryFinding = {
  category: EvidenceCategory;
  answer: string;
  evidence: EvidenceRef[];
  established: boolean;
};

export type CategoryAnswer = CategoryFinding;

export type DailyMedRecord = {
  ingredientRxNormCui: string;
  ingredientName: string;
  labelTitle: string;
  publishedDate?: string | null;
  setId: string;
  sections: Array<{
    title: string;
    text: string;
  }>;
  source?: {
    sourceName: string;
    sourceUrl: string;
    retrievedAt: Date;
  } | null;
};

export type AnswerKey =
  | "isInteraction"
  | "severity"
  | "mainEffect"
  | "whyItHappens"
  | "symptomsAndEffects"
  | "onset"
  | "interactionType"
  | "drugLevelEffect"
  | "monitoring"
  | "whatToDo"
  | "warningSymptoms"
  | "patientFactors";

export const CATEGORY_TO_ANSWER_KEY: Record<EvidenceCategory, AnswerKey> = {
  interaction: "isInteraction",
  severity: "severity",
  main_effect: "mainEffect",
  mechanism: "whyItHappens",
  symptoms_effects: "symptomsAndEffects",
  onset: "onset",
  interaction_type: "interactionType",
  drug_level_effect: "drugLevelEffect",
  monitoring: "monitoring",
  recommended_action: "whatToDo",
  warning_symptoms: "warningSymptoms",
  patient_factors: "patientFactors",
};

export const ANSWER_KEY_TO_CATEGORY: Record<AnswerKey, EvidenceCategory> = {
  isInteraction: "interaction",
  severity: "severity",
  mainEffect: "main_effect",
  whyItHappens: "mechanism",
  symptomsAndEffects: "symptoms_effects",
  onset: "onset",
  interactionType: "interaction_type",
  drugLevelEffect: "drug_level_effect",
  monitoring: "monitoring",
  whatToDo: "recommended_action",
  warningSymptoms: "warning_symptoms",
  patientFactors: "patient_factors",
};

export const NOT_ESTABLISHED = "Not established in the available evidence.";
