import "dotenv/config";
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";
import { fileURLToPath } from "node:url";
import { connectToDatabase } from "../database.js";
import { DDInterInteractionModel } from "../models/ddinterInteraction.js";
import { RxNormIngredientModel } from "../models/rxNormIngredient.js";
import {
  createMongooseRxNormStoreAdapter,
  loadAuiToCuiDictionaries,
  normalizeRxNormName,
} from "../services/rxNormResolutionService.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const ddinterDirectory =
  process.env.DDINTER_DATA_DIR ??
  path.resolve(__dirname, "../../../../Downloads/DDInter2");

const files = [
  "ddinter_downloads_code_A.csv",
  "ddinter_downloads_code_B.csv",
  "ddinter_downloads_code_D.csv",
  "ddinter_downloads_code_H.csv",
  "ddinter_downloads_code_L.csv",
  "ddinter_downloads_code_P.csv",
  "ddinter_downloads_code_R.csv",
  "ddinter_downloads_code_V.csv",
];

type DDInterRow = {
  ddinterIdA: string;
  drugA: string;
  ddinterIdB: string;
  drugB: string;
  level: "Minor" | "Moderate" | "Major" | "Unknown";
};

function normalizeLevel(value: string): DDInterRow["level"] {
  const level = value.trim().toLowerCase();

  if (level === "minor") {
    return "Minor";
  }

  if (level === "moderate") {
    return "Moderate";
  }

  if (level === "major") {
    return "Major";
  }

  return "Unknown";
}

/**
 * Parses a single RFC-4180 CSV line supporting quoted commas and escaped double quotes ("").
 * Prevents comma-containing biological drug names (e.g. "Antihemophilic factor, human recombinant")
 * from shifting columns into ddinterIdB/drugB/level.
 */
