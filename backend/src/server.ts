import express from "express";
import { connectToDatabase } from "./database.js";

const app = express();
const port = Number(process.env.BACKEND_PORT ?? 3000);

app.get("/health", (_request, response) => {
  response.json({ status: "ok", service: "backend" });
});

async function startServer(): Promise<void> {
  try {
    await connectToDatabase();

    app.listen(port, () => {
      console.info(`Backend service listening on port ${port}`);
    });
  } catch (error) {
    console.error(
      "Backend could not start because a MongoDB connection was not established.",
      error,
    );
    process.exitCode = 1;
  }
}

void startServer();
