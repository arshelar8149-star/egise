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

export type EvidenceScope = "exact_pair" | "drug_class" | "not_reported";

export type EvidenceRef = {
  sourceName: string;
  sourceVersion: string;
  sourceUrl: string;
  sourceSection: string;
  evidenceScope?: EvidenceScope;
  matchedClassName?: string;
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
  evidenceScope?: "exact_pair" | "drug_class";
  matchedClassName?: string;
  matchedClassType?: string;
};

export type CategoryFinding = {
  category: EvidenceCategory;
  answer: string;
  evidence: EvidenceRef[];
  established: boolean;
  evidenceScope?: EvidenceScope;
  matchedClassName?: string;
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

export type FallbackContext = {
  firstName: string;
  secondName: string;
  hasInteraction: boolean;
  hasSeverity: boolean;
  hasManagement: boolean;
};

/**
 * Exact user-approved informational fallback wording for Q4, Q6, and Q9,
 * and clear non-fabricating missing-evidence explanations for Q1–Q3, Q5, Q7, and Q8.
 * Never claims safety, never invents clinical facts, and never implies unavailable
 * severity or management guidance exists.
 */
export function buildFallbackAnswer(
  key: AnswerKey,
  ctx: FallbackContext,
): string {
  switch (key) {
    case "isInteraction":
      return `No confirmed interaction was found in the checked sources for ${ctx.firstName} and ${ctx.secondName}. This does not prove that no interaction exists. Check with a pharmacist or prescriber before changing medications.`;
    case "severity":
      return ctx.hasInteraction
        ? "Severity rating not specified in the checked sources. This does not mean the interaction is mild or safe. Consult a pharmacist or prescriber for clinical risk assessment."
        : "Severity rating is not available because no confirmed interaction classification was found in the checked sources. This does not mean there is no risk.";
    case "mainEffect":
      return ctx.hasSeverity
        ? "The specific clinical effect of this combination was not described in the checked sources. This does not rule out a potential effect. Review the available severity information or consult a pharmacist or prescriber."
        : "The specific clinical effect of this combination was not described in the checked sources. This does not rule out a potential effect. Consult a pharmacist or prescriber for clinical guidance.";
    case "whyItHappens":
      if (ctx.hasSeverity && ctx.hasManagement) {
        return "Mechanism not described in the checked sources. This does not rule out the interaction. Review the available severity and management information.";
      }
      if (ctx.hasSeverity && !ctx.hasManagement) {
        return "Mechanism not described in the checked sources. This does not rule out the interaction. Review the available severity information; management guidance was not found in the checked sources.";
      }
      if (!ctx.hasSeverity && ctx.hasManagement) {
        return "Mechanism not described in the checked sources. This does not rule out the interaction. Review the available management information; severity was not specified in the checked sources.";
      }
      return "Mechanism not described in the checked sources. This does not rule out the interaction. Severity and management guidance were also not found in the checked sources.";
    case "symptomsAndEffects":
      return "Specific symptoms, effects, or warning signs for this pair were not described in the checked sources. This does not mean side effects cannot occur. Seek medical advice if you notice new, worsening, or unexpected symptoms.";
    case "interactionType":
      return "Interaction type not specified in the checked sources. It is unclear whether the interaction affects drug levels (pharmacokinetic), drug effects (pharmacodynamic), or both.";
    case "monitoring":
      return "No pair-specific monitoring instructions were found in the checked sources. This does not mean monitoring is unnecessary. Ask a pharmacist or prescriber whether symptoms, vital signs, or lab tests should be monitored.";
    case "whatToDo":
      return "No pair-specific management instructions were found in the checked sources. Do not start, stop, or change the dose of either medication without consulting your prescriber or pharmacist.";
    case "patientFactors":
      return "No pair-specific patient factors were identified in the checked sources. This does not mean all patients have the same risk. Age, kidney and liver function, existing medical conditions, and other medicines may affect individual risk.";
  }
}

export const FALLBACK_ANSWER_PREFIXES: readonly string[] = [
  NOT_ESTABLISHED,
  "No confirmed interaction was found in the checked sources",
  "Active ingredients could not be resolved",
  "Severity rating not specified in the checked sources",
  "Severity rating is not available because no confirmed interaction",
  "The specific clinical effect of this combination was not described in the checked sources",
  "Mechanism not described in the checked sources",
  "Specific symptoms, effects, or warning signs for this pair were not described in the checked sources",
  "Interaction type not specified in the checked sources",
  "No pair-specific monitoring instructions were found in the checked sources",
  "No pair-specific management instructions were found in the checked sources",
  "No pair-specific patient factors were identified in the checked sources",
];

export function isFallbackAnswerText(text?: string | null): boolean {
  const trimmed = (text ?? "").trim();
  if (!trimmed) return true;
  return FALLBACK_ANSWER_PREFIXES.some((prefix) => trimmed.startsWith(prefix));
}
