import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import {
  ALLOWED_CLASS_SOURCES,
  ALLOWED_CLASS_TYPES,
  DRUG_CLASSIFICATION_COLLECTION,
  DRUG_CLASSIFICATION_INDEX_SPECS,
  DRUG_CLASSIFICATION_STAGING_COLLECTION,
  DrugClassificationModel,
  DrugClassificationStagingModel,
  FORBIDDEN_CLASS_SOURCES,
  NLM_ATTRIBUTION_TEXT,
} from "../models/drugClassification.js";
import {
  MIN_REQUEST_INTERVAL_MS,
  RateLimitedCachedRxClassClient,
  mapRxClassPayloadForIngredient,
  parseImportDrugClassificationsArgs,
  resolveTargetSafety,
  runImportDrugClassifications,
  type ClassificationDbLike,
  type FetchLike,
} from "./importDrugClassifications.js";

function mkRxClassEntry(params: {
  classId: string;
  className: string;
  classType: string;
  relaSource: string;
  rela?: string;
}) {
  return {
    relaSource: params.relaSource,
    rela: params.rela ?? "",
    rxclassMinConceptItem: {
      classId: params.classId,
      className: params.className,
      classType: params.classType,
    },
  };
}

function createMockDb(initial: {
  drugsStaging: Array<Record<string, unknown>>;
  ingredientsStaging: Array<Record<string, unknown>>;
  bridgeStaging: Array<Record<string, unknown>>;
  classificationsStaging?: Array<Record<string, unknown>>;
}) {
  const store = new Map<string, Array<Record<string, unknown>>>([
    ["drugs_staging", initial.drugsStaging.map((d) => ({ ...d }))],
    ["rxnormingredients_staging", initial.ingredientsStaging.map((d) => ({ ...d }))],
    ["rxnormdrugingredients_staging", initial.bridgeStaging.map((d) => ({ ...d }))],
    [
      DRUG_CLASSIFICATION_STAGING_COLLECTION,
      (initial.classificationsStaging ?? []).map((d) => ({ ...d })),
    ],
  ]);
  const writeAttempts: string[] = [];
  const accessedCollections: string[] = [];
  const createdIndexes: Array<{ col: string; name: string; unique?: boolean }> = [];

  const forbiddenProdCols = new Set([
    "drugs",
    "rxnormingredients",
    "rxnormdrugingredients",
    "dailymedevidence",
    DRUG_CLASSIFICATION_COLLECTION,
  ]);

  const db: ClassificationDbLike = {
    collection: (name: string) => {
      accessedCollections.push(name);
      if (forbiddenProdCols.has(name)) {
        throw new Error(`FORBIDDEN production collection accessed: ${name}`);
      }
      if (!store.has(name)) {
        store.set(name, []);
      }
      return {
        find: (filter: Record<string, unknown> = {}) => {
          const rows = (store.get(name) ?? []).filter((doc) =>
            Object.entries(filter).every(([k, v]) => doc[k] === v),
          );
          return {
            project: () => ({ toArray: async () => rows.map((r) => ({ ...r })) }),
            toArray: async () => rows.map((r) => ({ ...r })),
          };
        },
        createIndex: async (_keys, opts) => {
          writeAttempts.push(`createIndex:${name}`);
          createdIndexes.push({
            col: name,
            name: String(opts?.name ?? ""),
            unique: Boolean(opts?.unique),
          });
          return String(opts?.name ?? "ok");
        },
        bulkWrite: async (ops) => {
          writeAttempts.push(`bulkWrite:${name}:${ops.length}`);
          if (name !== DRUG_CLASSIFICATION_STAGING_COLLECTION) {
            throw new Error(`FORBIDDEN write to non-staging-classification collection: ${name}`);
          }
          const colDocs = store.get(name)!;
          let upsertedCount = 0;
          let modifiedCount = 0;
          for (const op of ops) {
            const uo = op.updateOne as {
              filter: Record<string, unknown>;
              update: {
                $setOnInsert?: Record<string, unknown>;
                $set?: Record<string, unknown>;
              };
              upsert?: boolean;
            };
            const setOnInsertKeys = Object.keys(uo.update.$setOnInsert ?? {});
            const setKeys = new Set(Object.keys(uo.update.$set ?? {}));
            for (const k of setOnInsertKeys) {
              if (setKeys.has(k)) {
                throw new Error(`Updating the path '${k}' would create a conflict at '${k}'`);
              }
            }
            const existing = colDocs.find((d) =>
              Object.entries(uo.filter).every(([k, v]) => d[k] === v),
            );
            if (existing) {
              if (uo.update.$set) {
                Object.assign(existing, uo.update.$set);
              }
              modifiedCount++;
            } else if (uo.upsert) {
              colDocs.push({
                ...(uo.update.$setOnInsert ?? {}),
                ...(uo.update.$set ?? {}),
              });
              upsertedCount++;
            }
          }
          return { upsertedCount, modifiedCount };
        },
      };
    },
  };

  return { db, store, writeAttempts, accessedCollections, createdIndexes };
}

