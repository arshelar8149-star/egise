import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function readRepoFile(relPath: string): string {
  return fs.readFileSync(path.join(REPO_ROOT, relPath), "utf8");
}

function createMemoryStorage() {
  const store = new Map<string, string>();
  return {
    getItem: (key: string) => (store.has(key) ? store.get(key)! : null),
    setItem: (key: string, value: string) => {
      store.set(key, String(value));
    },
    removeItem: (key: string) => {
      store.delete(key);
    },
    clear: () => {
      store.clear();
    },
    key: (index: number) => [...store.keys()][index] ?? null,
    get length() {
      return store.size;
    },
    dump: () => Object.fromEntries(store.entries()),
  };
}

async function main() {
  console.log("=== FE-06 & FE-13: Auth Expiry, Logout Cleanup & AbortController Tests ===");

  const localStore = createMemoryStorage();
  const sessionStore = createMemoryStorage();
  const prevLocal = (globalThis as Record<string, unknown>).localStorage;
  const prevSession = (globalThis as Record<string, unknown>).sessionStorage;
  const prevWindow = (globalThis as Record<string, unknown>).window;
  const prevFetch = globalThis.fetch;

  (globalThis as Record<string, unknown>).localStorage = localStore;
  (globalThis as Record<string, unknown>).sessionStorage = sessionStore;
  (globalThis as Record<string, unknown>).window = {
    location: { hostname: "127.0.0.1", pathname: "/dashboard", search: "", hash: "" },
    localStorage: localStore,
    sessionStorage: sessionStore,
  };

  try {
    const client = await import("../frontend/src/api/client.ts");
    const authStorage = await import("../frontend/src/lib/authStorage.ts");
    const navigation = await import("../frontend/src/lib/navigation.ts");

    // 1. FE-06: 401 on loginApi must NEVER trigger unauthorized handler
    let unauthorizedCalls = 0;
    client.setUnauthorizedHandler(() => {
      unauthorizedCalls++;
      authStorage.removeStoredToken();
    });

    authStorage.setStoredToken("valid-token-1");
    globalThis.fetch = async () =>
      new Response(JSON.stringify({ message: "Invalid email or password." }), {
        status: 401,
        headers: { "Content-Type": "application/json" },
      });

    await assert.rejects(
      () => client.loginApi({ email: "a@b.com", password: "wrong" }),
      /Invalid email or password/,
    );
    assert.equal(unauthorizedCalls, 0, "Wrong-password 401 on /login must not trigger session expiry");
    assert.equal(authStorage.getStoredToken(), "valid-token-1");

    // 2. FE-06: 500/503/404 on authenticated endpoints must NOT log out user
    for (const status of [400, 404, 500, 503]) {
      globalThis.fetch = async () =>
        new Response(JSON.stringify({ message: `Error ${status}` }), {
          status,
          headers: { "Content-Type": "application/json" },
        });
      await assert.rejects(() => client.getHistoryApi(1, 10));
      assert.equal(unauthorizedCalls, 0, `Status ${status} must not trigger logout`);
      assert.equal(authStorage.getStoredToken(), "valid-token-1");
    }

    // 3. FE-06: Network failure must NOT log out user
    globalThis.fetch = async () => {
      throw new TypeError("Failed to fetch");
    };
    await assert.rejects(() => client.getMeApi("valid-token-1"));
    assert.equal(unauthorizedCalls, 0, "Network error must not trigger logout");
    assert.equal(authStorage.getStoredToken(), "valid-token-1");

    // 4. FE-06: Valid authenticated session preserved on 200
    globalThis.fetch = async () =>
      new Response(JSON.stringify({ records: [], page: 1, limit: 10, total: 0, totalPages: 1 }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    const okRes = await client.getHistoryApi(1, 10);
    assert.equal(okRes.page, 1);
    assert.equal(unauthorizedCalls, 0);
    assert.equal(authStorage.getStoredToken(), "valid-token-1");

    // 5. FE-06: Stale token 401 must NOT log out newer active session
    client.notifyUnauthorizedResponse("old-stale-token");
    assert.equal(unauthorizedCalls, 0, "Stale token 401 must not log out current token");
    assert.equal(authStorage.getStoredToken(), "valid-token-1");

    // 6. FE-06: Active token 401 triggers single-shot logout handler & concurrent 401s do not duplicate
    globalThis.fetch = async () =>
      new Response(JSON.stringify({ message: "Token expired" }), {
        status: 401,
        headers: { "Content-Type": "application/json" },
      });
    await assert.rejects(() => client.getHistoryApi(1, 10));
    assert.equal(unauthorizedCalls, 1, "Active token 401 must fire unauthorized handler once");
    assert.equal(authStorage.getStoredToken(), null, "Token must be cleared on 401 expiry");

    // Second notification for same expired token must not re-fire
    client.notifyUnauthorizedResponse("valid-token-1");
    assert.equal(unauthorizedCalls, 1, "Duplicate 401 for same token must not loop");

    // Re-login with fresh token resets notification tracking
    client.resetUnauthorizedNotification();
    authStorage.setStoredToken("valid-token-2");
    await assert.rejects(() => client.updateProfileApi({ name: "Dr Test" }));
    assert.equal(unauthorizedCalls, 2, "Fresh session token 401 must fire handler cleanly");
    assert.equal(authStorage.getStoredToken(), null);

    // 7. FE-13: Logout sessionStorage cleanup preserves unrelated preferences & theme
    localStore.setItem("egise-theme", "dark");
    localStore.setItem("unrelated_pref", "keep-me");
    sessionStore.setItem("egise_active_results", JSON.stringify({ pairResults: [1] }));
    sessionStore.setItem("egise_active_regimen", JSON.stringify([{ rxNormCui: "123" }]));
    sessionStore.setItem("unrelated_tab_note", "preserve");

    navigation.clearRegimenSession();

    assert.equal(sessionStore.getItem("egise_active_results"), null);
    assert.equal(sessionStore.getItem("egise_active_regimen"), null);
    assert.equal(sessionStore.getItem("unrelated_tab_note"), "preserve", "Unrelated sessionStorage key must remain intact");
    assert.equal(localStore.getItem("egise-theme"), "dark", "Theme preference must remain intact");
    assert.equal(localStore.getItem("unrelated_pref"), "keep-me", "Unrelated localStorage key must remain intact");

    // 8. FE-13: getDrugInformation forwards AbortSignal and propagates AbortError cleanly
    let receivedSignal: AbortSignal | undefined;
    const controller = new AbortController();
    globalThis.fetch = async (_input, init) => {
      receivedSignal = init?.signal ?? undefined;
      controller.abort();
      const abortErr = new Error("Aborted");
      abortErr.name = "AbortError";
      throw abortErr;
    };
    await assert.rejects(
      () => client.getDrugInformation("198211", { signal: controller.signal }),
      (err: unknown) => err instanceof Error && err.name === "AbortError",
    );
    assert.equal(receivedSignal, controller.signal, "getDrugInformation must pass AbortSignal to fetch");

    // 9. Static wiring checks
    const authCtxSrc = readRepoFile("frontend/src/context/AuthContext.tsx");
    const appSrc = readRepoFile("frontend/src/App.tsx");
    const drugInfoSrc = readRepoFile("frontend/src/pages/DrugInformationPage.tsx");
    const historySrc = readRepoFile("frontend/src/pages/HistoryPage.tsx");
    const dashboardSrc = readRepoFile("frontend/src/pages/DashboardPage.tsx");

    assert.ok(authCtxSrc.includes("setUnauthorizedHandler("), "AuthContext must register 401 unauthorized handler");
    assert.ok(authCtxSrc.includes("clearRegimenSession()"), "AuthContext must clear regimen/results sessionStorage on logout/expiry");
    assert.ok(authCtxSrc.includes("resetUnauthorizedNotification()"), "AuthContext must reset 401 guard on login/register/logout");
    assert.ok(appSrc.includes("wasAuthenticatedRef"), "App.tsx must clear in-memory regimen/results when auth transitions true -> false");
    assert.ok(appSrc.includes('replace: true'), "App.tsx protected route redirect must use replace: true to prevent history loops");
    assert.ok(historySrc.includes("error.status === 401"), "HistoryPage must suppress transient error banner on 401 expiry");
    assert.ok(dashboardSrc.includes("error.status === 401"), "DashboardPage must suppress transient error banner on 401 expiry");

    assert.ok(drugInfoSrc.includes("detailControllerRef"), "DrugInformationPage must track AbortController for detail fetches");
    assert.ok(drugInfoSrc.includes("detailRequestIdRef"), "DrugInformationPage must guard against out-of-order detail responses");
    assert.ok(drugInfoSrc.includes("signal: controller.signal"), "DrugInformationPage must pass AbortSignal to getDrugInformation");
    assert.ok(drugInfoSrc.includes("searchControllerRef.current?.abort()"), "DrugInformationPage must abort search on unmount / new search");
    assert.ok(drugInfoSrc.includes("detailControllerRef.current?.abort()"), "DrugInformationPage must abort detail request on change / unmount");
    assert.ok(drugInfoSrc.includes("isAbortError("), "DrugInformationPage must suppress error UI on AbortError");

    console.log("  ✓ All FE-06 & FE-13 regression assertions passed.");
  } finally {
    globalThis.fetch = prevFetch;
    (globalThis as Record<string, unknown>).localStorage = prevLocal;
    (globalThis as Record<string, unknown>).sessionStorage = prevSession;
    (globalThis as Record<string, unknown>).window = prevWindow;
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
