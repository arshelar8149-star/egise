import fs from "node:fs";
import readline from "node:readline";
import mongoose from "mongoose";
import { connectToDatabase } from "../database.js";
import { DrugInteractionModel } from "../models/drugInteraction.js";

const twosidesFilePath = String.raw`C:\Users\arshe\Downloads\TWOSIDES\TWOSIDES.csv`;

const mappingFilePath = String.raw`C:\Users\arshe\Downloads\TWOSIDES\rxnorm_ingredient_to_scd_mapping.json`;

type IngredientToScdMapping = Record<
  string,
  Array<{
    rxNormCui: string;
    name: string;
  }>
>;

type TwosidesRow = {
  firstRxNormCui: string;
  secondRxNormCui: string;
  conditionMeddraId: string;
  conditionName: string;
  a: number;
  b: number;
  c: number;
  d: number;
  prr: number;
  prrError: number;
  meanReportingFrequency: number;
};

const ingredientToScdMapping: IngredientToScdMapping = JSON.parse(
  fs.readFileSync(mappingFilePath, "utf-8"),
);

function parseCsvLine(line: string): string[] {
  const fields: string[] = [];
  let currentField = "";
  let insideQuotes = false;

  for (let index = 0; index < line.length; index++) {
    const character = line[index];

    if (character === '"') {
      if (insideQuotes && line[index + 1] === '"') {
        currentField += '"';
        index++;
      } else {
        insideQuotes = !insideQuotes;
      }
    } else if (character === "," && !insideQuotes) {
      fields.push(currentField);
      currentField = "";
    } else {
      currentField += character;
    }
  }

  fields.push(currentField);

  return fields;
}

function parseNumber(value: string): number {
  const number = Number(value.trim());

  if (!Number.isFinite(number)) {
    throw new Error(`Invalid numeric value: ${value}`);
  }

  return number;
}

function parseTwosidesRow(line: string): TwosidesRow {
  const fields = parseCsvLine(line);

  if (fields.length !== 13) {
    throw new Error(`Expected 13 fields but found ${fields.length}`);
  }

  return {
    firstRxNormCui: fields[0].trim(),
    secondRxNormCui: fields[2].trim(),
    conditionMeddraId: fields[4].trim(),
    conditionName: fields[5].trim(),
    a: parseNumber(fields[6]),
    b: parseNumber(fields[7]),
    c: parseNumber(fields[8]),
    d: parseNumber(fields[9]),
    prr: parseNumber(fields[10]),
    prrError: parseNumber(fields[11]),
    meanReportingFrequency: parseNumber(fields[12]),
  };
}

function hasCurrentScdMapping(ingredientId: string): boolean {
  return Boolean(ingredientToScdMapping[ingredientId]?.length);
}

function createInteractionDocument(row: TwosidesRow) {
  const [first, second] =
    Number(row.firstRxNormCui) <= Number(row.secondRxNormCui)
      ? [row.firstRxNormCui, row.secondRxNormCui]
      : [row.secondRxNormCui, row.firstRxNormCui];

  return {
    firstRxNormCui: first,
    secondRxNormCui: second,

    conditionMeddraId: row.conditionMeddraId,
    conditionName: row.conditionName,

    severity: "unknown" as const,

    description:
      `TWOSIDES reported an association between ingredient RxNorm IDs ` +
      `${first} and ${second} for the adverse event ` +
      `"${row.conditionName}".`,

    management: undefined,
    mechanism: undefined,
    evidenceLevel: "pharmacovigilance signal",

    a: row.a,
    b: row.b,
    c: row.c,
    d: row.d,
    prr: row.prr,
    prrError: row.prrError,
    meanReportingFrequency: row.meanReportingFrequency,

    sourceName: "TWOSIDES",
    sourceVersion: "nSIDES TWOSIDES",
    references: [],

    isActive: true,
  };
}

async function importTwosides(): Promise<void> {
  await connectToDatabase();

  console.log("Loading TWOSIDES file...");
  console.log(`File: ${twosidesFilePath}`);
  console.log("Only rows with current RxNorm SCD mappings will be imported.");
  console.log();

  const fileStream = fs.createReadStream(twosidesFilePath, {
    encoding: "utf-8",
    highWaterMark: 1024 * 1024,
  });

  const lineReader = readline.createInterface({
    input: fileStream,
    crlfDelay: Infinity,
  });

  let isHeader = true;
  let processedRows = 0;
  let importedRows = 0;
  let unmappedRows = 0;
  let skippedRows = 0;

  const batch = [];
  const batchSize = 5000;

  for await (const line of lineReader) {
    if (isHeader) {
      isHeader = false;
      continue;
    }

    if (!line.trim()) {
      continue;
    }

    processedRows++;

    try {
      const row = parseTwosidesRow(line);

      if (
        !row.firstRxNormCui ||
        !row.secondRxNormCui ||
        !row.conditionMeddraId
      ) {
        skippedRows++;
        continue;
      }

      if (
        !hasCurrentScdMapping(row.firstRxNormCui) ||
        !hasCurrentScdMapping(row.secondRxNormCui)
      ) {
        unmappedRows++;
        continue;
      }

      const document = createInteractionDocument(row);

      batch.push({
        updateOne: {
          filter: {
            firstRxNormCui: document.firstRxNormCui,
            secondRxNormCui: document.secondRxNormCui,
            conditionMeddraId: document.conditionMeddraId,
          },
          update: {
            $set: document,
          },
          upsert: true,
        },
      });

      if (batch.length >= batchSize) {
        const result = await DrugInteractionModel.bulkWrite(batch, {
          ordered: false,
        });

        importedRows += result.upsertedCount + result.modifiedCount;
        batch.length = 0;
      }

      if (processedRows % 100_000 === 0) {
        console.log(
          `Processed: ${processedRows.toLocaleString()} | ` +
            `Imported/updated: ${importedRows.toLocaleString()} | ` +
            `Unmapped: ${unmappedRows.toLocaleString()} | ` +
            `Skipped: ${skippedRows.toLocaleString()}`,
        );
      }
    } catch (error) {
      skippedRows++;

      if (skippedRows <= 10) {
        console.error("Skipped invalid row:", error);
      }
    }
  }

  if (batch.length > 0) {
    const result = await DrugInteractionModel.bulkWrite(batch, {
      ordered: false,
    });

    importedRows += result.upsertedCount + result.modifiedCount;
  }

  console.log();
  console.log("TWOSIDES import finished.");
  console.log(`Processed rows: ${processedRows.toLocaleString()}`);
  console.log(`Imported/updated rows: ${importedRows.toLocaleString()}`);
  console.log(`Unmapped rows: ${unmappedRows.toLocaleString()}`);
  console.log(`Skipped rows: ${skippedRows.toLocaleString()}`);
}

importTwosides()
  .catch((error) => {
    console.error("TWOSIDES import failed:", error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await mongoose.disconnect();
  });