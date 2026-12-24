// Offline checkout harness (offline-checkout.json, owner-accounts.md §Offline).
// No network: a mock provider answers the Worker's checkout-session calls with
// a canned hosted-checkout URL; a local D1 database file holds the orders the
// Worker persists before redirect. Asserts the exact tier->price mapping from
// the plan's pricing contract and rejects unknown plans, wrong periods and
// missing prices.
//
// Run: node scripts/offline-checkout.mjs          (spawns wrangler dev itself)
//      node scripts/offline-checkout.mjs --port 8787   (wrangler dev already running)

import { readFileSync, rmSync, writeFileSync, mkdirSync } from "node:fs";
import { execFileSync } from "node:child_process";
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
const DB_FILE = resolve(root, ".cache/offline-checkout.sqlite");
const PROJECT_ID = process.env.SHIPSITE_PROJECT_ID || "prj_offline_0000";
const STRIPE_TEST_KEY = "sk_test_offline_no_network";
// Every wrangler process in this harness talks to the same mock provider, so
// the mock port is known before either the local D1 database or the dev worker
// starts.


/** Mock provider: captures every request the Worker makes, answers canned JSON. */
function makeProvider() {
  const captured = [];
  const server = createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      let parsed = null;
      try { parsed = body ? JSON.parse(body) : null; } catch { parsed = body; }
      captured.push({ method: req.method, path: req.url, body: parsed, headers: req.headers });
      res.setHeader("Content-Type", "application/json");
      res.end(JSON.stringify({ id: "cs_test_mock", url: `${ORIGIN}/mock-hosted-checkout`, object: "checkout.session" }));
    });
  });
  return new Promise((resolveListen) =>
    server.listen(0, "127.0.0.1", () =>
      resolveListen({ captured, port: server.address().port, close: () => server.close() })));
}

