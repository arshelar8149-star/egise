import fs from "node:fs";
import path from "node:path";
import { StringDecoder } from "node:string_decoder";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

/**
 * Resolves the active RxNorm RRF directory from RXNORM_RRF_DIR when set,
 * falling back to the December 7, 2026 EGISE-Reference release folder.
 */
export function resolveRxNormRrfDir(): string {
  const configured = process.env.RXNORM_RRF_DIR?.trim();
  if (configured) {
    return configured;
  }
  return path.resolve(__dirname, "../../../../EGISE-Reference/rrf");
}

export const DEFAULT_RXNORM_RRF_DIR = resolveRxNormRrfDir();

export const RXNORM_SOURCE_NAME = "RxNorm";
export const RXNORM_SOURCE_VERSION =
  process.env.RXNORM_SOURCE_VERSION?.trim() || "2026-12-07";

/**
 * Authoritative RxNorm Term Type (TTY) precedence when multiple RXNCONSO rows share the same RXCUI.
 * Higher score wins so synonym/display TTYs (TMSY, PSN, SY) never shadow primary clinical concepts.
 */
export const RXNORM_TTY_PRIORITY: Record<string, number> = {
  IN: 100,
  SCD: 95,
  SBD: 90,
  PIN: 85,
  MIN: 80,
  SCDC: 75,
  SBDC: 70,
  BN: 65,
  GPCK: 60,
  BPCK: 55,
  DF: 50,
  DFG: 45,
  SCDF: 40,
  SBDF: 35,
  SCDG: 30,
  SBDG: 25,
  ET: 20,
  SY: 10,
  TMSY: 5,
  PSN: 4,
};

export type RxNormConsoConcept = {
  cui: string;
  rxNormCui: string;
  aui: string;
  tty: string;
  name: string;
  suppress: string;
};

export type RxNormRelEdge = {
  source: string;
  sourceType: string;
  name: string;
  target: string;
  targetType: string;
};

export type ParsedRxNormConsoData = {
  conceptsByCui: Map<string, RxNormConsoConcept>;
  conceptsByAui: Map<string, RxNormConsoConcept>;
  activeScdsByCui: Map<string, RxNormConsoConcept>;
  activeSbdsByCui: Map<string, RxNormConsoConcept>;
  activeBnsByCui: Map<string, RxNormConsoConcept>;
  activeInsByCui: Map<string, RxNormConsoConcept>;
  normalizedBnNames: Set<string>;
  ttyCollisionsResolvedCount: number;
};

export type DerivedDrugIngredientMapping = {
  drugRxNormCui: string;
  drugRxAui: string;
  ingredientRxNormCui: string;
  ingredientRxAui: string;
  drugName: string;
  ingredientName: string;
  drugTty: "SCD" | "SBD";
};

export type BrandProductEntry = {
  brandName: string;
  normalizedBrandName: string;
  sbdRxNormCui: string;
  sbdRxAui: string;
  displayName: string;
};

export type ValidatedScdBrandGroup = {
  scdRxNormCui: string;
  scdRxAui: string;
  scdDisplayName: string;
  brandNames: string[];
  brandProducts: BrandProductEntry[];
};

export type SbdToScdBrandDerivationResult = {
  totalActiveSbds: number;
  matchedSbdCount: number;
  unmatchedSbdCount: number;
  unmatchedSbdCuis: string[];
  ambiguousSbdToMultiScdCount: number;
  ambiguousSbdCuis: string[];
  unverifiedBrandTokensCount: number;
  scdsWithBrandsCount: number;
  scdsWithSingleBrandCount: number;
  scdsWithMultipleBrandsCount: number;
  linksByScdCui: Map<string, ValidatedScdBrandGroup>;
  sbdAuiToCui: Map<string, string>;
};

export function normalizeBrandKey(value?: string | null): string {
  return String(value ?? "")
    .normalize("NFKC")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ");
}

function getConceptSelectionScore(tty: string, suppress: string): number {
  const suppressWeight = suppress === "N" ? 1000 : suppress === "E" ? 100 : 0;
  const ttyWeight = RXNORM_TTY_PRIORITY[tty] ?? 1;
  return suppressWeight + ttyWeight;
}

