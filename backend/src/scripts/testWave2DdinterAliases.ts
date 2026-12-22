import assert from "node:assert/strict";
import mongoose from "mongoose";
import { DDInterInteractionModel } from "../models/ddinterInteraction.js";
import {
  createNamePairKey,
  fetchBatchedDDInterInteractions,
  getDDInterAliasPairKeys,
  getDDInterNameLookupCandidates,
} from "../routes/interactionRoutes.js";
import { buildInteractionExplanation } from "../services/interactionExplanationService.js";

const WAVE2_ALIASES: Array<[string, string]> = [
  ["albuterol", "salbutamol"],
  ["isoproterenol", "isoprenaline"],
  ["vitamin b12", "cyanocobalamin"],
  ["rifampin", "rifampicin"],
  ["methamphetamine", "metamfetamine"],
];

const ALL_ALIASES: Array<[string, string]> = [
  ["aspirin", "acetylsalicylic acid"],
  ...WAVE2_ALIASES,
];

async function run() {
  console.log("=== Wave 2: DDInter INN <-> USAN Alias Expansion Tests ===");

  // 1. All 6 aliases (CLIN-01 + 5 Wave 2) expand bidirectionally
  for (const [rx, dd] of ALL_ALIASES) {
    assert.deepEqual(getDDInterNameLookupCandidates(rx), [rx, dd]);
    assert.deepEqual(getDDInterNameLookupCandidates(dd), [dd, rx]);
    // Case-insensitive normalization
    assert.deepEqual(getDDInterNameLookupCandidates(rx.toUpperCase()), [rx, dd]);
    // Same-alias self-pair guard
    assert.deepEqual(getDDInterAliasPairKeys(rx, dd), []);
    assert.deepEqual(getDDInterAliasPairKeys(dd, rx), []);
  }

  // 2. Cross-alias pair keys are symmetric and deduplicated (2 x 2 = 4 unique keys)
  const crossFwd = getDDInterAliasPairKeys("albuterol", "rifampin");
  const crossRev = getDDInterAliasPairKeys("rifampin", "albuterol");
  assert.equal(crossFwd.length, 4);
  assert.deepEqual(new Set(crossFwd), new Set(crossRev));
  assert.equal(new Set(crossFwd).size, 4);
  assert.ok(crossFwd.includes(createNamePairKey("salbutamol", "rifampicin")));
  assert.ok(crossFwd.includes(createNamePairKey("albuterol", "rifampin")));

  // 3. No false-positive matches on related distinct drugs or salts/isomers
  for (const nonAlias of [
    "levalbuterol",
    "levosalbutamol",
    "levmetamfetamine",
    "levmetamfetamine (nasal)",
    "hydroxocobalamin",
    "mecobalamin",
    "rifabutin",
    "rifapentine",
    "salicylic acid",
    "salsalate",
    "amphetamine",
    "dextroamphetamine",
  ]) {
    assert.deepEqual(
      getDDInterNameLookupCandidates(nonAlias),
      [nonAlias],
      `Distinct drug '${nonAlias}' must NOT alias-expand`,
    );
  }

  // 4. Batched mock test: duplicate prevention, self-alias skip, indexed & regex modes
  const capturedQueries: Array<Record<string, unknown>> = [];
  const originalFind = DDInterInteractionModel.find;
  (DDInterInteractionModel as unknown as { find: typeof originalFind }).find = ((
    query: Record<string, unknown>,
  ) => {
    capturedQueries.push(query);
    return { select: () => ({ lean: async () => [] }) };
  }) as unknown as typeof originalFind;

  try {
    // All 5 same-alias self-pairs must trigger zero DB queries
    await fetchBatchedDDInterInteractions(
      WAVE2_ALIASES.map(([a, b]) => ({ firstName: a, secondName: b })),
      { dbKey: "test", hasNormalizedFields: true, hasNormalizedIndex: true, hasPopulatedCuis: false, checkedAtMs: Date.now() },
    );
    assert.equal(capturedQueries.length, 0, "Same-alias self-pairs must issue zero queries");

    // Duplicate order-reversed pair deduplicates to one canonical alias query set
    await fetchBatchedDDInterInteractions(
      [
        { firstName: "albuterol", secondName: "rifampin" },
        { firstName: "rifampin", secondName: "albuterol" },
      ],
      { dbKey: "test", hasNormalizedFields: true, hasNormalizedIndex: true, hasPopulatedCuis: false, checkedAtMs: Date.now() },
    );
    assert.equal(capturedQueries.length, 1);
    const indexedOr = capturedQueries[0].$or as Array<Record<string, unknown>>;
    // 4 alias combinations x 2 directions = 8 exact clauses
    assert.equal(indexedOr.length, 8, "Expected 4 alias combos x 2 directions = 8 clauses without duplicates");
    assert.ok(indexedOr.some((c) => c.drugANormalized === "salbutamol" && c.drugBNormalized === "rifampicin"));
    assert.ok(indexedOr.some((c) => c.drugANormalized === "rifampicin" && c.drugBNormalized === "salbutamol"));

    // Legacy regex fallback mode expands all 5 aliases properly
    await fetchBatchedDDInterInteractions(
      [{ firstName: "vitamin B12", secondName: "isoproterenol" }],
      { dbKey: "test", hasNormalizedFields: false, hasNormalizedIndex: false, hasPopulatedCuis: false, checkedAtMs: Date.now() },
    );
    assert.equal(capturedQueries.length, 2);
    const regexJson = JSON.stringify(capturedQueries[1].$or);
    assert.ok(regexJson.includes("cyanocobalamin") && regexJson.includes("isoprenaline"));
  } finally {
    (DDInterInteractionModel as unknown as { find: typeof originalFind }).find = originalFind;
  }

  // 5. Provenance & severity preservation test (original DDInter names & IDs retained)
  const albCarv = {
    ddinterIdA: "DDInter1632",
    drugA: "Salbutamol",
    drugANormalized: "salbutamol",
    ddinterIdB: "DDInter305",
    drugB: "Carvedilol",
    drugBNormalized: "carvedilol",
    level: "Major",
    sourceName: "DDInter",
    sourceVersion: "2.0",
    isActive: true,
  };
  const exp = buildInteractionExplanation(
    "435",
    "20352",
    albCarv as never,
    [],
    new Map([
      ["435", "albuterol"],
      ["20352", "carvedilol"],
    ]),
  );
  assert.equal(exp.answers.isInteraction.answer, "Yes, there is an interaction between albuterol and carvedilol.");
  assert.equal(exp.answers.severity.answer, "Major");
  assert.ok(exp.evidenceSources.some((s) => s.includes("DDInter1632 / DDInter305")));
  assert.equal(albCarv.drugA, "Salbutamol");

  // 6. Optional live read-only Atlas verification (all 5 aliases + 6 cross-alias + CLIN-01 + unmatched check)
  if (process.env.RUN_READONLY_ATLAS_TEST === "true" && process.env.MONGODB_URI) {
    await mongoose.connect(process.env.MONGODB_URI, { autoIndex: false });
    try {
      const targetPairs: Array<[string, string, string, string, string]> = [
        ["albuterol", "carvedilol", "DDInter1632", "DDInter305", "Major"],
        ["isoproterenol", "amiodarone", "DDInter987", "DDInter76", "Major"],
        ["vitamin b12", "acarbose", "DDInter451", "DDInter11", "Unknown"],
        ["rifampin", "abemaciclib", "DDInter1590", "DDInter7", "Major"],
        ["methamphetamine", "iobenguane (i-131)", "DDInter1161", "DDInter952", "Major"],
        ["warfarin", "aspirin", "DDInter1951", "DDInter20", "Major"],
        // Cross-alias pairs (all 6)
        ["vitamin b12", "rifampin", "DDInter451", "DDInter1590", "Unknown"],
        ["vitamin b12", "albuterol", "DDInter451", "DDInter1632", "Unknown"],
        ["isoproterenol", "methamphetamine", "DDInter987", "DDInter1161", "Moderate"],
        ["albuterol", "isoproterenol", "DDInter1632", "DDInter987", "Moderate"],
        ["albuterol", "methamphetamine", "DDInter1632", "DDInter1161", "Moderate"],
        ["albuterol", "rifampin", "DDInter1632", "DDInter1590", "Unknown"],
      ];

      const rows = await fetchBatchedDDInterInteractions(
        targetPairs.map(([a, b]) => ({ firstName: a, secondName: b })),
      );
      const byKey = new Map<string, (typeof rows)[number]>();
      for (const r of rows) {
        const pk = createNamePairKey(r.drugA, r.drugB);
        byKey.set(pk, r);
        for (const ak of getDDInterAliasPairKeys(r.drugA, r.drugB)) {
          if (ak !== pk && !byKey.has(ak)) byKey.set(ak, r);
        }
      }

      for (const [a, b, expIdA, expIdB, expLevel] of targetPairs) {
        const hit = byKey.get(createNamePairKey(a, b));
        assert.ok(hit, `Expected DDInter hit for ${a} + ${b}`);
        assert.equal(hit.ddinterIdA, expIdA, `ID A mismatch for ${a} + ${b}`);
        assert.equal(hit.ddinterIdB, expIdB, `ID B mismatch for ${a} + ${b}`);
        assert.equal(hit.level, expLevel, `Level mismatch for ${a} + ${b}`);
        // Also test reverse order lookup
        assert.equal(byKey.get(createNamePairKey(b, a))?.ddinterIdA, expIdA);
      }

      // Unmatched pair returns zero records
      const unmatched = await fetchBatchedDDInterInteractions([
        { firstName: "albuterol", secondName: "nonexistentdrugxyz123" },
      ]);
      assert.equal(unmatched.length, 0, "Unmatched drug pair must return 0 records");

      // Total unique DDInter records unlocked by the 5 aliases (compare against direct distinct count)
      const ddNames = WAVE2_ALIASES.map(([, dd]) => dd);
      const totalUnique = await DDInterInteractionModel.countDocuments({
        isActive: true,
        $or: [{ drugANormalized: { $in: ddNames } }, { drugBNormalized: { $in: ddNames } }],
      });
      assert.equal(totalUnique, 1796, "Expected 1,796 unique DDInter records (sum=1,802 minus 6 cross-alias overlaps)");

      console.log(`  ✓ Live read-only Atlas verification passed (12/12 pairs exact, 1,796 unique records unlocked, unmatched=0)`);
    } finally {
      await mongoose.disconnect();
    }
  }

  console.log("  ✓ All Wave 2 DDInter alias regression assertions passed.");
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
