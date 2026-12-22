/**
 * Phase 8.2 — Read-Only Full-Catalog Q1–Q9 Coverage Evaluator (ALL 101,813 catalog-reachable DDInter pairs).
 *
 * Strictly zero MongoDB writes. Reads:
 *   - Live MongoDB reference collections (read-only, secondaryPreferred):
 *     drugs, rxnormingredients, rxnormdrugingredients, drugclassifications, ddinterinteractions, dailymedevidence
 *   - Local dry-run snapshots from `D:\aegis-openfda-cache`:
 *     dry_run_evidence_v2.jsonl, dry_run_tables_v2.jsonl
 *
 * Evaluates BOTH BEFORE (live 174-doc dailymedevidence) and AFTER (Phase 8.2 openFDA + DailyMed gap-fill)
 * through the exact production `buildInteractionExplanation()` engine with zero sampling or extrapolation.
 */

import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";
import "dotenv/config";
import mongoose from "mongoose";
import { getDDInterNameLookupCandidates } from "../routes/interactionRoutes.js";
import { clearDailyMedSegmentationCache } from "../services/evidenceCategoryEngine.js";
import { ALL_ANSWER_KEYS, type DailyMedRecord } from "../services/evidenceCategoryTypes.js";
import type { RxClassEntry } from "../services/evidenceClassMatcher.js";
import { buildInteractionExplanation } from "../services/interactionExplanationService.js";
import { makeDdinterPairKey } from "../services/interactionTableParser.js";
import type { DailyMedEvidenceV2Staging } from "../models/dailyMedEvidenceV2Staging.js";
import type { DrugInteractionTableStaging } from "../models/drugInteractionTableStaging.js";

const CACHE_DIR = process.argv.find((a) => a.startsWith("--cache-dir="))?.slice("--cache-dir=".length) || "D:\\aegis-openfda-cache";

type QuestionStats = {
  exactPair: number;
  drugClass: number;
  singleDrug: number;
  totalSupported: number;
  notReportedFallback: number;
};

type EvalResult = {
  durationMs: number;
  catalogReachablePairs: number;
  pairsWithAtLeastOneLabel: number;
  pairsWithAnyQ3ToQ9ExactPair: number;
  pairsWithAnyQ3ToQ9DrugClassOnly: number;
  pairsWithAnyQ3ToQ9Supported: number;
  pairsWithAnyQ3ToQ9Pct: number;
  perQuestion: Record<string, QuestionStats>;
};

async function readJsonl<T>(filePath: string): Promise<T[]> {
  const out: T[] = [];
  const rl = readline.createInterface({
    input: fs.createReadStream(filePath, { encoding: "utf8" }),
    crlfDelay: Infinity,
  });
  for await (const line of rl) {
    if (!line.trim()) continue;
    out.push(JSON.parse(line) as T);
  }
  return out;
}

function toDailyMedRecord(d: DailyMedEvidenceV2Staging): DailyMedRecord {
  return {
    ingredientRxNormCui: d.ingredientRxNormCui,
    ingredientName: d.ingredientName,
    setId: d.setId,
    labelTitle: d.labelTitle,
    publishedDate: d.publishedDate,
    sections: d.sections.map((s) => ({ title: s.title, text: s.text })),
    source: {
      sourceName: d.sourceName,
      sourceUrl: d.sourceUrl,
      retrievedAt: new Date(d.retrievedAt),
    },
  };
}

