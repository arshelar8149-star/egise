# Tests

Contains cross-service, frontend, evidence-quality, navigation, auth, and Q1–Q9 regression suites.

## Execution Directory (CWD)

- **Root-level suites (`tests/*.ts`) must be run from the repository root**, because several suites resolve frontend and repository paths relative to `process.cwd()`:
  ```powershell
  # From repository root (D:\WEB App\drug-interaction-platform)
  node backend/node_modules/tsx/dist/cli.mjs tests/testPhase42Navigation.ts
  node backend/node_modules/tsx/dist/cli.mjs tests/testPhase43To45Gate.ts
  node backend/node_modules/tsx/dist/cli.mjs tests/testProductionValidation.ts
  node backend/node_modules/tsx/dist/cli.mjs tests/testPhase2FrontendIntegration.ts
  ```
- **Path-independent suites wired in `backend/package.json`** can be executed via `npm --prefix backend run <script>` (e.g., `test:fe09`, `test:fe06-fe13`, `test:fe04-fe05`, `test:fe01`, `test:step5`, `test:evidence-consolidation`, `test:phase41-history`, `test:phase30-ui`).

Backend unit, safety, collision, importer, and route tests live in `backend/src/scripts/` and are wired in `backend/package.json`.
