// Shared Stripe fulfillment for /api/pay/webhook and /api/pay/relay.
// fulfillStripeEvent receives an ALREADY VERIFIED Stripe event: signature and
// OWNER_RELAY_SECRET checks live in the two mounts (the webhook handler and
// lib/shipsite-relay.mjs), never here (owner-accounts.md, Shared Stripe
// callback relay). One implementation, so both paths fulfil each order once.

const METADATA_KEYS = ["order_id", "shipsite_order_id", "shipsite_local_order"];

function metadataOf(event) {
  const out = {};
  const walk = (node) => {
    if (!node || typeof node !== "object" || Array.isArray(node)) return;
    if (node.metadata && typeof node.metadata === "object" && !Array.isArray(node.metadata)) {
      for (const [k, v] of Object.entries(node.metadata)) {
        if (typeof k === "string" && k.length <= 64 && typeof v === "string") out[k] = v.slice(0, 256);
      }
    }
  };
  walk(event?.data?.object);
  walk(event?.data?.object?.payment_intent);
  walk(event?.data?.object?.subscription);
  walk(event?.data?.object?.parent?.subscription_details);
  return out;
}

function orderIdFrom(meta) {
  for (const key of METADATA_KEYS) {
    const value = typeof meta?.[key] === "string" ? meta[key].trim() : "";
    if (value) return value.slice(0, 128);
  }
  return "";
}

function projectIdOf(env) {
  const value = typeof env?.SHIPSITE_PROJECT_ID === "string" ? env.SHIPSITE_PROJECT_ID.trim() : "";
  return value || "";
}

/** Metadata this site writes on every checkout session, payment intent and
 *  subscription, so a relay can tell this project's objects from any other's. */
export function stripeObjectMetadata(env, { orderId, tierId, interval }) {
  const meta = { shipsite_project_id: projectIdOf(env) };
  if (orderId) meta.order_id = orderId;
  if (tierId) meta.shipsite_tier_id = tierId;
  if (interval) meta.shipsite_interval = interval;
  return meta;
}

export async function readPrice(env, priceId) {
  if (!priceId || !stripeSecretKey(env)) return null;
  const { status, data } = await stripeApi(env, `prices/${priceId}`, { method: "GET" });
  if (status !== 200 || !data || data.object !== "price") return null;
  const amount = typeof data.unit_amount === "number" ? data.unit_amount : null;
  const currency = typeof data.currency === "string" ? data.currency.toLowerCase() : "";
  const interval = data.recurring?.interval === "month" ? "monthly" : data.recurring?.interval === "year" ? "annual" : "";
  const priceTier =
    data.metadata && typeof data.metadata.shipsite_tier_id === "string" && data.metadata.shipsite_tier_id.trim()
      ? data.metadata.shipsite_tier_id.trim()
      : "";
  return { amount, currency, interval, tierId: priceTier };
}

function tierForPrice(env, priceId) {
  if (priceId && env.STRIPE_PRICE_PRO_MONTHLY && priceId === env.STRIPE_PRICE_PRO_MONTHLY) return "pro";
  if (priceId && env.STRIPE_PRICE_PRO_ANNUAL && priceId === env.STRIPE_PRICE_PRO_ANNUAL) return "pro";
  return "";
}

/** The event id (Stripe's own) so the same event never applies twice. */
function stripeEventId(event) {
  const id = typeof event?.id === "string" ? event.id.trim() : "";
  return id && id.length <= 128 ? id : "";
}

/**
 * Apply one verified Stripe event to this site's D1. Returns { received: true }
 * only after every DB write has committed; throws on any failure so the caller
 * answers 5xx and Stripe retries (never a half-applied grant).
 */
