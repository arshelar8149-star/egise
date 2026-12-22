import { getStoredToken } from "../lib/authStorage";
import { getApiBaseUrl, getMedicationSelectionKey } from "../lib/utils";

type UnauthorizedHandler = () => void;

let unauthorizedHandler: UnauthorizedHandler | null = null;
let unauthorizedFiredForToken: string | null = null;

/**
 * Registers the callback invoked when an authenticated API call receives HTTP 401
 * for the currently stored bearer token.
 */
export function setUnauthorizedHandler(
  handler: UnauthorizedHandler | null,
): void {
  unauthorizedHandler = handler;
  if (!handler) {
    unauthorizedFiredForToken = null;
  }
}

/**
 * Resets single-shot 401 notification tracking (e.g., on login, register, or logout).
 */
export function resetUnauthorizedNotification(): void {
  unauthorizedFiredForToken = null;
}

/**
 * Notifies the auth layer once per active token when a protected request fails with 401.
 * Never triggers for unauthenticated requests, stale tokens from an earlier session,
 * or non-401 failures (5xx, network errors, validation errors).
 */
export function notifyUnauthorizedResponse(tokenUsed?: string | null): void {
  if (!tokenUsed) {
    return;
  }
  const currentStored = getStoredToken();
  if (!currentStored || tokenUsed !== currentStored) {
    return;
  }
  if (unauthorizedFiredForToken === tokenUsed) {
    return;
  }
  unauthorizedFiredForToken = tokenUsed;
  unauthorizedHandler?.();
}
import type {
  AnalysisResponse,
  AuthResponse,
  CreateHistoryPayload,
  DosageFormCategory,
  DrugSearchResult,
  HistoryRecord,
  IdentifierNamespace,
  IdentifierSource,
  LoginCredentials,
  MappingDiagnostics,
  MeResponse,
  Medication,
  PaginatedHistoryResponse,
  RegisterData,
  SaveHistoryResponse,
  UpdateProfileData,
  UpdateProfileResponse,
} from "../types";

