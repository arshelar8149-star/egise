import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";
import { MIGRATION_COLLECTIONS, MigrationCollectionName } from "./backupMigrationCollections.js";


/**
 * Generates synthetic cold-storage backup archives (.ndjson.gz, .sha256, .indexes.json)
 * for isolated restore rehearsals without connecting to MongoDB Atlas or reading real data.
 */
export function generateSyntheticFixtures(targetDir?: string, timestamp: string = "20261009_synthetic"): {
  outputDir: string;
  timestamp: string;
  createdFiles: string[];
} {
  const outputDir = targetDir
    ? path.resolve(targetDir)
    : path.resolve(process.cwd(), "backups", "cold_storage");

  if (!fs.existsSync(outputDir)) {
    fs.mkdirSync(outputDir, { recursive: true });
  }

  const fixtureData: Record<MigrationCollectionName, { docs: any[]; indexes: any[] }> = {
    drugs: {
      docs: [
        {
          rxNormCui: "198211",
          rxAui: "12323821",
          displayName: "Simvastatin 40 MG Oral Tablet",
          normalizedName: "simvastatin",
        },
      ],
      indexes: [
        { v: 2, key: { _id: 1 }, name: "_id_" },
        {
          v: 2,
          key: { rxNormCui: 1 },
          name: "rxNormCui_1",
          unique: true,
          sparse: true,
        },
        { v: 2, key: { normalizedName: 1 }, name: "normalizedName_1" },
      ],
    },
    rxnormingredients: {
      docs: [
        {
          rxNormCui: "36567",
          rxAui: "12250576",
          ingredientName: "Simvastatin",
          normalizedName: "simvastatin",
        },
      ],
      indexes: [
        { v: 2, key: { _id: 1 }, name: "_id_" },
        { v: 2, key: { rxNormCui: 1 }, name: "rxNormCui_1", unique: true },
        { v: 2, key: { ingredientName: 1 }, name: "ingredientName_1" },
      ],
    },
    rxnormdrugingredients: {
      docs: [
        {
          drugRxNormCui: "198211",
          ingredientRxNormCui: "36567",
          drugName: "Simvastatin 40 MG Oral Tablet",
          ingredientName: "Simvastatin",
        },
      ],
      indexes: [
        { v: 2, key: { _id: 1 }, name: "_id_" },
        {
          v: 2,
          key: { drugRxNormCui: 1, ingredientRxNormCui: 1 },
          name: "drugRxNormCui_1_ingredientRxNormCui_1",
          unique: true,
        },
      ],
    },
    dailymedevidence: {
      docs: [
        {
          ingredientRxNormCui: "36567",
          setId: "daily-set-001",
          ingredientName: "Simvastatin",
        },
      ],
      indexes: [
        { v: 2, key: { _id: 1 }, name: "_id_" },
        {
          v: 2,
          key: { ingredientRxNormCui: 1, setId: 1 },
          name: "ingredientRxNormCui_1_setId_1",
          unique: true,
        },
      ],
    },
  };

  const createdFiles: string[] = [];

  for (const [coll, data] of Object.entries(fixtureData)) {
    const archPath = path.join(outputDir, `${coll}_backup_${timestamp}.ndjson.gz`);
    const lines = data.docs.map((d) => JSON.stringify(d)).join("\n") + "\n";
    const gz = zlib.gzipSync(Buffer.from(lines, "utf8"));
    fs.writeFileSync(archPath, gz);
    createdFiles.push(archPath);

    const sha = crypto.createHash("sha256").update(gz).digest("hex");
    const shaPath = `${archPath}.sha256`;
    fs.writeFileSync(shaPath, `${sha}  ${path.basename(archPath)}\n`);
    createdFiles.push(shaPath);

    const metaPath = path.join(outputDir, `${coll}_backup_${timestamp}.indexes.json`);
    fs.writeFileSync(
      metaPath,
      JSON.stringify(
        {
          collection: coll,
          indexes: data.indexes,
        },
        null,
        2,
      ),
    );
    createdFiles.push(metaPath);
  }

  return { outputDir, timestamp, createdFiles };
}

// CLI entry point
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
  const args = process.argv.slice(2);
  const dirIndex = args.indexOf("--out-dir");
  const targetDir = dirIndex !== -1 && args[dirIndex + 1] ? args[dirIndex + 1] : undefined;
  const tsIndex = args.indexOf("--timestamp");
  const ts = tsIndex !== -1 && args[tsIndex + 1] ? args[tsIndex + 1] : "20261009_synthetic";

  const result = generateSyntheticFixtures(targetDir, ts);
  console.info(`✓ Generated synthetic backup fixtures for all 4 migration collections in '${result.outputDir}':`);
  for (const f of result.createdFiles) {
    console.info(`  - ${path.basename(f)}`);
  }
}

