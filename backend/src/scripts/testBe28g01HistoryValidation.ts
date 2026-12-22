import assert from "node:assert/strict";
import http from "node:http";
import express from "express";
import mongoose from "mongoose";
import { InteractionHistoryModel } from "../models/interactionHistory.js";
import { UserModel } from "../models/user.js";
import historyRouter from "../routes/historyRoutes.js";
import { signToken } from "../utils/auth.js";

async function main() {
  console.log("=== BE-28G-01: Interaction History Validation Caps Tests ===");

  const prevSecret = process.env.JWT_SECRET;
  const testSecret = "test-jwt-secret-minimum-32-characters-long-1234";
  process.env.JWT_SECRET = testSecret;

  const userId = "64b7f8c2e4b0a1b2c3d4e5f6";
  const otherUserId = "64b7f8c2e4b0a1b2c3d4e5f7";
  const token = signToken({ userId, email: "test@example.com" });

  const app = express();
  app.use(express.json({ limit: "2mb" }));
  app.use("/api/history", historyRouter);

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const addr = server.address() as { port: number };
  const baseUrl = `http://127.0.0.1:${addr.port}/api/history`;

  const origFind = InteractionHistoryModel.find;
  const origCount = InteractionHistoryModel.countDocuments;
  const origCreate = InteractionHistoryModel.create;
  const origFindOne = InteractionHistoryModel.findOne;
  const origFindOneAndDelete = InteractionHistoryModel.findOneAndDelete;
  const origUserFindById = UserModel.findById;

  let lastCreatedPayload: Record<string, unknown> = {};
  let lastFindArgs: { skip?: number; limit?: number } = {};

  (UserModel as unknown as Record<string, unknown>).findById = (id: string) => ({
    select: () => ({
      lean: async () =>
        id === userId
          ? {
              _id: new mongoose.Types.ObjectId(userId),
              name: "Test Clinician",
              email: "test@example.com",
              createdAt: new Date(),
              updatedAt: new Date(),
            }
          : null,
    }),
  });

  (InteractionHistoryModel as unknown as Record<string, unknown>).find = () => ({
    sort: () => ({
      skip: (s: number) => {
        lastFindArgs.skip = s;
        return {
          limit: (l: number) => {
            lastFindArgs.limit = l;
            return {
              select: () => ({
                lean: async () => [],
              }),
            };
          },
        };
      },
    }),
  });
  (InteractionHistoryModel as unknown as Record<string, unknown>).countDocuments = async () => 0;
  (InteractionHistoryModel as unknown as Record<string, unknown>).create = async (
    doc: Record<string, unknown>,
  ) => {
    lastCreatedPayload = doc;
    return { _id: "64b7f8c2e4b0a1b2c3d4e5f9", ...doc };
  };
  (InteractionHistoryModel as unknown as Record<string, unknown>).findOne = () => ({
    select: () => ({
      lean: async () => null,
    }),
  });
  (InteractionHistoryModel as unknown as Record<string, unknown>).findOneAndDelete = async () => null;

  const authHeaders = {
    Authorization: `Bearer ${token}`,
    "Content-Type": "application/json",
  };

  const validBody = {
    medications: [
      { rxNormCui: "198211", name: "simvastatin 40 MG Oral Tablet", identifierNamespace: "rxcui", conceptType: "SCD" },
      { rxNormCui: "855332", name: "warfarin sodium 5 MG Oral Tablet", identifierNamespace: "rxcui", conceptType: "SCD" },
    ],
    pairCount: 1,
    highestSeverity: "Major",
    severityCounts: { major: 1, moderate: 0, minor: 0, unknown: 0, none: 0 },
    summaryPairs: [
      {
        drugA: "simvastatin 40 MG Oral Tablet",
        drugB: "warfarin sodium 5 MG Oral Tablet",
        severity: "Major",
        mechanismSnippet: "Increased bleeding risk.",
      },
    ],
  };

  try {
    // 1. Auth required
    const unauth = await fetch(baseUrl);
    assert.equal(unauth.status, 401, "Missing bearer token must return 401");

    // 2. Valid GET pagination
    const getOk = await fetch(`${baseUrl}?page=2&limit=25`, { headers: authHeaders });
    assert.equal(getOk.status, 200);
    assert.equal(lastFindArgs.skip, 25);
    assert.equal(lastFindArgs.limit, 25);

    // 3. Invalid & excessive GET pagination
    for (const qs of [
      "?page=0",
      "?page=-1",
      "?page=1.5",
      "?page=abc",
      "?page=10001",
      "?page=1&page=2",
      "?limit=0",
      "?limit=51",
      "?limit=1000",
      "?limit=xyz",
      "?limit=10&limit=20",
    ]) {
      const res = await fetch(`${baseUrl}${qs}`, { headers: authHeaders });
      assert.equal(res.status, 400, `GET ${qs} must be rejected with 400`);
    }

    // 4. Strict 24-hex ObjectId validation on GET/:id and DELETE/:id (12-char string must fail!)
    for (const badId of ["twelvecharss", "not-an-id", "64b7f8c2e4b0a1b2c3d4e5fz"]) {
      const g = await fetch(`${baseUrl}/${badId}`, { headers: authHeaders });
      assert.equal(g.status, 400, `GET /${badId} must return 400`);
      const d = await fetch(`${baseUrl}/${badId}`, { method: "DELETE", headers: authHeaders });
      assert.equal(d.status, 400, `DELETE /${badId} must return 400`);
    }

    // Valid ObjectId not owned -> 404
    const notFound = await fetch(`${baseUrl}/${otherUserId}`, { headers: authHeaders });
    assert.equal(notFound.status, 404);

    // 5. Valid POST including PV Signal summaryPair & ownership strictly from JWT
    const pvBody = {
      ...validBody,
      userId: otherUserId, // spoof attempt must be ignored
      highestSeverity: "Unknown",
      severityCounts: { major: 0, moderate: 0, minor: 0, unknown: 1, none: 0 },
      summaryPairs: [
        { drugA: "A", drugB: "B", severity: "PV Signal", mechanismSnippet: "Signal" },
      ],
    };
    const postOk = await fetch(baseUrl, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify(pvBody),
    });
    assert.equal(postOk.status, 201);
    assert.equal(String(lastCreatedPayload.userId), userId, "userId must come from JWT, never request body");

    // 6. Reject invalid severityCounts (NaN-via-string, float, negative, oversized, non-object)
    const badSeverityCountsCases = [
      null,
      [],
      { major: "abc", moderate: 0, minor: 0, unknown: 0, none: 0 },
      { major: 1.5, moderate: 0, minor: 0, unknown: 0, none: 0 },
      { major: -1, moderate: 0, minor: 0, unknown: 0, none: 0 },
      { major: 191, moderate: 0, minor: 0, unknown: 0, none: 0 },
      { major: true, moderate: 0, minor: 0, unknown: 0, none: 0 },
    ];
    for (const sc of badSeverityCountsCases) {
      const res = await fetch(baseUrl, {
        method: "POST",
        headers: authHeaders,
        body: JSON.stringify({ ...validBody, severityCounts: sc }),
      });
      assert.equal(res.status, 400, `Bad severityCounts ${JSON.stringify(sc)} must return 400`);
    }

    // 7. Reject invalid pairCount
    for (const pc of [-1, 1.5, 191, "1", null]) {
      const res = await fetch(baseUrl, {
        method: "POST",
        headers: authHeaders,
        body: JSON.stringify({ ...validBody, pairCount: pc }),
      });
      assert.equal(res.status, 400, `Bad pairCount ${JSON.stringify(pc)} must return 400`);
    }

    // 8. Reject oversized medications (>20), oversized strings, invalid namespace/conceptType, too many brandNames
    const tooManyMeds = Array.from({ length: 21 }, (_, i) => ({
      rxNormCui: String(1000 + i),
      name: `Drug ${i}`,
    }));
    assert.equal(
      (await fetch(baseUrl, { method: "POST", headers: authHeaders, body: JSON.stringify({ ...validBody, medications: tooManyMeds }) })).status,
      400,
    );
    assert.equal(
      (await fetch(baseUrl, { method: "POST", headers: authHeaders, body: JSON.stringify({ ...validBody, medications: [{ rxNormCui: "1", name: "x".repeat(301) }] }) })).status,
      400,
    );
    assert.equal(
      (await fetch(baseUrl, { method: "POST", headers: authHeaders, body: JSON.stringify({ ...validBody, medications: [{ rxNormCui: "1", name: "Drug", brandNames: Array.from({ length: 26 }, (_, i) => `B${i}`) }] }) })).status,
      400,
    );
    assert.equal(
      (await fetch(baseUrl, { method: "POST", headers: authHeaders, body: JSON.stringify({ ...validBody, medications: [{ rxNormCui: "1", name: "Drug", identifierNamespace: "invalid" }] }) })).status,
      400,
    );
    assert.equal(
      (await fetch(baseUrl, { method: "POST", headers: authHeaders, body: JSON.stringify({ ...validBody, medications: [{ rxNormCui: "1", name: "Drug", conceptType: "IN" }] }) })).status,
      400,
    );
    assert.equal(
      (await fetch(baseUrl, { method: "POST", headers: authHeaders, body: JSON.stringify({ ...validBody, medications: [{ rxNormCui: { nested: 1 }, name: "Drug" }] }) })).status,
      400,
    );

    // 9. Reject invalid / oversized summaryPairs
    assert.equal(
      (await fetch(baseUrl, { method: "POST", headers: authHeaders, body: JSON.stringify({ ...validBody, summaryPairs: [{ drugA: "A", drugB: "B", severity: "Bogus" }] }) })).status,
      400,
      "Invalid summaryPairs.severity must return 400",
    );
    assert.equal(
      (await fetch(baseUrl, { method: "POST", headers: authHeaders, body: JSON.stringify({ ...validBody, summaryPairs: [{ drugA: "A", drugB: "B", severity: "Major", mechanismSnippet: "s".repeat(1001) }] }) })).status,
      400,
      "Oversized mechanismSnippet must return 400",
    );
    const tooManySummary = Array.from({ length: 191 }, (_, i) => ({
      drugA: `A${i}`,
      drugB: `B${i}`,
      severity: "None",
    }));
    assert.equal(
      (await fetch(baseUrl, { method: "POST", headers: authHeaders, body: JSON.stringify({ ...validBody, summaryPairs: tooManySummary }) })).status,
      400,
      "Oversized summaryPairs (>190) must return 400",
    );
    assert.equal(
      (await fetch(baseUrl, { method: "POST", headers: authHeaders, body: JSON.stringify({ ...validBody, summaryPairs: "not-an-array" }) })).status,
      400,
    );

    // 10. Non-object JSON body
    assert.equal(
      (await fetch(baseUrl, { method: "POST", headers: authHeaders, body: JSON.stringify([]) })).status,
      400,
    );

    console.log("  ✓ All BE-28G-01 history validation cap assertions passed.");
  } finally {
    process.env.JWT_SECRET = prevSecret;
    (InteractionHistoryModel as unknown as Record<string, unknown>).find = origFind;
    (InteractionHistoryModel as unknown as Record<string, unknown>).countDocuments = origCount;
    (InteractionHistoryModel as unknown as Record<string, unknown>).create = origCreate;
    (InteractionHistoryModel as unknown as Record<string, unknown>).findOne = origFindOne;
    (InteractionHistoryModel as unknown as Record<string, unknown>).findOneAndDelete = origFindOneAndDelete;
    (UserModel as unknown as Record<string, unknown>).findById = origUserFindById;
    await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
