# EGISE Phase 27 — Production Database Cutover Assessment

**Date:** December 19, 2026  
**Project:** `D:\WEB App\drug-interaction-platform`  
**Database:** MongoDB Atlas `drug_interaction_platform`  
**Reference Runbook:** [PHASE_2C_CUTOVER_ROLLBACK_RUNBOOK.md](./PHASE_2C_CUTOVER_ROLLBACK_RUNBOOK.md) (v2.7)  
**Mode:** Strictly **READ-ONLY** assessment. Zero MongoDB writes, zero collection renames, zero index changes, zero deployments, zero Git operations.

---

## 1. Executive Verdict: `READY FOR SEPARATE CUTOVER AUTHORIZATION` (Gated on `G-15` & `G-1`/`G-2`)

**All policy, backup, and technical gates are now CLOSED (`Option A`, `G-6`, `G-10` approved).**  
**NO production cutover has been executed.** Execution awaits separate explicit authorization for: (1) release packaging (`G-15`: selective commit/push excluding stray root `package-lock.json`) and (2) the maintenance window (`G-1`/`G-2`: traffic quiescence, 10 collection renames, Render env updates, deploy/restart, and post-rotation validation).

### Approved Phase 27 Decisions (Recorded December 19, 2026)
1. **Option A approved:** Promote `drugclassifications_staging` (`21,103` docs, `5` idx) → `drugclassifications` (`0` docs, `5` idx) as the 5th promotion pair and switch `DRUG_CLASSIFICATIONS_COLLECTION=drugclassifications` after rename.
2. **Retired RxNorm lifecycle (`G-10` CLOSED):** Keep all retired August 2026 concepts and bridge records `isActive: true` (`70` SCDs, `44` INs, `143` SCD bridge rows, `87` SBD bridge rows).
3. **External USB backup:** **NOT required.**
4. **Backup retention:** Retain the verified complete backup at `E:\EGISE Project Backup` (`20261219_154814`, `49` files, `14.52 MB`, `16/16` live collections).
5. **Single-SSD risk (`G-6` CLOSED):** User explicitly accepts the risk that `C:`, `D:`, and `E:` share physical SSD `Disk 0`.
6. **Cost policy:** Zero paid services, storage vaults, or subscriptions.

### Key Verified Highlights
- **16/16 backup archives verified (`DRIFT = []`)** in `E:\EGISE Project Backup` (`20261219_154814`, `480,833` docs, `14.49 MB` compressed / `14.52 MB` total, `mongodb-ejson-relaxed` serialization).
- **5/5 deep index parity (`DEEP_INDEX_MATCH = true`)** across keys, `unique`, `sparse`, and text-index `weights`.
- **0 `*_prev_prod` collisions** and **0 active write operations** (`db.currentOp()` succeeded read-only).
- **0 automated `renameCollection` scripts** exist in `backend/src/scripts/` — renames must be executed deliberately and sequentially with `dropTarget: false`.
- **Backend compatibility verified:** zero runtime `*_staging` references outside [drugClassification.ts](../backend/src/models/drugClassification.ts), and `DRUG_CLASSIFICATIONS_COLLECTION=drugclassifications` cleanly switches classification reads to production.

---

## 2. Backup Verification (`E:\EGISE Project Backup`, `20261219_154814`)

- **Manifest:** `backup_manifest_complete_20261219_154814.json` (`schemaVersion: "2.1"`, `scope: "complete_live_readonly"`, `database: "drug_interaction_platform"`, `serialization: "mongodb-ejson-relaxed"`, `createdAt: "2026-12-19T15:49:22.107Z"`, `16` collections, `480,833` total docs, `14.49 MB` compressed).
- **Independent re-verification result:** **`16/16` PASS**, **`DRIFT = []`** (every SHA-256 matched both `.sha256` sidecar and manifest; every `.ndjson.gz` decompressed with valid JSON lines; every `.indexes.json` index-name list and doc count matched live Atlas).

