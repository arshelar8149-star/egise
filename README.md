# Drug Interaction Platform

Initial repository structure for a future drug-interaction platform. This repository currently contains configuration and service skeletons only; it does not contain medical data or application features.

## Services

- `frontend/` — React, TypeScript, Vite, and Tailwind CSS web client.
- `backend/` — Node.js, Express, TypeScript, and Mongoose API service.
- `ai-service/` — Python and FastAPI service reserved for future AI work.
- `database/` — Database-related documentation and future configuration.
- `docs/` — Project documentation.
- `tests/` — Cross-service tests when they are introduced.

## Prerequisites

- Docker and Docker Compose for the containerized development environment.
- Node.js 20+ for local JavaScript/TypeScript development.
- Python 3.12+ for local AI-service development.

## Configuration

Copy `.env.example` to `.env` and adjust values for your environment before starting containers.

## Start the development containers

```bash
docker compose up --build
```

The frontend is exposed on port 5173, the backend on port 3000, and the AI service on port 8000. MongoDB is available only to the Docker network by default.

## Current scope

No drug-interaction logic, medical data, AI/RAG, OCR, authentication, or product features have been implemented.