const RELEVANT_RXNREL_NAMES = new Set([
  "consists_of",
  "has_ingredient",
  "ingredient_of",
  "has_active_ingredient",
  "active_ingredient_of",
  "tradename_of",
  "has_tradename",
]);

function forEachLineSync(
  filePath: string,
  onLine: (line: string) => void,
): void {
  const fd = fs.openSync(filePath, "r");
  const chunkSize = 1024 * 1024;
  const buffer = Buffer.allocUnsafe(chunkSize);
  const decoder = new StringDecoder("utf8");
  let remainder = "";

  try {
    let bytesRead = 0;
    while ((bytesRead = fs.readSync(fd, buffer, 0, chunkSize, null)) > 0) {
      const text = remainder + decoder.write(buffer.subarray(0, bytesRead));
      const lines = text.split(/\r?\n/);
      remainder = lines.pop() ?? "";
      for (const line of lines) {
        if (line) onLine(line);
      }
    }
    const tail = remainder + decoder.end();
    if (tail) {
      for (const line of tail.split(/\r?\n/)) {
        if (line) onLine(line);
      }
    }
  } finally {
    fs.closeSync(fd);
  }
}

/**
 * Parses RXNCONSO.RRF using authoritative TTY priority and SUPPRESS=N precedence
 * so TMSY/PSN/SY rows never shadow SCD, SBD, IN, SCDC, SBDC, or BN concepts.
 */
export function parseRxNormConsoFile(
  consoPath = path.join(resolveRxNormRrfDir(), "RXNCONSO.RRF"),
): ParsedRxNormConsoData {
  if (!fs.existsSync(consoPath)) {
    throw new Error(`RXNCONSO.RRF not found at ${consoPath}`);
  }

  const conceptsByCui = new Map<string, RxNormConsoConcept>();
  const conceptScoresByCui = new Map<string, number>();
  const conceptsByAui = new Map<string, RxNormConsoConcept>();
  const activeScdsByCui = new Map<string, RxNormConsoConcept>();
  const activeSbdsByCui = new Map<string, RxNormConsoConcept>();
  const activeBnsByCui = new Map<string, RxNormConsoConcept>();
  const activeInsByCui = new Map<string, RxNormConsoConcept>();
  const normalizedBnNames = new Set<string>();
  let ttyCollisionsResolvedCount = 0;

  forEachLineSync(consoPath, (line) => {
    if (!line.includes("|RXNORM|")) return;
    const fields = line.split("|");
    // RXNCONSO columns: [0]=RXCUI, [7]=RXAUI, [11]=SAB, [12]=TTY, [14]=STR, [16]=SUPPRESS
    const cui = fields[0]?.trim();
    const aui = fields[7]?.trim();
    const source = fields[11]?.trim();
    const tty = fields[12]?.trim();
    const name = fields[14]?.trim();
    const suppress = fields[16]?.trim() ?? "";

    if (
      source !== "RXNORM" ||
      !cui ||
      !aui ||
      !tty ||
      !name ||
      suppress === "O" ||
      suppress === "Y"
    ) {
      return;
    }

    const concept: RxNormConsoConcept = {
      cui,
      rxNormCui: cui,
      aui,
      tty,
      name,
      suppress,
    };

    const existingConcept = conceptsByCui.get(cui);
    const existingScore = conceptScoresByCui.get(cui) ?? -1;
    const nextScore = getConceptSelectionScore(tty, suppress);

    if (!existingConcept || nextScore > existingScore) {
      if (existingConcept && existingConcept.tty !== tty) {
        ttyCollisionsResolvedCount++;
      }
      conceptsByCui.set(cui, concept);
      conceptScoresByCui.set(cui, nextScore);
    }

    conceptsByAui.set(aui, concept);

    if (suppress === "N") {
      if (tty === "SCD" && !activeScdsByCui.has(cui)) {
        activeScdsByCui.set(cui, concept);
      } else if (tty === "SBD" && !activeSbdsByCui.has(cui)) {
        activeSbdsByCui.set(cui, concept);
      } else if (tty === "BN") {
        if (!activeBnsByCui.has(cui)) {
          activeBnsByCui.set(cui, concept);
        }
        normalizedBnNames.add(normalizeBrandKey(name));
      } else if (tty === "IN" && !activeInsByCui.has(cui)) {
        activeInsByCui.set(cui, concept);
      }
    }
  });

  return {
    conceptsByCui,
    conceptsByAui,
    activeScdsByCui,
    activeSbdsByCui,
    activeBnsByCui,
    activeInsByCui,
    normalizedBnNames,
    ttyCollisionsResolvedCount,
  };
}

