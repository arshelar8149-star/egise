import "dotenv/config";

import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import mongoose from "mongoose";

import { connectToDatabase } from "../database.js";
import { loadAuiToCuiDictionaries } from "../services/rxNormResolutionService.js";
import {
  DEFAULT_RXNORM_RRF_DIR,
  deriveValidatedSbdToScdBrands,
  parseRxNormConsoFile,
  parseRxNormRelFile,
  type BrandProductEntry,
} from "../services/rxNormRrfBrandService.js";

export type BrandBackfillDryRunReport = {
  collection: string;
  databaseStageDetected: "stage0_legacy_rxaui" | "stage3_canonical_rxcui";
  totalCatalogDrugs: number;
  rrfActiveSbds: number;
  rrfMatchedSbdsToCatalogScd: number;
  rrfAmbiguousSbds: number;
  rrfUnmatchedSbds: number;
  catalogScdsReceivingBrands: number;
  catalogScdsWithSingleBrand: number;
  catalogScdsWithMultipleBrands: number;
  catalogScdsWithoutBrands: number;
  totalBrandProductLinks: number;
  dryRunOnly: boolean;
  sampleMappings: Array<{
    storageRxNormCui: string;
    canonicalScdCui: string;
    displayName: string;
    brandNames: string[];
    brandProducts: BrandProductEntry[];
  }>;
};

/**
 * Computes authoritative SBD -> SCD brand backfill operations supporting both
 * Stage 0 (drugs.rxNormCui = legacy RxAUI) and Stage 3 (drugs.rxNormCui = canonical RxCUI)
 * schemas without heuristic matching or modifying non-brand fields.
 */
