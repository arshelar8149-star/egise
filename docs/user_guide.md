# AEGIS User Guide & Demonstration Walkthrough

AEGIS is an educational and clinical decision-support reference platform for multi-drug interaction screening, pharmacovigilance signal review, and standardized medication information.

> **Important Disclaimer:** AEGIS summarizes indexed evidence from RxNorm, DDInter 2.0, TWOSIDES (nSIDES), FDA DailyMed SPL, and NLM RxClass. It does not replace professional medical advice, diagnosis, or treatment decisions. Absence of indexed evidence does not prove no interaction exists.

---

## Quick Local Startup (Windows, Conflict-Free Port `4010`)

```powershell
# Start both Backend (:4010) and Frontend (:5173)
powershell -ExecutionPolicy Bypass -File .\scripts\start-aegis-local.ps1

# Check service status (health, MongoDB, CORS, auth)
powershell -ExecutionPolicy Bypass -File .\scripts\start-aegis-local.ps1 -Status

# Stop AEGIS local services
powershell -ExecutionPolicy Bypass -File .\scripts\start-aegis-local.ps1 -Stop
```

Open `http://localhost:5173` in a browser. Local development uses backend port `4010` so ports `3000`/`3001` remain free for other projects.

---

## Application Pages & Routes

| Page | Route | Auth Required | Purpose |
|---|---|---|---|
| Home | `/` | No | Platform overview and quick entry points |
| Polypharmacy Analyzer | `/analyzer` | No | Search, build a regimen tray (`2`–`20` meds), run analysis |
| Analysis Results | `/results` | No | Pairwise severity summary, duplicate ingredients, Q1–Q9 modal |
| Interaction Matrix | `/matrix` | No | Grid view of pairwise interaction severities |
| Interaction Network | `/network` | No | Visual graph of medications and interaction links |
| Drug Information | `/drug-info` | No | Identity, active ingredients, RxClass classes, DailyMed warnings/side effects/contraindications |
| Evidence Center | `/evidence` | No | Data source matrix, methodology, licensing, Q1–Q9 overview |
| Clinical Report | `/reports` | No | Printable report & browser Print-to-PDF export |
| About | `/about` | No | Platform scope and institutional context |
| Help & FAQ | `/help` | No | Usage guidance and frequently asked questions |
| Sign In / Create Account | `/login`, `/signup` | No | Account authentication (`Bearer` JWT session) |
| Dashboard | `/dashboard` | Yes | Authenticated overview and quick replay |
| Interaction History | `/history` | Yes | Paginated saved analyses with pair summaries, replay, and delete |
| Profile | `/profile` | Yes | View account details and update display name |

---

## Step-by-Step Demonstration Walkthrough

### 1. Drug Search & Combination-Product Handling (`/analyzer`)
1. Navigate to **Polypharmacy Analyzer** (`/analyzer`).
2. Search by generic name (`warfarin`), brand name (`Advil`, `Augmentin`), strength (`simvastatin 40`), dosage form (`amoxicillin tablet`), or multi-ingredient combination name (`amoxicillin clavulanate`, `amoxicillin / clavulanate`, `amoxicillin-clavulanate`).
3. Select **2 to 20 medications** (e.g., `warfarin sodium 5 MG Oral Tablet` + `aspirin 81 MG Oral Tablet`). The tray starts empty on full page reload, while completed analysis results persist across reloads in `sessionStorage`.

### 2. Run Analysis & Inspect Results (`/results`)
1. Click **Analyze**. (Requests support cancellation via `AbortController` and a 60-second timeout; backend enforces max `20` medications and max `400` expanded active-ingredient pairs.)
2. Review:
   - **DDInter Clinical Evidence:** `Major`, `Moderate`, `Minor`, or `Unknown` severity with verified INN↔USAN aliases (e.g., Aspirin ↔ Acetylsalicylic acid).
   - **TWOSIDES Pharmacovigilance Signals:** Post-marketing reporting frequency and PRR (*statistical association only, not proof of causation*).
   - **Duplicate Active Ingredients:** Exact RxCUI overlap across single and combination products (therapeutic-class overlap is intentionally excluded).
3. Click any medication pair to open the **Interaction Details Modal**, showing:
   - Exactly **nine canonical questions (`Q1`–`Q9`)**, with symptoms, effects, and warning signs combined in `Q5` and zero per-question source footers.
   - Honest fallback messaging whenever reliable pair-specific evidence is unavailable in the checked sources.
   - One consolidated **Evidence & Sources** section with traceable links.

### 3. Matrix, Network & Printable Report (`/matrix`, `/network`, `/reports`)
1. Switch to **Interaction Matrix** (`/matrix`) for a compact grid comparison of all evaluated pairs.
2. Switch to **Interaction Network** (`/network`) for a visual medication relationship graph.
3. Open **Reports** (`/reports`) to review the structured summary, medication roster, pairwise Q1–Q9 findings, consolidated Evidence & Sources, and click **Print / Export PDF**.

### 4. Drug Reference Lookup (`/drug-info`)
1. Navigate to **Drug Information** (`/drug-info?cui=731535` for Advil, or search a drug directly).
2. Inspect the selected drug identity (name, RxCUI, active ingredients, dosage form, route, strength), approved NLM RxClass classifications (FDA EPC, VA, MED-RT MOA/PE; SNOMED CT and WHO ATC excluded), and FDA DailyMed sections (boxed warnings, contraindications, precautions, adverse reactions) with scope badges distinguishing formulation-specific from ingredient-general evidence.

### 5. Authenticated History & Replay (`/signup`, `/login`, `/history`)
1. Sign in via `/login` (or create an account via `/signup`). Unauthenticated visits to `/dashboard`, `/history`, and `/profile` redirect to `/login?redirect=<page>`.
2. Run an analysis while signed in; it is recorded automatically under your account.
3. Open **Interaction History** (`/history`) to expand pair summaries, **Replay Analysis** back into `/analyzer`, or **Delete** a record (with confirmation modal).

---

## Automated Tests

- Run **root-level suites** in `tests/` from the **repository root** (`D:\WEB App\drug-interaction-platform`):
  ```powershell
  node backend/node_modules/tsx/dist/cli.mjs tests/testPhase42Navigation.ts
  node backend/node_modules/tsx/dist/cli.mjs tests/testPhase43To45Gate.ts
  node backend/node_modules/tsx/dist/cli.mjs tests/testProductionValidation.ts
  node backend/node_modules/tsx/dist/cli.mjs tests/testPhase2FrontendIntegration.ts
  ```
- Run backend and path-independent suites via `npm --prefix backend run <script>` (see `backend/package.json`).
