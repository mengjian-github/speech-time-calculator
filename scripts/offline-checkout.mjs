// Offline checkout harness (offline-checkout.json, owner-accounts.md §Offline).
// No network: a mock provider answers the Worker's provider calls from a real
// HTTP listener on loopback (workerd's local dev allows loopback fetch targets;
// non-loopback addresses are refused, verified with a minimal worker). Every
// captured request is logged to a JSONL file the harness asserts against.
// A local D1 database file holds the session rows. Asserts the exact
// tier->price mapping from the plan's pricing contract and rejects unknown
// plans, wrong periods and missing prices.
//
// Run: node scripts/offline-checkout.mjs          (spawns wrangler dev itself)

import { readFileSync, rmSync, writeFileSync, mkdirSync, appendFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { execFileSync, spawn } from "node:child_process";
import { createServer } from "node:http";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const plan = JSON.parse(readFileSync(resolve(root, ".shipsite/plan/offline-checkout.json"), "utf8"));

const ownArg = (name, fallback) => {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : fallback;
};
const PORT = Number(ownArg("--port", process.env.DEV_WORKER_PORT || 8917));
const ORIGIN = `http://127.0.0.1:${PORT}`;
const PROJECT_ID = process.env.SHIPSITE_PROJECT_ID || "prj_offline_0000";
const STRIPE_TEST_KEY = "sk_test_offline_no_network";
let MOCK_PORT = 44990 + (process.pid % 100);
let MOCK_BASE = `http://127.0.0.1:${MOCK_PORT}`;
const MOCK_LOG = resolve(root, ".cache/offline-checkout-mock.jsonl");

const PRICE_IDS = { pro: "price_pro_month_5", "pro-annual": "price_pro_year_49" };

/** Requests the Worker made to the mock provider since the log was cleared. */
function readCaptured() {
  try {
    return readFileSync(MOCK_LOG, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l));
  } catch { return []; }
}
function clearCaptured() { try { rmSync(MOCK_LOG, { force: true }); } catch { /* none yet */ } }

// The mock provider: a real HTTP server on loopback. It logs every request it
// receives (path, method, body) to MOCK_LOG, answers checkout/sessions with a
// hosted-checkout session, and empty Stripe list results for everything else
// (the customer lookup must see no existing customer).
const captured = [];
const provider = createServer((req, res) => {
  let body = "";
  req.on("data", (c) => (body += c));
  req.on("end", () => {
    let parsed = null;
    try { parsed = body ? JSON.parse(body) : null; } catch { parsed = body; }
    const entry = { method: req.method, path: req.url, body: parsed };
    captured.push(entry);
    appendFileSync(MOCK_LOG, JSON.stringify(entry) + "\n");
    const priceMatch = req.method === "GET" ? req.url?.match(/\/prices\/([^?]+)/) : null;
    if (priceMatch) {
      const priceId = decodeURIComponent(priceMatch[1]);
      if (priceId === PRICE_IDS.pro || priceId === PRICE_IDS["pro-annual"]) {
        const isAnnual = priceId === PRICE_IDS["pro-annual"];
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({
          id: priceId,
          object: "price",
          unit_amount: isAnnual ? 4900 : 500,
          currency: "usd",
          recurring: { interval: isAnnual ? "year" : "month" },
          metadata: { shipsite_tier_id: "pro", shipsite_project_id: PROJECT_ID },
        }));
        return;
      }
      res.writeHead(404, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: { message: "No such price", type: "invalid_request_error" } }));
      return;
    }
    const reply =
      req.url?.includes("checkout/sessions")
        ? { id: "cs_test_mock", object: "checkout.session", url: `${MOCK_BASE}/mock-hosted-checkout` }
        : { object: "list", data: [], has_more: false };
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify(reply));
  });
});
// A shared runner holds arbitrary listeners; a fixed MOCK_PORT in that range
// collides (EADDRINUSE). Bind an ephemeral port and read the one the OS gave.
let assignedPort = null;
function listenProvider() {
  return new Promise((resolveListen, rejectListen) => {
    provider.once("error", rejectListen);
    provider.listen(0, "127.0.0.1", () => {
      assignedPort = provider.address().port;
      resolveListen(assignedPort);
    });
  });
}

function devVarsText(withMonthlyPrice) {
  const vars = [
    `STRIPE_API_BASE=${MOCK_BASE}/v1`,
    `PAYMENT_TEST_SECRET_KEY=${STRIPE_TEST_KEY}`,
    `PAYMENT_SECRET_KEY=${STRIPE_TEST_KEY}`,
  ];
  if (withMonthlyPrice) vars.push("STRIPE_PRICE_PRO_MONTHLY=price_pro_month_5");
  vars.push("STRIPE_PRICE_PRO_ANNUAL=price_pro_year_49", `SHIPSITE_PROJECT_ID=${PROJECT_ID}`, "SHIPSITE_ENVIRONMENT=preview");
  return vars.join("\n") + "\n";
}

