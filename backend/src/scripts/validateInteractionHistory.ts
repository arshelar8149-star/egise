import "dotenv/config";
import mongoose from "mongoose";
import { InteractionHistoryModel } from "../models/interactionHistory.js";
import { UserModel } from "../models/user.js";

const BACKEND_URL = "http://127.0.0.1:3000";

const userEmailA = `history_test_user_a_${Date.now()}@hospital.org`;
const userEmailB = `history_test_user_b_${Date.now()}@hospital.org`;
const testPassword = "Password123!";

async function runValidation(): Promise<void> {
  console.log("=================================================================");
  console.log("STEP 6A: INTERACTION HISTORY BACKEND INFRASTRUCTURE VALIDATION");
  console.log("=================================================================");

  // Connect to MongoDB for verification and cleanup
  const mongoUri = process.env.MONGODB_URI;
  if (!mongoUri) {
    throw new Error("MONGODB_URI is not configured.");
  }
  await mongoose.connect(mongoUri, { autoIndex: false });
  console.log("✓ Connected to MongoDB directly for verification and cleanup.");

  let tokenA = "";
  let tokenB = "";
  let userAId = "";
  let userBId = "";

  const createdRecordIds: string[] = [];

  try {
    // -----------------------------------------------------------------
    // 1. Backend health
    // -----------------------------------------------------------------
    console.log("\n[Test 1] Verifying backend health...");
    const healthRes = await fetch(`${BACKEND_URL}/health`);
    const healthJson = (await healthRes.json()) as { status?: string };
    if (healthRes.status !== 200 || healthJson.status !== "ok") {
      throw new Error(`Health check failed: ${JSON.stringify(healthJson)}`);
    }
    console.log("✓ Backend is healthy (200 OK).");

    // -----------------------------------------------------------------
    // 2. Create authenticated test users A and B
    // -----------------------------------------------------------------
    console.log("\n[Test 2] Creating two authenticated test clinicians (User A and User B)...");
    const regResA = await fetch(`${BACKEND_URL}/api/auth/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "Dr. Alice History",
        email: userEmailA,
        password: testPassword,
      }),
    });
    const regJsonA = (await regResA.json()) as { token: string; user: { id: string } };
    if (regResA.status !== 201 || !regJsonA.token) {
      throw new Error(`Failed to create User A: ${JSON.stringify(regJsonA)}`);
    }
    tokenA = regJsonA.token;
    userAId = regJsonA.user.id;

    const regResB = await fetch(`${BACKEND_URL}/api/auth/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "Dr. Bob MultiTenant",
        email: userEmailB,
        password: testPassword,
      }),
    });
    const regJsonB = (await regResB.json()) as { token: string; user: { id: string } };
    if (regResB.status !== 201 || !regJsonB.token) {
      throw new Error(`Failed to create User B: ${JSON.stringify(regJsonB)}`);
    }
    tokenB = regJsonB.token;
    userBId = regJsonB.user.id;
    console.log("✓ Created User A and User B with active JWT tokens.");

    // -----------------------------------------------------------------
    // 3. GET /api/history without token → 401
    // -----------------------------------------------------------------
    console.log("\n[Test 3] Testing GET /api/history without token...");
    const getNoTokenRes = await fetch(`${BACKEND_URL}/api/history`);
    if (getNoTokenRes.status !== 401) {
      throw new Error(`Expected 401 for GET without token, got ${getNoTokenRes.status}`);
    }
    console.log("✓ GET /api/history without token correctly rejected with 401 Unauthorized.");

    // -----------------------------------------------------------------
    // 4. POST /api/history without token → 401
    // -----------------------------------------------------------------
    console.log("\n[Test 4] Testing POST /api/history without token...");
    const postNoTokenRes = await fetch(`${BACKEND_URL}/api/history`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ pairCount: 1 }),
    });
    if (postNoTokenRes.status !== 401) {
      throw new Error(`Expected 401 for POST without token, got ${postNoTokenRes.status}`);
    }
    console.log("✓ POST /api/history without token correctly rejected with 401 Unauthorized.");

    // -----------------------------------------------------------------
    // 5. DELETE /api/history without token → 401
    // -----------------------------------------------------------------
    console.log("\n[Test 5] Testing DELETE /api/history/:id without token...");
    const fakeId = new mongoose.Types.ObjectId().toString();
    const delNoTokenRes = await fetch(`${BACKEND_URL}/api/history/${fakeId}`, {
      method: "DELETE",
    });
    if (delNoTokenRes.status !== 401) {
      throw new Error(`Expected 401 for DELETE without token, got ${delNoTokenRes.status}`);
    }
    console.log("✓ DELETE /api/history/:id without token correctly rejected with 401 Unauthorized.");

    // -----------------------------------------------------------------
    // 6 & 7. Create valid history record with authenticated user A
    // -----------------------------------------------------------------
    console.log("\n[Test 6 & 7] Creating a valid history record for User A...");
    const recordPayload1 = {
      // Intentionally pass an attacker-supplied userId in body to verify server ignores it!
      userId: new mongoose.Types.ObjectId().toString(),
      medications: [
        { rxNormCui: "12323821", name: "Simvastatin 20 MG Oral Tablet", dosageForm: "Oral Tablet" },
        { rxNormCui: "12342459", name: "Amiodarone hydrochloride 200 MG Oral Tablet", dosageForm: "Oral Tablet" },
      ],
      pairCount: 1,
      highestSeverity: "Major",
      severityCounts: { major: 1, moderate: 0, minor: 0, unknown: 0, none: 0 },
      summaryPairs: [
        {
          drugA: "Simvastatin",
          drugB: "Amiodarone",
          severity: "Major",
          mechanismSnippet: "Inhibition of CYP3A4 metabolism significantly increases simvastatin exposure.",
        },
      ],
    };

    const createRes1 = await fetch(`${BACKEND_URL}/api/history`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${tokenA}`,
      },
      body: JSON.stringify(recordPayload1),
    });

    const createJson1 = (await createRes1.json()) as {
      message?: string;
      record?: { _id: string; userId: string; highestSeverity: string; pairCount: number };
    };

    if (createRes1.status !== 201 || !createJson1.record) {
      throw new Error(`Failed to create history record: ${JSON.stringify(createJson1)}`);
    }

    const recordA1Id = createJson1.record._id;
    createdRecordIds.push(recordA1Id);

    // Verify userId was taken strictly from session and not client body
    if (createJson1.record.userId !== userAId) {
      throw new Error(`SECURITY VIOLATION: Record userId (${createJson1.record.userId}) did not match authenticated user (${userAId})!`);
    }
    console.log("✓ History record created (201 Created). Client-supplied userId correctly ignored.");

    // -----------------------------------------------------------------
    // 8. GET history returns created record
    // -----------------------------------------------------------------
    console.log("\n[Test 8] Fetching history for User A (GET /api/history)...");
    const getHistResA = await fetch(`${BACKEND_URL}/api/history`, {
      headers: { Authorization: `Bearer ${tokenA}` },
    });
    const getHistJsonA = (await getHistResA.json()) as {
      records: Array<{ _id: string; pairCount: number }>;
      total: number;
    };

    if (getHistResA.status !== 200 || !Array.isArray(getHistJsonA.records)) {
      throw new Error(`GET /api/history failed: ${JSON.stringify(getHistJsonA)}`);
    }
    const foundA1 = getHistJsonA.records.find((r) => r._id === recordA1Id);
    if (!foundA1) {
      throw new Error("Created record was not returned in history list.");
    }
    console.log(`✓ GET /api/history successfully returned created record (total: ${getHistJsonA.total}).`);

    // -----------------------------------------------------------------
    // 9. GET single record works
    // -----------------------------------------------------------------
    console.log("\n[Test 9] Fetching single record via GET /api/history/:id...");
    const getSingleRes = await fetch(`${BACKEND_URL}/api/history/${recordA1Id}`, {
      headers: { Authorization: `Bearer ${tokenA}` },
    });
    const getSingleJson = (await getSingleRes.json()) as { _id: string; highestSeverity: string };
    if (getSingleRes.status !== 200 || getSingleJson._id !== recordA1Id) {
      throw new Error(`GET single record failed: ${JSON.stringify(getSingleJson)}`);
    }
    console.log("✓ GET /api/history/:id returned the requested record.");

    // -----------------------------------------------------------------
    // 10 & 11. Create multiple records and test pagination
    // -----------------------------------------------------------------
    console.log("\n[Test 10 & 11] Creating additional records to test pagination...");
    const recordPayload2 = {
      medications: [
        { rxNormCui: "12323821", name: "Simvastatin 20 MG Oral Tablet" },
        { rxNormCui: "12347465", name: "Verapamil Hydrochloride 80 MG Oral Tablet" },
      ],
      pairCount: 1,
      highestSeverity: "Major",
      severityCounts: { major: 1, moderate: 0, minor: 0, unknown: 0, none: 0 },
    };

    const recordPayload3 = {
      medications: [
        { rxNormCui: "12345678", name: "Metformin 500 MG Oral Tablet" },
        { rxNormCui: "12389101", name: "Lisinopril 10 MG Oral Tablet" },
      ],
      pairCount: 1,
      highestSeverity: "Minor",
      severityCounts: { major: 0, moderate: 0, minor: 1, unknown: 0, none: 0 },
    };

    const createRes2 = await fetch(`${BACKEND_URL}/api/history`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${tokenA}` },
      body: JSON.stringify(recordPayload2),
    });
    const cJson2 = (await createRes2.json()) as { record: { _id: string } };
    createdRecordIds.push(cJson2.record._id);

    const createRes3 = await fetch(`${BACKEND_URL}/api/history`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${tokenA}` },
      body: JSON.stringify(recordPayload3),
    });
    const cJson3 = (await createRes3.json()) as { record: { _id: string } };
    createdRecordIds.push(cJson3.record._id);

    // Test pagination limit = 2
    const paginatedRes = await fetch(`${BACKEND_URL}/api/history?page=1&limit=2`, {
      headers: { Authorization: `Bearer ${tokenA}` },
    });
    const paginatedJson = (await paginatedRes.json()) as {
      records: unknown[];
      page: number;
      limit: number;
      total: number;
      totalPages: number;
    };

    if (
      paginatedRes.status !== 200 ||
      paginatedJson.records.length !== 2 ||
      paginatedJson.total !== 3 ||
      paginatedJson.totalPages !== 2
    ) {
      throw new Error(`Pagination failed: ${JSON.stringify(paginatedJson)}`);
    }
    console.log(`✓ Pagination verified: limit 2 returned ${paginatedJson.records.length} items (page ${paginatedJson.page}/${paginatedJson.totalPages}, total ${paginatedJson.total}).`);

    // -----------------------------------------------------------------
    // 12. Newest records appear first
    // -----------------------------------------------------------------
    console.log("\n[Test 12] Verifying sort order (newest first)...");
    const allRecordsRes = await fetch(`${BACKEND_URL}/api/history?limit=10`, {
      headers: { Authorization: `Bearer ${tokenA}` },
    });
    const allJson = (await allRecordsRes.json()) as { records: Array<{ _id: string; createdAt: string }> };
    const dates = allJson.records.map((r) => new Date(r.createdAt).getTime());
    for (let i = 0; i < dates.length - 1; i++) {
      if (dates[i] < dates[i + 1]) {
        throw new Error("Sort order violation: records are not sorted newest first.");
      }
    }
    console.log("✓ Records correctly sorted by createdAt descending (newest first).");

    // -----------------------------------------------------------------
    // 13. Tenant isolation: Attempt to access User A's record using User B's token
    // -----------------------------------------------------------------
    console.log("\n[Test 13] Verifying ownership protection: User B attempts to access User A's record...");
    const crossAccessRes = await fetch(`${BACKEND_URL}/api/history/${recordA1Id}`, {
      headers: { Authorization: `Bearer ${tokenB}` },
    });
    if (crossAccessRes.status !== 404) {
      throw new Error(`TENANT ISOLATION FAILURE: Expected 404 for cross-user record access, got ${crossAccessRes.status}`);
    }
    console.log("✓ Ownership protection verified: User B cannot access User A's record (responded with 404).");

    // -----------------------------------------------------------------
    // 14. Tenant isolation: Attempt to delete User A's record using User B's token
    // -----------------------------------------------------------------
    console.log("\n[Test 14] Verifying delete ownership protection: User B attempts to delete User A's record...");
    const crossDeleteRes = await fetch(`${BACKEND_URL}/api/history/${recordA1Id}`, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${tokenB}` },
    });
    if (crossDeleteRes.status !== 404) {
      throw new Error(`TENANT ISOLATION FAILURE: Expected 404 for cross-user record deletion, got ${crossDeleteRes.status}`);
    }
    console.log("✓ Delete ownership protection verified: User B cannot delete User A's record (responded with 404).");

    // -----------------------------------------------------------------
    // 15 & 16. Delete own record and confirm it no longer appears
    // -----------------------------------------------------------------
    console.log("\n[Test 15 & 16] Deleting own record (User A deletes Record 1)...");
    const ownDeleteRes = await fetch(`${BACKEND_URL}/api/history/${recordA1Id}`, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${tokenA}` },
    });
    if (ownDeleteRes.status !== 200) {
      throw new Error(`Failed to delete own record: status ${ownDeleteRes.status}`);
    }

    const checkDeletedRes = await fetch(`${BACKEND_URL}/api/history/${recordA1Id}`, {
      headers: { Authorization: `Bearer ${tokenA}` },
    });
    if (checkDeletedRes.status !== 404) {
      throw new Error(`Deleted record still accessible: status ${checkDeletedRes.status}`);
    }
    console.log("✓ Record successfully deleted and verified absent (404 on subsequent lookup).");

    // -----------------------------------------------------------------
    // 17. Confirm existing public /api/interactions/check remains accessible
    // -----------------------------------------------------------------
    console.log("\n[Test 17] Regression check: Verifying /api/interactions/check remains PUBLIC and functional...");
    const publicCheckRes = await fetch(`${BACKEND_URL}/api/interactions/check`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ rxNormCuis: ["12323821", "12342459"] }),
    });
    if (publicCheckRes.status !== 200) {
      throw new Error(`Regression: /api/interactions/check failed with status ${publicCheckRes.status}`);
    }
    const publicCheckJson = (await publicCheckRes.json()) as { checkedPairs: number };
    console.log(`✓ /api/interactions/check is 100% public, unauthenticated, and functional (checkedPairs: ${publicCheckJson.checkedPairs}).`);

    // -----------------------------------------------------------------
    // 18. Confirm existing /api/drugs/search remains accessible
    // -----------------------------------------------------------------
    console.log("\n[Test 18] Regression check: Verifying /api/drugs/search remains PUBLIC and functional...");
    const publicDrugRes = await fetch(`${BACKEND_URL}/api/drugs/search?q=aspirin`);
    if (publicDrugRes.status !== 200) {
      throw new Error(`Regression: /api/drugs/search failed with status ${publicDrugRes.status}`);
    }
    const publicDrugJson = (await publicDrugRes.json()) as Array<{ displayName: string }>;
    console.log(`✓ /api/drugs/search is 100% public, unauthenticated, and functional (found ${publicDrugJson.length} results).`);

    console.log("\n=================================================================");
    console.log("ALL 18 STEP 6A INTERACTION HISTORY TESTS PASSED SUCCESSFULLY!");
    console.log("=================================================================");
  } finally {
    // Cleanup temporary test data from MongoDB
    console.log("\n[Cleanup] Removing temporary test records and users from MongoDB...");
    await InteractionHistoryModel.deleteMany({
      userId: { $in: [userAId, userBId] },
    });
    await UserModel.deleteMany({
      email: { $in: [userEmailA.toLowerCase(), userEmailB.toLowerCase()] },
    });
    await mongoose.disconnect();
    console.log("✓ Temporary test data purged and MongoDB disconnected cleanly.");
  }
}

void runValidation().catch((err) => {
  console.error("FATAL: Step 6A validation failed:", err);
  process.exitCode = 1;
});
