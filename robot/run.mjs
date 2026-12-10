// Crew order robot. Its own Chrome profile (~/.crew-robot/chrome-profile), separate from the owner's Chrome and Aside;
// opened only while a job runs and closed after (no memory used in between). Only supplier sites may load.
// Its window opens behind whatever the owner is doing and never takes the keyboard (see browser()).
// It makes the supplier cart equal the order; it presses the supplier's order button only when the owner turned
// auto-order on for that supplier in Crew and the script has a place() step.
//   node run.mjs signin                 log in to every supplier site with the logins saved in Crew
//   node run.mjs login                  open the supplier sites in a window to log in by hand
//   node run.mjs                        work loop: ask Crew for queued website orders every 30 s
//   node run.mjs trial [site] / untrial [site]   put / take one test item (one site, or all three)
//   node run.mjs try <site> CODE=QTY..  fill a cart without Crew (test)
//   node run.mjs look <url>             save that page's HTML + screenshot to out/ (to write scripts)
import { chromium } from "playwright-core";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";
import { SITES } from "./sites/index.mjs";
import { syncCart, pressOrder } from "./sites/common.mjs";
import { compareCart } from "./sites/check.mjs";
import { whyOf, nextStep, itemDiffs } from "./sites/why.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const out = path.join(here, "out");
fs.mkdirSync(out, { recursive: true });
// .env next to this file: CREW_URL=..., ORDER_ROBOT_TOKEN=...
for (const line of (fs.existsSync(path.join(here, ".env")) ? fs.readFileSync(path.join(here, ".env"), "utf8") : "").split("\n")) {
  const m = line.match(/^\s*([A-Z_]+)\s*=\s*(.*)\s*$/); if (m && !process.env[m[1]]) process.env[m[1]] = m[2];
}
const CREW = process.env.CREW_URL ?? "https://storemanager-production-103d.up.railway.app";
const TOKEN = process.env.ORDER_ROBOT_TOKEN ?? "";
const log = (...a) => console.log(new Date().toLocaleTimeString("en-AU"), ...a);
/** Seconds since a job was taken, per step, so the log of a real order shows where the time goes. */
const stopwatch = () => { const t0 = Date.now(); return (...a) => log(`  +${((Date.now() - t0) / 1000).toFixed(1)}s`, ...a); };

const ALLOWED = Object.values(SITES).flatMap(s => s.hosts);
const allowed = url => { try { const h = new URL(url).hostname.replace(/^www\./, ""); return ALLOWED.some(a => h === a || h.endsWith(`.${a}`)); } catch { return false; } };