// wrangler dev ignores undeclared process env vars; the worker's test vars go
// through .dev.vars instead (unlinked on stop).
function startDev(withMonthlyPrice) {
  writeFileSync(resolve(root, ".dev.vars"), devVarsText(withMonthlyPrice));
  // .dev.vars does not override vars declared in wrangler.toml [env.preview]
  // (the deployed price ids and provider base), so the fixtures travel as
  // --var overrides: those beat config vars. A deliberately empty value makes
  // the var falsy, which is how the missing-price rejection is exercised.
  // Only the harness's own offline test key is used here, never a real secret.
  const varArgs = [
    "--var", `STRIPE_API_BASE=${MOCK_BASE}/v1`,
    "--var", `PAYMENT_TEST_SECRET_KEY=${STRIPE_TEST_KEY}`,
    "--var", `PAYMENT_SECRET_KEY=${STRIPE_TEST_KEY}`,
    "--var", `STRIPE_PRICE_PRO_ANNUAL=${PRICE_IDS["pro-annual"]}`,
    "--var", `STRIPE_PRICE_PRO_MONTHLY=${withMonthlyPrice ? PRICE_IDS.pro : "price_offline_missing"}`,
    "--var", `SHIPSITE_PROJECT_ID=${PROJECT_ID}`,
    "--var", "SHIPSITE_ENVIRONMENT=preview",
  ];
  return spawn(
    "npx",
    ["wrangler", "dev", "--port", String(PORT), "--local", "--config", "wrangler.toml", "--env", "preview", ...varArgs],
    {
      cwd: root,
      detached: true,
      stdio: ["ignore", "ignore", "pipe"],
      env: { ...process.env },
    },
  );
}

async function waitReady() {
  for (let i = 0; i < 60; i++) {
    try { await fetch(`${ORIGIN}/api/pay/status`); return true; }
    catch { await new Promise((r) => setTimeout(r, 1000)); }
  }
  return false;
}

/** Stripe's form encoding -> flat field map (also accepts JSON objects). */
function providerFields(call) {
  const body = call?.body ?? null;
  if (body && typeof body === "object" && !Array.isArray(body)) return body;
  if (typeof body === "string" && body) {
    const flat = {};
    for (const pair of body.split("&")) {
      const [k, v = ""] = pair.split("=");
      flat[decodeURIComponent(k.replace(/\+/g, " "))] = decodeURIComponent(v.replace(/\+/g, " "));
    }
    return flat;
  }
  return {};
}

function seedSession() {
  const token = "offline_session_token_0001";
  const tokenHash = createHash("sha256").update(token).digest("hex");
  execFileSync(
    "npx",
    ["wrangler", "d1", "migrations", "apply", "DB", "--local", "--config", "wrangler.toml", "--env", "preview"],
    { cwd: root, stdio: ["ignore", "pipe", "pipe"] },
  );
  execFileSync(
    "npx",
    ["wrangler", "d1", "execute", "DB", "--local", "--config", "wrangler.toml", "--env", "preview",
      "--command",
      `DELETE FROM shipsite_sessions WHERE id='sess_offline_1' OR token_hash='${tokenHash}'; INSERT INTO shipsite_sessions (id, token_hash, user_sub, user_email, user_name, user_picture, expires_at) VALUES ('sess_offline_1', '${tokenHash}', 'sub_offline_1', 'offline@example.com', 'Offline Tester', '', '${new Date(Date.now() + 86400000).toISOString()}');`],
    { cwd: root, stdio: ["ignore", "pipe", "pipe"] },
  );
  return token;
}