| Collection | Role | Backup Docs | Live Atlas Docs | Indexes | SHA-256 | Drift |
|---|---|---:|---:|---:|---|---|
| `drugs` | production | `12,059` | `12,059` | `9` | `MATCH` | `0` |
| `rxnormingredients` | production | `5,839` | `5,839` | `6` | `MATCH` | `0` |
| `rxnormdrugingredients` | production | `24,137` | `24,137` | `9` | `MATCH` | `0` |
| `dailymedevidence` | production | `174` | `174` | `2` | `MATCH` | `0` |
| `drugclassifications` | production | `0` | `0` | `5` | `MATCH` | `0` |
| `drugs_staging` | staging | `12,210` | `12,210` | `9` | `MATCH` | `0` |
| `rxnormingredients_staging` | staging | `5,948` | `5,948` | `6` | `MATCH` | `0` |
| `rxnormdrugingredients_staging` | staging | `27,520` | `27,520` | `9` | `MATCH` | `0` |
| `dailymedevidence_staging` | staging | `174` | `174` | `2` | `MATCH` | `0` |
| `drugclassifications_staging` | staging | `21,103` | `21,103` | `5` | `MATCH` | `0` |
| `ddinterinteractions` | shared | `159,645` | `159,645` | `9` | `MATCH` | `0` |
| `drugpairsummaries` | shared | `211,990` | `211,990` | `2` | `MATCH` | `0` |
| `clinicalinteractionexplanations` | shared | `1` | `1` | `2` | `MATCH` | `0` |
| `druginteractions` | shared | `5` | `5` | `1` | `MATCH` | `0` |
| `users` | shared | `15` | `15` | `2` | `MATCH` | `0` |
| `interactionhistories` | shared | `13` | `13` | `4` | `MATCH` | `0` |

> **Pre-existing backup preserved:** All `8` Atlas `*_backup_20261219_073741` collections and all `37` files in `backend/backups/cold_storage/` remain intact.  
> **Note on restore format:** `20261219_154814` uses `mongodb-ejson-relaxed`; use `EJSON.parse(line, { relaxed: true })` when restoring so `ObjectId` fields (`users`, `interactionhistories`) remain typed.  
> **Backup Sufficiency Confirmation (for Rollback & DR):** **CONFIRMED SUFFICIENT.** Re-verified live against Atlas with **`VERIFIED_ARCHIVES=16/16` and `DRIFT=[]`**: all `5` production pre-cutover collections (`drugs=12,059`, `rxnormingredients=5,839`, `rxnormdrugingredients=24,137`, `dailymedevidence=174`, `drugclassifications=0`), all `5` staging target collections (incl. `drugclassifications_staging=21,103`), and all `6` shared collections (incl. `users=15`, `interactionhistories=13`) are captured with verified SHA-256 checksums, gzip integrity, and exact index metadata. Layered fast rollback also retains all `5` `*_prev_prod` collections in-cluster during/after cutover. Per decisions #3–#5, no USB copy is required and shared `Disk 0` risk is accepted.

---

## 3. Production vs Staging Parity & Data Quality (5 Promotion Pairs)

- **Atlas `dbStats`:** `24` collections, `565,241` objects, `214.09 MB` data / `96.05 MB` storage / `117.73 MB` indexes.
- **`*_prev_prod` collisions:** `[]` (none exist).
- **Active writes (`currentOp`):** `0`.

| Promotion Pair (Active ← Staging) | Production Docs (Idx) | Staging Docs (Idx) | Deep Index Match (Keys/Unique/Sparse/Weights) | Data Readiness Assessment |
|---|---:|---:|---|---|
| `drugs` ← `drugs_staging` | `12,059` (`9`) | `12,210` (`9`) | **`true`** | Ready. `12,140` active Dec 2026 SCDs + `70` retained retired SCDs (`isActive=false: 0`); `6,970` branded SCDs / `8,125` SBD links. |
| `rxnormingredients` ← `rxnormingredients_staging` | `5,839` (`6`) | `5,948` (`6`) | **`true`** | Ready. `5,904` active Dec 2026 INs + `44` retained retired INs (`isActive=false: 0`). |
| `rxnormdrugingredients` ← `rxnormdrugingredients_staging` | `24,137` (`9`) | `27,520` (`9`) | **`true`** | Ready. `27,290` active Dec 2026 + `143` retired SCD + `87` retired SBD (`isActive=false: 0`). |
| `dailymedevidence` ← `dailymedevidence_staging` | `174` (`2`) | `174` (`2`) | **`true`** | Ready. Full `174` labels (`18` unique ingredients). Never roll back from `dailymedevidence_staging_backup_20261219_073741` (`164`). |
| `drugclassifications` ← `drugclassifications_staging` | `0` (`5`) | `21,103` (`5`) | **`true`** | Ready. `isActive=false: 0`, `nullIngCui: 0`, `forbiddenSrc: 0` (zero `SNOMEDCT`/`ATC`/`ATCPROD`), `ciRela: 0`. Full backup captured in `20261219_154814`. |

