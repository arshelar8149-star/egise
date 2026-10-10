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

  // Canonical structured nine-question answers (Q1–Q9)
  answers?: {
    isInteraction?: ClinicalInteractionAnswer;
    severity?: ClinicalInteractionAnswer;
    mainEffect?: ClinicalInteractionAnswer;
    whyItHappens?: ClinicalInteractionAnswer;
    symptomsAndEffects?: ClinicalInteractionAnswer;
    interactionType?: ClinicalInteractionAnswer;
    monitoring?: ClinicalInteractionAnswer;
    whatToDo?: ClinicalInteractionAnswer;
    patientFactors?: ClinicalInteractionAnswer;
  };

  clinicalSource: ClinicalSource;
};

export type IngredientPairResult = {
  firstIngredientRxNormCui: string;
  secondIngredientRxNormCui: string;
  firstIngredientName?: string;
  secondIngredientName?: string;
  interaction?: InteractionResult;
  ddinterInteraction?: DDInterInteraction;
  clinicalExplanation?: ClinicalInteractionExplanation;
};

export type PairResult = {
  firstMedicationRxNormCui: string;
  secondMedicationRxNormCui: string;
  firstMedicationIngredients: string[];
  secondMedicationIngredients: string[];

  interaction?: InteractionResult;
  ddinterInteraction?: DDInterInteraction;
  clinicalExplanation?: ClinicalInteractionExplanation;
  ingredientPairResults?: IngredientPairResult[];
  lookupStatus?: "evaluated" | "unmapped_ingredient";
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
  | "dashboard"
  | "profile"
  | "history"
  | "analyzer"
  | "results"
  | "matrix"
  | "network"
  | "drug-info"
  | "evidence"
  | "reports"
  | "about"
  | "help"
  | "login"
  | "signup";

export type RiskLevel =
  | "High"
  | "Moderate"
  | "Lower"
  | "None";

export type MedicationPair = {
  first: Medication;
  second: Medication;
};

export type AuthUser = {
  id: string;
  name: string;
  email: string;
  createdAt?: string;
  updatedAt?: string;
};

export type LoginCredentials = {
  email: string;
  password: string;
};

export type RegisterData = {
  name: string;
  email: string;
  password: string;
};

export type UpdateProfileData = {
  name: string;
};

export type UpdateProfileResponse = {
  message?: string;
  user: AuthUser;
};

export type AuthResponse = {
  message?: string;
  token: string;
  user: AuthUser;
};

export type MeResponse = {
  user: AuthUser;
};

export type AuthContextValue = {
  user: AuthUser | null;
  isAuthenticated: boolean;
  isLoading: boolean;
  login: (credentials: LoginCredentials) => Promise<void>;
  register: (data: RegisterData) => Promise<void>;
  logout: () => void;
  refreshUser: () => Promise<void>;
  updateProfile: (data: UpdateProfileData) => Promise<void>;
};

export type HistorySeverity =
  | "Major"
  | "Moderate"
  | "Minor"
  | "None"
  | "Unknown";

export type HistoryPairSeverity = HistorySeverity | "PV Signal";

export type HistoryMedicationItem = {
  rxNormCui: string;
  name: string;
  genericName?: string;
  dosageForm?: string;
};

export type HistorySeverityCounts = {
  major: number;
  moderate: number;
  minor: number;
  unknown: number;
  none: number;
};

export type HistorySummaryPair = {
  drugA: string;
  drugB: string;
  severity: HistoryPairSeverity;
  mechanismSnippet?: string;
};

export type CreateHistoryPayload = {
  medications: HistoryMedicationItem[];
  pairCount: number;
  highestSeverity: HistorySeverity;
  severityCounts: HistorySeverityCounts;
  summaryPairs?: HistorySummaryPair[];
};

export type HistoryRecord = {
  _id: string;
  userId: string;
  medications: HistoryMedicationItem[];
  pairCount: number;
  highestSeverity: HistorySeverity;
  severityCounts: HistorySeverityCounts;
  summaryPairs?: HistorySummaryPair[];
  createdAt: string;
  updatedAt: string;
};

export type SaveHistoryResponse = {
  message: string;
  record: HistoryRecord;
};

export type PaginatedHistoryResponse = {
  records: HistoryRecord[];
  page: number;
  limit: number;
  total: number;
  totalPages: number;
};
