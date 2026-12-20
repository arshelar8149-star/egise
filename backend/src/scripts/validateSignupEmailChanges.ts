import "dotenv/config";
import mongoose from "mongoose";
import { UserModel } from "../models/user.js";

const BACKEND_URL = process.env.API_BASE_URL || "http://127.0.0.1:3000";
const EMAIL_REGEX = /^[^\s@]+@[a-zA-Z0-9-]+(?:\.[a-zA-Z0-9-]+)*\.[a-zA-Z]{2,}$/;

const VALID_EMAILS = [
  "user@gmail.com",
  "doctor@hospital.org",
  "name@company.in",
  "person@university.edu",
  "user@company.net",
  "user@hospital.co.uk",
];

const INVALID_EMAILS = [
  "user@",
  "@gmail.com",
  "user@gmail",
  "user gmail.com",
  "user@.com",
];

async function runValidation() {
  console.log("=================================================================");
  console.log("VALIDATING SIGNUP FORM CHANGES & EMAIL VALIDATION");
  console.log("=================================================================\n");

  // Step 1: Unit tests on EMAIL_REGEX
  console.log("--- 1. Testing Regex Evaluation ---");
  for (const email of VALID_EMAILS) {
    const passed = EMAIL_REGEX.test(email);
    if (!passed) {
      throw new Error(`FAIL: Valid email '${email}' was unexpectedly rejected by regex.`);
    }
    console.log(`✓ Accepted valid email: ${email}`);
  }

  for (const email of INVALID_EMAILS) {
    const rejected = !EMAIL_REGEX.test(email);
    if (!rejected) {
      throw new Error(`FAIL: Invalid email '${email}' was unexpectedly accepted by regex.`);
    }
    console.log(`✓ Rejected invalid email: ${email}`);
  }

  // Step 2: Test backend registration endpoint with valid email domains
  console.log("\n--- 2. Testing Backend Registration with Various Domains ---");
  const testUsersToClean: string[] = [];

  for (const [idx, baseEmail] of VALID_EMAILS.entries()) {
    const [userPart, domainPart] = baseEmail.split("@");
    const uniqueEmail = `${userPart}_${Date.now()}_${idx}@${domainPart}`;
    testUsersToClean.push(uniqueEmail.toLowerCase());

    const res = await fetch(`${BACKEND_URL}/api/auth/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: `Clinician ${idx}`,
        email: uniqueEmail,
        password: "ValidPassword123!",
      }),
    });

    const data = (await res.json()) as { message?: string; token?: string; user?: { email: string } };
    if (res.status !== 201 || !data.token || data.user?.email !== uniqueEmail.toLowerCase()) {
      throw new Error(`FAIL: Registration failed for valid email '${uniqueEmail}'. Status: ${res.status}, Message: ${data.message}`);
    }
    console.log(`✓ Backend successfully registered user with domain '@${domainPart}' (${res.status} Created).`);

    // Step 3: Test login with the newly created user
    const loginRes = await fetch(`${BACKEND_URL}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: uniqueEmail,
        password: "ValidPassword123!",
      }),
    });
    const loginData = (await loginRes.json()) as { message?: string; token?: string };
    if (loginRes.status !== 200 || !loginData.token) {
      throw new Error(`FAIL: Login failed for registered user '${uniqueEmail}'. Status: ${loginRes.status}`);
    }
    console.log(`  ✓ Login successfully verified for '${uniqueEmail}' (${loginRes.status} OK).`);
  }

  // Step 4: Test backend rejection of malformed email addresses
  console.log("\n--- 3. Testing Backend Rejection of Malformed Emails ---");
  for (const invalidEmail of INVALID_EMAILS) {
    const res = await fetch(`${BACKEND_URL}/api/auth/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "Test User",
        email: invalidEmail,
        password: "ValidPassword123!",
      }),
    });

    const data = (await res.json()) as { message?: string };
    if (res.status !== 400 || data.message !== "A valid email address is required.") {
      throw new Error(`FAIL: Backend did not reject malformed email '${invalidEmail}'. Status: ${res.status}`);
    }
    console.log(`✓ Backend correctly rejected malformed email '${invalidEmail}' (400 Bad Request: "${data.message}").`);
  }

  // Step 5: Clean up test users
  console.log("\n--- 4. Cleanup ---");
  const mongoUri = process.env.MONGODB_URI || "mongodb://127.0.0.1:27017/drug-interaction-platform";
  await mongoose.connect(mongoUri, { autoIndex: false });
  const deleteResult = await UserModel.deleteMany({ email: { $in: testUsersToClean } });
  console.log(`✓ Cleaned up ${deleteResult.deletedCount} temporary test users.`);
  await mongoose.disconnect();

  console.log("\n=================================================================");
  console.log("ALL EMAIL & SIGNUP VALIDATION TESTS PASSED SUCCESSFULLY!");
  console.log("=================================================================");
  process.exit(0);
}

runValidation().catch((err) => {
  console.error("Validation failed with error:", err);
  process.exit(1);
});
