# AEGIS Backend API Reference

Base URL:
- Local development: `http://localhost:4010`
- Production (Render): `https://egise.onrender.com`

All JSON endpoints enforce a **`100 KB`** request body limit, `helmet()` headers, strict `CORS_ORIGIN` allowlisting, and safe generic error payloads (no stack traces returned to clients).

## Rate Limits

| Prefix | Window | Max Requests |
|---|---|---|
| `/api/auth/login`, `/api/auth/register` | 15 min | `20` |
| `/api/drugs/*` | 1 min | `60` |
| `/api/interactions/*` | 1 min | `30` |
| `/api/auth/*` (other), `/api/history/*` | 1 min | `120` |
| `/health` | Exempt | — |

Rate-limit responses use IETF `draft-7` standard headers (`RateLimit-Policy`, `RateLimit`).

---

## Health

### `GET /health`
- **Auth:** None
- **200 OK:** `{ "status": "ok", "service": "backend", "database": "connected", "port": 4010 }`
- **503 Service Unavailable:** `{ "status": "degraded", "service": "backend", "database": "disconnected" }`

---

## Authentication (`/api/auth`)

Protected endpoints require `Authorization: Bearer <JWT>`. Tokens use `HS256` (`issuer: "egise-backend"`, `audience: "egise-client"`, default expiry `7d` via `JWT_EXPIRES_IN`).

### `POST /api/auth/register`
- **Auth:** None (rate limit `20/15m`)
- **Body:** `{ "name": string (2..100), "email": string, "password": string (min 8 chars, max 72 UTF-8 bytes) }`
- **201 Created:** `{ "message", "token", "user": { "id", "name", "email", "createdAt" } }`
- **Errors:** `400` validation error, `409` duplicate email, `500` server error.

### `POST /api/auth/login`
- **Auth:** None (rate limit `20/15m`)
- **Body:** `{ "email": string, "password": string (max 4096 UTF-8 bytes) }`
- **200 OK:** `{ "message", "token", "user": { "id", "name", "email", "createdAt" } }`
- **Errors:** `400` missing/oversized fields, `401` invalid credentials, `500` server error.

### `GET /api/auth/me`
- **Auth:** Required (`Bearer`)
- **200 OK:** `{ "user": { "id", "name", "email", "createdAt", "updatedAt" } }`
- **Errors:** `401` missing/expired/invalid token or deleted user.

### `PATCH /api/auth/me`
- **Auth:** Required (`Bearer`); updates exclusively the authenticated user's `name`.
- **Body:** `{ "name": string (2..100) }`
- **200 OK:** `{ "message", "user": { "id", "name", "email", "createdAt", "updatedAt" } }`
- **Errors:** `400` invalid name, `401` unauthorized, `404` account missing.

---

## Drugs (`/api/drugs`)

### `GET /api/drugs/search?q=<query>`
- **Auth:** None (rate limit `60/m`)
- **Validation:** Missing/blank `q` returns `[]`; repeated `q` or `len(q) > 120` returns `400`. All regex metacharacters are escaped.
- **Matching:** Combines bounded prefix and broad substring queries (`limit 120`), plus a tokenized `$and` fallback (up to `6` clean alphanumeric tokens split on whitespace, `/`, `-`, `+`, `,`) for multi-ingredient combination products (e.g., `amoxicillin clavulanate`, `amoxicillin / clavulanate`, `amoxicillin-clavulanate`), strengths, and dosage forms.
- **Ranking:** Returns up to `15` deduplicated results; untrusted client sort/rank/stage params are ignored.
- **200 OK:** Array of `DrugSearchResult` (`conceptType: "SCD" | "SBD"`, `displayName`, `genericName`, `brandNames`, `rxNormCui`, `canonicalRxNormCui`, `scdRxNormCui`, `identifierNamespace`, `dosageForm`, `dosageFormCategory`, `route`, `strength`).

