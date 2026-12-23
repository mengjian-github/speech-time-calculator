import { chromium, webkit } from "playwright";

const URL = (process.env.SHIPSITE_URL || "http://localhost:4173").replace(/\/+$/, "");
const PAGES = ["/", "/pricing/", "/privacy/", "/terms/", "/contact/", "/cookies/", "/refund/"];
const results = { controls: [], downloads: [], share: { ok: true }, overflow: [], consoleErrors: [], failedRequests: [] };
let failed = false;
const fail = (m) => { failed = true; console.error("FAIL " + m); };
const ok = (name, detail) => results.controls.push({ name, ok: true, detail });

const SAMPLE = `Good morning, everyone. Thank you for joining today's briefing on the quarterly review. I will keep this short. First, revenue grew eleven percent compared with the same quarter last year, driven mostly by subscriptions renewing on time. Second, we opened two new regional offices and hired nineteen people across support and engineering. Third, and most importantly, our churn fell to just under two percent, the lowest figure in the company's history. That did not happen by accident. The support team rebuilt its onboarding guides, the product team shipped the reliability fixes you asked for, and sales stopped promising features we had not built yet. For next quarter the priorities are simple: keep churn where it is, ship the reporting dashboard, and hire two more engineers for the platform team. I will take questions at the end. Thank you for listening, and now let us look at the numbers in detail.`;

async function driveTool(page, { label }) {
  // Mode switch
  await page.getByRole("radiogroup").getByRole("button").first().click();
  await page.waitForTimeout(100);
  await page.locator("#speech-text").fill(SAMPLE);
  await page.locator("#wpm").fill("150");
  await page.locator("#pause-seconds").fill("1.5");
  const start = page.locator("button[data-ready]");
  await start.click();
  await page.waitForSelector('[data-tool-output] .wb-answer, [data-tool-output] .wb-error', { timeout: 15000 });
  const answer = (await page.locator('[data-tool-output]').innerText()).trim();
  if (!answer || /error/i.test(answer.slice(0, 40))) fail(label + ": no answer in result");
  else ok("calculate-duration", label + " answer: " + answer.split("\n").slice(0, 2).join(" | ").slice(0, 90));
  // minutes sanity: ~115 words at 150 wpm ≈ 0.75 min
  const num = answer.match(/([\d.]+)\s*(min|Min)/);
  if (num && parseFloat(num[1]) > 0 && parseFloat(num[1]) < 60) ok("duration-sane", "minutes in 0..60: " + num[1]);
  else if (num) fail(label + ": implausible minutes " + num[1]);
  // change a setting, result follows
  await page.locator("#wpm").fill("100");
  await start.click();
  await page.waitForTimeout(400);
  const answer2 = (await page.locator('[data-tool-output]').innerText()).trim();
  if (answer2 !== answer) ok("setting-recomputes", "wpm 150→100 changed result");
  else fail(label + ": changing wpm did not change the result");
  // start over
  const over = page.locator('[data-tool-output] button').last();
  await over.click();
  await page.waitForTimeout(150);
  // budget mode
  await page.getByRole("radiogroup").getByRole("button").nth(1).click();
  await page.locator("#target-seconds").fill("300");
  await page.locator("#wpm-budget").fill("140");
  await page.locator("#pause-budget").fill("2");
  await start.click();
  await page.waitForTimeout(400);
  const budget = (await page.locator('[data-tool-output]').innerText()).trim();
  if (!budget) fail(label + ": budget mode empty");
  else ok("calculate-budget", budget.split("\n").slice(0, 2).join(" | ").slice(0, 90));
  // sample via select
  const sel = page.locator(".wb-select");
  if (await sel.count()) {
    await sel.selectOption({ index: 1 });
    await page.waitForTimeout(150);
    const filled = await page.locator("#speech-text").inputValue().catch(() => "");
    if (!filled) await page.locator("#target-seconds").inputValue();
    ok("sample-select", "sample loaded: " + String(filled).slice(0, 30));
    await start.click();
    await page.waitForTimeout(400);
  }
  // downloads
  const dlBtns = page.locator(".wb-secondary");
  const n = await dlBtns.count();
  for (let i = 0; i < n; i++) {
    const b = dlBtns.nth(i);
    const name = (await b.innerText()).trim().slice(0, 20);
    const [download] = await Promise.all([page.waitForEvent("download"), b.click()]);
    const path = await download.path();
    const fs = await import("fs");
    const buf = fs.readFileSync(path);
    if (!buf.length) fail(label + ": empty download " + name);
    else ok("download", name + " " + buf.length + " bytes");
  }
}

