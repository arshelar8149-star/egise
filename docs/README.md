# Documentation

Shared architecture notes, operational runbooks, migration plans, and performance audits for AEGIS.

## Key Documents
- [System Architecture](./architecture.md): High-level Mermaid component and runtime analysis diagrams, bounded cache table, and safety invariants.
- [MongoDB Schema & ERD](./database_schema.md): Mermaid ERD and collection catalog for `drug_interaction_platform` plus staging model definitions.
- [API Reference](./api_reference.md): Complete backend REST endpoints, authentication rules, rate limits, caps, and Q1–Q9 contract.
- [User Guide & Demo Walkthrough](./user_guide.md): Feature overview, step-by-step demonstration script, and local startup instructions.
- [Phase 2C Cutover & Rollback Runbook](./PHASE_2C_CUTOVER_ROLLBACK_RUNBOOK.md): Authoritative operational guidance, collection state lifecycle, abort conditions, and state-aware rollback procedures for the canonical RxNorm CUI production cutover.
- [Phase 27 Cutover Assessment](./phase27_cutover_assessment.md): Final pre-cutover readiness assessment covering the five promoted collection pairs and Render environment requirements.
- [Phase 27D Analyzer Performance Audit](./phase27d_analyzer_performance_audit.md): Bottleneck investigation and benchmarks for polypharmacy analysis.
- [Phase 27D-2 DDInter Migration Plan](./phase27d2_ddinter_migration_plan.md): Normalized DDInter drug-name lookup design, indexes, backfill, and rollback plan.
