# Phase 27D-2: DDInter Database Query Optimization — Migration & Rollback Plan

**Date:** December 20, 2026  
**Project:** `D:\WEB App\drug-interaction-platform`  
**Status:** **Plan Prepared & Isolated Testing Only — Production Migration NOT Authorized**

---

## 1. Objective

Eliminate unindexed case-insensitive `$regex` full-index / full-collection scans on `ddinterinteractions` (`159,645` active records) by introducing normalized drug-name fields computed with the existing `normalizeRxNormName()` helper, adding targeted compound indexes, eliminating dead `firstDrugRxNormCui`/`secondDrugRxNormCui` `$or` branches when unpopulated, and replacing N+1 `.exists()` regex scans with a cached normalized active-name set — while preserving **100%** of interaction records, severities, bidirectional matching, and backward compatibility with unmigrated databases.

---

## 2. Complete Read-Only Audit of Live `ddinterinteractions` (`159,645` Records)

Audited via streaming cursor (`secondaryPreferred`, zero writes, `11,002 ms`):

| Metric | Observed Value | Implication |
| :--- | ---: | :--- |
| Total records / Active / Inactive | `159,645` / `159,645` / `0` | All records active (`source: DDInter \| 2.0`) |
| Severity distribution | `Moderate: 95,946` · `Major: 26,677` · `Minor: 6,793` · `Unknown: 30,229` | Sum = `159,645` (exact baseline) |
| `firstDrugRxNormCui` / `secondDrugRxNormCui` non-null | **`0` / `0`** | All CUI `$or` branches are dead weight today |
| `drugANormalized` / `drugBNormalized` present | **`0` / `0`** | Not yet migrated |
| Empty normalized names / Self-pairs | `0` / `0` | Safe for exact equality indexing |
| Canonical ordering (`drugANormalized <= drugBNormalized`) | `80,535` ordered · **`79,110` unordered** | **Must query both `(A, B)` and `(B, A)`** |
| Distinct raw names vs distinct normalized names | **`1,944` vs `1,944`** (`26,288` UTF-8 bytes) | **0 raw-name normalization collisions**; full active set fits in **`25.7 KB` RAM** |
| Non-ASCII names / Multi-space or untrimmed names | `0` / `0` | Exact parity with `buildExactNormalizedRegexPattern()` |
| Duplicate normalized unordered pairs / Severity conflicts | **`0` / `0`** | Exact 1-to-1 pair equivalence |
| Multi-`ddinterId` sharing same normalized name | `1` (`"\"Sodium phosphate"` → `DDInter1691`, `DDInter1692`) | Pre-existing CSV-quote artifact; **not** introduced by `normalizeRxNormName()`; **preserve untouched** |
| `distinct("drugA")` + `distinct("drugB")` duration | `393 ms` (`1,770` A / `1,863` B) | Low-cost once-per-cache-window name-set load |

---

## 3. Schema, Field & Index Design

### New Optional Fields on `ddinterinteractions`
Computed strictly with existing `normalizeRxNormName()` (`value.normalize("NFKC").trim().toLowerCase().replace(/\s+/g, " ")`):
- `drugANormalized?: string` (`trim: true, lowercase: true`)
- `drugBNormalized?: string` (`trim: true, lowercase: true`)

*Optional in the Mongoose schema so existing unmigrated deployments and test fixtures remain fully valid.*

### Exact New Compound Index Specifications
| Index Name | Keys | Options | Query Served |
| :--- | :--- | :--- | :--- |
| `isActive_1_drugANormalized_1_drugBNormalized_1` | `{ isActive: 1, drugANormalized: 1, drugBNormalized: 1 }` | non-unique | Bidirectional pair equality `(normA, normB)` and `(normB, normA)`, plus `drugANormalized` prefix scans |
| `isActive_1_drugBNormalized_1` | `{ isActive: 1, drugBNormalized: 1 }` | non-unique | Reverse-orientation coverage / existence checks |

*All 9 existing indexes (`_id_`, `ddinterIdA_1`, `drugA_1`, `ddinterIdB_1`, `drugB_1`, `firstDrugRxNormCui_1`, `secondDrugRxNormCui_1`, `isActive_1`, `ddinterIdA_1_ddinterIdB_1`) are **retained** for zero-risk rollback and future CUI enrichment.*

---

## 4. Affected Files & Collections

