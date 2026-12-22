import "dotenv/config";
import mongoose from "mongoose";
import { UserModel } from "../models/user.js";
import { InteractionHistoryModel } from "../models/interactionHistory.js";

const BACKEND_URL = "http://127.0.0.1:3000";

async function runStep7Validation(): Promise<void> {
  console.log("=================================================================");
  console.log("STEP 7A: PROFILE PAGE & NAME UPDATE VALIDATION");
  console.log("=================================================================");

  const mongoUri = process.env.MONGODB_URI;
  if (!mongoUri) {
    throw new Error("MONGODB_URI is not set in environment.");
  }
  await mongoose.connect(mongoUri, { autoIndex: false });
  console.log("✓ Connected to MongoDB directly for assertions & cleanup.");

  const testUserEmail = `step7_user_${Date.now()}@clinic.org`;
  const secondaryUserEmail = `step7_sec_${Date.now()}@clinic.org`;
  const initialName = "Dr. Alexander Fleming";
  const updatedName = "Dr. Sir Alexander Fleming FRS";
  const testPassword = "Password123!";

  let primaryUserId = "";
  let secondaryUserId = "";
  let authToken = "";

  try {
    // -----------------------------------------------------------------
    // SETUP: Register test clinician
    // -----------------------------------------------------------------
    console.log("\n[Setup] Registering authenticated test clinician...");
    const regRes = await fetch(`${BACKEND_URL}/api/auth/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: initialName,
        email: testUserEmail,
        password: testPassword,
      }),
    });

    if (regRes.status !== 201) {
      const errText = await regRes.text();
      throw new Error(`Failed to register test user (${regRes.status}): ${errText}`);
    }

    const regJson = (await regRes.json()) as {
      token: string;
      user: { id: string; name: string; email: string };
    };
    primaryUserId = regJson.user.id;
    authToken = regJson.token;
    console.log(`✓ Test clinician registered: ${regJson.user.name} (${regJson.user.email})`);

    // -----------------------------------------------------------------
    // TEST 1: Authenticated user can access profile information
    // -----------------------------------------------------------------
    console.log("\n[Test 1] Verifying authenticated user can access profile information (GET /api/auth/me)...");
    const getMeRes = await fetch(`${BACKEND_URL}/api/auth/me`, {
      headers: { Authorization: `Bearer ${authToken}` },
    });
    if (getMeRes.status !== 200) {
      throw new Error(`Expected 200 OK from GET /api/auth/me, got ${getMeRes.status}`);
    }
    const getMeJson = (await getMeRes.json()) as {
      user: { id: string; name: string; email: string; password?: unknown; passwordHash?: unknown };
    };
    if (getMeJson.user.id !== primaryUserId) {
      throw new Error(`User ID mismatch: expected ${primaryUserId}, got ${getMeJson.user.id}`);
    }
    if (getMeJson.user.name !== initialName) {
      throw new Error(`User name mismatch: expected ${initialName}, got ${getMeJson.user.name}`);
    }
    if (getMeJson.user.email !== testUserEmail) {
      throw new Error(`User email mismatch: expected ${testUserEmail}, got ${getMeJson.user.email}`);
    }
    console.log("✓ Authenticated user successfully retrieved profile information (200 OK).");

    // -----------------------------------------------------------------
    // TEST 2: Unauthenticated profile update returns 401
    // -----------------------------------------------------------------
    console.log("\n[Test 2] Verifying unauthenticated profile update returns 401...");
    // 2a. No authorization header
    const unauthResNoHeader = await fetch(`${BACKEND_URL}/api/auth/me`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: updatedName }),
    });
    if (unauthResNoHeader.status !== 401) {
      throw new Error(`Expected 401 for missing auth header, got ${unauthResNoHeader.status}`);
    }

    // 2b. Invalid token
    const unauthResBadToken = await fetch(`${BACKEND_URL}/api/auth/me`, {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer invalid.jwt.token",
      },
      body: JSON.stringify({ name: updatedName }),
    });
    if (unauthResBadToken.status !== 401) {
      throw new Error(`Expected 401 for invalid auth token, got ${unauthResBadToken.status}`);
    }
    console.log("✓ Unauthenticated profile update correctly rejected with 401 Unauthorized.");

    // -----------------------------------------------------------------
    // TEST 3: Authenticated user can update their own name
    // -----------------------------------------------------------------
    console.log("\n[Test 3] Verifying authenticated user can update their own name (PATCH /api/auth/me)...");
    const updateRes = await fetch(`${BACKEND_URL}/api/auth/me`, {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${authToken}`,
      },
      body: JSON.stringify({
        name: `   ${updatedName}   `, // Include leading and trailing whitespace to test trimming
        email: "malicious_override@hacker.io", // Attempt malicious email injection
        userId: "507f1f77bcf86cd799439011", // Attempt spoofed userId
      }),
    });
    if (updateRes.status !== 200) {
      const errText = await updateRes.text();
      throw new Error(`Expected 200 OK for valid profile update, got ${updateRes.status}: ${errText}`);
    }
    const updateJson = (await updateRes.json()) as {
      message: string;
      user: {
        id: string;
        name: string;
        email: string;
        password?: unknown;
        passwordHash?: unknown;
      };
    };
    if (updateJson.user.name !== updatedName) {
      throw new Error(`Expected trimmed name '${updatedName}', got '${updateJson.user.name}'`);
    }
    console.log(`✓ Authenticated user name successfully updated to '${updateJson.user.name}' (200 OK).`);

    // -----------------------------------------------------------------
    // TEST 4: Updated name is persisted in MongoDB
    // -----------------------------------------------------------------
    console.log("\n[Test 4] Verifying updated name is directly persisted in MongoDB...");
    const dbUser = await UserModel.findById(primaryUserId).lean();
    if (!dbUser) {
      throw new Error("User record not found in MongoDB after update.");
    }
    if (dbUser.name !== updatedName) {
      throw new Error(`MongoDB persisted name mismatch: expected '${updatedName}', found '${dbUser.name}'`);
    }
    console.log(`✓ Name verified in MongoDB: '${dbUser.name}'.`);

    // -----------------------------------------------------------------
    // TEST 5: Email remains unchanged
    // -----------------------------------------------------------------
    console.log("\n[Test 5] Verifying email remains unchanged...");
    if (dbUser.email !== testUserEmail) {
      throw new Error(`Email was modified in DB: expected '${testUserEmail}', found '${dbUser.email}'`);
    }
    if (updateJson.user.email !== testUserEmail) {
      throw new Error(`Email was modified in response: expected '${testUserEmail}', found '${updateJson.user.email}'`);
    }
    console.log(`✓ Email verified unchanged in DB and API response: '${dbUser.email}'.`);

    // -----------------------------------------------------------------
    // TEST 6: Empty name is rejected
    // -----------------------------------------------------------------
    console.log("\n[Test 6] Verifying empty name is rejected (400 Bad Request)...");
    const emptyNameRes = await fetch(`${BACKEND_URL}/api/auth/me`, {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${authToken}`,
      },
      body: JSON.stringify({ name: "" }),
    });
    if (emptyNameRes.status !== 400) {
      throw new Error(`Expected 400 Bad Request for empty name, got ${emptyNameRes.status}`);
    }
    console.log("✓ Empty name correctly rejected with 400 Bad Request.");

    // -----------------------------------------------------------------
    // TEST 7: Whitespace-only name is rejected
    // -----------------------------------------------------------------
    console.log("\n[Test 7] Verifying whitespace-only name is rejected (400 Bad Request)...");
    const whitespaceNameRes = await fetch(`${BACKEND_URL}/api/auth/me`, {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${authToken}`,
      },
      body: JSON.stringify({ name: "     " }),
    });
    if (whitespaceNameRes.status !== 400) {
      throw new Error(`Expected 400 Bad Request for whitespace-only name, got ${whitespaceNameRes.status}`);
    }
    console.log("✓ Whitespace-only name correctly rejected with 400 Bad Request.");

    // -----------------------------------------------------------------
    // TEST 8: Invalid / oversized name is rejected according to rule
    // -----------------------------------------------------------------
    console.log("\n[Test 8] Verifying invalid / oversized name is rejected...");
    // 8a. Too short (< 2 characters)
    const tooShortRes = await fetch(`${BACKEND_URL}/api/auth/me`, {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${authToken}`,
      },
      body: JSON.stringify({ name: "A" }),
    });
    if (tooShortRes.status !== 400) {
      throw new Error(`Expected 400 for name with < 2 characters, got ${tooShortRes.status}`);
    }

    // 8b. Too long (> 100 characters)
    const oversizedName = "X".repeat(101);
    const oversizedRes = await fetch(`${BACKEND_URL}/api/auth/me`, {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${authToken}`,
      },
      body: JSON.stringify({ name: oversizedName }),
    });
    if (oversizedRes.status !== 400) {
      throw new Error(`Expected 400 for name > 100 characters, got ${oversizedRes.status}`);
    }

    // 8c. Non-string type
    const nonStringRes = await fetch(`${BACKEND_URL}/api/auth/me`, {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${authToken}`,
      },
      body: JSON.stringify({ name: 12345 }),
    });
    if (nonStringRes.status !== 400) {
      throw new Error(`Expected 400 for non-string name, got ${nonStringRes.status}`);
    }
    console.log("✓ Under-length, oversized (>100 chars), and non-string names correctly rejected (400 Bad Request).");

    // -----------------------------------------------------------------
    // TEST 9 & 10: Response does not contain passwordHash or password
    // -----------------------------------------------------------------
    console.log("\n[Test 9 & 10] Verifying response does not contain password or passwordHash...");
    const rawResponseText = JSON.stringify(updateJson);
    if (rawResponseText.toLowerCase().includes("passwordhash")) {
      throw new Error("Response body exposes passwordHash!");
    }
    if (rawResponseText.includes('"password"')) {
      throw new Error("Response body exposes password!");
    }
    if (updateJson.user.passwordHash !== undefined || updateJson.user.password !== undefined) {
      throw new Error("User object exposes password fields.");
    }
    console.log("✓ Verified: response contains zero password or passwordHash fields.");

    // -----------------------------------------------------------------
    // TEST 11: Authentication session remains valid after update
    // -----------------------------------------------------------------
    console.log("\n[Test 11] Verifying authentication session remains valid after update...");
    const sessionCheckRes = await fetch(`${BACKEND_URL}/api/auth/me`, {
      headers: { Authorization: `Bearer ${authToken}` },
    });
    if (sessionCheckRes.status !== 200) {
      throw new Error(`Session invalidated after update! Status: ${sessionCheckRes.status}`);
    }
    console.log("✓ Existing session token remains fully valid (200 OK).");

    // -----------------------------------------------------------------
    // TEST 12: GET /api/auth/me returns the updated name
    // -----------------------------------------------------------------
    console.log("\n[Test 12] Verifying GET /api/auth/me returns the updated name...");
    const sessionCheckJson = (await sessionCheckRes.json()) as {
      user: { name: string; email: string };
    };
    if (sessionCheckJson.user.name !== updatedName) {
      throw new Error(`GET /api/auth/me returned stale name '${sessionCheckJson.user.name}' instead of '${updatedName}'`);
    }
    console.log(`✓ GET /api/auth/me returns updated name '${sessionCheckJson.user.name}'.`);

    // -----------------------------------------------------------------
    // TEST 13: Existing login still works
    // -----------------------------------------------------------------
    console.log("\n[Test 13] Verifying existing login still works...");
    const loginRes = await fetch(`${BACKEND_URL}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: testUserEmail,
        password: testPassword,
      }),
    });
    if (loginRes.status !== 200) {
      throw new Error(`Existing login failed: ${loginRes.status}`);
    }
    const loginJson = (await loginRes.json()) as {
      token: string;
      user: { name: string; email: string };
    };
    if (loginJson.user.name !== updatedName) {
      throw new Error(`Login user name mismatch: expected '${updatedName}', got '${loginJson.user.name}'`);
    }
    console.log(`✓ Existing login operational; returned updated name '${loginJson.user.name}' (200 OK).`);

    // -----------------------------------------------------------------
    // TEST 14: Existing signup still works
    // -----------------------------------------------------------------
    console.log("\n[Test 14] Verifying existing signup still works...");
    const signupRes = await fetch(`${BACKEND_URL}/api/auth/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "Dr. Marie Curie",
        email: secondaryUserEmail,
        password: testPassword,
      }),
    });
    if (signupRes.status !== 201) {
      throw new Error(`Secondary user signup failed: ${signupRes.status}`);
    }
    const signupJson = (await signupRes.json()) as { user: { id: string } };
    secondaryUserId = signupJson.user.id;
    console.log("✓ Existing signup operational for new user (201 Created).");

    // -----------------------------------------------------------------
    // TEST 15: Existing interaction checker remains functional
    // -----------------------------------------------------------------
    console.log("\n[Test 15] Verifying existing interaction checker remains functional...");
    const checkRes = await fetch(`${BACKEND_URL}/api/interactions/check`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        rxNormCuis: ["12323821", "12330755"],
      }),
    });
    if (checkRes.status !== 200) {
      throw new Error(`Public interaction check failed: ${checkRes.status}`);
    }
    console.log("✓ Existing clinical interaction checker fully operational (200 OK).");

    // -----------------------------------------------------------------
    // TEST 16: Existing drug search remains functional
    // -----------------------------------------------------------------
    console.log("\n[Test 16] Verifying existing drug search remains functional...");
    const searchRes = await fetch(`${BACKEND_URL}/api/drugs/search?q=aspirin`);
    if (searchRes.status !== 200) {
      throw new Error(`Drug search failed: ${searchRes.status}`);
    }
    const searchData = (await searchRes.json()) as Array<{ rxNormCui: string }>;
    if (!Array.isArray(searchData) || searchData.length === 0) {
      throw new Error("Drug search returned no results for 'aspirin'.");
    }
    console.log(`✓ Existing drug search returned ${searchData.length} records (200 OK).`);

    // -----------------------------------------------------------------
    // TEST 17: Existing history functionality remains functional
    // -----------------------------------------------------------------
    console.log("\n[Test 17] Verifying existing history functionality remains functional...");
    const historyRes = await fetch(`${BACKEND_URL}/api/history`, {
      headers: { Authorization: `Bearer ${authToken}` },
    });
    if (historyRes.status !== 200) {
      throw new Error(`Fetch history failed: ${historyRes.status}`);
    }
    const historyJson = (await historyRes.json()) as { records: unknown[]; total: number };
    if (!Array.isArray(historyJson.records)) {
      throw new Error("History response does not contain records array.");
    }
    console.log(`✓ Existing history query operational for authenticated user (200 OK, ${historyJson.total} records).`);

    console.log("\n=================================================================");
    console.log("ALL 17 STEP 7A VALIDATION TESTS PASSED SUCCESSFULLY!");
    console.log("=================================================================");
  } finally {
    // -----------------------------------------------------------------
    // CLEANUP: Guarantee zero test artifacts left in MongoDB
    // -----------------------------------------------------------------
    console.log("\n[Cleanup] Cleaning up all test users and associated test data...");
    if (primaryUserId) {
      await InteractionHistoryModel.deleteMany({
        userId: new mongoose.Types.ObjectId(primaryUserId),
      });
      const delPrimary = await UserModel.findByIdAndDelete(primaryUserId);
      console.log(`✓ Cleaned up primary test user (${delPrimary?.email}).`);
    }

    if (secondaryUserId) {
      await InteractionHistoryModel.deleteMany({
        userId: new mongoose.Types.ObjectId(secondaryUserId),
      });
      const delSecondary = await UserModel.findByIdAndDelete(secondaryUserId);
      console.log(`✓ Cleaned up secondary test user (${delSecondary?.email}).`);
    }

    await mongoose.disconnect();
    console.log("✓ Disconnected from MongoDB. Database clean.");
  }
}

runStep7Validation().catch((error) => {
  console.error("Step 7A validation failed with error:", error);
  process.exit(1);
});
