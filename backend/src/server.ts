import "dotenv/config";
import cors from "cors";
import express from "express";
import { connectToDatabase } from "./database.js";
import drugRouter from "./routes/drugRoutes.js";
import interactionRouter from "./routes/interactionRoutes.js";
import authRouter from "./routes/authRoutes.js";
import historyRouter from "./routes/historyRoutes.js";

const app = express();

app.use(cors());
app.use(express.json());

const port =
  Number(process.env.PORT) ||
  Number(process.env.BACKEND_PORT) ||
  3000;

app.get("/health", (_request, response) => {
  response.json({
    status: "ok",
    service: "backend",
  });
});

app.use("/api/auth", authRouter);
app.use("/api/drugs", drugRouter);
app.use("/api/interactions", interactionRouter);
app.use("/api/history", historyRouter);

async function startServer(): Promise<void> {
  try {
    await connectToDatabase();

    app.listen(port, () => {
      console.info(
        `Backend service listening on port ${port}`,
      );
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