/**
 * Parses RXNREL.RRF for authoritative SAB=RXNORM relationship edges.
 */
export function parseRxNormRelFile(
  relPath = path.join(resolveRxNormRrfDir(), "RXNREL.RRF"),
): RxNormRelEdge[] {
  if (!fs.existsSync(relPath)) {
    throw new Error(`RXNREL.RRF not found at ${relPath}`);
  }

  const relationships: RxNormRelEdge[] = [];

  forEachLineSync(relPath, (line) => {
    if (!line.includes("|RXNORM|")) return;
    const fields = line.split("|");
    if (fields[10] !== "RXNORM") return;

    // Route endpoints by STYPE: AUI uses fields[1]/fields[5], CUI uses fields[0]/fields[4].
    const sourceType = fields[2];
    const targetType = fields[6];
    const source = sourceType === "AUI" ? fields[1] : fields[0];
    const target = targetType === "AUI" ? fields[5] : fields[4];
    const name = fields[7];

    if (!source || !target || !RELEVANT_RXNREL_NAMES.has(name)) return;
    relationships.push({
      source,
      sourceType,
      name,
      target,
      targetType,
    });
  });

  return relationships;
}

function resolveConceptEndpoint(
  identifier: string,
  type: string,
  conso: ParsedRxNormConsoData,
): RxNormConsoConcept | undefined {
  if (type === "CUI") return conso.conceptsByCui.get(identifier);
  if (type === "AUI") return conso.conceptsByAui.get(identifier);
  return undefined;
}

/**
 * Derives authoritative drug-to-active-ingredient mappings (SCD + SBD -> IN)
 * using consists_of -> has_ingredient/ingredient_of/has_active_ingredient/active_ingredient_of.
 */
