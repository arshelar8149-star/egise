export type Medication = {
  name: string;
  classification: string;
  rxNormCui: string;
  genericName?: string;
};

export type DrugSearchResult = {
  _id: string;
  displayName: string;
  genericName?: string;
  rxNormCui: string;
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

export type DDInterLevel = "Minor" | "Moderate" | "Major" | "Unknown";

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

export type ClinicalInteractionExplanation = {
  firstIngredientRxNormCui: string;
  secondIngredientRxNormCui: string;
  whatMayHappen: string;
  whyItMatters: string;
  whatToWatchFor: string[];
  recommendedAction: string;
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

export type RiskLevel = "High" | "Moderate" | "Lower" | "None";

export type MedicationPair = {
  first: Medication;
  second: Medication;
};