### Files Modified / Added in Phase 27D-2 (Code & Isolated Tests Only)
- **Modified:**
  - `backend/src/models/ddinterInteraction.ts` — add optional `drugANormalized`, `drugBNormalized`, and the 2 new indexes.
  - `backend/src/scripts/importDDInter.ts` — populate `drugANormalized` and `drugBNormalized` on future imports.
  - `backend/src/routes/interactionRoutes.ts` — capability-aware dual-mode `fetchBatchedDDInterInteractions()`, dead CUI `$or` branch gating (enabled only when `hasPopulatedCuis === true`), cached active normalized drug-name `Set<string>` for Step 6b (`unverifiedIngredients`), bounded chunk concurrency, and `clearDDInterQueryCache()`.
- **Added:**
  - `backend/src/scripts/migrateDDInterNormalizedFields.ts` — dry-run-by-default batched idempotent backfill, index creator, post-migration verifier, and `--rollback` mode with explicit production safety gates.
  - `backend/src/scripts/testDDInterQueryOptimization.ts` — unit, equivalence, fallback, migration, rollback, and isolated MongoDB 8 benchmark suite.
  - `docs/phase27d2_ddinter_migration_plan.md` — this plan.

### Collections Affected (Future Authorized Production Step Only)
- **`ddinterinteractions` only** (`159,645` documents; `$set` of 2 additive fields + 2 additive indexes; `0` deletions, `0` modifications to `drugA`, `drugB`, `ddinterIdA`, `ddinterIdB`, `level`, `sourceName`, `sourceVersion`, or `isActive`).
- All other collections (`drugs`, `rxnormingredients`, `rxnormdrugingredients`, `dailymedevidence`, `drugclassifications*`, `drugpairsummaries`, `clinicalinteractionexplanations`, `users`, `interactionhistories`) are **untouched**.

### Protected Files Untouched
- `backend/src/services/evidenceCategoryEngine.ts` — **not modified**
- `backend/src/services/interactionExplanationService.ts` — **not modified**

---

## 5. Production Migration Sequence (DO NOT EXECUTE UNTIL SEPARATELY AUTHORIZED)

1. **Pre-migration backup check:** Confirm `E:\EGISE Project Backup\ddinterinteractions_backup_20261219_154814.ndjson.gz` (`159,645` docs, SHA-256 verified) exists and is intact.
2. **Dry-run against production (read-only):**
   ```powershell
   cd "D:\WEB App\drug-interaction-platform\backend"
   npx tsx src/scripts/migrateDDInterNormalizedFields.ts
   ```
   Confirm `total=159,645`, `toUpdate=159,645`, `rawNameCollisions=0`, `pairCollisions=0`, `severityConflicts=0`.
3. **Authorized backfill + index creation:**
   ```powershell
   $env:RUN_PRODUCTION_MIGRATION = "true"
   npx tsx src/scripts/migrateDDInterNormalizedFields.ts --apply --confirm-production
   ```
   - Updates in batches of `1,000` via `bulkWrite` (`ordered: false`, `$set` only).
   - Creates `isActive_1_drugANormalized_1_drugBNormalized_1` and `isActive_1_drugBNormalized_1`.
   - Re-runs verification (`0` missing fields, severity counts unchanged, `explain("executionStats")` confirms `IXSCAN` with no `COLLSCAN`).
4. **Idempotency verification:** Re-run dry-run and confirm `toUpdate=0` and `bothIndexesPresent=true`.
5. **Deploy backend code** containing updated `interactionRoutes.ts` (if deployed before migration, capability detection automatically falls back to regex mode for pairs and still eliminates N+1 `exists()` scans via the cached normalized name set).

---

## 6. Rollback Instructions

### Option A — Instant Code Fallback (Zero DB Changes)
Because `drugA`, `drugB`, all original indexes, and legacy regex fallback remain intact, reverting/rolling back the backend deployment immediately returns to pre-27D-2 behavior with zero data impact.

### Option B — Full Schema & Index Rollback (Additive Fields Only)
```powershell
cd "D:\WEB App\drug-interaction-platform\backend"
# Dry-run preview:
npx tsx src/scripts/migrateDDInterNormalizedFields.ts --rollback
# Execute (only if separately authorized):
$env:RUN_PRODUCTION_MIGRATION = "true"
npx tsx src/scripts/migrateDDInterNormalizedFields.ts --rollback --apply --confirm-production
```
Drops only `isActive_1_drugANormalized_1_drugBNormalized_1` and `isActive_1_drugBNormalized_1` and `$unset`s `drugANormalized` and `drugBNormalized`. Never deletes or alters original fields or records.

