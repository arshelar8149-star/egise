# AEGIS / EGISE Phase 2C Cutover & Rollback Runbook

**Document Version:** 2.7 (December 2026 Phase 16–26 Release Preparation Update)  
**Date:** December 19, 2026  
**Status:** CONDITIONAL GO — **NOT AUTHORIZED FOR EXECUTION** (NO PRODUCTION CUTOVER PERFORMED)  
**Scope:** Canonical RxNorm CUI + December 7, 2026 Migration Cutover for `drugs`, `rxnormingredients`, `rxnormdrugingredients`, `dailymedevidence` (plus `interactionhistories` & `ddinterinteractions` compatibility).

---

## 1. Executive Summary & Critical Anti-Hallucination Boundaries

This runbook defines the authoritative, step-by-step operational procedure for transitioning the production database (`drug_interaction_platform`) from Stage 0 legacy RxAUI identifiers to Stage 3 canonical RxNorm CUIs enriched with the December 7, 2026 RxNorm release.

> [!CAUTION]
> **CURRENT PRODUCTION CUTOVER DECISION: CONDITIONAL GO (BLOCKED — NOT AUTHORIZED)**  
> Technical staging enrichment (Phases 3–8), local live backup (`20261219_073741`, `8/8` SHA-256 re-verified), isolated real-data restore verification (`aegis-mongo-test`), Phase 10 isolated Stage 3 runtime HTTP testing (**34/34**), backend build/regression suites (**15/15** Phase 10 + **9/9** Phase 13), frontend build/automated suites (**3/3** + `testProductionValidation.ts` **4/4**), and Phase 13.1 manual visual browser testing (**7/7 PASS** incl. `Navbar.tsx` mobile drawer fix re-test) have **PASSED**. Production cutover has **NOT** been executed and remains **blocked** pending:
> 1. **Separate explicit authorization** for the production maintenance window, final snapshot decision, 8-step collection rotation, and Render restarts/deployments (`G-1`, `G-2`).
> 2. **Release packaging / deployment source decision** (`G-15`): `49` modified + `30` untracked files (`29` intentional + stray untracked root `package-lock.json`, excluded from release; including `interactionRoutes.ts:828-833`, `Navbar.tsx`, Phase 16–24 runtime modules, `backend/data/aui_to_cui.json`, and `engines.node >=20.19.0`) are currently **uncommitted**, so Render deploys from `HEAD` (`92f803b`) will **not** include them until separately committed/pushed or otherwise packaged.
> 3. **Backend deployment & Step 4i restart** on Render (`https://egise.onrender.com`) plus frontend Render Static Site deploy (`G-11`).
> 4. **Backup / DR policy sign-off** (`G-6`): no paid cloud storage configured; `C:`, `D:`, and `E:` all share single physical SSD **`Disk 0`**. Both `20261219_073741` (`8` core collections in Atlas + `backend/backups/cold_storage/`) and the fresh complete read-only backup `20261219_154814` (`16` live collections / `480,833` docs / `14.52 MB` in `E:\EGISE Project Backup`, incl. `drugclassifications_staging`, `users`, `interactionhistories`) are verified — attach a free external USB drive for true offline DR, or explicitly accept `Disk 0` + Atlas backup risk.
> 5. **Lifecycle-policy acknowledgment** (`G-10`) for retired August 2026 records retaining `isActive: true` (any change to `isActive: false` requires separate approval).
> 6. **Post-rotation Stage 3 live HTTP verification** (`G-13`) and a brief **live browser spot-check** of Dec 2026 brands + DDInter/TWOSIDES cards (`G-12`) inside the maintenance window before reopening traffic.

### Authoritative Status Matrix