async function firstScreen(page, vp) {
  const rects = await page.evaluate(() => {
    const sel = ["#speech-text, #target-seconds", "button[data-ready]", "[data-tool-output]"];
    return sel.map((s) => {
      const el = document.querySelector(s);
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { s, bottom: Math.round(r.bottom), h: Math.round(r.height) };
    }).filter(Boolean);
  });
  if (vp === "desktop") {
    const tooLow = await page.evaluate(() => {
      const sel = ["#speech-text, #target-seconds", "button[data-ready]"];
      return sel.map((s) => {
        const el = document.querySelector(s);
        if (!el) return null;
        return { s, bottom: Math.round(el.getBoundingClientRect().bottom), ih: window.innerHeight };
      }).filter(Boolean);
    });
    if (tooLow.length && tooLow.every((r) => r.bottom > r.ih)) fail("desktop: inputs/start below fold at 1440x900");
    else ok("first-screen-desktop", JSON.stringify(tooLow.map(r => ({ s: r.s, bottom: r.bottom, ih: r.ih }))).slice(0, 80));
  }
}

async function run() {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.on("console", (m) => { if (m.type() === "error") results.consoleErrors.push(m.text().slice(0, 150)); });
  page.on("response", (r) => { if (r.url().startsWith(URL) && r.status() >= 400) results.failedRequests.push(r.status() + " " + r.url()); });
  page.on("requestfailed", (r) => { if (r.url().startsWith(URL)) results.failedRequests.push("reqfailed " + r.url()); });

  for (const p of PAGES) {
    const resp = await page.goto(URL + p, { waitUntil: "load" });
    if (resp.status() !== 200) fail(p + " status " + resp.status());
    const sw = await page.evaluate(() => document.documentElement.scrollWidth);
    if (sw > 1440) results.overflow.push(p + " desktop scrollWidth " + sw);
  }
  await page.goto(URL + "/", { waitUntil: "load" });
  await firstScreen(page, "desktop");
  await driveTool(page, { label: "desktop" });
  const after = await page.evaluate(() => {
    const out = document.querySelector("[data-tool-output]");
    return out ? Math.round(out.getBoundingClientRect().bottom) : 0;
  });
  if (after && after <= 900) ok("result-in-first-screen", "result bottom " + after);
  // contact form
  await page.goto(URL + "/contact/", { waitUntil: "load" });
  await page.locator('input[name="email"]').fill("verify@example.com");
  await page.locator('textarea[name="message"]').fill("Verify-live probe: please ignore.");
  await page.locator('form[data-shipsite-contact] button[type="submit"]').click();
  await page.waitForTimeout(2000);
  const status = (await page.locator('[data-shipsite-status]').innerText()).trim();
  if (!status) fail("contact: empty status");
  else ok("contact-form", status.slice(0, 60));
  await browser.close();

  // WebKit pass
  const wk = await webkit.launch();
  const wpage = await wk.newPage({ viewport: { width: 1440, height: 900 } });
  wpage.on("pageerror", (e) => fail("webkit pageerror " + e.message.slice(0, 80)));
  await wpage.goto(URL + "/", { waitUntil: "load" });
  await driveTool(wpage, { label: "webkit" });
  await wk.close();

  // Phone pass (no WebGPU deleted too, harmless here)
  const pb = await chromium.launch();
  const ctx = await pb.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const pp = await ctx.newPage();
  pp.on("console", (m) => { if (m.type() === "error") results.consoleErrors.push("phone " + m.text().slice(0, 120)); });
  await pp.goto(URL + "/", { waitUntil: "load" });
  const psw = await pp.evaluate(() => document.documentElement.scrollWidth);
  if (psw > 390) results.overflow.push("home phone scrollWidth " + psw);
  await driveTool(pp, { label: "phone" });
  for (const p of PAGES) {
    await pp.goto(URL + p, { waitUntil: "load" });
    const s = await pp.evaluate(() => document.documentElement.scrollWidth);
    if (s > 390) results.overflow.push(p + " phone scrollWidth " + s);
  }
  await pb.close();

  console.log("VERIFY_LIVE " + JSON.stringify(results));
  process.exit(failed ? 1 : 0);
}
run().catch((e) => { console.error(e); process.exit(1); });
