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

export type IdentifierNamespace = "rxcui" | "rxaui" | "unknown";

export type IdentifierSource =
  | "rxnorm_catalog"
  | "rxnorm_cui_explicit"
  | "rxnorm_aui_explicit"
  | "history_record"
  | "url_param"
  | "api_request"
  | "test_fixture";

export type DatabaseIdentifierStage =
  | "stage0_legacy_rxaui"
  | "stage3_canonical_rxcui";

export type AmbiguousCollisionCandidate = {
  namespace: "rxcui" | "rxaui";
  displayName: string;
  canonicalRxNormCui?: string;
  legacyRxAui?: string;
  ingredientNames?: string[];
};

export type MappingDiagnostics = {
  databaseStage: DatabaseIdentifierStage;
  totalRequestedMedications: number;
  resolvedCount: number;
  unmappedDrugIdentifiers: string[];
  unmappedIngredientIdentifiers: string[];
  ambiguousIdentifiers: Array<{
    identifier: string;
    requestedNamespace: IdentifierNamespace;
    requestedSource: IdentifierSource;
    reason: string;
    candidates: AmbiguousCollisionCandidate[];
  }>;
  resolvedViaLegacyRxAui: string[];
  duplicateCanonicalDrugGroups: Array<{
    canonicalDrugRxNormCui: string;
    requestedIdentifiers: string[];
  }>;
  ddinterUnmappedIngredientNames: string[];
  twosidesCanonicalOnlyEnforced: boolean;
  selfPairsExcludedCount: number;
};

export type Medication = {
  name: string;
  classification: string;
  rxNormCui: string;
  rxAui?: string;
  canonicalRxNormCui?: string;
  identifierNamespace?: IdentifierNamespace;
  identifierSource?: IdentifierSource;
  conceptType?: "SCD" | "SBD";
  selectedBrand?: string;
  brandNames?: string[];
  sbdRxNormCui?: string;
  sbdRxAui?: string;
  scdRxNormCui?: string;
  scdStorageRxNormCui?: string;
  selectionKey?: string;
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
  conceptType?: "SCD" | "SBD";
  brandName?: string;
  selectedBrand?: string;
  brandDisplayName?: string;
  brandNames?: string[];
  sbdRxNormCui?: string;
  sbdRxAui?: string;
  scdRxNormCui?: string;
  scdStorageRxNormCui?: string;
  rxNormCui: string;
  rxAui?: string;
  canonicalRxNormCui?: string;
  identifierNamespace?: IdentifierNamespace;
  identifierSource?: IdentifierSource;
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

export type EvidenceScope = "exact_pair" | "drug_class" | "not_reported";

export type ClinicalInteractionAnswer = {
  answer?: string;
  evidenceSource?: string;
  evidence?: Array<Omit<ClinicalSource, "retrievedAt"> & {
    evidenceScope?: EvidenceScope;
    matchedClassName?: string;
  }>;
  evidenceScope?: EvidenceScope;
  matchedClassName?: string;
  isFallback?: boolean;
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
  firstSelectionKey?: string;
  secondSelectionKey?: string;
  firstSelectedBrand?: string;
  secondSelectedBrand?: string;
  firstMedicationIngredients: string[];
  secondMedicationIngredients: string[];

  interaction?: InteractionResult;
  ddinterInteraction?: DDInterInteraction;
  clinicalExplanation?: ClinicalInteractionExplanation;
  ingredientPairResults?: IngredientPairResult[];
  lookupStatus?: "evaluated" | "unmapped_ingredient";
};

export type DuplicateIngredientMedicationItem = {
  requestedIdentifier: string;
  selectionKey?: string;
  canonicalDrugRxNormCui?: string;
  legacyDrugRxAui?: string;
  sbdRxNormCui?: string;
  scdRxNormCui?: string;
  conceptType?: "SCD" | "SBD";
  selectedBrand?: string;
  displayName: string;
  genericProductName?: string;
  genericName?: string;
  brandLabel?: string;
  brandStatus?: "identified" | "not_identified";
  dosageForm?: string;
  route?: string;
  strength?: string;
  isCombinationProduct: boolean;
  allIngredientRxNormCuis: string[];
  allIngredientNames: string[];
  identifierNamespace: IdentifierNamespace;
};

export type DuplicateIngredientEvidence = {
  sourceName: "RxNorm";
  sourceSection: string;
  ingredientRxNormCui: string;
  medicationRxNormCuis: string[];
};

export type DuplicateIngredientFinding = {
  findingType: "exact_active_ingredient_duplication";
  equivalenceBasis: "canonical_rxnorm_ingredient_cui";
  ingredientRxNormCui: string;
  ingredientRxAui?: string;
  ingredientName: string;
  normalizedIngredientName: string;
  medications: DuplicateIngredientMedicationItem[];
  medicationCount: number;
  duplicationDimensions: {
    multipleBrandsOrProducts: boolean;
    differentStrengths: boolean;
    differentDosageForms: boolean;
    differentRoutes: boolean;
    involvesCombinationProduct: boolean;
  };
  clinicalContextNotice?: string;
  explanation: string;
  evidence: DuplicateIngredientEvidence[];
};

export type DuplicateIngredientSummary = {
  totalDuplicateGroups: number;
  totalMedicationsInvolved: number;
  crossCombinationGroups: number;
  crossFormOrStrengthGroups: number;
  therapeuticClassOverlapIncluded: false;
  findings: DuplicateIngredientFinding[];
};

export type AnalysisResponse = {
  selectedScdIds: string[];
  ingredientIds: string[];
  checkedPairs: number;

  interactions: InteractionResult[];
  ddinterInteractions?: DDInterInteraction[];
  clinicalExplanations?: ClinicalInteractionExplanation[];
  pairResults?: PairResult[];
  duplicateIngredients?: DuplicateIngredientFinding[];
  duplicateIngredientSummary?: DuplicateIngredientSummary;
  mappingDiagnostics?: MappingDiagnostics;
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
  rxAui?: string;
  canonicalRxNormCui?: string;
  identifierNamespace?: IdentifierNamespace;
  conceptType?: "SCD" | "SBD";
  selectedBrand?: string;
  brandNames?: string[];
  sbdRxNormCui?: string;
  sbdRxAui?: string;
  scdRxNormCui?: string;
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
