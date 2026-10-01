import { getApiBaseUrl } from "../lib/utils";
import type { AnalysisResponse, DosageFormCategory, DrugSearchResult } from "../types";

export class ApiError extends Error {
  constructor(
    message: string,
    public status?: number,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

export type DrugInformation = {
  displayName: string;
  genericName?: string;
  brandNames: string[];
  synonyms: string[];
  rxNormCui?: string;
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
): Promise<DrugInformation> {
  const trimmed = rxNormCui.trim();

  if (!trimmed) {
    throw new ApiError("RxNorm CUI is required.");
  }

  const baseUrl = getApiBaseUrl();
  const url = `${baseUrl}/api/drugs/${encodeURIComponent(trimmed)}`;

  try {
    const response = await fetch(url, {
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
    if (error instanceof ApiError) {
      throw error;
    }

    console.error("Drug information request failed:", error);

    throw new ApiError(
      "Unable to retrieve medication information. Please ensure the backend server is running.",
    );
  }
}

export async function checkInteractions(
  rxNormCuis: string[],
): Promise<AnalysisResponse> {
  if (!rxNormCuis || rxNormCuis.length < 2) {
    throw new ApiError(
      "At least two medications are required for polypharmacy analysis.",
    );
  }

  const baseUrl = getApiBaseUrl();
  const url = `${baseUrl}/api/interactions/check`;

  try {
    const response = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify({ rxNormCuis }),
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
    if (error instanceof ApiError) {
      throw error;
    }

    console.error("Polypharmacy analysis request failed:", error);

    throw new ApiError(
      "Unable to complete interaction analysis. Please ensure the backend server and database are running.",
    );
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