function evaluateCorpus(
  label: string,
  pairs: ReadonlyArray<{
    aCui: string;
    bCui: string;
    nameA: string;
    nameB: string;
    aliasesA: string[];
    aliasesB: string[];
    doc: Record<string, any>;
  }>,
  dmByCui: Map<string, DailyMedRecord[]>,
  clsByCui: Map<string, RxClassEntry[]>,
): EvalResult {
  const t0 = Date.now();
  clearDailyMedSegmentationCache();
  const perQuestion: Record<string, QuestionStats> = {};
  for (const k of ALL_ANSWER_KEYS) {
    perQuestion[k] = {
      exactPair: 0,
      drugClass: 0,
      singleDrug: 0,
      totalSupported: 0,
      notReportedFallback: 0,
    };
  }

  let pairsWithAtLeastOneLabel = 0;
  let pairsWithAnyQ3ToQ9ExactPair = 0;
  let pairsWithAnyQ3ToQ9DrugClassOnly = 0;
  let pairsWithAnyQ3ToQ9Supported = 0;

  for (let i = 0; i < pairs.length; i++) {
    if ((i + 1) % 25000 === 0) {
      console.log(`  [${label}] evaluated ${i + 1}/${pairs.length} pairs (${((Date.now() - t0) / 1000).toFixed(1)}s)`);
    }
    const p = pairs[i];
    const dmA = dmByCui.get(p.aCui) ?? [];
    const dmB = dmByCui.get(p.bCui) ?? [];
    if (dmA.length > 0 || dmB.length > 0) pairsWithAtLeastOneLabel++;

    const exp = buildInteractionExplanation(
      p.aCui,
      p.bCui,
      p.doc as never,
      dmA.length > 0 && dmB.length > 0 ? [...dmA, ...dmB] : dmA.length > 0 ? dmA : dmB,
      new Map([
        [p.aCui, p.nameA],
        [p.bCui, p.nameB],
      ]),
      {
        aliasesA: p.aliasesA,
        aliasesB: p.aliasesB,
        drugAClasses: clsByCui.get(p.aCui),
        drugBClasses: clsByCui.get(p.bCui),
      },
    );

    let anyExact = false;
    let anyClass = false;
    for (const k of ALL_ANSWER_KEYS) {
      const ans = exp.answers[k];
      const hasEvidence = !ans.isFallback && ans.evidenceScope !== "not_reported" && ans.evidence.length > 0;
      if (!hasEvidence) {
        perQuestion[k].notReportedFallback++;
        continue;
      }
      if (ans.evidenceScope === "exact_pair") {
        perQuestion[k].exactPair++;
        perQuestion[k].totalSupported++;
        if (k !== "isInteraction" && k !== "severity") anyExact = true;
      } else if (ans.evidenceScope === "drug_class") {
        perQuestion[k].drugClass++;
        perQuestion[k].totalSupported++;
        if (k !== "isInteraction" && k !== "severity") anyClass = true;
      } else {
        // single_drug or other non-interaction scope tracked separately, never counted as interaction evidence
        perQuestion[k].singleDrug++;
      }
    }
    if (anyExact) {
      pairsWithAnyQ3ToQ9ExactPair++;
      pairsWithAnyQ3ToQ9Supported++;
    } else if (anyClass) {
      pairsWithAnyQ3ToQ9DrugClassOnly++;
      pairsWithAnyQ3ToQ9Supported++;
    }
  }

  return {
    durationMs: Date.now() - t0,
    catalogReachablePairs: pairs.length,
    pairsWithAtLeastOneLabel,
    pairsWithAnyQ3ToQ9ExactPair,
    pairsWithAnyQ3ToQ9DrugClassOnly,
    pairsWithAnyQ3ToQ9Supported,
    pairsWithAnyQ3ToQ9Pct: pairs.length > 0 ? +((pairsWithAnyQ3ToQ9Supported / pairs.length) * 100).toFixed(2) : 0,
    perQuestion,
  };
}