export class ApiError extends Error {
  constructor(
    message: string,
    public status?: number,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

export type DrugClassificationItem = {
  className: string;
  system: string;
  code?: string;
  sourceUrl?: string;
  classType?: "EPC" | "MOA" | "PE" | "VA";
  sourceName?: string;
  rela?: string;
  ingredientRxNormCui?: string;
  ingredientName?: string;
  sourceVersion?: string;
  attribution?: string;
};

export type EvidenceSourceReference = {
  labelTitle?: string;
  setId?: string;
  sourceName: string;
  sourceUrl?: string;
};

export type DrugEvidenceSection = {
  title: string;
  text: string;
  bullets?: string[];
  originalText?: string;
  ingredientName?: string;
  ingredientRxNormCui?: string;
  labelTitle?: string;
  setId?: string;
  sourceName?: string;
  sourceUrl?: string;
  isBoxedWarning?: boolean;
  category?: "boxed" | "precaution" | "monitoring" | "adverse-reaction" | "contraindication";
  sources?: EvidenceSourceReference[];
  evidenceScope?: "formulation_specific" | "ingredient_general";
  labelRoute?: string;
  labelDosageForm?: string;
  formulationMatchReason?: string;
  isCombinationLabel?: boolean;
  retrievalMode?: "cached" | "live";
};

export type DailyMedMatchSummary = {
  matchedLabelCount: number;
  formulationSpecificLabelCount: number;
  generalIngredientLabelCount: number;
  excludedIncompatibleLabelCount: number;
  retrievalSources: Array<"cached" | "live">;
  selectedDrugRoute?: string;
  selectedDrugDosageForm?: string;
  excludedReasons?: string[];
};

export type DrugInformation = {
  displayName: string;
  genericName?: string;
  brandNames: string[];
  synonyms: string[];
  classification?: string | string[];
  classifications?: DrugClassificationItem[];
  classificationAttribution?: string;
  sideEffects?: (string | DrugEvidenceSection)[];
  precautions?: (string | DrugEvidenceSection)[];
  contraindications?: (string | DrugEvidenceSection)[];
  dailyMedMatchSummary?: DailyMedMatchSummary;
  activeIngredients?: Array<{
    rxNormCui: string;
    ingredientName: string;
  }>;
  rxNormCui?: string;
  rxAui?: string;
  canonicalRxNormCui?: string;
  identifierNamespace?: IdentifierNamespace;
  dosageForm?: string;
  dosageFormCategory?: DosageFormCategory;
  route?: string;
  strength?: string;
  sourceIdentifiers: {
    sourceName: string;
    identifier: string;
    sourceVersion?: string;
    sourceUrl?: string;
  }[];
  sourceMetadata: {
    sourceName: string;
    sourceVersion?: string;
    retrievedAt: string;
    sourceLastUpdatedAt?: string;
  }[];
  isActive?: boolean;
  mappingDiagnostics?: MappingDiagnostics;
};

export async function searchDrugs(
  query: string,
  signal?: AbortSignal,
): Promise<DrugSearchResult[]> {
  const trimmed = query.trim();

  if (!trimmed) {
    return [];
  }

  const baseUrl = getApiBaseUrl();
  const url = `${baseUrl}/api/drugs/search?q=${encodeURIComponent(trimmed)}`;

  try {
    const response = await fetch(url, {
      signal,
      headers: {
        Accept: "application/json",
      },
    });

    if (!response.ok) {
      throw new ApiError(
        `Drug search failed with status ${response.status}`,
        response.status,
      );
    }

    const data = await response.json();

    if (!Array.isArray(data)) {
      return [];
    }

    return data as DrugSearchResult[];
  } catch (error: unknown) {
    if (error instanceof Error && error.name === "AbortError") {
      throw error;
    }

    console.error("Medication search request failed:", error);

    throw new ApiError(
      "Unable to search medications. Please check network connection or verify backend is running.",
    );
  }
}

export async function getDrugInformation(
  rxNormCui: string,
  options?: {
    namespace?: IdentifierNamespace;
    source?: IdentifierSource;
    name?: string;
    signal?: AbortSignal;
  },
): Promise<DrugInformation> {
  const trimmed = rxNormCui.trim();

  if (!trimmed) {
    throw new ApiError("RxNorm CUI is required.");
  }

  const baseUrl = getApiBaseUrl();
  const params = new URLSearchParams();
  if (options?.namespace && options.namespace !== "unknown") {
    params.set("namespace", options.namespace);
  }
  if (options?.source) {
    params.set("source", options.source);
  }
  if (options?.name) {
    params.set("name", options.name);
  }
  const querySuffix = params.toString() ? `?${params.toString()}` : "";
  const url = `${baseUrl}/api/drugs/${encodeURIComponent(trimmed)}${querySuffix}`;

  try {
    const response = await fetch(url, {
      signal: options?.signal,
      headers: {
        Accept: "application/json",
      },
    });

    if (!response.ok) {
      let message = "Unable to retrieve medication information.";

      try {
        const errorJson = await response.json();

        if (errorJson && typeof errorJson.message === "string") {
          message = errorJson.message;
        }
      } catch {
        // Keep the default error message.
      }

      throw new ApiError(message, response.status);
    }

    return (await response.json()) as DrugInformation;
  } catch (error: unknown) {
    if (error instanceof DOMException && error.name === "AbortError") {
      throw error;
    }
    if (error instanceof Error && error.name === "AbortError") {
      throw error;
    }
    if (error instanceof ApiError) {
      throw error;
    }

    console.error("Drug information request failed:", error);

    throw new ApiError(
      "Unable to retrieve medication information. Please ensure the backend server is running.",
    );
  }
}

export const INTERACTION_CHECK_TIMEOUT_MS = 60_000;

export async function checkInteractions(
  rxNormCuis: string[],
  medications?: Medication[],
  signal?: AbortSignal,
  timeoutMs: number = INTERACTION_CHECK_TIMEOUT_MS,
): Promise<AnalysisResponse> {
  if (!rxNormCuis || rxNormCuis.length < 2) {
    throw new ApiError(
      "At least two medications are required for polypharmacy analysis.",
    );
  }

  const baseUrl = getApiBaseUrl();
  const url = `${baseUrl}/api/interactions/check`;

  const requestBody: {
    rxNormCuis: string[];
    medications?: Array<{
      rxNormCui: string;
      rxAui?: string;
      identifierNamespace?: IdentifierNamespace;
      identifierSource?: IdentifierSource;
      name?: string;
      conceptType?: "SCD" | "SBD";
      selectedBrand?: string;
      sbdRxNormCui?: string;
      scdRxNormCui?: string;
      selectionKey?: string;
    }>;
  } = { rxNormCuis };

  if (Array.isArray(medications) && medications.length > 0) {
    requestBody.medications = medications.map((m) => ({
      rxNormCui: m.rxNormCui,
      rxAui: m.rxAui,
      identifierNamespace: m.identifierNamespace,
      identifierSource: m.identifierSource,
      name: m.name,
      conceptType: m.conceptType,
      selectedBrand: m.selectedBrand,
      sbdRxNormCui: m.sbdRxNormCui,
      scdRxNormCui: m.scdRxNormCui,
      selectionKey: getMedicationSelectionKey(m),
    }));
  }

  const combinedController = new AbortController();
  let timedOut = false;
  const onExternalAbort = () => combinedController.abort();
  if (signal) {
    if (signal.aborted) {
      combinedController.abort();
    } else {
      signal.addEventListener("abort", onExternalAbort, { once: true });
    }
  }
  const timeoutHandle =
    Number.isFinite(timeoutMs) && timeoutMs > 0
      ? setTimeout(() => {
          timedOut = true;
          combinedController.abort();
        }, timeoutMs)
      : undefined;

  try {
    const response = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify(requestBody),
      signal: combinedController.signal,
    });

    if (!response.ok) {
      let errorMessage = "Unable to complete interaction analysis.";

      try {
        const errorJson = await response.json();

        if (errorJson && typeof errorJson.message === "string") {
          errorMessage = errorJson.message;
        }
      } catch {
        // Fallback to default message.
      }

      throw new ApiError(errorMessage, response.status);
    }

    const data: AnalysisResponse = await response.json();

    return data;
  } catch (error: unknown) {
    if (timedOut) {
      const timeoutSec = Math.round(timeoutMs / 1000);
      throw new ApiError(
        `Analysis timed out after ${timeoutSec} seconds. The server may be waking up or processing a large regimen — please retry or split combination products into smaller groups.`,
        408,
      );
    }
    if (error instanceof DOMException && error.name === "AbortError") {
      throw error;
    }
    if (error instanceof Error && error.name === "AbortError") {
      throw error;
    }
    if (error instanceof ApiError) {
      throw error;
    }

    console.error("Polypharmacy analysis request failed:", error);

    throw new ApiError(
      "Unable to complete interaction analysis. Please ensure the backend server and database are running.",
    );
  } finally {
    if (timeoutHandle !== undefined) {
      clearTimeout(timeoutHandle);
    }
    if (signal) {
      signal.removeEventListener("abort", onExternalAbort);
    }
  }
}

