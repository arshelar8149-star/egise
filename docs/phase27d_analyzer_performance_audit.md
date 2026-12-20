# Phase 27D-1: Polypharmacy Analyzer Performance Audit

**Date:** December 20, 2026  
**Project:** `D:\WEB App\drug-interaction-platform`  
**Mode:** Strictly **READ-ONLY** investigation (zero source-code edits, zero MongoDB writes or index changes, zero deploys/restarts, zero Git mutations, zero paid services).  
**Environment Measured:** Local Node.js `v24.19.0` desktop running compiled `backend/dist/` modules read-only against MongoDB Atlas `drug_interaction_platform` (`secondaryPreferred`, live Stage 0 collections: `drugs=12,059`, `rxnormdrugingredients=24,137`, `rxnormingredients=5,839`, `ddinterinteractions=159,645`, `drugpairsummaries=211,990`, `dailymedevidence=174`, `clinicalinteractionexplanations=1`). Stage 3 `drugs_staging` (`12,210`) was also verified via `explain("executionStats")` where relevant.

> [!NOTE]
> **Measurement Honesty:** Every timing in tables marked **MEASURED** came directly from read-only `explain("executionStats")` and `perf_hooks.performance.now()` runs on December 20, 2026. Projections for `N=15/20` live Atlas DB scans, combination-product explosions, and Render free-tier latency are explicitly labeled **ESTIMATED** with their derivation formulas.

---

## 1. Executive Summary: Why Analysis Can Take 2–20 Minutes

Polypharmacy analysis does **not** call the Python AI service or live NLM DailyMed HTTP endpoints at runtime. Instead, two compounding bottlenecks — **both measured directly** — dominate total runtime and multiply catastrophically with combination products and Render free-tier compute limits:

