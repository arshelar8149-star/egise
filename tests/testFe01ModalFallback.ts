import assert from "node:assert/strict";
import { resolveDisplayedPairEvidence } from "../frontend/src/components/results/InteractionDetailsModal.js";
import type { IngredientPairResult, PairResult } from "../frontend/src/types/index.js";

console.log("=== FE-01: Combination-Product Evidence Fallback Regression Tests ===");

const majorPair: IngredientPairResult = {
  firstIngredientRxNormCui: "100",
  secondIngredientRxNormCui: "200",
  firstIngredientName: "Ingredient Alpha",
  secondIngredientName: "Ingredient Beta",
  ddinterInteraction: {
    ddinterIdA: "DDInter1",
    drugA: "Ingredient Alpha",
    ddinterIdB: "DDInter2",
    drugB: "Ingredient Beta",
    level: "Major",
    sourceName: "DDInter",
    sourceVersion: "2.0",
  },
  interaction: {
    firstRxNormCui: "100",
    secondRxNormCui: "200",
    eventCount: 42,
    conditionCount: 42,
    maxPrr: 12.5,
    maxReportingFrequency: 0.05,
    sourceName: "TWOSIDES",
    sourceVersion: "nSIDES TWOSIDES",
  },
  clinicalExplanation: {
    firstIngredientRxNormCui: "100",
    secondIngredientRxNormCui: "200",
    whatMayHappen: "Increased risk of severe toxicity.",
    whyItMatters: "CYP3A4 inhibition.",
    whatToWatchFor: [],
    recommendedAction: "Avoid coadministration.",
    clinicalSource: {
      sourceName: "DDInter",
      sourceVersion: "2.0",
      sourceUrl: "https://ddinter2.scbdd.com/",
      sourceSection: "Interaction record DDInter1 / DDInter2",
      retrievedAt: "2026-12-20T00:00:00.000Z",
    },
  },
};

const emptyPair: IngredientPairResult = {
  firstIngredientRxNormCui: "101",
  secondIngredientRxNormCui: "200",
  firstIngredientName: "Ingredient Gamma",
  secondIngredientName: "Ingredient Beta",
  ddinterInteraction: undefined,
  interaction: undefined,
  clinicalExplanation: undefined,
};

const pvOnlyPair: IngredientPairResult = {
  firstIngredientRxNormCui: "102",
  secondIngredientRxNormCui: "200",
  firstIngredientName: "Ingredient Delta",
  secondIngredientName: "Ingredient Beta",
  ddinterInteraction: undefined,
  interaction: {
    firstRxNormCui: "102",
    secondRxNormCui: "200",
    eventCount: 5,
    conditionCount: 5,
    maxPrr: 2.1,
    maxReportingFrequency: 0.01,
    sourceName: "TWOSIDES",
    sourceVersion: "nSIDES TWOSIDES",
  },
  clinicalExplanation: undefined,
};

const ddinterOnlyPair: IngredientPairResult = {
  firstIngredientRxNormCui: "103",
  secondIngredientRxNormCui: "200",
  firstIngredientName: "Ingredient Epsilon",
  secondIngredientName: "Ingredient Beta",
  ddinterInteraction: {
    ddinterIdA: "DDInter3",
    drugA: "Ingredient Epsilon",
    ddinterIdB: "DDInter2",
    drugB: "Ingredient Beta",
    level: "Minor",
    sourceName: "DDInter",
    sourceVersion: "2.0",
  },
  interaction: undefined,
  clinicalExplanation: undefined,
};

const comboPairResult: PairResult = {
  firstMedicationRxNormCui: "9001",
  secondMedicationRxNormCui: "9002",
  firstMedicationIngredients: ["100", "101", "102", "103"],
  secondMedicationIngredients: ["200"],
  interaction: majorPair.interaction,
  ddinterInteraction: majorPair.ddinterInteraction,
  clinicalExplanation: majorPair.clinicalExplanation,
  ingredientPairResults: [majorPair, emptyPair, pvOnlyPair, ddinterOnlyPair],
  lookupStatus: "evaluated",
};

// 1. Top-level summary (no active constituent pair selected) uses representative pairResult
const topLevel = resolveDisplayedPairEvidence(comboPairResult, undefined);
assert.equal(topLevel.scope, "medication_pair");
assert.equal(topLevel.ddinter?.level, "Major");
assert.equal(topLevel.twosides?.eventCount, 42);
assert.equal(topLevel.clinicalExplanation?.whatMayHappen, "Increased risk of severe toxicity.");

// 2. Active Major pair shows its own evidence
const selectedMajor = resolveDisplayedPairEvidence(comboPairResult, majorPair);
assert.equal(selectedMajor.scope, "ingredient_pair");
assert.equal(selectedMajor.ddinter?.level, "Major");
assert.equal(selectedMajor.twosides?.eventCount, 42);
assert.equal(selectedMajor.clinicalExplanation?.firstIngredientRxNormCui, "100");

// 3. Active NO-FINDING pair must NOT inherit parent Major DDInter, TWOSIDES, or explanation
const selectedEmpty = resolveDisplayedPairEvidence(comboPairResult, emptyPair);
assert.equal(selectedEmpty.scope, "ingredient_pair");
assert.equal(selectedEmpty.ddinter, undefined);
assert.equal(selectedEmpty.twosides, undefined);
assert.equal(selectedEmpty.clinicalExplanation, undefined);

// 4. Active PV-only pair must NOT inherit parent Major DDInter or explanation
const selectedPvOnly = resolveDisplayedPairEvidence(comboPairResult, pvOnlyPair);
assert.equal(selectedPvOnly.scope, "ingredient_pair");
assert.equal(selectedPvOnly.ddinter, undefined);
assert.equal(selectedPvOnly.twosides?.eventCount, 5);
assert.equal(selectedPvOnly.clinicalExplanation, undefined);

// 5. Active DDInter-only Minor pair must NOT inherit parent TWOSIDES or explanation
const selectedDdOnly = resolveDisplayedPairEvidence(comboPairResult, ddinterOnlyPair);
assert.equal(selectedDdOnly.scope, "ingredient_pair");
assert.equal(selectedDdOnly.ddinter?.level, "Minor");
assert.equal(selectedDdOnly.twosides, undefined);
assert.equal(selectedDdOnly.clinicalExplanation, undefined);

console.log("  ✓ All 5 FE-01 combination-product isolation assertions passed.");