export async function checkBackendHealth(): Promise<boolean> {
  try {
    const baseUrl = getApiBaseUrl();
    const response = await fetch(`${baseUrl}/health`, {
      method: "GET",
    });

    return response.ok;
  } catch {
    return false;
  }
}

export async function registerApi(data: RegisterData): Promise<AuthResponse> {
  const baseUrl = getApiBaseUrl();
  const url = `${baseUrl}/api/auth/register`;

  try {
    const response = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify(data),
    });

    if (!response.ok) {
      let errorMessage = "Registration failed. Please check your details and try again.";
      try {
        const errorJson = await response.json();
        if (errorJson && typeof errorJson.message === "string") {
          errorMessage = errorJson.message;
        }
      } catch {
        // Fallback to default message.
      }
      throw new ApiError(errorMessage, response.status);
    }

    return (await response.json()) as AuthResponse;
  } catch (error: unknown) {
    if (error instanceof DOMException && error.name === "AbortError") {
      throw error;
    }
    if (error instanceof Error && error.name === "AbortError") {
      throw error;
    }
    if (error instanceof ApiError) {
      throw error;
    }
    console.error("User registration request failed:", error);
    throw new ApiError(
      "Unable to connect to authentication service. Please ensure the backend is running.",
    );
  }
}

export async function loginApi(credentials: LoginCredentials): Promise<AuthResponse> {
  const baseUrl = getApiBaseUrl();
  const url = `${baseUrl}/api/auth/login`;

  try {
    const response = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify(credentials),
    });

    if (!response.ok) {
      let errorMessage = "Invalid email or password.";
      try {
        const errorJson = await response.json();
        if (errorJson && typeof errorJson.message === "string") {
          errorMessage = errorJson.message;
        }
      } catch {
        // Fallback to default message.
      }
      throw new ApiError(errorMessage, response.status);
    }

    return (await response.json()) as AuthResponse;
  } catch (error: unknown) {
    if (error instanceof DOMException && error.name === "AbortError") {
      throw error;
    }
    if (error instanceof Error && error.name === "AbortError") {
      throw error;
    }
    if (error instanceof ApiError) {
      throw error;
    }
    console.error("User login request failed:", error);
    throw new ApiError(
      "Unable to connect to authentication service. Please ensure the backend is running.",
    );
  }
}

