import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import mongoose from "mongoose";

import {
  buildNonDestructiveRxNormOperations,
  importRxNorm,
  parseImportRxNormArgs,
  prepareRxNormScdDrugs,
  resolveImportRxNormExecutionConfig,
  type ImportRxNormCollectionLike,
  type ImportRxNormDbLike,
  type ImportRxNormTargetCollection,
} from "./importRxNorm.js";
import {
  clearRxNormResolutionCache,
  KNOWN_COLLISION_IDENTIFIERS,
  resolveDrugIdentifiersBatch,
  type RxNormStoreAdapter,
} from "../services/rxNormResolutionService.js";
import { resolveRxNormRrfDir } from "../services/rxNormRrfBrandService.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const BACKEND_ROOT = path.resolve(__dirname, "../..");

function getNestedValue(doc: Record<string, unknown>, dottedKey: string): unknown {
  const parts = dottedKey.split(".");
  let current: unknown = doc;
  for (const part of parts) {
    if (current === null || current === undefined || typeof current !== "object") {
      return undefined;
    }
    current = (current as Record<string, unknown>)[part];
  }
  return current;
}

function matchesSimpleFilter(
  doc: Record<string, unknown>,
  filter: Record<string, unknown>,
): boolean {
  for (const [key, val] of Object.entries(filter)) {
    if (getNestedValue(doc, key) !== val) {
      return false;
    }
  }
  return true;
}

function cloneDoc<T>(val: T): T {
  return structuredClone(val);
}

/**
 * In-memory collection simulator supporting find + updateOne ($set, $setOnInsert, upsert).
 * Enforces hard isolation guarantees to prove production 'drugs' is never accessed or modified.
 */
function createMockImportDb(params: {
  initialStagingDocs?: Array<Record<string, unknown>>;
  initialProdDocs?: Array<Record<string, unknown>>;
  forbidProdAccess?: boolean;
}): {
  db: ImportRxNormDbLike;
  stagingDocs: Array<Record<string, unknown>>;
  prodDocs: Array<Record<string, unknown>>;
  stagingBulkWrites: Array<Array<Record<string, unknown>>>;
  prodBulkWrites: Array<Array<Record<string, unknown>>>;
  accessedCollections: ImportRxNormTargetCollection[];
} {
  const stagingDocs = (params.initialStagingDocs ?? []).map(cloneDoc);
  const prodDocs = (params.initialProdDocs ?? []).map(cloneDoc);
  const stagingBulkWrites: Array<Array<Record<string, unknown>>> = [];
  const prodBulkWrites: Array<Array<Record<string, unknown>>> = [];
  const accessedCollections: ImportRxNormTargetCollection[] = [];

  const makeCollectionHandle = (
    _target: ImportRxNormTargetCollection,
    rows: Array<Record<string, unknown>>,
    writeLog: Array<Array<Record<string, unknown>>>,
  ): ImportRxNormCollectionLike => ({
    find: (filter = {}) => ({
      toArray: async () =>
        rows.filter((doc) => matchesSimpleFilter(doc, filter)).map(cloneDoc),
    }),
    bulkWrite: async (operations) => {
      writeLog.push(cloneDoc(operations));
      for (const op of operations) {
        const updateOne = op.updateOne as
          | {
              filter: Record<string, unknown>;
              update: {
                $set?: Record<string, unknown>;
                $setOnInsert?: Record<string, unknown>;
              };
              upsert?: boolean;
            }
          | undefined;
        if (!updateOne) {
          throw new Error(`Unsupported mock bulkWrite op: ${JSON.stringify(op)}`);
        }

        const existingIndex = rows.findIndex((doc) =>
          matchesSimpleFilter(doc, updateOne.filter),
        );

        if (existingIndex >= 0) {
          const targetDoc = cloneDoc(rows[existingIndex]);
          if (updateOne.update.$set) {
            for (const [k, v] of Object.entries(updateOne.update.$set)) {
              targetDoc[k] = cloneDoc(v);
            }
          }
          rows[existingIndex] = targetDoc;
        } else if (updateOne.upsert) {
          const inserted: Record<string, unknown> = {
            _id: `mock_${rows.length + 1}_${String(updateOne.filter.rxNormCui ?? "")}`,
          };
          if (updateOne.update.$setOnInsert) {
            for (const [k, v] of Object.entries(updateOne.update.$setOnInsert)) {
              inserted[k] = cloneDoc(v);
            }
          }
          if (updateOne.update.$set) {
            for (const [k, v] of Object.entries(updateOne.update.$set)) {
              inserted[k] = cloneDoc(v);
            }
          }
          rows.push(inserted);
        }
      }
      return { ok: 1 };
    },
  });

  const db: ImportRxNormDbLike = {
    collection: (name) => {
      accessedCollections.push(name);
      if (name === "drugs" && params.forbidProdAccess) {
        throw new Error("TEST FAILURE: Production collection 'drugs' must NEVER be accessed!");
      }
      if (name === "drugs_staging") {
        return makeCollectionHandle("drugs_staging", stagingDocs, stagingBulkWrites);
      }
      if (name === "drugs") {
        return makeCollectionHandle("drugs", prodDocs, prodBulkWrites);
      }
      throw new Error(`Unexpected collection request: ${name}`);
    },
  };

  return {
    db,
    stagingDocs,
    prodDocs,
    stagingBulkWrites,
    prodBulkWrites,
    accessedCollections,
  };
}

