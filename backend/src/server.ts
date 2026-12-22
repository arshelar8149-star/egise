import "dotenv/config";
import cors from "cors";
import express, { NextFunction, Request, Response } from "express";
import { rateLimit } from "express-rate-limit";
import helmet from "helmet";
import mongoose from "mongoose";
import { connectToDatabase } from "./database.js";
import drugRouter from "./routes/drugRoutes.js";
import interactionRouter from "./routes/interactionRoutes.js";
import authRouter from "./routes/authRoutes.js";
import historyRouter from "./routes/historyRoutes.js";
import { getJwtSecret } from "./utils/auth.js";
import { loadAuiToCuiDictionaries } from "./services/rxNormResolutionService.js";

const app = express();
app.disable("x-powered-by");

if (process.env.NODE_ENV === "production" || process.env.TRUST_PROXY === "1") {
  app.set("trust proxy", 1);
}

app.use(helmet());

function resolveAllowedOrigins(): Set<string> {
  const configured = (process.env.CORS_ORIGIN ?? "")
    .split(",")
    .map((origin) => origin.trim().replace(/\/+$/, ""))
    .filter(Boolean);

  if (configured.length > 0) {
    return new Set(configured);
  }

  if (process.env.NODE_ENV === "production") {
    return new Set();
  }

  return new Set(["http://localhost:5173", "http://127.0.0.1:5173"]);
}

const allowedOrigins = resolveAllowedOrigins();

app.use(
  cors({
    origin(origin, callback) {
      if (!origin) {
        callback(null, true);
        return;
      }
      const normalized = origin.trim().replace(/\/+$/, "");
      if (allowedOrigins.has(normalized)) {
        callback(null, true);
        return;
      }
      const corsError = new Error("Origin not allowed by CORS policy.") as Error & {
        status?: number;
      };
      corsError.status = 403;
      callback(corsError);
    },
    methods: ["GET", "POST", "PATCH", "DELETE", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Authorization"],
  }),
);

app.use(express.json({ limit: "100kb" }));

const authRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 20,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  message: { message: "Too many authentication attempts. Please try again later." },
});

const searchRateLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 60,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  message: { message: "Too many drug search requests. Please slow down." },
});

const interactionRateLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 30,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  message: { message: "Too many interaction check requests. Please slow down." },
});

const generalRateLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 120,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  message: { message: "Too many requests. Please try again later." },
});

const port =
  Number(process.env.PORT) ||
  Number(process.env.BACKEND_PORT) ||
  4010;

app.get("/health", (_request, response) => {
  const dbConnected = mongoose.connection.readyState === 1;
  if (!dbConnected) {
    response.status(503).json({
      status: "degraded",
      service: "backend",
      database: "disconnected",
    });
    return;
  }

  response.json({
    status: "ok",
    service: "backend",
    database: "connected",
    port,
  });
});

app.use("/api/auth/login", authRateLimiter);
app.use("/api/auth/register", authRateLimiter);
app.use("/api/auth", generalRateLimiter, authRouter);
app.use("/api/drugs", searchRateLimiter, drugRouter);
app.use("/api/interactions", interactionRateLimiter, interactionRouter);
app.use("/api/history", generalRateLimiter, historyRouter);

app.use((_request, response) => {
  response.status(404).json({ message: "Route not found." });
});

app.use(
  (
    error: unknown,
    _request: Request,
    response: Response,
    _next: NextFunction,
  ) => {
    const err = error as { status?: number; type?: string; message?: string };
    if (err?.type === "entity.too.large" || err?.status === 413) {
      response.status(413).json({ message: "Request payload exceeds the 100 KB limit." });
      return;
    }
    if (error instanceof SyntaxError && err?.status === 400) {
      response.status(400).json({ message: "Malformed JSON request body." });
      return;
    }
    if (err?.status === 403 && err?.message === "Origin not allowed by CORS policy.") {
      response.status(403).json({ message: "Origin not allowed by CORS policy." });
      return;
    }

    console.error(
      "Unhandled backend error:",
      error instanceof Error ? error.message : "Unknown error",
    );
    response.status(500).json({ message: "An internal server error occurred." });
  },
);

async function startServer(): Promise<void> {
  try {
    getJwtSecret();
    loadAuiToCuiDictionaries();
    await connectToDatabase();

    const server = app.listen(port, () => {
      console.info(
        `Backend service listening on port ${port}`,
      );
    });

    server.on("error", (error: NodeJS.ErrnoException) => {
      if (error.code === "EADDRINUSE") {
        console.error(
          `Backend could not start: port ${port} is already in use by another process. Stop the conflicting process or update BACKEND_PORT explicitly.`,
        );
      } else {
        console.error("Backend HTTP server error:", error.message);
      }
      void mongoose.disconnect().finally(() => {
        process.exit(1);
      });
    });

    const shutdown = (signal: NodeJS.Signals): void => {
      console.info(`Received ${signal}; shutting down AEGIS backend cleanly.`);
      server.close(() => {
        void mongoose.disconnect().finally(() => {
          process.exit(0);
        });
      });
      setTimeout(() => process.exit(1), 10_000).unref();
    };

    process.once("SIGINT", () => shutdown("SIGINT"));
    process.once("SIGTERM", () => shutdown("SIGTERM"));
  } catch (error) {
    console.error(
      "Backend could not start:",
      error instanceof Error ? error.message : "Initialization error",
    );

    process.exitCode = 1;
  }
}

void startServer();