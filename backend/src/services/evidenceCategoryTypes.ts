export type EvidenceCategory =
  | "interaction"
  | "severity"
  | "main_effect"
  | "mechanism"
  | "symptoms_effects"
  | "interaction_type"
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
  "interaction_type",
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

/**
 * The canonical nine structured interaction questions (Q1–Q9):
 * 1. Is there an interaction? (isInteraction)
 * 2. What is the severity? (severity)
 * 3. What is the main clinical effect? (mainEffect)
 * 4. Why does the interaction happen? (whyItHappens)
 * 5. What symptoms, effects, or warning signs can occur? (symptomsAndEffects - combines symptoms and warnings)
 * 6. What type of interaction is it? (interactionType)
 * 7. What should be monitored? (monitoring)
 * 8. What should the user do? (whatToDo)
 * 9. Does the patient's situation or risk factors affect the interaction? (patientFactors)
 *
 * Obsolete questions (onset, drug-level changes) and separate warning signs were removed/merged.
 */
export type AnswerKey =
  | "isInteraction"
  | "severity"
  | "mainEffect"
  | "whyItHappens"
  | "symptomsAndEffects"
  | "interactionType"
  | "monitoring"
  | "whatToDo"
  | "patientFactors";

export const ALL_ANSWER_KEYS: AnswerKey[] = [
  "isInteraction",
  "severity",
  "mainEffect",
  "whyItHappens",
  "symptomsAndEffects",
  "interactionType",
  "monitoring",
  "whatToDo",
  "patientFactors",
];

export const CATEGORY_TO_ANSWER_KEY: Record<EvidenceCategory, AnswerKey> = {
  interaction: "isInteraction",
  severity: "severity",
  main_effect: "mainEffect",
  mechanism: "whyItHappens",
  symptoms_effects: "symptomsAndEffects",
  warning_symptoms: "symptomsAndEffects",
  interaction_type: "interactionType",
  monitoring: "monitoring",
  recommended_action: "whatToDo",
  patient_factors: "patientFactors",
};

export const ANSWER_KEY_TO_CATEGORY: Record<AnswerKey, EvidenceCategory> = {
  isInteraction: "interaction",
  severity: "severity",
  mainEffect: "main_effect",
  whyItHappens: "mechanism",
  symptomsAndEffects: "symptoms_effects",
  interactionType: "interaction_type",
  monitoring: "monitoring",
  whatToDo: "recommended_action",
  patientFactors: "patient_factors",
};

export const NOT_ESTABLISHED = "Not established in the available evidence.";
