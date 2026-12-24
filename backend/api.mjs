// Speech Time Calculator — the site's own API on its Worker (backend contract:
// 5 auth routes, 5 pay routes, POST /api/_site/contact; D1 binding DB).
//
// Sign-in start/callback and the Stripe relay transport live in the platform's
// read-only modules (lib/shipsite-auth.mjs, lib/shipsite-relay.mjs), mounted in
// worker.mjs above handleApi. The session routes below read the platform's
// shipsite_sessions table so a buyer's session survives sign-in → checkout →
// return; fulfillment is one shared fulfillStripeEvent used by both the signed
// webhook and the relay, deduped by Stripe event id and order effect.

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
  (request.headers.get("Accept") ?? "").includes("text/html");

function secretKey(env) {
  return env.SHIPSITE_ENVIRONMENT === "preview"
    ? env.PAYMENT_TEST_SECRET_KEY
    : env.PAYMENT_SECRET_KEY;
}
const stripeReady = (env) => Boolean(secretKey(env));

const stripeBase = (env) =>
  env.STRIPE_API_BASE ?? "https://api.stripe.com";

async function stripeApi(env, path, params = {}, method = "POST") {
  const body = new URLSearchParams(params);
  const response = await fetch(`${stripeBase(env)}/v1/${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${secretKey(env)}`,
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: method === "POST" ? body.toString() : undefined,
  });
  return { status: response.status, data: await response.json().catch(() => ({})) };
}

// --- sessions (platform table shipsite_sessions) --------------------------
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

function clearedCookies() {
  const base = "Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0";
  return [
    `${SESSION_COOKIE}=; ${base}`,
    `${HINT_COOKIE}=; Path=/; Secure; SameSite=Lax; Max-Age=0`,
  ];
}

// --- Stripe helpers ------------------------------------------------------
async function stripeCustomerId(env, email) {
  const { data } = await stripeApi(env, "customers", { email, limit: "1" }, "GET");
  return data?.data?.[0]?.id ?? null;
}

async function handleCheckout(request, env) {
  const url = new URL(request.url);
  const rawPlan = url.searchParams.get("plan") ?? "";
  const plan = PLAN_ALIASES[rawPlan];
  const session = await sessionFor(request, env);
  if (!session) return json({ error: "no_session" }, 401);
  if (!plan) return json({ error: "unknown_plan" }, 400);
  if (!stripeReady(env)) return json({ error: "stripe_not_connected" }, 503);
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
    "payment_intent_data[metadata][shipsite_project_id]": env.SHIPSITE_PROJECT_ID ?? "",
    "payment_intent_data[metadata][order_id]": orderId,
    "payment_intent_data[metadata][shipsite_tier_id]": "pro",
    "payment_intent_data[metadata][shipsite_interval]": interval,
  };
  if (customer) params.customer = customer;
  else params.customer_email = session.user_email;
  const { status, data } = await stripeApi(env, "checkout/sessions", params);
  if (status !== 200 || !data?.url) return json({ error: "stripe_error" }, 502);
  await env.DB.prepare(
    "INSERT INTO orders (id, email, plan, status, stripe_customer_id, created_at) VALUES (?, ?, ?, 'pending', ?, ?)"
  ).bind(orderId, session.user_email, plan, data.customer ?? customer, new Date().toISOString()).run();
  return json({ url: data.url, order_id: orderId });
}

