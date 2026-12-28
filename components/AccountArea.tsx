"use client";

// The header's account area (Shipsite's starter; the site's engineer owns the file once it is in the tree).
// Owner, 2026-12-04 (bpmfinderonline.com): "Sign-in usually sits at the top right, isn't it? I signed in successfully
// and nothing changed." Render <AccountArea /> at the header's right end, after the nav links, and
// <AccountArea layout="list" /> in the phone menu. Its look is the site's: the CSS variables its globals.css defines
// (--accent, --on-accent, --surface, --text, --text-muted, --line, --radius, --radius-control); every word is a prop.
//
//   - Signed out: one "Sign in" control (data-shipsite-google-login) from GET /api/auth/config: ready, a link to
//     /api/auth/google/start?returnTo=<this page>. A failed config read can be retried without leaving the page.
//   - Signed in: the avatar (the Google picture, else the initial) and the name or the email before the @
//     (data-shipsite-account), opening a menu: the plan, Manage subscription (/api/pay/portal) for a subscriber or
//     Upgrade (/pricing/) on the free plan, and Sign out (POST /api/auth/logout with X-Requested-With: fetch,
//     data-shipsite-sign-out — a button that fetches, never a bare link to the API).
//   - The state is read from GET /api/auth/me on every page load and on pageshow (a page restored by Back), so the page
//     the Google sign-in returns to shows the account at once, with no manual refresh. /api/auth/me is asked only
//     while the readable shipsite_session_hint cookie says a session is stored: a signed-out visit logs no 401.
//
// The Worker's side (read_plan("owner-accounts.md"), sign-in): GET /api/auth/me answers
// {"signedIn": true, "user": {"email", "name", "picture"}, "plan": "<tier id>"|"free", "subscription": true|false}
// for a session, 401 without one; POST /api/auth/logout ends it and clears both cookies — and answers 303 to the
// home page when the request is a browser navigation (a form post or link, an Accept for text/html, no fetch
// marker), so signing out never leaves a raw {"ok":true} page on screen; a fetch keeps the JSON answer.

import { useCallback, useEffect, useId, useRef, useState, useSyncExternalStore, type CSSProperties } from "react";

export type AccountUser = { email: string; name: string | null; picture: string | null };
export type Account =
  | { status: "loading" }
  | { status: "signed-out"; signInReady: boolean; options?: Options; configUnavailable?: true }
  | { status: "signed-in"; user: AccountUser; plan: string; subscription: boolean };

const HINT_COOKIE = "shipsite_session_hint";

let current: Account = { status: "loading" };
let pending: Promise<void> | null = null;
const listeners = new Set<() => void>();
const publish = (next: Account) => { current = next; listeners.forEach((listener) => listener()); };

function hasSessionHint(): boolean {
  return typeof document !== "undefined" && document.cookie.split(";").some((part) => part.trim().startsWith(`${HINT_COOKIE}=`));
}

function clearSessionHint(): void {
  try { document.cookie = `${HINT_COOKIE}=; Path=/; Max-Age=0; SameSite=Lax`; } catch { /* no cookie access */ }
}

