# Database

AEGIS uses MongoDB (`mongo:8` in local Docker Compose / restore-test sandbox; MongoDB Atlas `drug_interaction_platform` in production) accessed through Mongoose 9 with `autoIndex: false`.

All schema definitions and index specs live in `backend/src/models/`. Backups, restores, migrations, and staging imports live in `backend/src/scripts/` and are dry-run by default. Do not commit local dumps or `backend/backups/`.

See [docs/PHASE_2C_CUTOVER_ROLLBACK_RUNBOOK.md](../docs/PHASE_2C_CUTOVER_ROLLBACK_RUNBOOK.md) for authoritative collection lifecycle and rollback guidance.
