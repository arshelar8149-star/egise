# AEGIS — Drug Interaction & Polypharmacy Platform

AEGIS is a full-stack drug interaction screening, pharmacovigilance, and medication reference platform grounded in canonical December 2026 RxNorm identifiers (`stage3_canonical_rxcui`), DDInter 2.0, TWOSIDES (nSIDES), FDA DailyMed SPL labels, and approved NLM RxClass therapeutic classifications.

## Architecture

- `frontend/` — React 19, TypeScript, Vite, and Tailwind CSS v4 web client (`Drug Analyzer`, `Interaction Matrix`, `Interaction Network`, `Drug Information`, `Evidence Center`, `Reports`, `Dashboard`, `History`, `Profile`, auth).
- `backend/` — Node.js 20.19+/22, Express 5, TypeScript, and Mongoose 9 API service (`autoIndex: false`).
- `ai-service/` — Python 3.12 / FastAPI service scaffold (`/health` active) plus standalone offline data-preprocessing scripts.
- `database/` — Database documentation (MongoDB Atlas in production: `drug_interaction_platform`).
- `docs/` — Operational runbooks, cutover assessments, and performance audits.
- `tests/` — Cross-service and frontend regression/gate test suites.

## Active Production Data Model (`drug_interaction_platform`)

- `drugs` (`12,210`) — Stage 3 canonical RxNorm SCDs with embedded `brandProducts` / `brandNames`.
- `rxnormingredients` (`5,948`) — Canonical RxNorm Ingredient (`IN`) catalog.
- `rxnormdrugingredients` (`27,520`) — Active drug-to-ingredient bridge mappings.
- `ddinterinteractions` (`159,645`) — Normalized DDInter 2.0 interaction records with verified INN↔USAN aliases.
- `drugpairsummaries` (`211,990`) — TWOSIDES post-marketing pharmacovigilance signals (statistical associations only; not proof of causation).
- `dailymedevidence` (`174`) — Cached FDA DailyMed SPL drug-label sections.
- `drugclassifications` (`19,580`) — Approved public-domain NLM RxClass classifications (FDA EPC, VA, MED-RT MOA/PE, DailyMed; SNOMED CT and WHO ATC excluded; single-ingredient filtered via BE-28C-01).
- `clinicalinteractionexplanations`, `interactionhistories`, `users`.

## Clinical Explanation Contract (Q1–Q9)

Every interaction explanation exposes exactly nine canonical questions (`Q1`–`Q9`), with symptoms, effects, and warning signs combined in `Q5`, no separate onset or drug-level-change questions, no per-question source footers, and all citations consolidated in one **Evidence & Sources** section.

## Prerequisites & Configuration

- Node.js `>=20.19.0` (Node 22 recommended in production).
- Python `3.12+` for `ai-service/`.
- Copy `.env.example` to `.env` (and configure `frontend/.env`, `backend/.env`). Never commit secrets or `backend/backups/`.

Key backend environment variables:
- `MONGODB_URI`, `JWT_SECRET` (min 32 chars, non-placeholder), `CORS_ORIGIN`, `NODE_ENV`, `DRUG_CLASSIFICATIONS_COLLECTION=drugclassifications`.

## Build & Local Development

### Recommended Windows Local Startup (Conflict-Free Port `4010`)

Local development uses dedicated backend port **`4010`** (`backend/.env`: `BACKEND_PORT=4010`, `DRUG_CLASSIFICATIONS_COLLECTION=drugclassifications`) and frontend port **`5173`** (`frontend/.env`: `VITE_API_BASE_URL=http://localhost:4010`, Vite `strictPort: true`), keeping ports `3000`/`3001` free for unrelated projects (e.g., Next.js apps).

```powershell
# Start both services (idempotent; checks ports, reuses existing AEGIS processes,
# waits for MongoDB-backed /health, and verifies Vite config, CORS, and auth)
powershell -ExecutionPolicy Bypass -File .\scripts\start-aegis-local.ps1

# Check live status (health, MongoDB, Vite API URL, CORS, auth)
powershell -ExecutionPolicy Bypass -File .\scripts\start-aegis-local.ps1 -Status

# Clean stop + fresh start (stops ONLY verified AEGIS processes)
powershell -ExecutionPolicy Bypass -File .\scripts\start-aegis-local.ps1 -Restart

# Stop only AEGIS local services
powershell -ExecutionPolicy Bypass -File .\scripts\start-aegis-local.ps1 -Stop
```

Logs and PID metadata are written to `.logs/` (gitignored).

### Manual Commands

```bash
# Backend
npm --prefix backend run build
npm --prefix backend run dev

# Frontend
npm --prefix frontend run build
npm --prefix frontend run dev

# Docker Compose
docker compose up --build
```

## Verification & Tests

```bash
npm --prefix backend run test:clin01
npm --prefix backend run test:wave2-aliases
npm --prefix backend run test:wave2b
npm --prefix backend run test:be28e01
npm --prefix backend run test:be28g01
npm --prefix backend run test:be28c03
npm --prefix backend run test:fe01
npm --prefix backend run test:fe04-fe05
npm --prefix backend run test:fe06-fe13
npm --prefix backend run test:fe09
npm --prefix backend run test:collisions
npm --prefix backend run test:drug-classifications
npm --prefix backend run test:phase4b-drug-info
npm --prefix backend run test:step5
npm --prefix backend run test:phase3
```

Run `test:phase18-classifications` with `DRUG_CLASSIFICATIONS_COLLECTION=drugclassifications` against post-cutover production.

## Important Disclaimer

AEGIS presents indexed drug-interaction and pharmacovigilance evidence for educational and clinical decision-support reference. It does not replace professional medical advice, diagnosis, or treatment decisions.