export async function populateDrugBrandNames(options?: {
  collectionName?: "drugs" | "drugs_staging";
  apply?: boolean;
  backupOutPath?: string;
  consoPath?: string;
  relPath?: string;
}): Promise<BrandBackfillDryRunReport> {
  const collectionName = options?.collectionName ?? "drugs";
  const apply =
    Boolean(options?.apply) && process.env.RUN_PRODUCTION_IMPORTER === "true";

  const consoPath =
    options?.consoPath ?? path.join(DEFAULT_RXNORM_RRF_DIR, "RXNCONSO.RRF");
  const relPath =
    options?.relPath ?? path.join(DEFAULT_RXNORM_RRF_DIR, "RXNREL.RRF");

  const conso = parseRxNormConsoFile(consoPath);
  const rels = parseRxNormRelFile(relPath);
  const { auiToCui } = loadAuiToCuiDictionaries();

  await connectToDatabase();
  const db = mongoose.connection.db;
  if (!db) {
    throw new Error("MongoDB connection handle unavailable.");
  }

  const drugsCol = db.collection(collectionName);
  const catalogDocs = await drugsCol
    .find({})
    .project({
      _id: 1,
      rxNormCui: 1,
      rxAui: 1,
      displayName: 1,
      brandNames: 1,
    })
    .toArray();

  const hasStage3Aui = catalogDocs.some(
    (doc) => typeof doc.rxAui === "string" && doc.rxAui.trim().length > 0,
  );
  const databaseStageDetected = hasStage3Aui
    ? "stage3_canonical_rxcui"
    : "stage0_legacy_rxaui";

  // Map catalog SCD document _id -> canonical SCD RxNorm CUI using exact Stage 0 / Stage 3 provenance
  const catalogScdCuis = new Set<string>();
  const docToCanonicalScdCui = new Map<
    string,
    {
      _id: mongoose.mongo.BSON.Document["_id"];
      storageRxNormCui: string;
      canonicalScdCui: string;
      displayName: string;
    }
  >();

  for (const doc of catalogDocs) {
    const rawId = String(doc.rxNormCui ?? "").trim();
    const rawAui = String(doc.rxAui ?? "").trim();
    if (!rawId) continue;

    let canonicalScdCui: string | undefined;
    if (databaseStageDetected === "stage3_canonical_rxcui" || rawAui) {
      canonicalScdCui = rawId;
    } else {
      canonicalScdCui =
        auiToCui.get(rawId) ?? conso.conceptsByAui.get(rawId)?.cui;
    }

    if (canonicalScdCui && conso.activeScdsByCui.has(canonicalScdCui)) {
      catalogScdCuis.add(canonicalScdCui);
      docToCanonicalScdCui.set(String(doc._id), {
        _id: doc._id,
        storageRxNormCui: rawId,
        canonicalScdCui,
        displayName: String(doc.displayName ?? "").trim(),
      });
    }
  }

  const brandResult = deriveValidatedSbdToScdBrands(conso, rels, catalogScdCuis);

  const sampleMappings: BrandBackfillDryRunReport["sampleMappings"] = [];
  const sampleTargets = new Set([
    "Aleve",
    "Anaprox",
    "Fioricet",
    "Advil",
    "Lipitor",
    "Lamictal",
    "Neurontin",
    "Topamax",
    "Plan B One-Step",
  ]);

  let catalogScdsReceivingBrands = 0;
  let catalogScdsWithSingleBrand = 0;
  let catalogScdsWithMultipleBrands = 0;
  let totalBrandProductLinks = 0;

  const bulkOps: mongoose.mongo.AnyBulkWriteOperation<mongoose.mongo.Document>[] = [];

  for (const meta of docToCanonicalScdCui.values()) {
    const group = brandResult.linksByScdCui.get(meta.canonicalScdCui);
    const brandNames = group?.brandNames ?? [];
    const brandProducts = group?.brandProducts ?? [];

    if (brandNames.length > 0) {
      catalogScdsReceivingBrands++;
      totalBrandProductLinks += brandProducts.length;
      if (brandNames.length === 1) {
        catalogScdsWithSingleBrand++;
      } else {
        catalogScdsWithMultipleBrands++;
      }

      if (
        sampleMappings.length < 25 &&
        brandNames.some((b) => sampleTargets.has(b))
      ) {
        sampleMappings.push({
          storageRxNormCui: meta.storageRxNormCui,
          canonicalScdCui: meta.canonicalScdCui,
          displayName: meta.displayName,
          brandNames,
          brandProducts,
        });
      }
    }

    if (apply && brandNames.length > 0) {
      bulkOps.push({
        updateOne: {
          filter: { _id: meta._id },
          update: {
            $set: {
              brandNames,
              brandProducts,
            },
          },
        },
      });
    }
  }

  if (apply) {
    if (options?.backupOutPath) {
      fs.mkdirSync(path.dirname(options.backupOutPath), { recursive: true });
      fs.writeFileSync(
        options.backupOutPath,
        JSON.stringify(catalogDocs, null, 2),
        "utf8",
      );
    }

    if (bulkOps.length > 0) {
      await drugsCol.bulkWrite(bulkOps, { ordered: false });
    }
  }

  return {
    collection: collectionName,
    databaseStageDetected,
    totalCatalogDrugs: catalogDocs.length,
    rrfActiveSbds: brandResult.totalActiveSbds,
    rrfMatchedSbdsToCatalogScd: brandResult.matchedSbdCount,
    rrfAmbiguousSbds: brandResult.ambiguousSbdToMultiScdCount,
    rrfUnmatchedSbds: brandResult.unmatchedSbdCount,
    catalogScdsReceivingBrands,
    catalogScdsWithSingleBrand,
    catalogScdsWithMultipleBrands,
    catalogScdsWithoutBrands: catalogDocs.length - catalogScdsReceivingBrands,
    totalBrandProductLinks,
    dryRunOnly: !apply,
    sampleMappings,
  };
}

const isDirectExecution =
  Boolean(process.argv[1]) &&
  pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;

if (isDirectExecution) {
  const applyRequested =
    process.argv.includes("--apply") &&
    process.env.RUN_PRODUCTION_IMPORTER === "true";
  const targetCollection = process.argv.includes("--staging")
    ? "drugs_staging"
    : "drugs";

  void populateDrugBrandNames({
    collectionName: targetCollection,
    apply: applyRequested,
  })
    .then((report) => {
      console.info("\n=== RXNORM SBD -> SCD BRAND BACKFILL REPORT ===");
      console.info(JSON.stringify(report, null, 2));
    })
    .catch((error) => {
      console.error("Brand backfill script failed:", error);
      process.exitCode = 1;
    })
    .finally(async () => {
      if (mongoose.connection.readyState !== 0) {
        await mongoose.disconnect();
      }
    });
}
