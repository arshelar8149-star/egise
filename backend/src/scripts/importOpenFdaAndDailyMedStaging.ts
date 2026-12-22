/**
 * Phase 8.2 — Resumable, Dry-Run-By-Default openFDA Bulk JSON + Selective DailyMed XML Gap-Fill Pipeline.
 *
 * SAFETY:
 * - DRY-RUN BY DEFAULT. Zero MongoDB writes unless BOTH `--staging` AND `--apply` are passed.
 * - Explicitly refuses any non-`_staging` collection target. Never modifies live `dailymedevidence`.
 * - Downloads/caches openFDA bulk JSON ZIPs into `D:\aegis-openfda-cache` (outside Git repo, never on `C:`).
 * - Supports HTTP Range resumable downloads, retry with exponential backoff, ZIP integrity validation,
 *   and per-partition record-count validation.
 * - Zero new npm dependencies. Public-domain licensing only (openFDA CC0 1.0 + NLM DailyMed).
 *
 * Usage:
 *   npx tsx src/scripts/importOpenFdaAndDailyMedStaging.ts                         # Full dry-run (openFDA + DailyMed gap-fill)
 *   npx tsx src/scripts/importOpenFdaAndDailyMedStaging.ts --limit-partitions=2    # Fast dry-run smoke test
 *   npx tsx src/scripts/importOpenFdaAndDailyMedStaging.ts --skip-dailymed-gapfill # openFDA only dry-run
 *   npx tsx src/scripts/importOpenFdaAndDailyMedStaging.ts --staging --apply       # Write to *_staging ONLY (requires explicit authorization)
 */

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { Readable } from "node:stream";
import "dotenv/config";
import mongoose from "mongoose";
import {
  DAILYMED_EVIDENCE_V2_INDEX_SPECS,
  DAILYMED_EVIDENCE_V2_STAGING_COLLECTION,
  DailyMedEvidenceV2StagingModel,
  EVIDENCE_V2_ATTRIBUTION_DAILYMED,
  EVIDENCE_V2_ATTRIBUTION_OPENFDA,
  type DailyMedEvidenceV2Section,
  type DailyMedEvidenceV2Staging,
  type EvidenceV2IdentityMethod,
  type EvidenceV2ProductType,
} from "../models/dailyMedEvidenceV2Staging.js";
import {
  DRUG_INTERACTION_TABLE_INDEX_SPECS,
  DRUG_INTERACTION_TABLE_STAGING_COLLECTION,
  DrugInteractionTableStagingModel,
  type DrugInteractionTableStaging,
} from "../models/drugInteractionTableStaging.js";
import { getDDInterNameLookupCandidates } from "../routes/interactionRoutes.js";
import {
  extractDailyMedSections,
  findDailyMedLabelsByIngredientName,
  findDailyMedLabelsByRxCui,
  fetchDailyMedLabelXml,
  inferDailyMedLabelFormulation,
  isCombinationDailyMedLabel,
  type DailyMedLabel,
} from "../services/dailymedService.js";
import {
  extractDosageModificationSubsection25,
  getLabelRouteGroup,
  makeDdinterPairKey,
  parseHtmlInteractionTables,
  parseXmlInteractionTables,
  REPACKAGER_TITLE_RE,
  scoreCanonicalLabelCandidate,
} from "../services/interactionTableParser.js";

const DEFAULT_CACHE_DIR = "D:\\aegis-openfda-cache";
const MAX_LABELS_PER_ROUTE_GROUP = 1;
const MAX_LABELS_PER_INGREDIENT = 3;
const MAX_DOWNLOAD_RETRIES = 3;

const OPENFDA_SECTION_MAP: ReadonlyArray<{
  jsonKey: string;
  sectionKey: string;
  title: string;
}> = [
  { jsonKey: "boxed_warning", sectionKey: "boxed_warning", title: "BOXED WARNING" },
  { jsonKey: "dosage_and_administration", sectionKey: "2", title: "2 DOSAGE AND ADMINISTRATION" },
  { jsonKey: "contraindications", sectionKey: "4", title: "4 CONTRAINDICATIONS" },
  { jsonKey: "warnings_and_cautions", sectionKey: "5", title: "5 WARNINGS AND PRECAUTIONS" },
  { jsonKey: "warnings", sectionKey: "5_legacy", title: "WARNINGS" },
  { jsonKey: "precautions", sectionKey: "5_precautions", title: "PRECAUTIONS" },
  { jsonKey: "adverse_reactions", sectionKey: "6", title: "6 ADVERSE REACTIONS" },
  { jsonKey: "drug_interactions", sectionKey: "7", title: "7 DRUG INTERACTIONS" },
  { jsonKey: "use_in_specific_populations", sectionKey: "8", title: "8 USE IN SPECIFIC POPULATIONS" },
  { jsonKey: "pregnancy", sectionKey: "8.1", title: "8.1 Pregnancy" },
  { jsonKey: "pediatric_use", sectionKey: "8.4", title: "8.4 Pediatric Use" },
  { jsonKey: "geriatric_use", sectionKey: "8.5", title: "8.5 Geriatric Use" },
  { jsonKey: "mechanism_of_action", sectionKey: "12.1", title: "12.1 Mechanism of Action" },
  { jsonKey: "pharmacodynamics", sectionKey: "12.2", title: "12.2 Pharmacodynamics" },
  { jsonKey: "pharmacokinetics", sectionKey: "12.3", title: "12.3 Pharmacokinetics" },
  { jsonKey: "clinical_pharmacology", sectionKey: "12", title: "12 CLINICAL PHARMACOLOGY" },
  { jsonKey: "clinical_studies", sectionKey: "14", title: "14 CLINICAL STUDIES" },
  { jsonKey: "information_for_patients", sectionKey: "17", title: "17 PATIENT COUNSELING INFORMATION" },
];

const DAILYMED_KEEP_SECTION_RE =
  /^(?:2\.5\b|4(?:\.|\b)|5(?:\.|\b)|6(?:\.|\b)|7(?:\.|\b)|8(?:\.|\b)|12(?:\.|\b)|14(?:\.|\b)|17(?:\.|\b)|BOXED|WARNING|PRECAUTIONS|CONTRAINDICATIONS|DRUG INTERACTIONS|ADVERSE REACTIONS|CLINICAL PHARMACOLOGY|PATIENT COUNSELING)/i;

type CliOptions = {
  staging: boolean;
  apply: boolean;
  cacheDir: string;
  limitPartitions: number | null;
  skipDailyMedGapFill: boolean;
  keepExtractedJson: boolean;
};

function parseCliArgs(argv: readonly string[]): CliOptions {
  const opts: CliOptions = {
    staging: argv.includes("--staging"),
    apply: argv.includes("--apply"),
    cacheDir: DEFAULT_CACHE_DIR,
    limitPartitions: null,
    skipDailyMedGapFill: argv.includes("--skip-dailymed-gapfill"),
    keepExtractedJson: argv.includes("--keep-extracted"),
  };
  for (const arg of argv) {
    if (arg.startsWith("--cache-dir=")) {
      opts.cacheDir = arg.slice("--cache-dir=".length).trim() || DEFAULT_CACHE_DIR;
    } else if (arg.startsWith("--limit-partitions=")) {
      const n = Number(arg.slice("--limit-partitions=".length));
      if (Number.isFinite(n) && n > 0) opts.limitPartitions = Math.floor(n);
    }
  }
  return opts;
}

/**
 * Guardrail: refuse writing into `C:` to protect system drive headroom.
 */
function assertCacheDriveNotC(cacheDir: string): void {
  const resolved = path.resolve(cacheDir);
  if (/^[cC]:\\/.test(resolved)) {
    throw new Error(`SAFETY BLOCK: Bulk cache directory '${resolved}' cannot reside on C:. Use D: or E:.`);
  }
}

/**
 * Safety gate: refuses production writes or any non-`_staging` collection target.
 */
export function assertStagingWriteSafety(
  opts: Pick<CliOptions, "staging" | "apply">,
  targetCollections: readonly string[],
): { shouldWrite: boolean } {
  if (!opts.apply) {
    return { shouldWrite: false };
  }
  if (!opts.staging) {
    throw new Error("SAFETY BLOCK: --apply requires explicit --staging flag. Production writes are prohibited.");
  }
  for (const col of targetCollections) {
    if (!col.endsWith("_staging")) {
      throw new Error(`SAFETY BLOCK: Refusing write to non-staging collection '${col}'.`);
    }
  }
  return { shouldWrite: true };
}

/**
 * Zero-dependency streaming reader for openFDA JSON files (`{ "meta": ..., "results": [ {...}, {...} ] }`).
 * Yields one parsed record at a time keeping peak memory low across 1+ GB partitions.
 */