function makeFakeFetch(routes: Record<string, Record<string, unknown>>): FetchLike {
  return async (url: string) => {
    const match = Object.entries(routes).find(([key]) => url.includes(key));
    if (!match) {
      return { ok: true, status: 200, text: async () => JSON.stringify({}) };
    }
    return {
      ok: true,
      status: 200,
      text: async () => JSON.stringify(match[1]),
    };
  };
}

function makeTempCacheDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), "egise_rxclass_test_"));
}

async function main(): Promise<void> {
  console.log("=== Phase 16: Drug Classification Engine Unit & Safety Suite ===\n");

  const tempDirs: string[] = [];
  const mkCache = () => {
    const dir = makeTempCacheDir();
    tempDirs.push(dir);
    return dir;
  };

  try {
    // [1/8] Model schema, enums, attribution & unique indexes
    console.log("[1/8] Verifying DrugClassification model schema, enums, and index specs...");
    assert.equal(DrugClassificationModel.collection.name, DRUG_CLASSIFICATION_COLLECTION);
    assert.equal(
      DrugClassificationStagingModel.collection.name,
      DRUG_CLASSIFICATION_STAGING_COLLECTION,
    );
    assert.deepEqual([...ALLOWED_CLASS_TYPES], ["EPC", "MOA", "PE", "VA"]);
    assert.deepEqual([...ALLOWED_CLASS_SOURCES], [
      "FDASPL",
      "DAILYMED",
      "MEDRT",
      "VA",
      "FMTSME",
    ]);
    for (const forbidden of FORBIDDEN_CLASS_SOURCES) {
      assert.ok(
        !(ALLOWED_CLASS_SOURCES as readonly string[]).includes(forbidden),
        `${forbidden} must not be allowed`,
      );
    }
    const uniqSpec = DRUG_CLASSIFICATION_INDEX_SPECS.find((s) => s.options.unique);
    assert.ok(uniqSpec, "Unique deduplication index spec is required");
    assert.deepEqual(Object.keys(uniqSpec.keys), [
      "ingredientRxNormCui",
      "classType",
      "sourceName",
      "classCode",
      "rela",
    ]);
    assert.ok(NLM_ATTRIBUTION_TEXT.includes("National Library of Medicine"));
    assert.equal(DrugClassificationModel.schema.get("autoCreate"), false);
    assert.equal(DrugClassificationModel.schema.get("autoIndex"), false);
    assert.equal(DrugClassificationStagingModel.schema.get("autoCreate"), false);
    assert.equal(DrugClassificationStagingModel.schema.get("autoIndex"), false);

    const invalidModelDoc = new DrugClassificationStagingModel({
      ingredientRxNormCui: "36567",
      ingredientName: "simvastatin",
      classCode: "C10AA",
      className: "HMG CoA reductase inhibitors",
      classType: "EPC",
      sourceName: "SNOMEDCT",
      sourceVersion: "2026-12-07",
      sourceUrl: "https://rxnav.nlm.nih.gov",
      retrievedAt: new Date(),
    });
    const validationErr = invalidModelDoc.validateSync();
    assert.ok(validationErr, "SNOMEDCT must fail Mongoose enum validation");
    console.log("  ✓ Model schema, licensing enums, attribution, and unique index verified.");

    // [2/8] Classification mapping, noisy-class exclusion & licensing allowlist
    console.log("[2/8] Testing mapping, noisy DISEASE/CHEM exclusion & SNOMED/ATC blocking...");
    const mapped = mapRxClassPayloadForIngredient({
      ingredientRxNormCui: "36567",
      ingredientName: "simvastatin",
      sourceVersion: "2026-12-07",
      apiVersion: "3.1.358",
      retrievedAt: new Date("2026-12-19T00:00:00Z"),
      payload: {
        rxclassDrugInfoList: {
          rxclassDrugInfo: [
            mkRxClassEntry({ classId: "N0000175589", className: "HMG-CoA Reductase Inhibitor", classType: "EPC", relaSource: "FDASPL", rela: "has_EPC" }),
            mkRxClassEntry({ classId: "N0000175589", className: "HMG-CoA Reductase Inhibitor", classType: "EPC", relaSource: "DAILYMED", rela: "has_EPC" }),
            mkRxClassEntry({ classId: "N0000175589", className: "HMG-CoA Reductase Inhibitor", classType: "EPC", relaSource: "FDASPL", rela: "has_EPC" }), // dup
            mkRxClassEntry({ classId: "N0000000222", className: "Hydroxymethylglutaryl-CoA Reductase Inhibitors", classType: "MOA", relaSource: "MEDRT", rela: "has_MoA" }),
            mkRxClassEntry({ classId: "N0000000161", className: "Adrenergic beta-Antagonists", classType: "MOA", relaSource: "MEDRT", rela: "ci_moa" }),
            mkRxClassEntry({ classId: "N0000009911", className: "Decreased Cholesterol Synthesis", classType: "PE", relaSource: "MEDRT", rela: "has_PE" }),
            mkRxClassEntry({ classId: "N0000008888", className: "Contraindicated Effect", classType: "PE", relaSource: "MEDRT", rela: "ci_pe" }),
            mkRxClassEntry({ classId: "CV350", className: "ANTILIPEMIC AGENTS", classType: "VA", relaSource: "VA", rela: "has_VAClass_extended" }),
            mkRxClassEntry({ classId: "D006949", className: "Hyperlipidemias", classType: "DISEASE", relaSource: "MEDRT", rela: "may_treat" }),
            mkRxClassEntry({ classId: "D019972", className: "Statins", classType: "CHEM", relaSource: "MEDRT", rela: "has_chemical_structure" }),
            mkRxClassEntry({ classId: "C10AA", className: "HMG CoA reductase inhibitors", classType: "ATC1-4", relaSource: "ATC" }),
            mkRxClassEntry({ classId: "C10AA", className: "HMG CoA reductase inhibitors", classType: "ATC1-4", relaSource: "ATCPROD" }),
            mkRxClassEntry({ classId: "372912004", className: "HMG-CoA reductase inhibitor-containing product", classType: "DISPOS", relaSource: "SNOMEDCT" }),
          ],
        },
      },
    });
    assert.equal(mapped.records.length, 5, "Expected 5 approved deduplicated records (FDASPL, DAILYMED, MOA, PE, VA)");
    assert.equal(mapped.duplicateRowsDropped, 1);
    assert.equal(mapped.excludedByLicenseCounts.ATC, 1);
    assert.equal(mapped.excludedByLicenseCounts.ATCPROD, 1);
    assert.equal(mapped.excludedByLicenseCounts.SNOMEDCT, 1);
    assert.equal(mapped.excludedByClassTypeCounts.DISEASE, 1);
    assert.equal(mapped.excludedByClassTypeCounts.CHEM, 1);
    assert.equal(mapped.excludedByRelaCounts.ci_moa, 1);
    assert.equal(mapped.excludedByRelaCounts.ci_pe, 1);
    assert.ok(mapped.records.every((r) => !r.rela.toLowerCase().startsWith("ci_")));
    assert.ok(mapped.records.every((r) => r.licenseCategory === "us_public_domain"));
    assert.ok(mapped.records.every((r) => r.supportingLabelUrl?.includes("dailymed.nlm.nih.gov")));
    console.log("  ✓ Allowlist filtering, noisy-class exclusion, and in-memory deduplication passed.");

    // [3/8] Rate limiting (<= 5 req/sec), local caching & retry/exponential backoff
    console.log("[3/8] Testing rate limiting (<= 5 req/sec), disk cache, and retry backoff...");
    let fakeNow = 10_000;
    const sleeps: number[] = [];
    let callCount = 0;
    const mockFetch: FetchLike = async (url: string) => {
      callCount++;
      if (url.includes("rxcui=429")) {
        if (callCount === 1) {
          return {
            ok: false,
            status: 429,
            headers: { get: (k) => (k.toLowerCase() === "retry-after" ? "1" : null) },
            text: async () => "Too Many Requests",
          };
        }
        return { ok: true, status: 200, text: async () => JSON.stringify({ ok: true, id: 429 }) };
      }
      if (url.includes("rxcui=503")) {
        if (callCount <= 4) {
          return { ok: false, status: 503, text: async () => "Service Unavailable" };
        }
        return { ok: true, status: 200, text: async () => JSON.stringify({ ok: true, id: 503 }) };
      }
      if (url.includes("rxcui=404")) {
        return { ok: false, status: 404, text: async () => "Not Found" };
      }
      return { ok: true, status: 200, text: async () => JSON.stringify({ ok: true, url }) };
    };
    const cacheDir = mkCache();
    const client = new RateLimitedCachedRxClassClient({
      cacheDir,
      minIntervalMs: 1, // Deliberately below 200ms to prove hard ceiling clamp
      maxRetries: 2,
      baseBackoffMs: 500,
      fetchFn: mockFetch,
      sleepFn: async (ms) => {
        sleeps.push(ms);
        fakeNow += ms;
      },
      nowFn: () => fakeNow,
    });
    const r1 = await client.getClassesByIngredientRxcui("429");
    assert.deepEqual(r1, { ok: true, id: 429 });
    assert.equal(sleeps[0], 1000, "Must honor numeric Retry-After header on 429");
    const callsAfter429 = callCount;
    const r1Cached = await client.getClassesByIngredientRxcui("429");
    assert.deepEqual(r1Cached, { ok: true, id: 429 });
    assert.equal(callCount, callsAfter429, "Second request must be served from disk cache");
    assert.equal(client.cacheHits, 1);

    await client.getClassesByIngredientRxcui("503");
    assert.ok(sleeps.includes(500) && sleeps.includes(1000), "503 must apply exponential backoff 500 -> 1000ms");

    // Verify >= 200ms spacing clamp even when minIntervalMs=1 was passed
    const sleepsBefore = sleeps.length;
    await client.getClassesByIngredientRxcui("999");
    assert.ok(
      sleeps.slice(sleepsBefore).some((ms) => ms >= MIN_REQUEST_INTERVAL_MS),
      "Hard <= 5 req/sec ceiling (200ms spacing) must be enforced",
    );

    await assert.rejects(
      () => client.getClassesByIngredientRxcui("404"),
      /HTTP 404/,
      "Non-retryable 404 must fail immediately without retries",
    );
    assert.ok(client.retryCount === 3, `Expected exactly 3 retries (1 for 429 + 2 for 503), got ${client.retryCount}`);
    console.log("  ✓ Rate ceiling (>=200ms), caching, Retry-After, exponential backoff, and 404 stop passed.");

    // [4/8] Combination-drug mapping & unmapped concept preservation
    console.log("[4/8] Testing combination-drug multi-ingredient mapping & unmapped fallback...");
    const comboMock = createMockDb({
      drugsStaging: [
        { rxNormCui: "1291711", rxAui: "1001", displayName: "acetaminophen / diphenhydramine / pseudoephedrine" },
        { rxNormCui: "2756709", rxAui: "1002", displayName: "neladalkib 50 MG Oral Tablet" },
      ],
      ingredientsStaging: [
        { rxNormCui: "161", ingredientName: "acetaminophen", isActive: true },
        { rxNormCui: "3498", ingredientName: "diphenhydramine", isActive: true },
        { rxNormCui: "8896", ingredientName: "pseudoephedrine", isActive: true },
        { rxNormCui: "2756696", ingredientName: "neladalkib", isActive: true },
      ],
      bridgeStaging: [
        { drugRxNormCui: "1291711", ingredientRxNormCui: "161", ingredientName: "acetaminophen", isActive: true },
        { drugRxNormCui: "1291711", ingredientRxNormCui: "3498", ingredientName: "diphenhydramine", isActive: true },
        { drugRxNormCui: "1291711", ingredientRxNormCui: "8896", ingredientName: "pseudoephedrine", isActive: true },
        { drugRxNormCui: "2756709", ingredientRxNormCui: "2756696", ingredientName: "neladalkib", isActive: true },
      ],
    });
    const comboFetch = makeFakeFetch({
      "rxcui=161": {
        rxclassDrugInfoList: {
          rxclassDrugInfo: [
            mkRxClassEntry({ classId: "N0000175560", className: "Analgesic", classType: "MOA", relaSource: "MEDRT", rela: "has_MoA" }),
          ],
        },
      },
      "rxcui=3498": {
        rxclassDrugInfoList: {
          rxclassDrugInfo: [
            mkRxClassEntry({ classId: "N0000175587", className: "Histamine-1 Receptor Antagonist", classType: "EPC", relaSource: "FDASPL", rela: "has_EPC" }),
          ],
        },
      },
      "rxcui=8896": {
        rxclassDrugInfoList: {
          rxclassDrugInfo: [
            mkRxClassEntry({ classId: "N0000175777", className: "alpha-Adrenergic Agonist", classType: "EPC", relaSource: "FDASPL", rela: "has_EPC" }),
            mkRxClassEntry({ classId: "12345", className: "Excluded SNOMED", classType: "EPC", relaSource: "SNOMEDCT" }),
          ],
        },
      },
      "rxcui=2756696": {},
    });

    const dryReport = await runImportDrugClassifications({
      staging: true,
      cacheDir: mkCache(),
      sourceVersionOverride: "2026-12-07",
      dbOverride: comboMock.db,
      fetchFn: comboFetch,
      sleepFn: async () => undefined,
    });
    assert.equal(dryReport.dryRunOnly, true);
    assert.equal(dryReport.writesExecuted, false);
    assert.equal(comboMock.writeAttempts.length, 0, "Dry-run must execute 0 DB writes and 0 createIndex calls");
    assert.equal(dryReport.queriedIngredientCount, 4);
    assert.equal(dryReport.ingredientsWithClassifications, 3);
    assert.equal(dryReport.ingredientsWithoutClassifications, 1);
    assert.equal(dryReport.projectedDrugCoverageInSampleScope.multiIngredientDrugsEvaluated, 1);
    assert.equal(dryReport.projectedDrugCoverageInSampleScope.multiIngredientDrugsAllIngredientsMapped, 1);
    assert.equal(dryReport.projectedDrugCoverageInSampleScope.unmappedCount, 1);
    assert.equal(dryReport.unmappedIngredientsSample[0]?.ingredientRxNormCui, "2756696");
    assert.equal(dryReport.excludedByLicenseCounts.SNOMEDCT, 1);
    console.log("  ✓ Combination drug mapped across all 3 active ingredients; neladalkib kept unmapped.");

    // [5/8] Staging --apply duplicate prevention & idempotency + existing record preservation
    console.log("[5/8] Testing --staging --apply idempotency and preservation of existing collections...");
    const drugsBefore = JSON.stringify(comboMock.store.get("drugs_staging"));
    const ingBefore = JSON.stringify(comboMock.store.get("rxnormingredients_staging"));
    const bridgeBefore = JSON.stringify(comboMock.store.get("rxnormdrugingredients_staging"));

    const apply1 = await runImportDrugClassifications({
      staging: true,
      apply: true,
      cacheDir: mkCache(),
      sourceVersionOverride: "2026-12-07",
      dbOverride: comboMock.db,
      fetchFn: comboFetch,
      sleepFn: async () => undefined,
    });
    assert.equal(apply1.writesExecuted, true);
    assert.equal(apply1.upsertedCount, 3);
    assert.equal(comboMock.store.get(DRUG_CLASSIFICATION_STAGING_COLLECTION)!.length, 3);
    assert.equal(comboMock.createdIndexes.length, DRUG_CLASSIFICATION_INDEX_SPECS.length);
    assert.ok(comboMock.createdIndexes.some((i) => i.unique && i.name === "uniq_ingredient_class_source_rela"));

    const apply2 = await runImportDrugClassifications({
      staging: true,
      apply: true,
      cacheDir: mkCache(),
      sourceVersionOverride: "2026-12-07",
      dbOverride: comboMock.db,
      fetchFn: comboFetch,
      sleepFn: async () => undefined,
    });
    assert.equal(apply2.existingRecordsCount, 3);
    assert.equal(apply2.newRecordsToInsertCount, 0);
    assert.equal(apply2.upsertedCount, 0);
    assert.equal(comboMock.store.get(DRUG_CLASSIFICATION_STAGING_COLLECTION)!.length, 3);
    assert.equal(JSON.stringify(comboMock.store.get("drugs_staging")), drugsBefore);
    assert.equal(JSON.stringify(comboMock.store.get("rxnormingredients_staging")), ingBefore);
    assert.equal(JSON.stringify(comboMock.store.get("rxnormdrugingredients_staging")), bridgeBefore);
    assert.ok(
      !comboMock.accessedCollections.includes("drugs") &&
        !comboMock.accessedCollections.includes(DRUG_CLASSIFICATION_COLLECTION),
      "Production collections must never be accessed",
    );
    console.log("  ✓ Staging upsert idempotency, unique index creation, and source preservation verified.");

    // [6/8] Stage 0 database rejection (prevents sending RxAUIs to RxClass)
    console.log("[6/8] Testing Stage 0 rejection guard...");
    const stage0Mock = createMockDb({
      drugsStaging: [{ rxNormCui: "12323821", displayName: "simvastatin 40 MG Oral Tablet" }], // missing rxAui
      ingredientsStaging: [{ rxNormCui: "12250300", ingredientName: "simvastatin" }],
      bridgeStaging: [],
    });
    await assert.rejects(
      () =>
        runImportDrugClassifications({
          staging: true,
          cacheDir: mkCache(),
          dbOverride: stage0Mock.db,
          fetchFn: comboFetch,
        }),
      /non-Stage-3/,
    );
    console.log("  ✓ Stage 0 database cleanly rejected.");

    // [7/8] Target-safety & production-write refusal guards
    console.log("[7/8] Testing production-write refusal and CLI conflict guards...");
    assert.throws(() => resolveTargetSafety({ production: true }), /never writes to production/);
    assert.throws(() => resolveTargetSafety({ production: true, apply: true }), /never writes to production/);
    assert.throws(() => resolveTargetSafety({ apply: true }), /requires explicit --staging/);
    assert.throws(() => resolveTargetSafety({ staging: true, apply: true, dryRun: true }), /Conflicting options/);
    for (const bad of ["drugs", "drugs_staging", "rxnormingredients", "drugclassifications", "unknown_col"]) {
      assert.throws(
        () => resolveTargetSafety({ staging: true, collectionName: bad }),
        /only 'drugclassifications_staging' is allowed/,
      );
    }
    const parsed = parseImportDrugClassificationsArgs(["--staging", "--limit", "25", "--sample-cuis=161,3498"]);
    assert.equal(parsed.staging, true);
    assert.equal(parsed.limit, 25);
    assert.deepEqual(parsed.sampleCuis, ["161", "3498"]);
    assert.throws(() => parseImportDrugClassificationsArgs(["--bogus"]), /Unknown CLI argument/);
    console.log("  ✓ In-process target-safety and CLI parser guards verified.");

    // [8/8] Subprocess CLI fail-closed verification
    console.log("[8/8] Testing subprocess CLI fail-closed refusals...");
    const scriptPath = path.resolve(process.cwd(), "src", "scripts", "importDrugClassifications.ts");
    const cases: Array<{ args: string[]; expectedError: RegExp }> = [
      { args: ["--production", "--apply"], expectedError: /never writes to production/ },
      { args: ["--apply"], expectedError: /requires explicit --staging/ },
      { args: ["--staging", "--collection", "drugs"], expectedError: /only 'drugclassifications_staging' is allowed/ },
      { args: ["--staging", "--apply", "--dry-run"], expectedError: /Conflicting options/ },
    ];
    for (const tc of cases) {
      const res = spawnSync(process.execPath, ["--import", "tsx", scriptPath, ...tc.args], {
        encoding: "utf8",
      });
      assert.notEqual(res.status, 0, `Expected non-zero exit for args: ${tc.args.join(" ")}`);
      assert.match(
        res.stderr,
        tc.expectedError,
        `Unexpected stderr for args ${tc.args.join(" ")}: ${res.stderr}`,
      );
    }
    console.log("  ✓ Subprocess CLI fail-closed refusals verified (exact error messages matched).");

    console.log("\n=== ALL 8 PHASE 16 DRUG CLASSIFICATION TESTS PASSED ===");
  } finally {
    for (const dir of tempDirs) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
