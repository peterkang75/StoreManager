// Crew order robot. Its own Chrome profile (~/.crew-robot/chrome-profile), separate from the owner's Chrome and Aside;
// opened only while a job runs and closed after (no memory used in between). Only supplier sites may load.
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
import { SITES } from "./sites/index.mjs";
import { syncCart, pressOrder } from "./sites/common.mjs";
import { compareCart } from "./sites/check.mjs";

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

const ALLOWED = Object.values(SITES).flatMap(s => s.hosts);
const allowed = url => { try { const h = new URL(url).hostname.replace(/^www\./, ""); return ALLOWED.some(a => h === a || h.endsWith(`.${a}`)); } catch { return false; } };

// Shown as a normal window: Nippon refuses windowless Chrome (403). ROBOT_SHOW=0 hides it for sites that allow that.
async function browser({ show = process.env.ROBOT_SHOW !== "0", guard = true } = {}) {
  const ctx = await chromium.launchPersistentContext(path.join(os.homedir(), ".crew-robot", "chrome-profile"), {
    channel: "chrome", headless: !show, viewport: { width: 1280, height: 900 },
  });
  ctx.setDefaultTimeout(45_000); // generous: the Mac may be busy with other work
  // pages may only go to supplier sites (images/scripts from elsewhere still load)
  if (guard) await ctx.route("**/*", route => {
    const r = route.request();
    return r.isNavigationRequest() && r.frame() === r.frame().page().mainFrame() && !allowed(r.url()) ? route.abort("blockedbyclient") : route.continue();
  });
  return ctx;
}

/** One job: log in if needed, make the cart equal the order, check it, maybe place it. Never throws. */
async function runJob(ctx, job, getLogin) {
  const site = SITES[job.site];
  if (!site) return { ok: false, final: true, message: `No robot script for ${job.site}` };
  const page = await ctx.newPage();
  const snap = async () => { try { const b = await page.screenshot({ fullPage: true }); fs.writeFileSync(path.join(out, `${job.site}-${Date.now()}.png`), b); return b.toString("base64"); } catch { return undefined; } };
  try {
    await site.ensureLogin(page, getLogin);
    if (job.kind === "clear") { // the order was cancelled in Crew: take its items back out of the cart, then check
      const mine = new Set(job.lines.map(l => l.code.toUpperCase()));
      const there = (await site.readCart(page)).filter(c => mine.has(c.code.toUpperCase())).map(c => c.code);
      if (there.length) { log("remove", there.join(" ")); await site.removeItems(page, there); }
      const left = (await site.readCart(page)).filter(c => mine.has(c.code.toUpperCase()));
      return left.length ? { ok: false, message: `Still in the cart: ${left.map(c => c.code).join(", ")}`, screenshot: await snap() }
        : { ok: true, message: null, screenshot: await snap() };
    }
    const unavailable = await syncCart(site, page, job, log);
    const gone = new Set(unavailable.map(l => l.code.toUpperCase()));
    const problems = compareCart(job.lines.filter(l => !gone.has(l.code.toUpperCase())), await site.readCart(page));
    if (problems.length) return { ok: false, message: `Cart does not match the order: ${problems.join("; ")}`, screenshot: await snap() };
    if (job.note && site.setNote) await site.setNote(page, job.note);
    const soldOut = unavailable.length ? `Out of stock, not in the cart: ${unavailable.map(l => `${l.name} (${l.code})`).join(", ")}` : null;
    // what Crew compares with its own prices; sold-out lines are left out and the rest still goes ahead
    const extra = { cart: await site.readCart(page).catch(() => []), unavailable: unavailable.map(l => l.code) };
    if (job.autoPlace && site.place) {
      const cartScreenshot = await snap(); // the cart as it stood before the order button (kept next to the confirmation picture)
      const p = await pressOrder(site, page, job, async () => (await crew(`/api/robot/orders/${job.id}/pressing`)).go === true, stepGate(site, page, job, snap));
      // not pressed: nothing was ordered and the cart is full — a person finishes on the supplier's site (red band "In cart")
      if (!p.pressed) return { ok: true, message: [`NOT ordered — ${p.message}. Nothing was sent; the items are in the supplier cart. ${p.todo ?? 'Press "Try robot again", or Cancel to take the items back out.'}`, soldOut].filter(Boolean).join("; "), screenshot: await snap(), ...extra };
      return { ...p, message: [p.message, soldOut].filter(Boolean).join("; ") || null, screenshot: await snap(), cartScreenshot };
    }
    return { ok: true, message: soldOut, screenshot: await snap(), ...extra };
  } catch (e) {
    return { ok: false, final: !!e?.final, message: String(e?.message ?? e).split("\n")[0].slice(0, 300), screenshot: await snap() };
  } finally { await page.close().catch(() => {}); }
}

