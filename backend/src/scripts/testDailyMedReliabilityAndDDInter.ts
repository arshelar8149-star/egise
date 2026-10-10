import assert from "node:assert/strict";
import {
  findDailyMedLabelsByRxCui,
  fetchDailyMedLabelXml,
  extractDailyMedSections,
  DEFAULT_DAILYMED_TIMEOUT_MS,
  getDailyMedTimeoutMs,
} from "../services/dailymedService.js";
import {
  sortPair,
  createNamePairKey,
  escapeRegex,
  evaluateMedicationPair,
  MAX_DDINTER_BATCH_PAIRS,
  type DDInterRecord,
} from "../routes/interactionRoutes.js";
import { NOT_ESTABLISHED } from "../services/interactionExplanationService.js";

console.log("\n==================================================================");
console.log("AEGIS PHASE 3B.2: DAILYMED RELIABILITY & DDINTER OFFLINE TEST SUITE");
console.log("==================================================================\n");

// -----------------------------------------------------------------------------
// Test Suite 1: Interaction-Check Request Path Does NOT Invoke Live DailyMed/RxNav
// -----------------------------------------------------------------------------
console.log("[Test 1/6] Verifying interaction-check path does not trigger live external network calls...");

const originalFetch = globalThis.fetch;
let externalFetchCallCount = 0;

globalThis.fetch = async (input: RequestInfo | URL) => {
  const url = typeof input === "string" ? input : input.toString();
  if (url.includes("dailymed.nlm.nih.gov") || url.includes("rxnav.nlm.nih.gov")) {
    externalFetchCallCount++;
    throw new Error(`CRITICAL: Live external network call attempted in interaction check path: ${url}`);
  }
  return originalFetch(input);
};

try {
  const result = evaluateMedicationPair({
    firstMedication: "MED_CADUET",
    secondMedication: "MED_SIMVASTATIN",
    firstIngredients: ["CUI_AMLODIPINE", "CUI_ATORVASTATIN"],
    secondIngredients: ["CUI_SIMVASTATIN"],
    interactions: [],
    clinicalExplanations: [],
    ddinterByPairKey: new Map(),
    dailyMedEvidence: [], // Pure cached evidence array (empty in this scenario)
    ingredientNames: new Map([
      ["CUI_AMLODIPINE", "Amlodipine"],
      ["CUI_ATORVASTATIN", "Atorvastatin"],
      ["CUI_SIMVASTATIN", "Simvastatin"],
    ]),
  });

  assert.equal(externalFetchCallCount, 0, "No external HTTP calls must be made during interaction evaluation");
  assert.equal(result.ingredientPairResults?.length, 2, "Must evaluate 2 ingredient pairs without network calls");
  console.log("  ✓ Test 1 Passed: Interaction evaluation executes 100% offline with zero live HTTP calls.");
} finally {
  globalThis.fetch = originalFetch;
}

// -----------------------------------------------------------------------------
// Test Suite 2: Bounded Timeout & HTTP Failure Handling in DailyMed Service
// -----------------------------------------------------------------------------
console.log("\n[Test 2/6] Verifying network timeouts and HTTP error handling in DailyMed service...");

// 2a. Verify default and configurable timeout
assert.equal(DEFAULT_DAILYMED_TIMEOUT_MS, 10_000, "Default DailyMed timeout must be 10,000ms");
assert.equal(typeof getDailyMedTimeoutMs(), "number");

// 2b. Simulate network timeout (AbortError) in findDailyMedLabelsByRxCui
globalThis.fetch = async () => {
  const abortErr = new Error("The operation was aborted due to timeout");
  abortErr.name = "TimeoutError";
  throw abortErr;
};

try {
  const timedOutLabels = await findDailyMedLabelsByRxCui("36567", "Simvastatin");
  assert.deepEqual(timedOutLabels, [], "Timed out label lookup must return empty array without crashing");

  const timedOutXml = await fetchDailyMedLabelXml("set-id-timeout-test");
  assert.equal(timedOutXml, "", "Timed out XML fetch must return empty string without crashing");
} finally {
  globalThis.fetch = originalFetch;
}