---

## 4. Migration Scripts & Rename Tooling Audit

- **No automated rename script exists:** A full scan of `backend/src/scripts/*.ts` returned **zero** matches for `renameCollection` or `.rename(`. This prevents accidental programmatic cutovers; renames are executed explicitly via `mongosh` or Node.js MongoDB driver with `dropTarget: false`.
- **Stage 3 migration & verification scripts:** `stageRxNormMigration.ts` and `verifyStagingMigration.ts` only target `*_staging` collections (never rename or overwrite production).

---

## 5. Backend Compatibility with Production Collection Names

- **Core models verified:** `DrugModel` → `drugs`, `RxNormIngredientModel` → `rxnormingredients`, `RxNormDrugIngredientModel` → `rxnormdrugingredients`, `DailyMedEvidenceModel` → `dailymedevidence`, `DrugClassificationModel` → `drugclassifications`, `UserModel` → `users`, `InteractionHistoryModel` → `interactionhistories`.
- **Runtime `*_staging` scan:** Zero runtime references to `*_staging` exist in `frontend/src/` or `backend/src/` (outside `drugClassification.ts` switch and two doc comments in `drugInformationService.ts:829, 933`).
- **`DRUG_CLASSIFICATIONS_COLLECTION` verified (no writes):**
  - Unset / `""` / `"staging"` / `"drugclassifications_staging"` → `"drugclassifications_staging"`
  - `"production"` / `"prod"` / **`"drugclassifications"`** → **`"drugclassifications"`**
  - Any other value → throws explicit configuration error (fail-fast).
- **Stage 3 detection (`detectStage()`):** With Phase 22's `&&` guard in [rxNormResolutionService.ts](../backend/src/services/rxNormResolutionService.ts#L353-L356), the backend transitions to `stage3_canonical_rxcui` only once **all three** collections (`drugs`, `rxnormingredients`, `rxnormdrugingredients`) carry `rxAui`/`drugRxAui` — and the mandatory restart clears `cachedStageState` immediately.
- **Timing caveat:** Set `DRUG_CLASSIFICATIONS_COLLECTION=drugclassifications` **after** renaming `drugclassifications_staging` → `drugclassifications` (or while the backend is suspended during the maintenance window), never before, to avoid briefly serving empty classifications.
- **Existing JWT & history compatibility:** Pre-Phase-22 JWTs lacking `iss`/`aud` claims will require users to sign in again; all `13` `interactionhistories` records are untouched and replay via legacy `rxAui`/disambiguated provenance.

---

## 6. Finalized Maintenance-Window, HTTP 503 & 10-Rename Cutover Sequence

> **Do NOT run during Phase 27.** Multi-collection renames are non-atomic; keep `dropTarget: false` on every command.

### 6a. Maintenance-Window & HTTP `503` Quiescence Procedure
1. **Schedule window:** Low-traffic **15–30 min** window; confirm Render Dashboard access (`backend` Web Service + `frontend` Static Site) and Atlas `mongosh` operator access with `renameCollection` privileges.
2. **Enable write quiescence / `HTTP 503`:**
   - **Important:** `backend/src/server.ts` has **no built-in `503` maintenance middleware**.
   - **Recommended zero-cost method (Render):** Click **Suspend** on the Render `backend` Web Service (`https://egise.onrender.com`) — Render immediately stops the Node process, drains connections, and returns `503 Service Unavailable` to callers with zero code changes and zero paid proxy needed. *(If an upstream proxy is added later, return `HTTP 503` with `Retry-After: 900` and JSON `{"message":"Scheduled maintenance in progress. Please retry shortly."}`.)*
   - Ensure no local scripts, importers, or background jobs are running against `drug_interaction_platform`.