export function parseCsvLine(line: string): string[] {
  const fields: string[] = [];
  let current = "";
  let inQuotes = false;

  for (let i = 0; i < line.length; i++) {
    const ch = line[i];

    if (inQuotes) {
      if (ch === '"') {
        if (i + 1 < line.length && line[i + 1] === '"') {
          current += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        current += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      fields.push(current);
      current = "";
    } else {
      current += ch;
    }
  }

  fields.push(current);
  return fields;
}

function hasUnclosedQuote(recordBuffer: string): boolean {
  let quoteCount = 0;
  for (let i = 0; i < recordBuffer.length; i++) {
    if (recordBuffer[i] === '"') {
      quoteCount++;
    }
  }
  return quoteCount % 2 === 1;
}

export async function readCsvFile(filePath: string): Promise<DDInterRow[]> {
  const rows: DDInterRow[] = [];

  const input = fs.createReadStream(filePath, {
    encoding: "utf8",
  });

  const reader = readline.createInterface({
    input,
    crlfDelay: Infinity,
  });

  let isFirstLine = true;
  let pendingLine = "";

  for await (const rawLine of reader) {
    const line = pendingLine ? `${pendingLine}\n${rawLine}` : rawLine;

    if (hasUnclosedQuote(line)) {
      pendingLine = line;
      continue;
    }
    pendingLine = "";

    if (isFirstLine) {
      isFirstLine = false;
      continue;
    }

    const trimmedLine = line.trim();

    if (!trimmedLine) {
      continue;
    }

    const fields = parseCsvLine(trimmedLine);

    if (fields.length < 5) {
      continue;
    }

    const [
      ddinterIdA,
      drugA,
      ddinterIdB,
      drugB,
      level,
    ] = fields;

    if (
      !ddinterIdA ||
      !drugA ||
      !ddinterIdB ||
      !drugB
    ) {
      continue;
    }

    rows.push({
      ddinterIdA: ddinterIdA.trim(),
      drugA: drugA.trim(),
      ddinterIdB: ddinterIdB.trim(),
      drugB: drugB.trim(),
      level: normalizeLevel(level),
    });
  }

  return rows;
}

async function buildExactCanonicalIngredientNameMap(): Promise<Map<string, string>> {
  const databaseStage =
    await createMongooseRxNormStoreAdapter().detectStage();
  const { auiToCui } = loadAuiToCuiDictionaries();

  const ingredients = await RxNormIngredientModel.find({ isActive: true })
    .select("rxNormCui rxAui ingredientName normalizedName")
    .lean();

  const nameToCanonicalCuis = new Map<string, Set<string>>();

  for (const ing of ingredients) {
    const normName = normalizeRxNormName(ing.normalizedName || ing.ingredientName);
    if (!normName) continue;

    let canonicalCui: string | undefined;
    if (databaseStage === "stage3_canonical_rxcui" || Boolean(ing.rxAui)) {
      canonicalCui = ing.rxNormCui;
    } else if (ing.rxNormCui) {
      canonicalCui = auiToCui.get(ing.rxNormCui);
    }

    if (!canonicalCui) continue;
    const set = nameToCanonicalCuis.get(normName) ?? new Set<string>();
    set.add(canonicalCui);
    nameToCanonicalCuis.set(normName, set);
  }

  // Only keep unambiguous 1-to-1 exact normalized name -> canonical CUI mappings.
  // Never guess via salt stripping or parenthetical stripping.
  const exactMap = new Map<string, string>();
  for (const [normName, cuis] of nameToCanonicalCuis.entries()) {
    if (cuis.size === 1) {
      exactMap.set(normName, [...cuis][0]);
    }
  }
  return exactMap;
}

export async function importDDInter(): Promise<void> {
  await connectToDatabase();

  const exactCanonicalByName = await buildExactCanonicalIngredientNameMap();
  const allRows: DDInterRow[] = [];

  for (const fileName of files) {
    const filePath = path.join(ddinterDirectory, fileName);

    if (!fs.existsSync(filePath)) {
      throw new Error(`DDInter file not found: ${filePath}`);
    }

    console.info(`Reading ${fileName}...`);

    const rows = await readCsvFile(filePath);

    console.info(`  Found ${rows.length} records.`);

    allRows.push(...rows);
  }

  const uniqueRows = new Map<string, DDInterRow>();

  for (const row of allRows) {
    const pairKey = [
      row.ddinterIdA,
      row.ddinterIdB,
    ]
      .sort()
      .join("::");

    uniqueRows.set(pairKey, row);
  }

  const records = Array.from(uniqueRows.values());
  const unmatchedDrugNames = new Set<string>();

  const documents = records.map((row) => {
    const normA = normalizeRxNormName(row.drugA);
    const normB = normalizeRxNormName(row.drugB);
    const firstDrugRxNormCui = exactCanonicalByName.get(normA);
    const secondDrugRxNormCui = exactCanonicalByName.get(normB);

    if (!firstDrugRxNormCui) unmatchedDrugNames.add(row.drugA);
    if (!secondDrugRxNormCui) unmatchedDrugNames.add(row.drugB);

    return {
      ddinterIdA: row.ddinterIdA,
      drugA: row.drugA,
      drugANormalized: normA,
      ddinterIdB: row.ddinterIdB,
      drugB: row.drugB,
      drugBNormalized: normB,
      level: row.level,
      ...(firstDrugRxNormCui ? { firstDrugRxNormCui } : {}),
      ...(secondDrugRxNormCui ? { secondDrugRxNormCui } : {}),

      sourceName: "DDInter",
      sourceVersion: "2.0",

      isActive: true,
    };
  });

  console.info(
    `Total records read: ${allRows.length}`,
  );

  console.info(
    `Unique drug pairs: ${records.length}`,
  );
  console.info(
    `DDInter exact-normalized unmatched drug names reported (no heuristic stripping): ${unmatchedDrugNames.size}`,
  );

  await DDInterInteractionModel.deleteMany({
    sourceName: "DDInter",
    sourceVersion: "2.0",
  });

  if (documents.length > 0) {
    await DDInterInteractionModel.insertMany(
      documents,
      { ordered: false },
    );
  }

  console.info(
    `Imported ${documents.length} DDInter interactions.`,
  );
}

const isMain =
  Boolean(process.argv[1]) &&
  ((() => {
    try {
      const currentPath = fileURLToPath(import.meta.url).toLowerCase();
      const entryPath = path.resolve(process.argv[1]).toLowerCase();
      const stripExt = (p: string) => p.replace(/\.[cm]?[jt]sx?$/, "");
      return currentPath === entryPath || stripExt(currentPath) === stripExt(entryPath);
    } catch {
      return false;
    }
  })() ||
    import.meta.url.endsWith(path.basename(process.argv[1])));

if (isMain) {
  void importDDInter()
    .then(() => {
      console.info("DDInter import completed.");
      process.exit(0);
    })
    .catch((error) => {
      console.error("DDInter import failed:", error);
      process.exit(1);
    });
}