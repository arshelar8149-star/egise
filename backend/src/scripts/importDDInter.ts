import "dotenv/config";
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";
import { fileURLToPath } from "node:url";
import { connectToDatabase } from "../database.js";
import { DDInterInteractionModel } from "../models/ddinterInteraction.js";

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

async function readCsvFile(filePath: string): Promise<DDInterRow[]> {
  const rows: DDInterRow[] = [];

  const input = fs.createReadStream(filePath, {
    encoding: "utf8",
  });

  const reader = readline.createInterface({
    input,
    crlfDelay: Infinity,
  });

  let isFirstLine = true;

  for await (const line of reader) {
    if (isFirstLine) {
      isFirstLine = false;
      continue;
    }

    const trimmedLine = line.trim();

    if (!trimmedLine) {
      continue;
    }

    const fields = trimmedLine.split(",");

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

async function importDDInter(): Promise<void> {
  await connectToDatabase();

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

  console.info(
    `Total records read: ${allRows.length}`,
  );

  console.info(
    `Unique drug pairs: ${records.length}`,
  );

  const documents = records.map((row) => ({
    ddinterIdA: row.ddinterIdA,
    drugA: row.drugA,
    ddinterIdB: row.ddinterIdB,
    drugB: row.drugB,
    level: row.level,

    sourceName: "DDInter",
    sourceVersion: "2.0",

    isActive: true,
  }));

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

void importDDInter()
  .then(() => {
    console.info("DDInter import completed.");
    process.exit(0);
  })
  .catch((error) => {
    console.error("DDInter import failed:", error);
    process.exit(1);
  });