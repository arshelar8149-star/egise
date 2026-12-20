import "dotenv/config";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { MongoClient, type AnyBulkWriteOperation } from "mongodb";
import { normalizeRxNormName } from "../services/rxNormResolutionService.js";

export const DDINTER_COLLECTION = "ddinterinteractions";
export const DDINTER_PROD_DB = "drug_interaction_platform";
export const DDINTER_PAIR_INDEX_NAME =
  "isActive_1_drugANormalized_1_drugBNormalized_1";
export const DDINTER_B_INDEX_NAME = "isActive_1_drugBNormalized_1";
export const DEFAULT_BATCH_SIZE = 1000;

export type DDInterMigrationOptions = {
  uri?: string;
  dbName?: string;
  apply: boolean;
  rollback: boolean;
  confirmProduction: boolean;
  batchSize: number;
};

export type DDInterCollisionAudit = {
  total: number;
  active: number;
  inactive: number;
  missingNormalized: number;
  mismatchedNormalized: number;
  hasFirstCui: number;
  hasSecondCui: number;
  distinctRawNames: number;
  distinctNormNames: number;
  rawNameCollisions: Array<{ norm: string; raws: string[] }>;
  multiIdCollisions: Array<{ norm: string; ids: string[]; raws: string[] }>;
  pairCollisions: number;
  severityConflicts: number;
  levels: Record<string, number>;
};

export type DDInterMigrationResult = {
  mode: "dry-run" | "apply" | "rollback-dry-run" | "rollback-apply";
  databaseName: string;
  auditBefore: DDInterCollisionAudit;
  toUpdate: number;
  updatedCount: number;
  unsetCount: number;
  createdIndexes: string[];
  droppedIndexes: string[];
  missingNormalizedAfter?: number;
  explainStageAfter?: string;
  explainDocsExaminedAfter?: number;
  explainKeysExaminedAfter?: number;
};

export function parseDDInterMigrationArgs(
  argv: string[],
  env: NodeJS.ProcessEnv = process.env,
): DDInterMigrationOptions {
  let apply = false;
  let rollback = false;
  let confirmProduction = false;
  let uri = env.MONGODB_URI;
  let dbName: string | undefined;
  let batchSize = DEFAULT_BATCH_SIZE;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--apply") {
      apply = true;
    } else if (arg === "--rollback") {
      rollback = true;
    } else if (arg === "--confirm-production") {
      confirmProduction = true;
    } else if (arg === "--uri" && argv[i + 1]) {
      uri = argv[++i];
    } else if (arg.startsWith("--uri=")) {
      uri = arg.slice("--uri=".length);
    } else if (arg === "--db-name" && argv[i + 1]) {
      dbName = argv[++i];
    } else if (arg.startsWith("--db-name=")) {
      dbName = arg.slice("--db-name=".length);
    } else if (arg === "--batch-size" && argv[i + 1]) {
      batchSize = Number(argv[++i]);
    } else if (arg.startsWith("--batch-size=")) {
      batchSize = Number(arg.slice("--batch-size=".length));
    } else if (arg === "--dry-run") {
      apply = false;
    } else {
      throw new Error(`Unsupported argument: ${arg}`);
    }
  }

  if (!Number.isInteger(batchSize) || batchSize < 1 || batchSize > 10_000) {
    throw new Error(`Invalid --batch-size (${batchSize}). Must be an integer 1..10000.`);
  }

  return { uri, dbName, apply, rollback, confirmProduction, batchSize };
}

export function assertProductionWriteAuthorized(
  databaseName: string,
  options: Pick<DDInterMigrationOptions, "apply" | "confirmProduction">,
  env: NodeJS.ProcessEnv = process.env,
): void {
  if (!options.apply) return;
  if (databaseName !== DDINTER_PROD_DB) return;

  if (!options.confirmProduction || env.RUN_PRODUCTION_MIGRATION !== "true") {
    throw new Error(
      `Refusing to write to production database "${databaseName}". Pass --confirm-production and set RUN_PRODUCTION_MIGRATION=true.`,
    );
  }
}

