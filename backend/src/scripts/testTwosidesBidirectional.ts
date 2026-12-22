import "dotenv/config";
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";
import mongoose from "mongoose";
import { connectToDatabase } from "../database.js";
import { DrugPairSummaryModel } from "../models/drugPairSummary.js";

export async function runBidirectionalTwosidesTests(): Promise<void> {
  await connectToDatabase();
  try {
    const db = mongoose.connection.db;
    if (!db) throw new Error("Database handle not available.");

    console.info("\n=== TASK 2: BIDIRECTIONAL TWOSIDES REGRESSION TEST SUITE ===\n");

    const dpsCol = db.collection("drugpairsummaries");
    const drugIngCol = db.collection("rxnormdrugingredients");

  // Helper simulating the exact bidirectional query logic implemented in interactionRoutes.ts
  const queryTwosidesBidirectional = async (cuiA: string, cuiB: string) => {
    const queryPairs = [
      { firstRxNormCui: cuiA, secondRxNormCui: cuiB },
      { firstRxNormCui: cuiB, secondRxNormCui: cuiA },
    ];
    return DrugPairSummaryModel.findOne({ $or: queryPairs }).lean();
  };

  // --------------------------------------------------------------------------
  // Test 1: Direct Model Query Bidirectionality (Existing vs Absent Pairs)
  // --------------------------------------------------------------------------
  console.info("[Test 1/3] Testing DrugPairSummaryModel bidirectional queries directly...");
  const simvaCui = "36567";
  const amioCui = "703";
  const amlodCui = "17767";

  // Existing pair in DB: stored as firstRxNormCui: "36567", secondRxNormCui: "703"
  const docForward = await queryTwosidesBidirectional(simvaCui, amioCui);
  const docReverse = await queryTwosidesBidirectional(amioCui, simvaCui);

  assert.ok(docForward, "Simvastatin + Amiodarone must exist when queried in forward orientation (36567, 703)");
  assert.ok(docReverse, "Simvastatin + Amiodarone must exist when queried in reverse orientation (703, 36567)");
  assert.equal(docForward._id.toString(), docReverse._id.toString(), "Forward and reverse queries must return identical single document");
  assert.equal(docForward.eventCount, 1868, "Simvastatin + Amiodarone eventCount must equal 1868");
  assert.equal(docReverse.eventCount, 1868, "Reverse order eventCount must equal 1868");

  // Verification of why bidirectional $or is necessary:
  // Since DB has firstRxNormCui: "36567", secondRxNormCui: "703", an asymmetric query for (703, 36567) returns null:
  const asymmetricDoc = await DrugPairSummaryModel.findOne({
    firstRxNormCui: amioCui,
    secondRxNormCui: simvaCui,
  }).lean();
  assert.equal(
    asymmetricDoc,
    null,
    "Unidirectional query (703, 36567) returns null, proving that bidirectional lookup is necessary to avoid missing signals",
  );

  // Pair verified ABSENT in TWOSIDES dataset (Simvastatin 36567 + Amlodipine 17767)
  const absentForward = await queryTwosidesBidirectional(simvaCui, amlodCui);
  const absentReverse = await queryTwosidesBidirectional(amlodCui, simvaCui);
  assert.equal(absentForward, null, "Simvastatin + Amlodipine must return null in forward orientation (not fabricated)");
  assert.equal(absentReverse, null, "Simvastatin + Amlodipine must return null in reverse orientation (not fabricated)");

  console.info("  ✓ Test 1 Passed: Direct model query verifies existing pair in both orientations (1,868 events) and confirms absent pair remains null.");

  // --------------------------------------------------------------------------
  // Test 2: Multi-Pair Regression Testing all 4 Verified Pairs in Both Orientations
  // --------------------------------------------------------------------------
  console.info("[Test 2/3] Regression testing all 4 verified TWOSIDES pairs in both orientations...");
  const verifiedPairs = [
    { a: "36567", b: "703", expectedEvents: 1868, name: "Simvastatin + Amiodarone" },
    { a: "36567", b: "11170", expectedEvents: 1556, name: "Simvastatin + Verapamil" },
    { a: "36567", b: "4719", expectedEvents: 1301, name: "Simvastatin + Gemfibrozil" },
    { a: "36567", b: "11289", expectedEvents: 3373, name: "Simvastatin + Warfarin" },
  ];

  for (const p of verifiedPairs) {
    const forward = await queryTwosidesBidirectional(p.a, p.b);
    assert.ok(forward, `${p.name} must resolve in forward query`);
    assert.equal(forward.eventCount, p.expectedEvents, `${p.name} forward eventCount must equal ${p.expectedEvents}`);

    const reverse = await queryTwosidesBidirectional(p.b, p.a);
    assert.ok(reverse, `${p.name} must resolve in reverse query`);
    assert.equal(reverse.eventCount, p.expectedEvents, `${p.name} reverse eventCount must equal ${p.expectedEvents}`);
    assert.equal(forward._id.toString(), reverse._id.toString(), `${p.name}: forward and reverse must resolve to exact same document ID`);
  }
  console.info("  ✓ Test 2 Passed: All 4 verified pairs resolve identically in both forward and reverse orientations with zero duplicates.");

  // --------------------------------------------------------------------------
  // Test 3: Staging End-to-End API Resolution Simulation with Forward & Reverse Input Orders
  // --------------------------------------------------------------------------
  console.info("[Test 3/3] Simulating end-to-end interaction resolution on staging collections in forward and reverse orders...");

  const simulateResolution = async (drugIds: string[]) => {
    // 1. Resolve drug -> ingredient mappings from promoted production collection
    const mappings = await drugIngCol
      .find({ drugRxNormCui: { $in: drugIds }, isActive: true })
      .toArray();

    const medicationIngredients = new Map<string, string[]>();
    for (const id of drugIds) medicationIngredients.set(id, []);
    for (const m of mappings) {
      const list = medicationIngredients.get(m.drugRxNormCui);
      if (list && !list.includes(m.ingredientRxNormCui)) list.push(m.ingredientRxNormCui);
    }

    const uniqueIngredientIds = [...new Set(mappings.map((m) => m.ingredientRxNormCui))];

    // 2. Generate ingredient pairs (canonical sorting)
    const interactionPairs: Array<{ firstRxNormCui: string; secondRxNormCui: string }> = [];
    for (let i = 0; i < uniqueIngredientIds.length; i++) {
      for (let j = i + 1; j < uniqueIngredientIds.length; j++) {
        const [first, second] = Number(uniqueIngredientIds[i]) <= Number(uniqueIngredientIds[j])
          ? [uniqueIngredientIds[i], uniqueIngredientIds[j]]
          : [uniqueIngredientIds[j], uniqueIngredientIds[i]];
        interactionPairs.push({ firstRxNormCui: first, secondRxNormCui: second });
      }
    }

    // 3. Bidirectional TWOSIDES query (identical to interactionRoutes.ts patch)
    const twosidesQueryPairs = interactionPairs.flatMap((pair) => [
      { firstRxNormCui: pair.firstRxNormCui, secondRxNormCui: pair.secondRxNormCui },
      { firstRxNormCui: pair.secondRxNormCui, secondRxNormCui: pair.firstRxNormCui },
    ]);

    const interactions = twosidesQueryPairs.length > 0
      ? await dpsCol.find({ $or: twosidesQueryPairs }).project({ __v: 0 }).toArray()
      : [];

    // 4. Memory matching (bidirectional)
    const firstMedIngs = medicationIngredients.get(drugIds[0]) ?? [];
    const secondMedIngs = medicationIngredients.get(drugIds[1]) ?? [];
    let matchingInteraction: { _id: mongoose.Types.ObjectId; eventCount: number; [key: string]: unknown } | undefined;

    for (const f of firstMedIngs) {
      for (const s of secondMedIngs) {
        if (!matchingInteraction) {
          matchingInteraction = interactions.find(
            (it) =>
              (it.firstRxNormCui === f && it.secondRxNormCui === s) ||
              (it.firstRxNormCui === s && it.secondRxNormCui === f),
          ) as typeof matchingInteraction;
        }
      }
    }

    return matchingInteraction;
  };

  // Simvastatin 40mg (198211) + Amiodarone 200mg (833528)
  const simvaScd = "198211";
  const amioScd = "833528";
  const amlodScd = "197361";

  // Forward input order
  const resultForward = await simulateResolution([simvaScd, amioScd]);
  assert.ok(resultForward, "Forward input order [Simvastatin, Amiodarone] must resolve TWOSIDES interaction");
  assert.equal(resultForward.eventCount, 1868, "Forward input order eventCount must equal 1868");

  // Reverse input order
  const resultReverse = await simulateResolution([amioScd, simvaScd]);
  assert.ok(resultReverse, "Reverse input order [Amiodarone, Simvastatin] must resolve TWOSIDES interaction");
  assert.equal(resultReverse.eventCount, 1868, "Reverse input order eventCount must equal 1868");
  assert.equal(String(resultForward._id), String(resultReverse._id), "Forward and reverse must yield identical document ID");

  // Non-existent pair in staging: Simvastatin + Amlodipine
  const resultAbsentForward = await simulateResolution([simvaScd, amlodScd]);
  const resultAbsentReverse = await simulateResolution([amlodScd, simvaScd]);
  assert.equal(resultAbsentForward, undefined, "Simvastatin + Amlodipine must return undefined (no phantom TWOSIDES)");
  assert.equal(resultAbsentReverse, undefined, "Amlodipine + Simvastatin must return undefined (no phantom TWOSIDES)");

  console.info("  ✓ Test 3 Passed: Staging resolution correctly finds TWOSIDES signal in forward and reverse input orders, and preserves absent pair as undefined.");

  console.info("\nALL BIDIRECTIONAL TWOSIDES TESTS PASSED SUCCESSFULLY!\n");
  } finally {
    if (mongoose.connection.readyState !== 0) {
      await mongoose.disconnect();
    }
  }
}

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
  runBidirectionalTwosidesTests().catch((error) => {
    console.error("\n❌ Bidirectional TWOSIDES test suite failed:", error);
    process.exitCode = 1;
  });
}