// A real Chrome window (Nippon refuses windowless Chrome with 403), but opened BEHIND the owner's work: macOS starts it in the
// background with no window, and every window/tab is then made in the background, so it never comes to the front or takes the keyboard
// (measured 3 Dec 2026: the app in front did not change once). front: true is the old way — a window that comes forward — only for
// the owner logging in by hand ("node run.mjs login"), or with ROBOT_FRONT=1 if the quiet way ever fails.
const PROFILE = path.join(os.homedir(), ".crew-robot", "chrome-profile");
async function browser({ front = process.env.ROBOT_FRONT === "1", guard = true, site = null } = {}) {
  // a site whose certificate has run out (see sites/pearl.mjs): that one certificate only, in a browser opened for that site only, until the date set there
  const pin = site?.expiredCert && Date.now() < Date.parse(site.expiredCert.until) ? [`--ignore-certificate-errors-spki-list=${site.expiredCert.spki}`] : [];
  if (pin.length) log("  this site's expired certificate is accepted until", site.expiredCert.until);
  let ctx;
  if (front) ctx = await chromium.launchPersistentContext(PROFILE, { channel: "chrome", headless: false, viewport: { width: 1280, height: 900 } });
  else {
    const portFile = path.join(PROFILE, "DevToolsActivePort");
    fs.mkdirSync(PROFILE, { recursive: true }); fs.rmSync(portFile, { force: true });
    // port 0: Chrome picks a free local port and writes it to the profile folder
    execFileSync("open", ["-g", "-j", "-n", "-a", "Google Chrome", "--args", `--user-data-dir=${PROFILE}`, "--remote-debugging-port=0", "--no-startup-window", "--no-first-run", "--no-default-browser-check",
      "--disable-backgrounding-occluded-windows", "--disable-renderer-backgrounding", "--disable-background-timer-throttling", ...pin]);
    let b = null;
    for (let i = 0; i < 60 && !b; i++) {
      await new Promise(r => setTimeout(r, 500));
      const port = fs.existsSync(portFile) ? fs.readFileSync(portFile, "utf8").split("\n")[0].trim() : "";
      if (port) b = await chromium.connectOverCDP(`http://127.0.0.1:${port}`).catch(() => null);
    }
    if (!b) throw new Error("The browser on the ordering computer did not start (is another Chrome already open on its profile?)");
    const cdp = await b.newBrowserCDPSession();
    ctx = b.contexts()[0];
    let first = true;
    ctx.newPage = async () => { // made in the background: a plain new tab would bring Chrome to the front
      const got = ctx.waitForEvent("page");
      await cdp.send("Target.createTarget", { url: "about:blank", background: true, newWindow: first }); first = false;
      const page = await got;
      await page.setViewportSize({ width: 1280, height: 900 });
      return page;
    };
    ctx.close = async () => { // quit that Chrome and wait until it has let go of the profile
      await cdp.send("Browser.close").catch(() => {});
      await new Promise(r => { b.once("disconnected", r); setTimeout(r, 10_000); });
      await new Promise(r => setTimeout(r, 1500));
    };
  }
  ctx.setDefaultTimeout(45_000); // generous: the Mac may be busy with other work
  // pages may only go to supplier sites (images/scripts from elsewhere still load)
  if (guard) await ctx.route("**/*", route => {
    const r = route.request();
    return r.isNavigationRequest() && r.frame() === r.frame().page().mainFrame() && !allowed(r.url()) ? route.abort("blockedbyclient") : route.continue();
  });
  return ctx;
}

