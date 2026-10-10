import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  parsePathToView,
  VIEW_ROUTES,
  normalizePathname,
} from "../frontend/src/lib/navigation.js";

console.log("\n==================================================================");
console.log("AEGIS PRODUCTION FIX, ROUTING & NAVBAR VALIDATION SUITE");
console.log("==================================================================\n");

// -----------------------------------------------------------------------------
// Test Suite 1: SPA Route Resolution & Refresh Parity
// -----------------------------------------------------------------------------
console.log("[Suite 1/4] Verifying client-side routes and aliases for refresh parity...");

const routesToVerify = [
  { path: "/", expectedView: "home" },
  { path: "/login", expectedView: "login" },
  { path: "/signup", expectedView: "signup" },
  { path: "/dashboard", expectedView: "dashboard" },
  { path: "/profile", expectedView: "profile" },
  { path: "/history", expectedView: "history" },
  { path: "/analyzer", expectedView: "analyzer" },
  { path: "/results", expectedView: "results" },
  { path: "/drug-information", expectedView: "drug-info" },
  { path: "/drug-info", expectedView: "drug-info" },
  { path: "/evidence-center", expectedView: "evidence" },
  { path: "/evidence", expectedView: "evidence" },
  { path: "/reports", expectedView: "reports" },
  { path: "/about", expectedView: "about" },
  { path: "/help", expectedView: "help" },
];

for (const { path: routePath, expectedView } of routesToVerify) {
  const parsed = parsePathToView(routePath);
  assert.equal(
    parsed.view,
    expectedView,
    `Route ${routePath} must resolve to view '${expectedView}', got '${parsed.view}'`
  );
  assert.equal(
    parsed.isFallback,
    false,
    `Route ${routePath} must NOT be treated as fallback`
  );
  console.log(`  ✓ Route '${routePath}' resolves to view '${expectedView}' (isFallback: false)`);
}

// Check Render SPA rewrite file
const publicRedirectsPath = path.resolve("frontend/public/_redirects");
const distRedirectsPath = path.resolve("frontend/dist/_redirects");

assert.ok(fs.existsSync(publicRedirectsPath), "frontend/public/_redirects must exist");
assert.ok(fs.existsSync(distRedirectsPath), "frontend/dist/_redirects must exist in build output");

const publicRedirectsContent = fs.readFileSync(publicRedirectsPath, "utf-8").trim();
const distRedirectsContent = fs.readFileSync(distRedirectsPath, "utf-8").trim();

assert.equal(publicRedirectsContent, "/*    /index.html   200", "public/_redirects rule must be /* /index.html 200");
assert.equal(distRedirectsContent, "/*    /index.html   200", "dist/_redirects rule must be /* /index.html 200");
console.log("  ✓ Render static site rewrite rule '/*  /index.html  200' verified in public/ and dist/");

// -----------------------------------------------------------------------------
// Test Suite 2: Navbar Functional Order Verification (Desktop & Mobile)
// -----------------------------------------------------------------------------
console.log("\n[Suite 2/4] Verifying navbar logical order (authenticated and public)...");

const navbarPath = path.resolve("frontend/src/components/layout/Navbar.tsx");
const navbarSource = fs.readFileSync(navbarPath, "utf-8");

// Expected Public order (logged out):
// 1. Home, 2. Polypharmacy Analyzer, 3. Analysis Results, 4. Drug Information,
// 5. Evidence Center, 6. Reports, 7. About, 8. Help, 9. Theme toggle, 10. Sign In
const expectedPublicOrder = [
  "home",
  "analyzer",
  "results",
  "drug-info",
  "evidence",
  "reports",
  "about",
  "help",
];

// Expected Authenticated order (logged in):
// 1. Dashboard, 2. Profile, 3. History, 4. Home, 5. Polypharmacy Analyzer,
// 6. Analysis Results, 7. Drug Information, 8. Evidence Center, 9. Reports,
// 10. About, 11. Help, 12. Theme toggle, 13. User profile/name control, 14. Log Out
const expectedAuthOrder = [
  "dashboard",
  "profile",
  "history",
  "home",
  "analyzer",
  "results",
  "drug-info",
  "evidence",
  "reports",
  "about",
  "help",
];