export function deriveDrugIngredientMappings(
  conso: ParsedRxNormConsoData,
  relationships: RxNormRelEdge[],
): {
  mappings: Map<string, DerivedDrugIngredientMapping>;
  uniqueScdConcepts: number;
  uniqueSbdConcepts: number;
  scdMappingsCount: number;
  sbdMappingsCount: number;
} {
  const productToComponents = new Map<string, Set<string>>();
  for (const rel of relationships) {
    if (rel.name !== "consists_of") continue;
    const left = resolveConceptEndpoint(rel.source, rel.sourceType, conso);
    const right = resolveConceptEndpoint(rel.target, rel.targetType, conso);
    if (!left || !right) continue;

    const pairs: [RxNormConsoConcept, RxNormConsoConcept][] = [
      [left, right],
      [right, left],
    ];
    for (const [product, component] of pairs) {
      if (
        !["SCD", "SBD"].includes(product.tty) ||
        !["SCDC", "SBDC"].includes(component.tty)
      ) {
        continue;
      }
      const components = productToComponents.get(product.cui) ?? new Set<string>();
      components.add(component.cui);
      productToComponents.set(product.cui, components);
    }
  }

  const componentIngredients = new Map<string, Set<string>>();
  const ingredientRelations = new Set([
    "has_ingredient",
    "ingredient_of",
    "has_active_ingredient",
    "active_ingredient_of",
  ]);
  for (const rel of relationships) {
    if (!ingredientRelations.has(rel.name)) continue;
    const left = resolveConceptEndpoint(rel.source, rel.sourceType, conso);
    const right = resolveConceptEndpoint(rel.target, rel.targetType, conso);
    if (!left || !right) continue;

    const pairs: [RxNormConsoConcept, RxNormConsoConcept][] = [
      [left, right],
      [right, left],
    ];
    for (const [component, ingredient] of pairs) {
      if (
        !["SCDC", "SBDC", "SCD", "SBD"].includes(component.tty) ||
        ingredient.tty !== "IN"
      ) {
        continue;
      }
      const ingredients =
        componentIngredients.get(component.cui) ?? new Set<string>();
      ingredients.add(ingredient.cui);
      componentIngredients.set(component.cui, ingredients);
    }
  }

  const mappings = new Map<string, DerivedDrugIngredientMapping>();
  const mappedScdCuis = new Set<string>();
  const mappedSbdCuis = new Set<string>();
  let scdMappingsCount = 0;
  let sbdMappingsCount = 0;

  for (const drug of conso.conceptsByCui.values()) {
    if (drug.tty !== "SCD" && drug.tty !== "SBD") continue;
    const drugTty = drug.tty;

    const componentCuis = productToComponents.get(drug.cui) ?? new Set<string>();
    // Some releases attach an ingredient edge directly to the clinical/branded product.
    componentCuis.add(drug.cui);

    for (const componentCui of componentCuis) {
      const ingredientCuis =
        componentIngredients.get(componentCui) ?? new Set<string>();
      for (const ingredientCui of ingredientCuis) {
        const ingredient =
          conso.activeInsByCui.get(ingredientCui) ??
          conso.conceptsByCui.get(ingredientCui);
        if (!ingredient || ingredient.tty !== "IN") continue;

        const key = `${drug.cui}|${ingredient.cui}`;
        if (!mappings.has(key)) {
          mappings.set(key, {
            drugRxNormCui: drug.cui,
            drugRxAui: drug.aui,
            ingredientRxNormCui: ingredient.cui,
            ingredientRxAui: ingredient.aui,
            drugName: drug.name,
            ingredientName: ingredient.name,
            drugTty,
          });
          if (drugTty === "SCD") {
            mappedScdCuis.add(drug.cui);
            scdMappingsCount++;
          } else {
            mappedSbdCuis.add(drug.cui);
            sbdMappingsCount++;
          }
        }
      }
    }
  }

  return {
    mappings,
    uniqueScdConcepts: mappedScdCuis.size,
    uniqueSbdConcepts: mappedSbdCuis.size,
    scdMappingsCount,
    sbdMappingsCount,
  };
}

/**
 * Extracts a trailing bracketed brand token from a validated RxNorm SBD concept name.
 * Rejects non-SBD concepts or strings without an explicit trailing [Brand] segment.
 */
export function extractBrandTokenFromSbdName(
  sbdDisplayName?: string | null,
): string | undefined {
  const raw = String(sbdDisplayName ?? "").trim();
  if (!raw) return undefined;
  const match = raw.match(/\s*\[([^\]]+)\]\s*$/);
  const token = match?.[1]?.trim();
  return token || undefined;
}

/**
 * Builds validated 1-to-1 SBD -> SCD brand mappings using authoritative RXNREL
 * tradename_of / has_tradename relationships without heuristic string matching.
 */