function writeMinimalRrfFixtures(dir: string): { consoPath: string; relPath: string } {
  // Include:
  // - Reminted active SCD 2747295 (Dec AUI 13078500, updated name) & 2747312 (Dec AUI 13078482)
  // - Existing SCD 198211 (Simvastatin 40mg, unchanged AUI 12323821, branded Zocor)
  // - New SCDs (197521 Clofazimine, 251200 Sertraline 200mg)
  // - Collision SCDs (1442128 Diclofenac, 311880 Mycophenolate, 1665497 Levofloxacin, 403975 Alosetron,
  //   403879 Imatinib, 1666622 Baclofen, 2534247 Tivozanib, 746606 Nilotinib, 197395 Benzocaine,
  //   430551 Benznidazole, 1087281 Boron/CaCO3, 310432 Gabapentin, 669278 Lycopene)
  // - Collision SBDs (1665190 Ativan, 2180558 Gloperba, 2756711 Nelkarmi, 1085767 Oralone,
  //   2467167 Nizoral Psoriasis, 2534244 Fotivda) — must NEVER leak as top-level SCD docs!
  // - Collision INs (1306194 Chamomile, 1311572 Decyl glucoside, 1425220 Ceteth-2, 2605801 Anisyl acetate)
  const mkRow = (cui: string, aui: string, tty: string, name: string, suppress = "N") =>
    `${cui}|ENG||||||${aui}||||RXNORM|${tty}||${name}||${suppress}|`;

  const consoLines = [
    mkRow("198211", "12323821", "SCD", "simvastatin 40 MG Oral Tablet"),
    mkRow("152923", "12363907", "SBD", "simvastatin 40 MG Oral Tablet [Zocor]"),
    mkRow(
      "2747295",
      "13078500",
      "SCD",
      "120 ACTUAT beclomethasone dipropionate 0.086 MG/ACTUAT / formoterol fumarate 0.0049 MG/ACTUAT / glycopyrrolate 0.0106 MG/ACTUAT Metered Dose Inhaler",
    ),
    mkRow(
      "2747312",
      "13078482",
      "SCD",
      "120 ACTUAT beclomethasone dipropionate 0.172 MG/ACTUAT / formoterol fumarate 0.0049 MG/ACTUAT / glycopyrrolate 0.0106 MG/ACTUAT Metered Dose Inhaler",
    ),
    mkRow("197521", "12336303", "SCD", "clofazimine 50 MG Oral Capsule"),
    mkRow("251200", "12339239", "SCD", "sertraline 200 MG Oral Tablet"),
    // Collisions — SCDs
    mkRow("1442128", "12332620", "SCD", "diclofenac 35 MG Oral Capsule"),
    mkRow("311880", "1442128", "SCD", "mycophenolate mofetil 200 MG/ML Oral Suspension"),
    mkRow("1665497", "12333427", "SCD", "50 ML levofloxacin 5 MG/ML Injection"),
    mkRow("403975", "1665497", "SCD", "alosetron 0.5 MG Oral Tablet"),
    mkRow("403879", "1665190", "SCD", "imatinib 400 MG Oral Tablet"),
    mkRow("1666622", "12333449", "SCD", "5 ML baclofen 2 MG/ML Injection"),
    mkRow("2534247", "12620243", "SCD", "tivozanib 1.34 MG Oral Capsule"),
    mkRow("746606", "2756711", "SCD", "nilotinib 200 MG Oral Capsule"),
    mkRow("197395", "12336678", "SCD", "benzocaine 0.1 MG/MG Topical Ointment"),
    mkRow("430551", "10266701", "SCD", "benznidazole 100 MG Oral Tablet"),
    mkRow("1087281", "12345000", "SCD", "boron 1.5 MG / calcium carbonate 500 MG Oral Tablet"),
    mkRow("310432", "1425220", "SCD", "gabapentin 400 MG Oral Capsule"),
    mkRow("669278", "2605801", "SCD", "lycopene 5 MG Oral Capsule"),
    // Collisions — Parent SCDs for SBDs + SBDs + INs
    mkRow("1665188", "12361452", "SCD", "1 ML lorazepam 2 MG/ML Injection"),
    mkRow("1665190", "12361453", "SBD", "1 ML lorazepam 2 MG/ML Injection [Ativan]"),
    mkRow("2180550", "12367370", "SCD", "colchicine 0.6 MG/ML Oral Solution"),
    mkRow("2180558", "12367372", "SBD", "colchicine 0.6 MG/ML Oral Solution [Gloperba]"),
    mkRow("2756709", "13094785", "SCD", "levothyroxine sodium 0.1 MG/ML Oral Solution"),
    mkRow("2756711", "13094787", "SBD", "levothyroxine sodium 0.1 MG/ML Oral Solution [Nelkarmi]"),
    mkRow("1085766", "12367309", "SCD", "triamcinolone acetonide 0.001 MG/MG Oral Paste"),
    mkRow("1085767", "12367310", "SBD", "triamcinolone acetonide 0.001 MG/MG Oral Paste [Oralone]"),
    mkRow("2467164", "12519860", "SCD", "ketoconazole 10 MG/ML Medicated Shampoo"),
    mkRow("2467167", "12519866", "SBD", "ketoconazole 10 MG/ML Medicated Shampoo [Nizoral Psoriasis]"),
    mkRow("2534242", "12620230", "SCD", "tivozanib 0.89 MG Oral Capsule"),
    mkRow("2534244", "12620236", "SBD", "tivozanib 0.89 MG Oral Capsule [Fotivda]"),
    mkRow("1306194", "12254116", "IN", "Chamaemelum nobile flower extract"),
    mkRow("1311572", "4661862", "IN", "decyl glucoside"),
    mkRow("1425220", "5469742", "IN", "ceteth-2"),
    mkRow("2605801", "12750451", "IN", "anisyl acetate"),
    // Suppressed SCD must be ignored
    mkRow("9999991", "8888881", "SCD", "obsolete concept 10 MG Oral Tablet", "O"),
  ];

  const mkRel = (src: string, rel: string, tgt: string) =>
    `${src}|${src}|CUI||${tgt}|${tgt}|CUI|${rel}|R1||RXNORM||N|||`;

  const relLines = [
    mkRel("152923", "tradename_of", "198211"),
    mkRel("1665190", "tradename_of", "1665188"),
    mkRel("2180558", "tradename_of", "2180550"),
    mkRel("2756711", "tradename_of", "2756709"),
    mkRel("1085767", "tradename_of", "1085766"),
    mkRel("2467167", "tradename_of", "2467164"),
    mkRel("2534244", "tradename_of", "2534242"),
  ];

  const consoPath = path.join(dir, "RXNCONSO.RRF");
  const relPath = path.join(dir, "RXNREL.RRF");
  fs.writeFileSync(consoPath, `${consoLines.join("\n")}\n`, "utf8");
  fs.writeFileSync(relPath, `${relLines.join("\n")}\n`, "utf8");
  return { consoPath, relPath };
}

