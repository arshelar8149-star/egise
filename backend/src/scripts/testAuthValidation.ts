import assert from "node:assert/strict";
import http from "node:http";
import express from "express";
import bcrypt from "bcryptjs";
import authRouter from "../routes/authRoutes.js";
import { UserModel } from "../models/user.js";
import {
  MIN_NAME_LENGTH,
  MAX_NAME_LENGTH,
  MIN_PASSWORD_LENGTH,
  MAX_PASSWORD_BYTES,
  MAX_LOGIN_PASSWORD_BYTES,
  getPasswordByteLength,
  hashPassword,
  comparePassword,
} from "../utils/auth.js";

process.env.JWT_SECRET = process.env.JWT_SECRET || "test-jwt-secret-for-auth-validation-tests";

console.log("\n==================================================================");
console.log("AEGIS: AUTHENTICATION VALIDATION & BCRYPT SAFETY TEST SUITE");
console.log("==================================================================\n");

async function runTests(): Promise<void> {
  let passed = 0;
  let total = 0;

  function recordPass(message: string): void {
    total++;
    passed++;
    console.log(`  ✓ ${message}`);
  }

  // ---------------------------------------------------------------------------
  // Suite 1: Registration Name Validation Unit Checks
  // ---------------------------------------------------------------------------
  console.log("[Test 1/5] Verifying registration name validation boundaries...");

  assert.equal(MIN_NAME_LENGTH, 2, "MIN_NAME_LENGTH must be 2 characters");
  assert.equal(MAX_NAME_LENGTH, 100, "MAX_NAME_LENGTH must be 100 characters");
  recordPass("Name boundary constants verified (min: 2, max: 100)");

  // Helper simulating name validation logic
  function validateName(name: unknown): { isValid: boolean; message?: string } {
    if (!name || typeof name !== "string" || name.trim().length < MIN_NAME_LENGTH) {
      return {
        isValid: false,
        message: `Name must be at least ${MIN_NAME_LENGTH} characters long.`,
      };
    }
    const trimmed = name.trim();
    if (trimmed.length > MAX_NAME_LENGTH) {
      return {
        isValid: false,
        message: `Name must not exceed ${MAX_NAME_LENGTH} characters.`,
      };
    }
    return { isValid: true };
  }

  // Invalid cases
  assert.equal(validateName(null).isValid, false);
  assert.equal(validateName(undefined).isValid, false);
  assert.equal(validateName("").isValid, false);
  assert.equal(validateName("   ").isValid, false);
  assert.equal(validateName("A").isValid, false);
  assert.equal(validateName("  A  ").isValid, false);
  assert.equal(
    validateName("A").message,
    "Name must be at least 2 characters long.",
  );

  // Exact boundaries
  assert.equal(validateName("Al").isValid, true, "2-character name must be accepted");
  assert.equal(
    validateName("Dr. Jane Doe").isValid,
    true,
    "Standard name must be accepted",
  );
  assert.equal(
    validateName("A".repeat(100)).isValid,
    true,
    "100-character name must be accepted",
  );
  assert.equal(
    validateName("   " + "A".repeat(100) + "   ").isValid,
    true,
    "100-character name with surrounding whitespace must be trimmed and accepted",
  );

  // Exceeding maximum
  const oversized101 = "A".repeat(101);
  const oversizedResult = validateName(oversized101);
  assert.equal(oversizedResult.isValid, false);
  assert.equal(
    oversizedResult.message,
    "Name must not exceed 100 characters.",
    "101-character name must produce exact 100-character error message",
  );
  recordPass("Registration name boundary checks passed (min 2, max 100, whitespace trimming)");

  // ---------------------------------------------------------------------------
  // Suite 2: Password UTF-8 Byte Length & Bcrypt 72-Byte Boundary
  // ---------------------------------------------------------------------------
  console.log("\n[Test 2/5] Verifying password UTF-8 byte calculation and boundary cases...");

  assert.equal(MIN_PASSWORD_LENGTH, 8, "MIN_PASSWORD_LENGTH must be 8 characters");
  assert.equal(MAX_PASSWORD_BYTES, 72, "MAX_PASSWORD_BYTES must be 72 bytes");

  // ASCII byte length
  assert.equal(getPasswordByteLength("12345678"), 8);
  assert.equal(getPasswordByteLength("A".repeat(72)), 72);
  assert.equal(getPasswordByteLength("A".repeat(73)), 73);

  // 2-byte characters (Latin accented, Greek, Cyrillic)
  // 'é' is 2 bytes in UTF-8
  const accented36 = "é".repeat(36); // 36 characters * 2 bytes = 72 bytes
  assert.equal(accented36.length, 36);
  assert.equal(getPasswordByteLength(accented36), 72);

  const accented37 = "é".repeat(37); // 37 characters * 2 bytes = 74 bytes
  assert.equal(accented37.length, 37);
  assert.equal(getPasswordByteLength(accented37), 74);

  // 3-byte characters (CJK: Chinese/Japanese/Korean)
  // '密' is 3 bytes in UTF-8
  const cjk24 = "密".repeat(24); // 24 characters * 3 bytes = 72 bytes
  assert.equal(cjk24.length, 24);
  assert.equal(getPasswordByteLength(cjk24), 72);

  const cjk25 = "密".repeat(25); // 25 characters * 3 bytes = 75 bytes
  assert.equal(cjk25.length, 25);
  assert.equal(getPasswordByteLength(cjk25), 75);

  // 4-byte characters (Emojis)
  // '🔒' is 4 bytes in UTF-8 (2 UTF-16 code units in JavaScript)
  const emoji18 = "🔒".repeat(18); // 18 emojis * 4 bytes = 72 bytes
  assert.equal(getPasswordByteLength(emoji18), 72);

  const emoji19 = "🔒".repeat(19); // 19 emojis * 4 bytes = 76 bytes
  assert.equal(getPasswordByteLength(emoji19), 76);
  // Note: emoji19 has JavaScript string length 38, but UTF-8 byte length 76!
  assert.equal(emoji19.length, 38, "19 emojis has string length 38 (< 72 chars)");
  assert.ok(
    getPasswordByteLength(emoji19) > 72,
    "19 emojis exceeds 72 UTF-8 bytes despite string length < 72",
  );

  // Mixed ASCII and multi-byte
  const mixed72 = "A".repeat(68) + "🔒"; // 68 bytes + 4 bytes = 72 bytes
  assert.equal(getPasswordByteLength(mixed72), 72);

  const mixed73 = "A".repeat(69) + "🔒"; // 69 bytes + 4 bytes = 73 bytes
  assert.equal(getPasswordByteLength(mixed73), 73);

  recordPass("Password UTF-8 byte measurements verified across ASCII, 2-byte, 3-byte, and 4-byte emoji characters");

  // ---------------------------------------------------------------------------
  // Suite 3: Preventing Silent Bcrypt Truncation & Hash Safety
  // ---------------------------------------------------------------------------
  console.log("\n[Test 3/5] Verifying hashPassword safety and truncation prevention...");

  // Valid 72-byte password hashes cleanly
  const validHash = await hashPassword("P@ssw0rd12345678");
  assert.ok(typeof validHash === "string" && validHash.startsWith("$2"), "Hash must be valid bcrypt string");
  assert.equal(await comparePassword("P@ssw0rd12345678", validHash), true);
  assert.equal(await comparePassword("WrongPassword!", validHash), false);

  // Exactly 72 ASCII bytes hashes cleanly
  const p72 = "A".repeat(72);
  const hash72 = await hashPassword(p72);
  assert.equal(await comparePassword(p72, hash72), true);
  assert.equal(await comparePassword("A".repeat(71) + "B", hash72), false);

  // Password exceeding 72 bytes throws in hashPassword (preventing silent truncation)
  const p73 = "A".repeat(73);
  await assert.rejects(
    async () => {
      await hashPassword(p73);
    },
    /exceeds the maximum bcrypt limit of 72 bytes/,
    "hashPassword must reject passwords > 72 bytes to prevent silent truncation",
  );

  // Emoji password exceeding 72 bytes throws in hashPassword
  await assert.rejects(
    async () => {
      await hashPassword(emoji19);
    },
    /exceeds the maximum bcrypt limit of 72 bytes/,
    "hashPassword must reject multi-byte Unicode passwords > 72 bytes",
  );

  recordPass("Silent bcrypt truncation strictly prevented in hashPassword");

  // ---------------------------------------------------------------------------
  // Suite 4: Login Compatibility & Existing User Preservation
  // ---------------------------------------------------------------------------
  console.log("\n[Test 4/5] Verifying login compatibility for existing users...");

  // Demonstrate that an existing user created prior to the 72-byte limit
  // (whose hash was truncated by bcrypt) can still log in without a 400 rejection
  const legacyPassword = "MyVeryLongLegacyPasswordThatWasCreatedBeforeTheLimitWasEnforcedAndHas80Bytes!";
  assert.ok(getPasswordByteLength(legacyPassword) > 72, "Legacy password must exceed 72 bytes");

  // Simulate existing hash stored in database using standard bcrypt truncated key
  const legacyHash = bcrypt.hashSync(legacyPassword, 10);

  // comparePassword must NOT reject passwords > 72 bytes with an error
  const loginMatch = await comparePassword(legacyPassword, legacyHash);
  assert.equal(loginMatch, true, "Existing user with legacy password must successfully authenticate");

  const loginWrong = await comparePassword(legacyPassword + "-wrong", legacyHash);
  // Bcrypt matches if first 72 bytes match; verify incorrect password fails
  assert.equal(
    await comparePassword("CompletelyWrongPassword123!", legacyHash),
    false,
    "Incorrect password fails comparison",
  );

  recordPass("Existing user login compatibility preserved without breaking legacy accounts");

  // ---------------------------------------------------------------------------
  // Suite 5: HTTP End-to-End Route Validation with Ephemeral Express Server
  // ---------------------------------------------------------------------------
  console.log("\n[Test 5/5] Running end-to-end HTTP route tests on ephemeral server...");

  const app = express();
  app.use(express.json());
  app.use("/api/auth", authRouter);

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address() as { port: number };
  const baseUrl = `http://127.0.0.1:${address.port}/api/auth`;

  // Mock UserModel to prevent requiring a live MongoDB connection
  const originalFindOne = UserModel.findOne;
  const originalCreate = UserModel.create;
  const mockUsers = new Map<string, any>();

  (UserModel as any).findOne = function (query: { email: string }) {
    const user = mockUsers.get(query.email);
    return {
      lean: async () => user || null,
      select: () => ({
        lean: async () => user || null,
      }),
      then: (resolve: (val: any) => void) => resolve(user || null),
    };
  };

  (UserModel as any).create = async function (doc: any) {
    const created = {
      _id: "mock-user-id-" + Date.now(),
      name: doc.name,
      email: doc.email,
      passwordHash: doc.passwordHash,
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    mockUsers.set(doc.email, created);
    return created;
  };

  try {
    // 5a. Name validation on POST /register
    // Missing name
    const resNoName = await fetch(`${baseUrl}/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "user1@example.com", password: "Password123" }),
    });
    assert.equal(resNoName.status, 400);
    const dataNoName = (await resNoName.json()) as { message: string };
    assert.equal(dataNoName.message, "Name must be at least 2 characters long.");

    // Name too short (1 character)
    const resShortName = await fetch(`${baseUrl}/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "A", email: "user2@example.com", password: "Password123" }),
    });
    assert.equal(resShortName.status, 400);
    const dataShortName = (await resShortName.json()) as { message: string };
    assert.equal(dataShortName.message, "Name must be at least 2 characters long.");

    // Name too long (101 characters)
    const resLongName = await fetch(`${baseUrl}/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "A".repeat(101), email: "user3@example.com", password: "Password123" }),
    });
    assert.equal(resLongName.status, 400);
    const dataLongName = (await resLongName.json()) as { message: string };
    assert.equal(dataLongName.message, "Name must not exceed 100 characters.");

    // 5b. Password validation on POST /register
    // Password too short (7 characters)
    const resShortPw = await fetch(`${baseUrl}/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "Valid Name", email: "user4@example.com", password: "1234567" }),
    });
    assert.equal(resShortPw.status, 400);
    const dataShortPw = (await resShortPw.json()) as { message: string };
    assert.equal(dataShortPw.message, "Password must be at least 8 characters long.");

    // Password too long in ASCII (73 bytes)
    const resLongPw = await fetch(`${baseUrl}/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "Valid Name", email: "user5@example.com", password: "A".repeat(73) }),
    });
    assert.equal(resLongPw.status, 400);
    const dataLongPw = (await resLongPw.json()) as { message: string };
    assert.equal(dataLongPw.message, "Password must not exceed 72 bytes in length.");

    // Password too long in UTF-8 Unicode (19 emojis = 76 bytes, length 38)
    const resEmojiPw = await fetch(`${baseUrl}/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "Valid Name", email: "user6@example.com", password: emoji19 }),
    });
    assert.equal(resEmojiPw.status, 400);
    const dataEmojiPw = (await resEmojiPw.json()) as { message: string };
    assert.equal(dataEmojiPw.message, "Password must not exceed 72 bytes in length.");

    // Password exactly 72 bytes in UTF-8 Unicode (18 emojis = 72 bytes)
    const resEmoji72 = await fetch(`${baseUrl}/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "Dr. Emoji", email: "emoji@example.com", password: emoji18 }),
    });
    assert.equal(resEmoji72.status, 201, "18 emojis (72 bytes) must successfully register");
    const dataEmoji72 = (await resEmoji72.json()) as any;
    assert.ok(dataEmoji72.token && dataEmoji72.user);
    assert.equal(dataEmoji72.user.name, "Dr. Emoji");

    // Valid registration with 100-character name and 72-character ASCII password
    const maxName = "A".repeat(100);
    const maxPw = "B".repeat(72);
    const resMaxValid = await fetch(`${baseUrl}/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: maxName, email: "boundary@example.com", password: maxPw }),
    });
    assert.equal(resMaxValid.status, 201, "100-char name and 72-byte password must successfully register");
    const dataMaxValid = (await resMaxValid.json()) as any;
    assert.ok(dataMaxValid.token);
    assert.equal(dataMaxValid.user.name, maxName);

    // 5c. Login endpoint with valid user
    const resLogin = await fetch(`${baseUrl}/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "boundary@example.com", password: maxPw }),
    });
    assert.equal(resLogin.status, 200, "Valid credentials must log in");
    const dataLogin = (await resLogin.json()) as any;
    assert.ok(dataLogin.token);

    // 5d. Login endpoint with legacy user (> 72 bytes)
    // Seed a legacy user into mock store with 80-byte password
    const legacyUserEmail = "legacy@example.com";
    mockUsers.set(legacyUserEmail, {
      _id: "legacy-user-id",
      name: "Legacy User",
      email: legacyUserEmail,
      passwordHash: legacyHash,
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    const resLegacyLogin = await fetch(`${baseUrl}/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: legacyUserEmail, password: legacyPassword }),
    });
    assert.equal(resLegacyLogin.status, 200, "Legacy user with > 72 bytes password must successfully log in");

    // 5e. Login extreme payload (> 4096 bytes) rejected for DoS protection
    const extremePw = "X".repeat(5000);
    const resExtremeLogin = await fetch(`${baseUrl}/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: legacyUserEmail, password: extremePw }),
    });
    assert.equal(resExtremeLogin.status, 400);
    const dataExtreme = (await resExtremeLogin.json()) as { message: string };
    assert.equal(dataExtreme.message, "Password exceeds maximum allowable length.");

    recordPass("HTTP route end-to-end checks passed for registration boundaries and login compatibility");
  } finally {
    // Restore mocks and shut down server
    UserModel.findOne = originalFindOne;
    UserModel.create = originalCreate;
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
  }

  // ---------------------------------------------------------------------------
  // Summary
  // ---------------------------------------------------------------------------
  console.log("\n==================================================================");
  console.log(`ALL AUTHENTICATION VALIDATION TESTS PASSED: ${passed}/${total} test suites`);
  console.log("==================================================================\n");
}

void runTests();