export async function streamOpenFdaJsonFile(
  filePath: string,
  onRecord: (rec: Record<string, any>) => void,
): Promise<{ count: number; parseErrors: number }> {
  return await new Promise<{ count: number; parseErrors: number }>((resolve, reject) => {
    const stream = fs.createReadStream(filePath, { encoding: "utf8", highWaterMark: 256 * 1024 });
    let inResultsArray = false;
    let headerBuf = "";
    let depth = 0;
    let inString = false;
    let escaped = false;
    let objChunks: string[] = [];
    let count = 0;
    let parseErrors = 0;
    let finished = false;

    const handleChunk = (chunk: string) => {
      if (!inResultsArray) {
        headerBuf += chunk;
        const marker = headerBuf.indexOf('"results"');
        if (marker < 0) {
          if (headerBuf.length > 4096) headerBuf = headerBuf.slice(-1024);
          return;
        }
        const bracketIdx = headerBuf.indexOf("[", marker);
        if (bracketIdx < 0) return;
        inResultsArray = true;
        chunk = headerBuf.slice(bracketIdx + 1);
        headerBuf = "";
      }

      let objStart = depth > 0 ? 0 : -1;
      for (let i = 0; i < chunk.length; i++) {
        const ch = chunk[i];
        if (inString) {
          if (escaped) {
            escaped = false;
          } else if (ch === "\\") {
            escaped = true;
          } else if (ch === '"') {
            inString = false;
          }
          continue;
        }

        if (ch === '"') {
          inString = true;
          continue;
        }

        if (ch === "{") {
          if (depth === 0) {
            objStart = i;
            objChunks = [];
          }
          depth++;
        } else if (ch === "}") {
          depth--;
          if (depth === 0 && objStart >= 0) {
            objChunks.push(chunk.slice(objStart, i + 1));
            const rawObj = objChunks.join("");
            objChunks = [];
            objStart = -1;
            try {
              const parsed = JSON.parse(rawObj) as Record<string, any>;
              onRecord(parsed);
              count++;
            } catch {
              parseErrors++;
            }
          }
        } else if (depth === 0 && ch === "]") {
          finished = true;
          stream.destroy();
          resolve({ count, parseErrors });
          return;
        }
      }

      if (depth > 0 && objStart >= 0) {
        objChunks.push(chunk.slice(objStart));
      }
    };

    stream.on("data", (chunk: string | Buffer) => {
      if (!finished) handleChunk(typeof chunk === "string" ? chunk : chunk.toString("utf8"));
    });
    stream.on("error", (err) => {
      if (!finished) reject(err);
    });
    stream.on("end", () => {
      if (!finished) resolve({ count, parseErrors });
    });
  });
}

/**
 * Checks ZIP header (`PK\x03\x04`) and End-of-Central-Directory signature (`PK\x05\x06`)
 * inside the trailing 65 KB so truncated or corrupt downloads are caught immediately.
 */
function verifyZipArchiveIntegrity(zipPath: string, expectedSizeMb?: number): {
  valid: boolean;
  sizeBytes: number;
  reason: string;
} {
  if (!fs.existsSync(zipPath)) {
    return { valid: false, sizeBytes: 0, reason: "missing" };
  }
  const sizeBytes = fs.statSync(zipPath).size;
  if (sizeBytes < 22) {
    return { valid: false, sizeBytes, reason: "too_small" };
  }
  const fd = fs.openSync(zipPath, "r");
  try {
    const head = Buffer.alloc(4);
    fs.readSync(fd, head, 0, 4, 0);
    if (head[0] !== 0x50 || head[1] !== 0x4b || head[2] !== 0x03 || head[3] !== 0x04) {
      return { valid: false, sizeBytes, reason: "invalid_zip_magic" };
    }
    const tailLen = Math.min(sizeBytes, 65_557);
    const tail = Buffer.alloc(tailLen);
    fs.readSync(fd, tail, 0, tailLen, sizeBytes - tailLen);
    const eocd = Buffer.from([0x50, 0x4b, 0x05, 0x06]);
    if (tail.lastIndexOf(eocd) < 0) {
      return { valid: false, sizeBytes, reason: "missing_zip_eocd" };
    }
  } finally {
    fs.closeSync(fd);
  }
  if (expectedSizeMb && expectedSizeMb > 0) {
    const actualMb = sizeBytes / 1_048_576;
    const relDiff = Math.abs(actualMb - expectedSizeMb) / expectedSizeMb;
    if (relDiff > 0.05) {
      return { valid: false, sizeBytes, reason: `size_mismatch_${actualMb.toFixed(2)}MB_vs_${expectedSizeMb}MB` };
    }
  }
  return { valid: true, sizeBytes, reason: "ok" };
}

/**
 * Resumable HTTP Range downloader with retries and exponential backoff.
 */
async function downloadFileResumable(
  url: string,
  destPath: string,
  expectedSizeMb?: number,
): Promise<{ status: "cache_hit" | "downloaded" | "resumed"; sizeBytes: number; integrity: string }> {
  const existing = verifyZipArchiveIntegrity(destPath, expectedSizeMb);
  if (existing.valid) {
    console.log(`  [cache hit + ZIP valid] ${path.basename(destPath)} (${(existing.sizeBytes / 1_048_576).toFixed(2)} MB)`);
    return { status: "cache_hit", sizeBytes: existing.sizeBytes, integrity: existing.reason };
  }

  const tmpPath = `${destPath}.part`;
  let resumed = false;

  for (let attempt = 1; attempt <= MAX_DOWNLOAD_RETRIES; attempt++) {
    try {
      const startByte = fs.existsSync(tmpPath) ? fs.statSync(tmpPath).size : 0;
      const headers: Record<string, string> = {};
      if (startByte > 0) {
        headers.Range = `bytes=${startByte}-`;
        resumed = true;
        console.log(`  [resuming byte ${startByte}] ${path.basename(destPath)} (attempt ${attempt}/${MAX_DOWNLOAD_RETRIES})`);
      } else {
        console.log(`  [downloading] ${url} (attempt ${attempt}/${MAX_DOWNLOAD_RETRIES})`);
      }

      const resp = await fetch(url, { headers, signal: AbortSignal.timeout(300_000) });
      if (!resp.ok && resp.status !== 206) {
        throw new Error(`HTTP ${resp.status} ${resp.statusText}`);
      }
      if (!resp.body) {
        throw new Error("Empty response body");
      }

      // If server returned 200 instead of 206, restart cleanly from byte 0.
      const append = resp.status === 206 && startByte > 0;
      const ws = fs.createWriteStream(tmpPath, { flags: append ? "a" : "w" });
      await new Promise<void>((resolve, reject) => {
        const nodeStream = Readable.fromWeb(resp.body as unknown as Parameters<typeof Readable.fromWeb>[0]);
        nodeStream.on("error", reject);
        ws.on("error", reject);
        ws.on("finish", resolve);
        nodeStream.pipe(ws);
      });

      const check = verifyZipArchiveIntegrity(tmpPath, expectedSizeMb);
      if (!check.valid) {
        throw new Error(`ZIP integrity failed: ${check.reason}`);
      }
      fs.renameSync(tmpPath, destPath);
      return {
        status: resumed ? "resumed" : "downloaded",
        sizeBytes: check.sizeBytes,
        integrity: check.reason,
      };
    } catch (err) {
      if (attempt === MAX_DOWNLOAD_RETRIES) throw err;
      const backoffMs = 1500 * Math.pow(2, attempt - 1);
      console.warn(`  [download retry in ${backoffMs}ms] ${(err as Error).message}`);
      await new Promise((r) => setTimeout(r, backoffMs));
    }
  }

  throw new Error(`Exhausted retries downloading ${url}`);
}

function extractSingleJsonFromZip(zipPath: string, extractDir: string): string {
  fs.rmSync(extractDir, { recursive: true, force: true });
  fs.mkdirSync(extractDir, { recursive: true });
  execFileSync(
    "powershell",
    [
      "-NoProfile",
      "-Command",
      `Add-Type -AssemblyName System.IO.Compression.FileSystem; [System.IO.Compression.ZipFile]::ExtractToDirectory('${zipPath}', '${extractDir}')`,
    ],
    { stdio: "inherit" },
  );
  const files = fs.readdirSync(extractDir).filter((f) => f.endsWith(".json"));
  if (files.length === 0) {
    throw new Error(`No .json file found inside ${zipPath}`);
  }
  return path.join(extractDir, files[0]);
}

const HYDRATE_ONLY_RE =
  /\b(?:monohydrate|dihydrate|trihydrate|hemihydrate|tetrahydrate|pentahydrate|anhydrous)\b/g;