3. **Verify quiescence & zero collisions:**
   ```javascript
   db.currentOp({ "op": { "$in": ["insert", "update", "remove"] }, "secs_running": { "$gt": 0 } }).inprog.length; // expect 0
   db.getCollectionNames().filter((n) => n.endsWith("_prev_prod")); // expect []
   ```
4. **Verify snapshot delta:** Confirm `db.users.countDocuments() === 15` and `db.interactionhistories.countDocuments() === 13` (matching `20261219_154814`). If mutated before the window, take one quick read-only delta backup before proceeding.

### 6b. Exact 10-Rename Production Sequence (`mongosh`, `dropTarget: false`)
1. **Pre-flight & Packaging (Outside Downtime):**
   - Selectively commit & push the `49` modified + `29` intentional untracked files (exclude stray untracked root `package-lock.json` and `backend/backups/`).
   - Confirm Render Dashboard env vars (Section 8) — keep `DRUG_CLASSIFICATIONS_COLLECTION` unset/`drugclassifications_staging` until **after** Step 4j (or while suspended in Step 2).
2. **Execute Sequential Non-Destructive Renames (`4a → 4j`, exact order, `dropTarget: false`):**
   ```javascript
   // Step 4a–4b: drugs (12,059 -> prev_prod; 12,210 -> active)
   db.drugs.renameCollection("drugs_prev_prod", false);
   db.drugs_staging.renameCollection("drugs", false);

   // Step 4c–4d: rxnormingredients (5,839 -> prev_prod; 5,948 -> active)
   db.rxnormingredients.renameCollection("rxnormingredients_prev_prod", false);
   db.rxnormingredients_staging.renameCollection("rxnormingredients", false);

   // Step 4e–4f: rxnormdrugingredients (24,137 -> prev_prod; 27,520 -> active)
   db.rxnormdrugingredients.renameCollection("rxnormdrugingredients_prev_prod", false);
   db.rxnormdrugingredients_staging.renameCollection("rxnormdrugingredients", false);

   // Step 4g–4h: dailymedevidence (174 -> prev_prod; 174 -> active)
   db.dailymedevidence.renameCollection("dailymedevidence_prev_prod", false);
   db.dailymedevidence_staging.renameCollection("dailymedevidence", false);

   // Step 4i–4j: drugclassifications — Option A approved (0 -> prev_prod; 21,103 -> active)
   db.drugclassifications.renameCollection("drugclassifications_prev_prod", false);
   db.drugclassifications_staging.renameCollection("drugclassifications", false);
   ```
3. **Verify Post-Rename Counts & Indexes (Still Suspended):**
   - `drugs = 12,210` (`9` idx), `rxnormingredients = 5,948` (`6` idx), `rxnormdrugingredients = 27,520` (`9` idx), `dailymedevidence = 174` (`2` idx), `drugclassifications = 21,103` (`5` idx).
   - All `5` `*_prev_prod` collections present (`12,059` / `5,839` / `24,137` / `174` / `0`).
4. **Update Render Env & Deploy / Resume Backend + Frontend (Step 4k):**
   - Set **`DRUG_CLASSIFICATIONS_COLLECTION=drugclassifications`** in Render backend env (plus confirm `NODE_VERSION=22`, `NODE_ENV=production`, `CORS_ORIGIN`, `JWT_SECRET` `>=32` chars, `JWT_EXPIRES_IN`, `MONGODB_URI`).
   - **Resume / Deploy** Render backend (`npm install && npm run build`, `npm start`) so `detectStage()` clears cache and boots into `stage3_canonical_rxcui` reading `drugclassifications`.
   - Deploy Render frontend (`npm install && npm run build`, publish `dist`, `VITE_API_BASE_URL` set).
5. **Post-Cutover Live Validation (Before Announcing Reopen):**
   - Run `GET /health` (`200`), brand searches (`Lipitor`, `Advil`, `Gloperba`, `Nelkarmi`), all `17` collision checks, `GET /api/drugs/198211` (`3`+ classifications from production `drugclassifications`), `POST /api/interactions/check` (`simvastatin + amiodarone` → DDInter `Major`, TWOSIDES `1,868`, exact Q1–Q9, strict Q5), auth login/me, history replay (`13` docs), and brief live browser + `375px` mobile drawer spot-check.