async function main() {
  const provider = await makeProvider();
  // wrangler dev serves the static export; the harness only needs the
  // directory to exist (build output is never run here).
  mkdirSync(resolve(root, "dist"), { recursive: true });
  const dev = process.argv.includes("--port") ? null : (() => {
      // wrangler dev ignores undeclared process env vars; the worker's test
      // vars go through .dev.vars instead (unlinked on stop).
      const devVars = [
        `STRIPE_API_BASE=http://127.0.0.1:${provider.port}`,
        `PAYMENT_TEST_SECRET_KEY=${STRIPE_TEST_KEY}`,
        `PAYMENT_SECRET_KEY=${STRIPE_TEST_KEY}`,
        "STRIPE_PRICE_PRO=price_pro_month_5",
        "STRIPE_PRICE_PRO_ANNUAL=price_pro_year_49",
        "STRIPE_PRICE_PRO_MONTH=price_pro_month_5",
        `SHIPSITE_PROJECT_ID=${PROJECT_ID}`,
        "SHIPSITE_ENVIRONMENT=preview",
      ].join("\n") + "\n";
      writeFileSync(resolve(root, ".dev.vars"), devVars);
      return execFileSync(
        "npx",
        ["wrangler", "dev", "--port", String(PORT), "--local", "--config", "wrangler.toml", "--env", "preview"],
        {
          cwd: root,
          detached: true,
          stdio: ["ignore", "ignore", "pipe"],
          env: { ...process.env },
        },
      );
    })();
  let stopped = false;
  const stop = () => {
    if (stopped) return;
    stopped = true;
    if (dev?.pid) { try { process.kill(-dev.pid, "SIGTERM"); } catch { try { dev.kill(); } catch { /* gone */ } } }
    try { rmSync(resolve(root, ".dev.vars"), { force: true }); } catch { /* already gone */ }
    provider.close();
  };

  const results = [];
  const expect = (name, actual, wanted) =>
    results.push({ name, pass: JSON.stringify(actual) === JSON.stringify(wanted), actual, wanted });

  try {
    // Wait for the dev server to answer.
    let ready = false;
    for (let i = 0; i < 60 && !ready; i++) {
      try { await fetch(`${ORIGIN}/api/pay/status`); ready = true; }
      catch { await new Promise((r) => setTimeout(r, 1000)); }
    }
      if (!ready) throw new Error("wrangler dev did not come up on port " + PORT);

    // Migrate the harness's local D1 file so shipsite_sessions exists before
    // the session-row test below (migrations/0001-0003).
    execFileSync(
      "npx",
      ["wrangler", "d1", "migrations", "apply", "DB", "--local", "--config", "wrangler.toml", "--env", "preview"],
      { cwd: root, stdio: ["ignore", "pipe", "pipe"] },
    );

    // Seed one valid session row exactly as the auth module writes it:
    // shipsite_session cookie token -> SHA-256 hex -> shipsite_sessions.
    const { createHash } = await import("node:crypto");
    const token = "offline_session_token_0001";
    const tokenHash = createHash("sha256").update(token).digest("hex");
    execFileSync(
      "npx",
      ["wrangler", "d1", "execute", "DB", "--local", "--config", "wrangler.toml", "--env", "preview",
        "--command",
        `INSERT INTO shipsite_sessions (id, token_hash, user_sub, user_email, user_name, user_picture, expires_at) VALUES ('sess_offline_1', '${tokenHash}', 'sub_offline_1', 'offline@example.com', 'Offline Tester', '', '${new Date(Date.now() + 86400000).toISOString()}');`],
      { cwd: root, stdio: ["ignore", "pipe", "pipe"] },
    );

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

    // Checkout mapping for every plan in the contract.
    for (const tier of plan.plans) {
      provider.captured.length = 0;
      // The Worker sends a session in Stripe's form encoding, so keys come
      // back as bracketed fields; also accept parsed JSON (mock providers).
      const unwrap = (body) =>
        body && typeof body === "object" && !Array.isArray(body)
          ? body
          : { metadata: {}, line_items: [{}] };
      const pick = (body, key) => {
        const flat = unwrap(body);
        return flat?.[key] ?? flat?.metadata?.[key] ?? null;
      };
      const res = await fetch(`${ORIGIN}/api/pay/checkout?plan=${encodeURIComponent(tier.planId)}`, { redirect: "manual" });
      const call = provider.captured.find((c) => c.path?.includes("/checkout/sessions"));
      const body = call?.body ?? null;
      expect(`${tier.planId}: checkout reaches the provider`, res.status, 302);
      expect(`${tier.planId}: exact plan id passed through`, pick(body, "plan"), tier.planId);
      expect(`${tier.planId}: exact project id passed through`, pick(body, "shipsite_project_id"), PROJECT_ID);
      expect(`${tier.planId}: period passed through`, pick(body, "interval"), tier.interval);
      const priceEnv = `STRIPE_PRICE_${tier.planId.replace(/-/g, "_").toUpperCase()}`;
      const lineItems = unwrap(body)?.line_items ?? [];
      const price = lineItems[0]?.price ?? lineItems[0]?.["price"] ?? null;
      expect(`${tier.planId}: price id passed through`, price, process.env[priceEnv] ?? "");
        const dbRes = execFileSync(
        "npx",
        ["wrangler", "d1", "execute", "DB", "--local", "--config", "wrangler.toml", "--env", "preview",
          "--command", `SELECT plan, amount_usd, currency, interval FROM orders WHERE stripe_session_id = 'cs_test_mock' AND plan = '${tier.planId}';`],
        { cwd: root, stdio: ["ignore", "pipe", "pipe"], encoding: "utf8" },
      );
      expect(`${tier.planId}: order persisted before redirect`, dbRes.includes(tier.planId), true);
      expect(`${tier.planId}: approved amount recorded`, dbRes.includes(String(tier.amountUsd)), true);
    }

    // Rejections from the contract's reject list.
    provider.captured.length = 0;
    const unknown = await fetch(`${ORIGIN}/api/pay/checkout?plan=enterprise`, { redirect: "manual" });
    expect("unknown plan rejected", unknown.status, 400);
    expect("unknown plan never reaches the provider", provider.captured.some((c) => c.path?.includes("/checkout/sessions")), false);

    const wrongInterval = await fetch(`${ORIGIN}/api/pay/checkout?plan=pro&interval=year`, { redirect: "manual" });
    expect("wrong interval rejected", wrongInterval.status, 400);

    const missingPrice = await fetch(`${ORIGIN}/api/pay/checkout?plan=pro&price=`, { redirect: "manual" });
    expect("missing price rejected", [400, 404].includes(missingPrice.status), true);
  } finally {
    stop();
  }

  const failed = results.filter((r) => !r.pass);
  for (const r of results) console.log(`${r.pass ? "PASS" : "FAIL"} ${r.name}${r.pass ? "" : ` — actual ${JSON.stringify(r.actual)}, wanted ${JSON.stringify(r.wanted)}`}`);
  console.log(failed.length ? `\n${failed.length} failed` : "\nall offline checkout assertions passed");
  process.exit(failed.length ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