export async function getMeApi(token: string): Promise<MeResponse> {
  const baseUrl = getApiBaseUrl();
  const url = `${baseUrl}/api/auth/me`;

  try {
    const response = await fetch(url, {
      method: "GET",
      headers: {
        Accept: "application/json",
        Authorization: `Bearer ${token}`,
      },
    });

    if (!response.ok) {
      if (response.status === 401) {
        notifyUnauthorizedResponse(token);
      }
      let errorMessage = "Failed to authenticate session.";
      try {
        const errorJson = await response.json();
        if (errorJson && typeof errorJson.message === "string") {
          errorMessage = errorJson.message;
        }
      } catch {
        // Fallback to default message.
      }
      throw new ApiError(errorMessage, response.status);
    }

    return (await response.json()) as MeResponse;
  } catch (error: unknown) {
    if (error instanceof DOMException && error.name === "AbortError") {
      throw error;
    }
    if (error instanceof Error && error.name === "AbortError") {
      throw error;
    }
    if (error instanceof ApiError) {
      throw error;
    }
    console.error("Session verification request failed:", error);
    throw new ApiError("Unable to verify user session.");
  }
}

export async function updateProfileApi(
  data: UpdateProfileData,
  token?: string,
): Promise<UpdateProfileResponse> {
  const authToken = token || getStoredToken();

  if (!authToken) {
    throw new ApiError(
      "Authentication token is required to update profile.",
      401,
    );
  }

  const baseUrl = getApiBaseUrl();
  const url = `${baseUrl}/api/auth/me`;

  try {
    const response = await fetch(url, {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
        Authorization: `Bearer ${authToken}`,
      },
      body: JSON.stringify(data),
    });

    if (!response.ok) {
      if (response.status === 401) {
        notifyUnauthorizedResponse(authToken);
      }
      let errorMessage = "Unable to update profile.";
      try {
        const errorJson = await response.json();
        if (errorJson && typeof errorJson.message === "string") {
          errorMessage = errorJson.message;
        }
      } catch {
        // Fallback to default message.
      }
      throw new ApiError(errorMessage, response.status);
    }

    return (await response.json()) as UpdateProfileResponse;
  } catch (error: unknown) {
    if (error instanceof DOMException && error.name === "AbortError") {
      throw error;
    }
    if (error instanceof Error && error.name === "AbortError") {
      throw error;
    }
    if (error instanceof ApiError) {
      throw error;
    }
    console.error("Profile update request failed:", error);
    throw new ApiError(
      "Unable to update profile. Please ensure the backend is running.",
    );
  }
}

export async function saveHistoryApi(
  payload: CreateHistoryPayload,
  token?: string,
): Promise<SaveHistoryResponse> {
  const authToken = token || getStoredToken();

  if (!authToken) {
    throw new ApiError(
      "Authentication token is required to save history.",
      401,
    );
  }

  const baseUrl = getApiBaseUrl();
  const url = `${baseUrl}/api/history`;

  try {
    const response = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
        Authorization: `Bearer ${authToken}`,
      },
      body: JSON.stringify(payload),
    });

    if (!response.ok) {
      if (response.status === 401) {
        notifyUnauthorizedResponse(authToken);
      }
      let errorMessage = "Failed to save interaction history.";
      try {
        const errorJson = await response.json();
        if (errorJson && typeof errorJson.message === "string") {
          errorMessage = errorJson.message;
        }
      } catch {
        // Fallback to default message.
      }
      throw new ApiError(errorMessage, response.status);
    }

    return (await response.json()) as SaveHistoryResponse;
  } catch (error: unknown) {
    if (error instanceof DOMException && error.name === "AbortError") {
      throw error;
    }
    if (error instanceof Error && error.name === "AbortError") {
      throw error;
    }
    if (error instanceof ApiError) {
      throw error;
    }
    console.error("Save interaction history request failed:", error);
    throw new ApiError(
      "Unable to save interaction history. Please ensure the backend is running.",
    );
  }
}

