# AEGIS System Architecture

AEGIS (Drug Interaction & Polypharmacy Platform) is structured into separate frontend, backend, offline AI/data-preprocessing, and MongoDB database layers.

## High-Level Component Diagram

```mermaid
flowchart TB
    User["User / Clinician Browser"]

    subgraph FE["Frontend (frontend/) — React 19 + TypeScript + Vite + Tailwind v4"]
        UI["Pages: Home, Analyzer, Results, Matrix, Network,\nDrug Info, Evidence Center, Reports, Dashboard, History, Profile, Auth"]
        Client["API Client (client.ts)\nBearer JWT, 60s AbortController, single-shot 401 handler"]
        UI --> Client
    end

    subgraph BE["Backend (backend/) — Node.js 20.19+/22 + Express 5 + Mongoose 9"]
        MW["Security Middleware\nHelmet, strict CORS allowlist, 100 KB JSON limit, 4 rate-limit tiers"]
        AuthR["/api/auth/*\nregister, login, me"]
        DrugR["/api/drugs/*\nsearch (prefix + broad + tokenized AND), details"]
        IntR["/api/interactions/check\nmax 20 meds, max 400 ingredient pairs"]
        HistR["/api/history/*\nprotected CRUD scoped to req.user.id"]
        HealthR["/health\nMongoDB connectivity check"]

        subgraph Services["Domain Services & Bounded Caches"]
            RxRes["RxNorm Resolution Service\nStage 3 canonical CUI + 17 collision guards"]
            DupIng["Duplicate Ingredient Service\nExact RxCUI overlap"]
            Eng["Evidence Category Engine & Explanation Service\nCanonical Q1-Q9 + consolidated Evidence & Sources"]
            ClassMatch["Evidence Class Matcher\nclassPhraseRegexCache (LRU 512)"]
            DrugInfo["Drug Information Service\ndrugInfoDailyMedCache (LRU 64, 10m TTL)"]
            DMLive["DailyMed REST Service\nliveDailyMedCache (LRU 256, 30m TTL)"]
            Caches["In-Process Caches\ndailyMedRawCache (LRU 256 / 12 MiB, 10m TTL)\nsegmentationCache (LRU 256), drugMatcherCache (LRU 512)\nDDInter capability (60s) & name-set (10m)"]
        end

        MW --> AuthR
        MW --> DrugR
        MW --> IntR
        MW --> HistR
        MW --> HealthR
        DrugR --> RxRes
        DrugR --> DrugInfo
        IntR --> RxRes
        IntR --> DupIng
        IntR --> Eng
        Eng --> ClassMatch
        IntR --> Caches
        DrugInfo --> DMLive
    end

    subgraph DB["MongoDB Atlas — drug_interaction_platform (autoIndex: false)"]
        ColDrugs["drugs (12,210)"]
        ColIng["rxnormingredients (5,948)"]
        ColBridge["rxnormdrugingredients (27,520)"]
        ColDD["ddinterinteractions (159,645)"]
        ColTS["drugpairsummaries (211,990)"]
        ColDM["dailymedevidence (174)"]
        ColCls["drugclassifications (19,580)"]
        ColExp["clinicalinteractionexplanations (1)"]
        ColUsers["users & interactionhistories"]
    end

    subgraph External["External Public-Domain Data"]
        NLM["NLM DailyMed REST v2 (read-only fallback)"]
        Offline["Offline Pipelines (ai-service/ Python scripts\n& backend/src/scripts/ dry-run-by-default importers)"]
    end

    subgraph AI["AI Service Scaffold (ai-service/) — Python 3.12 + FastAPI"]
        AISvc["/health endpoint only\n(not called by backend runtime)"]
    end

    User --> UI
    Client -->|"HTTPS JSON + Bearer JWT"| MW
    AuthR --> ColUsers
    HistR --> ColUsers
    DrugR --> ColDrugs
    DrugR --> ColCls
    DrugR --> ColDM
    IntR --> ColDD
    IntR --> ColTS
    IntR --> ColDM
    IntR --> ColExp
    RxRes --> ColDrugs
    RxRes --> ColIng
    RxRes --> ColBridge
    DMLive --> NLM
    Offline -.->|"dry-run by default"| DB
```