async function runTests(): Promise<void> {
  console.info("\n=== Task 3F: importRxNorm Staging Safety & Field-Preservation Test Suite ===\n");
  assert.equal(mongoose.connection.readyState, 0, "Tests must start with disconnected mongoose");

  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "egise-import-rxnorm-test-"));
  try {
    const { consoPath, relPath } = writeMinimalRrfFixtures(tempDir);

    // -------------------------------------------------------------------------
    // 1. CLI parsing & ambiguous / conflicting target refusal
    // -------------------------------------------------------------------------
    console.info("[1/7] Testing CLI target parsing, dry-run default, and conflict refusal...");
    const defaultParsed = parseImportRxNormArgs([]);
    assert.deepEqual(defaultParsed, {
      helpRequested: false,
      staging: false,
      collectionName: undefined,
      apply: false,
      dryRun: true,
    });

    const stagingDryParsed = parseImportRxNormArgs(["--staging"]);
    assert.equal(stagingDryParsed.staging, true);
    assert.equal(stagingDryParsed.apply, false);
    assert.equal(stagingDryParsed.dryRun, true);

    const stagingApplyParsed = parseImportRxNormArgs(["--staging", "--apply"]);
    assert.equal(stagingApplyParsed.staging, true);
    assert.equal(stagingApplyParsed.apply, true);
    assert.equal(stagingApplyParsed.dryRun, false);

    assert.throws(
      () => parseImportRxNormArgs(["--apply", "--dry-run"]),
      /Conflicting mode flags/i,
    );
    assert.throws(
      () => parseImportRxNormArgs(["--staging", "--apply", "--dry-run"]),
      /Conflicting mode flags/i,
    );
    assert.throws(
      () => parseImportRxNormArgs(["--staging", "--production"]),
      /Conflicting target flags/i,
    );
    assert.throws(
      () => parseImportRxNormArgs(["--staging", "--prod"]),
      /Conflicting target flags/i,
    );
    assert.throws(
      () => parseImportRxNormArgs(["--staging", "--collection", "drugs"]),
      /Conflicting target options/i,
    );
    assert.throws(
      () => parseImportRxNormArgs(["--production", "--collection", "drugs_staging"]),
      /Conflicting target options/i,
    );
    assert.throws(
      () => parseImportRxNormArgs(["--collection", "rxnormingredients"]),
      /Unsupported target collection/i,
    );
    assert.throws(
      () => parseImportRxNormArgs(["--collection"]),
      /Missing value for --collection/i,
    );
    assert.throws(
      () => parseImportRxNormArgs(["--staging=false"]),
      /Unsupported or ambiguous argument/i,
    );

    assert.throws(
      () => resolveImportRxNormExecutionConfig({ apply: true, dryRun: true, staging: true }),
      /Conflicting mode options/i,
    );
    const cfgExplicitApplyAndFalseDryRun = resolveImportRxNormExecutionConfig({
      apply: true,
      dryRun: false,
      staging: true,
    });
    assert.equal(cfgExplicitApplyAndFalseDryRun.targetCollection, "drugs_staging");
    assert.equal(cfgExplicitApplyAndFalseDryRun.applyConfirmed, true);
    assert.equal(cfgExplicitApplyAndFalseDryRun.dryRunOnly, false);
    assert.throws(
      () => resolveImportRxNormExecutionConfig({ dryRun: false, staging: true }),
      /explicit apply=true/i,
    );
    assert.throws(
      () => resolveImportRxNormExecutionConfig({ staging: true, collectionName: "drugs", apply: true }),
      /Conflicting target options/i,
    );
    assert.throws(
      () => resolveImportRxNormExecutionConfig({ staging: false, collectionName: "drugs_staging", apply: true }),
      /Conflicting target options/i,
    );
    assert.throws(
      () => resolveImportRxNormExecutionConfig({ apply: true, runProductionImporterEnv: "" }),
      /Refusing production write to 'drugs' without RUN_PRODUCTION_IMPORTER="true"/i,
    );

    const cfgStagingApplyEvenWithProdEnv = resolveImportRxNormExecutionConfig({
      staging: true,
      apply: true,
      runProductionImporterEnv: "true",
    });
    assert.equal(cfgStagingApplyEvenWithProdEnv.targetCollection, "drugs_staging");
    assert.equal(cfgStagingApplyEvenWithProdEnv.dryRunOnly, false);

    console.info("  ✓ CLI and config conflict guards passed.");

    // -------------------------------------------------------------------------
    // 2. Dry-run default & mandatory --apply gating (even if RUN_PRODUCTION_IMPORTER=true)
    // -------------------------------------------------------------------------
    console.info("[2/7] Testing dry-run default & --apply gating...");
    const simvaCreatedAt = new Date("2026-09-10T15:30:08.171Z");
    const mockDry = createMockImportDb({
      initialStagingDocs: [
        {
          _id: "doc_simva",
          rxNormCui: "198211",
          rxAui: "12323821",
          displayName: "simvastatin 40 MG Oral Tablet",
          normalizedName: "simvastatin 40 mg oral tablet",
          genericName: "simvastatin 40 MG Oral Tablet",
          brandNames: [],
          brandProducts: [],
          synonyms: ["Simvastatin Custom Syn"],
          createdAt: simvaCreatedAt,
        },
      ],
      initialProdDocs: [{ _id: "prod_should_not_touch", rxNormCui: "12323821" }],
      forbidProdAccess: true,
    });

    const dryReport = await importRxNorm({
      staging: true,
      consoPath,
      relPath,
      sourceVersion: "2026-12-07",
      dbOverride: mockDry.db,
      runProductionImporterEnv: "true", // Must STILL stay dry-run without apply: true!
    });
    assert.equal(dryReport.targetCollection, "drugs_staging");
    assert.equal(dryReport.dryRunOnly, true);
    assert.equal(dryReport.writesExecuted, false);
    assert.equal(mockDry.stagingBulkWrites.length, 0);
    assert.equal(mockDry.prodBulkWrites.length, 0);
    assert.deepEqual(mockDry.accessedCollections, ["drugs_staging"]);
    assert.equal(mockDry.stagingDocs.length, 1);
    console.info("  ✓ Dry-run performed 0 writes and never accessed production drugs.");

    // -------------------------------------------------------------------------
    // 3. Staging-only writes, field preservation, and NO full-doc $set: drug
    // -------------------------------------------------------------------------
    console.info("[3/7] Testing --staging --apply non-destructive field preservation & production isolation...");
    const mockApply = createMockImportDb({
      initialStagingDocs: [
        {
          _id: "doc_simva",
          __v: 3,
          rxNormCui: "198211",
          rxAui: "12323821",
          displayName: "simvastatin 40 MG Oral Tablet",
          normalizedName: "simvastatin 40 mg oral tablet",
          genericName: "simvastatin 40 MG Oral Tablet",
          brandNames: [],
          brandProducts: [],
          synonyms: ["Zocor Generic", "MK-733"],
          classifications: [{ className: "HMG-CoA Reductase Inhibitor", system: "ATC" }],
          classification: { category: "Statin" },
          isActive: true,
          customCuratedNote: "preserve-me",
          sourceIdentifiers: [
            { sourceName: "RxNorm", identifier: "198211", sourceVersion: "2026-08-03", sourceUrl: "https://example.org/rxcui" },
            { sourceName: "RxNorm_RXAUI", identifier: "12323821", sourceVersion: "2026-08-03" },
            { sourceName: "DailyMed", identifier: "dm-set-99", sourceVersion: "2026-08-01" },
          ],
          sourceMetadata: [
            { sourceName: "RxNorm", sourceVersion: "2026-08-03", retrievedAt: new Date("2026-09-30T00:00:00Z") },
            { sourceName: "DailyMed", sourceVersion: "2026-08-01", retrievedAt: new Date("2026-09-30T00:00:00Z") },
          ],
          createdAt: simvaCreatedAt,
        },
        // Retired Aug SCD not in Dec fixture — must remain untouched!
        {
          _id: "doc_retired",
          rxNormCui: "888777",
          rxAui: "999888",
          displayName: "legacy retired medication 10 MG Oral Tablet",
          normalizedName: "legacy retired medication 10 mg oral tablet",
          brandNames: ["LegacyBrand"],
          brandProducts: [],
          createdAt: simvaCreatedAt,
        },
        // Existing re-minted AUI SCDs (2747295 and 2747312) with legacy Stage-3 AUIs
        {
          _id: "doc_2747295",
          rxNormCui: "2747295",
          rxAui: "13064450",
          displayName: "120 ACTUAT beclomethasone dipropionate 0.1 MG/ACTUAT / formoterol fumarate 0.006 MG/ACTUAT / glycopyrrolate 0.0125 MG/ACTUAT Metered Dose Inhaler",
          normalizedName: "120 actuat beclomethasone dipropionate 0.1 mg/actuat / formoterol fumarate 0.006 mg/actuat / glycopyrrolate 0.0125 mg/actuat metered dose inhaler",
          genericName: "120 ACTUAT beclomethasone dipropionate 0.1 MG/ACTUAT / formoterol fumarate 0.006 MG/ACTUAT / glycopyrrolate 0.0125 MG/ACTUAT Metered Dose Inhaler",
          brandNames: ["CuratedLegacyBrand"],
          brandProducts: [
            {
              brandName: "CuratedLegacyBrand",
              normalizedBrandName: "curatedlegacybrand",
              sbdRxNormCui: "9991112",
              sbdRxAui: "9991113",
              displayName: "curated product",
            },
          ],
          synonyms: ["Trimbow Legacy"],
          sourceIdentifiers: [
            { sourceName: "RxNorm", identifier: "2747295", sourceVersion: "2026-08-03" },
            { sourceName: "RxNorm_RXAUI", identifier: "13064450", sourceVersion: "2026-08-03" },
          ],
          createdAt: simvaCreatedAt,
        },
        {
          _id: "doc_2747312",
          rxNormCui: "2747312",
          rxAui: "13064472",
          displayName: "120 ACTUAT beclomethasone dipropionate 0.2 MG/ACTUAT / formoterol fumarate 0.006 MG/ACTUAT / glycopyrrolate 0.0125 MG/ACTUAT Metered Dose Inhaler",
          normalizedName: "120 actuat beclomethasone dipropionate 0.2 mg/actuat / formoterol fumarate 0.006 mg/actuat / glycopyrrolate 0.0125 mg/actuat metered dose inhaler",
          genericName: "120 ACTUAT beclomethasone dipropionate 0.2 MG/ACTUAT / formoterol fumarate 0.006 MG/ACTUAT / glycopyrrolate 0.0125 MG/ACTUAT Metered Dose Inhaler",
          brandNames: [],
          brandProducts: [],
          sourceIdentifiers: [
            { sourceName: "RxNorm", identifier: "2747312", sourceVersion: "2026-08-03" },
            { sourceName: "RxNorm_RXAUI", identifier: "13064472", sourceVersion: "2026-08-03" },
          ],
          createdAt: simvaCreatedAt,
        },
      ],
      initialProdDocs: [{ _id: "prod_immutable", rxNormCui: "12323821", displayName: "Untouched Prod" }],
      forbidProdAccess: true,
    });

    const auiToCuiFixture = new Map<string, string>([
      ["12323821", "198211"],
      ["13064450", "2747295"],
      ["13078500", "2747295"],
      ["13064472", "2747312"],
      ["13078482", "2747312"],
      ["1442128", "311880"],
      ["1665497", "403975"],
      ["1665190", "403879"],
      ["2756711", "746606"],
      ["1425220", "310432"],
      ["2605801", "669278"],
    ]);

    const applyReport = await importRxNorm({
      staging: true,
      apply: true,
      consoPath,
      relPath,
      sourceVersion: "2026-12-07",
      dbOverride: mockApply.db,
      auiToCuiOverride: auiToCuiFixture,
      runProductionImporterEnv: "true", // Even when true, --staging NEVER touches prod!
    });

    assert.equal(applyReport.targetCollection, "drugs_staging");
    assert.equal(applyReport.writesExecuted, true);
    assert.equal(applyReport.retiredExistingCount, 1);
    assert.equal(mockApply.prodBulkWrites.length, 0);
    assert.ok(!mockApply.accessedCollections.includes("drugs"));
    assert.equal(mockApply.stagingBulkWrites.length, 1);

    // Inspect raw bulkWrite operations to prove NO full-doc $set replacement occurred
    const ops = mockApply.stagingBulkWrites[0];
    for (const op of ops) {
      const updateOne = op.updateOne as {
        filter: Record<string, unknown>;
        update: { $set?: Record<string, unknown>; $setOnInsert?: Record<string, unknown> };
        upsert?: boolean;
      };
      if (updateOne.update.$set) {
        const forbiddenOverwriteKeys = [
          "_id",
          "__v",
          "createdAt",
          "rxNormCui",
          "synonyms",
          "classifications",
          "classification",
          "isActive",
          "customCuratedNote",
        ];
        for (const key of forbiddenOverwriteKeys) {
          assert.equal(
            key in updateOne.update.$set,
            false,
            `Existing update $set must never overwrite '${key}'`,
          );
        }
      }
    }

    const updatedSimva = mockApply.stagingDocs.find((d) => d.rxNormCui === "198211");
    assert.ok(updatedSimva);
    assert.equal(updatedSimva.__v, 3);
    assert.deepEqual(updatedSimva.synonyms, ["Zocor Generic", "MK-733"]);
    assert.equal(updatedSimva.customCuratedNote, "preserve-me");
    assert.equal(updatedSimva.isActive, true);
    assert.deepEqual(updatedSimva.classification, { category: "Statin" });
    assert.deepEqual(updatedSimva.brandNames, ["Zocor"]);
    assert.equal((updatedSimva.createdAt as Date).toISOString(), simvaCreatedAt.toISOString());
    const simvaIds = updatedSimva.sourceIdentifiers as Array<Record<string, unknown>>;
    assert.ok(simvaIds.some((s) => s.sourceName === "DailyMed" && s.identifier === "dm-set-99"));
    assert.ok(
      simvaIds.some(
        (s) =>
          s.sourceName === "RxNorm" &&
          s.identifier === "198211" &&
          s.sourceVersion === "2026-12-07" &&
          s.sourceUrl === "https://example.org/rxcui",
      ),
    );
    const simvaMeta = updatedSimva.sourceMetadata as Array<Record<string, unknown>>;
    assert.ok(simvaMeta.some((m) => m.sourceName === "DailyMed"));
    assert.equal(
      (simvaMeta.find((m) => m.sourceName === "RxNorm")?.retrievedAt as Date).toISOString(),
      "2026-09-30T00:00:00.000Z",
    );

    const retiredDoc = mockApply.stagingDocs.find((d) => d.rxNormCui === "888777");
    assert.ok(retiredDoc && retiredDoc.displayName === "legacy retired medication 10 MG Oral Tablet");
    assert.equal(
      mockApply.stagingDocs.some((d) => d.rxNormCui === "9999991"),
      false,
      "Suppressed SCDs must never be imported",
    );
    console.info("  ✓ Field preservation, retired doc retention, and targeted $set verified.");

    // -------------------------------------------------------------------------
    // 4. Two re-minted AUIs (2747295 & 2747312) preserve legacy rxAui + resolution
    // -------------------------------------------------------------------------
    console.info("[4/7] Testing re-minted AUI handling (2747295 & 2747312) & legacy resolution...");
    assert.equal(applyReport.remintedAuiEntries.length, 2);

    const doc295 = mockApply.stagingDocs.find((d) => d.rxNormCui === "2747295");
    const doc312 = mockApply.stagingDocs.find((d) => d.rxNormCui === "2747312");
    assert.deepEqual(
      doc295?.brandNames,
      ["CuratedLegacyBrand"],
      "Existing curated brandNames must not be wiped when incoming RRF has no brand link",
    );
    assert.equal(doc295?.rxAui, "13064450", "2747295 must retain legacy rxAui 13064450");

    // Verify --collection drugs_staging --apply targets drugs_staging only, and
    // production write with apply=true + RUN_PRODUCTION_IMPORTER=true targets drugs only.
    const collectionArgMock = createMockImportDb({
      initialStagingDocs: [],
      forbidProdAccess: true,
    });
    const colArgReport = await importRxNorm({
      collectionName: "drugs_staging",
      apply: true,
      consoPath,
      relPath,
      dbOverride: collectionArgMock.db,
    });
    assert.equal(colArgReport.targetCollection, "drugs_staging");
    assert.equal(colArgReport.writesExecuted, true);

    const prodAllowedMock = createMockImportDb({ initialProdDocs: [] });
    const prodAllowedReport = await importRxNorm({
      apply: true,
      consoPath,
      relPath,
      dbOverride: prodAllowedMock.db,
      runProductionImporterEnv: "true",
    });
    assert.equal(prodAllowedReport.targetCollection, "drugs");
    assert.equal(prodAllowedReport.writesExecuted, true);
    assert.equal(prodAllowedMock.stagingBulkWrites.length, 0);
    assert.equal(prodAllowedMock.prodBulkWrites.length, 1);
    assert.equal(doc312?.rxAui, "13064472", "2747312 must retain legacy rxAui 13064472");

    const ids295 = (doc295?.sourceIdentifiers ?? []) as Array<Record<string, unknown>>;
    assert.ok(
      ids295.some((s) => s.sourceName === "RxNorm_RXAUI" && s.identifier === "13064450" && s.sourceVersion === "2026-08-03"),
      "2747295 must preserve legacy RxNorm_RXAUI 13064450",
    );
    assert.ok(
      ids295.some((s) => s.sourceName === "RxNorm_RXAUI" && s.identifier === "13078500" && s.sourceVersion === "2026-12-07"),
      "2747295 must also index re-minted Dec RxNorm_RXAUI 13078500",
    );

    const ids312 = (doc312?.sourceIdentifiers ?? []) as Array<Record<string, unknown>>;
    assert.ok(
      ids312.some((s) => s.sourceName === "RxNorm_RXAUI" && s.identifier === "13064472" && s.sourceVersion === "2026-08-03"),
      "2747312 must preserve legacy RxNorm_RXAUI 13064472",
    );
    assert.ok(
      ids312.some((s) => s.sourceName === "RxNorm_RXAUI" && s.identifier === "13078482" && s.sourceVersion === "2026-12-07"),
      "2747312 must also index re-minted Dec RxNorm_RXAUI 13078482",
    );

    // End-to-end verification with rxNormResolutionService using legacy history RxAUI 13064450
    clearRxNormResolutionCache();
    const storeFor295: RxNormStoreAdapter = {
      detectStage: async () => "stage3_canonical_rxcui",
      findDrugsByField: async (field, values) =>
        mockApply.stagingDocs.filter((d) => values.includes(String(d[field] ?? ""))),
      findMappingsByField: async (_field, values) =>
        values.includes("2747295") || values.includes("13064450")
          ? [
              {
                drugRxNormCui: "2747295",
                drugRxAui: "13064450",
                ingredientRxNormCui: "1347",
                ingredientRxAui: "12250998",
                drugName: String(doc295?.displayName ?? ""),
                ingredientName: "beclomethasone",
              },
            ]
          : [],
      findIngredientsByField: async () => [],
    };
    const resolvedLegacy = await resolveDrugIdentifiersBatch(
      [{ identifier: "13064450", namespace: "rxaui", source: "history_record" }],
      { storeOverride: storeFor295, auiToCuiOverride: auiToCuiFixture },
    );
    assert.equal(resolvedLegacy.entries[0]?.status, "resolved");
    assert.equal(resolvedLegacy.entries[0]?.canonicalDrugRxNormCui, "2747295");
    assert.equal(resolvedLegacy.entries[0]?.legacyDrugRxAui, "13064450");
    console.info("  ✓ Both re-minted AUIs preserve legacy rxAui & resolve history queries cleanly.");

    // -------------------------------------------------------------------------
    // 5. All 17 registered collision protections & Stage 0 un-migrated guard
    // -------------------------------------------------------------------------
    console.info("[5/7] Testing all 17 collision boundaries & Stage-0 namespace guard...");
    const topLevelCuis = new Set(mockApply.stagingDocs.map((d) => String(d.rxNormCui)));
    const topLevelAuis = new Set(mockApply.stagingDocs.map((d) => String(d.rxAui ?? "")));

    // Registered SBD and IN collision CUIs must NEVER enter top-level drugs_staging.rxNormCui
    for (const nonScdId of [
      "1665190",
      "2180558",
      "2756711",
      "1085767",
      "2467167",
      "2534244",
      "1306194",
      "1311572",
      "1425220",
      "2605801",
    ]) {
      assert.equal(
        topLevelCuis.has(nonScdId),
        false,
        `Collision non-SCD CUI '${nonScdId}' must never leak into drugs_staging.rxNormCui`,
      );
    }

    // Verify SCD vs AUI-side separation for SCD collisions (e.g. 1442128 diclofenac vs 311880 mycophenolate)
    const diclofenac = mockApply.stagingDocs.find((d) => d.rxNormCui === "1442128");
    const mycophenolate = mockApply.stagingDocs.find((d) => d.rxNormCui === "311880");
    assert.ok(diclofenac && mycophenolate);
    assert.notEqual(diclofenac._id, mycophenolate._id);
    assert.match(String(diclofenac.displayName), /diclofenac/i);
    assert.equal(mycophenolate.rxAui, "1442128");

    const nelkarmiParent = mockApply.stagingDocs.find((d) => d.rxNormCui === "2756709");
    const nilotinib = mockApply.stagingDocs.find((d) => d.rxNormCui === "746606");
    assert.ok(nelkarmiParent && nilotinib);
    assert.equal(nilotinib.rxAui, "2756711");
    assert.ok(
      (nelkarmiParent.brandProducts as Array<Record<string, unknown>>).some(
        (bp) => bp.sbdRxNormCui === "2756711" && bp.brandName === "Nelkarmi",
      ),
      "Nelkarmi SBD 2756711 must remain nested under parent SCD 2756709 brandProducts",
    );
    assert.ok(topLevelAuis.has("1665190") && topLevelAuis.has("2756711") && topLevelAuis.has("1425220"));

    // Verify new active SCDs (197521 Clofazimine, 251200 Sertraline) inserted cleanly via $setOnInsert
    assert.ok(topLevelCuis.has("197521") && topLevelCuis.has("251200"));

    // Stage 0 collision refusal: un-canonicalized doc where rxNormCui="1442128" without rxAui
    const stage0Mock = createMockImportDb({
      initialStagingDocs: [
        {
          _id: "stage0_mycophenolate",
          rxNormCui: "1442128",
          displayName: "mycophenolate mofetil 200 MG/ML Oral Suspension",
        },
      ],
      forbidProdAccess: true,
    });
    await assert.rejects(
      () =>
        importRxNorm({
          staging: true,
          apply: true,
          consoPath,
          relPath,
          dbOverride: stage0Mock.db,
          auiToCuiOverride: auiToCuiFixture,
        }),
      /un-canonicalized Stage 0/i,
    );
    assert.equal(stage0Mock.stagingBulkWrites.length, 0, "Safety abort must prevent all bulkWrite calls");
    console.info("  ✓ Collision protections & Stage-0 guard verified.");

    // -------------------------------------------------------------------------
    // 6. Real December 7, 2026 RRF release compatibility check (if present)
    // -------------------------------------------------------------------------
    const realRrfDir = resolveRxNormRrfDir();
    const realConso = path.join(realRrfDir, "RXNCONSO.RRF");
    const realRel = path.join(realRrfDir, "RXNREL.RRF");
    if (fs.existsSync(realConso) && fs.existsSync(realRel)) {
      console.info("[6/7] Verifying real Dec 7, 2026 RRF SCD derivation & 151-concept insert count...");
      const prepared = prepareRxNormScdDrugs(realConso, realRel, "2026-12-07");
      assert.equal(prepared.drugs.length, 12140, "Dec 7, 2026 release must derive 12,140 active SCDs");
      assert.equal(prepared.brandSummary.scdsWithBrandsCount, 6970, "Dec 7, 2026 release must derive 6,970 branded SCDs");
      for (const sbdCollision of ["1665190", "2180558", "2756711", "1085767", "2467167", "2534244"]) {
        assert.equal(
          prepared.drugs.some((d) => d.rxNormCui === sbdCollision),
          false,
          `Real Dec 7 RRF must not include SBD collision ${sbdCollision} in SCD drug list`,
        );
      }

      // Simulate existing Stage-3 catalog containing the 11,989 overlapping CUIs + 2 reminted AUIs + 70 retired CUIs
      const first151Excluded = new Set(
        prepared.drugs
          .filter((d) => d.rxNormCui !== "2747295" && d.rxNormCui !== "2747312")
          .slice(0, 151)
          .map((d) => d.rxNormCui),
      );
      assert.equal(first151Excluded.size, 151);

      const simExisting = prepared.drugs
        .filter((d) => !first151Excluded.has(d.rxNormCui))
        .map((d, idx) => ({
          _id: `sim_${idx}`,
          rxNormCui: d.rxNormCui,
          rxAui:
            d.rxNormCui === "2747295"
              ? "13064450"
              : d.rxNormCui === "2747312"
                ? "13064472"
                : d.rxAui,
          displayName: d.displayName,
          sourceIdentifiers: d.sourceIdentifiers,
          sourceMetadata: d.sourceMetadata,
        }));
      for (let r = 0; r < 70; r++) {
        simExisting.push({
          _id: `retired_${r}`,
          rxNormCui: `9000000${r}`,
          rxAui: `8000000${r}`,
          displayName: `retired med ${r}`,
          sourceIdentifiers: [],
          sourceMetadata: [],
        });
      }

      const simPlan = buildNonDestructiveRxNormOperations({
        drugs: prepared.drugs,
        existingDocs: simExisting,
        sourceVersion: "2026-12-07",
        auiToCui: new Map([
          ["13064450", "2747295"],
          ["13064472", "2747312"],
        ]),
      });
      assert.equal(simPlan.toInsertCount, 151);
      assert.equal(simPlan.toUpdateCount, 12140 - 151);
      assert.equal(simPlan.retiredExistingCount, 70);
      assert.equal(simPlan.remintedAuiEntries.length, 2);
      assert.ok(KNOWN_COLLISION_IDENTIFIERS.length === 17);
      console.info("  ✓ Real Dec 7 RRF derivation (12,140 SCDs, +151 inserts, 70 retired preserved, 2 re-minted AUIs) verified.");
    } else {
      console.info("[6/7] Skipping local Dec 7 RRF directory check (RRF files not present).");
    }

    // -------------------------------------------------------------------------
    // 7. Subprocess CLI refusal tests (zero MongoDB access)
    // -------------------------------------------------------------------------
    console.info("[7/7] Testing CLI subprocess safety refusals (conflicting/unsafe args)...");
    const tsxCliPath = path.join(BACKEND_ROOT, "node_modules", "tsx", "dist", "cli.mjs");
    const assertCliFails = (args: string[], envOverrides?: Record<string, string | undefined>) => {
      let failed = false;
      try {
        execFileSync(process.execPath, [tsxCliPath, "src/scripts/importRxNorm.ts", ...args], {
          cwd: BACKEND_ROOT,
          stdio: "pipe",
          env: {
            ...process.env,
            ...envOverrides,
          },
        });
      } catch (err: unknown) {
        failed = true;
        const execErr = err as { status?: number };
        assert.notEqual(execErr.status, 0);
      }
      assert.ok(failed, `CLI invocation with [${args.join(" ")}] must fail closed`);
    };

    assertCliFails(["--apply", "--dry-run"]);
    assertCliFails(["--staging", "--production"]);
    assertCliFails(["--staging", "--collection", "drugs"]);
    assertCliFails(["--apply"], { RUN_PRODUCTION_IMPORTER: "" });
    console.info("  ✓ CLI fail-closed guards verified.");

    assert.equal(mongoose.connection.readyState, 0, "Tests must finish without connecting mongoose");
    console.info("\n=== ALL TASK 3F STAGING-SAFETY TESTS PASSED ===\n");
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
}

runTests().catch((err) => {
  console.error("\n❌ Task 3F tests FAILED:", err);
  process.exit(1);
});
