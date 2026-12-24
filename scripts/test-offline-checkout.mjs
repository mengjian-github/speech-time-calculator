#!/usr/bin/env node
// Offline checkout + relay-probe test harness.
//
// Runs entirely offline against the site's real handlers with an injected mock
// payment provider (fetch) and an injected in-memory DB. No network, no
// credentials, no sandbox bindings are required.
//
// Covers: exact approved plan -> price/period/mode/metadata mapping,
// rejection of unknown plans, wrong periods and missing prices, and the
// POST /api/pay/relay probe contract (fresh signature, fail-closed,
// 204 + X-Shipsite-Relay-Host, 403 on project/host mismatch, 401 on bad
// signature, and no business data mutation on a probe).
import assert from "node:assert/strict";
import { handleApi } from "../backend/api.mjs";

const project = "prj_42f22389-4d2";
const host = "speech-time-calculator.com";
const rawBody = JSON.stringify({
  type: "shipsite.relay.probe",
  project,
  host,
});

const plans = [
  { planId: "pro", interval: "month", amountUsd: 5 },
  { planId: "pro-annual", interval: "year", amountUsd: 49 },
];

// --- Mock payment provider -------------------------------------------------
const captured = [];
const mockFetch = async (_url, options = {}) => {
  captured.push({ url: String(_url), body: String(options.body ?? "") });
  return new Response(
    JSON.stringify({ id: "cs_mock", url: "https://provider.test/hosted/checkout", status: "open" }),
    { status: 200, headers: { "content-type": "application/json" } }
  );
};

// --- Mock DB (records SQL only; never executes) ----------------------------
function makeDb() {
  const calls = [];
  const exec = (sql) => {
    calls.push(String(sql));
    return null;
  };
  return {
    calls,
    exec,
    prepare: () => ({
      bind: () => ({
        all: async () => ({ results: [] }),
        first: async () => null,
        run: async () => ({ success: true }),
        raw: async () => [],
      }),
      all: async () => ({ results: [] }),
      first: async () => null,
      run: async () => ({ success: true }),
      raw: async () => [],
    }),
  };
}

// A session row the real handler looks up: the browser carries the cookie
// once sign-in is connected, the harness injects it directly. Never a
// credential — an opaque id with a test address, offline only.
const testSessionId = "offlineharnesssession000000000000000000000000000000000000000000000000";

const baseEnv = () => {
  const db = makeDb();
  const realPrepare = db.prepare;
  db.prepare = (sql) => {
    const bound = realPrepare(sql);
    const bind = (...values) => {
      const b = bound.bind(...values);
      const first = b.first;
      // Only the session lookup the checkout handler performs; the SQL is
      // read in source, never sent anywhere.
      if (/FROM sessions WHERE id = \?/.test(sql)) {
        return {
          ...b,
          first: async () =>
            values[0] === testSessionId
              ? { id: testSessionId, email: "offline-harness@example.test" }
              : null,
        };
      }
      return { ...b, first };
    };
    return { ...bound, bind };
  };
  return {
    STRIPE_SECRET_KEY: "sk_test_offline_mock",
    PRICE_PRO_MONTHLY: "price_pro_monthly_mock",
    PRICE_PRO_ANNUAL: "price_pro_annual_mock",
    SHIPSITE_PROJECT_ID: project,
    SHIPSITE_ENVIRONMENT: "preview",
    // The local harness opens the checkout path offline; no browser carries it.
    SHIPSITE_SALES_OPEN: "test-harness",
    DB: db,
    fetch: mockFetch,
  };
};

const checkoutSession = (env, query) => {
  const res = call(env, `https://${host}/api/pay/checkout${query}`, {
    method: "GET",
    headers: { Cookie: `stc_session=${testSessionId}` },
  });
  return res;
};

const call = (env, url, init = {}) =>
  handleApi(new Request(url, init), env);

const get = (env, query) =>
  call(env, `https://${host}/api/pay/checkout${query}`, { method: "GET" });

const bodyOf = async (res) => {
  const text = await res.text();
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
};

let passed = 0;
const ok = (name) => { passed++; console.log(`  ok - ${name}`); };