## Runtime Interaction Analysis Flow (`POST /api/interactions/check`)

```mermaid
flowchart LR
    Req["POST /api/interactions/check\n(2-20 medications)"] --> Val["Validate caps & namespaces\n(<=20 meds, <=400 ingredient pairs)"]
    Val --> Res["Resolve Stage 3 canonical RxCUI\n(protect 17 RxCUI/RxAUI collisions)"]
    Res --> Dup["Detect exact duplicate\nactive ingredients"]
    Res --> Parallel["Parallel Evidence Retrieval\nDDInter (batched 25, conc. 4)\nTWOSIDES (bidirectional $or)\nDailyMed (metadata-validated LRU)\nRxClass (approved public domain)"]
    Parallel --> Explain["Generate Q1-Q9 Explanation\n(Q5 combines symptoms + warnings;\n0 per-question source footers)"]
    Explain --> Resp["JSON Response + Consolidated\nEvidence & Sources"]
```

## Key Architectural & Safety Guardrails

- **Database safety:** Mongoose runs with `autoIndex: false` in runtime (`backend/src/database.ts`). Schema/index changes and data imports occur only via explicit, dry-run-by-default scripts.
- **Public-domain licensing:** Approved sources only (FDA EPC, VA, MED-RT MOA/PE, DailyMed with NLM attribution, openFDA CC0). SNOMED CT and WHO ATC are excluded.
- **Canonical `Q1`–`Q9` contract:** Every explanation returns exactly nine questions, combining symptoms, effects, and warning signs in `Q5`, with zero per-question source footers and one consolidated **Evidence & Sources** section.
- **Security layers:** `x-powered-by` disabled, `helmet()`, fail-closed `CORS_ORIGIN` allowlist, `100 KB` JSON limit, `HS256` JWT (`≥32`-char secret, placeholder blocklist, `iss`/`aud`), `bcryptjs` with `72`-byte UTF-8 check, and `express-rate-limit` (`auth: 20/15m`, `search: 60/m`, `interaction: 30/m`, `general: 120/m`).
- **Memory-bounded caches:**

| Cache | Location | Entry Cap | Byte Cap / TTL |
|---|---|---|---|
| `dailyMedRawCache` | `backend/src/routes/interactionRoutes.ts` | `256` | `12 MiB` estimated UTF-16 budget, `10m` TTL (LRU) |
| `classPhraseRegexCache` | `backend/src/services/evidenceClassMatcher.ts` | `512` | Compiled `RegExp` LRU |
| `segmentationCache` | `backend/src/services/evidenceCategoryEngine.ts` | `256` | LRU with content/version invalidation |
| `drugMatcherCache` | `backend/src/services/evidenceCategoryEngine.ts` | `512` | LRU |
| `liveDailyMedCache` | `backend/src/services/dailymedService.ts` | `256` | `30m` TTL (LRU) |
| `drugInfoDailyMedCache` | `backend/src/services/drugInformationService.ts` | `64` | `10m` TTL (LRU) |

## Deployment Topology

- **Frontend:** Render Static Site (`aegis-app`, `VITE_API_BASE_URL` points to backend HTTPS origin).
- **Backend:** Render Web Service (`egise`, `NODE_VERSION=22`, `NODE_ENV=production`, `DRUG_CLASSIFICATIONS_COLLECTION=drugclassifications`, `CORS_ORIGIN` set to frontend HTTPS origin).
- **Database:** MongoDB Atlas (`drug_interaction_platform`).
- **Local development:** Frontend on `:5173`, Backend on `:4010` via `scripts/start-aegis-local.ps1` (avoids port `3000`/`3001` conflicts).
