import os

import uvicorn
from fastapi import FastAPI

app = FastAPI(title="EGISE AI Service")


@app.get("/health")
def health() -> dict[str, str]:
    return {"status": "ok", "service": "egise-ai-service"}


def main() -> None:
    port = int(os.environ.get("AI_SERVICE_PORT", "8000"))
    uvicorn.run(app, host="0.0.0.0", port=port)


if __name__ == "__main__":
    main()