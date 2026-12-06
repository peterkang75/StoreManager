import { whyOf } from "./why.mjs";
// Shared steps for supplier scripts.

/** goto that tolerates the site redirecting on its own (e.g. Pearl sends you on to its pantry page). */
export async function go(page, url) {
  let res = null;
  try { res = await page.goto(url, { waitUntil: "load" }); }
  catch (e) { if (!/interrupted by another navigation/i.test(String(e?.message))) throw e; await page.waitForLoadState("load").catch(() => {}); }
  await page.waitForLoadState("networkidle", { timeout: 15_000 }).catch(() => {});
  // a refusal page (403 etc.) is never "logged in"
  if (res && res.status() >= 400) throw new Error(`The supplier site answered ${res.status()} for ${new URL(url).pathname}`);
}

/** Debug pictures while trying a script (ROBOT_DEBUG=1): out/debug-<label>.png */
export async function dbg(page, label) {
  if (process.env.ROBOT_DEBUG !== "1") return;
  await page.screenshot({ path: new URL(`../out/debug-${label}.png`, import.meta.url).pathname, fullPage: true }).catch(() => {});
}

/** Type a number like a person (app-style sites ignore a pasted value), then leave the box. */
export async function typeQty(box, qty) {
  await box.click();
  await box.press(process.platform === "darwin" ? "Meta+A" : "Control+A");
  await box.press("Backspace");
  await box.pressSequentially(String(qty), { delay: 60 });
  await box.press("Tab");
}

/** Answer an "are you sure?" box if one is open: a visible button named Yes (else OK / Confirm). */
export async function confirmBox(page) {
  for (const name of [/^\s*yes\s*$/i, /^\s*(ok|confirm)\s*$/i]) {
    const all = page.getByRole("button", { name });
    for (let i = 0; i < (await all.count()); i++) {
      const b = all.nth(i);
      if (await b.isVisible().catch(() => false)) { await b.click().catch(() => {}); await page.waitForTimeout(1500); return; }
    }
  }
}

const passwordShown = page => page.locator('input[type="password"]').first().isVisible().catch(() => false);

/** Log in on a plain email + password form (the robot gets the login from Crew, never stored here). */
export async function loginForm(page, getLogin) {
  const user = page.locator('input[type="email"], input[name*="email" i], input[name*="user" i], input[id*="email" i]').first();
  const pass = page.locator('input[type="password"]').first();
  const creds = await getLogin();
  if (creds?.locked) throw Object.assign(new Error("Logins to this supplier are paused after two failed tries — check the login saved in Crew, then resume"), { final: true });
  if (!creds) throw Object.assign(new Error("Login needed and no login is saved in Crew for this supplier"), { final: true });
  await user.fill(creds.login);
  await pass.fill(creds.password);
  const submit = page.locator('button[type="submit"], input[type="submit"]').first();
  if (await submit.isVisible().catch(() => false)) await submit.click(); else await pass.press("Enter");
  // wait for the site to answer: the password box goes away (or the address changes), up to 30 s
  for (let i = 0; i < 30 && (await passwordShown(page)); i++) await page.waitForTimeout(1000);
  await page.waitForLoadState("networkidle", { timeout: 15_000 }).catch(() => {});
  if (await passwordShown(page)) {
    const said = (await page.locator('[class*="error" i], [class*="alert" i], [role="alert"], .validation-summary-errors, .text-danger').allInnerTexts().catch(() => []))
      .map(t => t.trim()).filter(Boolean).join(" / ").slice(0, 200);
    throw Object.assign(new Error(`Login was refused${said ? `: "${said}"` : ""} — check the login saved in Crew`), { final: true, refused: true });
  }
}

/** Go to the site; log in with the saved login if it is not logged in; confirm it worked. */
export async function ensureLogin(site, page, getLogin) {
  await go(page, site.home);
  if (await site.loggedIn(page)) return;
  if (!(site.homeIsLogin && new URL(page.url()).pathname === new URL(site.loginUrl).pathname && (await passwordShown(page)))) await go(page, site.loginUrl);
  // every typed login is reported to Crew: two refusals in a row pause that site (accounts lock after repeated failures)
  let typed = false;
  if (await passwordShown(page)) {
    typed = true;
    try { await loginForm(page, getLogin); } catch (e) { if (e?.refused) await getLogin.report?.(false); throw e; }
  }
  await go(page, site.home);
  const ok = await site.loggedIn(page);
  if (typed) await getLogin.report?.(ok);
  if (!ok) throw Object.assign(new Error("Could not log in to the supplier's site — check the login saved in Crew"), { final: true });
}