// Grant the business effect of an ALREADY VERIFIED Stripe event. Shared by
// /api/pay/webhook (after signature verification) and /api/pay/relay (after
// the platform relay verified its bearer). Deduped by Stripe event id and by
// the order's own status, so a retried or replayed event grants once.
export async function fulfillStripeEvent(event, env) {
  if (!event || typeof event !== "object" || !event.type) return false;
  const obj = event.data?.object ?? {};
  const meta = obj.metadata ?? {};
  const projectId = env.SHIPSITE_PROJECT_ID ?? "";
  const sameProject = !projectId || meta.shipsite_project_id === projectId;
  const eventId = typeof event.id === "string" ? event.id : null;
  if (eventId) {
    const seen = await env.DB.prepare(
      "SELECT id FROM shipsite_processed_events WHERE id = ?"
    ).bind(eventId).first();
    if (seen) return { received: true, duplicate: true };
  }
  if (event.type === "checkout.session.completed" || event.type === "checkout.session.async_payment_succeeded") {
    if (!sameProject) return { received: true }; // foreign project: acknowledge, no effect
    const email = meta.email || obj.client_reference_id || obj.customer_email;
    if (!email) return false;
    const orderId = meta.order_id ?? null;
    const amount = typeof obj.amount_total === "number" ? obj.amount_total / 100 : null;
    await env.DB.batch([
      env.DB.prepare(
        "UPDATE orders SET status = 'paid', amount_usd = ?, currency = ?, livemode = ? WHERE id = ? AND status != 'paid'"
      ).bind(amount, obj.currency ?? null, obj.livemode ? 1 : 0, orderId),
      env.DB.prepare(
        "INSERT INTO plans (email, tier, status, current_period_end) VALUES (?, 'pro', 'active', ?) " +
        "ON CONFLICT(email) DO UPDATE SET tier = 'pro', status = 'active', current_period_end = excluded.current_period_end"
      ).bind(email, null),
    ]);
  } else if (event.type === "customer.subscription.deleted") {
    if (!sameProject) return { received: true };
    const email = meta.email || obj.metadata?.email;
    if (!email) return false;
    await env.DB.prepare("UPDATE plans SET status = 'cancelled' WHERE email = ? AND tier = 'pro'")
      .bind(email).run();
  } else if (event.type === "charge.refunded" || event.type === "refund.updated") {
    if (!sameProject) return { received: true };
    const refundId = obj.id ?? event.data?.previous_attributes?.id ?? null;
    const orderId = meta.order_id ?? null;
    if (!orderId) return { received: true };
    const fullyRefunded = obj.amount_refunded != null && obj.amount != null && obj.amount_refunded >= obj.amount;
    if (fullyRefunded) {
      await env.DB.batch([
        env.DB.prepare("UPDATE orders SET status = 'refunded' WHERE id = ? AND status = 'paid'").bind(orderId),
        env.DB.prepare("UPDATE plans SET status = 'cancelled' WHERE email = (SELECT email FROM orders WHERE id = ?)").bind(orderId),
      ]);
    }
    void refundId;
  } else {
    // Unrelated notification: acknowledge without side effects.
  }
  if (eventId) {
    await env.DB.prepare("INSERT INTO shipsite_processed_events (id, kind, processed_at) VALUES (?, ?, ?)")
      .bind(eventId, event.type, new Date().toISOString()).run();
  }
  return { received: true };
}

async function handleReturn(request, env) {
  const url = new URL(request.url);
  const sessionId = url.searchParams.get("session_id");
  if (sessionId && stripeReady(env)) {
    const { data } = await stripeApi(env, `checkout/sessions/${sessionId}`, {}, "GET");
    if (data?.payment_status === "paid" || data?.status === "complete") {
      // Same shared, deduped fulfillment as the signed webhook; the event id is
      // derived from the checkout session so a webhook retry stays idempotent.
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
  await fulfillStripeEvent(event, env);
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
async function handleEvents(request, env) {
  let body;
  try {
    body = await request.json();
  } catch {
    return json({ ok: false, error: "bad_json" }, 400);
  }
  const events = Array.isArray(body?.events) ? body.events : [body];
  const clean = (v) => {
    if (!v || typeof v !== "object") return {};
    const { sid, attempt_id, checkout, checkout_id, ...props } = v;
    return props;
  };
  for (const e of events) {
    const name = typeof e?.name === "string" ? e.name.slice(0, 120) : "";
    if (!name) continue;
    await env.DB.prepare("INSERT INTO shipsite_events (name, path, props) VALUES (?, ?, ?)")
      .bind(name, typeof e?.path === "string" ? e.path.slice(0, 300) : null, JSON.stringify(clean(e.props)))
      .run();
  }
  return json({ ok: true });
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
      const session = await sessionFor(request, env);
      if (!session) return json({ signedIn: false }, 401);
      const email = session.user_email;
      const plan = await tierFor(env, email);
      return json({
        signedIn: true,
        user: { email, name: email ? email.split("@")[0] : null, picture: null },
        plan,
        subscription: plan === "pro",
      });
    }
    if (path === "/api/auth/logout" && method === "POST") {
      await clearSession(request, env);
      const headers = { "Set-Cookie": clearedCookies() };
      if (isBrowser(request)) return new Response(null, { status: 303, headers: { Location: "/", "Cache-Control": "no-store", ...headers } });
      return json({ ok: true }, 200, headers);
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
      const session = await sessionFor(request, env);
      const tier = await tierFor(env, session?.user_email);
      return json(TIER_LIMITS[tier] ?? TIER_LIMITS.free);
    }
    if (path === "/api/pay/portal" && method === "GET") {
      const session = await sessionFor(request, env);
      if (!session) return json({ error: "no_buyer_cookie" }, 401);
      if (!stripeReady(env)) return json({ error: "stripe_not_connected" }, 503);
      const customer = await stripeCustomerId(env, session.user_email);
      if (!customer) return json({ error: "no_customer" }, 404);
      const origin = url.origin;
      const { status, data } = await stripeApi(env, "billing_portal/sessions", {
        customer,
        return_url: `${origin}/pricing/`,
      });
      if (status !== 200 || !data?.url) return json({ error: "stripe_error" }, 502);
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