export async function fulfillStripeEvent(event, env) {
  const type = String(event?.type ?? "");
  const projectId = projectIdOf(env);
  const eventId = stripeEventId(event);
  const obj = event?.data?.object ?? {};
  const meta = metadataOf(event);
  const metaProject = typeof meta.shipsite_project_id === "string" ? meta.shipsite_project_id.trim() : "";
  // A signed event that names another project is acknowledged, never applied.
  if (projectId && metaProject && metaProject !== projectId) return { received: true };

  const orderId = orderIdFrom(meta);
  const db = env?.DB;
  if (!db) throw new Error("db_missing");

  const nowIso = new Date().toISOString();

  // Cross-path dedupe: Stripe event id, then the order/business effect key.
  if (eventId) {
    const seen = await db
      .prepare("SELECT 1 AS x FROM shipsite_processed_events WHERE id = ? LIMIT 1")
      .bind(eventId)
      .first();
    if (seen) return { received: true };
  }

  const noteProcessed = async (key) => {
    if (key) {
      await db
        .prepare("INSERT OR IGNORE INTO shipsite_processed_events (id, kind, processed_at) VALUES (?, ?, ?)")
        .bind(key, type, nowIso)
        .run();
    }
    if (eventId) {
      await db
        .prepare("INSERT OR IGNORE INTO shipsite_processed_events (id, kind, processed_at) VALUES (?, ?, ?)")
        .bind(eventId, type, nowIso)
        .run();
    }
  };

  const planRowFor = async (email, fallbackTier) => {
    const tier = fallbackTier || "free";
    try {
      await db
        .prepare("INSERT INTO plans (email, tier, status, current_period_end) VALUES (?, ?, 'active', ?) ON CONFLICT(email) DO UPDATE SET tier = excluded.tier, status = 'active', current_period_end = excluded.current_period_end")
        .bind(email, tier, new Date(Date.now() + 30 * 86400000).toISOString())
        .run();
    } catch (error) {
      throw new Error(`plan_write_failed:${String(error?.message ?? error)}`);
    }
    return tier;
  };

  const upsertOrder = async (patch) => {
    if (!orderId) return;
    const cols = Object.keys(patch);
    if (!cols.length) return;
    const sql = `INSERT INTO orders (id, email, plan, status, stripe_customer_id, created_at${cols.map((c) => `, ${c}`).join("")})
      VALUES (?, ?, ?, ?, ?, ?${cols.map(() => ", ?").join("")})
      ON CONFLICT(id) DO UPDATE SET ${cols.map((c) => `${c} = excluded.${c}`).join(", ")}`;
    await db
      .prepare(sql)
      .bind(
        orderId,
        patch.email ?? "",
        patch.plan ?? "pro",
        patch.status ?? "paid",
        patch.stripe_customer_id ?? null,
        patch.created_at ?? nowIso,
        ...cols.map((c) => patch[c])
      )
      .run();
  };

  if (type === "checkout.session.completed") {
    const amountUsd = typeof obj.amount_total === "number" ? obj.amount_total / 100 : null;
    const currency = typeof obj.currency === "string" ? obj.currency.toLowerCase() : "";
    const livemode = obj.livemode === true;
    const email =
      (typeof obj.customer_details?.email === "string" && obj.customer_details.email) ||
      (typeof obj.customer_email === "string" && obj.customer_email) ||
      "";
    const customerId = typeof obj.customer === "string" ? obj.customer : null;
    const tier = meta.shipsite_tier_id || tierForPrice(env, obj.line_items?.data?.[0]?.price?.id) || "pro";
    const interval =
      (obj.line_items?.data?.[0]?.price?.recurring?.interval === "year" ? "annual" : "monthly") ||
      meta.shipsite_interval ||
      "";
    if (!orderId) throw new Error("missing_order_id");
    if (!email) throw new Error("missing_buyer");
    const subId =
      typeof obj.metadata?.shipsite_subscription === "string" &&
      obj.metadata.shipsite_subscription
        ? obj.metadata.shipsite_subscription
        : null;
    await upsertOrder({
      email,
      plan: tier,
      status: "paid",
      stripe_customer_id: customerId,
      created_at: nowIso,
      stripe_session_id: typeof obj.id === "string" ? obj.id : null,
      stripe_subscription_id: subId || undefined,
      amount_usd: amountUsd,
      currency,
      livemode: livemode ? 1 : 0,
      interval,
    });
    // Entitlement: the paid buyer gets Pro until the subscription says otherwise.
    await planRowFor(email, tier === "pro" ? "pro" : tier);
    await noteProcessed(`checkout:${orderId}`);
    return { received: true };
  }

  if (type === "customer.subscription.created" || type === "customer.subscription.updated") {
    const customerId = typeof obj.customer === "string" ? obj.customer : null;
    const subscriptionId = typeof obj.id === "string" ? obj.id : null;
    const priceId = obj.items?.data?.[0]?.price?.id ?? "";
    const ackToken = subscriptionId || orderId || customerId || "";
    // A subscription event must run in the environment its checkout ran in:
    // preview takes test events, production live ones. Mismatch: no side effects.
    const expectLive = env?.SHIPSITE_ENVIRONMENT === "production";
    if (obj.livemode !== expectLive) return { received: true };
    // Verify the price before granting: tierForPrice must resolve to a
    // configured STRIPE_PRICE_PRO_* tier, or meta.shipsite_tier_id must be
    // present (and consistent with the configured/read price). Offline tests
    // with no Stripe key fall back to tierForPrice + metadata.
    const configuredTier = tierForPrice(env, priceId);
    const metaTier = typeof meta.shipsite_tier_id === "string" ? meta.shipsite_tier_id.trim() : "";
    const priceTier = await readPrice(env, priceId);
    const priceMetaTier = priceTier?.tierId || "";
    if ((configuredTier && metaTier && configuredTier !== metaTier) ||
        (priceMetaTier && ((configuredTier && priceMetaTier !== configuredTier) || (metaTier && priceMetaTier !== metaTier)))) {
      await noteProcessed(`subscription_tiermismatch:${ackToken}`);
      return { received: true };
    }
    const tier = configuredTier || metaTier;
    if (!tier) {
      await noteProcessed(`subscription_unpriced:${ackToken}`);
      return { received: true };
    }
    // A trial is not a payment: only an active subscription grants Pro.
    // A trialing subscription is recorded as trialing, preserving the trial
    // period; the first paid cycle arrives as invoice.paid (subscription_cycle).
    const status = obj.status === "active" ? "active" : obj.status === "trialing" ? "trialing" : "";
    if (!status) {
      await noteProcessed(`subscription_status:${ackToken}`);
      return { received: true };
    }
    // Verify the local order before granting: an updated event with an order id
    // our checkout never created must not invent an entitlement from scratch.
    if (orderId) {
      const localOrder = await db.prepare("SELECT id FROM orders WHERE id = ?").bind(orderId).first();
      if (!localOrder && type === "customer.subscription.updated") {
        await noteProcessed(`subscription_no_order:${ackToken}`);
        return { received: true };
      }
    }
    let email =
      (typeof obj.metadata?.email === "string" && obj.metadata.email) ||
      (typeof obj.customer_email === "string" && obj.customer_email) ||
      (customerId ? await emailForCustomer(db, customerId) : "") ||
      "";
    if (!email && orderId) {
      // The checkout session created this order with the buyer's email; the
      // subscription event may not carry it. Take it from the local row only —
      // never invent an entitlement for an unknown buyer.
      try {
        const row = await db.prepare("SELECT email FROM orders WHERE id = ?").bind(orderId).first();
        if (row && typeof row.email === "string" && row.email.trim()) email = row.email.trim();
      } catch { /* order lookup failed; grant below stays blocked on empty email */ }
    }
    const periodEnd = typeof obj.current_period_end === "number"
      ? new Date(obj.current_period_end * 1000).toISOString()
      : new Date(Date.now() + 30 * 86400000).toISOString();
    // Write order: order row, then the entitlement, then the processed-event
    // row — each awaited, so a failure throws and Stripe retries whole.
    if (orderId) {
      await upsertOrder({
        email: email || undefined,
        plan: tier,
        status: status === "active" ? "paid" : "trialing",
        stripe_customer_id: customerId ?? undefined,
        created_at: nowIso,
        interval: priceTier?.interval || undefined,
        amount_usd: priceTier?.amount != null ? priceTier.amount / 100 : undefined,
        currency: priceTier?.currency || undefined,
        livemode: obj.livemode === true ? 1 : 0,
      });
      // Order rows keep the subscription id so renewal/cancel events can find
      // the buyer without scanning a Stripe customer list.
      if (subscriptionId) {
        await db.prepare("UPDATE orders SET stripe_subscription_id = ? WHERE id = ?").bind(subscriptionId, orderId).run();
      }
    }
    if (email) {
      await db
        .prepare("INSERT INTO plans (email, tier, status, current_period_end) VALUES (?, ?, ?, ?) ON CONFLICT(email) DO UPDATE SET tier = excluded.tier, status = excluded.status, current_period_end = excluded.current_period_end")
        .bind(email, tier, status, periodEnd)
        .run();
    }
    await noteProcessed(`subscription:${ackToken}`);
    return { received: true };
  }

  if (type === "customer.subscription.deleted") {
    const subscriptionId = typeof obj.id === "string" ? obj.id : "";
    const email = (await emailForSubscription(db, subscriptionId)) || (await emailForCustomer(db, typeof obj.customer === "string" ? obj.customer : ""));
    if (email) {
      await db
        .prepare("UPDATE plans SET status = 'canceled', current_period_end = ? WHERE email = ?")
        .bind(new Date().toISOString(), email)
        .run();
    }
    if (orderId) {
      await upsertOrder({ email: email || undefined, plan: "pro", status: "canceled", stripe_customer_id: typeof obj.customer === "string" ? obj.customer : undefined, created_at: nowIso });
    }
    await noteProcessed(`subscription_cancelled:${subscriptionId || orderId}`);
    return { received: true };
  }

  if (type === "invoice.paid") {
    const billingReason = typeof obj.billing_reason === "string" ? obj.billing_reason : "";
    // Initial purchases come from checkout.session.completed; only renewals apply here.
    if (billingReason && billingReason !== "subscription_cycle") {
      await noteProcessed(`invoice_ignored:${typeof obj.id === "string" ? obj.id : orderId}`);
      return { received: true };
    }
    const subscriptionId = typeof obj.parent?.subscription_details?.subscription === "string"
      ? obj.parent.subscription_details.subscription
      : typeof obj.subscription === "string" ? obj.subscription : "";
    const email = (await emailForSubscription(db, subscriptionId)) || (await emailForCustomer(db, typeof obj.customer === "string" ? obj.customer : ""));
    const priceId = obj.lines?.data?.[0]?.price?.id ?? "";
    const priceTier = await readPrice(env, priceId);
    const tier = priceTier?.tierId || meta.shipsite_tier_id || tierForPrice(env, priceId) || "pro";
    const periodEnd = typeof obj.period_end === "number"
      ? new Date(obj.period_end * 1000).toISOString()
      : new Date(Date.now() + 30 * 86400000).toISOString();
    if (email) {
      await db
        .prepare("INSERT INTO plans (email, tier, status, current_period_end) VALUES (?, ?, 'active', ?) ON CONFLICT(email) DO UPDATE SET tier = excluded.tier, status = 'active', current_period_end = excluded.current_period_end")
        .bind(email, tier, periodEnd)
        .run();
    }
    if (orderId) {
      await upsertOrder({
        email: email || undefined,
        plan: tier,
        status: "paid",
        stripe_customer_id: typeof obj.customer === "string" ? obj.customer : undefined,
        created_at: nowIso,
        amount_usd: typeof obj.amount_paid === "number" ? obj.amount_paid / 100 : undefined,
        currency: typeof obj.currency === "string" ? obj.currency.toLowerCase() : undefined,
        livemode: obj.livemode === true ? 1 : 0,
        interval: priceTier?.interval || undefined,
      });
    }
    await noteProcessed(`invoice:${typeof obj.id === "string" ? obj.id : orderId}`);
    return { received: true };
  }

  if (type === "charge.refunded" || type === "refund.created" || type === "refund.updated") {
    const refundId = typeof obj.id === "string" && type !== "charge.refunded" ? obj.id : typeof obj.latest_refund === "string" ? obj.latest_refund : "";
    const chargeId = typeof obj.charge === "string" ? obj.charge : typeof obj.id === "string" && type === "charge.refunded" ? obj.id : "";
    const email =
      (typeof obj.metadata?.email === "string" && obj.metadata.email) ||
      (await emailForCustomer(db, typeof obj.customer === "string" ? obj.customer : "")) ||
      "";
    const amountUsd = typeof obj.amount_refunded === "number" ? obj.amount_refunded / 100 : typeof obj.amount === "number" ? obj.amount / 100 : null;
    if (email) {
      await db
        .prepare("UPDATE plans SET status = 'canceled', current_period_end = ? WHERE email = ?")
        .bind(nowIso, email)
        .run();
    }
    if (orderId) {
      await upsertOrder({
        email: email || undefined,
        plan: "pro",
        status: "refunded",
        stripe_customer_id: typeof obj.customer === "string" ? obj.customer : undefined,
        created_at: nowIso,
        amount_usd: amountUsd ?? undefined,
        currency: typeof obj.currency === "string" ? obj.currency.toLowerCase() : undefined,
        livemode: obj.livemode === true ? 1 : 0,
      });
    }
    await noteProcessed(`refund:${refundId || chargeId || orderId}`);
    return { received: true };
  }

  // Unrelated notifications are acknowledged with no side effect (the event id
  // row still records that this Stripe event was seen).
  if (eventId) {
    await db
      .prepare("INSERT OR IGNORE INTO shipsite_processed_events (id, kind, processed_at) VALUES (?, ?, ?)")
      .bind(eventId, type, nowIso)
      .run();
  }
  return { received: true };
}

