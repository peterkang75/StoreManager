// Crew order robot. Uses the Mac's own Google Chrome with a separate profile (~/.crew-robot/chrome-profile),
// so the supplier logins live only in that browser. It fills the cart and stops — people press the order button.
//   node run.mjs login                  open the supplier sites to log in once
//   node run.mjs                        work loop: ask Crew for queued website orders every 30 s
//   node run.mjs try <site> CODE=QTY..  fill a cart without Crew (test)
//   node run.mjs look <url>             save that page's HTML + screenshot to out/ (to write scripts)
import { chromium } from "playwright-core";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { SITES } from "./sites/index.mjs";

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

async function browser() {
  return chromium.launchPersistentContext(path.join(os.homedir(), ".crew-robot", "chrome-profile"), {
    channel: "chrome", headless: false, viewport: { width: 1280, height: 900 },
  });
}

/** Fill the cart for one job; always returns { ok, message, screenshot? } and never throws. */
async function runJob(ctx, job) {
  const site = SITES[job.site];
  if (!site) return { ok: false, message: `No robot script for ${job.site}` };
  const page = await ctx.newPage();
  try {
    const r = await site.fill(page, job, log);
    const shot = (await page.screenshot({ fullPage: true })).toString("base64");
    fs.writeFileSync(path.join(out, `${job.site}-${Date.now()}.png`), Buffer.from(shot, "base64"));
    return { ...r, screenshot: shot };
  } catch (e) {
    let shot; try { shot = (await page.screenshot({ fullPage: true })).toString("base64"); } catch {}
    return { ok: false, message: `Robot stopped: ${String(e?.message ?? e).split("\n")[0].slice(0, 300)}`, screenshot: shot };
  } finally { await page.close().catch(() => {}); }
}

async function crew(pathname, body) {
  const r = await fetch(`${CREW}${pathname}`, { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${TOKEN}` }, body: JSON.stringify(body ?? {}) });
  if (!r.ok) throw new Error(`${r.status} ${await r.text()}`);
  return r.json();
}

const [cmd, ...args] = process.argv.slice(2);
if (cmd === "login") {
  const ctx = await browser();
  for (const s of Object.values(SITES)) await (await ctx.newPage()).goto(s.home);
  log("Log in on each tab, then close the browser window.");
  await new Promise(r => ctx.on("close", r));
} else if (cmd === "look") {
  const ctx = await browser(); const page = await ctx.newPage();
  await page.goto(args[0], { waitUntil: "networkidle" }).catch(() => {});
  const name = path.join(out, `look-${Date.now()}`);
  fs.writeFileSync(`${name}.html`, await page.content());
  await page.screenshot({ path: `${name}.png`, fullPage: true });
  log("saved", name); await ctx.close();
} else if (cmd === "try") {
  const [site, ...pairs] = args;
  const lines = pairs.map(p => { const [code, qty] = p.split("="); return { code, qty: Number(qty), name: code, unit: null }; });
  const ctx = await browser();
  const r = await runJob(ctx, { id: "try", site, url: null, note: null, lines });
  log(r.ok ? "IN CART" : "FAILED", r.message ?? ""); await ctx.close();
} else {
  if (TOKEN.length < 32) { console.error("Set ORDER_ROBOT_TOKEN in robot/.env"); process.exit(1); }
  const ctx = await browser();
  log("Order robot running —", CREW);
  for (;;) {
    try {
      const { job } = await crew("/api/robot/next", { info: `${os.hostname()} pid ${process.pid}` });
      if (job) {
        log("job", job.id, job.site, `${job.lines.length} lines`);
        const r = await runJob(ctx, job);
        await crew(`/api/robot/orders/${job.id}/result`, { ok: r.ok, message: r.message ?? null, screenshot: r.screenshot ?? null });
        log(r.ok ? "in cart" : "failed", r.message ?? "");
        continue;
      }
    } catch (e) { log("Crew unreachable:", String(e?.message ?? e).slice(0, 200)); }
    await new Promise(r => setTimeout(r, 30_000));
  }
}