// Inorganic metals (excluding sodium/potassium/calcium which can be organic-drug counter-ions),
// covalent/gas prefixes, and stoichiometry modifiers that must NEVER undergo salt stripping.
const DISALLOWED_TIER2_TOKENS = new Set([
  "magnesium",
  "zinc",
  "copper",
  "cupric",
  "cuprous",
  "ferrous",
  "ferric",
  "iron",
  "aluminum",
  "aluminium",
  "manganese",
  "lithium",
  "silver",
  "chromic",
  "chromium",
  "lanthanum",
  "radium",
  "barium",
  "bismuth",
  "boron",
  "strontium",
  "selenium",
  "gold",
  "platinum",
  "iodine",
  "sulfur",
  "nitric",
  "nitrous",
  "ethyl",
  "methyl",
  "isopropyl",
  "carbon",
  "hydrogen",
  "oxygen",
  "nitrogen",
  "helium",
  "water",
  "air",
  "saline",
  "dibasic",
  "monobasic",
  "tribasic",
]);

// Tokens that are inorganic anions/cations/salts; a stripped Tier 2 base may NEVER contain these.
const DISALLOWED_STRIPPED_BASE_TOKENS = new Set([
  "sodium",
  "potassium",
  "calcium",
  "disodium",
  "monosodium",
  "hydroxide",
  "oxide",
  "peroxide",
  "carbonate",
  "bicarbonate",
  "chloride",
  "fluoride",
  "monofluorophosphate",
  "nitrate",
  "nitrite",
  "sulfate",
  "sulfite",
  "phosphate",
  "gluconate",
  "lactate",
  "citrate",
  "acetate",
  "bromide",
  "iodide",
  "tartrate",
  "bitartrate",
  "fumarate",
  "hemifumarate",
  "maleate",
  "succinate",
  "mesylate",
  "besylate",
  "tosylate",
  "pamoate",
  "hcl",
  "hydrochloride",
  "dihydrochloride",
  "hydrobromide",
  "complex",
  "salt",
  "acid",
]);

const ORGANIC_TRAILING_COUNTERION_RE =
  /(?:\s+(?:hydrochloride|hcl|hydrobromide|dihydrochloride|chloride|fumarate|hemifumarate|maleate|succinate|tartrate|bitartrate|mesylate|besylate|tosylate|pamoate|phosphate|sulfate|acetate|citrate|gluconate|lactate|benzoate|salicylate|valerate|propionate|palmitate|undecylenate|disodium|monosodium|sodium|potassium|calcium))+$/i;

const ORGANIC_LEADING_CATION_RE = /^(?:disodium|monosodium|sodium|potassium)\s+/i;

/**
 * Tier 1 exact canonical key: NFKC + lowercase + collapsed whitespace + hydrate-only removal.
 * Preserves all inorganic compounds, covalent molecules, medical gases, and distinct metal salts.
 */