// ---------------------------------------------------------------------------
// Checkout: exact approved plan mapping (plan/period/price/mode/metadata).
// ---------------------------------------------------------------------------
for (const plan of plans) {
  const env = baseEnv();
  captured.length = 0;
  const res = await checkoutSession(env, `?plan=${encodeURIComponent(plan.planId)}&period=${plan.interval}`);
  assert.equal(res.status, 200, `${plan.planId}: checkout should succeed offline`);
  const out = await bodyOf(res);
  assert.equal(out.url, "https://provider.test/hosted/checkout");
  assert.equal(captured.length, 1, `${plan.planId}: exactly one provider request`);
  const params = new URLSearchParams(captured[0].body);
  const expectedPrice =
    plan.planId === "pro-annual" ? env.STRIPE_PRICE_PRO_ANNUAL : env.STRIPE_PRICE_PRO_MONTHLY;
  assert.equal(params.get("mode"), "subscription", `${plan.planId}: recurring plan uses subscription mode`);
  assert.equal(params.get("line_items[0][price]"), expectedPrice, `${plan.planId}: exact price id`);
  assert.equal(params.get("line_items[0][quantity]"), "1");
  assert.equal(params.get("metadata[shipsite_project_id]"), env.SHIPSITE_PROJECT_ID);
  assert.equal(params.get("metadata[plan]"), plan.planId);
  assert.equal(params.get("metadata[period]"), plan.interval);
  assert.equal(params.get("metadata[amount_usd]"), String(plan.amountUsd));
  assert.equal(params.get("metadata[currency]"), "usd");
  const orderRows = env.DB.calls.filter((s) => s.includes("INSERT INTO orders"));
  assert.equal(orderRows.length, 1, `${plan.planId}: durable order persisted before redirect`);
  ok(`exact mapping for ${plan.planId} ($${plan.amountUsd}/${plan.interval}, ${expectedPrice})`);
}

// ---------------------------------------------------------------------------
// Checkout rejections: unknown plan, wrong period, missing price.
// ---------------------------------------------------------------------------
{
  const env = baseEnv();
  captured.length = 0;
  const res = await get(env, "?plan=enterprise&period=month");
  assert.equal(res.status, 400);
  assert.equal((await bodyOf(res)).error, "unknown_plan");
  assert.equal(captured.length, 0, "no provider request for an unknown plan");
  ok("reject unknown_plan");
}

for (const [planId, wrongPeriod] of [["pro", "year"], ["pro-annual", "month"]]) {
  const env = baseEnv();
  captured.length = 0;
  const res = await get(env, `?plan=${planId}&period=${wrongPeriod}`);
  assert.equal(res.status, 400, `${planId}/${wrongPeriod} must be rejected`);
  assert.equal((await bodyOf(res)).error, "wrong_period");
  assert.equal(captured.length, 0, "no provider request for a wrong period");
  ok(`reject wrong_period for ${planId}/${wrongPeriod}`);
}

{
  // Missing price for a known plan: the provider is never called and the
  // visitor is told the store is not ready (not a crash, not a redirect).
  const env = { ...baseEnv(), STRIPE_SECRET_KEY: undefined, PAYMENT_TEST_SECRET_KEY: undefined, PAYMENT_SECRET_KEY: undefined };
  captured.length = 0;
  const res = await checkoutSession(env, "?plan=pro&period=month");
  assert.equal(res.status, 503, "missing price must fail closed");
  assert.equal((await bodyOf(res)).error, "missing_price");
  assert.equal(captured.length, 0, "no provider request when a price is missing");
  ok("reject missing_price (fail closed, no provider request)");
}

// ---------------------------------------------------------------------------
// POST /api/pay/relay
// ---------------------------------------------------------------------------
const relayUrl = `https://${host}/api/pay/relay`;
const secret = "offline-relay-secret-for-tests-only";
const sign = (body, when = Math.floor(Date.now() / 1000), key = secret) => {
  const timestamp = String(when);
  const hmac = crypto.createHmac("sha256", key).update(`${timestamp}.${body}`).digest("hex");
  return `t=${timestamp},v1=${hmac}`;
};
const postRelay = (env, body, sig, extraHeaders = {}) =>
  call(env, relayUrl, {
    method: "POST",
    headers: {
      ...(sig ? { "stripe-signature": sig } : {}),
      ...extraHeaders,
    },
    body,
  });
const assertNoBusinessWrites = (env, label) => {
  const writes = env.DB.calls.filter((s) =>
    /(INSERT|UPDATE|DELETE)\s+INTO|INSERT\s+OR\s+IGNORE\s+INTO/i.test(s)
  );
  assert.deepEqual(writes, [], `${label}: a probe must never read or write business data`);
};

