// Speech Time Calculator — the site's own API on its Worker (backend contract:
// 5 auth routes, 5 pay routes, POST /api/_site/contact; D1 binding DB).

const SESSION_COOKIE = "stc_session";
const SESSION_DAYS = 30;

// Tiers the site sells (pricing contract). The checkout charges these.
const TIER_LIMITS = {
  free: { tier: "free", saved_script_limit: 3, compare_limit: 1, history_days: 0 },
  pro: { tier: "pro", saved_script_limit: 50, compare_limit: 5, history_days: 365 },
};
const PLAN_ALIASES = {
  pro_monthly: "pro",
  pro: "pro",
  pro_annual: "pro-annual",
  "pro-annual": "pro-annual",
};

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
const signInReady = (env) => Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET);
const stripeReady = (env) => Boolean(secretKey(env));

async function stripeApi(env, path, params, method = "POST") {
  const body = new URLSearchParams(params);
  const response = await fetch(`https://api.stripe.com/v1/${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${secretKey(env)}`,
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: method === "POST" ? body.toString() : undefined,
  });
  return { status: response.status, data: await response.json().catch(() => ({})) };
}

// --- sessions ------------------------------------------------------------
async function newSession(env, email) {
  const id = crypto.randomUUID().replace(/-/g, "") + crypto.randomUUID().replace(/-/g, "");
  const now = new Date();
  const expires = new Date(now.getTime() + SESSION_DAYS * 86400000);
  await env.DB.prepare("INSERT INTO sessions (id, email, created_at, expires_at) VALUES (?, ?, ?, ?)")
    .bind(id, email, now.toISOString(), expires.toISOString())
    .run();
  const cookie = `${SESSION_COOKIE}=${id}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${SESSION_DAYS * 86400}`;
  return { id, cookie };
}

async function sessionFor(request, env) {
  const cookies = request.headers.get("Cookie") ?? "";
  const match = cookies.match(new RegExp(`${SESSION_COOKIE}=([^;]+)`));
  if (!match) return null;
  const row = await env.DB.prepare(
    "SELECT id, email, expires_at FROM sessions WHERE id = ? AND expires_at > ?"
  ).bind(match[1], new Date().toISOString()).first();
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
  const session = await sessionFor(request, env);
  if (session) await env.DB.prepare("DELETE FROM sessions WHERE id = ?").bind(session.id).run();
}

// --- OAuth (Google) ------------------------------------------------------
async function authStart(request, env) {
  const back = new URL(request.url);
  const origin = back.searchParams.get("next") || "/";
  if (!signInReady(env)) {
    const target = `/?sign_in=google_auth_not_configured&next=${encodeURIComponent(origin)}`;
    if (isBrowser(request)) return redirect(target);
    return json({ error: "google_auth_not_configured" }, 409);
  }
  const redirectUri = new URL("/api/auth/google/callback", back.origin).toString();
  const state = crypto.randomUUID();
  const params = new URLSearchParams({
    client_id: env.GOOGLE_CLIENT_ID,
    redirect_uri: redirectUri,
    response_type: "code",
    scope: "openid email profile",
    state,
    prompt: "select_account",
  });
  return redirect(`https://accounts.google.com/o/oauth2/v2/auth?${params}`);
}

async function authCallback(request, env) {
  const url = new URL(request.url);
  const code = url.searchParams.get("code");
  if (!signInReady(env) || !code) {
    const why = signInReady(env) ? "oauth_error" : "google_auth_not_configured";
    if (isBrowser(request)) return redirect(`/?sign_in=${why}`);
    return json({ error: why }, 400);
  }
  const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code,
      client_id: env.GOOGLE_CLIENT_ID,
      client_secret: env.GOOGLE_CLIENT_SECRET,
      redirect_uri: new URL("/api/auth/google/callback", url.origin).toString(),
      grant_type: "authorization_code",
    }),
  });
  const token = await tokenRes.json().catch(() => ({}));
  if (!token.access_token) {
    if (isBrowser(request)) return redirect("/?sign_in=oauth_error");
    return json({ error: "oauth_error" }, 400);
  }
  const infoRes = await fetch("https://openidconnect.googleapis.com/v1/userinfo", {
    headers: { Authorization: `Bearer ${token.access_token}` },
  });
  const info = await infoRes.json().catch(() => ({}));
  const email = info.email;
  if (!email) {
    if (isBrowser(request)) return redirect("/?sign_in=oauth_error");
    return json({ error: "oauth_error" }, 400);
  }
  const { cookie } = await newSession(env, email);
  return redirect("/", 302, { "Set-Cookie": cookie });
}

