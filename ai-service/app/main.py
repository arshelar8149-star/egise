import os

from fastapi import FastAPI
import uvicorn

app = FastAPI(title="Drug Interaction Platform AI Service")


@app.get("/health")
def health() -> dict[str, str]:
    """Report whether the AI service is running."""
    return {"status": "ok", "service": "ai-service"}


def main() -> None:
    """Start the FastAPI application with the configured local port."""
    port = int(os.environ.get("AI_SERVICE_PORT", "8000"))
    uvicorn.run(app, host="0.0.0.0", port=port)


if __name__ == "__main__":
    main()