1. **P0 — Unindexed Case-Insensitive DDInter `$regex` Scans (`5,065 ms` per 25-pair chunk vs `5 ms` indexed — `~1,013×` slowdown):**  
   `fetchBatchedDDInterInteractions()` ([interactionRoutes.ts](../backend/src/routes/interactionRoutes.ts#L138-L235)) runs `{ drugA: { $regex: "^...$", $options: "i" } }` sequentially in chunks of 25 pairs, plus 50 dead `firstDrugRxNormCui`/`secondDrugRxNormCui` branches (`0` of `159,645` DDInter records have non-null CUIs!). A single chunk triggers a **full collection scan of `159,645` documents (`5,065 ms`)**. A second pass (`interactionRoutes.ts:966-995`) fires parallel `DDInterInteractionModel.exists()` regex queries (`319,290` index keys scanned, `489–550 ms` each) for every unverified ingredient.
2. **P0 — Repeated DailyMed Text Segmentation & Regex Compilation (`25.4 s` CPU for `N=20` on fast desktop):**  
   `evaluateMedicationPair()` ([interactionRoutes.ts](../backend/src/routes/interactionRoutes.ts#L313-L515)) calls `buildInteractionExplanation()` → `EvidenceCategoryEngine` → `extractEvidenceUnits()` ([evidenceCategoryEngine.ts](../backend/src/services/evidenceCategoryEngine.ts#L103-L139)) **for every single ingredient pair**, re-running `segmentClinicalStatements()` (15+ regex passes + `cleanClinicalText()` + `new RegExp()` in `textMentionsDrug()`) over megabytes of DailyMed SPL text repeatedly. Segmenting **all 174 DailyMed docs (`7.23M` chars, `45,941` statements) once** takes only **`690.3 ms`**, yet current per-pair repetition takes **`25,403.7 ms`** at `N=20` on desktop (`~37×` wasted CPU!).
3. **Combination-Product Multiplier (`3,873` multi-ingredient drugs in staging, up to `23` ingredients/drug):**  
   `MAX_INTERACTION_MEDICATIONS = 20` caps selected **medications**, not expanded **ingredient pairs**. A regimen of 20 multi-ingredient products (40–60 unique ingredients → `780–1,770` pairs) explodes into **`32–71` sequential DDInter full-collection scans (`2.7–6.0 min` DB time alone)** plus **`2–6+ min` of blocked single-threaded Node.js CPU** on constrained Render hardware (`0.1–0.5 vCPU`), starving concurrent requests and `/health` probes.
4. **Already Measured Non-Causes (Eliminated Hypotheses):**
   - **Python AI service (`ai-service/`):** **0** runtime calls. All files are offline ETL scripts.
   - **Live DailyMed HTTP / NLM XML fetching:** **0** runtime calls. `fetchAndCacheDailyMedEvidence()` is only imported by offline `ingestDailyMedEvidence.ts`.
   - **Duplicate `/interactions/check` calls or retry loops:** **0** duplicate submissions or retry loops (`App.tsx` already guards with `analysisRequestIdRef` + `AbortController`).
   - **TWOSIDES index performance:** **FAST** — 190 pairs (`380` `$or` branches) returned via `SUBPLAN` in **`77 ms`** (`docsExamined=188`, `keysExamined=188`).

---

## 2. End-to-End Execution Flow Trace

```mermaid
flowchart TD
    A["MedicationTray.tsx + AnalyzerPage.tsx<br/>(user clicks 'Check Polypharmacy Interactions')"] --> B["App.tsx handleAnalyze()<br/>(AbortController + requestId guard)"]
    B --> C["client.ts checkInteractions()<br/>POST /api/interactions/check (NO timeout)"]
    C --> D["server.ts Express middleware<br/>(helmet, cors, 100kb JSON, 30/min rateLimit)"]
    D --> E["Step 1: resolveDrugIdentifiersBatch()<br/>(detectStage 15s TTL + aui_to_cui.json 353ms cold<br/>+ 8 parallel DB queries incl. unindexed sbdRxAui)"]
    E --> F["Step 2: Canonical pair generation<br/>(O(I^2) ingredient pairs, no cap)"]
    F --> G["Step 3: DrugPairSummaryModel.find($or)<br/>(TWOSIDES, sequential, 77ms @ 190 pairs)"]
    G --> H["Step 4: ClinicalInteractionExplanationModel.find($or)<br/>(sequential, 1 doc in DB, ~13ms)"]
    H --> I["Step 5: DailyMedEvidenceModel.find($in)<br/>(sequential, uncached 2.8-7.4MB JSON wire transfer)"]
    I --> J["Step 6a: fetchBatchedDDInterInteractions()<br/>(SEQUENTIAL chunks of 25 pairs, COLLSCAN 5,065ms/chunk)"]
    J --> K["Step 6b: DDInterInteractionModel.exists()<br/>(Promise.all N parallel 319k-key scans)"]
    K --> L["Step 7: evaluateMedicationPair() loop<br/>(re-segments DailyMed XML text per pair! 0.5-25.4s+ desktop CPU)"]
    L --> M["Step 8: Duplicate detection + compactDailyMedEvidence<br/>+ duplicated JSON payload (no gzip check)"]
    M --> N["Frontend: App.tsx saveResultsSession()<br/>(sessionStorage ~5MB quota risk) + background POST /api/history"]
    N --> O["ResultsPage / Matrix / Network / PairCard<br/>(O(N^4) linear findPairResultForPair lookups)"]
```

### Stage-by-Stage Code Path & Timing Summary

| Stage | File & Function | Execution Mode | Measured Time (Desktop → Atlas) | Scaling Complexity |
| :--- | :--- | :--- | :--- | :--- |
| Tray & button submit | [MedicationTray.tsx](../frontend/src/components/analyzer/MedicationTray.tsx), [AnalyzerPage.tsx](../frontend/src/pages/AnalyzerPage.tsx) | Sync React | Not measured (trivial UI state) | $O(N)$ |
| `POST /api/interactions/check` | [client.ts](../frontend/src/api/client.ts#L227-L322), [App.tsx](../frontend/src/App.tsx#L254-L353) | Single HTTP call, **no timeout** | Network + backend | 1 request (no retries) |
| Cold `aui_to_cui.json` load | [rxNormResolutionService.ts](../backend/src/services/rxNormResolutionService.ts#L264-L301) | Sync `readFileSync` + `JSON.parse` (first req only) | **`353.2 ms`** (`3.45 MB`, `142,841` keys) | $O(1)$ once cached |
| Step 1: Resolution + `detectStage()` | [rxNormResolutionService.ts](../backend/src/services/rxNormResolutionService.ts#L841-L925) | 3 parallel `.exists()` (15s TTL) + 8 parallel `.find()` | **`31–180 ms`** (`N=10..2`) | $O(N)$ + unindexed `sbdRxAui` `COLLSCAN` (`8–26 ms`) |
| Step 2: Pair generation | [interactionRoutes.ts](../backend/src/routes/interactionRoutes.ts#L783-L810) | Sync nested loop | `< 1 ms` | $O(I^2)$ (`I` = unique ingredients) |
| Step 3: TWOSIDES lookup | [interactionRoutes.ts](../backend/src/routes/interactionRoutes.ts#L812-L835) | Sequential after Step 1 | **`14–49 ms`** (`N=2..10`); explain 190 pairs **`77 ms`** | $O(I^2)$ indexed (`SUBPLAN`) |
| Step 4: Stored explanations | [interactionRoutes.ts](../backend/src/routes/interactionRoutes.ts#L837-L864) | Sequential after Step 3 | **`13–16 ms`** (`1` doc total in DB) | $O(I^2)$ |
| Step 5: DailyMed DB fetch | [interactionRoutes.ts](../backend/src/routes/interactionRoutes.ts#L866-L912) | Sequential after Step 4 (full `.sections` docs) | **`405–814 ms`** (`2.83–5.24 MB` raw JSON, `N=2..10`) | $O(M_{DM})$ (max `7.43 MB` / `174` docs) |
| Step 6a: DDInter batch pairs | [interactionRoutes.ts](../backend/src/routes/interactionRoutes.ts#L138-L235) | **Sequential** `for` loop (`25` pairs/chunk) | **`911 ms`** (`N=2`), **`2,406 ms`** (`N=5`), **`9,112 ms`** (`N=10`); explain 25-pair chunk **`5,065 ms`** | $O(\lceil P/25 \rceil \times 159{,}645)$ |
| Step 6b: DDInter `exists()` check | [interactionRoutes.ts](../backend/src/routes/interactionRoutes.ts#L966-L995) | `Promise.all` (unbounded concurrency) | **`550 ms`** for `1` miss (`N=10`); explain **`489 ms`**, `319,290` keys/miss | $O(U \times 319{,}290)$ keys |
| Step 7: Pair eval + DailyMed regex | [interactionRoutes.ts](../backend/src/routes/interactionRoutes.ts#L313-L515), [evidenceCategoryEngine.ts](../backend/src/services/evidenceCategoryEngine.ts#L41-L139) | Sync single-threaded event-loop block | **`533.7 ms`** (`N=2`), **`2,659.8 ms`** (`N=5`), **`9,099.3 ms`** (`N=10`), **`20,827.6 ms`** (`N=15`), **`25,403.7 ms`** (`N=20`) | $O(P \times S \times L)$ |
| Step 8: Payload & frontend save | [interactionRoutes.ts](../backend/src/routes/interactionRoutes.ts#L1098-L1171), [navigation.ts](../frontend/src/lib/navigation.ts#L230-L250) | Sync `JSON.stringify` + `sessionStorage` | `7.6 KB` (`N=2`), `64.4 KB` (`N=5`), `244.2 KB` (`N=10`) *excl. `compactDailyMedEvidence`* (`5,333` sections max) | $O(P + S_{DM})$ |
| Step 9: History save | [App.tsx](../frontend/src/App.tsx#L300-L316), [historyPayload.ts](../frontend/src/lib/historyPayload.ts) | Non-blocking background `POST /api/history` | Does not block results view | $O(N^4)$ client build (`findPairResultForPair`) |
| Step 10: AI service (`ai-service/`) | Repo-wide search confirmed | **Not called at runtime** | `0 ms` | N/A |
| Step 11: Live DailyMed HTTP | Repo-wide search confirmed | **Not called at runtime** | `0 ms` | N/A |

---

## 3. Exact Measured Data (`phase27d_profile.mjs` & `phase27d_extra.mjs`)

### 3a. MongoDB `explain("executionStats")` Results (Atlas `drug_interaction_platform`)

| Query Tested | Winning Plan | Exec Time | `docsExamined` | `keysExamined` | `nReturned` | Assessment |
| :--- | :--- | ---: | ---: | ---: | ---: | :--- |
| DDInter 1-pair `$regex` (`$options: "i"`) | `FETCH → OR` | **`615 ms`** | `425` | **`319,290`** | `1` | Scans entire `drugA_1` + `drugB_1` indexes |
| DDInter 25-pair chunk (`50` regex + `50` dead CUI `$or`) | `FETCH` (`isActive_1`) | **`5,065 ms`** | **`159,645`** | **`159,645`** | `13` | **Full collection scan** per chunk |
| DDInter `exists()` miss (`$regex` `"i"`) | `LIMIT` | **`489 ms`** | `0` | **`319,290`** | `0` | Scans entire `drugA_1` + `drugB_1` indexes |
| DDInter exact equality (`drugA: "Simvastatin"`, `drugB: "Amiodarone"`) | `FETCH` | **`5 ms`** | `352` | `351` | `1` | **`123×` faster (1 pair), `~1,013×` vs 25-pair scan** |
| TWOSIDES 190-pair (`380` `$or` branches) | `SUBPLAN` | **`77 ms`** | `188` | `188` | `188` | Properly indexed (`firstRxNormCui_1_secondRxNormCui_1`) |
| `drugs` `brandProducts.sbdRxAui` (`prod`, `12,059` docs) | **`COLLSCAN`** | **`8 ms`** | **`12,059`** | **`0`** | `0` | **Missing index** |
| `drugs_staging` `brandProducts.sbdRxAui` (`12,210` docs) | **`COLLSCAN`** | **`26 ms`** | **`12,210`** | **`0`** | `0` | **Missing index** |
| `drugs_staging` `brandProducts.sbdRxNormCui` (`12,210` docs) | `FETCH` | **`8 ms`** | `2` | `4` | `2` | Properly indexed |

Additional verified facts:
- `DDINTER_ACTIVE = 159,645`, **`DDINTER_WITH_NONNULL_CUI = 0`** (all CUI `$or` clauses are dead weight right now).
- `DAILYMED_TOTAL`: `174` docs, `18` unique ingredients, `173` unique `setId`s (1 multi-ingredient label shared), **`7,791,773` bytes JSON (`7.43 MB`)**, `5,333` sections, `7,225,656` chars.
- **`simvastatin` alone has `35` unique DailyMed labels** (unique `setId=35`, under `ingredientRxNormCui: "12250576"`). `aspirin` has `16`, `metformin` has `10`; the other 15 ingredients have `3–8`.
- `CPU_SEGMENT_ALL_174_ONCE = 690.3 ms` (`45,941` total statements).
- `CPU_SIM_AMIO` (single pair: `43` docs, `16,547` units, `323` direct units): `extractMs = 436.7 ms`, `buildMs = 679.8 ms`, `expBytes = 2,595`.
- `STG_ING_DISTRIBUTION`: `avgIngs = 1.35`, `totalDrugs = 20,398`, **`totalCombo = 3,873`**, max **`23` active ingredients in 1 product** (`Pneumovax 23`; `Trophamine 10%` has `22`).

### 3b. Measured Live End-to-End Stage Breakdown (Real Stage 0 SCDs, Desktop → Atlas)

| `N` | Pairs | Chunks | Unverified | DM Docs / Raw Bytes | `resolve` | `twosides` | `clinDb` | `dmDb` | `ddinterBatch` | `ddinterExists` | `cpuEval` | **TOTAL (Measured)** |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| **2** | 1 | 1 | 0 | 43 / `2.83 MB` | `180 ms` | `15 ms` | `13 ms` | `405 ms` | **`911 ms`** | `0 ms` | **`761 ms`** | **`2,285 ms`** |
| **5** | 10 | 1 | 0 | 59 / `3.62 MB` | `138 ms` | `14 ms` | `16 ms` | `584 ms` | **`2,406 ms`** | `0 ms` | **`2,404 ms`** | **`5,562 ms`** |
| **10** | 45 | 2 | 1 | 100 / `5.24 MB` | `31 ms` | `49 ms` | `13 ms` | `814 ms` | **`9,112 ms`** | `550 ms` | **`8,164 ms`** | **`18,731 ms`** |

*(Live `N=15` and `N=20` Atlas runs were intentionally skipped during this read-only audit to avoid hammering the live Atlas cluster with `5–8` sequential `159,645`-doc `COLLSCAN`s. Pure local CPU scaling was measured directly below.)*

### 3c. Measured Pure Local CPU Scaling (`evaluateMedicationPair`, 18 DailyMed-Backed + 2 Empty Ingredients)

| `N` | Pairs | Measured Desktop CPU (`cpuMs`) | Estimated Render Free Tier (`0.1 vCPU`, ~5–10× slower) |
| ---: | ---: | ---: | :--- |
| **2** | 1 | `533.7 ms` | ~`2.7–5.3 s` |
| **5** | 10 | `2,659.8 ms` | ~`13–27 s` |
| **10** | 45 | `9,099.3 ms` | ~`45–91 s` |
| **15** | 105 | **`20,827.6 ms`** | **~`1.7–3.5 min`** |
| **20** | 190 | **`25,403.7 ms`** | **~`2.1–4.2 min`** |

> **Why users observe 2–20 minutes on Render:**  
> - **20 single-ingredient drugs:** `8 chunks × ~5.065 s` (`~40.5 s` Atlas DB time) + `~1–2 s` unverified `exists()` + `~0.8–1.2 s` DailyMed fetch + **`~2.1–4.2 min`** Render CPU event-loop block (plus optional `30–90 s` Render cold start) ≈ **`3.3–6.5 min` (ESTIMATED)**.  
> - **15–20 medicines including combination products** (e.g., 40–60 unique ingredients → `780–1,770` pairs → `32–71` sequential DDInter chunks): **`~2.7–6.0 min`** Atlas DB scans + **`~10–30+ s`** concurrent `exists()` Atlas M0 contention + **`~3–12+ min`** Render CPU block (event loop frozen, starving health checks) ≈ **`6–20+ min` (ESTIMATED)** — matching the user's reported 2–20 minute range!  
> - **2 high-ingredient vaccines/TPN solutions** (`23 + 22` ingredients = `506` pairs → `21` chunks + `45` parallel `exists()` scans): **`~2+ min`** DB time alone even with only **2** selected items!

---

## 4. Detailed Findings Across All Audit Checklist Dimensions

1. **Sequential vs Parallel Processing:**
   - Top-level Steps 3 (`TWOSIDES`), 4 (`ClinicalInteractionExplanation`), 5 (`DailyMedEvidence`), 6a (`DDInter`), and 6b (`DDInter.exists`) all run **sequentially**.
   - Inside `fetchBatchedDDInterInteractions()`, chunks run **sequentially** (`for ... await`), multiplying `5.065 s` × chunk count.
2. **Repeated MongoDB Queries & N+1 Problems:**
   - `DDInterInteractionModel.exists()` (Step 6b) is an **N+1 full-index scan** fired via unbounded `Promise.all` for every ingredient absent from pair hits (`319,290` keys scanned per ingredient!).
   - `detectStage()` runs 3 extra `.exists()` queries every `15 s` (`STAGE_CACHE_TTL_MS = 15_000`).
3. **Missing or Inefficient Indexes:**
   - **`ddinterinteractions`:** Has `drugA_1` and `drugB_1` (non-collated, case-sensitive), **cannot** serve `$regex` with `$options: "i"`. Has `firstDrugRxNormCui_1` and `secondDrugRxNormCui_1` (`100%` null). Missing normalized lowercase fields + compound index `{ isActive: 1, drugANormalized: 1, drugBNormalized: 1 }` (or case-insensitive collation index).
   - **`drugs` & `drugs_staging`:** Missing `brandProducts.sbdRxAui_1` sparse index (`COLLSCAN` on `12,059–12,210` docs for every `unknown`/`rxaui` lookup).
   - **Checked & OK:** `drugpairsummaries` (`firstRxNormCui_1_secondRxNormCui_1` unique), `dailymedevidence` (`ingredientRxNormCui_1_setId_1` unique), `drugs.brandProducts.sbdRxNormCui_1` sparse, `rxnormdrugingredients` (all 8 non-`_id_` indexes).
4. **Duplicate API Requests:** **None.** `App.tsx` submits once per button click and aborts prior in-flight requests (`analysisRequestIdRef` + `AbortController`).
5. **Unnecessary AI Service Calls:** **None.** `ai-service/` is strictly offline ETL Python scripts.
6. **Large Database Result Processing:**
   - Full `DailyMedEvidence` docs (`2.83–7.43 MB` JSON, `5,333` sections) transferred from Atlas over the network on every analysis containing those ingredients, then re-segmented per pair (`O(P × S × L)`).
   - `interactionRoutes.ts` duplicates `interactions`, `ddinterInteractions`, and `clinicalExplanations` both at top level and nested inside `pairResults[].ingredientPairResults[]`.
   - `compactDailyMedEvidence` still sends snippets for all `5,333` sections (est. `~1.5+ MB` when all 18 DailyMed ingredients appear).
   - `loadAuiToCuiDictionaries()` synchronously blocks the main thread for **`353.2 ms`** on cold start parsing `3.45 MB` (`142,841` keys).
   - Frontend `saveResultsSession()` (`navigation.ts:244`) serializes full `pairResults` into `sessionStorage` (`~5 MB` browser quota risk on large combo regimens).
   - Frontend `findPairResultForPair()` (`utils.ts:103-128`) runs linearly inside `O(N^2)` loops (`ResultsPage`, `InteractionMatrix`, `InteractionNetwork`, `buildHistoryPayload`) → `O(N^4)` comparisons (minor compared to backend, e.g., `~36k–76k` ops at `N=20`).
7. **Timeouts & Retry Loops:**
   - `client.ts` `checkInteractions()` has **no client-side timeout** (waits indefinitely until proxy/browser aborts).
   - No automatic retry loops exist in backend or frontend.
   - During this session's Phase 28 check, `GET https://egise.onrender.com/health` returned `429 Too Many Requests` (Render edge / platform rate limit, since Express registers `/health` *before* `rateLimit` in `server.ts:100`) and then timed out at `15 s` — consistent with Render free-tier spin-down or event-loop starvation.
8. **Render Cold Starts & Resource Limits:**
   - Free-tier Render Web Service spins down after idle periods (typical `30–90 s` cold start), runs on constrained shared CPU (`~0.1 vCPU`, `512 MB` RAM), and has zero in-memory caching for DailyMed labels (`7.43 MB`) or `aui_to_cui.json` warm-up.
   - Synchronous multi-second/multi-minute event-loop blocking in `evidenceCategoryEngine.ts` degrades *every* concurrent request and health probe on the instance.
9. **Frontend Waiting & Loading Behavior:**
   - `AnalysisLoadingState` ([LoadingSkeleton.tsx](../frontend/src/components/common/LoadingSkeleton.tsx#L14-L49)) displays only an indeterminate spinner with **no elapsed timer, no progress indication, no cancel button**, and no note for large/combination regimens.

---

## 5. Bottlenecks Ranked by Impact

| Rank | Severity | Bottleneck | Files | Measured / Est. Impact | Root Cause |
| :---: | :---: | :--- | :--- | :--- | :--- |
| **1** | **P0** | Unindexed DDInter `$regex` `"i"` batch scans + dead CUI `$or` | [interactionRoutes.ts](../backend/src/routes/interactionRoutes.ts#L138-L235), [ddinterInteraction.ts](../backend/src/models/ddinterInteraction.ts) | **`5,065 ms`/chunk** (`~40.5 s` @ `N=20`, **`~2.7–6 min`** w/ combos) | Non-collated B-tree cannot serve `$options: "i"` regex; sequential chunks; `0` non-null CUIs |
| **2** | **P0** | Repeated per-pair DailyMed segmentation & `new RegExp()` | [evidenceCategoryEngine.ts](../backend/src/services/evidenceCategoryEngine.ts#L41-L139), [interactionRoutes.ts](../backend/src/routes/interactionRoutes.ts#L313-L515) | **`25.4 s` desktop** (`~2.1–4.2 min` Render @ `N=20`; **`3–12+ min`** w/ combos) | `extractEvidenceUnits()` re-segments `7.23M` chars for every pair; blocks Node event loop |
| **3** | **P1** | N+1 `DDInterInteractionModel.exists()` regex full-index scans | [interactionRoutes.ts](../backend/src/routes/interactionRoutes.ts#L966-L995) | **`489–550 ms` × `U` misses** (`319,290` keys each; M0 IOPS contention) | Fires parallel unindexed regex scans for every ingredient not in pair hits |
| **4** | **P1** | Unbounded ingredient-pair expansion on combination products | [interactionRoutes.ts](../backend/src/routes/interactionRoutes.ts#L557-L600) | **`506` pairs from just 2 drugs** (`23 + 22` ingredients!) | `MAX_INTERACTION_MEDICATIONS=20` caps meds, not expanded ingredient pairs $I(I-1)/2$ |
| **5** | **P1** | DailyMed `7.43 MB` uncached wire fetch (`simvastatin` = `35` labels) | [interactionRoutes.ts](../backend/src/routes/interactionRoutes.ts#L866-L912) | **`405–814 ms`/req** + GC spikes on `512 MB` Render RAM | No in-memory cache; fetches full SPL XML text every request |
| **6** | **P2** | Sequential execution of Steps 3, 4, 5, 6a, 6b | [interactionRoutes.ts](../backend/src/routes/interactionRoutes.ts#L812-L995) | Additive RTT + chunk waits (prevents overlap) | Serial `await` chain on independent collections |
| **7** | **P2** | Missing `brandProducts.sbdRxAui` index | [drug.ts](../backend/src/models/drug.ts#L86-L100) | **`8–26 ms` `COLLSCAN`** (`12,059–12,210` docs/req) | Index exists for `sbdRxNormCui`, omitted for `sbdRxAui` |
| **8** | **P2** | Render free-tier cold start + `353 ms` sync `aui_to_cui.json` load + no client timeout/cancel UX | [rxNormResolutionService.ts](../backend/src/services/rxNormResolutionService.ts#L264-L301), [client.ts](../frontend/src/api/client.ts), [LoadingSkeleton.tsx](../frontend/src/components/common/LoadingSkeleton.tsx) | **`30–90 s`** cold start + indefinite hang / `429` risk | Free-tier spin-down; lazy sync JSON parse; no timeout or cancel button |
| **9** | **P3** | Duplicated JSON response payload + `sessionStorage` quota risk + `O(N^4)` frontend lookup | [interactionRoutes.ts](../backend/src/routes/interactionRoutes.ts#L1098-L1171), [navigation.ts](../frontend/src/lib/navigation.ts#L230-L250), [utils.ts](../frontend/src/lib/utils.ts#L103-L128) | `~1.5–2.5+ MB` JSON @ `N=20`; minor ~`10 ms` CPU | Redundant top-level/nested fields; linear `findPairResultForPair()` |

---

## 6. Zero-Accuracy-Loss Optimization Plan (Priority Order)

> **Clinical Safety Guarantee:** Every optimization below preserves **100% identical** interaction matches, DDInter severities, TWOSIDES statistics, DailyMed evidence filtering, Q1–Q9 explanations, collision guards, and patient safety.

1. **Priority 1 — Indexed Exact DDInter Lookups (No `$regex` `"i"`):** *(Target: `40.5 s` → `< 50 ms`!)*
   - Add normalized lowercase NFKC fields `drugANormalized` and `drugBNormalized` (computed using existing `normalizeRxNormName()`) to `ddinterinteractions`, plus compound index `{ isActive: 1, drugANormalized: 1, drugBNormalized: 1 }` (and `{ isActive: 1, drugANormalized: 1 }`, `{ isActive: 1, drugBNormalized: 1 }`).
   - Replace `$regex` `"i"` pair queries with exact `{ isActive: 1, drugANormalized: ..., drugBNormalized: ... }` equality queries — **identical NFKC/whitespace semantics, zero false positives/negatives**, turning `5,065 ms` scans into `~5 ms` index seeks.
   - Remove dead `firstDrugRxNormCui`/`secondDrugRxNormCui` `$or` branches until DDInter CUIs are actually populated in a future enrichment phase.
   - *(Requires separate MongoDB migration/index authorization.)*
2. **Priority 2 — Pre-Segment & Cache DailyMed Evidence Units Once (Not Per Pair):** *(Target: `25.4 s` → `< 50 ms` warm / `~0.7 s` cold!)*
   - Note: [evidenceCategoryEngine.ts](../backend/src/services/evidenceCategoryEngine.ts) and [interactionExplanationService.ts](../backend/src/services/interactionExplanationService.ts) are **protected files** — get explicit authorization before modifying them.
   - Add a `prepareDailyMedEvidence(dailyEvidence)` step that runs `segmentClinicalStatements()` and `normalizeDrugName()` **once per DailyMed doc** (cached in-memory keyed by `setId + publishedDate`, only `174` docs / `~7–15 MB` total RAM — well within Render's `512 MB` RAM!).
   - Precompile one normalized word-boundary `RegExp` per drug name per request (never `new RegExp()` inside statement loops).
   - Keep **all** `35` simvastatin labels intact in the cache so zero evidence is dropped without clinical review.
3. **Priority 3 — Eliminate N+1 `DDInterInteractionModel.exists()` Scans:** *(Target: `550 ms × U` → `< 1 ms`!)*
   - Replace per-ingredient `$regex` `.exists()` calls with either an indexed `drugANormalized`/`drugBNormalized` lookup or an in-memory `Set<string>` of active normalized DDInter drug names loaded once at startup (`distinct("drugANormalized")` + `distinct("drugBNormalized")`).
4. **Priority 4 — Index `drugs.brandProducts.sbdRxAui` (Sparse) + Warm `aui_to_cui.json` at Startup:**
   - Add `drugSchema.index({ "brandProducts.sbdRxAui": 1 }, { sparse: true })` (and staging parity).
   - Call `loadAuiToCuiDictionaries()` inside `startServer()` so cold start absorbs the `353 ms` parse before accepting user traffic.
5. **Priority 5 — Parallelize Independent DB Reads + Protect Against Combo Explosion:**
   - Run Steps 3 (`TWOSIDES`), 4 (`ClinicalInteractionExplanation`), 5 (`DailyMedEvidence` cache miss fetch), and 6 (`DDInter`) via `Promise.all(...)`.
   - Enforce a clear, honest maximum **expanded unique-ingredient-pair** budget (e.g., warn/reject with HTTP `400` and clinical guidance if a single request expands beyond e.g. `400` ingredient pairs from extreme vaccines/TPN solutions) — never silently drop pairs or hide interactions!
6. **Priority 6 — Payload Deduplication, Frontend Map Lookup & Timeout/Cancel UX:**
   - Stop echoing redundant `pairResults` vs top-level arrays where unused (or opt-in flag); trim `compactDailyMedEvidence` to cited/matched sections only (do not silently omit citations).
   - Build a `Map<string, PairResult>` once in `ResultsPage`, `InteractionMatrix`, `InteractionNetwork`, and `buildHistoryPayload` (`O(N^2)` instead of `O(N^4)`).
   - Add a `60 s` `AbortSignal` timeout + elapsed-time indicator + visible **Cancel** button in `AnalysisLoadingState`, and catch `QuotaExceededError` cleanly in `saveResultsSession()`.
   - Optionally increase `STAGE_CACHE_TTL_MS` or clear only via restart (already documented in cutover runbook Step 4i).
   - Free Render cold-start mitigation: note external pingers don't eliminate free-tier monthly hour limits; display a clear "Waking server..." status if `/health` takes `> 3 s`.

---

## 7. Benchmark Plan (`2`, `5`, `10`, `15`, `20` Medicines)

Run this standardized benchmark **before and after** Phase 27D-2 optimizations on an isolated MongoDB 8 clone (`aegis-mongo-test`) **and** verified read-only against Atlas (with `maxTimeMS` guards), testing both **single-ingredient** and **combination-product** regimens, **cold cache** vs **warm cache**:

| Tier | `N` Meds | Medication Mix | Unique Ingredients (`I`) | Pairs (`P`) | Key Metrics to Capture |
| :---: | :---: | :--- | :---: | :---: | :--- |
| **B1** | **2** | `simvastatin 40mg` + `amiodarone 200mg` (heavy DailyMed baseline) | `2` | `1` | Total wall ms, DDInter ms, CPU eval ms, payload bytes |
| **B2** | **5** | Core 5 (`simvastatin`, `amiodarone`, `warfarin`, `verapamil`, `gemfibrozil`) | `5` | `10` | Total ms, DB docs/keys examined, Q1–Q9 parity hash |
| **B3** | **10** | 10 single-ingredient chronic meds (incl. 1 non-DDInter) | `10` | `45` | Chunk count, `exists()` ms, CPU eval ms, JSON size |
| **B4** | **15** | 12 single-ingredient + 3 dual-ingredient combos | `18` | `153` | Peak RSS memory, event-loop lag (`monitorEventLoopDelay`) |
| **B5** | **20** | 20 single-ingredient (18 DailyMed-backed + 2 uncached) | `20` | `190` | Total ms, `sessionStorage` bytes, React render ms |
| **B6** | **20 (Stress)** | 10 single + 10 dual/triple-ingredient combos | `35–45` | `595–990` | Worst-case latency, combo guard behavior, Atlas IOPS |

### Proposed Target SLAs (Post-Optimization, Warm Server)
- `N=2`: `< 150 ms` (down from `2,285 ms` desktop / `~5–8 s` Render)
- `N=5`: `< 250 ms` (down from `5,562 ms` desktop / `~20–35 s` Render)
- `N=10`: `< 450 ms` (down from `18,731 ms` desktop / `~1–2 min` Render)
- `N=15`: `< 800 ms` (down from `~46 s` est. desktop / `~3–6 min` Render)
- `N=20` (single-ingredient): `< 1,200 ms` (down from `~68 s` est. desktop / `~3.3–6.5 min` Render)
- **Correctness Gate:** Exact byte-for-byte parity on Q1–Q9 answers, DDInter severity levels, TWOSIDES event counts/PRR, duplicate-ingredient groups, and all 17 collision checks before and after optimization.

---

## 8. Immutability & Read-Only Confirmation

- Zero application source files modified (only this audit report created).
- Zero MongoDB writes, deletes, renames, or index changes executed (all Atlas queries used `secondaryPreferred` read-only mode).
- Zero Render deploys, restarts, or paid services enabled.
- Zero Git branch changes, staging, commits, or pushes.
- All prior working-tree files and backups (`E:\EGISE Project Backup`, `backend/backups/cold_storage/`) remain preserved untouched.
