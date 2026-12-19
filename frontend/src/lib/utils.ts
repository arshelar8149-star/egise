import type {
  DDInterLevel,
  InteractionResult,
  Medication,
  MedicationPair,
  PairResult,
  RiskLevel,
} from "../types";

export function getApiBaseUrl(): string {
  const envUrl = import.meta.env.VITE_API_BASE_URL;

  if (typeof envUrl === "string" && envUrl.trim().length > 0) {
    return envUrl.trim().replace(/\/+$/, "");
  }

  const hostname = window.location.hostname;

  if (hostname === "localhost" || hostname === "127.0.0.1") {
    return "http://localhost:3000";
  }

  return "https://egise.onrender.com";
}

export function getRiskLevel(interaction?: InteractionResult): RiskLevel {
  if (!interaction) {
    return "None";
  }

  if (interaction.maxPrr >= 10 || interaction.eventCount >= 500) {
    return "High";
  }

  if (interaction.maxPrr >= 3 || interaction.eventCount >= 100) {
    return "Moderate";
  }

  return "Lower";
}

export function getMedicationSelectionKey(item: {
  selectionKey?: string;
  rxNormCui: string;
  conceptType?: "SCD" | "SBD";
  identifierNamespace?: string;
  selectedBrand?: string;
  brandName?: string;
}): string {
  if (item.selectionKey && item.selectionKey.trim()) {
    return item.selectionKey.trim();
  }
  const brand = (item.selectedBrand ?? item.brandName ?? "").trim();
  return `${item.conceptType ?? ""}:${item.identifierNamespace ?? "unknown"}:${item.rxNormCui}:${brand}`;
}

export function getCleanGenericProductName(name?: string | null): string {
  const raw = String(name ?? "").trim();
  if (!raw) return "";
  return raw.replace(/\s*\[([^\]]+)\]\s*$/, "").trim() || raw;
}

export function getBrandDisplayState(item: {
  selectedBrand?: string;
  brandName?: string;
  brandLabel?: string;
  name?: string;
  displayName?: string;
}): {
  brandName?: string;
  label: string;
  isIdentified: boolean;
} {
  const explicitBrand = String(
    item.selectedBrand ?? item.brandName ?? item.brandLabel ?? "",
  ).trim();
  if (explicitBrand) {
    return {
      brandName: explicitBrand,
      label: explicitBrand,
      isIdentified: true,
    };
  }

  const rawDisplay = String(item.displayName ?? item.name ?? "").trim();
  const trailingMatch = rawDisplay.match(/\s*\[([^\]]+)\]\s*$/);
  const bracketBrand = trailingMatch?.[1]?.trim();
  if (bracketBrand) {
    return {
      brandName: bracketBrand,
      label: bracketBrand,
      isIdentified: true,
    };
  }

  return {
    brandName: undefined,
    label: "Brand not identified",
    isIdentified: false,
  };
}

export function findPairResultForPair(
  pairResults: PairResult[],
  first: Medication,
  second: Medication,
): PairResult | undefined {
  const firstKey = getMedicationSelectionKey(first);
  const secondKey = getMedicationSelectionKey(second);

  const byKey = pairResults.find(
    (pair) =>
      pair.firstSelectionKey &&
      pair.secondSelectionKey &&
      ((pair.firstSelectionKey === firstKey &&
        pair.secondSelectionKey === secondKey) ||
        (pair.firstSelectionKey === secondKey &&
          pair.secondSelectionKey === firstKey)),
  );
  if (byKey) {
    return byKey;
  }

  return pairResults.find(
    (pair) =>
      (pair.firstMedicationRxNormCui === first.rxNormCui &&
        pair.secondMedicationRxNormCui === second.rxNormCui) ||
      (pair.firstMedicationRxNormCui === second.rxNormCui &&
        pair.secondMedicationRxNormCui === first.rxNormCui),
  );
}

export function generateUniquePairs(
  medications: Medication[],
): MedicationPair[] {
  const pairs: MedicationPair[] = [];
  for (let i = 0; i < medications.length; i++) {
    for (let j = i + 1; j < medications.length; j++) {
      pairs.push({
        first: medications[i],
        second: medications[j],
      });
    }
  }
  return pairs;
}

export function getDDInterBadgeClass(level: DDInterLevel): string {
  switch (level) {
    case "Major":
      return "bg-rose-950/80 text-rose-300 border border-rose-800/80 shadow-rose-950/30";
    case "Moderate":
      return "bg-amber-950/80 text-amber-300 border border-amber-800/80 shadow-amber-950/30";
    case "Minor":
      return "bg-yellow-950/80 text-yellow-300 border border-yellow-800/80 shadow-yellow-950/30";
    case "Unknown":
    default:
      return "bg-slate-800/90 text-slate-300 border border-slate-700 shadow-slate-900/30";
  }
}

export function getRiskLevelBadgeClass(risk: RiskLevel): string {
  switch (risk) {
    case "High":
      return "bg-rose-950/80 text-rose-300 border border-rose-800/80";
    case "Moderate":
      return "bg-amber-950/80 text-amber-300 border border-amber-800/80";
    case "Lower":
      return "bg-yellow-950/80 text-yellow-300 border border-yellow-800/80";
    case "None":
    default:
      return "bg-slate-800/90 text-slate-400 border border-slate-700/80";
  }
}

export function cn(...classes: (string | boolean | undefined | null)[]): string {
  return classes.filter(Boolean).join(" ");
}

/**
 * Validates that an external URL uses an explicit http: or https: protocol.
 * Returns undefined for javascript:, data:, relative, or malformed URLs.
 */
export function safeHttpUrl(url?: string | null): string | undefined {
  if (typeof url !== "string") return undefined;
  const trimmed = url.trim();
  if (!trimmed) return undefined;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === "https:" || parsed.protocol === "http:") {
      return parsed.toString();
    }
    return undefined;
  } catch {
    return undefined;
  }
}