/** "$1,234.50 excluding Tax" → 1234.5; null when there is no amount. */
export const money = t => { const m = /-?\d[\d,]*(\.\d+)?/.exec(String(t ?? "")); return m ? Number(m[0].replace(/,/g, "")) : null; };

/** "27 Nov 2026", "29-11-2026", "01/12/2026" → "2026-11-27" (supplier sites write the day first). */
export function isoDay(t) {
  const s = String(t ?? "").trim();
  let m = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})/.exec(s);
  if (m) return `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`;
  m = /^(\d{1,2})\s+([A-Za-z]{3})[a-z]*\.?,?\s+(\d{4})/.exec(s);
  const mon = m ? "jan feb mar apr may jun jul aug sep oct nov dec".split(" ").indexOf(m[2].toLowerCase()) : -1;
  return mon >= 0 ? `${m[3]}-${String(mon + 1).padStart(2, "0")}-${m[1].padStart(2, "0")}` : null;
}

/**
 * The supplier's own order button. It is pressed at most once per order, ever.
 * site.place(page, job, { press, save }) must call press() right before its first click that could commit the order:
 * press() asks Crew, which says yes exactly once per order. Before press() a throw means "not ordered" (the cart is left as it is);
 * after it nothing is retried — an unclear result is settled from the supplier's order history, never by pressing again.
 * save(label) keeps the page as it is now (html + picture) for fixing the script later.
 * place() returns { orderNo, total, delivery, message } read from the confirmation.
 */
export async function pressOrder(site, page, job, ask, save = async () => {}) {
  let pressed = false;
  const press = async () => {
    if (pressed) throw new Error("The order script tried to press twice");
    if (!(await ask())) throw new Error("The order button was already pressed once for this order — not pressed again. Their order list is being checked");
    pressed = true;
  };
  try {
    const r = (await site.place(page, job, { press, save })) ?? {};
    if (!pressed) throw new Error("The order script ended without pressing the order button");
    return { pressed, placed: !!r.orderNo, orderNo: r.orderNo ?? null, total: r.total ?? null, delivery: r.delivery ?? null, message: r.message ?? null };
  } catch (e) {
    const message = String(e?.message ?? e).split("\n")[0].slice(0, 300);
    return { pressed, placed: false, orderNo: null, total: null, delivery: null, message, why: whyOf(message, e?.why, pressed) };
  }
}

/** Make the cart equal the order: only adds what is missing, so running it again never doubles anything. */
export async function syncCart(site, page, job, log, snap) {
  const want = new Map(job.lines.map(l => [l.code.toUpperCase(), l]));
  let before = await site.readCart(page);
  const extra = before.filter(c => !want.has(c.code.toUpperCase()));
  const over = before.filter(c => Number(c.qty) > (want.get(c.code.toUpperCase())?.qty ?? Infinity));
  // owner, 2026-12-04: the supplier carts are the robot's alone. Anything that is not this order's is emptied — whole cart, with a picture and a log line — never topped up on.
  if (extra.length || over.length) {
    await snap?.();
    log("cart had:", before.map(c => `${c.code}×${c.qty}`).join(" "), "— emptied");
    await site.removeItems(page, before.map(c => c.code));
    before = await site.readCart(page);
    if (before.length) throw Object.assign(new Error(`The supplier cart could not be emptied (still ${before.map(c => `${c.code}×${c.qty}`).join(", ")}) — nothing ordered`), { final: true, why: { items: before.map(c => ({ code: c.code, asked: 0, site: Number(c.qty) })) } });
  }
  const have = new Map(before.map(c => [c.code.toUpperCase(), Number(c.qty)]));
  const todo = job.lines.map(l => ({ ...l, qty: l.qty - (have.get(l.code.toUpperCase()) ?? 0) })).filter(l => l.qty > 0);
  const unavailable = [];
  if (site.addItems) { // one shot for every missing line (Nippon's paste box)
    if (todo.length) { log("add", todo.map(l => `${l.code}×${l.qty}`).join(" ")); unavailable.push(...((await site.addItems(page, todo)).unavailable ?? [])); }
  } else for (const l of todo) {
    log("add", l.code, l.qty);
    if ((await site.addItem(page, l))?.unavailable) unavailable.push(job.lines.find(x => x.code === l.code));
  }
  return unavailable;
}

/** "2026-12-05" → "Sat 5 Dec": how a day is named in a message to the owner. */
export const dayName = iso => new Date(`${iso}T12:00:00Z`).toLocaleDateString("en-AU", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" }).replace(",", "");
