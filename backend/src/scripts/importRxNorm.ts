import "dotenv/config";
import fs from "node:fs";
import path from "node:path";
import mongoose, { AnyBulkWriteOperation } from "mongoose";
import { DrugModel } from "../models/drug.js";
import { connectToDatabase } from "../database.js";
import { parseRxNormConcept } from "../utils/rxNormParser.js";

const rxNormFilePath = path.join(
  process.env.USERPROFILE ?? "",
  "Downloads",
  "RxNorm_full_prescribe_08032026",
  "rrf",
  "RXNCONSO.RRF",
);

type RxNormDrug = {
  displayName: string;
  normalizedName: string;
  genericName: string;
  rxNormCui: string;
  sourceIdentifiers: {
    sourceName: string;
    identifier: string;
    sourceVersion: string;
  }[];
  sourceMetadata: {
    sourceName: string;
    sourceVersion: string;
    retrievedAt: Date;
  }[];
};

async function importRxNorm() {
  await connectToDatabase();

  const fileContent = fs.readFileSync(rxNormFilePath, "utf-8");

  const drugs: RxNormDrug[] = fileContent
    .split(/\r?\n/)
    .filter(Boolean)
    .map((line) => line.split("|"))
    .filter((fields) => fields[12] === "SCD")
    .map((fields) => {
      const parsed = parseRxNormConcept(fields[14]);

      return {
        displayName: fields[14],
        normalizedName: fields[14].toLowerCase().trim(),
        genericName: fields[14],
        rxNormCui: fields[7],
        dosageForm: parsed.dosageForm,
        route: parsed.route,
        strength: parsed.strength,
        sourceIdentifiers: [
          {
            sourceName: "RxNorm",
            identifier: fields[7],
            sourceVersion: "2026-08-03",
          },
        ],
        sourceMetadata: [
          {
            sourceName: "RxNorm",
            sourceVersion: "2026-08-03",
            retrievedAt: new Date(),
          },
        ],
      };
    });

  console.log(`Found ${drugs.length} RxNorm SCD concepts.`);

  if (drugs.length === 0) {
    console.log("No medications found. Import cancelled.");
    return;
  }

  const operations: AnyBulkWriteOperation<RxNormDrug>[] = drugs.map(
    (drug) => ({
      updateOne: {
        filter: { rxNormCui: drug.rxNormCui },
        update: { $set: drug },
        upsert: true,
      },
    }),
  );

  await DrugModel.bulkWrite(operations, { ordered: false });

  console.log(`Imported ${drugs.length} RxNorm medications.`);
}

importRxNorm()
  .catch((error) => {
    console.error("RxNorm import failed:", error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await mongoose.disconnect();
  });