import fs from "node:fs";
import path from "node:path";
import mongoose from "mongoose";
import { DrugModel } from "../models/drug.js";
import { connectToDatabase } from "../database.js";

const rxNormFilePath = path.join(
  process.env.USERPROFILE ?? "",
  "Downloads",
  "RxNorm_full_prescribe_08032026",
  "rrf",
  "RXNCONSO.RRF",
);

async function importRxNorm() {
  await connectToDatabase();

  const fileContent = fs.readFileSync(rxNormFilePath, "utf-8");

  const drugs = fileContent
    .split(/\r?\n/)
    .filter(Boolean)
    .map((line) => line.split("|"))
    .filter((fields) => fields[12] === "SCD")
    .map((fields) => ({
      displayName: fields[14],
      normalizedName: fields[14].toLowerCase().trim(),
      genericName: fields[14],
      rxNormCui: fields[7],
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
    }));

  console.log(`Found ${drugs.length} RxNorm SCD concepts.`);

  if (drugs.length === 0) {
    console.log("No medications found. Import cancelled.");
    return;
  }

  await DrugModel.bulkWrite(
    drugs.map((drug) => ({
      updateOne: {
        filter: { rxNormCui: drug.rxNormCui },
        update: { $set: drug },
        upsert: true,
      },
    })),
    { ordered: false },
  );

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