### `GET /api/drugs/:rxNormCui`
- **Auth:** None (rate limit `60/m`)
- **Optional Query Params:** `namespace` (`rxcui` | `rxaui`), `source`, `name`.
- **200 OK:** Full `DrugInformation` payload including drug identity, `activeIngredients`, approved `classifications` (FDA EPC, VA, MED-RT MOA/PE; SNOMED CT and WHO ATC excluded), DailyMed `sideEffects`, `precautions`, `contraindications`, `dailyMedMatchSummary`, `sourceIdentifiers`, `sourceMetadata`, and `mappingDiagnostics`.
- **Errors:** `400` empty identifier, `404` medication not found, `500` server error.

---

## Interactions (`/api/interactions`)

### `POST /api/interactions/check`
- **Auth:** None (rate limit `30/m`)
- **Caps:** `2`–`20` unique medications (`MAX_INTERACTION_MEDICATIONS = 20`); max `400` expanded unique active-ingredient pairs (`MAX_INTERACTION_INGREDIENT_PAIRS = 400`).
- **Body:**
  ```json
  {
    "rxNormCuis": ["855288", "243670"],
    "medications": [
      {
        "rxNormCui": "855288",
        "identifierNamespace": "rxcui",
        "name": "warfarin sodium 5 MG Oral Tablet"
      }
    ]
  }
  ```
- **200 OK:** Returns `pairResults`, `interactions` (TWOSIDES), `ddinterInteractions`, `clinicalExplanations`, `dailyMedEvidence`, `duplicateIngredients`, `duplicateIngredientSummary`, and `mappingDiagnostics`.
- **Canonical `Q1`–`Q9` Explanation Contract:** Every pair explanation exposes exactly nine keys (`isInteraction`, `severity`, `mainEffect`, `whyItHappens`, `symptomsAndEffects` combining symptoms/effects/warning signs, `interactionType`, `monitoring`, `whatToDo`, `patientFactors`), zero per-question source footers, and consolidated citations in **Evidence & Sources**.
- **Errors:** `400` invalid JSON, `<2` or `>20` medications, `>400` ingredient pairs; `500` server error.

---

## Interaction History (`/api/history`)

All routes require `Authorization: Bearer <JWT>` and strictly scope reads, writes, and deletes to `request.user.id`. Cross-user IDs return `404` without leaking record existence.

### `GET /api/history?page=1&limit=10`
- **Validation:** `page` (`1..10000`), `limit` (`1..50`).
- **200 OK:** `{ "records": HistoryRecord[], "page", "limit", "total", "totalPages" }`.

### `GET /api/history/:id`
- **Validation:** 24-hex Mongo ObjectId format (`400` if malformed).
- **200 OK:** Single `HistoryRecord` (`404` if missing or owned by another user).

### `POST /api/history`
- **Validation:** Plain JSON object; `medications` (`1..20`, bounded field lengths, allowed `identifierNamespace`/`conceptType`); `pairCount` (`0..190`); `highestSeverity` (`Major | Moderate | Minor | None | Unknown`); `severityCounts` integers (`0..190`); optional `summaryPairs` (`<=190`, severity allows `PV Signal`, `mechanismSnippet <= 1000`). `userId` is always assigned from the verified token.
- **201 Created:** `{ "message", "record": HistoryRecord }`.

### `DELETE /api/history/:id`
- **Validation:** 24-hex Mongo ObjectId (`400` if malformed).
- **200 OK:** `{ "message": "History record deleted successfully." }` (`404` if missing or owned by another user).

---

## Global Error Responses

- `400 Bad Request`: Validation error or malformed JSON.
- `401 Unauthorized`: Missing, malformed, invalid, or expired Bearer JWT.
- `403 Forbidden`: Disallowed CORS `Origin`.
- `404 Not Found`: Unknown route or inaccessible resource.
- `413 Payload Too Large`: Body exceeds `100 KB`.
- `429 Too Many Requests`: Rate limit exceeded.
- `500 Internal Server Error`: Generic safe error message.