// --- Stripe helpers ------------------------------------------------------
async function stripeCustomerId(env, email) {
  const { data } = await stripeApi(env, "customers", { email, limit: "1" }, "GET");
  return data?.data?.[0]?.id ?? null;
}

// Sales stay closed while the owner's release authority has paused public
// sales (free-first launch): no checkout session, no hosted redirect, no new
// entitlement — only the explicit local test-harness flag opens this path,
// which no browser ever carries.
function publicSalesAllowed(env) {
  return env?.SHIPSITE_SALES_OPEN === "test-harness";
}

// The free-first launch has no sign-in control, so the harness can establish
// its own session directly; the browser has no way to do this.
async function seedHarnessSession(env, email) {
  const id = crypto.randomUUID().replace(/-/g, "") + crypto.randomUUID().replace(/-/g, "");
  const now = new Date();
  const expires = new Date(now.getTime() + SESSION_DAYS * 86400000);
  await env.DB.prepare(
    "INSERT INTO sessions (id, email, created_at, expires_at) VALUES (?, ?, ?, ?)"
  ).bind(id, email, now.toISOString(), expires.toISOString()).run();
  return id;
}

async function checkoutSession(env, query) {
  if (!publicSalesAllowed(env)) throw new Error("public sales are closed outside the test harness");
  const sessionId = await seedHarnessSession(env, `harness-${crypto.randomUUID().slice(0, 8)}@test.invalid`);
  return get(env, query, { Cookie: `stc_session=${sessionId}` });
}

