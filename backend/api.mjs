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
  pro_annual: "pro",
  "pro-annual": "pro",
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

async function handleCheckout(request, env) {
  const url = new URL(request.url);
  const plan = PLAN_ALIASES[url.searchParams.get("plan") ?? ""];
  const session = await sessionFor(request, env);
  if (!session) {
    if (isBrowser(request)) return redirect("/api/auth/google/start");
    return json({ error: "no_session" }, 401);
  }
  if (!plan) return json({ error: "unknown_plan" }, 400);
  if (!stripeReady(env)) return json({ error: "stripe_not_connected" }, 503);
  const priceId = url.searchParams.get("plan")?.includes("annual") || url.searchParams.get("plan") === "pro-annual"
    ? env.STRIPE_PRICE_PRO_ANNUAL
    : env.STRIPE_PRICE_PRO_MONTHLY;
  if (!priceId) return json({ error: "stripe_not_connected" }, 503);
  const origin = url.origin;
  const customer = await stripeCustomerId(env, session.email);
  const params = {
    mode: "subscription",
    "line_items[0][price]": priceId,
    "line_items[0][quantity]": "1",
    success_url: `${origin}/api/pay/return?session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: `${origin}/pricing/?checkout=cancelled`,
    client_reference_id: session.email,
    "metadata[project]": env.SHIPSITE_PROJECT_ID ?? "",
    "metadata[tier]": "pro",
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
  if (sessionId && stripeReady(env)) {
    const { data } = await stripeApi(env, `checkout/sessions/${sessionId}`, {}, "GET");
    if (data?.payment_status === "paid" || data?.status === "complete") {
      await grantPurchase(env, data);
    }
  }
  return redirect("/pricing/?checkout=done");
}

async function grantPurchase(env, checkoutSession) {
  const meta = checkoutSession.metadata ?? {};
  if ((meta.project ?? "") !== (env.SHIPSITE_PROJECT_ID ?? "") && env.SHIPSITE_PROJECT_ID) return;
  const email = meta.email || checkoutSession.client_reference_id || checkoutSession.customer_email;
  if (!email) return;
  const periodEnd = checkoutSession.current_period_end
    ? new Date(checkoutSession.current_period_end * 1000).toISOString()
    : null;
  await env.DB.batch([
    env.DB.prepare("UPDATE orders SET status = 'paid' WHERE id = ?").bind(checkoutSession.id),
    env.DB.prepare(
      "INSERT INTO plans (email, tier, status, current_period_end) VALUES (?, 'pro', 'active', ?) " +
      "ON CONFLICT(email) DO UPDATE SET tier = 'pro', status = 'active', current_period_end = excluded.current_period_end"
    ).bind(email, periodEnd),
  ]);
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
  } else if (event.type === "customer.subscription.deleted") {
    const email = event.data?.object?.metadata?.email;
    if (email) {
      await env.DB.prepare("UPDATE plans SET status = 'cancelled' WHERE email = ?").bind(email).run();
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