export async function getHistoryApi(
  page = 1,
  limit = 10,
  token?: string,
  signal?: AbortSignal,
): Promise<PaginatedHistoryResponse> {
  const authToken = token || getStoredToken();

  if (!authToken) {
    throw new ApiError(
      "Authentication token is required to retrieve interaction history.",
      401,
    );
  }

  const baseUrl = getApiBaseUrl();
  const url = `${baseUrl}/api/history?page=${encodeURIComponent(page)}&limit=${encodeURIComponent(limit)}`;

  try {
    const response = await fetch(url, {
      method: "GET",
      signal,
      headers: {
        Accept: "application/json",
        Authorization: `Bearer ${authToken}`,
      },
    });

    if (!response.ok) {
      if (response.status === 401) {
        notifyUnauthorizedResponse(authToken);
      }
      let errorMessage = "Unable to retrieve interaction history.";
      try {
        const errorJson = await response.json();
        if (errorJson && typeof errorJson.message === "string") {
          errorMessage = errorJson.message;
        }
      } catch {
        // Fallback to default message.
      }
      throw new ApiError(errorMessage, response.status);
    }

    return (await response.json()) as PaginatedHistoryResponse;
  } catch (error: unknown) {
    if (error instanceof DOMException && error.name === "AbortError") {
      throw error;
    }
    if (error instanceof Error && error.name === "AbortError") {
      throw error;
    }
    if (error instanceof ApiError) {
      throw error;
    }
    console.error("Fetch interaction history request failed:", error);
    throw new ApiError(
      "Unable to retrieve interaction history. Please ensure the backend is running.",
    );
  }
}

export async function getHistoryRecordApi(
  id: string,
  token?: string,
): Promise<HistoryRecord> {
  const trimmedId = id.trim();
  if (!trimmedId) {
    throw new ApiError("History record ID is required.");
  }

  const authToken = token || getStoredToken();
  if (!authToken) {
    throw new ApiError(
      "Authentication token is required to retrieve history record.",
      401,
    );
  }

  const baseUrl = getApiBaseUrl();
  const url = `${baseUrl}/api/history/${encodeURIComponent(trimmedId)}`;

  try {
    const response = await fetch(url, {
      method: "GET",
      headers: {
        Accept: "application/json",
        Authorization: `Bearer ${authToken}`,
      },
    });

    if (!response.ok) {
      if (response.status === 401) {
        notifyUnauthorizedResponse(authToken);
      }
      let errorMessage = "Unable to retrieve interaction history record.";
      try {
        const errorJson = await response.json();
        if (errorJson && typeof errorJson.message === "string") {
          errorMessage = errorJson.message;
        }
      } catch {
        // Fallback to default message.
      }
      throw new ApiError(errorMessage, response.status);
    }

    return (await response.json()) as HistoryRecord;
  } catch (error: unknown) {
    if (error instanceof DOMException && error.name === "AbortError") {
      throw error;
    }
    if (error instanceof Error && error.name === "AbortError") {
      throw error;
    }
    if (error instanceof ApiError) {
      throw error;
    }
    console.error("Fetch history record request failed:", error);
    throw new ApiError(
      "Unable to retrieve history record. Please ensure the backend is running.",
    );
  }
}

export async function deleteHistoryApi(
  id: string,
  token?: string,
): Promise<{ message: string }> {
  const trimmedId = id.trim();
  if (!trimmedId) {
    throw new ApiError("History record ID is required.");
  }

  const authToken = token || getStoredToken();
  if (!authToken) {
    throw new ApiError(
      "Authentication token is required to delete history record.",
      401,
    );
  }

  const baseUrl = getApiBaseUrl();
  const url = `${baseUrl}/api/history/${encodeURIComponent(trimmedId)}`;

  try {
    const response = await fetch(url, {
      method: "DELETE",
      headers: {
        Accept: "application/json",
        Authorization: `Bearer ${authToken}`,
      },
    });

    if (!response.ok) {
      if (response.status === 401) {
        notifyUnauthorizedResponse(authToken);
      }
      let errorMessage = "Unable to delete interaction history record.";
      try {
        const errorJson = await response.json();
        if (errorJson && typeof errorJson.message === "string") {
          errorMessage = errorJson.message;
        }
      } catch {
        // Fallback to default message.
      }
      throw new ApiError(errorMessage, response.status);
    }

    return (await response.json()) as { message: string };
  } catch (error: unknown) {
    if (error instanceof DOMException && error.name === "AbortError") {
      throw error;
    }
    if (error instanceof Error && error.name === "AbortError") {
      throw error;
    }
    if (error instanceof ApiError) {
      throw error;
    }
    console.error("Delete interaction history record failed:", error);
    throw new ApiError(
      "Unable to delete history record. Please ensure the backend is running.",
    );
  }
}