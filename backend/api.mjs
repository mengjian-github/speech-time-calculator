// Speech Time Calculator — the site's own API on its Worker (backend contract:
// 5 auth routes, 5 pay routes, POST /api/_site/contact; D1 binding DB).
//
// Sign-in start/callback and the Stripe relay transport live in the platform's
// read-only modules (lib/shipsite-auth.mjs, lib/shipsite-relay.mjs), mounted in
// worker.mjs above handleApi. The session routes below read the platform's
// shipsite_sessions table so a buyer's session survives sign-in → checkout →
// return; fulfillment is one shared fulfillStripeEvent used by both the signed
// webhook and the relay, deduped by Stripe event id and order effect.

// fulfillment is one shared fulfillStripeEvent (backend/stripe.mjs) used by
// the signed webhook, /api/pay/relay and the return path, deduped across all
// three; worker.mjs mounts the relay with the same function, re-exported here.
export { fulfillStripeEvent } from "./stripe.mjs";
import { stripeApi as stripeApiShared, readPrice, fulfillStripeEvent } from "./stripe.mjs";

// Tiers the site sells (pricing contract). The checkout charges these.
const TIER_LIMITS = {
  free: { tier: "free", saved_script_limit: 3, compare_limit: 1, history_days: 0 },
  pro: { tier: "pro", saved_script_limit: 50, compare_limit: 5, history_days: 365 },
};
const PLAN_ALIASES = {
  pro_monthly: "pro",
  pro: "pro",
  pro_annual: "pro",
  "pro-annual": "pro",
};

const SESSION_COOKIE = "shipsite_session";
const HINT_COOKIE = "shipsite_session_hint";

const json = (data, status = 200, headers = {}) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...headers },
  });

const redirect = (location, status = 302) =>
  new Response(null, { status, headers: { Location: location, "Cache-Control": "no-store" } });

const isBrowser = (request) =>
  request.headers.get("Sec-Fetch-Mode") === "navigate" ||
  (request.headers.get("Accept") ?? "").includes("text/html");

function stripeReady(env) {
  return Boolean(env.PAYMENT_TEST_SECRET_KEY || env.PAYMENT_SECRET_KEY);
}

// Server-side calls (checkout, customer lookup, billing portal) always use the
// live keys in production and the test keys in preview — chosen by the
// environment, never by which key happens to be present.
async function stripeApi(env, path, params = {}, method = "POST") {
  const sk =
    env.SHIPSITE_ENVIRONMENT === "preview"
      ? env.PAYMENT_TEST_SECRET_KEY || env.PAYMENT_SECRET_KEY
      : env.PAYMENT_SECRET_KEY || env.PAYMENT_TEST_SECRET_KEY;
  const body = new URLSearchParams(params);
  const base = typeof env.STRIPE_API_BASE === "string" && env.STRIPE_API_BASE ? env.STRIPE_API_BASE : "https://api.stripe.com/v1";
  const response = await fetch(`${base}/${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${sk}`,
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: method === "POST" ? body.toString() : undefined,
  });
  return { status: response.status, data: await response.json().catch(() => ({})) };
}