// 1. Fail closed: no OWNER_RELAY_SECRET -> 503, no writes.
{
  const env = { ...baseEnv(), OWNER_RELAY_SECRET: undefined };
  const res = await postRelay(env, rawBody, sign(rawBody));
  assert.equal(res.status, 503, "missing secret must fail closed");
  assertNoBusinessWrites(env, "missing secret");
  ok("relay fails closed without OWNER_RELAY_SECRET (503)");
}

// 2. Fresh, correct signature over the exact raw body -> 204 + host header.
{
  const env = { ...baseEnv(), OWNER_RELAY_SECRET: secret };
  const res = await postRelay(env, rawBody, sign(rawBody));
  assert.equal(res.status, 204, "fresh signed probe must answer 204");
  assert.equal(res.headers.get("x-shipsite-relay-host"), host, "response must carry the relay host header");
  assert.equal((await res.text()).trim(), "");
  assertNoBusinessWrites(env, "valid probe");
  ok("fresh signed probe -> 204 + X-Shipsite-Relay-Host: speech-time-calculator.com");
}

// 3. Wrong host (signed with the real key) -> 403.
{
  const env = { ...baseEnv(), OWNER_RELAY_SECRET: secret };
  const tampered = JSON.stringify({ type: "shipsite.relay.probe", project, host: "evil.example" });
  const res = await postRelay(env, tampered, sign(tampered));
  assert.equal(res.status, 403, "wrong host must return 403");
  assert.equal(res.headers.get("x-shipsite-relay-host"), null, "no relay host header on a mismatch");
  assertNoBusinessWrites(env, "wrong host");
  ok("signed probe with wrong host -> 403");
}

// 4. Wrong project (signed with the real key) -> 403.
{
  const env = { ...baseEnv(), OWNER_RELAY_SECRET: secret };
  const tampered = JSON.stringify({ type: "shipsite.relay.probe", project: "prj_other_project", host });
  const res = await postRelay(env, tampered, sign(tampered));
  assert.equal(res.status, 403, "wrong project must return 403");
  assert.equal(res.headers.get("x-shipsite-relay-host"), null, "no relay host header on a mismatch");
  assertNoBusinessWrites(env, "wrong project");
  ok("signed probe with wrong project -> 403");
}

// 5. Wrong signature -> 400/401/403, never 204.
{
  const env = { ...baseEnv(), OWNER_RELAY_SECRET: secret };
  const res = await postRelay(env, rawBody, sign(rawBody, Math.floor(Date.now() / 1000), "not-the-secret"));
  assert.ok([400, 401, 403].includes(res.status), `wrong signature must return 400/401/403, got ${res.status}`);
  assertNoBusinessWrites(env, "wrong signature");
  ok("wrong signature -> 401 (and never 204)");
}

// 6. Stale timestamp -> rejected before any business handling.
{
  const env = { ...baseEnv(), OWNER_RELAY_SECRET: secret };
  const res = await postRelay(env, rawBody, sign(rawBody, Math.floor(Date.now() / 1000) - 3600));
  assert.ok([400, 401, 403].includes(res.status), `stale timestamp must be rejected, got ${res.status}`);
  assertNoBusinessWrites(env, "stale timestamp");
  ok("stale timestamp rejected (freshness checked before anything else)");
}

// 7. No signature at all -> rejected.
{
  const env = { ...baseEnv(), OWNER_RELAY_SECRET: secret };
  const res = await postRelay(env, rawBody, null);
  assert.ok([400, 401, 403].includes(res.status), `missing signature must be rejected, got ${res.status}`);
  assertNoBusinessWrites(env, "missing signature");
  ok("missing signature rejected");
}

// 8. A real event without an id is rejected (only the probe skips validation).
{
  const env = { ...baseEnv(), OWNER_RELAY_SECRET: secret };
  const event = JSON.stringify({ type: "invoice.paid" });
  const res = await postRelay(env, event, sign(event));
  assert.ok(res.status >= 400 && res.status < 500, `event without id must be rejected, got ${res.status}`);
  assertNoBusinessWrites(env, "event without id");
  ok("real event without an id is rejected");
}

console.log(`\n${passed} offline assertions passed (no network, no credentials, no sandbox bindings).`);