### Option C — Archival Restore
Restore from verified `E:\EGISE Project Backup\ddinterinteractions_backup_20261219_154814.ndjson.gz` (`EJSON.parse(line, { relaxed: true })`) with original `.indexes.json`.

---

## 7. Estimated Performance Improvement (Before vs After)

*(Exact isolated MongoDB 8 benchmarks across all `159,645` real records will be recorded after testing below.)*

| Metric | Current Production (Measured) | Projected Post-27D-2 | Expected Speedup |
| :--- | :--- | :--- | :--- |
| DDInter 1-pair lookup | `615 ms` (`319,290` keys) | `~1–5 ms` (`IXSCAN`, `0–2` keys) | **`~120–600×`** |
| DDInter 25-pair chunk | `5,065 ms` (`159,645` docs `COLLSCAN`) | `~5–25 ms` (`IXSCAN` per branch) | **`~200–1,000×`** |
| `N=20` single-ingredient (`190` pairs, `8` chunks) | `~40.5 s` est. Atlas DB time | `~40–150 ms` | **`~270–1,000×`** |
| `20` combo meds (`~1,225` pairs) | `~4.1 min` est. Atlas DB time | `~250–800 ms` | **`~300–1,000×`** |
| Step 6b `unverifiedIngredients` (`U` misses) | `489–550 ms × U` (`319,290` keys/miss) | **`< 1 ms`** (cached `25.7 KB` `Set<string>`) | **`> 500×`** |

> **Scope Reminder:** Phase 27D-2 removes the **DDInter DB bottleneck** (Rank #1 & #3 in Phase 27D-1). The **CPU DailyMed regex segmentation bottleneck** (`25.4 s` desktop / `2–4+ min` Render @ `N=20`, Rank #2) lives in protected files `evidenceCategoryEngine.ts` and `interactionExplanationService.ts` and will be addressed in a separate authorized phase (27D-3).

---

## 8. Isolated MongoDB 8 Verification Results (`aegis-mongo-test`, All `159,645` Records)

Verified by `backend/src/scripts/testDDInterQueryOptimization.ts` (**`8/8 PASS`**, isolated database `drug_interaction_ddinter_test` dropped after test; production Atlas untouched):

- **1-pair `explain`:** `stage=FETCH`, **`docsExamined=1`, `keysExamined=1`** (down from `319,290` keys).
- **25-pair `explain`:** `stage=FETCH`, **`docsExamined=19`, `keysExamined=19`**, `81 ms` (down from `159,645`-doc `COLLSCAN` / `5,065 ms`).
- **Equivalence:** `100%` identical `_id` sets and severities across `N=2, 5, 10, 15, 20`, reversed bidirectional pairs, mixed-case/whitespace, duplicates, self-pairs, and `"\"Sodium phosphate"` edge case.
- **Safety & Rollback:** Dry-run `0` writes; idempotent rerun `toUpdate=0`; half-migrated 1-doc unset triggered automatic regex fallback; dead-CUI branch omitted when `hasPopulatedCuis=false` and preserved when `true`; `--rollback --apply` restored exact `159,645` docs & `9` original indexes.

| Scenario | Pairs | Hits | Before (Legacy Regex) | After (Indexed Equality) | Speedup |
| :--- | ---: | ---: | ---: | ---: | ---: |
| `N=2` | `1` | `1` | `674.1 ms` | **`11.9 ms`** | **`56.6×`** |
| `N=5` | `10` | `7` | `3,463.9 ms` | **`242.6 ms`** *(cold plan)* | **`14.3×`** |
| `N=10` | `45` | `26` | `8,515.3 ms` | **`175.7 ms`** | **`48.5×`** |
| `N=15` | `105` | `63` | `20,223.7 ms` | **`261.0 ms`** | **`77.5×`** |
| `N=20` | `190` | `116` | **`38,400.3 ms`** | **`54.9 ms`** | **`699.5×`** |
| Combo (`23 + 22` ing.) | `506` | `274` | *Not run (est. `~106 s`)* | **`105.1 ms`** | **`~1,000×` est.** |
| Unverified name check (`21` names) | — | `1,944` set | `~489–550 ms`/miss | **`97.1 ms` cold load / `0.157 ms` lookup** | **`> 3,000×` warm** |