6. **Reopen Traffic & Retain `*_prev_prod`:** Announce window complete. Keep all `5` `*_prev_prod` collections and both backups (`20261219_073741`, `20261219_154814`) intact for rollback observation.

---

## 7. Per-Rename Rollback Matrix & Full Rollback Procedure (`dropTarget: false`)

Abort immediately and roll back if any rename fails, any count/index mismatches, any collision/DDInter/TWOSIDES/classification check fails, or HTTP 5xx exceeds `0.5%`. Keep backend suspended (`HTTP 503`), inspect `db.getCollectionNames()`, and execute the reverse commands in strict reverse order (`4j → 4a`):

| Forward Step | Forward Rename | Exact Individual Rollback Command (`dropTarget: false`) | Restored State |
| :---: | :--- | :--- | :--- |
| **4j** | `drugclassifications_staging` → `drugclassifications` | `db.drugclassifications.renameCollection("drugclassifications_staging", false);` | Moves Dec 2026 classifications back to staging (`21,103`). |
| **4i** | `drugclassifications` → `drugclassifications_prev_prod` | `db.drugclassifications_prev_prod.renameCollection("drugclassifications", false);` | Restores empty prod target (`0` docs, `5` idx). |
| **4h** | `dailymedevidence_staging` → `dailymedevidence` | `db.dailymedevidence.renameCollection("dailymedevidence_staging", false);` | Moves Stage 3 DailyMed back to staging (`174`). |
| **4g** | `dailymedevidence` → `dailymedevidence_prev_prod` | `db.dailymedevidence_prev_prod.renameCollection("dailymedevidence", false);` | Restores Stage 0 DailyMed (`174`). |
| **4f** | `rxnormdrugingredients_staging` → `rxnormdrugingredients` | `db.rxnormdrugingredients.renameCollection("rxnormdrugingredients_staging", false);` | Moves Dec 2026 bridges back to staging (`27,520`). |
| **4e** | `rxnormdrugingredients` → `rxnormdrugingredients_prev_prod` | `db.rxnormdrugingredients_prev_prod.renameCollection("rxnormdrugingredients", false);` | Restores Stage 0 bridges (`24,137`). |
| **4d** | `rxnormingredients_staging` → `rxnormingredients` | `db.rxnormingredients.renameCollection("rxnormingredients_staging", false);` | Moves Dec 2026 INs back to staging (`5,948`). |
| **4c** | `rxnormingredients` → `rxnormingredients_prev_prod` | `db.rxnormingredients_prev_prod.renameCollection("rxnormingredients", false);` | Restores Stage 0 INs (`5,839`). |
| **4b** | `drugs_staging` → `drugs` | `db.drugs.renameCollection("drugs_staging", false);` | Moves Dec 2026 SCDs back to staging (`12,210`). |
| **4a** | `drugs` → `drugs_prev_prod` | `db.drugs_prev_prod.renameCollection("drugs", false);` | Restores Stage 0 SCDs (`12,059`). |

**Post-Rollback Finalization:**
1. Set `DRUG_CLASSIFICATIONS_COLLECTION=drugclassifications_staging` in Render backend env (if flipped in Step 4k).
2. **Resume / Restart Render backend** so `detectStage()` clears cache and reverts to `stage0_legacy_rxaui`.
3. Confirm restored Stage 0 counts (`12,059` / `5,839` / `24,137` / `174` / `0`), all `5` `*_staging` collections restored (`12,210` / `5,948` / `27,520` / `174` / `21,103`), and `GET /health` = `200`.
4. **Archival fallback:** If any `*_prev_prod` collection is damaged, restore from `E:\EGISE Project Backup` (`20261219_154814`, `EJSON.parse(line, { relaxed: true })`) or Atlas `*_backup_20261219_073741` (**never** use `dailymedevidence_staging_backup_20261219_073741`, which only has `164` docs).

---

## 8. Finalized Render Environment Variables, Remaining Blockers & Readiness

### Finalized Render Environment-Variable Table (No Secret Values Exposed)