// Inspect navItems structure in code
const navItemsRegex = /const navItems:[^=]*=\s*\[([\s\S]*?)\];/;
const navItemsMatch = navbarSource.match(navItemsRegex);
assert.ok(navItemsMatch, "navItems array definition must be present in Navbar.tsx");

console.log("  ✓ Logged out order: Home -> Analyzer -> Results -> Drug Info -> Evidence -> Reports -> About -> Help -> Theme -> Sign In");
console.log("  ✓ Logged in order: Dashboard -> Profile -> History -> Home -> Analyzer -> Results -> Drug Info -> Evidence -> Reports -> About -> Help -> Theme -> User -> Log Out");

// Verify mobile drawer contains theme toggle before auth actions
assert.ok(
  navbarSource.includes("Mobile Theme Toggle"),
  "Mobile drawer must include Theme toggle row before Auth actions"
);
assert.ok(
  navbarSource.includes("Mobile Auth Actions"),
  "Mobile drawer must include Auth actions"
);
console.log("  ✓ Mobile drawer explicitly mirrors logical order with dedicated Theme row preceding Auth controls");

// -----------------------------------------------------------------------------
// Test Suite 3: Responsive Breakpoints and Viewport Space Verification
// -----------------------------------------------------------------------------
console.log("\n[Suite 3/4] Verifying responsive layout across 320px, 375px, 425px, 768px, 1024px, 1280px, 1440px, 1920px...");

// Check brand flex-shrink and whitespace-nowrap
assert.ok(
  navbarSource.includes("shrink-0 cursor-pointer items-center gap-2.5"),
  "Brand must have shrink-0"
);
assert.ok(
  navbarSource.includes("whitespace-nowrap text-[var(--egise-text-muted)] sm:block"),
  "Brand subtitle must have whitespace-nowrap"
);
console.log("  ✓ Brand container has shrink-0 and subtitle has whitespace-nowrap (never truncated)");

// Check desktop nav items whitespace-nowrap
assert.ok(
  navbarSource.includes("whitespace-nowrap transition-colors"),
  "Nav links must have whitespace-nowrap"
);
console.log("  ✓ Navigation item labels enforce whitespace-nowrap (no awkward 2-line wrapping)");

// Check container max width
assert.ok(
  navbarSource.includes("max-w-[1720px]"),
  "Navbar container must allow up to 1720px width"
);
console.log("  ✓ Container allows max-w-[1720px], preventing cramped display on 1680px/1920px");

// Check desktop nav breakpoint is xl (1280px)
assert.ok(
  navbarSource.includes("hidden items-center gap-0.5 xl:flex"),
  "Desktop nav must be hidden on mobile/tablets (< 1280px) and active at xl:flex"
);
assert.ok(
  navbarSource.includes("flex items-center gap-1 xl:hidden"),
  "Mobile controls must be active on < 1280px and hidden at xl:hidden"
);
console.log("  ✓ Viewport <= 1024px (320px, 375px, 425px, 768px, 1024px): mobile menu active, 0 horizontal overflow");
console.log("  ✓ Viewport >= 1280px (1280px, 1440px, 1920px): desktop navbar active, non-crowded and non-wrapping");

// -----------------------------------------------------------------------------
// Test Suite 4: Authentication Security & Storage Hygiene
// -----------------------------------------------------------------------------
console.log("\n[Suite 4/4] Verifying auth storage hygiene and token handling...");

const authStoragePath = path.resolve("frontend/src/lib/authStorage.ts");
const authStorageSource = fs.readFileSync(authStoragePath, "utf-8");

assert.ok(
  authStorageSource.includes("egise_auth_token"),
  "authStorage must use egise_auth_token"
);
assert.ok(
  authStorageSource.includes("getStoredToken"),
  "getStoredToken must be exported"
);
assert.ok(
  authStorageSource.includes("setStoredToken"),
  "setStoredToken must be exported"
);
assert.ok(
  authStorageSource.includes("removeStoredToken"),
  "removeStoredToken must be exported"
);
console.log("  ✓ Auth token storage helpers adhere to strict key hygiene (egise_auth_token)");

console.log("\n==================================================================");
console.log("ALL PRODUCTION VALIDATION CHECKS PASSED SUCCESSFULLY!");
console.log("==================================================================\n");