async function main() {
  const labelsPath = path.join(CACHE_DIR, "dry_run_evidence_v2.jsonl");
  const tablesPath = path.join(CACHE_DIR, "dry_run_tables_v2.jsonl");
  if (!fs.existsSync(labelsPath) || !fs.existsSync(tablesPath)) {
    throw new Error(`Missing dry-run JSONL snapshots in ${CACHE_DIR}`);
  }

  console.log("=== Phase 8.2 Full-Catalog Q1–Q9 Coverage Evaluation (READ-ONLY) ===");
  const [v2Labels, v2Tables] = await Promise.all([
    readJsonl<DailyMedEvidenceV2Staging>(labelsPath),
    readJsonl<DrugInteractionTableStaging>(tablesPath),
  ]);
  console.log(`Loaded local snapshots: v2Labels=${v2Labels.length}, v2TableRows=${v2Tables.length}`);

  await mongoose.connect(process.env.MONGODB_URI!, {
    autoIndex: false,
    autoCreate: false,
    readPreference: "secondaryPreferred",
  });
  const db = mongoose.connection.db!;

  const [drugDocs, ddDocs, ingDocs, bridgeDocs, clsDocs, liveDmDocs] = await Promise.all([
    db.collection("drugs").find({}).project({ rxNormCui: 1 }).toArray(),
    db.collection("ddinterinteractions").find({ isActive: true }, {
      projection: {
        ddinterIdA: 1,
        drugA: 1,
        drugANormalized: 1,
        ddinterIdB: 1,
        drugB: 1,
        drugBNormalized: 1,
        level: 1,
        sourceName: 1,
        sourceVersion: 1,
      },
      batchSize: 5000,
    }).toArray(),
    db.collection("rxnormingredients").find({ isActive: true }, {
      projection: { rxNormCui: 1, normalizedName: 1, ingredientName: 1, name: 1 },
    }).toArray(),
    db.collection("rxnormdrugingredients").find({ isActive: true }, {
      projection: { drugRxNormCui: 1, ingredientRxNormCui: 1 },
    }).toArray(),
    db.collection("drugclassifications").find({ isActive: true }, {
      projection: { ingredientRxNormCui: 1, className: 1, classType: 1, sourceName: 1, rela: 1, isActive: 1 },
    }).toArray(),
    db.collection("dailymedevidence").find({}).sort({ ingredientRxNormCui: 1, setId: 1 }).toArray(),
  ]);

  const catalogDrugCuis = new Set(drugDocs.map((d) => String(d.rxNormCui)));
  const reachableIngCuis = new Set<string>();
  for (const b of bridgeDocs) {
    if (catalogDrugCuis.has(String(b.drugRxNormCui))) {
      reachableIngCuis.add(String(b.ingredientRxNormCui));
    }
  }

  const normToCui = new Map<string, string>();
  const cuiToName = new Map<string, string>();
  const cuiToAliases = new Map<string, string[]>();
  for (const ing of ingDocs) {
    const cui = String(ing.rxNormCui);
    if (!reachableIngCuis.has(cui)) continue;
    const norm = String(ing.normalizedName ?? "").trim().toLowerCase();
    const displayName = String(ing.ingredientName || ing.name || norm);
    cuiToName.set(cui, displayName);
    const aliases = getDDInterNameLookupCandidates(norm);
    cuiToAliases.set(cui, aliases);
    if (norm) {
      if (!normToCui.has(norm)) normToCui.set(norm, cui);
      for (const alias of aliases) {
        if (!normToCui.has(alias)) normToCui.set(alias, cui);
      }
    }
  }

  const clsByCui = new Map<string, RxClassEntry[]>();
  for (const c of clsDocs) {
    const cui = String(c.ingredientRxNormCui ?? "").trim();
    if (!cui) continue;
    const arr = clsByCui.get(cui) ?? [];
    arr.push(c as unknown as RxClassEntry);
    clsByCui.set(cui, arr);
  }

  const liveDmByCui = new Map<string, DailyMedRecord[]>();
  for (const d of liveDmDocs) {
    const cui = String(d.ingredientRxNormCui ?? "").trim();
    if (!cui) continue;
    const arr = liveDmByCui.get(cui) ?? [];
    arr.push(d as unknown as DailyMedRecord);
    liveDmByCui.set(cui, arr);
  }

  const v2DmByCui = new Map<string, DailyMedRecord[]>();
  for (const d of v2Labels) {
    const arr = v2DmByCui.get(d.ingredientRxNormCui) ?? [];
    arr.push(toDailyMedRecord(d));
    v2DmByCui.set(d.ingredientRxNormCui, arr);
  }

  // Build exact list of ALL catalog-reachable DDInter pairs + table-match index
  const reachablePairs: Array<{
    pairKey: string;
    aCui: string;
    bCui: string;
    nameA: string;
    nameB: string;
    aliasesA: string[];
    aliasesB: string[];
    doc: Record<string, any>;
  }> = [];
  for (const d of ddDocs) {
    const aNorm = String(d.drugANormalized ?? "").trim().toLowerCase();
    const bNorm = String(d.drugBNormalized ?? "").trim().toLowerCase();
    const aCui = normToCui.get(aNorm);
    const bCui = normToCui.get(bNorm);
    if (!aCui || !bCui) continue;
    const nameA = cuiToName.get(aCui) ?? String(d.drugA);
    const nameB = cuiToName.get(bCui) ?? String(d.drugB);
    reachablePairs.push({
      pairKey: makeDdinterPairKey(aNorm, bNorm),
      aCui,
      bCui,
      nameA,
      nameB,
      aliasesA: cuiToAliases.get(aCui) ?? [nameA.toLowerCase()],
      aliasesB: cuiToAliases.get(bCui) ?? [nameB.toLowerCase()],
      doc: d,
    });
  }

  // Measure structured table exact-pair enrichment across catalog-reachable DDInter pairs
  const tablePairSet = new Set<string>();
  const tablePairWithEffectOrActionSet = new Set<string>();
  for (const r of v2Tables) {
    if (!r.matchedDdinterPair) continue;
    const key = makeDdinterPairKey(r.ingredientName, r.partnerNameNormalized);
    tablePairSet.add(key);
    if (r.effectOrImpact || r.interventionOrRecommendation) {
      tablePairWithEffectOrActionSet.add(key);
    }
  }
  let catalogPairsMatchedByTable = 0;
  let catalogPairsMatchedByTableWithGuidance = 0;
  for (const p of reachablePairs) {
    if (tablePairSet.has(p.pairKey)) catalogPairsMatchedByTable++;
    if (tablePairWithEffectOrActionSet.has(p.pairKey)) catalogPairsMatchedByTableWithGuidance++;
  }

  // Per-ingredient label coverage summary across all 2,721 reachable ingredients
  const ingStats = {
    totalReachable: reachableIngCuis.size,
    beforeLiveDailyMedDocs: liveDmDocs.length,
    beforeIngredientsCovered: [...reachableIngCuis].filter((c) => (liveDmByCui.get(c)?.length ?? 0) > 0).length,
    afterPhase82LabelDocs: v2Labels.length,
    afterIngredientsCovered: [...reachableIngCuis].filter((c) => (v2DmByCui.get(c)?.length ?? 0) > 0).length,
    afterIngredientsWithSection7Prose: [...reachableIngCuis].filter((c) =>
      (v2Labels.filter((l) => l.ingredientRxNormCui === c)).some((l) => l.hasDrugInteractions),
    ).length,
  };

  console.log(`\nEvaluating ALL ${reachablePairs.length} catalog-reachable DDInter pairs (BEFORE: live 174 docs)...`);
  const before = evaluateCorpus("BEFORE", reachablePairs, liveDmByCui, clsByCui);

  console.log(`\nEvaluating ALL ${reachablePairs.length} catalog-reachable DDInter pairs (AFTER: Phase 8.2 ${v2Labels.length} docs)...`);
  const after = evaluateCorpus("AFTER", reachablePairs, v2DmByCui, clsByCui);

  // Measure combined prose OR structured-table exact-pair coverage (reported distinctly!)
  const summary = {
    generatedAt: new Date().toISOString(),
    ddinterTotalActiveRecords: ddDocs.length,
    ingredientCoverage: ingStats,
    structuredTableCatalogEnrichment: {
      totalValidatedTableRows: v2Tables.length,
      uniqueValidatedPairKeys: tablePairSet.size,
      catalogPairsMatchedByTable,
      catalogPairsMatchedByTableWithGuidance,
    },
    beforeLiveDailyMed174: before,
    afterPhase82DryRun: after,
    liftSummary: {
      pairsWithAtLeastOneLabelDelta: after.pairsWithAtLeastOneLabel - before.pairsWithAtLeastOneLabel,
      pairsWithAnyQ3ToQ9ExactPairDelta: after.pairsWithAnyQ3ToQ9ExactPair - before.pairsWithAnyQ3ToQ9ExactPair,
      pairsWithAnyQ3ToQ9DrugClassOnlyDelta: after.pairsWithAnyQ3ToQ9DrugClassOnly - before.pairsWithAnyQ3ToQ9DrugClassOnly,
      pairsWithAnyQ3ToQ9SupportedDelta: after.pairsWithAnyQ3ToQ9Supported - before.pairsWithAnyQ3ToQ9Supported,
      pairsWithAnyQ3ToQ9PctDelta: +(after.pairsWithAnyQ3ToQ9Pct - before.pairsWithAnyQ3ToQ9Pct).toFixed(2),
      perQuestionSupportedDelta: Object.fromEntries(
        ALL_ANSWER_KEYS.map((k) => [
          k,
          {
            beforeSupported: before.perQuestion[k].totalSupported,
            afterSupported: after.perQuestion[k].totalSupported,
            delta: after.perQuestion[k].totalSupported - before.perQuestion[k].totalSupported,
            beforeExact: before.perQuestion[k].exactPair,
            afterExact: after.perQuestion[k].exactPair,
            beforeClass: before.perQuestion[k].drugClass,
            afterClass: after.perQuestion[k].drugClass,
            beforeSingleDrugExcluded: before.perQuestion[k].singleDrug,
            afterSingleDrugExcluded: after.perQuestion[k].singleDrug,
          },
        ]),
      ),
    },
  };

  const outPath = path.join(CACHE_DIR, "reports", "phase82_coverage_evaluation.json");
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, JSON.stringify(summary, null, 2), "utf8");
  console.log("\n=== PHASE 8.2 FULL-CATALOG COVERAGE EVALUATION ===");
  console.log(JSON.stringify(summary, null, 2));
  console.log(`Saved to ${outPath}`);

  await mongoose.disconnect();
}

main().catch((err) => {
  console.error("PHASE 8.2 COVERAGE EVALUATION FAILED:", err);
  process.exit(1);
});