// 2c. Simulate HTTP 500 / 503 server errors
globalThis.fetch = async () => {
  return new Response("Internal Server Error", {
    status: 500,
    statusText: "Internal Server Error",
  });
};

try {
  const errorLabels = await findDailyMedLabelsByRxCui("36567", "Simvastatin");
  assert.deepEqual(errorLabels, [], "HTTP 500 label lookup must return empty array without throwing");

  const errorXml = await fetchDailyMedLabelXml("set-id-500-test");
  assert.equal(errorXml, "", "HTTP 500 XML fetch must return empty string without throwing");
  console.log("  ✓ Test 2 Passed: Timeouts and HTTP errors handled gracefully without uncaught exceptions.");
} finally {
  globalThis.fetch = originalFetch;
}

// -----------------------------------------------------------------------------
// Test Suite 3: Malformed External Data & XML Parsing Failure Handling
// -----------------------------------------------------------------------------
console.log("\n[Test 3/6] Verifying malformed external data and XML parsing failure handling...");

// 3a. Malformed XML string
const malformedXml = "<broken><unclosed>tag";
const malformedSections = extractDailyMedSections(malformedXml);
assert.ok(Array.isArray(malformedSections), "Malformed XML must return an array");

// 3b. Non-XML error payload
const nonXmlText = "Error 502: Bad gateway from upstream reverse proxy";
const nonXmlSections = extractDailyMedSections(nonXmlText);
assert.deepEqual(nonXmlSections, [], "Non-XML text must return empty sections array");

// 3c. Empty and whitespace XML
assert.deepEqual(extractDailyMedSections(""), []);
assert.deepEqual(extractDailyMedSections("   \n\t  "), []);

// 3d. Valid SPL section parsing
const validSplXml = `
<document>
  <component>
    <section>
      <title>7 DRUG INTERACTIONS</title>
      <text>Concomitant use of Simvastatin and Amiodarone increases risk of myopathy.</text>
    </section>
  </component>
</document>
`;
const validSections = extractDailyMedSections(validSplXml);
assert.equal(validSections.length, 1);
assert.equal(validSections[0].title, "7 DRUG INTERACTIONS");
assert.ok(validSections[0].text.includes("increases risk of myopathy"));