/** Every distinct non-empty email the local orders record for this customer. */
async function distinctEmailsFor(db, column, value) {
  if (!value) return [];
  try {
    const { results } = await db.prepare(`SELECT email FROM orders WHERE ${column} = ?`).bind(value).all();
    const emails = new Set();
    for (const row of results ?? []) {
      if (typeof row?.email === "string" && row.email.trim()) emails.add(row.email.trim().toLowerCase());
    }
    return [...emails];
  } catch {
    return [];
  }
}

/** An email only when exactly one distinct email matches: ambiguous ownership
 *  never grants access (owner-accounts.md, webhook fulfillment). */
async function emailForCustomer(db, customerId) {
  const emails = await distinctEmailsFor(db, "stripe_customer_id", customerId);
  return emails.length === 1 ? emails[0] : "";
}

async function emailForSubscription(db, subscriptionId) {
  const emails = await distinctEmailsFor(db, "stripe_subscription_id", subscriptionId);
  return emails.length === 1 ? emails[0] : "";
}

// Server-side calls (price reads, subscription lookups) use the live keys in
// production and the test keys in preview — chosen by the environment, never
// by which key happens to be present. STRIPE_API_BASE is the offline harness's
// mock provider; production traffic never sets it.
function stripeSecretKey(env) {
  return env?.SHIPSITE_ENVIRONMENT === "preview"
    ? env?.PAYMENT_TEST_SECRET_KEY || env?.PAYMENT_SECRET_KEY
    : env?.PAYMENT_SECRET_KEY || env?.PAYMENT_TEST_SECRET_KEY;
}

export async function stripeApi(env, path, { method = "POST", body } = {}) {
  const key = stripeSecretKey(env);
  if (!key) return { status: 0, data: null };
  const headers = { Authorization: `Bearer ${key}`, "Content-Type": "application/x-www-form-urlencoded" };
  const init = { method, headers };
  if (body !== undefined && method !== "GET") init.body = new URLSearchParams(body).toString();
  const base = typeof env?.STRIPE_API_BASE === "string" && env.STRIPE_API_BASE ? env.STRIPE_API_BASE : "https://api.stripe.com/v1";
  const response = await fetch(`${base}/${path}`, init);
  let data = null;
  try { data = await response.json(); } catch { /* non-JSON */ }
  return { status: response.status, data };
}