/** One job: log in if needed, make the cart equal the order, check it, maybe place it. Never throws. */
async function runJob(ctx, job, getLogin, t = () => {}) {
  const real = SITES[job.site];
  // the same script, with each cart read timed in the log
  const site = real && { __proto__: real, readCart: async p => { const c = await real.readCart(p); t(`cart read: ${c.map(x => `${x.code}×${x.qty}`).join(" ") || "empty"}`); return c; } };
  if (!site) { const message = `This supplier's site (${job.site}) is not set up for ordering from Crew yet`; return { ok: false, final: true, message, why: whyOf(message) }; }
  const page = await ctx.newPage();
  // with each picture, the words on the page at that moment (for the second look on the server; only sent when the order stops)
  const snap = async () => { try { job.pageText = (await page.locator("body").innerText({ timeout: 3000 }).catch(() => "")).replace(/[ \t]+/g, " ").slice(0, 12000); const b = await page.screenshot({ fullPage: true }); fs.writeFileSync(path.join(out, `${job.site}-${Date.now()}.png`), b); return b.toString("base64"); } catch { return undefined; } };
  try {
    await site.ensureLogin(page, getLogin); t("signed in");
    // an order that has been run before (a person's "Try again", a later try): their order list first — if it is already there, it is recorded as ordered and nothing is ordered again
    if (job.kind !== "clear" && job.again && job.autoPlace && site.place && site.readOrders) {
      const seen = await site.readOrders(page, { since: new Date(Date.now() - 3 * 86400_000).toISOString().slice(0, 10), known: new Set(), save: async () => {} });
      const { already } = await crew(`/api/robot/orders/${job.id}/already`, { orders: seen.orders });
      t(already ? `already on their order list as ${already.no}` : "not on their order list yet");
      if (already) return { already };
    }
    if (job.kind === "clear") { // the order was cancelled in Crew: take its items back out of the cart, then check
      const mine = new Set(job.lines.map(l => l.code.toUpperCase()));
      const there = (await site.readCart(page)).filter(c => mine.has(c.code.toUpperCase())).map(c => c.code);
      if (there.length) { log("remove", there.join(" ")); await site.removeItems(page, there); }
      const left = (await site.readCart(page)).filter(c => mine.has(c.code.toUpperCase()));
      return left.length ? { ok: false, message: `Still in the cart: ${left.map(c => c.code).join(", ")}`, why: whyOf("Still in the cart", { items: left.map(c => ({ code: c.code, asked: 0, site: Number(c.qty) })) }), screenshot: await snap() }
        : { ok: true, message: null, screenshot: await snap() };
    }
    const unavailable = await syncCart(site, page, job, t, snap); t("cart filled");
    const gone = new Set(unavailable.map(l => l.code.toUpperCase()));
    const wanted = job.lines.filter(l => !gone.has(l.code.toUpperCase())), filled = await site.readCart(page), problems = compareCart(wanted, filled);
    // every line sold out: nothing to order, and nothing is pressed (owner, 2026-12-04). Some sold out: the rest goes ahead, the left-out lines are reported.
    if (job.lines.length && !wanted.length) { const message = `NOT ordered — every item is out of stock at the supplier: ${unavailable.map(l => `${l.name} (${l.code})`).join(", ")}. Nothing was sent. ${nextStep("staff")}`;
      return { ok: false, final: true, message, why: whyOf(message, { items: unavailable.map(l => ({ code: l.code, asked: Number(l.qty), site: 0 })) }), screenshot: await snap() }; }
    if (problems.length) { const message = `Cart does not match the order: ${problems.join("; ")}`; return { ok: false, message, why: whyOf(message, { items: itemDiffs(wanted, filled) }), screenshot: await snap() }; }
    if (job.note && site.setNote) await site.setNote(page, job.note);
    const soldOut = unavailable.length ? `Out of stock, not in the cart: ${unavailable.map(l => `${l.name} (${l.code})`).join(", ")}` : null;
    // what Crew compares with its own prices; sold-out lines are left out and the rest still goes ahead
    const extra = { cart: site.setNote ? await site.readCart(page).catch(() => []) : filled, unavailable: unavailable.map(l => l.code), leftOut: unavailable.map(l => ({ code: l.code, name: l.name })) };
    if (job.autoPlace && site.place) {
      const cartScreenshot = await snap(); // the cart as it stood before the order button (kept next to the confirmation picture)
      const p = await pressOrder(site, page, job, async () => (await crew(`/api/robot/orders/${job.id}/pressing`)).go === true, keepPages(page, job, t)); t(p.pressed ? (p.placed ? `placed ${p.orderNo}` : "pressed, no order number") : "not pressed");
      // not pressed: nothing was ordered and the cart is full — a person finishes on the supplier's site (red band "In cart")
      if (!p.pressed) return { ok: true, why: p.why, message: [`NOT ordered — ${p.message}. Nothing was sent. ${nextStep(p.why.who)}`, soldOut].filter(Boolean).join("; "), screenshot: await snap(), ...extra };
      return { ...p, message: [p.message, soldOut].filter(Boolean).join("; ") || null, screenshot: await snap(), cartScreenshot, leftOut: extra.leftOut };
    }
    return { ok: true, message: soldOut, screenshot: await snap(), ...extra };
  } catch (e) {
    const message = String(e?.message ?? e).split("\n")[0].slice(0, 300);
    return { ok: false, final: !!e?.final, message, why: whyOf(message, e?.why), screenshot: await snap() };
  } finally { await page.close().catch(() => {}); }
}

/** Every screen of the order step is kept in out/step-<site>-<n>.html/.png, so a script can be fixed from what the site really showed. */
function keepPages(page, job, t = () => {}) {
  let n = 0;
  return async label => { n++; t(label); try { fs.writeFileSync(path.join(out, `step-${job.site}-${n}.html`), `<!-- ${label} -->\n` + await page.content()); await page.screenshot({ path: path.join(out, `step-${job.site}-${n}.png`) }); } catch {} };
}

