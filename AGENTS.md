# Project Coding Rules

- Keep frontend (`frontend/`), backend (`backend/`), AI service (`ai-service/`), and database concerns separate.
- Use TypeScript in `frontend/` and `backend/`; use Python only in `ai-service/`.
- Do not add, fabricate, or modify medical or drug-interaction data unless it is approved, sourced, and explicitly authorized.
- Preserve the canonical nine-question interaction explanation contract (`Q1`–`Q9`): combine symptoms/effects/warning signs in `Q5`, do not reintroduce separate onset or drug-level-change questions, keep zero per-question source footers, and consolidate all citations in one **Evidence & Sources** section.
- Preserve approved public-domain classification licensing rules (FDA EPC, VA, MED-RT MOA/PE, DailyMed with NLM attribution; exclude SNOMED CT and WHO ATC).
- Keep Mongoose `autoIndex: false` in application runtime; run index creation and migrations only through explicit, dry-run-by-default scripts with safety gates.
- Do not weaken namespace collision protection (all 17 registered RxCUI/RxAUI collisions) or client-input validation caps.
- Do not run database writes, collection renames, Render deployments, or Git commits/pushes without explicit user authorization.
- Add dependencies only when necessary for the requested work. Do not auto-upgrade major versions.
- Keep configuration explicit, readable, and environment-driven. Never commit secrets, `.env` files, or `backend/backups/`.
- Put shared operational documentation/runbooks in `docs/` and automated tests in `tests/` or `backend/src/scripts/` (wired into `backend/package.json`).
- Update this file and `README.md` when architecture or project conventions materially change.