export function deriveValidatedSbdToScdBrands(
  conso: ParsedRxNormConsoData,
  relationships: RxNormRelEdge[],
  catalogScdCuis?: Set<string>,
): SbdToScdBrandDerivationResult {
  const sbdToScds = new Map<string, Set<string>>();
  const sbdAuiToCui = new Map<string, string>();

  for (const [cui, sbd] of conso.activeSbdsByCui.entries()) {
    sbdAuiToCui.set(sbd.aui, cui);
  }

  for (const rel of relationships) {
    if (rel.name !== "tradename_of" && rel.name !== "has_tradename") continue;
    const left = resolveConceptEndpoint(rel.source, rel.sourceType, conso);
    const right = resolveConceptEndpoint(rel.target, rel.targetType, conso);
    if (!left || !right) continue;

    let sbd: RxNormConsoConcept | undefined;
    let scd: RxNormConsoConcept | undefined;
    if (left.tty === "SBD" && right.tty === "SCD") {
      sbd = left;
      scd = right;
    } else if (left.tty === "SCD" && right.tty === "SBD") {
      scd = left;
      sbd = right;
    }

    if (!sbd || !scd) continue;
    if (sbd.suppress !== "N" || scd.suppress !== "N") continue;
    if (!conso.activeSbdsByCui.has(sbd.cui) || !conso.activeScdsByCui.has(scd.cui)) {
      continue;
    }
    if (catalogScdCuis && !catalogScdCuis.has(scd.cui)) {
      continue;
    }

    const targets = sbdToScds.get(sbd.cui) ?? new Set<string>();
    targets.add(scd.cui);
    sbdToScds.set(sbd.cui, targets);
  }

  const linksByScdCui = new Map<string, ValidatedScdBrandGroup>();
  const unmatchedSbdCuis: string[] = [];
  const ambiguousSbdCuis: string[] = [];
  let matchedSbdCount = 0;
  let unverifiedBrandTokensCount = 0;

  for (const [sbdCui, sbd] of conso.activeSbdsByCui.entries()) {
    const linkedScdCuis = sbdToScds.get(sbdCui);
    if (!linkedScdCuis || linkedScdCuis.size === 0) {
      unmatchedSbdCuis.push(sbdCui);
      continue;
    }

    // Strict non-heuristic rule: refuse ambiguous SBD->multiple-SCD links.
    if (linkedScdCuis.size > 1) {
      ambiguousSbdCuis.push(sbdCui);
      continue;
    }

    const [scdCui] = [...linkedScdCuis];
    const scd = conso.activeScdsByCui.get(scdCui);
    if (!scd) {
      unmatchedSbdCuis.push(sbdCui);
      continue;
    }

    const brandName = extractBrandTokenFromSbdName(sbd.name);
    if (!brandName) {
      unverifiedBrandTokensCount++;
      continue;
    }

    matchedSbdCount++;

    let group = linksByScdCui.get(scdCui);
    if (!group) {
      group = {
        scdRxNormCui: scd.cui,
        scdRxAui: scd.aui,
        scdDisplayName: scd.name,
        brandNames: [],
        brandProducts: [],
      };
      linksByScdCui.set(scdCui, group);
    }

    const normalizedBrandName = normalizeBrandKey(brandName);
    if (!group.brandNames.some((b) => normalizeBrandKey(b) === normalizedBrandName)) {
      group.brandNames.push(brandName);
    }

    if (!group.brandProducts.some((p) => p.sbdRxNormCui === sbd.cui)) {
      group.brandProducts.push({
        brandName,
        normalizedBrandName,
        sbdRxNormCui: sbd.cui,
        sbdRxAui: sbd.aui,
        displayName: sbd.name,
      });
    }
  }

  let scdsWithSingleBrandCount = 0;
  let scdsWithMultipleBrandsCount = 0;
  for (const group of linksByScdCui.values()) {
    group.brandNames.sort((a, b) => a.localeCompare(b));
    group.brandProducts.sort((a, b) =>
      a.brandName.localeCompare(b.brandName) ||
      a.displayName.localeCompare(b.displayName),
    );
    if (group.brandNames.length === 1) {
      scdsWithSingleBrandCount++;
    } else if (group.brandNames.length > 1) {
      scdsWithMultipleBrandsCount++;
    }
  }

  return {
    totalActiveSbds: conso.activeSbdsByCui.size,
    matchedSbdCount,
    unmatchedSbdCount: unmatchedSbdCuis.length,
    unmatchedSbdCuis,
    ambiguousSbdToMultiScdCount: ambiguousSbdCuis.length,
    ambiguousSbdCuis,
    unverifiedBrandTokensCount,
    scdsWithBrandsCount: linksByScdCui.size,
    scdsWithSingleBrandCount,
    scdsWithMultipleBrandsCount,
    linksByScdCui,
    sbdAuiToCui,
  };
}