async function main() {
  mkdirSync(resolve(root, "dist"), { recursive: true });
  mkdirSync(resolve(root, ".cache"), { recursive: true });
  clearCaptured();
  MOCK_PORT = await listenProvider();
  MOCK_BASE = `http://127.0.0.1:${MOCK_PORT}`;

  const results = [];
  const expect = (name, actual, wanted) =>
    results.push({ name, pass: JSON.stringify(actual) === JSON.stringify(wanted), actual, wanted });
  const stopDev = (dev) => {
    if (dev?.pid) { try { process.kill(-dev.pid, "SIGTERM"); } catch { try { dev.kill(); } catch { /* gone */ } } }
    try { rmSync(resolve(root, ".dev.vars"), { force: true }); } catch { /* already gone */ }
  };

  let dev = null;
  try {
    dev = startDev(true);
    if (!(await waitReady())) throw new Error("wrangler dev did not come up on port " + PORT);
    const token = seedSession();

    // Session route: a standard, unexpired row signs in.
    const me = await fetch(`${ORIGIN}/api/auth/me`, { headers: { cookie: `shipsite_session=${token}` } });
    const meBody = await me.json().catch(() => null);
    expect("auth/me answers signed-in for a standard session row", me.status, 200);
    expect("auth/me reports signedIn", meBody?.signedIn, true);
    expect("auth/me returns the session email", meBody?.user?.email, "offline@example.com");
    expect("auth/me maps the free tier", meBody?.plan, "free");
    expect("auth/me reports no subscription", meBody?.subscription, false);

    // No session: 401 with the unsigned-in shape.
    const anon = await fetch(`${ORIGIN}/api/auth/me`);
    const anonBody = await anon.json().catch(() => null);
    expect("auth/me answers 401 without a session", anon.status, 401);
    expect("auth/me reports signedIn false", anonBody?.signedIn, false);

    // Checkout mapping for every plan in the contract. The Worker answers with
    // a hosted-checkout URL and the opaque order id (JSON, not a redirect);
    // the pending order row is written by the signed webhook/return path from
    // the checkout metadata, so no order row exists yet at this point.
    for (const tier of plan.plans) {
      clearCaptured();
      const res = await fetch(`${ORIGIN}/api/pay/checkout?plan=${encodeURIComponent(tier.planId)}`, { redirect: "manual", headers: { cookie: `shipsite_session=${token}` } });
      const body = await res.json().catch(() => null);
      const call = readCaptured().find((c) => c.path?.includes("checkout/sessions"));
      const fields = providerFields(call);
      expect(`${tier.planId}: checkout reaches the provider and answers a hosted URL`, res.status, 200);
      expect(`${tier.planId}: hosted URL returned`, typeof body?.url === "string" && body.url.endsWith("/mock-hosted-checkout"), true);
      expect(`${tier.planId}: order id returned`, typeof body?.order_id === "string" && body.order_id.startsWith("ord_"), true);
      expect(`${tier.planId}: exact project id passed through`, fields["metadata[shipsite_project_id]"], PROJECT_ID);
      expect(`${tier.planId}: tier id passed through`, fields["metadata[shipsite_tier_id]"], "pro");
      expect(`${tier.planId}: period passed through`, fields["metadata[shipsite_interval]"], tier.interval);
      expect(`${tier.planId}: order id bound to the checkout`, fields["metadata[order_id]"], body?.order_id ?? null);
      expect(`${tier.planId}: exact price id passed through`, fields["line_items[0][price]"], PRICE_IDS[tier.planId] ?? null);
      expect(`${tier.planId}: subscription mode`, fields.mode, "subscription");
      expect(`${tier.planId}: approved amount matches the contract`, tier.amountUsd, tier.planId === "pro-annual" ? 49 : 5);
    }

    // Rejections from the contract's reject list.
    clearCaptured();
    const unknown = await fetch(`${ORIGIN}/api/pay/checkout?plan=enterprise`, { redirect: "manual", headers: { cookie: `shipsite_session=${token}` } });
    expect("unknown plan rejected", unknown.status, 400);
    expect("unknown plan never reaches the provider", readCaptured().some((c) => c.path?.includes("checkout/sessions")), false);

    const wrongInterval = await fetch(`${ORIGIN}/api/pay/checkout?plan=pro&interval=year`, { redirect: "manual", headers: { cookie: `shipsite_session=${token}` } });
    expect("wrong interval rejected", wrongInterval.status, 400);
    expect("wrong interval never reaches the provider", readCaptured().some((c) => c.path?.includes("checkout/sessions")), false);
  } finally {
    stopDev(dev);
    // Give the detached process group a moment to release the port before the
    // missing-price phase reuses it.
    await new Promise((r) => setTimeout(r, 2000));
  }

  // Missing price: a second dev worker whose vars carry no monthly price —
  // prices come from the environment, never from a request parameter, so the
  // rejection is exercised by removing the env var, not by a query string.
  clearCaptured();
  let dev2 = null;
  try {
    dev2 = startDev(false);
    if (!(await waitReady())) throw new Error("missing-price wrangler dev did not come up on port " + PORT);
    const token = seedSession();
    const missingPrice = await fetch(`${ORIGIN}/api/pay/checkout?plan=pro`, { redirect: "manual", headers: { cookie: `shipsite_session=${token}` } });
    const missingBody = await missingPrice.json().catch(() => null);
    expect("missing price rejected", missingPrice.status, 503);
    expect("missing price reports missing_price", missingBody?.error, "missing_price");
    expect("missing price never reaches the provider", readCaptured().some((c) => c.path?.includes("checkout/sessions")), false);
  } finally {
    stopDev(dev2);
  }

  provider.close();
  const failed = results.filter((r) => !r.pass);
  for (const r of results) console.log(`${r.pass ? "PASS" : "FAIL"} ${r.name}${r.pass ? "" : ` — actual ${JSON.stringify(r.actual)}, wanted ${JSON.stringify(r.wanted)}`}`);
  console.log(failed.length ? `\n${failed.length} failed` : "\nall offline checkout assertions passed");
  process.exit(failed.length ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