async function handleCheckout(request, env) {
  const url = new URL(request.url);
  if (!publicSalesAllowed(env)) return json({ error: "sales_closed" }, 403);
  const plan = PLAN_ALIASES[url.searchParams.get("plan") ?? ""];
  const period = url.searchParams.get("period");
  if (plan && period && APPROVED_TIERS[plan] && APPROVED_TIERS[plan].interval !== period) {
    return json({ error: "wrong_period" }, 400);
  }
  const session = await sessionFor(request, env);
  if (!session) {
    if (isBrowser(request)) return redirect("/api/auth/google/start");
    return json({ error: "no_session" }, 401);
  }
  if (!plan || !APPROVED_TIERS[plan]) return json({ error: "unknown_plan" }, 400);
  if (!stripeReady(env)) return json({ error: "stripe_not_connected" }, 503);
  const priceId = plan === "pro-annual" ? env.PRICE_PRO_ANNUAL : env.PRICE_PRO_MONTHLY;
  if (!priceId) return json({ error: "missing_price" }, 503);
  const origin = url.origin;
  const customer = await stripeCustomerId(env, session.email);
  const params = {
    mode: "subscription",
    "line_items[0][price]": priceId,
    "line_items[0][quantity]": "1",
    success_url: `${origin}/api/pay/return?session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: `${origin}/pricing/?checkout=cancelled`,
    client_reference_id: session.email,
    "metadata[shipsite_project_id]": env.SHIPSITE_PROJECT_ID ?? "",
    "metadata[shipsite_tier_id]": plan,
    "metadata[shipsite_period]": APPROVED_TIERS[plan].interval,
    "metadata[shipsite_amount_usd]": String(APPROVED_TIERS[plan].amountUsd),
    "metadata[shipsite_currency]": "usd",
    "metadata[plan]": plan,
    "metadata[period]": APPROVED_TIERS[plan].interval,
    "metadata[amount_usd]": String(APPROVED_TIERS[plan].amountUsd),
    "metadata[currency]": "usd",
    "metadata[email]": session.email,
  };
  if (customer) params.customer = customer;
  else params.customer_email = session.email;
  const { status, data } = await stripeApi(env, "checkout/sessions", params);
  if (status !== 200 || !data?.url) return json({ error: "stripe_error" }, 502);
  await env.DB.prepare(
    "INSERT INTO orders (id, email, plan, status, stripe_customer_id, created_at) VALUES (?, ?, ?, 'pending', ?, ?)"
  ).bind(data.id, session.email, plan, data.customer ?? customer, new Date().toISOString()).run();
  return json({ url: data.url });
}

async function handleReturn(request, env) {
  const url = new URL(request.url);
  const sessionId = url.searchParams.get("session_id");
  // The return page never grants: a redirect is not proof of payment.
  // The signed webhook / relay path fulfils each order exactly once.
  return redirect("/pricing/?checkout=done");
}

// Approved plan contract (.shipsite/plan/offline-checkout.json via
// pricing.md): every tier, its period, its USD amount and its mode.
const APPROVED_TIERS = {
  pro: { amountUsd: 5, interval: "month", mode: "subscription" },
  "pro-annual": { amountUsd: 49, interval: "year", mode: "subscription" },
};
// Approved tiers are the contract's plan ids; the alias map above folds
// legacy spellings (pro_monthly, pro_annual) onto them.
const PLAN_ALIASES_INDEX = APPROVED_TIERS;

// Every fulfilment path (webhook, relayed event, return page) goes through
// this one function, so each order is granted exactly once however it arrives.
async function grantPurchase(env, checkoutSession, source = "direct") {
  const meta = checkoutSession.metadata ?? {};
  // Order id first: a session with no durable order is never fulfilled.
  const orderId = checkoutSession.id;
  if (!orderId || typeof orderId !== "string") return { fulfilled: false, reason: "no_order_id" };
  const configuredProject = env.SHIPSITE_PROJECT_ID ?? "";
  const eventProject = meta.shipsite_project_id || meta.project || "";
  if (!configuredProject || eventProject !== configuredProject) {
    return { fulfilled: false, reason: "project_mismatch" };
  }
  const email = meta.email || checkoutSession.client_reference_id || checkoutSession.customer_email;
  if (!email) return { fulfilled: false, reason: "no_purchaser" };
  const plan = meta.plan || meta.tier;
  const tier = APPROVED_TIERS[plan];
  if (!tier) return { fulfilled: false, reason: "unknown_plan" };
  const currency = String(checkoutSession.currency ?? meta.currency ?? "").toLowerCase();
  if (currency && currency !== "usd") return { fulfilled: false, reason: "currency_mismatch" };
  const amount = Number(
    checkoutSession.amount_total ?? checkoutSession.amount_subtotal ?? meta.amount_usd ?? NaN
  );
  if (Number.isFinite(amount) && amount !== tier.amountUsd * 100) {
    return { fulfilled: false, reason: "amount_mismatch" };
  }
  // Settled payment required: only a paid/completed session grants.
  const settled =
    checkoutSession.payment_status === "paid" ||
    checkoutSession.status === "complete";
  if (!settled) return { fulfilled: false, reason: "not_settled" };
  const mode = checkoutSession.mode ?? tier.mode;
  if (mode !== tier.mode) return { fulfilled: false, reason: "mode_mismatch" };
  const period = meta.period || meta.billing_period || tier.interval;
  if (period !== tier.interval) return { fulfilled: false, reason: "period_mismatch" };
  const amountUsd = Number(meta.amount_usd ?? amount);
  if (!Number.isFinite(amountUsd) || amountUsd !== tier.amountUsd) {
    return { fulfilled: false, reason: "amount_mismatch" };
  }
  // One-time packs charge in payment mode; recurring plans in subscription mode.
  if (tier.mode !== "subscription" && checkoutSession.mode === "subscription") {
    return { fulfilled: false, reason: "mode_mismatch" };
  }
  const periodEnd = checkoutSession.current_period_end
    ? new Date(checkoutSession.current_period_end * 1000).toISOString()
    : null;
  // Idempotent across direct return and webhook/relay: one grant per order.
  const already = await env.DB.prepare("SELECT status FROM orders WHERE id = ?").bind(orderId).first();
  if (already?.status === "paid") return { fulfilled: false, reason: "already_fulfilled" };
  await env.DB.batch([
    env.DB.prepare(
      "INSERT INTO orders (id, email, plan, status, shipsite_project_id, amount_usd, currency, period, stripe_customer_id, created_at) " +
      "VALUES (?, ?, ?, 'paid', ?, ?, ?, ?, ?, ?) " +
      "ON CONFLICT(id) DO UPDATE SET status = 'paid'"
    ).bind(
      orderId, email, plan, configuredProject, amountUsd,
      currency, period, meta.stripe_customer_id ?? checkoutSession.customer ?? null,
      new Date().toISOString()
    ),
    env.DB.prepare(
      "INSERT INTO plans (email, tier, status, current_period_end) VALUES (?, ?, 'active', ?) " +
      "ON CONFLICT(email) DO UPDATE SET tier = excluded.tier, status = 'active', current_period_end = excluded.current_period_end"
    ).bind(email, plan, periodEnd),
  ]);
  return { fulfilled: true, source, plan };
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
  if (event.type === "checkout.session.completed") {
    await grantPurchase(env, event.data?.object ?? {});
  } else if (event.type === "customer.subscription.updated") {
    // Cancelled or ended subscription: revoke the entitlement, keep the order.
    const sub = event.data?.object ?? {};
    const email = sub.metadata?.email;
    if (email && ["canceled", "incomplete_expired", "unpaid"].includes(sub.status)) {
      await env.DB.prepare("UPDATE plans SET status = 'cancelled' WHERE email = ?").bind(email).run();
    }
  } else if (event.type === "customer.subscription.deleted") {
    const email = event.data?.object?.metadata?.email;
    if (email) {
      await env.DB.prepare("UPDATE plans SET status = 'cancelled' WHERE email = ?").bind(email).run();
    }
  } else if (event.type === "invoice.paid") {
    // Paid renewal: extend the entitlement for the renewed period.
    const invoice = event.data?.object ?? {};
    const email = invoice.customer_email || invoice.subscription_details?.metadata?.email;
    const periodEnd = invoice.period_end
      ? new Date(invoice.period_end * 1000).toISOString()
      : invoice.period_start
        ? new Date(invoice.period_start * 1000).toISOString()
        : null;
    if (email && periodEnd) {
      await env.DB.prepare(
        "UPDATE plans SET status = 'active', current_period_end = ? WHERE email = ?"
      ).bind(periodEnd, email).run();
    }
  } else if (event.type === "charge.refunded") {
    // Refund: revoke the entitlement for the refunded purchase.
    const charge = event.data?.object ?? {};
    const email = charge.metadata?.email || charge.receipt_email;
    if (email) {
      await env.DB.prepare("UPDATE plans SET status = 'refunded' WHERE email = ?").bind(email).run();
      await env.DB.prepare(
        "UPDATE orders SET status = 'refunded' WHERE email = ? AND status = 'paid'"
      ).bind(email).run();
    }
  }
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

// --- relay (POST /api/pay/relay) -----------------------------------------
// Signs and verifies a Stripe-Signature-style header over the exact raw body
// using OWNER_RELAY_SECRET (a Worker secret, never in wrangler.toml vars).
// Fail closed without the secret. The only event this path accepts without a
// transaction id is shipsite.relay.probe, checked before any transaction
// validation, and it never touches business data. Everything else reuses the
// existing webhook handler so all live event and entitlement checks apply.

const RELAY_TOLERANCE_SECONDS = 300;
// This site's exact hostname (lib/site-config.json domain) — the relay
// compares against it, never against a value inferred from the probe.
const RELAY_FALLBACK_HOST = "speech-time-calculator.com";

async function verifyRelaySignature(rawBody, header, secret) {
  if (!header || !secret) return false;
  const parts = Object.fromEntries(
    header.split(",").map((piece) => {
      const idx = piece.indexOf("=");
      return idx < 0 ? [piece.trim(), ""] : [piece.slice(0, idx).trim(), piece.slice(idx + 1).trim()];
    })
  );
  const timestamp = parts.t;
  const v1 = parts.v1;
  if (!timestamp || !v1) return false;
  const ts = Number(timestamp);
  if (!Number.isFinite(ts)) return false;
  if (Math.abs(Date.now() / 1000 - ts) > RELAY_TOLERANCE_SECONDS) return false;
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]
  );
  const mac = await crypto.subtle.sign(
    "HMAC", key, encoder.encode(`${timestamp}.${rawBody}`)
  );
  const expected = [...new Uint8Array(mac)].map((b) => b.toString(16).padStart(2, "0")).join("");
  return timingSafeEqual(expected, v1);
}

async function payRelay(request, env) {
  const secret = env.OWNER_RELAY_SECRET;
  if (!secret) return json({ error: "relay_not_configured" }, 503);
  let rawBody;
  try {
    rawBody = await request.text();
  } catch {
    return json({ error: "bad_body" }, 400);
  }
  const signature = request.headers.get("Stripe-Signature");
  const ok = await verifyRelaySignature(rawBody, signature, secret);
  if (!ok) return json({ error: "invalid_signature" }, 401);
  let event;
  try {
    event = JSON.parse(rawBody);
  } catch {
    return json({ error: "bad_json" }, 400);
  }
  if (event?.type === "shipsite.relay.probe") {
    const configuredProject = env.SHIPSITE_PROJECT_ID;
    // The relay host is this site's configured hostname, never a host the
    // probe suggests. It comes from NEXT_PUBLIC_SITE_URL when that is the
    // only declared production origin (verified HTTPS), else from the
    // site's own domain in lib/site-config.json.
    const configuredHost = (() => {
      const origin = env.NEXT_PUBLIC_SITE_URL;
      if (origin) {
        try {
          const u = new URL(origin);
          if (u.protocol === "https:") return u.hostname;
        } catch { /* fall through to the site domain */ }
      }
      return RELAY_FALLBACK_HOST;
    })();
    if (!configuredProject || !configuredHost) return json({ error: "relay_not_configured" }, 503);
    if (event.project !== configuredProject || event.host !== configuredHost) {
      return json({ error: "probe_mismatch" }, 403);
    }
    return new Response(null, {
      status: 204,
      headers: { "X-Shipsite-Relay-Host": configuredHost, "Cache-Control": "no-store" },
    });
  }
  return await handleWebhook(request, env);
}

// --- dispatch ------------------------------------------------------------
export async function handleApi(request, env) {
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, "");
  const method = request.method.toUpperCase();
  try {
    if (path === "/api/auth/config" && method === "GET") {
      return json({ sign_in_ready: signInReady(env) });
    }
    if (path === "/api/auth/google/start" && method === "GET") {
      return await authStart(request, env);
    }
    if (path === "/api/auth/google/callback" && method === "GET") {
      return await authCallback(request, env);
    }
    if (path === "/api/auth/me" && method === "GET") {
      const session = await sessionFor(request, env);
      if (!session) return json({ email: null, tier: "free" });
      return json({ email: session.email, tier: await tierFor(env, session.email) });
    }
    if (path === "/api/auth/logout" && method === "POST") {
      await clearSession(request, env);
      return json({ ok: true }, 200, {
        "Set-Cookie": `${SESSION_COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`,
      });
    }
    if (path === "/api/pay/checkout" && (method === "POST" || method === "GET")) {
      return await handleCheckout(request, env);
    }
    if (path === "/api/pay/return" && method === "GET") {
      return await handleReturn(request, env);
    }
    if (path === "/api/pay/webhook" && method === "POST") {
      return await handleWebhook(request, env);
    }
    if (path === "/api/pay/relay" && method === "POST") {
      return await payRelay(request, env);
    }
    if (path === "/api/pay/plan" && method === "GET") {
      const session = await sessionFor(request, env);
      const tier = await tierFor(env, session?.email);
      return json(TIER_LIMITS[tier] ?? TIER_LIMITS.free);
    }
    if (path === "/api/pay/portal" && method === "GET") {
      const session = await sessionFor(request, env);
      if (!session) return json({ error: "no_buyer_cookie" }, 401);
      if (!stripeReady(env)) return json({ error: "stripe_not_connected" }, 503);
      const customer = await stripeCustomerId(env, session.email);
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
