import "dotenv/config";
import cors from "cors";
import express from "express";
import http from "http";
import mongoose from "mongoose";
import { connectToDatabase } from "../database.js";
import { UserModel } from "../models/user.js";
import authRouter from "../routes/authRoutes.js";
import drugRouter from "../routes/drugRoutes.js";
import interactionRouter from "../routes/interactionRoutes.js";

const TEST_PORT = 3199;
const BASE_URL = `http://127.0.0.1:${TEST_PORT}`;

const testEmail = `auth_test_${Date.now()}@example.com`;
const testPassword = "StrongPassword123!";
const testName = "Dr. Test Clinician";

async function runValidation(): Promise<void> {
  console.log("==================================================");
  console.log("STARTING BACKEND AUTHENTICATION VALIDATION SUITE");
  console.log("==================================================");

  // 1. Database Connection
  console.log("\n[1/10] Connecting to MongoDB...");
  await connectToDatabase();
  console.log("✓ MongoDB connection established.");

  // 2. Start Test Express Server
  const app = express();
  app.use(cors());
  app.use(express.json());

  app.get("/health", (_req, res) => {
    res.json({ status: "ok", service: "backend" });
  });

  app.use("/api/auth", authRouter);
  app.use("/api/drugs", drugRouter);
  app.use("/api/interactions", interactionRouter);

  const server = http.createServer(app);
  await new Promise<void>((resolve) => {
    server.listen(TEST_PORT, "127.0.0.1", () => {
      console.log(`✓ Test server running on ${BASE_URL}`);
      resolve();
    });
  });

  let testToken = "";

  try {
    // 3. Health check
    console.log("\n[2/10] Testing GET /health...");
    const healthRes = await fetch(`${BASE_URL}/health`);
    const healthJson = await healthRes.json();
    if (healthRes.status !== 200 || healthJson.status !== "ok") {
      throw new Error(`Health check failed: ${JSON.stringify(healthJson)}`);
    }
    console.log("✓ GET /health responded with 200 OK.");

    // 4. Test User Registration
    console.log(`\n[3/10] Testing POST /api/auth/register with new user (${testEmail})...`);
    const regRes = await fetch(`${BASE_URL}/api/auth/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: testName,
        email: testEmail,
        password: testPassword,
      }),
    });
    const regJson = (await regRes.json()) as {
      message?: string;
      token?: string;
      user?: Record<string, unknown>;
    };

    if (regRes.status !== 201) {
      throw new Error(`Registration failed (status ${regRes.status}): ${JSON.stringify(regJson)}`);
    }
    if (!regJson.token || typeof regJson.token !== "string") {
      throw new Error("Registration response missing token.");
    }
    if (!regJson.user || regJson.user.email !== testEmail.toLowerCase()) {
      throw new Error(`Registration user data mismatch: ${JSON.stringify(regJson.user)}`);
    }
    if ("passwordHash" in regJson.user || "password" in regJson.user) {
      throw new Error("SECURITY VIOLATION: passwordHash exposed in registration response!");
    }
    testToken = regJson.token;
    console.log("✓ Registration succeeded (201 Created), token returned, passwordHash is omitted.");

    // 5. Test Duplicate Registration
    console.log("\n[4/10] Testing duplicate registration prevention...");
    const dupRes = await fetch(`${BASE_URL}/api/auth/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "Duplicate User",
        email: testEmail.toUpperCase(), // Test case-insensitive collision
        password: "AnotherPassword123!",
      }),
    });
    const dupJson = await dupRes.json();
    if (dupRes.status !== 409) {
      throw new Error(`Duplicate registration should return 409, got ${dupRes.status}: ${JSON.stringify(dupJson)}`);
    }
    console.log("✓ Duplicate registration correctly rejected with 409 Conflict.");

    // 6. Test Login with Correct Password
    console.log("\n[5/10] Testing POST /api/auth/login with correct password...");
    const loginOkRes = await fetch(`${BASE_URL}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: testEmail,
        password: testPassword,
      }),
    });
    const loginOkJson = (await loginOkRes.json()) as {
      message?: string;
      token?: string;
      user?: Record<string, unknown>;
    };

    if (loginOkRes.status !== 200) {
      throw new Error(`Login failed with correct password: ${JSON.stringify(loginOkJson)}`);
    }
    if (!loginOkJson.token) {
      throw new Error("Login did not return a JWT token.");
    }
    if ("passwordHash" in (loginOkJson.user ?? {})) {
      throw new Error("SECURITY VIOLATION: passwordHash exposed in login response!");
    }
    testToken = loginOkJson.token;
    console.log("✓ Login with correct password succeeded (200 OK) with valid JWT.");

    // 7. Test Login with Incorrect Password
    console.log("\n[6/10] Testing POST /api/auth/login with incorrect password...");
    const loginFailRes = await fetch(`${BASE_URL}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: testEmail,
        password: "WrongPassword999!",
      }),
    });
    const loginFailJson = await loginFailRes.json();
    if (loginFailRes.status !== 401) {
      throw new Error(`Login with bad password should return 401, got ${loginFailRes.status}: ${JSON.stringify(loginFailJson)}`);
    }
    console.log("✓ Login with incorrect password correctly rejected with 401 Unauthorized.");

    // 8. Test /api/auth/me with Valid Token
    console.log("\n[7/10] Testing GET /api/auth/me with valid Bearer token...");
    const meOkRes = await fetch(`${BASE_URL}/api/auth/me`, {
      headers: {
        Authorization: `Bearer ${testToken}`,
      },
    });
    const meOkJson = (await meOkRes.json()) as {
      user?: { id?: string; email?: string; name?: string };
    };

    if (meOkRes.status !== 200) {
      throw new Error(`GET /me failed with valid token: ${JSON.stringify(meOkJson)}`);
    }
    if (!meOkJson.user || meOkJson.user.email !== testEmail.toLowerCase()) {
      throw new Error(`GET /me user mismatch: ${JSON.stringify(meOkJson)}`);
    }
    if ("passwordHash" in (meOkJson.user ?? {})) {
      throw new Error("SECURITY VIOLATION: passwordHash exposed in /me response!");
    }
    console.log(`✓ GET /me succeeded (200 OK) for user: ${meOkJson.user.name} (${meOkJson.user.email}).`);

    // 9. Test /api/auth/me without Token
    console.log("\n[8/10] Testing GET /api/auth/me without token...");
    const meNoTokenRes = await fetch(`${BASE_URL}/api/auth/me`);
    if (meNoTokenRes.status !== 401) {
      throw new Error(`GET /me without token should return 401, got ${meNoTokenRes.status}`);
    }
    console.log("✓ GET /me without token correctly rejected with 401 Unauthorized.");

    // 10. Test /api/auth/me with Invalid Token
    console.log("\n[9/10] Testing GET /api/auth/me with invalid token...");
    const meInvalidTokenRes = await fetch(`${BASE_URL}/api/auth/me`, {
      headers: {
        Authorization: "Bearer invalid.fake.token",
      },
    });
    if (meInvalidTokenRes.status !== 401) {
      throw new Error(`GET /me with invalid token should return 401, got ${meInvalidTokenRes.status}`);
    }
    console.log("✓ GET /me with invalid token correctly rejected with 401 Unauthorized.");

    // 11. Test Existing Clinical Drug and Interaction Routes
    console.log("\n[10/10] Verifying existing drug & interaction endpoints remain unauthenticated & fully functional...");
    
    // Drug search check
    const drugSearchRes = await fetch(`${BASE_URL}/api/drugs/search?q=aspirin`);
    if (drugSearchRes.status !== 200) {
      throw new Error(`GET /api/drugs/search returned status ${drugSearchRes.status}`);
    }
    console.log("✓ GET /api/drugs/search?q=aspirin is public and responded with 200 OK.");

    // Interaction check
    const interactionRes = await fetch(`${BASE_URL}/api/interactions/check`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        rxNormCuis: ["12323821", "12342459"], // Simvastatin + Amiodarone
      }),
    });
    if (interactionRes.status !== 200) {
      throw new Error(`POST /api/interactions/check returned status ${interactionRes.status}`);
    }
    const interactionJson = (await interactionRes.json()) as { checkedPairs?: number };
    console.log(`✓ POST /api/interactions/check is public and returned 200 OK (checkedPairs: ${interactionJson.checkedPairs}).`);

    console.log("\n==================================================");
    console.log("ALL 10 AUTHENTICATION & REGRESSION TESTS PASSED!");
    console.log("==================================================");
  } finally {
    // Cleanup test user
    console.log("\n[CLEANUP] Removing test user from database...");
    await UserModel.deleteOne({ email: testEmail.toLowerCase() });
    console.log("✓ Test user cleaned up.");

    // Close server and database
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await mongoose.disconnect();
    console.log("✓ Server closed and database disconnected cleanly.");
  }
}

void runValidation().catch((error) => {
  console.error("FATAL: Validation failed:", error);
  process.exitCode = 1;
});
