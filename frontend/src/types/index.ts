export type DosageFormCategory =
  | "Tablet"
  | "Capsule"
  | "Injection"
  | "Solution"
  | "Suspension"
  | "Syrup"
  | "Cream"
  | "Ointment"
  | "Gel"
  | "Eye drops"
  | "Ear drops"
  | "Nasal spray"
  | "Inhaler"
  | "Patch"
  | "Suppository"
  | "Powder"
  | "Granules"
  | "Lozenge"
  | "Other";

export type Medication = {
  name: string;
  classification: string;
  rxNormCui: string;
  genericName?: string;
  dosageForm?: string;
  dosageFormCategory?: DosageFormCategory;
  route?: string;
  strength?: string;
};

export type DrugSearchResult = {
  _id?: string;
  displayName: string;
  genericName?: string;
  rxNormCui: string;
  dosageForm?: string;
  dosageFormCategory?: DosageFormCategory;
  route?: string;
  strength?: string;
};

export type InteractionResult = {
  firstRxNormCui: string;
  secondRxNormCui: string;
  eventCount: number;
  conditionCount: number;
  maxPrr: number;
  maxReportingFrequency: number;
  sourceName: string;
  sourceVersion: string;
};

export type DDInterLevel =
  | "Minor"
  | "Moderate"
  | "Major"
  | "Unknown";

export type DDInterInteraction = {
  _id?: string;
  ddinterIdA: string;
  drugA: string;
  ddinterIdB: string;
  drugB: string;
  level: DDInterLevel;
  sourceName: string;
  sourceVersion: string;
  isActive?: boolean;
};

export type ClinicalSource = {
  sourceName: string;
  sourceVersion: string;
  sourceUrl: string;
  sourceSection: string;
  retrievedAt: string;
};

export type ClinicalInteractionAnswer = {
  answer?: string;
  evidenceSource?: string;
  evidence?: Array<Omit<ClinicalSource, "retrievedAt">>;
};

export type ClinicalInteractionExplanation = {
  firstIngredientRxNormCui: string;
  secondIngredientRxNormCui: string;

  // Existing explanation fields
  whatMayHappen: string;
  whyItMatters: string;
  whatToWatchFor: string[];
  recommendedAction: string;

  // New structured 12-question answers
  answers?: {
    isInteraction?: ClinicalInteractionAnswer;
    severity?: ClinicalInteractionAnswer;
    mainEffect?: ClinicalInteractionAnswer;
    whyItHappens?: ClinicalInteractionAnswer;
    symptomsAndEffects?: ClinicalInteractionAnswer;
    onset?: ClinicalInteractionAnswer;
    interactionType?: ClinicalInteractionAnswer;
    drugLevelEffect?: ClinicalInteractionAnswer;
    monitoring?: ClinicalInteractionAnswer;
    whatToDo?: ClinicalInteractionAnswer;
    warningSymptoms?: ClinicalInteractionAnswer;
    patientFactors?: ClinicalInteractionAnswer;
  };

  clinicalSource: ClinicalSource;
};

export type PairResult = {
  firstMedicationRxNormCui: string;
  secondMedicationRxNormCui: string;
  firstMedicationIngredients: string[];
  secondMedicationIngredients: string[];

  interaction?: InteractionResult;
  ddinterInteraction?: DDInterInteraction;
  clinicalExplanation?: ClinicalInteractionExplanation;
};

export type AnalysisResponse = {
  selectedScdIds: string[];
  ingredientIds: string[];
  checkedPairs: number;

  interactions: InteractionResult[];
  ddinterInteractions?: DDInterInteraction[];
  clinicalExplanations?: ClinicalInteractionExplanation[];
  pairResults?: PairResult[];
};

export type ActiveView =
  | "home"
  | "analyzer"
  | "results"
  | "matrix"
  | "network"
  | "drug-info"
  | "evidence"
  | "reports"
  | "about";

export type RiskLevel =
  | "High"
  | "Moderate"
  | "Lower"
  | "None";

export type MedicationPair = {
  first: Medication;
  second: Medication;
};