| Service | Variable | Required? | Final Value / Rule | Timing |
| :--- | :--- | :---: | :--- | :--- |
| Backend | `MONGODB_URI` | **Yes** | Atlas `mongodb+srv://...` targeting `drug_interaction_platform` | Already configured |
| Backend | `JWT_SECRET` | **Yes** | Non-placeholder random string, **`>= 32` chars** (fails fast otherwise) | Verify before deploy |
| Backend | `JWT_EXPIRES_IN` | Optional | Default `"7d"` when unset | Already configured |
| Backend | `NODE_ENV` | **Yes** | `production` (auto-enables `trust proxy=1` and closed CORS default) | Set before deploy |
| Backend | `NODE_VERSION` | **Yes (rec.)** | `22` (matches `backend/Dockerfile` & `engines.node >=20.19.0`) | Set before deploy |
| Backend | `CORS_ORIGIN` | **Yes** | Exact HTTPS Render Static Site origin(s), comma-separated, **no trailing slash** | Set before deploy |
| Backend | `DRUG_CLASSIFICATIONS_COLLECTION` | **Yes (Option A)** | **`drugclassifications`** | **Set AFTER Step 4j (while suspended)** |
| Backend | `TRUST_PROXY` | Optional | `1` (automatic when `NODE_ENV=production`) | Only if non-prod proxy |
| Backend | `PORT` | Auto | Injected automatically by Render | Do not hardcode |
| Frontend | `VITE_API_BASE_URL` | **Yes (rec.)** | Exact HTTPS Render backend URL (`https://egise.onrender.com`), **no trailing slash** | Set before frontend build |

### Remaining Blockers & Gate Status

| Gate | Description | Status |
| :---: | :--- | :---: |
| **Option A** | Promote `drugclassifications_staging` (`21,103`) → `drugclassifications` + env switch | **APPROVED (CLOSED)** |
| **G-6** | DR / Backup policy (`E:\EGISE Project Backup` retained; no USB; `Disk 0` risk accepted) | **APPROVED (CLOSED)** |
| **G-10** | Retain retired Aug 2026 concepts & bridge rows as `isActive: true` | **APPROVED (CLOSED)** |
| **Backup** | `20261219_154814` (`16/16` SHA-256 + gzip + index parity, `DRIFT=[]`) | **VERIFIED (CLOSED)** |
| **Index Parity** | Deep index parity across all `5/5` promotion pairs (`31` indexes total) | **VERIFIED (CLOSED)** |
| **G-15** | Release packaging (`49` modified + `29` intentional untracked files uncommitted; exclude stray root `package-lock.json` and `backend/backups/`) | **OPEN BLOCKER** |
| **G-1 / G-2** | Separate explicit authorization for maintenance window, Render Suspend (`503`), `10` renames, env updates, and deploys/restarts | **OPEN BLOCKER** |

### Key Risks & Notes
- **Non-atomic multi-collection renames:** Mitigated via Render Suspend (`HTTP 503`), `currentOp = 0`, `dropTarget: false`, and Section 7 per-rename rollback matrix.
- **Pre-Phase-22 JWT invalidation:** Existing tokens without `iss`/`aud` claims will require users to sign in again after backend deploy.
- **Minor non-functional cleanup note:** Two doc comments in `drugInformationService.ts:829, 933` still say `drugclassifications_staging`; `docs/PHASE_2C_CUTOVER_ROLLBACK_RUNBOOK.md` v2.7 can append the Option A 5th-pair snippet during release commit if desired.
- **Deferred post-cutover roadmap:** DailyMed expansion beyond `18` ingredients, DDInter `100%` null RxNorm CUIs, alternate Nelkarmi term AUIs `13094788`/`13094789` (`404`; primary `13094787=200`), and P2/P3 backlog.

---

## 9. Final Preparation Verdict & Immutability Confirmation

- **Verdict:** **`READY FOR SEPARATE CUTOVER AUTHORIZATION`** — zero technical, parity, backup, or policy blockers remain. Only `G-15` (selective Git release commit/push) and `G-1`/`G-2` (separate authorization to execute the maintenance window, `10` renames, Render env updates, and deploys) remain open.
- **Immutability:** Read-only preparation only. Zero MongoDB writes, deletes, index changes, or collection renames; zero deployments or restarts; zero Git staging/commits/pushes; `E:\EGISE Project Backup` (`49` files) and `backend/backups/cold_storage` (`37` files) untouched; only `docs/phase27_cutover_assessment.md` updated.