export async function runDDInterNormalizedMigration(
  options: DDInterMigrationOptions,
  env: NodeJS.ProcessEnv = process.env,
): Promise<DDInterMigrationResult> {
  if (!options.uri) {
    throw new Error("MONGODB_URI (or --uri) is required.");
  }

  const client = new MongoClient(options.uri, {
    maxPoolSize: 2,
    serverSelectionTimeoutMS: 15_000,
  });

  await client.connect();
  try {
    const db = options.dbName ? client.db(options.dbName) : client.db();
    const databaseName = db.databaseName;

    assertProductionWriteAuthorized(databaseName, options, env);

    const col = db.collection(DDINTER_COLLECTION);
    const exists = (await db.listCollections({ name: DDINTER_COLLECTION }, { nameOnly: true }).toArray()).length > 0;
    if (!exists) {
      throw new Error(`Collection "${DDINTER_COLLECTION}" does not exist in "${databaseName}".`);
    }

    const mode: DDInterMigrationResult["mode"] = options.rollback
      ? options.apply
        ? "rollback-apply"
        : "rollback-dry-run"
      : options.apply
        ? "apply"
        : "dry-run";

    // Step 1: Audit all records strictly read-only
    const normToRaw = new Map<string, Set<string>>();
    const normToIds = new Map<string, Set<string>>();
    const rawNames = new Set<string>();
    const normPairLevels = new Map<string, { count: number; levels: Set<string> }>();
    const levels: Record<string, number> = {};

    let total = 0;
    let active = 0;
    let inactive = 0;
    let missingNormalized = 0;
    let mismatchedNormalized = 0;
    let hasFirstCui = 0;
    let hasSecondCui = 0;

    const opsToApply: AnyBulkWriteOperation[] = [];
    const cursor = col.find(
      {},
      {
        projection: {
          ddinterIdA: 1,
          drugA: 1,
          drugANormalized: 1,
          ddinterIdB: 1,
          drugB: 1,
          drugBNormalized: 1,
          level: 1,
          firstDrugRxNormCui: 1,
          secondDrugRxNormCui: 1,
          isActive: 1,
        },
      },
    );

    for await (const doc of cursor) {
      total++;
      if (doc.isActive === true) active++;
      else inactive++;
      if (doc.firstDrugRxNormCui) hasFirstCui++;
      if (doc.secondDrugRxNormCui) hasSecondCui++;

      const lvl = String(doc.level ?? "Unknown");
      levels[lvl] = (levels[lvl] ?? 0) + 1;

      const rawA = String(doc.drugA ?? "");
      const rawB = String(doc.drugB ?? "");
      const idA = String(doc.ddinterIdA ?? "");
      const idB = String(doc.ddinterIdB ?? "");
      const normA = normalizeRxNormName(rawA);
      const normB = normalizeRxNormName(rawB);

      if (!normA || !normB) {
        throw new Error(
          `Encountered empty normalized drug name on _id=${String(doc._id)} (drugA="${rawA}", drugB="${rawB}"). Aborting.`,
        );
      }

      for (const [raw, norm, id] of [
        [rawA, normA, idA],
        [rawB, normB, idB],
      ] as const) {
        rawNames.add(raw);
        let rSet = normToRaw.get(norm);
        if (!rSet) {
          rSet = new Set();
          normToRaw.set(norm, rSet);
        }
        rSet.add(raw);

        let iSet = normToIds.get(norm);
        if (!iSet) {
          iSet = new Set();
          normToIds.set(norm, iSet);
        }
        iSet.add(id);
      }

      const pairKey = normA <= normB ? `${normA}|||${normB}` : `${normB}|||${normA}`;
      const existingPair = normPairLevels.get(pairKey);
      if (existingPair) {
        existingPair.count++;
        existingPair.levels.add(lvl);
      } else {
        normPairLevels.set(pairKey, { count: 1, levels: new Set([lvl]) });
      }

      const curA = doc.drugANormalized;
      const curB = doc.drugBNormalized;
      const isMissing = !curA || !curB;
      const isMismatched = !isMissing && (curA !== normA || curB !== normB);

      if (isMissing) missingNormalized++;
      if (isMismatched) mismatchedNormalized++;

      if (!options.rollback && (isMissing || isMismatched)) {
        opsToApply.push({
          updateOne: {
            filter: { _id: doc._id },
            update: {
              $set: {
                drugANormalized: normA,
                drugBNormalized: normB,
              },
            },
          },
        });
      }
    }

    const rawNameCollisions: Array<{ norm: string; raws: string[] }> = [];
    const multiIdCollisions: Array<{ norm: string; ids: string[]; raws: string[] }> = [];
    for (const [norm, raws] of normToRaw.entries()) {
      if (raws.size > 1) {
        rawNameCollisions.push({ norm, raws: [...raws] });
      }
      const ids = normToIds.get(norm);
      if (ids && ids.size > 1) {
        multiIdCollisions.push({ norm, ids: [...ids], raws: [...raws] });
      }
    }

    let pairCollisions = 0;
    let severityConflicts = 0;
    for (const info of normPairLevels.values()) {
      if (info.count > 1) {
        pairCollisions++;
        if (info.levels.size > 1) severityConflicts++;
      }
    }

    const auditBefore: DDInterCollisionAudit = {
      total,
      active,
      inactive,
      missingNormalized,
      mismatchedNormalized,
      hasFirstCui,
      hasSecondCui,
      distinctRawNames: rawNames.size,
      distinctNormNames: normToRaw.size,
      rawNameCollisions,
      multiIdCollisions,
      pairCollisions,
      severityConflicts,
      levels,
    };

    const result: DDInterMigrationResult = {
      mode,
      databaseName,
      auditBefore,
      toUpdate: options.rollback ? total - missingNormalized : opsToApply.length,
      updatedCount: 0,
      unsetCount: 0,
      createdIndexes: [],
      droppedIndexes: [],
    };

    if (options.rollback) {
      if (!options.apply) {
        return result;
      }

      const existingIndexes = await col.listIndexes().toArray();
      for (const idxName of [DDINTER_PAIR_INDEX_NAME, DDINTER_B_INDEX_NAME]) {
        if (existingIndexes.some((idx) => idx.name === idxName)) {
          await col.dropIndex(idxName);
          result.droppedIndexes.push(idxName);
        }
      }

      const unsetRes = await col.updateMany(
        {
          $or: [
            { drugANormalized: { $exists: true } },
            { drugBNormalized: { $exists: true } },
          ],
        },
        { $unset: { drugANormalized: "", drugBNormalized: "" } },
      );
      result.unsetCount = unsetRes.modifiedCount;
      return result;
    }

    if (rawNameCollisions.length > 0 || severityConflicts > 0) {
      throw new Error(
        `Normalization collision guard triggered (rawNameCollisions=${rawNameCollisions.length}, severityConflicts=${severityConflicts}). Aborting without writes.`,
      );
    }

    if (!options.apply) {
      return result;
    }

    // Step 2: Batched idempotent $set backfill (never deletes or alters original fields)
    for (let i = 0; i < opsToApply.length; i += options.batchSize) {
      const batch = opsToApply.slice(i, i + options.batchSize);
      const bulkRes = await col.bulkWrite(batch, { ordered: false });
      result.updatedCount += bulkRes.modifiedCount;
    }

    // Step 3: Create targeted compound indexes (preserve all existing indexes)
    const idxBefore = await col.listIndexes().toArray();
    if (!idxBefore.some((idx) => idx.name === DDINTER_PAIR_INDEX_NAME)) {
      await col.createIndex(
        { isActive: 1, drugANormalized: 1, drugBNormalized: 1 },
        { name: DDINTER_PAIR_INDEX_NAME },
      );
      result.createdIndexes.push(DDINTER_PAIR_INDEX_NAME);
    }
    if (!idxBefore.some((idx) => idx.name === DDINTER_B_INDEX_NAME)) {
      await col.createIndex(
        { isActive: 1, drugBNormalized: 1 },
        { name: DDINTER_B_INDEX_NAME },
      );
      result.createdIndexes.push(DDINTER_B_INDEX_NAME);
    }

    // Step 4: Post-migration verification
    const totalAfter = await col.countDocuments();
    if (totalAfter !== total) {
      throw new Error(`Document count changed during migration (${total} -> ${totalAfter}).`);
    }
    result.missingNormalizedAfter = await col.countDocuments({
      $or: [
        { drugANormalized: { $exists: false } },
        { drugANormalized: { $in: [null, ""] } },
        { drugBNormalized: { $exists: false } },
        { drugBNormalized: { $in: [null, ""] } },
      ],
    });
    if (result.missingNormalizedAfter !== 0) {
      throw new Error(
        `Post-migration check failed: ${result.missingNormalizedAfter} records still missing normalized names.`,
      );
    }

    const explainRes = await col
      .find({
        isActive: true,
        $or: [
          { drugANormalized: "simvastatin", drugBNormalized: "amiodarone" },
          { drugANormalized: "amiodarone", drugBNormalized: "simvastatin" },
        ],
      })
      .explain("executionStats");

    result.explainStageAfter = explainRes.queryPlanner?.winningPlan?.stage;
    result.explainDocsExaminedAfter = explainRes.executionStats?.totalDocsExamined;
    result.explainKeysExaminedAfter = explainRes.executionStats?.totalKeysExamined;

    return result;
  } finally {
    await client.close();
  }
}

const isMain =
  Boolean(process.argv[1]) &&
  (() => {
    try {
      return (
        path.resolve(process.argv[1]).toLowerCase() ===
        fileURLToPath(import.meta.url).toLowerCase()
      );
    } catch {
      return false;
    }
  })();

if (isMain) {
  const opts = parseDDInterMigrationArgs(process.argv.slice(2));
  void runDDInterNormalizedMigration(opts)
    .then((res) => {
      console.log(JSON.stringify(res, null, 2));
      process.exit(0);
    })
    .catch((err) => {
      console.error("DDInter migration failed:", err instanceof Error ? err.message : err);
      process.exit(1);
    });
}
