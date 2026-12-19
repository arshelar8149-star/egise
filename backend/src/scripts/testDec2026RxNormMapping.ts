import "dotenv/config";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import readline from "node:readline";
import { fileURLToPath } from "node:url";
import mongoose from "mongoose";

import { connectToDatabase } from "../database.js";
import { loadAuiToCuiMapping } from "./stageRxNormMigration.js";
import {
  clearRxNormResolutionCache,
  KNOWN_COLLISION_IDENTIFIERS,
  loadAuiToCuiDictionaries,
  resolveCanonicalIngredientIdentifier,
  resolveDrugIdentifiersBatch,
  type DatabaseIdentifierStage,
  type RxNormStoreAdapter,
} from "../services/rxNormResolutionService.js";
import {
  DEFAULT_RXNORM_RRF_DIR,
  parseRxNormConsoFile,
  resolveRxNormRrfDir,
  RXNORM_SOURCE_VERSION,
} from "../services/rxNormRrfBrandService.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const AUI_TO_CUI_PATH = path.resolve(__dirname, "../../data/aui_to_cui.json");

function createMockStoreAdapter(params: {
  stage: DatabaseIdentifierStage;
  drugs: Array<Record<string, unknown>>;
  mappings: Array<Record<string, unknown>>;
  ingredients: Array<Record<string, unknown>>;
}): RxNormStoreAdapter {
  const filterByField = (
    rows: Array<Record<string, unknown>>,
    field: string,
    values: string[],
  ) => {
    const allowed = new Set(values);
    return rows.filter((row) => {
      const val = String(row[field] ?? "").trim();
      return Boolean(val && allowed.has(val));
    });
  };

  return {
    detectStage: async () => params.stage,
    findDrugsByField: async (field, values) =>
      filterByField(params.drugs, field, values),
    findDrugsByBrandSbd: async (sbdValues, field) => {
      const allowed = new Set(sbdValues);
      return params.drugs.filter((doc) => {
        const bps = Array.isArray(doc.brandProducts)
          ? (doc.brandProducts as Array<Record<string, unknown>>)
          : [];
        return bps.some((bp) => allowed.has(String(bp[field] ?? "").trim()));
      });
    },
    findMappingsByField: async (field, values) =>
      filterByField(
        params.mappings.filter((m) => m.isActive !== false),
        field,
        values,
      ),
    findIngredientsByField: async (field, values) =>
      filterByField(
        params.ingredients.filter((i) => i.isActive !== false),
        field,
        values,
      ),
    findIngredientsByNormalizedName: async (normalizedNames) => {
      const allowed = new Set(normalizedNames);
      return params.ingredients.filter(
        (i) =>
          i.isActive !== false &&
          allowed.has(String(i.normalizedName ?? "").trim()),
      );
    },
  };
}

const EXPECTED_17_COLLISION_MAPPINGS: Array<{
  id: string;
  asAuiToCui: string;
  requiredCuiAuis: string[];
}> = [
  { id: "1442128", asAuiToCui: "311880", requiredCuiAuis: ["12332620", "6361980"] },
  { id: "1665497", asAuiToCui: "403975", requiredCuiAuis: ["12333427", "7268150"] },
  { id: "1306194", asAuiToCui: "259320", requiredCuiAuis: ["12254116"] },
  { id: "1665190", asAuiToCui: "403879", requiredCuiAuis: ["12361453"] },
  { id: "1666622", asAuiToCui: "404466", requiredCuiAuis: ["12333449"] },
  { id: "2534247", asAuiToCui: "637190", requiredCuiAuis: ["12620243"] },
  { id: "1085767", asAuiToCui: "194279", requiredCuiAuis: ["12367310"] },
  { id: "2180558", asAuiToCui: "18603", requiredCuiAuis: ["12367372"] },
  { id: "2467167", asAuiToCui: "274771", requiredCuiAuis: ["12519866"] },
  { id: "1311572", asAuiToCui: "261101", requiredCuiAuis: ["4661862"] },
  {
    id: "2756711",
    asAuiToCui: "746606",
    requiredCuiAuis: ["13094787", "13094788", "13094789"],
  },
  { id: "197395", asAuiToCui: "6205", requiredCuiAuis: ["12336678"] },
  { id: "430551", asAuiToCui: "28068", requiredCuiAuis: ["10266701"] },
  { id: "1087281", asAuiToCui: "195085", requiredCuiAuis: ["12345000"] },
  { id: "1425220", asAuiToCui: "310432", requiredCuiAuis: ["5469742"] },
  { id: "2534244", asAuiToCui: "637188", requiredCuiAuis: ["12620236"] },
  { id: "2605801", asAuiToCui: "669278", requiredCuiAuis: ["12750451"] },
];