| Capability / Operational Phase | Current Status | Observed Evidence & Limitations |
| :--- | :--- | :--- |
| **Phase 2 Live Atlas Backup (`20261219_073741`)** | **VERIFIED (PASS)** | `backupMigrationCollections.ts --include-staging --execute --confirm-backup --export-cold-storage --timestamp 20261219_073741` backed up all `8` collections (`4` prod + `4` staging, `84,408` docs), generated `25` local files in `backend/backups/cold_storage/` including `backup_manifest_all_20261219_073741.json` (`37` total files incl. `12` pre-existing synthetic fixtures). |
| **Isolated Real-Data Restore Rehearsal (`aegis-mongo-test`)** | **VERIFIED (PASS)** | All `8` live `20261219_073741` archives (`84,408` docs, `45` indexes / `37` non-`_id_`, text-index weights `{ displayName: 1, genericName: 1, synonyms: 1 }`) restored and verified inside `mongo:8` (`8.3.8`) database `drug_interaction_restore_test` (`127.0.0.1:27017`, `tmpfs`). |
| **Phase 3–8 Staging Enrichment & Verification** | **VERIFIED (PASS)** | `drugs_staging = 12,210` (`6,970` branded SCDs, `8,125` SBD→SCD links), `rxnormingredients_staging = 5,948`, `rxnormdrugingredients_staging = 27,520`, `dailymedevidence_staging = 174`. `verifyStagingMigration.ts --phase dec2026` passed **10/10** checks; semantic index parity confirmed (`22/22` non-`_id_` indexes). |
| **Phase 10 Isolated Stage 3 Runtime Testing** | **VERIFIED (PASS — 34/34)** | Cloned enriched staging (`drug_interaction_stage3_test`, MongoDB `8.3.8`, later dropped; temp servers stopped). **34/34** HTTP checks passed (`0` failed, `1m38s`) covering generic/brand search, RxCUI/RxAUI resolution, all `17` collisions, duplicate ingredients, multi-drug checks, TWOSIDES, DDInter, DailyMed, clinical explanations, retired SBD `153845`, and history create/retrieve + `71/71` legacy replay. Fixed DDInter lookup bug in [interactionRoutes.ts](../backend/src/routes/interactionRoutes.ts#L828-L833). Non-blocking observation: alternate Nelkarmi term AUIs `13094788` and `13094789` return `404` (primary SBD AUI `13094787` resolves `200`). |
| **Backend Build & Regression Suites** | **VERIFIED (PASS — 15/15)** | Phase 10 rerun after the `interactionRoutes.ts:828-833` fix: `tsc` build + `14` backend regression/safety suites (`15/15`, all exit `0`). |
| **Frontend Build, Automated Suites & Phase 13.1 Visual Check** | **VERIFIED (PASS — 7/7 Visual)** | `tsc -b && vite build` (`11.32s`, `index-C19-fuFf.js 536.44 kB`), `tests/testPhase2FrontendIntegration.ts` (`2/2`), `tests/testPhase21FrontendBrandIntegration.ts`, `tests/testPhase42Navigation.ts` (`177/177`), and `tests/testProductionValidation.ts` (`4/4`) all exit `0`. Phase 13.1 manual visual test passed **7/7** pages (isolated Stage 0 local DB, zero Atlas connection) including re-test of the [Navbar.tsx](../frontend/src/components/layout/Navbar.tsx) mobile drawer scroll fix. *(Quick post-rotation visual spot-check of live Dec 2026 brands + DDInter/TWOSIDES cards remains pending inside the maintenance window.)* |
| **Deployment Mechanism Audit (Phase 14)** | **IDENTIFIED (Render + Atlas)** | Backend: **Render Web Service** (`https://egise.onrender.com`, `PORT` env, `npm run build` / `npm start`); Frontend: **Render Static Site** (`frontend/public/_redirects` SPA rule, publish `frontend/dist`); DB: **MongoDB Atlas** (`drug-interaction-db.cronnbu.mongodb.net`, **`204.46 MB`** disk across `22` collections). No `render.yaml` exists in repo; both fixes are currently uncommitted (`35` modified, `26` untracked). |
| **Offsite / Offline Archive Replication** | **NOT CONFIGURED (DISK-0 CAVEAT)** | No AWS/GCS/paid cloud storage configured per policy. `8/8` SHA-256 checksums re-verified **OK** (`25` live `20261219_073741` files / `7.03 MB`; `37` total). `C:`, `D:`, and `E:` all share **single physical SSD `Disk 0`** — no external USB drive is currently attached. |
| **Stage 3 Live HTTP Tests** | **ISOLATED: PASS (34/34) / POST-ROTATION: PENDING** | Pre-cutover isolated Stage 3 clone passed **34/34** HTTP checks. Production post-rotation live HTTP verification still runs inside the maintenance window after collection rotation and Step 4i restart. |
| **Live Multi-Collection Cutover Rotation** | **PENDING / NOT AUTHORIZED** | Collection renames against MongoDB Atlas have **NOT** been executed. Maintenance window has not been opened. |
| **Free RxClass Drug Classifications (Phases 16–18, 22)** | **STAGING READY (21,103)** | `drugclassifications_staging` = `21,103` docs (`5` idx; prod `drugclassifications` = `0` docs, `5` idx — `5/5` parity). Env-driven `DRUG_CLASSIFICATIONS_COLLECTION` defaults safely to `drugclassifications_staging` (Phase 22 `BE-H2`). Legacy fallback allowlist enforced (`BE-M10`). |
| **Q1–Q9 Compliance & Q5 Refinements (Phases 19–20.2)** | **VERIFIED (PASS)** | Exact canonical Q1–Q9 enforced at API & UI; legacy 12-key `1191+136411` sanitized to `9` keys (raw DB untouched); strict pair-specific Q5 retained (`simvastatin + amlodipine`/`amiodarone` → not established); `20.1`/`20.2` removed PPI drug lists, dosing-table prefixes, and passive `"have been reported"` false positives. |
| **Security Hardening & Mongoose 9 Upgrade (Phases 21–24)** | **VERIFIED (0 VULNS / 32/32)** | Upgraded `backend` to `mongoose@9.13.6` (`mongodb@7.9.1`) and `frontend` to `vite@6.4.6` (**`0` npm audit vulnerabilities** both sides). Added `helmet`, `CORS_ORIGIN` allowlist, `express-rate-limit`, JWT `HS256`/`iss`/`aud`/`>=32`-char secret check, `/interactions/check` `MAX_INTERACTION_MEDICATIONS=20`, `backend/Dockerfile` `node:22-alpine`, and `backend/package.json` `engines.node >=20.19.0`. All **`32/32`** regression suites (`25` backend + `7` root, incl. updated `test:phase4b-drug-info` Test 10/14) passed; isolated 8-collection `aegis-mongo-test` restore re-verified. |
| **Complete Live Read-Only Backup (`20261219_154814`)** | **VERIFIED (16/16)** | Saved inside `E:\EGISE Project Backup` (`49` files, `14.52 MB`, `480,833` docs across all `16` live collections incl. `drugclassifications_staging = 21,103`, `users = 15`, `interactionhistories = 13`, `ddinterinteractions = 159,645`, `drugpairsummaries = 211,990`; `mongodb-ejson-relaxed` serialization; `16/16` SHA-256 & gzip verified). Existing `20261219_073741` backups untouched; **`Disk 0` caveat still applies**. |

### Fundamental System Guarantees & Constraints
- **Multi-Collection Renames Are Non-Atomic:** MongoDB executes collection renames individually. A failure mid-process leaves the cluster in an inconsistent state requiring deterministic, manual operator intervention.
- **Application Writes Must Be Quiesced:** Concurrent writes during rotation risk partial writes, orphaned references, or failed rename commands.
- **Backend `detectStage()` Cache Must Be Cleared via Restart:** [rxNormResolutionService.ts](../backend/src/services/rxNormResolutionService.ts#L338-L359) caches `cachedStageState` in-memory for `STAGE_CACHE_TTL_MS`. The backend service **must be restarted** immediately after cutover rotation (so it transitions to `stage3_canonical_rxcui`) and immediately after any rollback (so it reverts to `stage0_legacy_rxaui`).
- **In-Cluster Copies Are Not Offsite Disaster Recovery:** `*_backup_20261219_073741` collections share the Atlas failure domain. Per current project policy, no AWS/GCS/paid cloud vault is configured; retain the verified local cold-storage archive (`backend/backups/cold_storage/`, `37` files incl. `25` live `20261219_073741` files) and decide before cutover whether to take a free offline copy or explicitly accept local-only + in-cluster DR risk.
- **Never Pass `dropTarget: true` on Rename:** Both MongoDB Node.js driver `collection.rename(newName)` (default `{ dropTarget: false }`) and `mongosh` `renameCollection(target, false)` must keep `dropTarget` disabled so pre-existing targets cannot be silently dropped.

---

## 2. Reconciled Naming Standards & Collection Lifecycle

| Concept | Canonical Name Format | Purpose | Lifecycle |
| :--- | :--- | :--- | :--- |
| **Archival Pre-Cutover Backup** | `<collection>_backup_20261219_073741` | Static snapshot (`4` prod + `4` staging) created in Phase 2 prior to Phase 3 rebuild. | Retained indefinitely. **Prod** backups hold exact Stage 0 baseline (`12,059` / `5,839` / `24,137` / `174`). |
| **Active Production** | `<collection>` | Live collection serving application queries. | Permanent name across all operational phases. |
| **Staging Collection** | `<collection>_staging` | Verified canonical Stage 3 + December 7, 2026 dataset (`12,210` / `5,948` / `27,520` / `174`). | Renamed to active collection during authorized cutover. |
| **Rotation Fallback** | `<collection>_prev_prod` | Previous live Stage 0 collection moved aside during rotation. | Preserved for immediate fast rollback during and after maintenance window. |

> [!NOTE]
> The term `*_backup_raw` is **formally retired and eliminated**. Also note that `*_staging_backup_20261219_073741` captures the **pre-Phase-3** staging state (including stale `dailymedevidence_staging` = `164`). **Never** use `dailymedevidence_staging_backup_20261219_073741` for rollback — always use `*_prev_prod` or the **production** backup `dailymedevidence_backup_20261219_073741` (`174` docs).

### Stage-by-Stage Collection State Matrix

| Phase | `drugs` | `rxnormingredients` | `rxnormdrugingredients` | `dailymedevidence` |
| :--- | :--- | :--- | :--- | :--- |
| **Current (Pre-Cutover)** | `drugs` (`12,059`, Stage 0)<br>`drugs_staging` (`12,210`, Stage 3 + Dec 2026)<br>`drugs_backup_20261219_073741` (`12,059`) | `rxnormingredients` (`5,839`, Stage 0)<br>`rxnormingredients_staging` (`5,948`, Stage 3 + Dec 2026)<br>`..._backup_20261219_073741` (`5,839`) | `rxnormdrugingredients` (`24,137`, Stage 0)<br>`rxnormdrugingredients_staging` (`27,520`, Stage 3 + Dec 2026)<br>`..._backup_20261219_073741` (`24,137`) | `dailymedevidence` (`174`, Stage 0)<br>`dailymedevidence_staging` (`174`, Stage 3)<br>`..._backup_20261219_073741` (`174`) |
| **Mid-Rotation Cutover** | 4a: `drugs` $\rightarrow$ `drugs_prev_prod`<br>4b: `drugs_staging` $\rightarrow$ `drugs` | 4c: `rxnormingredients` $\rightarrow$ `..._prev_prod`<br>4d: `..._staging` $\rightarrow$ `rxnormingredients` | 4e: `rxnormdrugingredients` $\rightarrow$ `..._prev_prod`<br>4f: `..._staging` $\rightarrow$ `rxnormdrugingredients` | 4g: `dailymedevidence` $\rightarrow$ `..._prev_prod`<br>4h: `..._staging` $\rightarrow$ `dailymedevidence` |
| **Post-Cutover Verified** | `drugs` (`12,210`, Active)<br>`drugs_prev_prod` (`12,059`, Fallback)<br>`drugs_backup_20261219_073741` | `rxnormingredients` (`5,948`, Active)<br>`..._prev_prod` (`5,839`, Fallback)<br>`..._backup_20261219_073741` | `rxnormdrugingredients` (`27,520`, Active)<br>`..._prev_prod` (`24,137`, Fallback)<br>`..._backup_20261219_073741` | `dailymedevidence` (`174`, Active)<br>`..._prev_prod` (`174`, Fallback)<br>`..._backup_20261219_073741` |
| **Rollback (If Aborted)** | `drugs` (`12,059`, Stage 0 Restored)<br>`drugs_staging` (`12,210`, Restored) | `rxnormingredients` (`5,839`, Stage 0 Restored)<br>`..._staging` (`5,948`, Restored) | `rxnormdrugingredients` (`24,137`, Stage 0 Restored)<br>`..._staging` (`27,520`, Restored) | `dailymedevidence` (`174`, Stage 0 Restored)<br>`..._staging` (`174`, Restored) |

### 2b. Retired August 2026 Concept Inventory & Lifecycle Policy

Non-destructive Phase 4–7 imports intentionally retained historical August 2026 (`2026-08-03`) records absent from the December 7, 2026 RxNorm release:

| Collection (Staging) | Retired Cohort | Count | Current `isActive` Status | Policy & Notes |
| :--- | :--- | ---: | :--- | :--- |
| `rxnormdrugingredients_staging` | Retired August 2026 **SBD** bridge rows (`64` unique SBD CUIs, `consoTotalRows: 0` in Dec `RXNCONSO.RRF`) | **87** | `isActive: true` | **Preserved** for historical auditability & compatibility. All `87/87` resolve valid ingredients in `rxnormingredients_staging`. None exist in `drugs_staging.brandProducts` (not searchable) and `0` match existing `interactionhistories` (`71` items). Direct API lookup by retired CUI/RxAUI can still resolve its valid ingredient(s). |
| `rxnormdrugingredients_staging` | Retired August 2026 **SCD** bridge rows (`230 - 87 = 143`) | **143** | `isActive: true` | **Preserved** (`143 + 87 = 230` total retired bridge rows out of `24,137` baseline; `27,290` active Dec + `230` retired = `27,520`). |
| `rxnormingredients_staging` | Retired August 2026 **IN** concepts | **44** | `isActive: true` | **Preserved** (`5,904` active Dec + `44` retired = `5,948`). |
| `drugs_staging` | Retired August 2026 **SCD** concepts | **70** | Retained *(see note)* | **Preserved** (`12,140` active Dec + `70` retired = `12,210`). Note: Phase 3 baseline stamped `sourceMetadata.sourceVersion: "2026-12-07"`; the `70` retired SCDs remain distinguishable by pre-Phase-4 `sourceLastUpdatedAt`. |

> [!IMPORTANT]
> **Lifecycle-Policy Governance:** All historical retired mappings/concepts remain preserved and unmodified (`isActive: true` on `rxnormingredients_staging` `5,948/5,948` and `rxnormdrugingredients_staging` `27,520/27,520`). **Do not delete or deactivate them during cutover.** Any transition of retired concepts to `isActive: false` (and corresponding verifier lifecycle checks) requires **separate explicit lifecycle-policy approval**.

---

## 3. Mandatory Preconditions & Prerequisites Checklist

### Phase A: Administrative & Operational Approval
- [ ] **1. Formal Cutover Authorization & Maintenance Window Approved:** Separate explicit authorization and scheduled low-traffic window granted by engineering leadership.
- [ ] **2. Consumer Notification:** API consumers notified of brief scheduled maintenance downtime.

### Phase B: Write Quiescence & Traffic Drain
- [ ] **3. Ingress Traffic Drained:** Reverse proxy / API gateway returns `HTTP 503 Service Unavailable` with `Retry-After: 900`.
- [ ] **4. Background Workers & Jobs Terminated:** All ingestion queues and recurring jobs stopped.
- [ ] **5. Verification of Zero In-Flight Writes:** Confirm `0` active write operations:
  ```javascript
  db.currentOp({ "op": { "$in": ["insert", "update", "remove"] }, "secs_running": { "$gt": 0 } })
  ```
- [ ] **6. Client Connection Pool Drain:** Active application connections drained/stopped before renaming collections.

### Phase C: System, Storage, and Permissions Pre-Checks
- [x] **7. Storage Space Verification:** `D:\` has `109.38 GB` free (far above the >20 GB requirement; live `20261219_073741` compressed export totals `~7.01 MB`).
- [x] **8. Local Directory Permissions:** Verified write access in `backend/backups/cold_storage/` (git-ignored via `.gitignore` line 28 `backups/`).
- [ ] **9. MongoDB Atlas Permissions:** Confirm cutover operator account possesses `renameCollection` and read/index verification privileges.
- [ ] **10. Zero Collision Pre-Check:** Confirm no `*_prev_prod` collections exist in `db.listCollections()` before starting renames.

### Phase D: Pre-Cutover Backup & Integrity Verification
- [x] **11. Combined Live Backup Executed (`20261219_073741`):**
  ```powershell
  cd D:\WEB App\drug-interaction-platform\backend
  npx tsx src/scripts/backupMigrationCollections.ts --include-staging --execute --confirm-backup --export-cold-storage --timestamp 20261219_073741
  ```
- [x] **12. Backup Integrity Deep Verification:** All `8` backup collections (`12,059` / `5,839` / `24,137` / `174` prod + `12,059` / `5,839` / `24,137` / `164` pre-Phase-3 staging), all `25` cold-storage files, gzip decompression, SHA-256 checksums, `.indexes.json`, and `backup_manifest_all_20261219_073741.json` verified. Baseline auxiliary counts recorded: `interactionhistories` = `12` docs (`71` Stage 0 medication items), `ddinterinteractions` = `159,645`, `drugpairsummaries` = `211,990`, `clinicalinteractionexplanations` = `1`. *(If production changed since `20261219_073741`, take a fresh delta/pre-cutover snapshot before renaming.)*
- [ ] **13. Offsite / Offline Backup Policy Decision (DR GATE):** No AWS/GCS/paid cloud storage is configured per project policy. Before cutover, either replicate the `25` live `20261219_073741` files (`.ndjson.gz`, `.sha256`, `.indexes.json`, `backup_manifest_all_20261219_073741.json`) to a free offline medium independent of Atlas and this host, or record explicit risk acceptance of local-only (`backend/backups/cold_storage/`) + in-cluster (`*_backup_20261219_073741`) recovery. *(Original cloud vault option — S3 Object Lock / GCS Bucket Lock — retained as reference if policy changes.)*

### Phase E: Sandbox Restore Rehearsal Verification
- [x] **14. Isolated Test Sandbox Provisioned:** `aegis-mongo-test` (`mongo:8` / `8.3.8`, `127.0.0.1:27017`, `tmpfs: /data/db`).
- [x] **15a. Synthetic Sandbox Restore Rehearsal:** Verified on `20261009_synthetic` and synthetic staging round-trip inside `drug_interaction_restore_test`.
- [x] **15b. Real-Data Restore Rehearsal (`20261219_073741`):** Restored and verified all `8` live archives (`84,408` docs, `45` indexes / `37` non-`_id_`, text-index weights `{ displayName: 1, genericName: 1, synonyms: 1 }`, `11` `$text` hits on `"simvastatin"`, Stage 0 prod + Stage 3 staging queries) inside `drug_interaction_restore_test` (`exit 0`, `21s`).

### Phase F: Code, Namespace Provenance, Staging & Frontend Verification
- [x] **16. Strict Provenance & Namespace-Safe Resolution:** [rxNormResolutionService.ts](../backend/src/services/rxNormResolutionService.ts), [drugRoutes.ts](../backend/src/routes/drugRoutes.ts), and [interactionRoutes.ts](../backend/src/routes/interactionRoutes.ts) enforce strict `rxcui` vs `rxaui` separation across all **17** collision identifiers (`1442128`, `1665497`, `1306194`, `1665190`, `1666622`, `2534247`, `1085767`, `2180558`, `2467167`, `1311572`, `2756711`, `197395`, `430551`, `1087281`, `1425220`, `2534244`, `2605801`).
- [x] **17. Phase 3–7 Staging Rebuild & December 2026 Enrichment Complete:** `drugs_staging` = `12,210` (`6,970` branded SCDs, `8,125` links), `rxnormingredients_staging` = `5,948`, `rxnormdrugingredients_staging` = `27,520`, `dailymedevidence_staging` = `174`. All `22` non-`_id_` indexes match production semantically (`9`/`6`/`9`/`2`).
- [x] **18. Staging Verification (`dec2026`):** `verifyStagingMigration.ts --phase dec2026` passed **10/10** checks.
- [x] **19. Backend Regression Suites & Build (Phase 10):** `15/15` checks passed (all exit `0`) after the `interactionRoutes.ts:828-833` DDInter bug fix (`build` + `14` regression/safety suites).
- [x] **20. Frontend Build, Automated Suites & Vite/CORS Smoke (Phase 10):** `tsc -b && vite build` (`2.29s`, exit `0`, non-blocking chunk warning `index-DBPfirKs.js 535.87 kB`), `3/3` repo-root automated suites (`tests/testPhase2FrontendIntegration.ts` `2/2`, `tests/testPhase21FrontendBrandIntegration.ts`, `tests/testPhase42Navigation.ts` `177/177`), and Vite/CORS smoke (`5174 → 5055`: HTTP `200`, preflight `204`) passed.
- [x] **20b. Isolated Stage 3 Runtime HTTP Testing (Phase 10):** **34/34 PASSED, 0 FAILED** (`1m38s`) against cloned `drug_interaction_stage3_test` (cleaned up afterward). See Section 5.5 for full evidence, DDInter bug fix, and Nelkarmi alternate AUI `404` observations.
- [ ] **21. Lifecycle Policy Sign-off (Retired August 2026 Concepts):** Acknowledge retention of `87` retired SBD bridge rows + `143` retired SCD bridge rows + `44` retired INs + `70` retired SCDs with current `isActive: true` status (separate approval required before changing flags).
- [ ] **22. Post-Rotation Stage 3 Live HTTP & Visual Browser Smoke Tests (Pending Maintenance Window):** Execute production post-rotation HTTP checks (confirming the pre-cutover `34/34` baseline) and manual / remote-debugging-enabled visual browser smoke tests (locally blocked by Chrome DevTools `DevToolsActivePort ENOENT`) before releasing HTTP 503.

---

## 4. Sequential Cutover Execution Plan (DO NOT EXECUTE WITHOUT AUTHORIZATION)

```mermaid
sequenceDiagram
    autonumber
    participant Op as Migration Operator
    participant GW as API Gateway / Backend
    participant DB as MongoDB Atlas Cluster
    participant Vault as Offsite Cloud Vault (S3 / GCS)

    Note over Op,Vault: Prerequisites Completed & Verified
    Op->>Vault: 0. Confirm 25 live 20261219_073741 files replicated offsite

    Note over Op,GW: Phase A-B: Maintenance Window & Write Quiescence
    Op->>GW: 1. Enable Maintenance Mode (HTTP 503) & stop workers
    Op->>DB: 2. Verify 0 active writes via currentOp() & 0 *_prev_prod collisions

    Note over Op,DB: Phase C: In-Flight Collection Rotation (8 Steps: 4a through 4h)
    Op->>DB: Step 4a. drugs -> drugs_prev_prod (dropTarget: false)
    Op->>DB: Step 4b. drugs_staging -> drugs (dropTarget: false)
    Op->>DB: Step 4c. rxnormingredients -> rxnormingredients_prev_prod
    Op->>DB: Step 4d. rxnormingredients_staging -> rxnormingredients
    Op->>DB: Step 4e. rxnormdrugingredients -> rxnormdrugingredients_prev_prod
    Op->>DB: Step 4f. rxnormdrugingredients_staging -> rxnormdrugingredients
    Op->>DB: Step 4g. dailymedevidence -> dailymedevidence_prev_prod
    Op->>DB: Step 4h. dailymedevidence_staging -> dailymedevidence

    Note over Op,GW: Step 4i: Mandatory Backend Service Restart
    Op->>GW: Step 4i. Restart backend process (clears detectStage() cachedStageState)

    Note over Op,DB: Phase D: Post-Cutover Validation (Stage 3 Live)
    Op->>DB: Step 5a. Verify counts (12210 / 5948 / 27520 / 174) & 22 non-_id_ indexes
    Op->>GW: Step 5b. Run Stage 3 live HTTP suites + frontend browser smoke tests
    Op->>GW: Step 5c. Replay 12 interactionhistories docs (71 legacy items)

    Note over Op,GW: Phase E: Traffic Resumption
    Op->>GW: Step 6. Disable Maintenance Mode (Resume Live Traffic)
```

### Detailed In-Flight Rotation Commands (Accuracy-Reviewed)

Node.js MongoDB driver (defaults to `{ dropTarget: false }`):
```javascript
// Step 4a & 4b: drugs
await db.collection("drugs").rename("drugs_prev_prod", { dropTarget: false });
await db.collection("drugs_staging").rename("drugs", { dropTarget: false });

// Step 4c & 4d: rxnormingredients
await db.collection("rxnormingredients").rename("rxnormingredients_prev_prod", { dropTarget: false });
await db.collection("rxnormingredients_staging").rename("rxnormingredients", { dropTarget: false });

// Step 4e & 4f: rxnormdrugingredients
await db.collection("rxnormdrugingredients").rename("rxnormdrugingredients_prev_prod", { dropTarget: false });
await db.collection("rxnormdrugingredients_staging").rename("rxnormdrugingredients", { dropTarget: false });

// Step 4g & 4h: dailymedevidence
await db.collection("dailymedevidence").rename("dailymedevidence_prev_prod", { dropTarget: false });
await db.collection("dailymedevidence_staging").rename("dailymedevidence", { dropTarget: false });
```

Equivalent `mongosh` syntax:
```javascript
db.drugs.renameCollection("drugs_prev_prod", false);
db.drugs_staging.renameCollection("drugs", false);
db.rxnormingredients.renameCollection("rxnormingredients_prev_prod", false);
db.rxnormingredients_staging.renameCollection("rxnormingredients", false);
db.rxnormdrugingredients.renameCollection("rxnormdrugingredients_prev_prod", false);
db.rxnormdrugingredients_staging.renameCollection("rxnormdrugingredients", false);
db.dailymedevidence.renameCollection("dailymedevidence_prev_prod", false);
db.dailymedevidence_staging.renameCollection("dailymedevidence", false);
```

> [!IMPORTANT]
> **Step 4i (Mandatory):** Immediately after Step 4h, restart every running backend process/worker so `cachedStageState` in [rxNormResolutionService.ts](../backend/src/services/rxNormResolutionService.ts#L338-L359) clears and `detectStage()` re-evaluates to `stage3_canonical_rxcui`.

### Precise End-to-End Production Cutover Checklist (Execute Only After Explicit Approval)

| Stage | Step-by-Step Action | Exact Gate / Verification |
| :--- | :--- | :--- |
| **1. Maintenance Window** | Announce brief **15–30 min** low-traffic window. Confirm Render (`backend` + `frontend`) and Atlas (`drug_interaction_platform`) dashboard access and `renameCollection` privileges. | Approvals signed (`G-1`, `G-2`, `G-6`, `G-10`, `G-15`). |
| **2. Write Quiescence** | Backend has **no built-in HTTP `503` middleware**. Suspend/stop the Render Web Service (and any background jobs/workers) **or** apply an upstream proxy `HTTP 503` (`Retry-After: 900`). | `db.currentOp({ "op": { "$in": ["insert", "update", "remove"] }, "secs_running": { "$gt": 0 } })` returns `0` active writes; `0` `*_prev_prod` collections exist in `db.listCollections()`. |
| **3. Final Snapshot** | Pre-cutover complete snapshot **`20261219_154814`** already exists in `E:\EGISE Project Backup` (`16` live collections, `480,833` docs, `16/16` SHA-256 verified, incl. `drugclassifications_staging`, `users`, `interactionhistories`). Take another delta snapshot only if live writes occurred since `20261219_154814`. Execute approved `G-6` backup choice (external USB free offline copy / accepted `Disk 0` + Atlas risk). | Verify all `.sha256` checksums and manifest exist; keep `20261219_073741` and `20261219_154814` backups untouched. |
| **4. Eight (or Ten) Collection Renames** | Execute **4a → 4h** sequentially in exact order with `dropTarget: false` (commands above): `drugs`, `rxnormingredients`, `rxnormdrugingredients`, `dailymedevidence` (each: active → `*_prev_prod`, then `*_staging` → active). *Optional 5th pair (`drugclassifications`, Option A):* rename `drugclassifications` → `drugclassifications_prev_prod`, then `drugclassifications_staging` → `drugclassifications` and set `DRUG_CLASSIFICATIONS_COLLECTION=drugclassifications` (otherwise Option B: leave in `_staging` and keep env unset/staging). | Abort immediately and run Section 6 rollback if any command fails/times out. Keep retired concepts active (`isActive: true`). |
| **5. Deploy & Restart (Step 4i)** | **Backend (Render Web Service):** deploy the release containing [interactionRoutes.ts](../backend/src/routes/interactionRoutes.ts#L828-L833) DDInter fix + Phases 1–26 changes (`backend/data/aui_to_cui.json`, `mongoose@9.13.6`, security hardening, `engines.node >=20.19.0`; `npm install && npm run build`, start `npm start`), with `NODE_VERSION=22`, `NODE_ENV=production`, `CORS_ORIGIN`, `JWT_SECRET` (`>=32` chars), and `DRUG_CLASSIFICATIONS_COLLECTION` configured, then restart/resume service so `detectStage()` resets to `stage3_canonical_rxcui`. **Frontend (Render Static Site):** deploy the release containing [Navbar.tsx](../frontend/src/components/layout/Navbar.tsx) mobile drawer fix + Phase 18–22 fixes (`npm install && npm run build`, publish `dist`, `VITE_API_BASE_URL` set). | `GET https://egise.onrender.com/health` returns `200 {"status":"ok","service":"backend"}`; verify zero crash loops in Render logs. |
| **6. Post-Cutover API & Browser Validation** | **Counts & Indexes:** confirm `12,210` / `5,948` / `27,520` / `174` and `22` non-`_id_` indexes (`9`/`6`/`9`/`2`). **API Suites:** run `testDrugLookupCompatibility.ts`, `testTwosidesBidirectional.ts`, `test:collisions`, `test:phase1`, `test:phase2`, `test:phase21`; confirm `POST /api/interactions/check` (`simvastatin + amiodarone`) returns TWOSIDES `1,868` + DDInter `Major`; confirm `12` `interactionhistories` docs (`71` items) replay cleanly (`0` unresolved / `0` ambiguous). **Browser Spot-Check:** check live brand search (`Lipitor`, `Advil`, `Gloperba`, `Nelkarmi`), DDInter/TWOSIDES cards, and scrolled `375px` mobile menu drawer. | Zero abort triggers (Section 6); HTTP 5xx ≤ 0.5%. Reopen public traffic only after all pass. |
| **7. Rollback Procedure (If Aborted)** | Keep traffic stopped / `503`. Inspect `db.listCollections()`. Follow Section 6 matrix in reverse order (`dailymedevidence`, `rxnormdrugingredients`, `rxnormingredients`, `drugs`: active → `*_staging`, `*_prev_prod` → active, always `dropTarget: false`). **Restart Render backend** so `detectStage()` reverts to `stage0_legacy_rxaui`. *(Archival fallback: prod `*_backup_20261219_073741` — **never** `dailymedevidence_staging_backup_20261219_073741` which has `164` docs.)* | Restored counts confirmed: `12,059` / `5,839` / `24,137` / `174` and `GET /health` = `200`. |

---

## 5. Post-Cutover Regression Checks & Verification Suite

Execute immediately after Step 4i **before** releasing HTTP 503 maintenance mode:

### 1. Document Count & Index Audit (December 2026 Targets)
- `drugs`: **`12,210`** documents (`12,140` active Dec + `70` retained retired SCDs; `6,970` branded SCDs / `8,125` `brandProducts` links). **`9` indexes (`8` non-`_id_`)**: `rxNormCui_1` (unique, sparse), `rxAui_1` (sparse), `normalizedName_1`, `brandNames_1`, `brandProducts.normalizedBrandName_1`, `brandProducts.sbdRxNormCui_1` (sparse), `displayName_text_genericName_text_synonyms_text` (text, weights `1/1/1`), `sourceIdentifiers.sourceName_1_sourceIdentifiers.identifier_1`.
- `rxnormingredients`: **`5,948`** documents (`5,904` active Dec + `44` retained retired INs). **`6` indexes (`5` non-`_id_`)**: `rxNormCui_1` (unique), `rxAui_1` (non-sparse), `ingredientName_1`, `normalizedName_1`, `isActive_1`.
- `rxnormdrugingredients`: **`27,520`** documents (`27,290` active Dec + `143` retained retired SCD + `87` retained retired SBD). **`9` indexes (`8` non-`_id_`)**: `drugRxNormCui_1_ingredientRxNormCui_1` (unique), `drugRxNormCui_1`, `ingredientRxNormCui_1`, `isActive_1`, `drugRxAui_1`, `ingredientRxAui_1`, `drugRxAui_1_isActive_1`, `ingredientRxAui_1_isActive_1`.
- `dailymedevidence`: **`174`** documents (`18` unique `ingredientRxNormCui`s; `0` orphan links). **`2` indexes (`1` non-`_id_`)**: `ingredientRxNormCui_1_setId_1` (unique).
- `interactionhistories`: all `12` existing user history records (`71` Stage 0 medication items with unset namespace) preserved and replayable via `rxAui` / name-disambiguated provenance.

### 2. Namespace-Safe Dual-Lookup & All 17 Collision Verification (Stage 3 Live HTTP)
Run [testDrugLookupCompatibility.ts](../backend/src/scripts/testDrugLookupCompatibility.ts), `npm run test:collisions`, `npm run test:phase1`, `npm run test:phase2`, and `npm run test:phase21` against live Stage 3 production:
- Canonical RxCUI `198211` and legacy RxAUI `12323821` both resolve Simvastatin 40 MG Oral Tablet consistently.
- All **17** collision IDs (`1442128`, `1665497`, `1306194`, `1665190`, `1666622`, `2534247`, `1085767`, `2180558`, `2467167`, `1311572`, `2756711`, `197395`, `430551`, `1087281`, `1425220`, `2534244`, `2605801`) isolate cleanly with explicit `?namespace=rxcui` vs `?namespace=rxaui`, and return `ambiguous_namespace_collision` when namespace/disambiguator is omitted (including `2180558` Gloperba vs azelastine and `2756711` Nelkarmi vs nilotinib).
- Non-existent ID `UNKNOWN_99999` → HTTP 404; whitespace input → HTTP 400.

### 3. Bidirectional TWOSIDES & Absent-Pair Preservation
Run [testTwosidesBidirectional.ts](../backend/src/scripts/testTwosidesBidirectional.ts):
- **Simvastatin (`36567`) + Amiodarone (`703`):** **`1,868`** adverse events (both orientations).
- **Simvastatin (`36567`) + Verapamil (`11170`):** **`1,556`** adverse events (both orientations).
- **Simvastatin (`36567`) + Gemfibrozil (`4719`):** **`1,301`** adverse events (both orientations).
- **Simvastatin (`36567`) + Warfarin (`11289`):** **`3,373`** adverse events (both orientations).
- **Simvastatin (`36567`) + Amlodipine (`17767`):** absent (`null` / `undefined`, zero fabricated signals).

### 4. API & Live Frontend Browser Smoke Tests (Pending Maintenance Window)
- `GET /api/drugs/search?q=simvastatin`, plus brand searches (`Lipitor`, `Advil`, `Gloperba`, `Nelkarmi`).
- `POST /api/interactions/check` for Simvastatin + Amiodarone (DDInter + TWOSIDES + Q1–Q9 explanation + DailyMed).
- Live browser check of search, tray selection, duplicate-ingredient card, results matrix, interaction history replay (`12` docs / `71` items), and drug information page.

### 5. Phase 10 Isolated Stage 3 Runtime Baseline (Completed Pre-Cutover)

Executed read-only from Atlas via local clone `mongodb://127.0.0.1:27017/drug_interaction_stage3_test` (`aegis-mongo-test` / MongoDB `8.3.8`, `10` collections with exact indexes), temporary backend (`5055`) and Vite (`5174`). Clone database dropped and temporary servers stopped cleanly afterward.

#### 5a. DDInter Bug Fix Found & Applied (`interactionRoutes.ts:828-833`)
- **File:** [interactionRoutes.ts](../backend/src/routes/interactionRoutes.ts#L828-L833) (section `6. DDInter lookup (batched, exact normalized names)`).
- **Root cause:** The candidate-pair loop queried `medicationIngredients.get(selectedScdIds[i])`, whereas `medicationIngredients` is keyed by `sel.selectionKey` (e.g., `SCD:rxcui:198211:`). Standard frontend / Stage 3 payloads carrying `medications[]` metadata silently returned `ddinterInteractions: []` and `ddinterInteraction: null`.
- **Fix:** Iterated `dedupedSelections` and replaced lookups with `dedupedSelections[i].selectionKey` and `dedupedSelections[j].selectionKey`.
- **Verified outcome:** Restored live Stage 3 DDInter severity output (`simvastatin + amiodarone = Major`, `simvastatin + warfarin = Minor`). The deployed production backend **must** include this fix at cutover.

#### 5b. All 34/34 Stage 3 Live HTTP Tests (`PASS`, `0` Failed, `1m38s`)

| # | Check Name | Result | Observed Evidence |
| ---: | :--- | :---: | :--- |
| 1 | `health` | PASS | `200`, `{"status":"ok","service":"backend"}` |
| 2 | `generic_search:simvastatin` | PASS | `hits=11`, `cui=198211`, `ns=rxcui`, `simvastatin 40 MG Oral Tablet` |
| 3 | `generic_search:warfarin` | PASS | `hits=9`, `cui=855332`, `ns=rxcui`, `warfarin sodium 5 MG Oral Tablet` |
| 4 | `generic_search:aspirin` | PASS | `hits=15`, `cui=243670`, `ns=rxcui`, `aspirin 81 MG Oral Tablet` |
| 5 | `generic_search:ibuprofen` | PASS | `hits=15`, `cui=310965`, `ns=rxcui`, `ibuprofen 200 MG Oral Tablet` |
| 6 | `generic_search:metformin` | PASS | `hits=15`, `cui=861007`, `ns=rxcui`, `metformin hydrochloride 500 MG Oral Tablet` |
| 7 | `generic_search:amiodarone` | PASS | `hits=11`, `cui=833528`, `ns=rxcui`, `amiodarone hydrochloride 200 MG Oral Tablet` |
| 8 | `generic_search:verapamil` | PASS | `hits=15`, `cui=897683`, `ns=rxcui`, `verapamil hydrochloride 80 MG Oral Tablet` |
| 9 | `generic_search:gemfibrozil` | PASS | `hits=1`, `cui=310459`, `ns=rxcui`, `gemfibrozil 600 MG Oral Tablet` |
| 10 | `generic_search:amlodipine` | PASS | `hits=15`, `cui=197361`, `ns=rxcui`, `amlodipine 5 MG Oral Tablet` |
| 11 | `generic_search:sildenafil` | PASS | `hits=11`, `cui=312950`, `ns=rxcui`, `sildenafil 50 MG Oral Tablet` |
| 12 | `brand_search:Lipitor` | PASS | `hits=4`, top SBD `617314`, parent SCD `617312` |
| 13 | `brand_search:Advil` | PASS | `hits=6`, top SBD `731535`, parent SCD `198405` |
| 14 | `brand_search:Gloperba` | PASS | `hits=1`, top SBD `2180558`, parent SCD `2118892` |
| 15 | `brand_search:Nelkarmi` | PASS | `hits=2`, top SBD `2756711`, parent SCD `2756709` |
| 16 | `rxcui:198211_simvastatin` | PASS | `200`, `cui=198211`, `rxAui=12323821`, `stage=stage3_canonical_rxcui` |
| 17 | `rxcui:new_dec2026_scds` | PASS | `1043479=200` (`diclofenac sodium 10 MG/ML Topical Cream`); `1291711=200` (`acetaminophen 500 MG / diphenhydramine hydrochloride 25 MG / pseudoephedrine hydrochloride 30 MG Oral Tablet`) |
| 18 | `error_404_unknown` | PASS | `404` |
| 19 | `rxaui:12323821_legacy_simvastatin` | PASS | `200`, `canonical=198211`, `rxAui=12323821` |
| 20 | `rxaui:reminted_2747295_2747312` | PASS | `13064450 → 200/2747295`, `13064472 → 200/2747312` |
| 21 | `rxaui:nelkarmi_primary_sbd_aui` | PASS* | Primary SBD AUI `13094787=200` (`2756711`, `scd=2756709`). *Non-blocking observation: alternate term AUIs `13094788=404`, `13094789=404` (see 5d).* |
| 22 | `collisions:all_17_unknown_namespace_409` | PASS | `17/17` returned HTTP `409` |
| 23 | `collisions:2180558_gloperba_vs_azelastine` | PASS | `rxcui=200`: `colchicine 0.12 MG/ML Oral Solution [Gloperba]`; `rxaui=200`: `azelastine` |
| 24 | `collisions:2756711_nelkarmi_vs_nilotinib` | PASS | `rxcui=200`: `neladalkib 50 MG Oral Tablet [Nelkarmi]`; `rxaui=200`: `nilotinib 200 MG Oral Capsule` |
| 25 | `collisions:interaction_check_unknown_ns_ambiguous` | PASS | `200`, both `2180558` and `2756711` returned in `ambiguousIdentifiers` with distinct `rxcui`/`rxaui` candidates |
| 26 | `duplicate_ingredients:advil_plus_ibuprofen` | PASS | `200`, `dupCount=1` (`ibuprofen`), `ingredientPairResultsEmpty=true`, `stage=stage3_canonical_rxcui` |
| 27 | `multi_drug_3meds` | PASS | `200`, `pairs=3` (`198211`, `833528`, `855332`), `stage=stage3_canonical_rxcui` |
| 28 | `twosides_simvastatin_amiodarone_warfarin` | PASS | `sim+amio=1868`, `sim+warf=3373` |
| 29 | `ddinter_simvastatin_amiodarone_warfarin` | PASS | `sim+amio=Major`, `sim+warf=Minor` *(fixed by `interactionRoutes.ts:828-833`)* |
| 30 | `twosides_verapamil_gemfibrozil_absent_amlodipine` | PASS | `sim+verap=1556`, `sim+gemf=1301`, `sim+amlo=null` |
| 31 | `dailymed_evidence_retrieval` | PASS | `aspirin: se=0/pr=13`, `warfarin: se=1/pr=10`, `metformin: se=4/pr=19`, `simvastatin: se=3/pr=23` |
| 32 | `clinical_explanation_aspirin_sildenafil` | PASS | `200`, `hasExplanation=true` (`whatMayHappen`, `whyItMatters`, `whatToWatchFor`, `recommendedAction`, `answers`, `evidenceSources`) |
| 33 | `retired_sbd_153845_behavior` | PASS | `200`, `glimepiride 4 MG Oral Tablet [Amaryl]`, `ings=glimepiride` |
| 34 | `history_create_retrieve_and_legacy_replay` | PASS | Ephemeral user/history (`reg=201`, `create=201`, `listTotal=1`, `detail=200`, cleaned locally); legacy replay: `12` docs / `71` items, `0` unresolved, `0` ambiguous |

#### 5c. Phase 10 Backend (15/15) & Frontend (3/3 + Build) Verification
- **Backend (`15/15`, all exit `0`):** `build`, `test:collisions`, `test:phase1` (`5/5`), `test:phase2` (`4/4`), `test:phase21` (`6/6`), `test:rxnorm-dec2026` (`5/5`), `test:staging-migration` (`5/5`), `test:import-rxnorm-staging` (`7/7`), `test:import-rxnorm-ingredient-catalog-staging` (`7/7`), `test:import-rxnorm-ingredients-staging`, `test:import-rxnorm-combined-pipeline`, `test:safe-imports` (`0` DB connections on import), `test:backup-collision`, `test:backup-hardening` (`10/10`), `test:staging-backup-restore` (`6/6`).
- **Frontend (`3/3` + Build + CORS smoke):** `tsc -b && vite build` (`2.29s`, exit `0`, chunk warning `index-DBPfirKs.js 535.87 kB`), `tests/testPhase2FrontendIntegration.ts` (`2/2`, exit `0`), `tests/testPhase21FrontendBrandIntegration.ts` (exit `0`), `tests/testPhase42Navigation.ts` (`177/177`, exit `0`), Vite/CORS smoke (`5174 → 5055`: HTTP `200`, preflight `204`, `Access-Control-Allow-Origin: *`).

#### 5d. Known Limitations & Non-Blocking Observations
- **Chrome DevTools Visual Browser Testing Limitation (`BLOCKED` locally):** Live automated visual inspection of `http://127.0.0.1:5174` failed because `C:\Users\arshe\AppData\Local\Google\Chrome\User Data\DevToolsActivePort` was absent (`ENOENT` — Chrome remote debugging not enabled on the host), and neither Playwright, Puppeteer, nor Selenium is installed in Node or Python. Manual visual verification was completed in Phase 13.1 (Section 5.6b).
- **Alternate Nelkarmi Term AUIs Return `404` (Non-Blocking):** Primary SBD AUI `13094787` resolves HTTP `200` to `2756711` (parent SCD `2756709`) on `/api/drugs/:id?namespace=rxaui`. The two alternate non-primary term AUIs (`13094788`, `13094789`) return `404` on `/api/drugs/:id?namespace=rxaui` (all three — `13094787`, `13094788`, `13094789` — are confirmed mapped to `2756711` in `backend/data/aui_to_cui.json`).

### 6. Phase 13, Phase 13.1 & Phase 14 Pre-Cutover Audit, `Navbar.tsx` Fix & Deployment Architecture

#### 5.6a. Phase 13 Checks (Backup Checksums, Disk-0, Atlas `dbStats`, Regressions)
- **Backup checksums (`PASS`):** All `8/8` `.sha256` files for `20261219_073741` matched (`25` live files / `7.03 MB`; `37` total in `backend/backups/cold_storage/`). Nothing copied or deleted.
- **Physical drive finding (`G-6` caveat):** `C:` (`10.99 GB` free), `D:` (`109.37 GB` free — repo/backups), and `E:` (`110.79 GB` free) are **all partitions on a single physical NVMe SSD (`Disk 0: NVMe SAMSUNG MZALQ512HBLU-00BL2`, `476.94 GB`)**. Copying to `E:` protects against accidental deletion or `D:` partition corruption, **not** physical SSD failure. No external USB drive is attached.
- **Atlas `dbStats` (read-only):** `drug_interaction_platform` = `22` collections, `544,137` objects, `dataSizeMB: 198.52 MB`, `storageSizeMB: 92.35 MB`, `indexSizeMB: 112.11 MB`, **`totalDiskMB: 204.46 MB`** (well under an M0 `512 MB` cap; collection renames do not add duplicate storage).
- **Retired concepts untouched (`G-10`):** `rxnormingredients_staging` **`5,948/5,948`** `isActive: true`; `rxnormdrugingredients_staging` **`27,520/27,520`** `isActive: true`; `drugs_staging` **`12,210`**.
- **Phase 13 automated suites (all exit `0`):** Backend `9/9` (`build`, `test:auth-validation` `6/6`, `test:search-regex` `6/6`, `test:collisions` `5/5`, `test:phase1`, `test:phase2`, `test:phase21`, `test:rxnorm-dec2026`, `test:phase3-dailymed` `6/6`); Frontend `build` (`2.08s`) + `3/3` suites.

#### 5.6b. Phase 13.1 Manual Visual Browser Verification (`7/7 PASS`) & `Navbar.tsx` Fix
Tested locally against isolated Stage 0 database `drug_interaction_restore_test` (`http://127.0.0.1:5173/` → `http://localhost:3000`, **zero** connection to Atlas production; both dev servers stopped cleanly afterward):
- **Passed (`7/7`):** `Login`, `Home`, `Drug and brand search` *(Stage 0 generic hits `simvastatin`/`ibuprofen` + empty state; live Dec 2026 brand hits verified via API in Phase 10)*, `Polypharmacy Checker`, `Interaction results` *(UI/layout; DDInter/TWOSIDES/explanations absent on local Stage 0 DB; Drug Info **"Classification Not Available"** confirmed intentional because `0` drugs have therapeutic classifications populated yet)*, `Evidence & Sources`, and `Mobile layout (~375px)`.
- **Mobile drawer bug caught, fixed & re-tested (`PASS`):**
  - **File:** [Navbar.tsx](../frontend/src/components/layout/Navbar.tsx) (`+66 / -24` lines).
  - **Root cause:** The mobile drawer and backdrop were rendered **inside** `<header className="sticky top-0 ... backdrop-blur-md">`. CSS `backdrop-blur-md` creates a containing block trapping `position: fixed` descendants, and the `relative` drawer expanded the sticky header downward in flow — forcing users to scroll back up to reach links after scrolling down.
  - **Fix:** Rendered backdrop + drawer via `createPortal(..., document.body)` outside `<header>`, measured `headerRef.current?.getBoundingClientRect().bottom` dynamically into `drawerTop`, positioned both `fixed inset-x-0` below `drawerTop` with `maxHeight: calc(100dvh - drawerTop)` and independent scrolling, and reset `drawerRef.current.scrollTop = 0` on open.
  - **Verified in working tree & `dist/`:** Confirmed in [Navbar.tsx](../frontend/src/components/layout/Navbar.tsx) and compiled `frontend/dist/assets/index-C19-fuFf.js` (`hasDrawer=True`, `hasCalc100dvh=True`), alongside backend DDInter fix confirmed in [interactionRoutes.ts](../backend/src/routes/interactionRoutes.ts#L828-L833) (`L831, L833`) and `backend/dist/routes/interactionRoutes.js` (`L515, L516`).
  - **Post-fix checks (all exit `0`):** `frontend` `tsc -b && vite build` (`11.32s`, `index-C19-fuFf.js 536.44 kB`), `tests/testProductionValidation.ts` (`4/4` suites, incl. `320px–1920px` responsive checks), `tests/testPhase42Navigation.ts` (`177/177`).

#### 5.6c. Confirmed Production Deployment Mechanism (Render + MongoDB Atlas)
Identified directly from repository history (`ef73593`, `39201ec`, `c26a57c`), `frontend/public/_redirects`, [utils.ts](../frontend/src/lib/utils.ts#L10-L24), and [server.ts](../backend/src/server.ts#L15-L18) *(no `render.yaml` Blueprint file exists in the repo)*:
- **Backend — Render Web Service** (`https://egise.onrender.com`, Git remote `https://github.com/arshelar8149-star/egise.git`):
  - Root directory: `backend` | Build: `npm install && npm run build` (`tsc`) | Start: `npm start` (`node dist/server.js`)
  - Runtime: **`engines.node: ">=20.19.0"`** declared in `backend/package.json` (recommend setting `NODE_VERSION=22` explicitly in Render Dashboard).
  - Env vars configured in Render Dashboard (never commit secrets): `MONGODB_URI`, `JWT_SECRET` (**must be non-placeholder, `>= 32` chars**; pre-Phase-22 JWTs without `iss`/`aud` require re-login), `JWT_EXPIRES_IN`, `NODE_ENV=production` (enables `trust proxy=1` and closed CORS default), **`CORS_ORIGIN`** (comma-separated exact HTTPS frontend origin(s), no trailing slash — required in production!), and **`DRUG_CLASSIFICATIONS_COLLECTION`** (leave unset/`drugclassifications_staging` for Option B; set to `drugclassifications` after Option A promotes the 5th collection). `PORT` is injected automatically by Render.
  - Note: `backend/Dockerfile` now targets `node:22-alpine` but remains dev-only (lacks `npm run build` and `CMD`; relies on `docker-compose.yml`'s `command: npm run dev`) — do **not** deploy it directly as a production container.
- **Frontend — Render Static Site** (`frontend/public/_redirects` = `/*    /index.html   200`):
  - Root directory: `frontend` | Build: `npm install && npm run build` (`tsc -b && vite build`) | Publish dir: `dist`
  - Env var (recommended): `VITE_API_BASE_URL` = `https://egise.onrender.com` (`getApiBaseUrl()` already defaults to `https://egise.onrender.com` on non-localhost hostnames).
- **Database — MongoDB Atlas:** `drug-interaction-db.cronnbu.mongodb.net` (`drug_interaction_platform`, `214.08 MB` data / `96.05 MB` storage / `117.73 MB` indexes across `24` collections after Phase 17 `drugclassifications_staging`). Confirm exact Render & Atlas billing tiers in their dashboards — no paid cloud storage or new subscriptions are required.
- **Uncommitted Working-Tree Blocker (`G-15`):** `HEAD` (`92f803b`) does **not** contain Phases 1–26 changes (`49` modified, `30` untracked, `0` staged — including `rxNormResolutionService.ts`, `rxNormRrfBrandService.ts`, `duplicateIngredientService.ts`, `drugClassification.ts`, `DuplicateIngredientsCard.tsx`, `backend/data/aui_to_cui.json`, `interactionRoutes.ts:828-833`, `Navbar.tsx`, Phase 22 security fixes, and `mongoose@9.13.6`). Exclude stray untracked root `package-lock.json` when separately authorized to commit/push before triggering Render deploys.

---

## 6. Partial-Failure Recovery & State-Aware Rollback Plan

### Abort Triggers
Trigger immediate rollback if **ANY** occur:
1. Any `rename` / `renameCollection` command fails, times out, or throws an error.
2. Post-rename document count differs from `12,210` / `5,948` / `27,520` / `174`.
3. Any missing index across the `22` non-`_id_` indexes (`9` / `6` / `9` / `2`).
4. Any Stage 3 live HTTP regression, collision leak, or TWOSIDES/DDInter benchmark failure.
5. Elevated HTTP 5xx rate (>0.5%) during post-cutover smoke testing.

### Recovery Matrix for In-Flight Interruptions

Inspect exact state first (`(await db.listCollections().toArray()).map(c => c.name)`), keep HTTP 503 enabled, always use `dropTarget: false`, and **restart the backend service after rollback renames complete**:

| Interruption Point | Database State | Recovery Steps (use `dropTarget: false`) | Restored State |
| :--- | :--- | :--- | :--- |
| **Failed during Step 4a** (`drugs -> drugs_prev_prod`) | `drugs` intact, rename aborted. | Abort cutover; resume backend if stopped. | Stage 0 Baseline |
| **Failed during Step 4b** (`drugs_staging -> drugs`) | `drugs_prev_prod` exists, `drugs` absent, `drugs_staging` exists. | `drugs_prev_prod` $\rightarrow$ `drugs`; restart backend. | Stage 0 Baseline |
| **Failed during Step 4c–4d** (`rxnormingredients`) | `drugs` promoted; `rxnormingredients` failed. | 1. If `rxnormingredients_prev_prod` exists and `rxnormingredients` is absent, `rxnormingredients_prev_prod` $\rightarrow$ `rxnormingredients` (if `rxnormingredients` already holds staging, move it back to `rxnormingredients_staging` first).<br>2. `drugs` $\rightarrow$ `drugs_staging`, then `drugs_prev_prod` $\rightarrow$ `drugs`.<br>3. Restart backend. | Stage 0 Baseline |
| **Failed during Step 4e–4f** (`rxnormdrugingredients`) | Pairs 1–2 promoted; pair 3 failed. | Revert pair 3 (if moved), then reverse pairs 2 and 1 (`...` $\rightarrow$ `..._staging`, `..._prev_prod` $\rightarrow$ `...`), then restart backend. | Stage 0 Baseline |
| **Failed during Step 4g–4h** (`dailymedevidence`) | Pairs 1–3 promoted; pair 4 failed. | Revert pair 4 (if moved), then reverse pairs 3, 2, 1, then restart backend. | Stage 0 Baseline |
| **Failed during Step 4i or Step 5** | All 4 canonical collections active + all 4 `*_prev_prod` intact. | Reverse all 4 pairs in reverse order (`dailymedevidence`, `rxnormdrugingredients`, `rxnormingredients`, `drugs`: `...` $\rightarrow$ `..._staging`, `..._prev_prod` $\rightarrow$ `...`), **restart backend** (clears `cachedStageState` back to `stage0_legacy_rxaui`), and re-verify `12,059` / `5,839` / `24,137` / `174`. | Stage 0 Baseline |

> [!CAUTION]
> **Archival Fallback (`20261219_073741`):** If any `*_prev_prod` collection is damaged or dropped, restore from the **production** backup collections (`drugs_backup_20261219_073741`, `rxnormingredients_backup_20261219_073741`, `rxnormdrugingredients_backup_20261219_073741`, `dailymedevidence_backup_20261219_073741`) or the verified local/offsite cold-storage archives (`backup_manifest_all_20261219_073741.json`). **Never** restore `dailymedevidence` from `dailymedevidence_staging_backup_20261219_073741` (stale `164` count) — the production backup holds all **`174`** labels.

---

## 7. Production Cutover GO / NO-GO Checklist

| Gate # | Operational Gate Description | Status | Evidence / Remaining Requirement |
| :---: | :--- | :---: | :--- |
| **G-1** | Maintenance window & separate cutover authorization | **BLOCKER** | Pending explicit user/leadership authorization. |
| **G-2** | Application write quiescence (HTTP 503, 0 writes) | **BLOCKER** | Execute inside approved maintenance window. |
| **G-3** | Host disk space & write permissions | **GO** | `109.38 GB` free on `D:\`; `backend/backups/cold_storage/` verified. |
| **G-4** | Live pre-cutover backup executed (`20261219_073741`) | **GO** | All `8` backup collections (`4` prod + `4` staging) created on Atlas. |
| **G-5** | Backup checksums, manifest & deep index verification | **GO** | `25` live cold-storage files verified (`backup_manifest_all_20261219_073741.json`), `22` non-`_id_` prod indexes (`9`/`6`/`9`/`2`). |
| **G-6** | Offsite / offline backup policy decision | **BLOCKER (POLICY)** | No paid cloud storage configured; `8/8` SHA-256 verified (`20261219_073741`) plus fresh complete 16-collection backup **`20261219_154814`** in `E:\EGISE Project Backup` (`49` files, `14.52 MB`, `16/16` SHA-256 verified). **`C:`, `D:`, and `E:` share physical SSD `Disk 0`** — choose external USB offline copy or explicit `Disk 0` + Atlas risk acceptance. |
| **G-7a** | Synthetic container restore rehearsal | **GO** | Verified in `aegis-mongo-test` (`drug_interaction_restore_test`). |
| **G-7b** | Real-data isolated restore rehearsal (`20261219_073741`) | **GO** | All `8` live archives (`84,408` docs, `45` indexes, text weights) verified in `aegis-mongo-test`. |
| **G-8** | Staging Dec 2026 enrichment & 10/10 verification | **GO** | `12,210` / `5,948` / `27,520` / `174`; `22` non-`_id_` indexes match prod semantically; `verifyStagingMigration.ts --phase dec2026` passed **10/10**. |
| **G-9** | Namespace-safe resolution, 17-collision guards & DDInter fix | **GO** | Backend **15/15** (Phase 10) + **9/9** (Phase 13) exit `0`; `interactionRoutes.ts:831,833` + `dist/routes/interactionRoutes.js:515,516` confirmed. |
| **G-10** | Retired August 2026 concept lifecycle sign-off | **PENDING** | Documented in Section 2b (`87` SBD + `143` SCD bridge rows, `44` INs, `70` SCDs retained; `isActive: true` confirmed untouched in Phase 13). |
| **G-11** | Render backend & frontend deploy + Step 4i restart | **GO (Runbook) / PENDING (Deploy)** | Render Web Service (`https://egise.onrender.com`) + Static Site identified (Section 5.6c); requires both DDInter & `Navbar.tsx` fixes + Step 4i restart post-rotation. |
| **G-12** | Frontend build, automated tests & visual smoke | **GO (7/7 Stage 0 Visual + Fix)** / **PENDING (Dec 2026 Live Spot-Check)** | Phase 13.1 passed **7/7** pages incl. `Navbar.tsx` mobile drawer re-test (`vite build` + `4/4` + `177/177` exit `0`). Spot-check live Dec 2026 brands + DDInter/TWOSIDES cards post-rotation. |
| **G-13** | Stage 3 live HTTP verification | **GO (Isolated 34/34)** / **PENDING (Post-Rotation)** | Pre-cutover isolated Stage 3 clone passed **34/34** HTTP checks (Phase 10); re-verify post-rotation inside maintenance window before reopening traffic. |
| **G-14** | Rollback matrix & fallback verified | **GO (Runbook)** | Section 6 updated with `dropTarget: false`, `20261219_073741`, `174` DailyMed guard, and restart step. |
| **G-15** | Release packaging of uncommitted fixes | **BLOCKER** | `49` modified + `30` untracked files (`29` intentional + stray untracked root `package-lock.json`, excluded) are uncommitted; `HEAD` (`92f803b`) lacks Phases 1–26 runtime files, `backend/data/aui_to_cui.json`, `mongoose@9.13.6`, security fixes, and `engines.node >=20.19.0`. Authorize selective commit/push or alternative deploy packaging before Render deploy. |

**OVERALL DECISION:** **CONDITIONAL GO — NOT AUTHORIZED FOR CUTOVER** (Blocked on G-1/G-2 authorization & maintenance window, G-6 backup/DR policy decision, G-10 retired-concept lifecycle sign-off, G-15 release packaging of uncommitted changes, G-11 Render deployment + Step 4i restart, G-12 post-rotation visual spot-check, and G-13 post-rotation live Stage 3 HTTP verification).

---

## 8. Change Log & Revision History

| Version | Date | Author | Description of Changes |
| :--- | :--- | :--- | :--- |
| **1.0** | 2026-10-09 | Engineering Audit | Initial readiness audit draft (contained naming inconsistencies). |
| **2.0** | 2026-10-09 | AEGIS Systems Team | Reconciled naming scheme (`*_backup_<TS>`, `*_prev_prod`); eliminated `*_backup_raw`; documented non-atomic rollback limitations. |
| **2.1** | 2026-10-09 | AEGIS Systems Team | Phase 2C-2A hardening: fail-fast source checks, deep index preservation, atomic archive export, isolated restore utility. |
| **2.2** | 2026-10-09 | AEGIS Systems Team | Distinguished synthetic rehearsal from pending live backup/restore; added quiescence protocol, recovery matrix, and GO/NO-GO gates. |
| **2.3** | 2026-12-12 | EGISE Phase 1 Team | Reconciled `dailymedevidence` (`164` → `174`), documented `rxAui` indexes and initial 3 collision IDs. |
| **2.4** | 2026-12-19 | EGISE Migration Team | Updated to completed Phases 2–9 status (`20261219_073741` live backup + isolated real-data restore verified, `12,210` / `5,948` / `27,520` / `174` counts, `22` non-`_id_` indexes, all `17` collision IDs); added Section 2b retired-concept inventory (`87` SBD + `143` SCD bridge rows, `44` INs, `70` SCDs, `isActive: true`, preservation policy); added Step 4i mandatory backend restart for `detectStage()` cache clearing; clarified `dropTarget: false`, `mongosh` syntax, and warning against `*_staging_backup_20261219_073741` (`164` DailyMed); recorded frontend build/test results and remaining Stage 3 live HTTP, live browser smoke, off-host replication, and authorization blockers. |
| **2.5** | 2026-12-19 | EGISE Migration Team | Recorded Phase 10 isolated Stage 3 runtime PASS (**34/34** HTTP tests, Section 5.5b), backend **15/15** and frontend **3/3** + build/CORS smoke results (Section 5.5c), DDInter lookup key bug fix in `interactionRoutes.ts:828-833` (Section 5.5a), Chrome DevTools visual browser limitation (`DevToolsActivePort ENOENT`), and two non-blocking alternate Nelkarmi term AUI `404` observations (`13094788`, `13094789` vs primary SBD AUI `13094787=200`, Section 5.5d). Updated remaining cutover blockers and G-6 backup policy wording (no paid AWS/GCS configured; local-only + in-cluster copies preserved). |
| **2.6** | 2026-12-19 | EGISE Migration Team | Added Phase 13 audit (`8/8` SHA-256 verified, `C:`/`D:`/`E:` single physical SSD `Disk 0` warning, Atlas `dbStats` `204.46 MB`, retired concepts confirmed `isActive: true`, `9/9` backend suites), Phase 13.1 manual visual verification (**7/7 PASS** on isolated Stage 0 local DB), and `Navbar.tsx` mobile drawer portal fix + re-test **PASS** (Section 5.6b). Documented confirmed **Render Web Service** (`https://egise.onrender.com`) + **Render Static Site** + **MongoDB Atlas** deployment mechanism (Section 5.6c), added precise 7-stage Production Cutover Checklist (Section 4), added Gate **G-15** for uncommitted working-tree changes (`35` modified, `26` untracked), and updated remaining approvals. |
| **2.7** | 2026-12-19 | EGISE Release Prep Team | Preserved all v2.6 content and updated release-preparation details for Phases 16–26: added `drugclassifications_staging` (`21,103` docs, `5/5` parity, Option A/B 5th-pair note), Q1–Q9/Q5 compliance fixes, Phase 22 security hardening (`helmet`, `CORS_ORIGIN`, rate limiting, JWT `HS256`/`iss`/`aud`/`>=32`-char secret, `MAX_INTERACTION_MEDICATIONS=20`, `DRUG_CLASSIFICATIONS_COLLECTION`), Phase 24 `mongoose@9.13.6`/`mongodb@7.9.1` upgrade (**`0` npm audit vulns** both sides, `32/32` suites green, `backend/Dockerfile` `node:22-alpine`), `backend/package.json` `engines.node: ">=20.19.0"`, complete 16-collection read-only backup **`20261219_154814`** in `E:\EGISE Project Backup` (`49` files, `14.52 MB`, `480,833` docs, `16/16` SHA-256 verified), updated Render env-var checklist & Atlas `24`-collection stats (`214.08 MB` data), and refreshed Gate **G-15** (`49` modified, `30` untracked incl. stray root `package-lock.json` excluded). |
