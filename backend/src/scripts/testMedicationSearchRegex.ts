import assert from "node:assert/strict";
import http from "node:http";
import express from "express";
import { DrugModel } from "../models/drug.js";
import drugRouter from "../routes/drugRoutes.js";
import { escapeRegex } from "../routes/interactionRoutes.js";

console.log("\n==================================================================");
console.log("AEGIS: MEDICATION SEARCH REGEX SANITIZATION & ROUTE TEST SUITE");
console.log("==================================================================\n");

async function runTests(): Promise<void> {
  // ---------------------------------------------------------------------------
  // Suite 1: Unit verification of escapeRegex for all metacharacters
  // ---------------------------------------------------------------------------
  console.log("[Test 1/6] Verifying escapeRegex safely neutralizes all standard regex metacharacters...");

  const metacharacters = [
    ".", "*", "+", "?", "^", "$", "{", "}", "(", ")", "|", "[", "]", "\\",
  ];

  for (const char of metacharacters) {
    const escaped = escapeRegex(`Drug${char}Test`);
    assert.doesNotThrow(() => {
      new RegExp(escaped, "i");
    }, `Escaped character '${char}' must produce valid regular expression`);

    const regex = new RegExp(escaped, "i");
    assert.ok(regex.test(`Drug${char}Test`), `Must match literal '${char}'`);
    assert.equal(
      regex.test(`DrugXTest`),
      false,
      `Escaped '${char}' must not match wildcard character 'X'`,
    );
  }

  // Verify complex strings with unclosed syntax do not throw SyntaxError
  const malformedInputs = [
    "[unclosed-bracket",
    "(unclosed-group",
    "{unclosed-brace",
    "trailing-slash\\",
    "+++multi-plus",
    "***multi-star",
    "???multi-question",
    "a|b(c[d",
  ];

  for (const input of malformedInputs) {
    const escaped = escapeRegex(input);
    assert.doesNotThrow(() => {
      new RegExp(escaped, "i");
    }, `Malformed input '${input}' when escaped must not throw SyntaxError`);

    const regex = new RegExp(escaped, "i");
    assert.ok(regex.test(input), `Must match literal '${input}'`);
  }
  console.log("  ✓ Test 1 Passed: All 14 metacharacters and malformed inputs escaped without syntax errors.");

  // ---------------------------------------------------------------------------
  // Suite 2: Mocked Route Execution and Query Filter Inspection
  // ---------------------------------------------------------------------------
  console.log("\n[Test 2/6] Starting ephemeral Express server with drugRouter...");

  const app = express();
  app.use(express.json());
  app.use("/api/drugs", drugRouter);

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address() as { port: number };
  const baseUrl = `http://127.0.0.1:${address.port}/api/drugs`;

  let lastCapturedQuery: any = null;
  const originalFind = DrugModel.find;

  try {
    // -------------------------------------------------------------------------
    // Test 3: Normal Medication Search
    // -------------------------------------------------------------------------
    console.log("\n[Test 3/6] Verifying normal medication search (q=simvastatin)...");

    const sampleDbResults = [
      {
        _id: "drug-1",
        displayName: "Simvastatin 40 MG Oral Tablet",
        genericName: "Simvastatin",
        rxNormCui: "198211",
        dosageForm: "Oral Tablet",
        route: "Oral",
        strength: "40 MG",
      },
    ];

    (DrugModel as any).find = function (query: any) {
      lastCapturedQuery = query;
      return {
        select: function () {
          return {
            limit: function () {
              return {
                lean: async function () {
                  return sampleDbResults;
                },
              };
            },
          };
        },
      } as any;
    };

    const normalRes = await fetch(`${baseUrl}/search?q=simvastatin`);
    assert.equal(normalRes.status, 200, "Normal search must return HTTP 200 OK");
    const normalData = (await normalRes.json()) as any[];
    assert.equal(normalData.length, 1);
    assert.equal(normalData[0].displayName, "Simvastatin 40 MG Oral Tablet");
    assert.equal(normalData[0].genericName, "Simvastatin");
    assert.equal(normalData[0].rxNormCui, "198211");
    assert.equal(normalData[0].dosageFormCategory, "Tablet");

    // Verify MongoDB query filters
    assert.ok(lastCapturedQuery?.$or, "Query must contain $or conditions");
    assert.deepEqual(lastCapturedQuery.$or[0], {
      displayName: { $regex: "simvastatin", $options: "i" },
    });
    assert.deepEqual(lastCapturedQuery.$or[1], {
      genericName: { $regex: "simvastatin", $options: "i" },
    });
    assert.deepEqual(lastCapturedQuery.$or[2], {
      synonyms: { $regex: "simvastatin", $options: "i" },
    });
    console.log("  ✓ Test 3 Passed: Normal search passes clean regex and formats medication concept correctly.");

    // -------------------------------------------------------------------------
    // Test 4: Search with Regex Metacharacters (Parentheses, Brackets, Plus, Asterisk)
    // -------------------------------------------------------------------------
    console.log("\n[Test 4/6] Verifying regex metacharacters are escaped in MongoDB query...");

    // 4a. Parentheses: e.g. "Aspirin (81 MG)"
    lastCapturedQuery = null;
    const parenRes = await fetch(`${baseUrl}/search?q=${encodeURIComponent("Aspirin (81 MG)")}`);
    assert.equal(parenRes.status, 200);
    assert.equal(
      lastCapturedQuery.$or[0].displayName.$regex,
      "Aspirin \\(81 MG\\)",
      "Parentheses must be escaped with literal backslashes",
    );
    assert.equal(lastCapturedQuery.$or[0].displayName.$options, "i");

    // 4b. Unclosed bracket: e.g. "[unclosed"
    lastCapturedQuery = null;
    const bracketRes = await fetch(`${baseUrl}/search?q=${encodeURIComponent("[unclosed")}`);
    assert.equal(bracketRes.status, 200);
    assert.equal(
      lastCapturedQuery.$or[0].displayName.$regex,
      "\\[unclosed",
      "Opening bracket must be escaped with literal backslash",
    );

    // 4c. Wildcard repetition: e.g. "Drug.*+test"
    lastCapturedQuery = null;
    const wildcardRes = await fetch(`${baseUrl}/search?q=${encodeURIComponent("Drug.*+test")}`);
    assert.equal(wildcardRes.status, 200);
    assert.equal(
      lastCapturedQuery.$or[0].displayName.$regex,
      "Drug\\.\\*\\+test",
      "Dot, asterisk, and plus must all be escaped",
    );

    // 4d. Pipe alternation: e.g. "DrugA|DrugB"
    lastCapturedQuery = null;
    const pipeRes = await fetch(`${baseUrl}/search?q=${encodeURIComponent("DrugA|DrugB")}`);
    assert.equal(pipeRes.status, 200);
    assert.equal(
      lastCapturedQuery.$or[0].displayName.$regex,
      "DrugA\\|DrugB",
      "Pipe alternation character must be escaped to prevent query injection",
    );
    console.log("  ✓ Test 4 Passed: Parentheses, brackets, wildcards, and pipe characters strictly escaped.");

    // -------------------------------------------------------------------------
    // Test 5: Empty and Whitespace Queries
    // -------------------------------------------------------------------------
    console.log("\n[Test 5/6] Verifying empty and whitespace search handling...");

    lastCapturedQuery = null;
    // Missing query parameter
    const noQueryRes = await fetch(`${baseUrl}/search`);
    assert.equal(noQueryRes.status, 200);
    const noQueryData = await noQueryRes.json();
    assert.deepEqual(noQueryData, [], "Missing q parameter must return empty array []");
    assert.equal(lastCapturedQuery, null, "Database find must NOT be invoked for missing q");

    // Empty query parameter
    const emptyQueryRes = await fetch(`${baseUrl}/search?q=`);
    assert.equal(emptyQueryRes.status, 200);
    const emptyQueryData = await emptyQueryRes.json();
    assert.deepEqual(emptyQueryData, [], "Empty q parameter must return empty array []");
    assert.equal(lastCapturedQuery, null, "Database find must NOT be invoked for empty q");

    // Whitespace-only query parameter
    const wsQueryRes = await fetch(`${baseUrl}/search?q=%20%20%20`);
    assert.equal(wsQueryRes.status, 200);
    const wsQueryData = await wsQueryRes.json();
    assert.deepEqual(wsQueryData, [], "Whitespace q parameter must return empty array []");
    assert.equal(lastCapturedQuery, null, "Database find must NOT be invoked for whitespace q");
    console.log("  ✓ Test 5 Passed: Empty, missing, and whitespace queries short-circuit safely.");

    // -------------------------------------------------------------------------
    // Test 6: Database Error Graceful Handling
    // -------------------------------------------------------------------------
    console.log("\n[Test 6/6] Verifying error handling if database query fails...");

    (DrugModel as any).find = function () {
      throw new Error("Simulated database failure");
    };

    const errRes = await fetch(`${baseUrl}/search?q=amiodarone`);
    assert.equal(errRes.status, 500, "Database failure must return HTTP 500");
    const errData = (await errRes.json()) as { message: string };
    assert.equal(errData.message, "Unable to search medications.");
    console.log("  ✓ Test 6 Passed: Database error handled gracefully with 500 error message.");

  } finally {
    // Restore original DrugModel.find
    (DrugModel as any).find = originalFind;
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
  }

  console.log("\n==================================================================");
  console.log("ALL MEDICATION SEARCH REGEX SANITIZATION TESTS PASSED SUCCESSFULLY!");
  console.log("==================================================================\n");
}

void runTests().catch((err) => {
  console.error("Test execution failed:", err);
  process.exitCode = 1;
});