async function runDec2026MappingTests(): Promise<void> {
  console.log("=== Task 3B December 7, 2026 RxNorm Mapping Verification Suite ===");
  clearRxNormResolutionCache();

  // ---------------------------------------------------------------------------
  // Suite 1: aui_to_cui.json Integrity, Counts, Collisions & Nelkarmi
  // ---------------------------------------------------------------------------
  console.log("\n[1/5] Verifying aui_to_cui.json structure, counts, and 17 bidirectional collisions...");
  assert.equal(RXNORM_SOURCE_VERSION, "2026-12-07");

  const rawText = fs.readFileSync(AUI_TO_CUI_PATH, "utf-8");
  const rawKeys = new Set<string>();
  for (const match of rawText.matchAll(/^\s*"([^"]+)"\s*:/gm)) {
    assert.ok(!rawKeys.has(match[1]), `Duplicate raw JSON key: ${match[1]}`);
    rawKeys.add(match[1]);
  }
  assert.equal(rawKeys.size, 142841, "Expected 142,841 unique raw keys in aui_to_cui.json");

  const { auiToCui, cuiToAuis } = loadAuiToCuiDictionaries();
  assert.equal(auiToCui.size, 142841, "loadAuiToCuiDictionaries() must load 142,841 mappings");

  for (const [aui, cui] of auiToCui.entries()) {
    assert.match(aui, /^\d+$/, `Invalid AUI key: ${aui}`);
    assert.match(cui, /^\d+$/, `Invalid CUI value: ${cui}`);
  }

  assert.equal(KNOWN_COLLISION_IDENTIFIERS.length, 17);
  for (const spec of EXPECTED_17_COLLISION_MAPPINGS) {
    assert.ok(
      (KNOWN_COLLISION_IDENTIFIERS as readonly string[]).includes(spec.id),
      `${spec.id} must exist in KNOWN_COLLISION_IDENTIFIERS`,
    );
    assert.equal(
      auiToCui.get(spec.id),
      spec.asAuiToCui,
      `Forward AUI->CUI mismatch for collision ${spec.id}`,
    );
    const revAuis = cuiToAuis.get(spec.id) ?? [];
    for (const reqAui of spec.requiredCuiAuis) {
      assert.ok(
        revAuis.includes(reqAui),
        `Reverse CUI->AUI for collision ${spec.id} missing ${reqAui} (got [${revAuis.join(", ")}])`,
      );
      assert.equal(
        auiToCui.get(reqAui),
        spec.id,
        `Forward AUI->CUI for ${reqAui} must point back to ${spec.id}`,
      );
    }
  }

  // Specific check for Nelkarmi CUI 2756711
  const nelkarmiAuis = [...(cuiToAuis.get("2756711") ?? [])].sort();
  assert.deepEqual(nelkarmiAuis, ["13094787", "13094788", "13094789"]);
  assert.equal(auiToCui.get("13094787"), "2756711");
  assert.equal(auiToCui.get("13094788"), "2756711");
  assert.equal(auiToCui.get("13094789"), "2756711");
  assert.equal(auiToCui.get("13094769"), "2756696"); // neladalkib IN
  assert.equal(auiToCui.get("2756711"), "746606"); // nilotinib SCD legacy AUI
  assert.equal(auiToCui.get("12250451"), "2592"); // new Dec 2026 clofazimine IN
  assert.equal(auiToCui.get("12336303"), "197521"); // new Dec 2026 clofazimine SCD

  // Retained legacy mappings & re-minted CUI coexistence
  assert.equal(auiToCui.get("13064450"), "2747295"); // retained Aug AUI
  assert.equal(auiToCui.get("13078500"), "2747295"); // Dec re-minted AUI
  assert.equal(auiToCui.get("13064472"), "2747312");
  assert.equal(auiToCui.get("13078482"), "2747312");
  assert.equal(auiToCui.get("10785164"), "2107320");
  assert.equal(auiToCui.get("12324237"), "198085");

  console.log("  ✓ All 142,841 mappings, 17 collisions, Nelkarmi's 3 AUIs, new Dec AUIs & legacy AUIs verified.");

  // ---------------------------------------------------------------------------
  // Suite 2: Cross-Verify Against Dec 7, 2026 RXNCONSO.RRF (when present on disk)
  // ---------------------------------------------------------------------------
  console.log("\n[2/5] Cross-checking all 141,787 Dec RXNORM AUIs & zero conflicts against RXNCONSO.RRF...");
  const rrfDir = resolveRxNormRrfDir();
  const consoPath = path.join(rrfDir, "RXNCONSO.RRF");
  if (fs.existsSync(consoPath)) {
    const consoParsed = parseRxNormConsoFile(consoPath);
    assert.equal(consoParsed.activeScdsByCui.size, 12140);
    assert.equal(consoParsed.activeSbdsByCui.size, 8125);
    assert.equal(consoParsed.activeInsByCui.size, 5904);

    let decActiveCount = 0;
    const decActiveAuis = new Set<string>();
    const rl = readline.createInterface({
      input: fs.createReadStream(consoPath, { encoding: "utf-8" }),
      crlfDelay: Infinity,
    });
    for await (const line of rl) {
      if (!line) continue;
      const p = line.split("|");
      const cui = p[0]?.trim();
      const aui = p[7]?.trim();
      const sab = p[11]?.trim();
      const sup = p[16]?.trim();
      if (sab !== "RXNORM" || sup !== "N" || !cui || !aui) continue;
      decActiveCount++;
      decActiveAuis.add(aui);
      assert.equal(
        auiToCui.get(aui),
        cui,
        `Active Dec RXNORM AUI ${aui} conflict/missing (expected ${cui}, got ${auiToCui.get(aui)})`,
      );
    }

    assert.equal(decActiveCount, 141787);
    assert.equal(decActiveAuis.size, 141787);
    let retainedLegacyCount = 0;
    for (const aui of auiToCui.keys()) {
      if (!decActiveAuis.has(aui)) retainedLegacyCount++;
    }
    assert.equal(retainedLegacyCount, 1054);
    console.log(
      `  ✓ Verified ${decActiveAuis.size.toLocaleString()} Dec 2026 active AUIs + ${retainedLegacyCount.toLocaleString()} retained legacy AUIs = ${auiToCui.size.toLocaleString()} (0 conflicts).`,
    );
  } else {
    console.warn(`  ⚠ Dec 2026 RXNCONSO.RRF cross-check skipped (${consoPath} not on disk).`);
  }

  // ---------------------------------------------------------------------------
  // Suite 3: stageRxNormMigration.loadAuiToCuiMapping() Env & Conflict Checks
  // ---------------------------------------------------------------------------
  console.log("\n[3/5] Verifying stageRxNormMigration RXNORM_RRF_DIR resolution, legacy retention & conflict rejection...");
  const prevRrfEnv = process.env.RXNORM_RRF_DIR;
  const tmpConflictDir = fs.mkdtempSync(path.join(os.tmpdir(), "egise-mig-conflict-"));
  try {
    process.env.RXNORM_RRF_DIR = rrfDir;
    const fullLoad = await loadAuiToCuiMapping();
    assert.equal(fullLoad.ambiguities.length, 0);
    assert.equal(fullLoad.auiToCui.size, 142841);

    // Fallback when RXNORM_RRF_DIR points to non-existent folder
    process.env.RXNORM_RRF_DIR = path.join(tmpConflictDir, "nonexistent");
    const fallbackLoad = await loadAuiToCuiMapping();
    assert.equal(fallbackLoad.ambiguities.length, 0);
    assert.equal(fallbackLoad.auiToCui.size, 142841);

    // Synthetic conflict check: conflicting RXNCONSO entry for AUI 13094787 must be rejected, not overwritten
    fs.writeFileSync(
      path.join(tmpConflictDir, "RXNCONSO.RRF"),
      "9999999|ENG||||||13094787||13094787||RXNORM|SBD|9999999|Conflicting Concept||N|4096|\n",
      "utf-8",
    );
    process.env.RXNORM_RRF_DIR = tmpConflictDir;
    const conflictLoad = await loadAuiToCuiMapping();
    assert.ok(
      conflictLoad.ambiguities.some(
        (a) =>
          a.rxaui === "13094787" &&
          a.conflictingCuis.includes("2756711") &&
          a.conflictingCuis.includes("9999999"),
      ),
      "Conflicting RRF entry must be flagged in ambiguities rather than silently overwriting",
    );
    assert.equal(
      conflictLoad.auiToCui.get("13094787"),
      undefined,
      "Conflicting AUI must be evicted from active migration map",
    );
    console.log("  ✓ stageRxNormMigration mapping loader verified across Dec RRF, JSON fallback & conflict rejection.");
  } finally {
    if (prevRrfEnv === undefined) {
      delete process.env.RXNORM_RRF_DIR;
    } else {
      process.env.RXNORM_RRF_DIR = prevRrfEnv;
    }
    fs.rmSync(tmpConflictDir, { recursive: true, force: true });
  }

  // ---------------------------------------------------------------------------
  // Suite 4: Resolution Service Using REAL aui_to_cui.json (Stage 0 & Stage 3)
  // ---------------------------------------------------------------------------
  console.log("\n[4/5] Testing rxNormResolutionService with real aui_to_cui.json on new Dec 2026 & legacy AUIs...");
  assert.ok(DEFAULT_RXNORM_RRF_DIR.length > 0);
  clearRxNormResolutionCache();

  const stage0RealMapStore = createMockStoreAdapter({
    stage: "stage0_legacy_rxaui",
    drugs: [
      { _id: "d-nilot", rxNormCui: "2756711", displayName: "nilotinib 200 MG Oral Capsule", isActive: true },
      { _id: "d-nelk-parent", rxNormCui: "13094785", displayName: "neladalkib 50 MG Oral Tablet", brandNames: ["Nelkarmi"], brandProducts: [{ brandName: "Nelkarmi", normalizedBrandName: "nelkarmi", sbdRxNormCui: "2756711", sbdRxAui: "13094787", displayName: "neladalkib 50 MG Oral Tablet [Nelkarmi]" }], isActive: true },
      { _id: "d-clof", rxNormCui: "12336303", displayName: "clofazimine 50 MG Oral Capsule", isActive: true },
      { _id: "d-legacy", rxNormCui: "13064450", displayName: "120 ACTUAT beclomethasone dipropionate / formoterol / glycopyrrolate Inhaler", isActive: true },
    ],
    mappings: [
      { drugRxNormCui: "2756711", ingredientRxNormCui: "2756708", ingredientName: "nilotinib", mappingMethod: "unique_ingredient_containment", isActive: true },
      { drugRxNormCui: "13094787", ingredientRxNormCui: "13094769", ingredientName: "neladalkib", drugName: "neladalkib 50 MG Oral Tablet [Nelkarmi]", mappingMethod: "rxnorm_relationship", isActive: true },
      { drugRxNormCui: "12336303", ingredientRxNormCui: "12250451", ingredientName: "clofazimine", mappingMethod: "unique_ingredient_containment", isActive: true },
      { drugRxNormCui: "13064450", ingredientRxNormCui: "12250500", ingredientName: "glycopyrrolate", mappingMethod: "rxnorm_relationship", isActive: true },
    ],
    ingredients: [
      { rxNormCui: "13094769", ingredientName: "neladalkib", normalizedName: "neladalkib", isActive: true },
      { rxNormCui: "12250451", ingredientName: "clofazimine", normalizedName: "clofazimine", isActive: true },
    ],
  });

  // Note: NO auiToCuiOverride passed — uses updated backend/data/aui_to_cui.json!
  const decRealRes = await resolveDrugIdentifiersBatch(
    [
      { identifier: "2756711", namespace: "rxcui", source: "rxnorm_cui_explicit" },
      { identifier: "2756711", namespace: "rxaui", source: "rxnorm_aui_explicit" },
      { identifier: "2756711", namespace: "unknown", source: "api_request" },
      { identifier: "197521", namespace: "rxcui", source: "rxnorm_cui_explicit" },
      { identifier: "12336303", namespace: "rxaui", source: "rxnorm_aui_explicit" },
      { identifier: "2747295", namespace: "rxcui", source: "rxnorm_cui_explicit" },
      { identifier: "13064450", namespace: "rxaui", source: "rxnorm_aui_explicit" },
    ],
    { storeOverride: stage0RealMapStore },
  );

  // Nelkarmi explicit rxcui -> resolves via real cuiToAuis 2756711->13094787 & 13094769->2756696!
  assert.equal(decRealRes.entries[0].status, "resolved");
  assert.equal(decRealRes.entries[0].canonicalDrugRxNormCui, "2756711");
  assert.equal(decRealRes.entries[0].ingredients[0].rxNormCui, "2756696");
  assert.equal(decRealRes.entries[0].ingredients[0].canonicalResolved, true);

  // Nilotinib explicit rxaui -> resolves cleanly
  assert.equal(decRealRes.entries[1].status, "resolved");
  assert.equal(decRealRes.entries[1].canonicalDrugRxNormCui, "746606");
  assert.equal(decRealRes.entries[1].ingredients[0].rxNormCui, "662281");

  // Unknown 2756711 -> collision detected
  assert.equal(decRealRes.entries[2].status, "ambiguous_namespace_collision");

  // New Dec 2026 clofazimine 197521 / AUI 12336303 / IN AUI 12250451
  assert.equal(decRealRes.entries[3].status, "resolved");
  assert.equal(decRealRes.entries[3].canonicalDrugRxNormCui, "197521");
  assert.equal(decRealRes.entries[3].ingredients[0].rxNormCui, "2592");
  assert.equal(decRealRes.entries[3].ingredients[0].canonicalResolved, true);
  assert.equal(decRealRes.entries[4].status, "resolved");
  assert.equal(decRealRes.entries[4].ingredients[0].rxNormCui, "2592");

  // Retained legacy AUI 13064450 still translates to CUI 2747295 cleanly in both directions
  assert.equal(decRealRes.entries[5].status, "resolved");
  assert.equal(decRealRes.entries[5].legacyDrugRxAui, "13064450");
  assert.equal(decRealRes.entries[6].status, "resolved");
  assert.equal(decRealRes.entries[6].canonicalDrugRxNormCui, "2747295");

  // Direct ingredient lookup on newly added Dec 2026 IN AUI 13094769 (neladalkib) & 12250451 (clofazimine)
  const neladalkibIng = await resolveCanonicalIngredientIdentifier(
    { identifier: "13094769", namespace: "rxaui", source: "rxnorm_aui_explicit" },
    { storeOverride: stage0RealMapStore },
  );
  assert.equal(neladalkibIng.status, "resolved");
  assert.equal(neladalkibIng.canonicalIngredientRxNormCui, "2756696");

  const clofIng = await resolveCanonicalIngredientIdentifier(
    { identifier: "2592", namespace: "rxcui", source: "rxnorm_cui_explicit" },
    { storeOverride: stage0RealMapStore },
  );
  assert.equal(clofIng.status, "resolved");
  assert.equal(clofIng.canonicalIngredientRxNormCui, "2592");
  assert.equal(clofIng.legacyIngredientRxAui, "12250451");

  console.log("  ✓ Real aui_to_cui.json resolves new Dec 2026 AUIs/CUIs and retained legacy AUIs end-to-end.");

  // ---------------------------------------------------------------------------
  // Suite 5: Read-Only Live Stage 0 MongoDB Legacy & Re-minted AUI Compatibility
  // ---------------------------------------------------------------------------
  console.log("\n[5/5] Verifying live Stage 0 MongoDB read-only legacy & re-minted AUI compatibility...");
  await connectToDatabase();
  clearRxNormResolutionCache();

  const liveCompat = await resolveDrugIdentifiersBatch([
    { identifier: "10785164", namespace: "rxaui", source: "rxnorm_aui_explicit" }, // retired in Dec
    { identifier: "2107320", namespace: "rxcui", source: "rxnorm_cui_explicit" },
    { identifier: "13064450", namespace: "rxaui", source: "rxnorm_aui_explicit" }, // re-minted in Dec
    { identifier: "2747295", namespace: "rxcui", source: "rxnorm_cui_explicit" }, // canonical CUI for 13064450
  ]);

  assert.equal(liveCompat.databaseStage, "stage0_legacy_rxaui");
  assert.equal(liveCompat.entries[0].status, "resolved");
  assert.equal(liveCompat.entries[0].canonicalDrugRxNormCui, "2107320");
  assert.equal(liveCompat.entries[1].status, "resolved");
  assert.equal(liveCompat.entries[1].legacyDrugRxAui, "10785164");
  assert.equal(liveCompat.entries[2].status, "resolved");
  assert.equal(liveCompat.entries[2].canonicalDrugRxNormCui, "2747295");
  assert.equal(liveCompat.entries[3].status, "resolved");
  assert.equal(liveCompat.entries[3].legacyDrugRxAui, "13064450");

  console.log("  ✓ Live Stage 0 MongoDB legacy & re-minted AUI lookups preserved 100%.");
  console.log("\n=== All 5 Task 3B December 2026 RxNorm Mapping Suites Passed ===");
}

runDec2026MappingTests()
  .catch((error) => {
    console.error("Task 3B Verification Suite failed:", error);
    process.exitCode = 1;
  })
  .finally(async () => {
    if (mongoose.connection.readyState !== 0) {
      await mongoose.disconnect();
    }
  });
