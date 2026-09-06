# Project Coding Rules

- Keep the frontend, backend, AI service, and database concerns separate.
- Use TypeScript in `frontend/` and `backend/`; use Python only in `ai-service/`.
- Do not add medical or drug-interaction data unless it is approved and sourced.
- Do not implement drug interactions, AI/RAG, OCR, authentication, or application features unless explicitly requested.
- Add dependencies only when they are necessary for the requested work.
- Keep configuration explicit, readable, and environment-driven. Never commit secrets.
- Put shared project documentation in `docs/` and automated tests in `tests/` or the relevant service when tests are introduced.
- Update this file and the README when architecture or project conventions materially change.