// 3e. Malformed JSON response from DailyMed spls.json
globalThis.fetch = async () => {
  return new Response("<html><body>Not JSON</body></html>", {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
};

try {
  const badJsonLabels = await findDailyMedLabelsByRxCui("36567", "Simvastatin");
  assert.deepEqual(badJsonLabels, [], "Malformed JSON response must return empty array without throwing");
  console.log("  ✓ Test 3 Passed: Malformed XML and non-JSON payloads safely handled without crashing.");
} finally {
  globalThis.fetch = originalFetch;
}

// -----------------------------------------------------------------------------
// Test Suite 4: Existing Cached Evidence Remains Usable When Retrieval Fails
// -----------------------------------------------------------------------------
console.log("\n[Test 4/6] Verifying cached evidence remains fully usable when external sources fail...");

const cachedDailyMedFixture = [
  {
    ingredientRxNormCui: "198211",
    ingredientName: "Simvastatin",
    setId: "set-cached-simva",
    labelTitle: "Simvastatin Tablets USP",
    publishedDate: "2024-01-01",
    source: {
      sourceName: "DailyMed",
      sourceUrl: "https://dailymed.nlm.nih.gov/dailymed/drugInfo.cfm?setid=set-cached-simva",
      retrievedAt: new Date("2024-01-01"),
    },
    sections: [
      {
        title: "7 Drug Interactions",
        text: "Concomitant administration with Amiodarone increases simvastatin exposure and risk of rhabdomyolysis.",
      },
      {
        title: "5 Warnings and Precautions",
        text: "Monitor patients receiving Simvastatin and Amiodarone for muscle symptoms.",
      },
    ],
  },
];

const cachedEvaluation = evaluateMedicationPair({
  firstMedication: "MED_SIMVA",
  secondMedication: "MED_AMIO",
  firstIngredients: ["198211"],
  secondIngredients: ["833528"],
  interactions: [],
  clinicalExplanations: [],
  ddinterByPairKey: new Map(),
  dailyMedEvidence: cachedDailyMedFixture,
  ingredientNames: new Map([
    ["198211", "Simvastatin"],
    ["833528", "Amiodarone"],
  ]),
});

const explanationAnswers = (cachedEvaluation.clinicalExplanation as { answers?: Record<string, { answer?: string }> })?.answers;
assert.ok(explanationAnswers, "Explanation answers must be generated from cached evidence");
assert.ok(
  explanationAnswers.mainEffect?.answer && explanationAnswers.mainEffect.answer !== NOT_ESTABLISHED,
  "Cached label text must populate mainEffect even without live network calls",
);
assert.ok(
  explanationAnswers.monitoring?.answer && explanationAnswers.monitoring.answer !== NOT_ESTABLISHED,
  "Cached label text must populate monitoring even without live network calls",
);
assert.equal(
  explanationAnswers.drugLevelEffect,
  undefined,
  "Obsolete drugLevelEffect question must be absent from answers",
);
assert.equal(
  explanationAnswers.onset,
  undefined,
  "Obsolete onset question must be absent from answers",
);
console.log("  ✓ Test 4 Passed: Pre-cached DailyMed evidence correctly populates explanation when offline.");

// -----------------------------------------------------------------------------
// Test Suite 5: Batched DDInter Lookup Matches Both Orientations Without Cross-Pair Contamination
// -----------------------------------------------------------------------------
console.log("\n[Test 5/6] Verifying batched DDInter lookup symmetry and isolation...");

const ddinterMajorA: DDInterRecord = {
  _id: "dd-major-amlodipine-simvastatin",
  ddinterIdA: "DD1",
  drugA: "Amlodipine",
  ddinterIdB: "DD2",
  drugB: "Simvastatin",
  level: "Major",
  sourceName: "DDInter",
  sourceVersion: "2.0",
  isActive: true,
};

const ddinterModerateB: DDInterRecord = {
  _id: "dd-mod-amiodarone-simvastatin",
  ddinterIdA: "DD3",
  drugA: "Amiodarone",
  ddinterIdB: "DD4",
  drugB: "Simvastatin",
  level: "Moderate",
  sourceName: "DDInter",
  sourceVersion: "2.0",
  isActive: true,
};

// Simulate the in-memory lookup map populated by batched DDInter query
const ddinterLookupMap = new Map<string, DDInterRecord>();
for (const record of [ddinterMajorA, ddinterModerateB]) {
  const key = createNamePairKey(record.drugA, record.drugB);
  ddinterLookupMap.set(key, record);
}

// 5a. Direct orientation lookup (Amlodipine + Simvastatin)
const directKey = createNamePairKey("Amlodipine", "Simvastatin");
const directMatch = ddinterLookupMap.get(directKey);
assert.ok(directMatch);
assert.equal(directMatch.level, "Major");

// 5b. Reversed orientation lookup (Simvastatin + Amiodarone when DB has Amiodarone + Simvastatin)
const reverseKey = createNamePairKey("Simvastatin", "Amiodarone");
const reverseMatch = ddinterLookupMap.get(reverseKey);
assert.ok(reverseMatch);
assert.equal(reverseMatch.level, "Moderate");

// 5c. Candidate pair with NO DDInter evidence (Atorvastatin + Simvastatin)
const noMatchKey = createNamePairKey("Atorvastatin", "Simvastatin");
const noMatch = ddinterLookupMap.get(noMatchKey);
assert.equal(noMatch, undefined, "Unrelated pair must NOT match or inherit other pairs' records");

// 5d. Verify MAX_DDINTER_BATCH_PAIRS constant
assert.equal(MAX_DDINTER_BATCH_PAIRS, 25, "DDInter batch size must be bounded at 25 pairs");
console.log("  ✓ Test 5 Passed: Batched DDInter matching is commutative and strictly isolated across pairs.");

// -----------------------------------------------------------------------------
// Test Suite 6: Regex Metacharacters in Drug Names Cannot Broaden Matching
// -----------------------------------------------------------------------------
console.log("\n[Test 6/6] Verifying regex metacharacters in drug names cannot broaden matching...");

const specialNames = [
  "Co-trimoxazole (sulfamethoxazole / trimethoprim)",
  "Drug.*Wildcard",
  "Drug+Plus",
  "Drug[tablet]",
  "Drug^Start$End",
  "Drug|Alternative",
  "Drug{2,4}",
  "Drug?Optional",
  "Drug\\Backslash",
];

for (const name of specialNames) {
  const escaped = escapeRegex(name);
  const regex = new RegExp(`^${escaped}$`, "i");

  // Must match exact name
  assert.ok(regex.test(name), `Must match exact name: ${name}`);

  // Must match case variations
  assert.ok(regex.test(name.toUpperCase()), `Must match uppercase version of: ${name}`);
  assert.ok(regex.test(name.toLowerCase()), `Must match lowercase version of: ${name}`);

  // Must NOT match broadened strings
  assert.equal(regex.test(name + " extra"), false, `Must NOT match suffix additions on: ${name}`);
  assert.equal(regex.test("prefix " + name), false, `Must NOT match prefix additions on: ${name}`);
}

// Specifically test wildcard broadening prevention
const wildcardEscaped = escapeRegex("Drug.*");
const wildcardRegex = new RegExp(`^${wildcardEscaped}$`, "i");
assert.equal(wildcardRegex.test("Drug123"), false, "Wildcard '.*' must NOT match arbitrary characters");
assert.equal(wildcardRegex.test("DrugABC"), false, "Wildcard '.*' must NOT match arbitrary letters");
assert.ok(wildcardRegex.test("Drug.*"), "Must match literal 'Drug.*'");

// Specifically test parentheses broadening prevention
const parenEscaped = escapeRegex("Drug (10mg)");
const parenRegex = new RegExp(`^${parenEscaped}$`, "i");
assert.equal(parenRegex.test("Drug 10mg"), false, "Parentheses must be matched literally");
assert.ok(parenRegex.test("Drug (10mg)"), "Must match literal 'Drug (10mg)'");

// Specifically test plus sign repetition broadening prevention
const plusEscaped = escapeRegex("Drug+Plus");
const plusRegex = new RegExp(`^${plusEscaped}$`, "i");
assert.equal(plusRegex.test("DrugPlus"), false, "Plus '+' must not act as one-or-more quantifier");
assert.equal(plusRegex.test("DrugPPPlus"), false, "Plus '+' must not act as one-or-more quantifier");
assert.ok(plusRegex.test("Drug+Plus"), "Must match literal 'Drug+Plus'");

// Specifically test square brackets character class broadening prevention
const bracketEscaped = escapeRegex("Drug[oral]");
const bracketRegex = new RegExp(`^${bracketEscaped}$`, "i");
assert.equal(bracketRegex.test("Druga"), false, "Brackets '[]' must not act as character class");
assert.equal(bracketRegex.test("Drugo"), false, "Brackets '[]' must not act as character class");
assert.ok(bracketRegex.test("Drug[oral]"), "Must match literal 'Drug[oral]'");

console.log("  ✓ Test 6 Passed: Regex metacharacters strictly escaped; zero match broadening.");

console.log("\n==================================================================");
console.log("ALL 6 PHASE 3B.2 RELIABILITY & PERFORMANCE TEST SUITES PASSED!");
console.log("==================================================================\n");