/** Read one supplier's order history (Crew asked for it). Read-only: it opens the history and order pages, nothing else. */
async function runCheck(ctx, job, getLogin, t = () => {}) {
  const site = SITES[job.site];
  if (!site?.readOrders) return { ok: false, message: `No order-history script for ${job.site} yet`, orders: [] };
  const page = await ctx.newPage();
  // pages are kept (overwritten each time) so a script can be fixed from what the site really showed
  const save = async label => { try { fs.writeFileSync(path.join(out, `orders-${job.site}-${label}.html`), await page.content()); await page.screenshot({ path: path.join(out, `orders-${job.site}-${label}.png`), fullPage: true }); } catch {} };
  try {
    await site.ensureLogin(page, getLogin); t("signed in");
    const since = new Date(Date.now() - job.days * 86400_000).toISOString().slice(0, 10);
    const r = await site.readOrders(page, { since, known: new Set(job.known ?? []), save });
    return { ok: true, from: r.from ?? since, orders: r.orders };
  } catch (e) {
    await save("error");
    return { ok: false, message: String(e?.message ?? e).split("\n")[0].slice(0, 300), orders: [] };
  } finally { await page.close().catch(() => {}); }
}

// the login saved in Crew for the job in hand; each typed login is reported (two refusals in a row pause the site)
const loginFor = (pathname, site) => Object.assign(() => crew(pathname).catch(() => null), { report: ok => crew("/api/robot/login-result", { site, ok }).catch(() => {}) });