export function normalizeExactHydrateKey(raw: string): string {
  return String(raw ?? "")
    .normalize("NFKC")
    .toLowerCase()
    .replace(HYDRATE_ONLY_RE, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Backward-compatible alias that performs safe hydrate-only normalization (zero global salt stripping).
 */
export function normalizeBaseName(raw: string): string {
  return normalizeExactHydrateKey(raw);
}

/**
 * Tier 2 organic pharmaceutical salt fallback key.
 * Returns null for inorganic salts, metal oxides/halides, covalent/gas names, bare ions,
 * or any name that would strip down to an empty/short/inorganic fragment.
 */
export function extractOrganicSaltBase(raw: string): string | null {
  const exact = normalizeExactHydrateKey(raw);
  if (!exact) return null;
  const tokens = exact.split(" ");
  if (tokens.length < 2) return null;
  if (tokens.some((t) => DISALLOWED_TIER2_TOKENS.has(t))) return null;

  let stripped = exact.replace(ORGANIC_TRAILING_COUNTERION_RE, "").trim();
  if (stripped === exact) {
    stripped = exact.replace(ORGANIC_LEADING_CATION_RE, "").trim();
  }
  if (!stripped || stripped === exact || stripped.length < 4) return null;

  const strippedTokens = stripped.split(" ");
  if (strippedTokens.some((t) => DISALLOWED_TIER2_TOKENS.has(t) || DISALLOWED_STRIPPED_BASE_TOKENS.has(t))) {
    return null;
  }
  return stripped;
}

export type TwoTierIngredientIndex = {
  rawT1: Map<string, Array<{ cui: string; isAlias: boolean }>>;
  uniqueT1: Map<string, { cui: string; isAlias: boolean }>;
  ambiguousT1Count: number;
  combinedT2Owners: Map<string, Set<string>>;
};

export function buildTwoTierIngredientIndex(
  ingByCui: ReadonlyMap<string, { cui: string; norm: string }>,
): TwoTierIngredientIndex {
  const rawT1 = new Map<string, Array<{ cui: string; isAlias: boolean }>>();
  const combinedT2Owners = new Map<string, Set<string>>();

  for (const [cui, ing] of ingByCui.entries()) {
    const ownExact = normalizeExactHydrateKey(ing.norm);
    for (const alias of getDDInterNameLookupCandidates(ing.norm)) {
      const k1 = normalizeExactHydrateKey(alias);
      if (k1.length >= 3) {
        const list = rawT1.get(k1) ?? [];
        if (!list.some((x) => x.cui === cui)) {
          list.push({ cui, isAlias: k1 !== ownExact });
        }
        rawT1.set(k1, list);

        const owners1 = combinedT2Owners.get(k1) ?? new Set<string>();
        owners1.add(cui);
        combinedT2Owners.set(k1, owners1);
      }

      const k2 = extractOrganicSaltBase(alias);
      if (k2) {
        const owners2 = combinedT2Owners.get(k2) ?? new Set<string>();
        owners2.add(cui);
        combinedT2Owners.set(k2, owners2);
      }
    }
  }

  const uniqueT1 = new Map<string, { cui: string; isAlias: boolean }>();
  let ambiguousT1Count = 0;
  for (const [key, entries] of rawT1.entries()) {
    if (entries.length === 1) {
      uniqueT1.set(key, entries[0]);
    } else {
      ambiguousT1Count++;
    }
  }

  return { rawT1, uniqueT1, ambiguousT1Count, combinedT2Owners };
}

export function resolveTwoTierIngredient(
  rawName: string,
  index: TwoTierIngredientIndex,
): { cui: string; isAlias: boolean; tier: "tier1_exact" | "tier2_organic_salt" } | null {
  const k1 = normalizeExactHydrateKey(rawName);
  if (k1.length >= 3) {
    const exactEntries = index.rawT1.get(k1);
    if (exactEntries && exactEntries.length > 0) {
      // Strictly refuse fallback if exact key collides across >1 IN RxCUI.
      if (exactEntries.length === 1) {
        return { cui: exactEntries[0].cui, isAlias: exactEntries[0].isAlias, tier: "tier1_exact" };
      }
      return null;
    }
  }

  const k2 = extractOrganicSaltBase(rawName);
  if (!k2) return null;
  const baseHit = index.uniqueT1.get(k2);
  if (!baseHit) return null;
  // Require strict uniqueness across both Tier 1 bases and catalog salt forms sharing k2.
  const allOwners = index.combinedT2Owners.get(k2);
  if (allOwners && allOwners.size > 1) return null;
  return { cui: baseHit.cui, isAlias: baseHit.isAlias, tier: "tier2_organic_salt" };
}

function productTypeFromOpenFda(rawTypes: unknown): EvidenceV2ProductType {
  if (!Array.isArray(rawTypes)) return "OTHER";
  const upper = rawTypes.map((x) => String(x ?? "").toUpperCase());
  if (upper.some((x) => x.includes("PRESCRIPTION"))) return "RX";
  if (upper.some((x) => x.includes("OTC"))) return "OTC";
  return "OTHER";
}

export function buildOpenFdaSections(rec: Record<string, any>): DailyMedEvidenceV2Section[] {
  const sections: DailyMedEvidenceV2Section[] = [];
  const hasRxContra = Array.isArray(rec.contraindications) && rec.contraindications.some((x) => String(x ?? "").trim().length > 0);
  const hasRxDi = Array.isArray(rec.drug_interactions) && rec.drug_interactions.some((x) => String(x ?? "").trim().length > 0);

  for (const spec of OPENFDA_SECTION_MAP) {
    const val = rec[spec.jsonKey];
    if (!Array.isArray(val) || val.length === 0) continue;
    const text = val.map((x) => String(x ?? "").trim()).filter(Boolean).join("\n").trim();
    if (!text) continue;
    sections.push({
      title: spec.title,
      sectionKey: spec.sectionKey,
      text,
    });
    if (spec.jsonKey === "dosage_and_administration") {
      const sub25 = extractDosageModificationSubsection25(text);
      if (sub25) {
        sections.push({
          title: "2.5 Dosage Modifications",
          sectionKey: "2.5",
          text: sub25,
        });
      }
    }
  }

  // OTC Drug Facts fallback sections (only when RX contraindications / drug_interactions are absent)
  if (!hasRxContra && Array.isArray(rec.do_not_use) && rec.do_not_use.length > 0) {
    const dnu = rec.do_not_use.map((x) => String(x ?? "").trim()).filter(Boolean).join("\n").trim();
    if (dnu) {
      sections.push({
        title: "4 DO NOT USE (OTC)",
        sectionKey: "4_otc",
        text: dnu,
      });
    }
  }
  if (!hasRxDi && Array.isArray(rec.ask_doctor_or_pharmacist) && rec.ask_doctor_or_pharmacist.length > 0) {
    const adp = rec.ask_doctor_or_pharmacist.map((x) => String(x ?? "").trim()).filter(Boolean).join("\n").trim();
    if (adp) {
      sections.push({
        title: "7 ASK A DOCTOR OR PHARMACIST BEFORE USE (OTC Drug Interactions)",
        sectionKey: "7_otc",
        text: adp,
      });
    }
  }
  return sections;
}

/**
 * Deduplicates interaction table rows on the exact unique index key
 * `(ingredientRxNormCui, partnerNameNormalized, setId, tableCaption ?? null)`
 * so bulkWrite({ ordered: false }) never hits E11000 intra-batch collisions.
 */
export function deduplicateTableRows(
  rows: readonly DrugInteractionTableStaging[],
): { rows: DrugInteractionTableStaging[]; duplicatesRemoved: number } {
  const map = new Map<string, DrugInteractionTableStaging>();
  let duplicatesRemoved = 0;
  for (const row of rows) {
    const key = `${row.ingredientRxNormCui}|${row.partnerNameNormalized}|${row.setId}|${row.tableCaption ?? ""}`;
    const existing = map.get(key);
    if (!existing) {
      map.set(key, row);
      continue;
    }
    duplicatesRemoved++;
    // Keep the row with richer structured detail.
    const existingScore =
      (existing.effectOrImpact ? 2 : 0) +
      (existing.interventionOrRecommendation ? 2 : 0) +
      (existing.matchedDdinterPair ? 1 : 0);
    const nextScore =
      (row.effectOrImpact ? 2 : 0) +
      (row.interventionOrRecommendation ? 2 : 0) +
      (row.matchedDdinterPair ? 1 : 0);
    if (nextScore > existingScore) {
      map.set(key, row);
    }
  }
  return { rows: [...map.values()], duplicatesRemoved };
}

type CandidateEntry = {
  score: number;
  doc: DailyMedEvidenceV2Staging;
  tableRows: DrugInteractionTableStaging[];
};

type GapFillCacheEntry = {
  method: "dailymed_rxcui" | "dailymed_name" | "none";
  picked: DailyMedLabel | null;
  queriedAt: string;
};

async function main() {
  const t0 = Date.now();
  const opts = parseCliArgs(process.argv.slice(2));
  assertCacheDriveNotC(opts.cacheDir);
  const { shouldWrite } = assertStagingWriteSafety(opts, [
    DAILYMED_EVIDENCE_V2_STAGING_COLLECTION,
    DRUG_INTERACTION_TABLE_STAGING_COLLECTION,
  ]);

  const reportsDir = path.join(opts.cacheDir, "reports");
  fs.mkdirSync(reportsDir, { recursive: true });

  console.log("=== Phase 8.2 openFDA + DailyMed Evidence Acquisition Pipeline ===");
  console.log(`Mode: ${shouldWrite ? "STAGING APPLY (writes to *_staging ONLY)" : "DRY-RUN (zero MongoDB writes)"}`);
  console.log(`Cache directory: ${opts.cacheDir}`);

  await mongoose.connect(process.env.MONGODB_URI!, {
    autoIndex: false,
    autoCreate: false,
    readPreference: shouldWrite ? "primary" : "secondaryPreferred",
  });
  const db = mongoose.connection.db!;

  // 1. Load canonical AEGIS reachable ingredient catalog + SCD->IN bridge + DDInter dictionary (read-only!)
  const [drugDocs, bridgeDocs, ingDocs, ddRows] = await Promise.all([
    db.collection("drugs").find({}).project({ rxNormCui: 1 }).toArray(),
    db.collection("rxnormdrugingredients").find({}).project({ drugRxNormCui: 1, ingredientRxNormCui: 1 }).toArray(),
    db.collection("rxnormingredients").find({}).project({ rxNormCui: 1, ingredientName: 1, name: 1, normalizedName: 1 }).toArray(),
    db.collection("ddinterinteractions").find({ isActive: true }).project({ drugANormalized: 1, drugBNormalized: 1 }).toArray(),
  ]);

  const catalogDrugCuis = new Set(drugDocs.map((d) => String(d.rxNormCui)));
  const reachableIngCuis = new Set<string>();
  const scdToIngCuis = new Map<string, string[]>();
  for (const b of bridgeDocs) {
    const dc = String(b.drugRxNormCui);
    const ic = String(b.ingredientRxNormCui);
    if (!catalogDrugCuis.has(dc)) continue;
    reachableIngCuis.add(ic);
    const list = scdToIngCuis.get(dc) ?? [];
    if (!list.includes(ic)) list.push(ic);
    scdToIngCuis.set(dc, list);
  }

  const ingByCui = new Map<string, { cui: string; name: string; norm: string }>();
  for (const ing of ingDocs) {
    const cui = String(ing.rxNormCui);
    if (!reachableIngCuis.has(cui)) continue;
    const name = String(ing.ingredientName || ing.name || ing.normalizedName || "");
    const norm = String(ing.normalizedName || name).trim().toLowerCase();
    ingByCui.set(cui, { cui, name, norm });
  }
  const twoTierIndex = buildTwoTierIngredientIndex(ingByCui);
  const ambiguousSaltBaseNamesExcluded =
    twoTierIndex.ambiguousT1Count +
    [...twoTierIndex.combinedT2Owners.values()].filter((owners) => owners.size > 1).length;

  const ddinterNames = new Set<string>();
  const ddinterPairKeys = new Set<string>();
  for (const r of ddRows) {
    const a = String(r.drugANormalized ?? "").trim().toLowerCase();
    const b = String(r.drugBNormalized ?? "").trim().toLowerCase();
    if (a) ddinterNames.add(a);
    if (b) ddinterNames.add(b);
    if (a && b) ddinterPairKeys.add(makeDdinterPairKey(a, b));
  }

  console.log(
    `Loaded reachableIngredients=${ingByCui.size}, scdBridgeKeys=${scdToIngCuis.size}, uniqueExactKeys=${twoTierIndex.uniqueT1.size} (excludedAmbiguousT1=${twoTierIndex.ambiguousT1Count}, excludedAmbiguousT2=${ambiguousSaltBaseNamesExcluded - twoTierIndex.ambiguousT1Count}), ddinterNames=${ddinterNames.size}, ddinterPairs=${ddinterPairKeys.size}`,
  );

  // 2. Fetch openFDA download manifest and stream partitions
  const dlMeta = (await (await fetch("https://api.fda.gov/download.json", { signal: AbortSignal.timeout(20_000) })).json()) as any;
  const exportDate = String(dlMeta.results.drug.label.export_date ?? "unknown");
  let partitions: Array<{ file: string; size_mb: number; records: number }> = dlMeta.results.drug.label.partitions;
  if (opts.limitPartitions) {
    partitions = partitions.slice(0, opts.limitPartitions);
  }

  const bestByIngAndRoute = new Map<string, Map<string, CandidateEntry>>();
  const seenOpenFdaSetIds = new Set<string>();
  const partitionReports: Array<{
    partition: string;
    downloadStatus: string;
    zipSizeMB: number;
    integrity: string;
    expectedRecords: number;
    actualRecords: number;
    parseErrors: number;
    recordDelta: number;
  }> = [];

  let openFdaRecordsScanned = 0;
  let openFdaRecordsMatched = 0;
  let openFdaRecordsUnmatched = 0;
  let openFdaMatchedByRxcuiBridge = 0;
  let openFdaMatchedByExactSaltName = 0;
  let openFdaMatchedByTier1Exact = 0;
  let openFdaMatchedByTier2OrganicSalt = 0;
  let openFdaMatchedByInnUsanAlias = 0;
  let openFdaUniqueSetIdsMatched = 0;
  let repackagersSkipped = 0;
  let outdatedBefore2018 = 0;
  let duplicateCandidatesSuperseded = 0;
  let tablesInspectedOpenFda = 0;
  let tablesAcceptedOpenFda = 0;
  let tablesRejectedPkOpenFda = 0;
  let rawTableRowsMatchedOpenFda = 0;
  let otcAskDoctorOrPharmacistLabels = 0;
  let otcDoNotUseLabels = 0;
  const rejectedTableSamples: Array<{ source: string; setId: string; ingredient: string; tableRef: string; caption?: string; headers: string[]; reason: string }> = [];
  const sampleRepackagersSkipped: string[] = [];

  const retrievedAt = new Date();
  const extractDir = path.join(opts.cacheDir, "_tmp_extract");

  for (let pi = 0; pi < partitions.length; pi++) {
    const part = partitions[pi];
    const zipName = path.basename(part.file);
    const zipPath = path.join(opts.cacheDir, zipName);
    console.log(`\n[Partition ${pi + 1}/${partitions.length}] ${zipName} (${part.size_mb} MB, ~${part.records} records)`);
    const dlInfo = await downloadFileResumable(part.file, zipPath, part.size_mb);
    const jsonPath = extractSingleJsonFromZip(zipPath, extractDir);

    const streamRes = await streamOpenFdaJsonFile(jsonPath, (rec) => {
      openFdaRecordsScanned++;
      const openfda = (rec.openfda ?? {}) as Record<string, any>;
      const rxcuis: string[] = Array.isArray(openfda.rxcui) ? openfda.rxcui.map(String) : [];
      const substanceNames: string[] = Array.isArray(openfda.substance_name)
        ? openfda.substance_name.map(String)
        : [];

      const matchedCuis = new Map<string, EvidenceV2IdentityMethod>();
      for (const rc of rxcuis) {
        for (const ic of scdToIngCuis.get(rc) ?? []) {
          matchedCuis.set(ic, "rxcui_bridge");
        }
      }
      if (matchedCuis.size > 0) {
        openFdaMatchedByRxcuiBridge++;
      } else if (substanceNames.length === 1) {
        const hit = resolveTwoTierIngredient(substanceNames[0], twoTierIndex);
        if (hit) {
          matchedCuis.set(hit.cui, hit.isAlias ? "inn_usan_alias" : "substance_exact");
          if (hit.isAlias) openFdaMatchedByInnUsanAlias++;
          else openFdaMatchedByExactSaltName++;
          if (hit.tier === "tier1_exact") openFdaMatchedByTier1Exact++;
          else openFdaMatchedByTier2OrganicSalt++;
        }
      }
      if (matchedCuis.size === 0) {
        openFdaRecordsUnmatched++;
        return;
      }

      openFdaRecordsMatched++;
      const setId = String(rec.set_id ?? rec.id ?? "").trim();
      if (!setId) return;
      if (!seenOpenFdaSetIds.has(setId)) {
        seenOpenFdaSetIds.add(setId);
        openFdaUniqueSetIdsMatched++;
      }
      const effectiveTime = String(rec.effective_time ?? "").trim() || undefined;
      const effYear = Number((effectiveTime ?? "").slice(0, 4));
      if (effYear > 1900 && effYear < 2018) outdatedBefore2018++;

      const brandOrGen = String(
        openfda.brand_name?.[0] ?? openfda.generic_name?.[0] ?? substanceNames[0] ?? "",
      ).trim();
      const labeler = String(openfda.manufacturer_name?.[0] ?? "").trim();
      const labelTitle = labeler ? `${brandOrGen} [${labeler}]` : brandOrGen;
      const isRepackager = REPACKAGER_TITLE_RE.test(labelTitle);
      if (isRepackager) {
        repackagersSkipped++;
        if (sampleRepackagersSkipped.length < 15) sampleRepackagersSkipped.push(labelTitle);
      }

      const isCombination = substanceNames.length > 1 || (matchedCuis.size > 1 && substanceNames.length !== 1);
      const productType = productTypeFromOpenFda(openfda.product_type);
      const inferredRoute =
        Array.isArray(openfda.route) && openfda.route[0]
          ? String(openfda.route[0]).toLowerCase()
          : inferDailyMedLabelFormulation(labelTitle).route;
      const routeGroup = getLabelRouteGroup(inferredRoute);

      const diArr: string[] = Array.isArray(rec.drug_interactions) ? rec.drug_interactions : [];
      const diLen = diArr.reduce((acc, s) => acc + String(s ?? "").length, 0);
      const otcAskArr: string[] =
        diLen < 40 && Array.isArray(rec.ask_doctor_or_pharmacist) ? rec.ask_doctor_or_pharmacist : [];
      const otcAskLen = otcAskArr.reduce((acc, s) => acc + String(s ?? "").length, 0);
      const effectiveDiLen = diLen >= 40 ? diLen : otcAskLen;
      const diTblArr: string[] = Array.isArray(rec.drug_interactions_table) ? rec.drug_interactions_table : [];

      const score = scoreCanonicalLabelCandidate({
        isCombination,
        isRepackager,
        productType,
        route: inferredRoute,
        hasDrugInteractions: effectiveDiLen >= 40,
        drugInteractionsLength: effectiveDiLen,
        hasDrugInteractionTable: diTblArr.length > 0,
        hasMechanismOfAction: Array.isArray(rec.mechanism_of_action) && rec.mechanism_of_action.length > 0,
        hasPharmacokinetics: Array.isArray(rec.pharmacokinetics) && rec.pharmacokinetics.length > 0,
        hasBoxedWarning: Array.isArray(rec.boxed_warning) && rec.boxed_warning.length > 0,
        hasWarnings:
          (Array.isArray(rec.warnings_and_cautions) && rec.warnings_and_cautions.length > 0) ||
          (Array.isArray(rec.warnings) && rec.warnings.length > 0),
        hasSpecificPopulations:
          Array.isArray(rec.use_in_specific_populations) && rec.use_in_specific_populations.length > 0,
        effectiveTime,
      });

      const winningEntries: Array<{ cui: string; method: EvidenceV2IdentityMethod }> = [];
      for (const [cui, method] of matchedCuis.entries()) {
        const byRoute = bestByIngAndRoute.get(cui);
        const incumbent = byRoute?.get(routeGroup);
        if (
          !incumbent ||
          score > incumbent.score ||
          (score === incumbent.score && setId.localeCompare(incumbent.doc.setId) < 0)
        ) {
          if (incumbent) duplicateCandidatesSuperseded++;
          winningEntries.push({ cui, method });
        } else {
          duplicateCandidatesSuperseded++;
        }
      }
      if (winningEntries.length === 0) return;

      const sections = buildOpenFdaSections(rec);
      if (sections.length === 0) return;

      const sourceUrl = `https://dailymed.nlm.nih.gov/dailymed/drugInfo.cfm?setid=${encodeURIComponent(setId)}`;
      const parsedForm = inferDailyMedLabelFormulation(labelTitle);

      for (const { cui, method } of winningEntries) {
        const ing = ingByCui.get(cui);
        if (!ing) continue;
        const tblRes = parseHtmlInteractionTables(diTblArr, ing.name, ddinterNames, {
          sourceSection: "7",
          ddinterPairKeys,
        });
        tablesInspectedOpenFda += tblRes.tablesInspected;
        tablesAcceptedOpenFda += tblRes.tablesAccepted;
        tablesRejectedPkOpenFda += tblRes.tablesRejectedPkOrIrrelevant;
        rawTableRowsMatchedOpenFda += tblRes.rows.length;
        for (const rej of tblRes.rejectedSamples) {
          if (rejectedTableSamples.length < 25) {
            rejectedTableSamples.push({
              source: "openFDA",
              setId,
              ingredient: ing.name,
              ...rej,
            });
          }
        }

        const doc: DailyMedEvidenceV2Staging = {
          ingredientRxNormCui: cui,
          ingredientName: ing.name,
          setId,
          labelTitle: labelTitle || ing.name,
          sourceName: "openFDA",
          sourceVersion: exportDate,
          sourceUrl,
          licenseCategory: "cc0_public_domain",
          attribution: EVIDENCE_V2_ATTRIBUTION_OPENFDA,
          effectiveTime,
          publishedDate: effectiveTime,
          productType,
          route: inferredRoute ?? parsedForm.route,
          dosageForm: parsedForm.dosageForm,
          isCombination,
          isRepackager,
          openfdaRxcuis: rxcuis.slice(0, 50),
          identityResolutionMethod: method,
          hasDrugInteractions: effectiveDiLen >= 40,
          hasDrugInteractionTable: tblRes.tablesAccepted > 0,
          interactionTableCount: tblRes.tablesAccepted,
          qualityScore: score,
          sections,
          retrievedAt,
        };

        const tableRows: DrugInteractionTableStaging[] = tblRes.rows.map((r) => ({
          ingredientRxNormCui: cui,
          ingredientName: ing.name,
          partnerName: r.partnerName,
          partnerNameNormalized: r.partnerNameNormalized,
          ...(r.partnerDrugClass ? { partnerDrugClass: r.partnerDrugClass } : {}),
          matchedDdinter: r.matchedDdinter,
          matchedDdinterPair: r.matchedDdinterPair,
          sourceSection: r.sourceSection,
          tableRef: r.tableRef,
          ...(r.tableCaption ? { tableCaption: r.tableCaption } : {}),
          columnHeaders: r.columnHeaders,
          ...(r.effectOrImpact ? { effectOrImpact: r.effectOrImpact } : {}),
          ...(r.interventionOrRecommendation ? { interventionOrRecommendation: r.interventionOrRecommendation } : {}),
          rawRowText: r.rawRowText,
          sourceName: "openFDA",
          sourceVersion: exportDate,
          sourceUrl,
          setId,
          effectiveTime,
          route: inferredRoute ?? parsedForm.route,
          licenseCategory: "cc0_public_domain",
          retrievedAt,
        }));

        const byRoute = bestByIngAndRoute.get(cui) ?? new Map<string, CandidateEntry>();
        byRoute.set(routeGroup, { score, doc, tableRows });
        bestByIngAndRoute.set(cui, byRoute);
      }
    });

    partitionReports.push({
      partition: zipName,
      downloadStatus: dlInfo.status,
      zipSizeMB: +(dlInfo.sizeBytes / 1_048_576).toFixed(2),
      integrity: dlInfo.integrity,
      expectedRecords: part.records,
      actualRecords: streamRes.count,
      parseErrors: streamRes.parseErrors,
      recordDelta: streamRes.count - part.records,
    });
    console.log(
      `  Scanned ${streamRes.count}/${part.records} records (parseErrors=${streamRes.parseErrors}); covered=${bestByIngAndRoute.size}/${ingByCui.size}`,
    );
    if (!opts.keepExtractedJson) {
      fs.rmSync(extractDir, { recursive: true, force: true });
    }
  }

  // Snapshot openFDA-only ingredient coverage BEFORE DailyMed gap-fill
  let openFdaOnlyCovered = 0;
  let openFdaOnlyWithDi = 0;
  for (const [, byRoute] of bestByIngAndRoute.entries()) {
    openFdaOnlyCovered++;
    if ([...byRoute.values()].some((c) => c.doc.hasDrugInteractions)) openFdaOnlyWithDi++;
  }

  // 3. Selective NLM DailyMed REST v2 + SPL XML gap-fill (with local metadata + XML caching!)
  let dailyMedGapFillTargeted = 0;
  let dailyMedGapFillFetched = 0;
  let dailyMedGapFillMatched = 0;
  let dailyMedGapFillReplacedComboOrNoDi = 0;
  let dailyMedGapFillTablesInspected = 0;
  let dailyMedGapFillTablesAccepted = 0;
  let dailyMedGapFillTablesRejectedPk = 0;
  let dailyMedGapFillTableRows = 0;
  let dailyMedCacheHits = 0;

  if (!opts.skipDailyMedGapFill) {
    const missingIngredients = [...ingByCui.values()].filter((ing) => {
      const byRoute = bestByIngAndRoute.get(ing.cui);
      if (!byRoute || byRoute.size === 0) return true;
      return ![...byRoute.values()].some((c) => !c.doc.isCombination && c.doc.hasDrugInteractions);
    });
    dailyMedGapFillTargeted = missingIngredients.length;
    console.log(`\n[DailyMed gap-fill] ${missingIngredients.length} ingredients missing single-ingredient Section 7 DI prose.`);

    const dmCacheDir = path.join(opts.cacheDir, "dailymed_xml");
    const dmMetaPath = path.join(dmCacheDir, "gapfill_meta_cache.json");
    fs.mkdirSync(dmCacheDir, { recursive: true });
    let dmMetaCache: Record<string, GapFillCacheEntry> = {};
    if (fs.existsSync(dmMetaPath)) {
      try {
        dmMetaCache = JSON.parse(fs.readFileSync(dmMetaPath, "utf8")) as Record<string, GapFillCacheEntry>;
      } catch {
        dmMetaCache = {};
      }
    }

    let lastDmMs = 0;
    const throttle = async () => {
      const wait = Math.max(0, 220 - (Date.now() - lastDmMs));
      if (wait > 0) await new Promise((r) => setTimeout(r, wait));
      lastDmMs = Date.now();
    };

    const flushMetaCache = () => {
      fs.writeFileSync(dmMetaPath, JSON.stringify(dmMetaCache), "utf8");
    };

    for (let i = 0; i < missingIngredients.length; i++) {
      const ing = missingIngredients[i];
      if ((i + 1) % 100 === 0 || i + 1 === missingIngredients.length) {
        console.log(
          `  [DailyMed gap-fill] ${i + 1}/${missingIngredients.length} (added=${dailyMedGapFillMatched}, replaced=${dailyMedGapFillReplacedComboOrNoDi}, xmlCacheHits=${dailyMedCacheHits})`,
        );
        flushMetaCache();
      }

      let pick: DailyMedLabel | null = null;
      let idMethod: EvidenceV2IdentityMethod = "dailymed_rxcui";
      const cachedMeta = dmMetaCache[ing.cui];
      if (cachedMeta) {
        pick = cachedMeta.picked;
        idMethod = cachedMeta.method === "dailymed_name" ? "dailymed_name" : "dailymed_rxcui";
      } else {
        await throttle();
        const byCui = await findDailyMedLabelsByRxCui(ing.cui, ing.name);
        let candidates = byCui;
        if (candidates.length === 0) {
          await throttle();
          candidates = await findDailyMedLabelsByIngredientName(ing.name, 10);
          idMethod = "dailymed_name";
        }
        const single = candidates.filter((l) => !isCombinationDailyMedLabel(l.title, ing.name));
        const pool = single.length > 0 ? single : [];
        pick =
          pool.sort((a, b) => {
            const aRep = REPACKAGER_TITLE_RE.test(a.title) ? 1 : 0;
            const bRep = REPACKAGER_TITLE_RE.test(b.title) ? 1 : 0;
            if (aRep !== bRep) return aRep - bRep;
            return (Date.parse(b.publishedDate ?? "") || 0) - (Date.parse(a.publishedDate ?? "") || 0);
          })[0] ?? null;
        dmMetaCache[ing.cui] = {
          method: pick ? (idMethod === "dailymed_name" ? "dailymed_name" : "dailymed_rxcui") : "none",
          picked: pick,
          queriedAt: new Date().toISOString(),
        };
      }
      if (!pick) continue;

      const xmlFile = path.join(dmCacheDir, `${pick.setId}.xml`);
      let xml = "";
      if (fs.existsSync(xmlFile)) {
        xml = fs.readFileSync(xmlFile, "utf8");
        dailyMedCacheHits++;
      } else {
        await throttle();
        xml = await fetchDailyMedLabelXml(pick.setId);
        if (xml) fs.writeFileSync(xmlFile, xml, "utf8");
      }
      dailyMedGapFillFetched++;
      if (!xml) continue;

      const keptSections = extractDailyMedSections(xml)
        .filter((s) => DAILYMED_KEEP_SECTION_RE.test(s.title.trim()))
        .map((s) => ({
          title: s.title,
          sectionKey: s.title.trim().match(/^(\d+(?:\.\d+)?)/)?.[1] ?? "sec",
          text: s.text,
        }));
      if (keptSections.length === 0) continue;

      const inferred = inferDailyMedLabelFormulation(pick.title);
      const routeGroup = getLabelRouteGroup(inferred.route);
      const diTextLen = keptSections
        .filter((s) => /^7(?:\.|\b)|^DRUG INTERACTIONS/i.test(s.title.trim()))
        .reduce((acc, s) => acc + s.text.length, 0);
      const hasDi = diTextLen >= 40;
      const isRepackager = REPACKAGER_TITLE_RE.test(pick.title);

      // Parse structured SPL XML interaction tables separately from HTML openFDA tables.
      const tblRes = parseXmlInteractionTables(xml, ing.name, ddinterNames, { ddinterPairKeys });
      dailyMedGapFillTablesInspected += tblRes.tablesInspected;
      dailyMedGapFillTablesAccepted += tblRes.tablesAccepted;
      dailyMedGapFillTablesRejectedPk += tblRes.tablesRejectedPkOrIrrelevant;
      dailyMedGapFillTableRows += tblRes.rows.length;

      const dmScore = scoreCanonicalLabelCandidate({
        isCombination: false,
        isRepackager,
        productType: "RX",
        route: inferred.route,
        hasDrugInteractions: hasDi,
        drugInteractionsLength: diTextLen,
        hasDrugInteractionTable: tblRes.tablesAccepted > 0,
        hasMechanismOfAction: keptSections.some((s) => /^12\.1\b/i.test(s.title.trim())),
        hasPharmacokinetics: keptSections.some((s) => /^12\.3\b/i.test(s.title.trim())),
        hasBoxedWarning: keptSections.some((s) => /^BOXED/i.test(s.title.trim())),
        hasWarnings: keptSections.some((s) => /^5(?:\.|\b)|^WARNING/i.test(s.title.trim())),
        hasSpecificPopulations: keptSections.some((s) => /^8(?:\.|\b)/i.test(s.title.trim())),
        effectiveTime: pick.effectiveTime ?? pick.publishedDate,
      });

      const sourceUrl = `https://dailymed.nlm.nih.gov/dailymed/drugInfo.cfm?setid=${encodeURIComponent(pick.setId)}`;
      const doc: DailyMedEvidenceV2Staging = {
        ingredientRxNormCui: ing.cui,
        ingredientName: ing.name,
        setId: pick.setId,
        labelTitle: pick.title,
        sourceName: "DailyMed",
        sourceVersion: pick.publishedDate ?? "DailyMed SPL",
        sourceUrl,
        licenseCategory: "us_public_domain",
        attribution: EVIDENCE_V2_ATTRIBUTION_DAILYMED,
        publishedDate: pick.publishedDate,
        effectiveTime: pick.effectiveTime,
        productType: "OTHER",
        route: inferred.route,
        dosageForm: inferred.dosageForm,
        isCombination: false,
        isRepackager,
        openfdaRxcuis: [],
        identityResolutionMethod: idMethod,
        hasDrugInteractions: hasDi,
        hasDrugInteractionTable: tblRes.tablesAccepted > 0,
        interactionTableCount: tblRes.tablesAccepted,
        qualityScore: dmScore,
        sections: keptSections,
        retrievedAt,
      };

      const tableRows: DrugInteractionTableStaging[] = tblRes.rows.map((r) => ({
        ingredientRxNormCui: ing.cui,
        ingredientName: ing.name,
        partnerName: r.partnerName,
        partnerNameNormalized: r.partnerNameNormalized,
        ...(r.partnerDrugClass ? { partnerDrugClass: r.partnerDrugClass } : {}),
        matchedDdinter: r.matchedDdinter,
        matchedDdinterPair: r.matchedDdinterPair,
        sourceSection: r.sourceSection,
        tableRef: r.tableRef,
        ...(r.tableCaption ? { tableCaption: r.tableCaption } : {}),
        columnHeaders: r.columnHeaders,
        ...(r.effectOrImpact ? { effectOrImpact: r.effectOrImpact } : {}),
        ...(r.interventionOrRecommendation ? { interventionOrRecommendation: r.interventionOrRecommendation } : {}),
        rawRowText: r.rawRowText,
        sourceName: "DailyMed",
        sourceVersion: pick.publishedDate ?? "DailyMed SPL",
        sourceUrl,
        setId: pick.setId,
        effectiveTime: pick.effectiveTime,
        route: inferred.route,
        licenseCategory: "us_public_domain",
        retrievedAt,
      }));

      const byRoute = bestByIngAndRoute.get(ing.cui) ?? new Map<string, CandidateEntry>();
      const existing = byRoute.get(routeGroup);
      if (!existing) {
        byRoute.set(routeGroup, { score: dmScore, doc, tableRows });
        bestByIngAndRoute.set(ing.cui, byRoute);
        dailyMedGapFillMatched++;
      } else if (
        (existing.doc.isCombination && !doc.isCombination) ||
        (!existing.doc.hasDrugInteractions && doc.hasDrugInteractions)
      ) {
        byRoute.set(routeGroup, { score: dmScore, doc, tableRows });
        bestByIngAndRoute.set(ing.cui, byRoute);
        dailyMedGapFillMatched++;
        dailyMedGapFillReplacedComboOrNoDi++;
      }
    }
    flushMetaCache();
  }

  // 4. Trim to top MAX_LABELS_PER_INGREDIENT per ingredient (preferring systemic routes & higher quality score)
  const finalLabelDocs: DailyMedEvidenceV2Staging[] = [];
  const rawFinalTableRows: DrugInteractionTableStaging[] = [];
  let singleIngCovered = 0;
  let comboOnlyCovered = 0;
  let withDiCovered = 0;
  let withValidTableCovered = 0;
  let sectionCounts: Record<string, number> = {};
  let identityMethodCounts: Record<string, number> = {};
  let routeGroupCounts: Record<string, number> = {};
  const sourceCounts = { openFDA: 0, DailyMed: 0 };
  const unresolvedIngredients: Array<{ cui: string; name: string; reason: string }> = [];

  for (const [cui, ing] of ingByCui.entries()) {
    const byRoute = bestByIngAndRoute.get(cui);
    if (!byRoute || byRoute.size === 0) {
      unresolvedIngredients.push({
        cui,
        name: ing.name,
        reason: opts.skipDailyMedGapFill ? "no_openfda_match_gapfill_skipped" : "no_openfda_or_dailymed_single_label",
      });
      continue;
    }
    const picked = [...byRoute.values()]
      .sort((a, b) => b.score - a.score || a.doc.setId.localeCompare(b.doc.setId))
      .slice(0, MAX_LABELS_PER_ROUTE_GROUP * MAX_LABELS_PER_INGREDIENT);
    if (picked.some((p) => !p.doc.isCombination)) singleIngCovered++;
    else comboOnlyCovered++;
    if (picked.some((p) => p.doc.hasDrugInteractions)) withDiCovered++;
    if (picked.some((p) => p.doc.hasDrugInteractionTable)) withValidTableCovered++;
    for (const entry of picked) {
      finalLabelDocs.push(entry.doc);
      rawFinalTableRows.push(...entry.tableRows);
      sourceCounts[entry.doc.sourceName]++;
      const idm = entry.doc.identityResolutionMethod ?? "unknown";
      identityMethodCounts[idm] = (identityMethodCounts[idm] ?? 0) + 1;
      const rg = getLabelRouteGroup(entry.doc.route);
      routeGroupCounts[rg] = (routeGroupCounts[rg] ?? 0) + 1;
      const seenSec = new Set<string>();
      for (const s of entry.doc.sections) {
        if (s.sectionKey === "7_otc") otcAskDoctorOrPharmacistLabels++;
        if (s.sectionKey === "4_otc") otcDoNotUseLabels++;
        const bucket = s.sectionKey.startsWith("2.5")
          ? "2.5"
          : s.sectionKey === "4_otc"
            ? "4_otc"
            : s.sectionKey === "7_otc"
              ? "7_otc"
              : s.sectionKey.startsWith("4")
                ? "4"
                : s.sectionKey.startsWith("5")
                  ? "5.x"
                  : s.sectionKey.startsWith("6")
                    ? "6"
                    : s.sectionKey.startsWith("7")
                      ? "7.x"
                      : s.sectionKey.startsWith("8")
                        ? "8.x"
                        : s.sectionKey.startsWith("12")
                          ? "12.x"
                          : s.sectionKey.startsWith("14")
                            ? "14"
                            : s.sectionKey.startsWith("17")
                              ? "17"
                              : s.sectionKey;
        if (!seenSec.has(bucket)) {
          seenSec.add(bucket);
          sectionCounts[bucket] = (sectionCounts[bucket] ?? 0) + 1;
        }
      }
    }
  }

  const dedupedTables = deduplicateTableRows(rawFinalTableRows);
  const finalTableRows = dedupedTables.rows;
  const matchedDdinterPairRows = finalTableRows.filter((r) => r.matchedDdinterPair).length;

  // Persist local JSONL snapshots for read-only Phase 8.2 coverage evaluation across all 101,813 pairs.
  const labelsJsonlPath = path.join(opts.cacheDir, "dry_run_evidence_v2.jsonl");
  const tablesJsonlPath = path.join(opts.cacheDir, "dry_run_tables_v2.jsonl");
  const lblWs = fs.createWriteStream(labelsJsonlPath, "utf8");
  let labelBytesUncompressed = 0;
  for (const d of finalLabelDocs) {
    const line = JSON.stringify(d);
    labelBytesUncompressed += Buffer.byteLength(line, "utf8");
    lblWs.write(`${line}\n`);
  }
  await new Promise<void>((res, rej) => {
    lblWs.on("error", rej);
    lblWs.on("finish", res);
    lblWs.end();
  });

  const tblWs = fs.createWriteStream(tablesJsonlPath, "utf8");
  let tableBytesUncompressed = 0;
  for (const r of finalTableRows) {
    const line = JSON.stringify(r);
    tableBytesUncompressed += Buffer.byteLength(line, "utf8");
    tblWs.write(`${line}\n`);
  }
  await new Promise<void>((res, rej) => {
    tblWs.on("error", rej);
    tblWs.on("finish", res);
    tblWs.end();
  });

  const canonicalExamples = ["warfarin", "simvastatin", "dexamethasone", "fluconazole", "promethazine", "aspirin", "metformin", "amiodarone"].map(
    (name) => {
      const ing = [...ingByCui.values()].find((x) => x.norm === name);
      if (!ing) return { name, status: "not_in_catalog" };
      const byRoute = bestByIngAndRoute.get(ing.cui);
      const docs = byRoute ? [...byRoute.values()].sort((a, b) => b.score - a.score).slice(0, 3) : [];
      return {
        name,
        cui: ing.cui,
        selected: docs.map((d) => ({
          sourceName: d.doc.sourceName,
          setId: d.doc.setId,
          labelTitle: d.doc.labelTitle.slice(0, 80),
          route: d.doc.route,
          isCombination: d.doc.isCombination,
          isRepackager: d.doc.isRepackager,
          hasDI: d.doc.hasDrugInteractions,
          tables: d.doc.interactionTableCount,
          score: d.score,
          effectiveTime: d.doc.effectiveTime,
        })),
      };
    },
  );

  const manifest = {
    mode: shouldWrite ? "STAGING_APPLY" : "DRY_RUN",
    exportDate,
    partitionsProcessed: partitions.length,
    durationMs: Date.now() - t0,
    openFdaRecordsScanned,
    openFdaRecordsMatched,
    openFdaRecordsUnmatched,
    openFdaUniqueSetIdsMatched,
    repackagersSkipped,
    outdatedBefore2018,
    duplicateCandidatesSuperseded,
    openFdaOnlyCovered,
    openFdaOnlyWithDi,
    dailyMedGapFillTargeted,
    dailyMedGapFillFetched,
    dailyMedGapFillMatched,
    dailyMedGapFillReplacedComboOrNoDi,
    ingredientsTotal: ingByCui.size,
    ingredientsCovered: bestByIngAndRoute.size,
    singleIngredientCovered: singleIngCovered,
    comboOnlyCovered,
    unresolvedIngredientsCount: unresolvedIngredients.length,
    withDrugInteractionsProse: withDiCovered,
    otcAskDoctorOrPharmacistLabels,
    otcDoNotUseLabels,
    withValidatedInteractionTable: withValidTableCovered,
    finalLabelDocs: finalLabelDocs.length,
    finalLabelSourceCounts: sourceCounts,
    finalTableRows: finalTableRows.length,
    tableRowsDuplicatesRemoved: dedupedTables.duplicatesRemoved,
    tableRowsMatchedDdinterPair: matchedDdinterPairRows,
    tablesInspectedOpenFda,
    tablesAcceptedOpenFda,
    tablesRejectedPkOpenFda,
    dailyMedGapFillTablesInspected,
    dailyMedGapFillTablesAccepted,
    dailyMedGapFillTablesRejectedPk,
    rawTableRowsMatchedOpenFda,
    dailyMedGapFillTableRows,
    estimatedStorage: {
      labelsUncompressedMB: +(labelBytesUncompressed / 1_048_576).toFixed(2),
      tablesUncompressedMB: +(tableBytesUncompressed / 1_048_576).toFixed(2),
      totalUncompressedMB: +((labelBytesUncompressed + tableBytesUncompressed) / 1_048_576).toFixed(2),
      estimatedWiredTigerCompressedMB: +(((labelBytesUncompressed + tableBytesUncompressed) * 0.35) / 1_048_576).toFixed(2),
    },
  };

  const detailedReports = {
    generatedAt: new Date().toISOString(),
    downloadAndArchiveValidation: partitionReports,
    ingredientIdentityMapping: {
      reachableIngredientsTotal: ingByCui.size,
      scdBridgeKeys: scdToIngCuis.size,
      ambiguousSaltBaseNamesExcluded,
      openFdaMatchedByRxcuiBridge,
      openFdaMatchedByExactSaltName,
      openFdaMatchedByTier1Exact,
      openFdaMatchedByTier2OrganicSalt,
      openFdaMatchedByInnUsanAlias,
      finalLabelIdentityMethods: identityMethodCounts,
      singleIngredientCovered: singleIngCovered,
      comboOnlyCovered,
    },
    canonicalLabelSelection: {
      sourceCounts,
      routeGroupCounts,
      sectionPresenceAcrossLabels: sectionCounts,
      representativeExamples: canonicalExamples,
    },
    duplicateAndRepackagerExclusion: {
      repackagersSkipped,
      outdatedBefore2018,
      duplicateCandidatesSuperseded,
      tableRowsIntraBatchDuplicatesRemoved: dedupedTables.duplicatesRemoved,
      sampleRepackagersSkipped,
    },
    structuredInteractionTableExtraction: {
      openFda: {
        tablesInspected: tablesInspectedOpenFda,
        tablesAccepted: tablesAcceptedOpenFda,
        tablesRejectedPkOrIrrelevant: tablesRejectedPkOpenFda,
        rawRowsMatchedDdinterName: rawTableRowsMatchedOpenFda,
      },
      dailyMedXmlGapFill: {
        tablesInspected: dailyMedGapFillTablesInspected,
        tablesAccepted: dailyMedGapFillTablesAccepted,
        tablesRejectedPkOrIrrelevant: dailyMedGapFillTablesRejectedPk,
        rawRowsMatchedDdinterName: dailyMedGapFillTableRows,
      },
      finalTableRows: finalTableRows.length,
      finalTableRowsMatchedDdinterPair: matchedDdinterPairRows,
      rejectedTableSamples,
    },
    unresolvedMappings: {
      count: unresolvedIngredients.length,
      ingredients: unresolvedIngredients,
    },
  };

  const manifestPath = path.join(opts.cacheDir, "phase82_dry_run_manifest.json");
  const reportsPath = path.join(reportsDir, "phase82_pipeline_reports.json");
  fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2), "utf8");
  fs.writeFileSync(reportsPath, JSON.stringify(detailedReports, null, 2), "utf8");

  console.log("\n=== PHASE 8.2 MANIFEST ===");
  console.log(JSON.stringify(manifest, null, 2));
  console.log(`Manifest written to ${manifestPath}`);
  console.log(`Detailed reports written to ${reportsPath}`);
  console.log(`Local dry-run snapshots: ${labelsJsonlPath}, ${tablesJsonlPath}`);

  if (shouldWrite) {
    console.log("\n[STAGING APPLY] Creating explicit indexes and upserting into *_staging collections ONLY...");
    for (const spec of DAILYMED_EVIDENCE_V2_INDEX_SPECS) {
      await DailyMedEvidenceV2StagingModel.collection.createIndex(
        spec.keys as mongoose.mongo.IndexSpecification,
        spec.options as mongoose.mongo.CreateIndexesOptions,
      );
    }
    for (const spec of DRUG_INTERACTION_TABLE_INDEX_SPECS) {
      await DrugInteractionTableStagingModel.collection.createIndex(
        spec.keys as mongoose.mongo.IndexSpecification,
        spec.options as mongoose.mongo.CreateIndexesOptions,
      );
    }

    const BATCH = 200;
    for (let i = 0; i < finalLabelDocs.length; i += BATCH) {
      const slice = finalLabelDocs.slice(i, i + BATCH);
      await DailyMedEvidenceV2StagingModel.bulkWrite(
        slice.map((doc) => ({
          updateOne: {
            filter: {
              ingredientRxNormCui: doc.ingredientRxNormCui,
              setId: doc.setId,
              sourceName: doc.sourceName,
            },
            update: { $set: doc },
            upsert: true,
          },
        })),
        { ordered: false },
      );
    }
    for (let i = 0; i < finalTableRows.length; i += 500) {
      const slice = finalTableRows.slice(i, i + 500);
      await DrugInteractionTableStagingModel.bulkWrite(
        slice.map((row) => ({
          updateOne: {
            filter: {
              ingredientRxNormCui: row.ingredientRxNormCui,
              partnerNameNormalized: row.partnerNameNormalized,
              setId: row.setId,
              tableCaption: row.tableCaption ?? null,
            },
            update: { $set: row },
            upsert: true,
          },
        })),
        { ordered: false },
      );
    }
    console.log(`[STAGING APPLY] Upserted ${finalLabelDocs.length} labels and ${finalTableRows.length} interaction table rows.`);
  } else {
    console.log("\n[DRY-RUN] Zero MongoDB writes performed.");
  }

  await mongoose.disconnect();
}

const isMain =
  process.argv[1] &&
  path.resolve(process.argv[1]).toLowerCase().endsWith("importopenfdaanddailymedstaging.ts");

if (isMain) {
  main().catch((err) => {
    console.error("PHASE 8.2 IMPORTER FAILED:", err);
    process.exit(1);
  });
}