// --- sessions (platform table shipsite_sessions) --------------------------
// Only reached when the platform module is unbound (owner has not connected
// the sign-in provider); when it is bound, lib/shipsite-auth.mjs answers these
// routes and these handlers never run.
async function sha256hex(text) {
  const mac = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(mac)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function cookieToken(request) {
  const cookies = request.headers.get("Cookie") ?? "";
  return cookies.match(new RegExp(`${SESSION_COOKIE}=([^;]+)`))?.[1] ?? null;
}

// Row of shipsite_sessions for the request's cookie token, only while unexpired.
async function sessionFor(request, env) {
  const token = cookieToken(request);
  if (!token) return null;
  const row = await env.DB.prepare(
    "SELECT id, user_sub, user_email, expires_at FROM shipsite_sessions WHERE token_hash = ? AND expires_at > ?"
  ).bind(await sha256hex(token), new Date().toISOString()).first();
  return row ?? null;
}

async function tierFor(env, email) {
  if (!email) return "free";
  const plan = await env.DB.prepare(
    "SELECT tier, status FROM plans WHERE email = ? AND status = 'active'"
  ).bind(email).first();
  return plan?.tier === "pro" ? "pro" : "free";
}

async function clearSession(request, env) {
  const token = cookieToken(request);
  if (token) {
    await env.DB.prepare("DELETE FROM shipsite_sessions WHERE token_hash = ?")
      .bind(await sha256hex(token)).run();
  }
}

// GET /api/auth/me — a session row is the source of truth for sign-in state.
async function handleAuthMe(request, env) {
  const session = await sessionFor(request, env);
  if (!session) return json({ signedIn: false }, 401);
  const email = session.user_email ?? null;
  const plan = await tierFor(env, email);
  // Identity details (name, picture) live in shipsite_auth_identities, which
  // only the platform's auth module writes; without it we return the email's
  // local part as the display name and no avatar, never a placeholder row.
  let name = email ? email.split("@")[0] : null;
  let picture = null;
  try {
    const identity = await env.DB.prepare(
      "SELECT user_name, user_picture FROM shipsite_auth_identities WHERE id = ?"
    ).bind(session.user_sub).first();
    if (identity) {
      name = identity.user_name || name;
      picture = identity.user_picture || null;
    }
  } catch {
    // Table absent (migrations not applied in this environment) — keep the
    // email-derived name rather than failing the session check.
  }
  return json({
    signedIn: true,
    user: { email, name, picture },
    plan,
    subscription: plan === "pro",
  });
}

// POST /api/auth/logout — delete the row, clear both cookies, 303 for a
// browser navigation and JSON for a fetch.
async function handleAuthLogout(request, env) {
  await clearSession(request, env);
  const headers = { "Set-Cookie": clearedCookies() };
  if (isBrowser(request)) {
    return new Response(null, {
      status: 303,
      headers: { Location: "/", "Cache-Control": "no-store", ...headers },
    });
  }
  return json({ ok: true }, 200, headers);
}

function clearedCookies() {
  const base = "Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0";
  return [
    `${SESSION_COOKIE}=; ${base}`,
    `${HINT_COOKIE}=; Path=/; Secure; SameSite=Lax; Max-Age=0`,
  ];
}

// --- Stripe checkout (the shared fulfillment lives in backend/stripe.mjs) --
async function stripeCustomerId(env, email) {
  const { data } = await stripeApi(env, "customers", { email, limit: "1" }, "GET");
  return data?.data?.[0]?.id ?? null;
}

async function handleCheckout(request, env) {
  if (!stripeReady(env)) return json({ error: "stripe_not_connected" }, 503);
  const url = new URL(request.url);
  const rawPlan = url.searchParams.get("plan") ?? "";
  const plan = PLAN_ALIASES[rawPlan];
  const session = await sessionFor(request, env);
  if (!session) {
    // A visitor who clicks a buy link is a browser navigation: send them to
    // sign in first and return to the same checkout. fetch/API calls keep the
    // JSON 401.
    if (isBrowser(request)) {
      return redirect(`/api/auth/google/start?returnTo=${encodeURIComponent(url.pathname + url.search)}`, 302);
    }
    return json({ error: "no_session" }, 401);
  }
  if (!plan) return json({ error: "unknown_plan" }, 400);
  const isAnnual = rawPlan.includes("annual");
  // The plan's own billing period is authoritative: a ?interval= naming a
  // different period than the plan itself is a wrong_interval rejection
  // (offline-checkout.json), never a silent re-map to the other price.
  const interval = isAnnual ? "year" : "month";
  const requestedInterval = url.searchParams.get("interval");
  if (requestedInterval && requestedInterval !== interval) {
    return json({ error: "unknown_plan" }, 400);
  }
  // Every plan in the approved contract must carry its own price. The annual
  // plan is a distinct product, so it cannot silently fall back to the monthly
  // price (the offline acceptance fixture maps pro-annual -> price_pro_year_49).
  const priceId = isAnnual ? env.STRIPE_PRICE_PRO_ANNUAL : env.STRIPE_PRICE_PRO_MONTHLY;
  if (!priceId) return json({ error: "missing_price", plan: isAnnual ? "pro-annual" : "pro" }, 503);
  // The configured price must resolve on the provider (its metadata carries
  // shipsite_tier_id) before we open a checkout session; otherwise nothing is
  // chargeable and the caller gets missing_price, not a provider session.
  let price = null;
  try {
    price = await readPrice(env, priceId);
  } catch {
    // An unreachable or unauthenticated provider is still "no chargeable price":
    // refuse here instead of opening a session that cannot be verified.
    price = null;
  }
  if (!price) return json({ error: "missing_price", plan: isAnnual ? "pro-annual" : "pro" }, 503);
  const origin = url.origin;
  const customer = await stripeCustomerId(env, session.user_email);
  const orderId = "ord_" + [...crypto.getRandomValues(new Uint8Array(8))]
    .map((b) => b.toString(16).padStart(2, "0")).join("");
  const params = {
    mode: "subscription",
    "line_items[0][price]": priceId,
    "line_items[0][quantity]": "1",
    success_url: `${origin}/api/pay/return?session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: `${origin}/pricing/?checkout=cancelled`,
    client_reference_id: session.user_email,
    // Project, order and tier travel with the checkout so the signed webhook
    // and /api/pay/relay both find the order and refuse foreign ones.
    "metadata[shipsite_project_id]": env.SHIPSITE_PROJECT_ID ?? "",
    "metadata[order_id]": orderId,
    "metadata[shipsite_tier_id]": "pro",
    "metadata[shipsite_interval]": interval,
    "metadata[email]": session.user_email,
    "subscription_data[metadata][shipsite_project_id]": env.SHIPSITE_PROJECT_ID ?? "",
    "subscription_data[metadata][order_id]": orderId,
    "subscription_data[metadata][shipsite_tier_id]": "pro",
    "subscription_data[metadata][shipsite_interval]": interval,
    "subscription_data[metadata][email]": session.user_email,
  };
  if (customer) params.customer = customer;
  else params.customer_email = session.user_email;
  const { status, data } = await stripeApi(env, "checkout/sessions", params);
  if (status !== 200 || !data?.url) return json({ error: "stripe_error" }, 502);
  // The pending order row is part of fulfillment (backend/stripe.mjs writes it
  // from the checkout metadata), so nothing is inserted here.
  // A browser navigation lands straight on Stripe's hosted checkout; fetch
  // callers read the url from the JSON answer.
  if (isBrowser(request)) return redirect(data.url, 302);
  return json({ url: data.url, order_id: orderId });
}

// Fulfillment is one shared module (backend/stripe.mjs) used by the signed
// webhook, /api/pay/relay and this return path, deduped across all three.

async function handleReturn(request, env) {
  const url = new URL(request.url);
  const sessionId = url.searchParams.get("session_id");
  const session = await sessionFor(request, env).catch(() => null);
  if (sessionId && stripeReady(env)) {
    const { data } = await stripeApi(env, `checkout/sessions/${sessionId}`, {}, "GET");
    const meta = data?.metadata && typeof data.metadata === "object" ? data.metadata : {};
    const returnOrderId = typeof meta.order_id === "string" ? meta.order_id : "";
    const returnEmail = String(data?.customer_details?.email || data?.customer_email || "").toLowerCase();
    const expectLive = env.SHIPSITE_ENVIRONMENT === "production";
    const projectOk = !meta.shipsite_project_id || meta.shipsite_project_id === env.SHIPSITE_PROJECT_ID;
    const localOrder = returnOrderId
      ? await env.DB.prepare("SELECT id, email, plan FROM orders WHERE id = ?").bind(returnOrderId).first()
      : null;
    const buyerOk =
      localOrder &&
      returnEmail &&
      String(localOrder.email).toLowerCase() === returnEmail &&
      (!session?.user_email || String(session.user_email).toLowerCase() === returnEmail);
    // A completed session can still be unpaid: require payment_status=paid and
    // match environment, project, local order and buyer before granting access.
    if (data?.payment_status === "paid" && data?.livemode === expectLive && projectOk && buyerOk) {
      await fulfillStripeEvent(
        { id: `evt_return_${sessionId}`, type: "checkout.session.completed", data: { object: data } },
        env
      );
    }
  }
  return redirect("/pricing/?checkout=done");
}

// --- webhook (verify the signature before anything else) ------------------
async function handleWebhook(request, env) {
  const payload = await request.text();
  const header = request.headers.get("Stripe-Signature") ?? "";
  const secret = env.STRIPE_WEBHOOK_SECRET;
  const ok = secret ? await verifyStripeSignature(payload, header, secret) : false;
  if (!ok) return json({ error: "bad_signature" }, 400);
  let event;
  try {
    event = JSON.parse(payload);
  } catch {
    return json({ error: "bad_signature" }, 400);
  }
  const result = await fulfillStripeEvent(event, env);
  if (result === false || result?.received !== true) return json({ error: "fulfill_failed" }, 500);
  return json({ received: true });
}

async function verifyStripeSignature(payload, header, secret) {
  const parts = Object.fromEntries(
    header.split(",").map((piece) => piece.split("=", 2).map((s, i) => (i === 0 ? s.trim() : s)))
  );
  const timestamp = parts.t;
  const v1 = parts.v1;
  if (!timestamp || !v1) return false;
  if (Math.abs(Date.now() / 1000 - Number(timestamp)) > 300) return false;
  const key = await crypto.subtle.importKey(
    "raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]
  );
  const mac = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`${timestamp}.${payload}`));
  const expected = [...new Uint8Array(mac)].map((b) => b.toString(16).padStart(2, "0")).join("");
  return timingSafeEqual(expected, v1);
}

function timingSafeEqual(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

// --- contact (rate limited) ----------------------------------------------
// Aggregate mode: keep no sid, attempt_id or checkout reference — only first-party props.
const EVENT_SERVER_ONLY = new Set([
  "purchase",
  "refund",
  "paid_task",
  "checkout_started",
  "checkout_completed",
  "checkout_expired",
  "payment_failed",
]);
const EVENT_NAME_RE = /^[a-z][a-z0-9_]{1,39}$/;
const eventRateBuckets = new Map();

function eventId() {
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  return "evt_" + Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

async function handleEvents(request, env) {
  if (request.method !== "POST") return json({ ok: false, error: "method_not_allowed" }, 405);
  let body;
  try {
    body = await request.json();
  } catch {
    return json({ ok: false, error: "bad_json" }, 400);
  }
  const events = Array.isArray(body?.events) ? body.events : body ? [body] : [];
  if (!events.length) return json({ ok: false, error: "empty_batch" }, 400);

  const visitorKey =
    request.headers.get("x-shipsite-qa-visit") ||
    request.headers.get("CF-Connecting-IP") ||
    "anon";
  const nowMs = Date.now();
  const bucket = eventRateBuckets.get(visitorKey);
  if (bucket && nowMs - bucket.start < 60_000) {
    if (bucket.count + events.length > 300) return json({ ok: false, error: "rate_limited" }, 429);
    bucket.count += events.length;
  } else {
    eventRateBuckets.set(visitorKey, { start: nowMs, count: events.length });
    if (eventRateBuckets.size > 5000) {
      for (const [k, v] of eventRateBuckets) {
        if (nowMs - v.start > 60_000) eventRateBuckets.delete(k);
      }
    }
  }

  if (!env.DB) return json({ ok: false, error: "db_unbound" }, 500);

  const sessionMode = String(env.SHIPSITE_MEASUREMENT_MODE || "").toLowerCase() === "session";
  const isProbe = request.headers.get("x-shipsite-probe") || request.headers.get("x-shipsite-qa-visit") ? 1 : 0;
  const clean = (v) => {
    if (!v || typeof v !== "object") return {};
    const { sid, attempt_id, checkout, checkout_id, ...props } = v;
    if (isProbe) props.probe = 1;
    return props;
  };

  const rows = [];
  for (const e of events.slice(0, 50)) {
    const name = typeof e?.name === "string" ? e.name : "";
    if (EVENT_SERVER_ONLY.has(name)) {
      return json({ ok: false, error: "server_only_event" }, 400);
    }
    if (!EVENT_NAME_RE.test(name)) continue;
    const occurredAt =
      typeof e?.occurred_at === "string" && !Number.isNaN(Date.parse(e.occurred_at))
        ? new Date(e.occurred_at).toISOString()
        : new Date(nowMs).toISOString();
    const sid = sessionMode && typeof e?.sid === "string" ? e.sid.slice(0, 64) : "";
    rows.push([
      eventId(),
      name,
      typeof e?.path === "string" && e.path.startsWith("/") ? e.path.slice(0, 300) : "/",
      JSON.stringify(clean(e.props)).slice(0, 8000),
      occurredAt,
      sid,
      new Date(nowMs).toISOString(),
    ]);
  }

  if (rows.length) {
    await env.DB.batch(
      rows.map((r) =>
        env.DB.prepare(
          "INSERT INTO shipsite_events (id, name, path, props, occurred_at, sid, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
        ).bind(...r),
      ),
    );
  }
  return json({ ok: true, stored: rows.length }, 202);
}

async function handleContact(request, env) {
  if (request.method !== "POST") return json({ error: "method_not_allowed" }, 405);
  let body;
  try {
    body = await request.json();
  } catch {
    body = Object.fromEntries((await request.formData()).entries());
  }
  const name = String(body.name ?? "").slice(0, 200);
  const email = String(body.email ?? "").slice(0, 320);
  const message = String(body.message ?? "").slice(0, 5000);
  if (!email.includes("@") || message.trim().length < 2) {
    return json({ error: "invalid_fields" }, 400);
  }
  const since = new Date(Date.now() - 3600000).toISOString();
  const recent = await env.DB.prepare(
    "SELECT COUNT(*) AS n FROM shipsite_contact_messages WHERE (email = ? OR ? = ?) AND created_at > ?"
  ).bind(email, "ip", request.headers.get("CF-Connecting-IP") ?? "ip", since).first();
  if ((recent?.n ?? 0) >= 5) return json({ error: "rate_limited" }, 429);
  // id "msg_" + 16 hex, bound to the insert as the backend contract specifies.
  const id = "msg_" + [...crypto.getRandomValues(new Uint8Array(8))]
    .map((b) => b.toString(16).padStart(2, "0")).join("");
  await env.DB.prepare(
    "INSERT INTO shipsite_contact_messages (id, name, email, message, created_at) VALUES (?, ?, ?, ?, ?)"
  ).bind(id, name, email, message, new Date().toISOString()).run();
  return json({ received: true });
}

// --- dispatch ------------------------------------------------------------
export async function handleApi(request, env) {
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, "");
  const method = request.method.toUpperCase();
  try {
    // /api/auth/start, /api/auth/callback and /api/auth/config are the
    // platform's (lib/shipsite-auth.mjs, mounted in worker.mjs above this);
    // /api/pay/relay is the platform's (lib/shipsite-relay.mjs). The session
    // routes below read the same shipsite_sessions table the platform writes.
    if (path === "/api/auth/me" && method === "GET") {
      return await handleAuthMe(request, env);
    }
    if (path === "/api/auth/logout" && method === "POST") {
      return await handleAuthLogout(request, env);
    }
    if (path === "/api/pay/checkout" && method === "GET") {
      return await handleCheckout(request, env);
    }
    if (path === "/api/pay/return" && method === "GET") {
      return await handleReturn(request, env);
    }
    if (path === "/api/pay/webhook" && method === "POST") {
      return await handleWebhook(request, env);
    }
    if (path === "/api/pay/plan" && method === "GET") {
      // sessionFor verifies the hashed session cookie token against an unexpired
      // shipsite_sessions row; only then is a buyer's own tier returned. A
      // cookie-free (or unverified) caller gets the free plan and public limits
      // only, with no buyer identity or private grants.
      const session = await sessionFor(request, env);
      const verifiedEmail = session?.user_email ?? null;
      const tier = verifiedEmail ? await tierFor(env, verifiedEmail) : "free";
      const limits = TIER_LIMITS[tier] ?? TIER_LIMITS.free;
      return json({
        tier: limits.tier,
        saved_script_limit: limits.saved_script_limit,
        compare_limit: limits.compare_limit,
        history_days: limits.history_days,
        plans: verifiedEmail
          ? {
              free: { tier: "free", price_usd: 0, limits: TIER_LIMITS.free },
              pro: { tier: "pro", price_usd_monthly: 5, price_usd_annual: 49, limits: TIER_LIMITS.pro },
            }
          : { free: { tier: "free", price_usd: 0, limits: TIER_LIMITS.free } },
      }, 200, { "cache-control": "private, no-store" });
    }
    if (path === "/api/pay/portal" && method === "GET") {
      const session = await sessionFor(request, env);
      if (!session) {
        // A signed-out visitor clicking "Manage subscription" signs in first
        // and returns to the portal; fetch/API calls keep the JSON 401.
        if (isBrowser(request)) {
          return redirect(`/api/auth/google/start?returnTo=${encodeURIComponent(url.pathname)}`, 302);
        }
        return json({ error: "no_buyer_cookie" }, 401);
      }
      if (!stripeReady(env)) {
        if (isBrowser(request)) return redirect("/pricing/", 302);
        return json({ error: "stripe_not_connected" }, 503);
      }
      const customer = await stripeCustomerId(env, session.user_email);
      if (!customer) {
        if (isBrowser(request)) return redirect("/pricing/", 302);
        return json({ error: "no_customer" }, 404);
      }
      const origin = url.origin;
      const { status, data } = await stripeApi(env, "billing_portal/sessions", {
        customer,
        return_url: `${origin}/pricing/`,
      });
      if (status !== 200 || !data?.url) {
        if (isBrowser(request)) return redirect("/pricing/", 302);
        return json({ error: "stripe_error" }, 502);
      }
      if (isBrowser(request)) return redirect(data.url, 302);
      return json({ url: data.url });
    }
    if (path === "/api/_site/contact" && method === "POST") {
      return await handleContact(request, env);
    }
    if (path === "/api/_site/events" && method === "POST") {
      return await handleEvents(request, env);
    }
    if (path === "/api/pay/status" && method === "GET") {
      return json({ keysBound: stripeReady(env), mode: env.SHIPSITE_ENVIRONMENT === "preview" ? "test" : "live", project: env.SHIPSITE_PROJECT_ID ?? null, products: [env.STRIPE_PRICE_PRO_MONTHLY, env.STRIPE_PRICE_PRO_ANNUAL].filter(Boolean) });
    }
    return json({ error: "not_found" }, 404);
  } catch (error) {
    console.error(`api_error:${path}:${error?.message ?? error}`);
    return json({ error: "server_error" }, 500);
  }
}