/**
 * Pause for a person. On a site still being tried (site.stepwise) every step of the order shows in Crew with a picture,
 * and the robot goes on only when the owner presses Continue there; Stop or 30 minutes of silence ends the run.
 * Every step's page is also kept in out/step-<site>-<n>.html/.png (to write the script from what the site really showed).
 */
function stepGate(site, page, job, snap) {
  let n = 0;
  const save = async label => { n++; try { fs.writeFileSync(path.join(out, `step-${job.site}-${n}.html`), `<!-- ${label} -->\n` + await page.content()); await page.screenshot({ path: path.join(out, `step-${job.site}-${n}.png`) }); } catch {} };
  return Object.assign(async (label, next) => {
    await save(label);
    if (!site.stepwise) return;
    await crew(`/api/robot/orders/${job.id}/step`, { text: `${label} → next: ${next}`.slice(0, 500), screenshot: await snap() });
    log("WAITING for a person —", label, "→ next:", next);
    for (let i = 0; i < 360; i++) {
      await new Promise(r => setTimeout(r, 5000));
      const { go } = await crew(`/api/robot/orders/${job.id}/step`).catch(() => ({ go: null })); // also tells Crew the robot is still on it
      if (go === true) { log("continue"); return; }
      if (go === false) throw new Error(`Stopped by a person at: ${label}`);
    }
    throw new Error(`Nobody answered within 30 minutes at: ${label}`);
  }, { save });
}

/** Read one supplier's order history (Crew asked for it). Read-only: it opens the history and order pages, nothing else. */
async function runCheck(ctx, job, getLogin) {
  const site = SITES[job.site];
  if (!site?.readOrders) return { ok: false, message: `No order-history script for ${job.site} yet`, orders: [] };
  const page = await ctx.newPage();
  // pages are kept (overwritten each time) so a script can be fixed from what the site really showed
  const save = async label => { try { fs.writeFileSync(path.join(out, `orders-${job.site}-${label}.html`), await page.content()); await page.screenshot({ path: path.join(out, `orders-${job.site}-${label}.png`), fullPage: true }); } catch {} };
  try {
    await site.ensureLogin(page, getLogin);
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
  const ctx = await browser({ show: true });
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
  const TEST = { nippon: { code: "AB70013", qty: 1 }, unleashed: { code: "PT-BND20", qty: 1 }, pearl: { code: "FWASCUTTX1", qty: 1 } };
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
  const TEST = { nippon: "AB70013", unleashed: "PT-BND20", pearl: "FWASCUTTX1" };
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
          const ctx = await browser();
          let r;
          try { r = await runCheck(ctx, job, loginFor(`/api/robot/checks/${job.id}/login`, job.site)); } finally { await ctx.close().catch(() => {}); }
          await crew(`/api/robot/checks/${job.id}/result`, r);
          log("→", r.ok ? `${r.orders.length} orders since ${r.from}` : `failed: ${r.message}`);
          continue;
        }
        log("job", job.id, job.site, `try ${job.attempt}`, `${job.lines.length} lines`);
        const ctx = await browser(); // only while working
        let r;
        try { r = await runJob(ctx, job, loginFor(`/api/robot/orders/${job.id}/login`, job.site)); } finally { await ctx.close().catch(() => {}); }
        // once the order button was pressed the order has its own way back (never the retry path)
        const back = r.pressed
          ? await crew(`/api/robot/orders/${job.id}/placed`, { placed: !!r.placed, orderNo: r.orderNo, total: r.total, delivery: r.delivery, message: r.message ?? null, screenshot: r.screenshot ?? null, cartScreenshot: r.cartScreenshot ?? null })
          : await crew(`/api/robot/orders/${job.id}/result`, { ok: r.ok, placed: false, final: !!r.final, message: r.message ?? null, screenshot: r.screenshot ?? null, cart: r.cart, unavailable: r.unavailable });
        log("→", back.status, r.message ?? "");
        continue;
      }
    } catch (e) { log("Crew unreachable:", String(e?.message ?? e).slice(0, 200)); }
    await new Promise(r => setTimeout(r, 30_000));
  }
}