async function crew(pathname, body) {
  const r = await fetch(`${CREW}${pathname}`, { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${TOKEN}` }, body: JSON.stringify(body ?? {}) });
  if (!r.ok) throw new Error(`${r.status} ${await r.text()}`);
  return r.json();
}

const [cmd, ...args] = process.argv.slice(2);
if (cmd === "login") {
  const ctx = await browser({ front: true }); // the owner types here himself: this one window must come forward
  for (const s of Object.values(SITES)) await (await ctx.newPage()).goto(s.loginUrl);
  log("Log in on each tab, then close the browser window.");
  await new Promise(r => ctx.on("close", r));
} else if (cmd === "signin") {
  // first sign-in with the logins saved in Crew (owner opens a short setup window in Crew first)
  const ctx = await browser();
  for (const [name, site] of Object.entries(SITES)) {
    const page = await ctx.newPage();
    try { await site.ensureLogin(page, () => crew("/api/robot/setup-login", { site: name })); log(name, "logged in ✓"); }
    catch (e) { log(name, "NOT logged in:", String(e?.message ?? e).split("\n")[0]); }
    await page.close();
  }
  await ctx.close();
} else if (cmd === "inspect") {
  // owner runs this: log in with the saved logins, then save the pages the scripts are written from (no cart changes)
  const PAGES = {
    nippon: [["cart", "https://www.nipponfoodsupplies.com.au/cart"], ["paste", "https://www.nipponfoodsupplies.com.au/cart/upload-order-csv"],
             ["quick", "https://www.nipponfoodsupplies.com.au/quickorder"], ["search", "https://www.nipponfoodsupplies.com.au/", { field: 'input[name="keywords"]', text: "AB70013" }]],
    unleashed: [["search", "https://ehs.store.unleashedsoftware.com/products;page=1;productFilter=PT-BND20"], ["cart", "https://ehs.store.unleashedsoftware.com/shoppingcart"]],
    pearl: [["pantry", "https://orders.pearlseafoods.au/Main/DefaultPantry"], ["cart", "https://orders.pearlseafoods.au/Main/Cart"],
            ["search", "https://orders.pearlseafoods.au/Main/DefaultPantry", { field: 'input[type="search"], input[placeholder*="Search" i], input[name*="search" i]', text: "FWASCUTTX1" }]],
  };
  const ctx = await browser();
  for (const [name, site] of Object.entries(SITES)) {
    const page = await ctx.newPage();
    try {
      await site.ensureLogin(page, () => crew("/api/robot/setup-login", { site: name }));
      for (const [label, url, search] of PAGES[name] ?? []) {
        await page.goto(url, { waitUntil: "load" }).catch(() => {});
        await page.waitForLoadState("networkidle", { timeout: 15_000 }).catch(() => {});
        if (search) {
          const f = page.locator(search.field).first();
          if (!(await f.isVisible().catch(() => false))) await page.locator('a[href*="search" i], button[aria-label*="search" i], .search-toggle, [class*="search-icon" i]').first().click().catch(() => {});
          await f.fill(search.text).catch(e => log(name, label, "no search box:", String(e?.message).split("\n")[0]));
          await f.press("Enter").catch(() => {});
          await page.waitForLoadState("networkidle", { timeout: 15_000 }).catch(() => {}); await page.waitForTimeout(2000);
        }
        const file = path.join(out, `inspect-${name}-${label}`);
        fs.writeFileSync(`${file}.html`, await page.content());
        await page.screenshot({ path: `${file}.png`, fullPage: true }).catch(() => {});
        log(name, label, "saved ←", page.url());
      }
    } catch (e) { log(name, "failed:", String(e?.message ?? e).split("\n")[0]); }
    await page.close();
  }
  await ctx.close();
} else if (cmd === "trial") {
  // owner runs this: put ONE test item in each cart, save the cart page. Never presses an order button.
  const TEST = { nippon: { code: "AB70013", qty: 1 }, unleashed: { code: "PT-BND20", qty: 1 }, pearl: { code: "FWASCUTTX1", qty: 1 }, greenstar: { code: "SNB17", qty: 1 } };
  const only = args[0];
  const ctx = await browser();
  for (const [name, site] of Object.entries(SITES)) {
    if (only && only !== name) continue;
    const page = await ctx.newPage();
    try {
      await site.ensureLogin(page, () => crew("/api/robot/setup-login", { site: name }));
      const l = { ...TEST[name], name: TEST[name].code };
      process.env.ROBOT_DEBUG = "1";
      if (site.addItems) await site.addItems(page, [l]); else await site.addItem(page, l);
      await page.goto(site.cartUrl, { waitUntil: "load" }); await page.waitForLoadState("networkidle", { timeout: 15_000 }).catch(() => {}); await page.waitForTimeout(2000);
      const file = path.join(out, `trial-${name}-cart`);
      const html = await page.content();
      fs.writeFileSync(`${file}.html`, html);
      await page.screenshot({ path: `${file}.png`, fullPage: true }).catch(() => {});
      // honest result: is the code really on the cart page?
      log(name, html.includes(l.code) ? `${l.code} IS in the cart ✓ (cart saved)` : `${l.code} is NOT in the cart ✗ (pictures in out/debug-${name}-*)`);
    } catch (e) { log(name, "failed:", String(e?.message ?? e).split("\n")[0]); await page.screenshot({ path: path.join(out, `trial-${name}-error.png`), fullPage: true }).catch(() => {}); }
    await page.close();
  }
  await ctx.close();
} else if (cmd === "untrial") {
  // owner runs this after a trial: read each cart, remove only the trial item, read it again (honest result)
  const TEST = { nippon: "AB70013", unleashed: "PT-BND20", pearl: "FWASCUTTX1", greenstar: "SNB17" };
  process.env.ROBOT_DEBUG = "1";
  const only = args[0]; // e.g. "node run.mjs untrial nippon" touches only that site
  const ctx = await browser();
  for (const [name, site] of Object.entries(SITES)) {
    if (only && only !== name) continue;
    const page = await ctx.newPage();
    try {
      await site.ensureLogin(page, () => crew("/api/robot/setup-login", { site: name }));
      const before = await site.readCart(page);
      log(name, "cart before:", JSON.stringify(before));
      if (before.some(c => c.code === TEST[name])) await site.removeItems(page, [TEST[name]]);
      const after = await site.readCart(page);
      log(name, "cart after:", JSON.stringify(after), after.some(c => c.code === TEST[name]) ? "✗ test item still there" : "✓ test item gone");
      await page.screenshot({ path: path.join(out, `untrial-${name}.png`), fullPage: true }).catch(() => {});
    } catch (e) { log(name, "failed:", String(e?.message ?? e).split("\n")[0]); await page.screenshot({ path: path.join(out, `untrial-${name}-error.png`), fullPage: true }).catch(() => {}); }
    await page.close();
  }
  await ctx.close();
} else if (cmd === "look") {
  // read-only: save each page's HTML + screenshot (one browser for all the addresses given)
  const ctx = await browser(); const page = await ctx.newPage();
  for (const url of args) {
    await page.goto(url, { waitUntil: "load" }).catch(e => log("goto:", String(e?.message).split("\n")[0]));
    await page.waitForLoadState("networkidle", { timeout: 15_000 }).catch(() => {});
    const name = path.join(out, `look-${new URL(url).hostname.split(".")[0]}-${Date.now()}`);
    fs.writeFileSync(`${name}.html`, await page.content());
    await page.screenshot({ path: `${name}.png`, fullPage: true }).catch(() => {});
    log("saved", name, "←", page.url());
  }
  await ctx.close();
} else if (cmd === "try") {
  const [site, ...pairs] = args;
  const lines = pairs.map(p => { const [code, qty] = p.split("="); return { code, qty: Number(qty), name: code, unit: null }; });
  const ctx = await browser();
  const r = await runJob(ctx, { id: "try", site, url: null, note: null, autoPlace: false, lines }, async () => null);
  log(r.ok ? "IN CART" : "FAILED", r.message ?? ""); await ctx.close();
} else {
  if (TOKEN.length < 32) { console.error("Set ORDER_ROBOT_TOKEN in robot/.env"); process.exit(1); }
  log("Order robot running —", CREW);
  for (;;) {
    try {
      const { job } = await crew("/api/robot/next", { info: `${os.hostname()} pid ${process.pid}` });
      if (job) {
        if (job.kind === "orders") {
          log("read orders", job.site);
          const t = stopwatch(), ctx = await browser({ site: SITES[job.site] }); t("browser open");
          let r;
          try { r = await runCheck(ctx, job, loginFor(`/api/robot/checks/${job.id}/login`, job.site), t); t("orders read"); } finally { await ctx.close().catch(() => {}); t("browser closed"); }
          await crew(`/api/robot/checks/${job.id}/result`, r);
          log("→", r.ok ? `${r.orders.length} orders since ${r.from}` : `failed: ${r.message}`);
          continue;
        }
        log("job", job.id, job.site, `try ${job.attempt}`, `${job.lines.length} lines`);
        const t = stopwatch(), ctx = await browser({ site: SITES[job.site] }); t("browser open"); // only while working
        let r;
        try { r = await runJob(ctx, job, loginFor(`/api/robot/orders/${job.id}/login`, job.site), t); } finally { await ctx.close().catch(() => {}); t("browser closed"); }
        if (r.already) { log("→ sent — already ordered as", r.already.no, "(not ordered again)"); continue; }
        // once the order button was pressed the order has its own way back (never the retry path)
        const back = r.pressed
          ? await crew(`/api/robot/orders/${job.id}/placed`, { placed: !!r.placed, orderNo: r.orderNo, total: r.total, delivery: r.delivery, message: r.message ?? null, why: r.why ?? null, pageText: r.placed ? null : job.pageText ?? null, leftOut: r.leftOut ?? [], screenshot: r.screenshot ?? null, cartScreenshot: r.cartScreenshot ?? null })
          : await crew(`/api/robot/orders/${job.id}/result`, { ok: r.ok, placed: false, final: !!r.final, message: r.message ?? null, why: r.why ?? null, screenshot: r.screenshot ?? null, cart: r.cart, unavailable: r.unavailable, leftOut: r.leftOut ?? [], pageText: r.ok ? null : job.pageText ?? null });
        t("told Crew"); log("→", back.status, r.message ?? "");
        continue;
      }
    } catch (e) { log("Crew unreachable:", String(e?.message ?? e).slice(0, 200)); }
    await new Promise(r => setTimeout(r, 10_000)); // staff wait for the result on the order screen
  }
}