/** The signed-in user in an account answer, whatever its envelope ({data: …}, signedIn or authenticated). */
export function accountOf(body: unknown): { user: AccountUser; plan: string; subscription: boolean } | null {
  const outer = body && typeof body === "object" ? body as Record<string, unknown> : null;
  const data = outer && outer.data && typeof outer.data === "object" ? outer.data as Record<string, unknown> : outer;
  if (!data || data.signedIn === false || data.authenticated === false) return null;
  const raw = data.user && typeof data.user === "object" ? data.user as Record<string, unknown> : null;
  const email = String(raw?.email ?? data.email ?? "").trim();
  if (!email && !raw?.name) return null;
  const plan = String(data.plan ?? raw?.plan ?? "free").trim() || "free";
  return {
    user: { email, name: raw?.name ? String(raw.name) : null, picture: typeof raw?.picture === "string" && /^https:\/\//.test(raw.picture) ? raw.picture : null },
    plan,
    subscription: data.subscription === true || (data.subscription === undefined && plan !== "free"),
  };
}

function signedOutOptions(): Promise<Account> {
  const unavailable: Account = { status: "signed-out", signInReady: false, configUnavailable: true };
  return fetch("/api/auth/config", { credentials: "same-origin", headers: { accept: "application/json" }, cache: "no-store" })
    .then((response) => response.ok ? response.json() : null).then((body): Account => {
      const signInReady = body?.sign_in_ready === true;
      const email = body?.email_link_ready === true;
      if (!email && typeof body?.sign_in_ready !== "boolean") return unavailable;
      const google = signInReady && typeof body?.one_tap_client_id === "string" && /^[\w-]+\.apps\.googleusercontent\.com$/.test(body.one_tap_client_id)
        ? body.one_tap_client_id : undefined;
      return {status:"signed-out", signInReady, ...(email || google ? {options:{email,google}} : {})};
    }).catch(() => unavailable);
}

async function readAccount(): Promise<void> {
  const readiness = signedOutOptions();
  if (hasSessionHint()) {
    try {
      const response = await fetch("/api/auth/me", { credentials: "same-origin", headers: { accept: "application/json" }, cache: "no-store" });
      const signedIn = response.ok ? accountOf(await response.json().catch(() => null)) : null;
      if (signedIn) { publish({ status: "signed-in", ...signedIn }); return; }
      if (response.status === 401) clearSessionHint();
    } catch { /* read as signed out */ }
  }
  publish(await readiness);
}

/** The account as last read (loading until the first read ends). */
export function accountNow(): Account {
  return current;
}

/** Reads the account again (after a sign-in or sign-out elsewhere on the page). */
export function refreshAccount(): Promise<void> {
  pending ??= readAccount().finally(() => { pending = null; });
  return pending;
}

/** Ends the session: the Worker clears its cookies, the header shows Sign in again at once. The fetch marker keeps the JSON answer — this is a button that fetches, never a bare link to the API. */
export async function signOut(): Promise<void> {
  await fetch("/api/auth/logout", { method: "POST", credentials: "same-origin", headers: { "x-requested-with": "fetch" } }).then((response) => response.body?.cancel()).catch(() => undefined);
  clearSessionHint();
  publish(await signedOutOptions());
}

/** The visitor's account, read once per page load and shared by every caller (the header, the phone menu, a paywall). */
export function useAccount(): Account {
  const account = useSyncExternalStore(
    (listener) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
    () => current,
    () => ({ status: "loading" }) as Account,
  );
  useEffect(() => {
    if (current.status === "loading") void refreshAccount();
    const restored = (event: PageTransitionEvent) => { if (event.persisted) void refreshAccount(); };
    window.addEventListener("pageshow", restored);
    return () => window.removeEventListener("pageshow", restored);
  }, []);
  return account;
}

export type AccountAreaLabels = {
  google: string; email: string; emailLink: string; sent: string; retry: string; close: string;
  signIn: string;
  retrySignIn?: string;
  comingSoon: string;
  signOut: string;
  manage: string;
  upgrade: string;
  /** The menu button's accessible name, e.g. "Account". */
  account: string;
  /** The plan line, e.g. (plan) => `Plan: ${plan}`; the plan id is mapped to its name by planName. */
  plan: (planName: string) => string;
};

const ENGLISH: AccountAreaLabels = {
  google:"Continue with Google", email:"Email", emailLink:"Send sign-in link", sent:"Check your inbox for a sign-in link.", retry:"Could not send the link. Try again.", close:"Close",
  signIn: "Sign in", retrySignIn: "Retry sign-in", comingSoon: "Sign-in coming soon", signOut: "Sign out", manage: "Manage subscription", upgrade: "Upgrade",
  account: "Account", plan: (name) => `Plan: ${name}`,
};

export type AccountAreaProps = {
  /** "menu" (the header: a button opening a small menu) or "list" (the phone menu: every item in a column). */
  layout?: "menu" | "list";
  labels?: Partial<AccountAreaLabels>;
  /** The plan's name for its id (the pricing contract's tier names); "free" → "Free" when absent. */
  planName?: (planId: string) => string;
  pricingHref?: string;
  portalHref?: string;
  className?: string;
};

const look: Record<string, CSSProperties> = {
  area: { position: "relative", display: "inline-flex", alignItems: "center", marginInlineStart: "auto" },
  list: { display: "grid", gap: "8px", width: "100%" },
  signIn: { display: "inline-flex", alignItems: "center", minHeight: "40px", padding: "8px 16px", border: "1px solid var(--accent, currentColor)", borderRadius: "var(--radius-control, 10px)", background: "var(--accent, transparent)", color: "var(--on-accent, inherit)", font: "inherit", fontWeight: 600, textDecoration: "none", whiteSpace: "nowrap", cursor: "pointer" },
  disabled: { opacity: 0.6, cursor: "not-allowed" },
  trigger: { display: "inline-flex", alignItems: "center", gap: "8px", minHeight: "40px", padding: "4px 10px 4px 4px", border: "1px solid var(--line, rgba(127, 127, 127, 0.35))", borderRadius: "999px", background: "transparent", color: "var(--text, inherit)", font: "inherit", cursor: "pointer", maxWidth: "220px" },
  avatar: { flex: "0 0 auto", display: "inline-grid", placeItems: "center", width: "32px", height: "32px", borderRadius: "999px", overflow: "hidden", background: "var(--accent, CanvasText)", color: "var(--on-accent, Canvas)", fontWeight: 700, fontSize: "0.875rem" },
  name: { overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" },
  menu: { position: "absolute", insetInlineEnd: 0, top: "calc(100% + 8px)", zIndex: 50, display: "grid", gap: "2px", minWidth: "220px", padding: "8px", background: "var(--surface, Canvas)", color: "var(--text, CanvasText)", border: "1px solid var(--line, rgba(127, 127, 127, 0.35))", borderRadius: "var(--radius, 12px)", boxShadow: "0 12px 32px rgba(0, 0, 0, 0.16)" },
  meta: { margin: 0, padding: "6px 10px", fontSize: "0.875rem", color: "var(--text-muted, inherit)", overflowWrap: "anywhere" },
  item: { display: "block", width: "100%", padding: "10px", border: "none", borderRadius: "var(--radius-control, 8px)", background: "transparent", color: "var(--text, inherit)", font: "inherit", textAlign: "start", textDecoration: "none", cursor: "pointer" },
};

/** The name a signed-in visitor is shown by: their name, else their email before the @. */
export function displayName(user: AccountUser): string {
  return (user.name?.trim() || user.email.split("@")[0] || user.email).slice(0, 40);
}

function Avatar({ user }: { user: AccountUser }) {
  const [broken, setBroken] = useState(false);
  return (
    <span aria-hidden="true" style={look.avatar}>
      {user.picture && !broken
        ? <img src={user.picture} alt="" width={32} height={32} referrerPolicy="no-referrer" onError={() => setBroken(true)} style={{ width: "100%", height: "100%", objectFit: "cover" }} />
        : displayName(user).charAt(0).toUpperCase()}
    </span>
  );
}

function loginStarted() { window.dispatchEvent(new Event("shipsite:login-start")); }

type Options = { email?: boolean; google?: string };
type Identity = {
  initialize(config: { client_id: string; nonce: string; auto_select: false; callback: (data: {credential?:string}) => void }): void;
  prompt(): void;
  cancel(): void;
};

function ContinueHere({ here, options, googleReady, words }: {
  here: string; options: Options; googleReady: boolean; words: AccountAreaLabels;
}) {
  const modal = useRef<HTMLDialogElement>(null);
  const [visible, show] = useState(false);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const emailRequest = useRef<AbortController | null>(null);
  useEffect(() => () => emailRequest.current?.abort(), []);
  const title = useId();
  useEffect(() => {
    if (!visible || !options.google || !googleReady) return;
    const client = options.google;
    const controller = new AbortController();
    let sdk: Identity | undefined;
    const google = () => (window as Window & {google?:{accounts?:{id?:Identity}}}).google?.accounts?.id;
    async function start() {
      const reply = await fetch("/api/auth/one-tap/nonce", { method:"POST", cache:"no-store", redirect:"error",
        headers:{"x-requested-with":"fetch"}, signal:controller.signal });
      if (!reply.ok) return;
      const {nonce} = await reply.json();
      if (typeof nonce !== "string" || !/^[A-Za-z0-9_-]{24,256}$/.test(nonce) || controller.signal.aborted) return;
      if (!google()) await new Promise<void>((resolve,reject) => {
        const script = document.createElement("script");
        script.src = "https://accounts.google.com/gsi/client";
        script.onload = () => resolve();
        script.onerror = reject;
        document.head.appendChild(script);
      });
      if (controller.signal.aborted) return;
      sdk = google();
      sdk?.initialize({client_id:client,nonce,auto_select:false,callback: async ({credential}) => {
        if (!credential || controller.signal.aborted) return;
        try {
          loginStarted();
          const res = await fetch("/api/auth/one-tap", {method:"POST", redirect:"error", signal:controller.signal,
            headers:{"content-type":"application/json","x-requested-with":"fetch"},body:JSON.stringify({credential})});
          if (!res.ok || controller.signal.aborted) return;
          await refreshAccount();
          if (accountNow().status === "signed-in") modal.current?.close();
        } catch { /* Keep the ordinary login choices available. */ }
      }});
      sdk?.prompt();
    }
    void start().catch(() => undefined);
    return () => { controller.abort(); sdk?.cancel(); };
  }, [visible, options.google, googleReady]);
  return <>
    <button type="button" style={look.signIn} onClick={() => { modal.current?.show(); modal.current?.querySelector<HTMLElement>("a,input")?.focus({preventScroll:true}); show(true); }}>{words.signIn}</button>
    <dialog ref={modal} aria-labelledby={title} onKeyDown={event=>{if(event.key==="Escape")modal.current?.close();}} onClose={() => {emailRequest.current?.abort(); emailRequest.current=null; setBusy(false); show(false); setMessage("");}}
      style={{position:"fixed",inset:0,margin:"auto",zIndex:1000,boxShadow:"0 8px 48px #0003",width:"min(23rem,90vw)",padding:"1.4rem",boxSizing:"border-box",border:0,borderRadius:18}}>
      <div style={{display:"grid",gap:16}}>
        <div style={{display:"flex",alignItems:"center",justifyContent:"space-between"}}>
          <strong id={title}>{words.signIn}</strong>
          <button type="button" aria-label={words.close} style={{border:0,borderRadius:"50%",width:36,height:36,background:"#f1f4f6",color:"#223344",fontSize:22,cursor:"pointer"}} onClick={() => modal.current?.close()}>&times;</button>
        </div>
        {googleReady && <a href={`/api/auth/google/start?returnTo=${encodeURIComponent(here)}`} data-shipsite-google-login="true" onClick={loginStarted}
          style={{...look.signIn,justifyContent:"center"}}>{words.google}</a>}
        {options.email && <form style={{display:"grid",gap:10}} onSubmit={async e=>{
          e.preventDefault();
          if (busy) return;
          const form=e.currentTarget;
          loginStarted();
          const pending = new AbortController();
          emailRequest.current=pending;
          setBusy(true);
          try {
            const res=await fetch("/api/auth/email/start",{signal:pending.signal,method:"POST",redirect:"error",
              headers:{"content-type":"application/json","x-requested-with":"fetch"},
              body:JSON.stringify({email:new FormData(form).get("email"),returnTo:here})});
            if (!res.ok || (await res.json()).sent !== true) throw Error();
            if (pending.signal.aborted) return;
            form.reset();
            setMessage(words.sent);
          } catch {if (!pending.signal.aborted) setMessage(words.retry);} finally {if (!pending.signal.aborted) setBusy(false);}
        }}>
          <label style={{display:"grid",gap:6}}>{words.email}
            <input required type="email" name="email" autoComplete="email" maxLength={254} style={{minWidth:0,padding:10,font:"inherit"}}/>
          </label>
          <button type="submit" disabled={busy} style={{...look.signIn,justifyContent:"center"}}>{words.emailLink}</button>
          <span role="status">{message}</span>
        </form>}
      </div>
    </dialog>
  </>;
}

/** The header's account area: Sign in, then the avatar and the account menu, from the visitor's account. */
export function AccountArea(props: AccountAreaProps) {
  return <AccountAreaView {...props} account={useAccount()} />;
}

/** The account area for a given account (what AccountArea renders; a page that already holds the account may use it). */
export function AccountAreaView({ account, layout = "menu", labels, planName, pricingHref = "/pricing/", portalHref = "/api/pay/portal", className }: AccountAreaProps & { account: Account }) {
  const words = { ...ENGLISH, ...labels };
  const [open, setOpen] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const [here, setHere] = useState("/");
  const menuId = useId();
  const root = useRef<HTMLDivElement | null>(null);
  useEffect(() => { setHere(`${window.location.pathname}${window.location.search}`); }, []);
  useEffect(() => {
    if (!open) return;
    const away = (event: MouseEvent) => { if (!root.current?.contains(event.target as Node)) setOpen(false); };
    const escape = (event: KeyboardEvent) => { if (event.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", away);
    document.addEventListener("keydown", escape);
    return () => { document.removeEventListener("mousedown", away); document.removeEventListener("keydown", escape); };
  }, [open]);
  const leave = useCallback(() => { setOpen(false); void signOut(); }, []);

  if (account.status !== "signed-in") {
    const ready = account.status === "signed-out" && account.signInReady;
    return (
      <div ref={root} className={className} data-shipsite-account="signed-out" style={layout === "list" ? look.list : look.area}>
        {account.status === "signed-out" && account.configUnavailable ? (
          <button type="button" data-shipsite-retry-config="true" style={look.signIn}
            disabled={retrying} aria-busy={retrying} onClick={async () => {
              setRetrying(true);
              try { await refreshAccount(); } finally { setRetrying(false); }
            }}>{words.retrySignIn}</button>
        ) : ready ? (
          // Sign-in is ready: a direct, always visible anchor (the header and the phone menu alike),
          // regardless of options — /api/auth/google/start works via the unified broker; the one-tap
          // client id is only needed inside the ContinueHere modal, which keeps its own options guard.
          <a href={`/api/auth/google/start?returnTo=${encodeURIComponent(here)}`} data-shipsite-google-login="true" onClick={loginStarted} style={look.signIn}>{words.signIn}</a>
        ) : account.status === "signed-out" && account.options ? <ContinueHere here={here} options={account.options} googleReady={ready} words={words}/> : <button type="button" disabled data-shipsite-google-login="true" onClick={loginStarted} style={{ ...look.signIn, ...look.disabled }}>{account.status === "loading" ? words.signIn : words.comingSoon}</button>}
      </div>
    );
  }

  const { user, plan, subscription } = account;
  const shownPlan = planName?.(plan) ?? (plan === "free" ? "Free" : plan.charAt(0).toUpperCase() + plan.slice(1));
  const items = (
    <>
      <p style={look.meta}>{user.email}<br />{words.plan(shownPlan)}</p>
      {subscription
        ? <a href={portalHref} data-shipsite-billing-portal="true" style={look.item}>{words.manage}</a>
        : plan === "free" ? <a href={pricingHref} style={look.item}>{words.upgrade}</a> : null}
      <button type="button" data-shipsite-sign-out="true" onClick={leave} style={look.item}>{words.signOut}</button>
    </>
  );
  if (layout === "list") {
    return (
      <div ref={root} className={className} data-shipsite-account="signed-in" style={look.list}>
        <span style={{ display: "inline-flex", alignItems: "center", gap: "8px" }}><Avatar user={user} /><span style={look.name}>{displayName(user)}</span></span>
        {items}
      </div>
    );
  }
  return (
    <div ref={root} className={className} data-shipsite-account="signed-in" style={look.area}>
      <button type="button" aria-expanded={open} aria-controls={menuId} aria-label={`${words.account}: ${displayName(user)}`} onClick={() => setOpen((was) => !was)} style={look.trigger}>
        <Avatar user={user} />
        <span style={look.name}>{displayName(user)}</span>
      </button>
      {open ? <div id={menuId} style={look.menu}>{items}</div> : null}
    </div>
  );
}
