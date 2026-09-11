import fs from "node:fs";
import readline from "node:readline";
import { connectToDatabase } from "../database.js";
import { DrugPairSummaryModel } from "../models/drugPairSummary.js";

const inputFilePath =
  "C:\\Users\\arshe\\Downloads\\TWOSIDES\\twosides_pair_summary.csv";

type SummaryRow = {
  firstRxNormCui: string;
  secondRxNormCui: string;
  eventCount: number;
  conditionCount: number;
  maxPrr: number;
  maxReportingFrequency: number;
};

async function importSummary(): Promise<void> {
  await connectToDatabase();

  const fileStream = fs.createReadStream(inputFilePath, {
    encoding: "utf-8",
  });

  const reader = readline.createInterface({
    input: fileStream,
    crlfDelay: Infinity,
  });

  const batch: SummaryRow[] = [];
  const batchSize = 1000;
  let processed = 0;

  for await (const line of reader) {
    if (!line.trim()) {
      continue;
    }

    if (processed === 0) {
      processed++;
      continue;
    }

    const columns = line.split(",");

    if (columns.length !== 6) {
      continue;
    }

    batch.push({
      firstRxNormCui: columns[0],
      secondRxNormCui: columns[1],
      eventCount: Number(columns[2]),
      conditionCount: Number(columns[3]),
      maxPrr: Number(columns[4]),
      maxReportingFrequency: Number(columns[5]),
    });

    if (batch.length >= batchSize) {
      await saveBatch(batch);
      processed += batch.length;
      batch.length = 0;

      if (processed % 10000 === 0) {
        console.log(`Imported ${processed.toLocaleString()} pairs...`);
      }
    }
  }

  if (batch.length > 0) {
    await saveBatch(batch);
    processed += batch.length;
  }

  console.log(
    `Finished importing ${processed.toLocaleString()} drug-pair summaries.`,
  );

  process.exit(0);
}

async function saveBatch(rows: SummaryRow[]): Promise<void> {
  await DrugPairSummaryModel.bulkWrite(
    rows.map((row) => ({
      updateOne: {
        filter: {
          firstRxNormCui: row.firstRxNormCui,
          secondRxNormCui: row.secondRxNormCui,
        },
        update: {
          $set: {
            ...row,
            sourceName: "TWOSIDES",
            sourceVersion: "nSIDES TWOSIDES",
          },
        },
        upsert: true,
      },
    })),
  );
}

void importSummary();