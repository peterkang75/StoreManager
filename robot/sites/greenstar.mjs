// Green Star Food — the web build of their app (uni-app, hash routes), same version as the phone app (2.610.2 on 3 Dec 2026).
// Owner's login rule (3 Dec 2026): password form only. NEVER "Send" (it texts a code to the account holder's phone), never "Register",
// no fallback to the code flow. The agreement box is ticked only when the site refuses to log in without it.
// Never pressed anywhere: Cancel / Repurchase / Pay Now on the order list. The word "Confirm" is on both the final order button and
// on plain notice boxes, so the order button is found by its place (the one button in the bottom bar of the order screen), never by its word.
import { typeQty, isoDay, dayName } from "./common.mjs";
import { compareCart } from "./check.mjs";
const BASE = "https://98260693.com";
const route = p => `${BASE}/#/pages/${p}`;
const stop = (m, more) => Object.assign(new Error(m), { final: true }, more);
const at = page => page.url().split("#/pages/")[1]?.split("?")[0] ?? "";
const P = (page, name) => page.locator(`uni-page[data-page="pages/${name}"]`);
const exact = code => new RegExp(`^\\s*${code.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*$`, "i"); // SNB17 must not pick SNB17T
const ticked = mark => mark.locator("img").getAttribute("src").then(s => /\/select\.png$/.test(s ?? ""));
/** The box in the middle of the screen, if one is up: its words. */
const dialog = async page => { const m = page.locator("uni-modal .uni-modal"); return (await m.isVisible().catch(() => false)) ? (await m.locator(".uni-modal__bd").innerText().catch(() => "")).trim() || "(a box with no words)" : null; };
const toast = page => page.locator("uni-toast").allInnerTexts().then(t => t.map(x => x.trim()).filter(Boolean).join(" / ").slice(0, 200)).catch(() => "");
/** Let the screen settle; the app's own "Parameter error!" notice (it comes up on every load, nothing to do with orders) is closed. */
async function settle(page) {
  await page.waitForLoadState("networkidle", { timeout: 15_000 }).catch(() => {});
  await page.waitForTimeout(Number(process.env.ROBOT_PAUSE ?? 2500)); // logged out, the app sends you on to its login screen a moment later (the self-check shortens it)
  if (/^Parameter error!?$/i.test((await dialog(page)) ?? "")) { await page.locator("uni-modal .uni-modal__btn_primary").click(); await page.waitForTimeout(600); }
}
/** Open one screen afresh (a reload: the app otherwise keeps earlier screens underneath). */
async function open(page, p) {
  await page.setViewportSize({ width: 390, height: 844 }); // their layout is a phone's
  await page.goto(route(p), { waitUntil: "load" }).catch(() => {});
  await page.reload({ waitUntil: "load" }).catch(() => {});
  await settle(page);
}
/** The one visible box/button matching, or a stop that says what was there instead. */
async function only(loc, what) {
  const seen = [];
  for (let i = 0; i < (await loc.count()); i++) if (await loc.nth(i).isVisible().catch(() => false)) seen.push(loc.nth(i));
  if (seen.length !== 1) throw stop(`Green Star: expected one ${what}, found ${seen.length} — nothing pressed`);
  return seen[0];
}
/** Press Login and wait for the app's answer: "in", or what it said. */
async function pressLogin(page, button) {
  await button.click();
  for (let i = 0; i < 20; i++) {
    await page.waitForTimeout(1000);
    if (!at(page).startsWith("login/")) return { in: true };
    const said = await toast(page);
    if (said && !/loading|logging/i.test(said)) return { in: false, said };
  }
  return { in: false, said: "" };
}
/** "Friday 4/12" → "2026-12-04" (the year is the one that puts the day nearest after today). */
export function gsDay(text, today = new Date()) {
  const m = /(\d{1,2})\/(\d{1,2})(?:\/(\d{4}))?/.exec(String(text ?? ""));
  if (!m) return null;
  const iso = y => `${y}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`;
  if (m[3]) return iso(m[3]);
  const y = today.getFullYear();
  return iso(y) < new Date(today - 7 * 86400_000).toISOString().slice(0, 10) ? iso(y + 1) : iso(y);
}
// the order screen (seen 3 Dec 2026, out/gse-3.html): address, delivery day, the items, the sums, Delivery / Pick up, Remark, one button
const checkoutState = page => P(page, "order/index").evaluate(p => {
  const t = el => el?.textContent.replace(/ /g, " ").trim() ?? null, shown = el => el.getClientRects().length > 0;
  return {
    lines: [...p.querySelectorAll(".shop-car .goodsInfo")].map(r => ({ code: t(r.querySelector(".goods-stockCode")) ?? "", qty: Number(r.querySelector(".uni-numbox__value input")?.value) })),
    delivery: t(p.querySelector(".deliverytimeBox .selectTime")),
    warn: [...p.querySelectorAll(".deliverytimeBox .tip.red")].filter(shown).map(t).join(" ") || null,
    ship: [...p.querySelectorAll(".price-box-bottom .deliveryType")].filter(d => /\/select\.png$/.test(d.querySelector("img")?.getAttribute("src") ?? "")).map(t).join("|"),
    remark: p.querySelector(".remark-box input")?.value ?? null,
    total: t(p.querySelector(".statistics .total-price-text")),
  };
});
const cartRows = page => P(page, "cart/index").locator(".shop-car .store-box");
/** Open the cart and wait until it shows its lines or says it is empty. */
async function openCart(page) {
  await open(page, "cart/index");
  const empty = P(page, "cart/index").getByText("Nothing to see yet");
  for (let i = 0; i < 12; i++) {
    if (await cartRows(page).count()) return true;
    if (await empty.isVisible().catch(() => false)) return false;
    await page.waitForTimeout(1000);
  }
  throw new Error(`Green Star: the cart screen did not load (${at(page)})`);
}
/** The order list as it shows (unpaid orders first; it has no order numbers — those are on each order's own screen). */
async function listOrders(page, { paid = false, since = null } = {}) {
  await open(page, "order/list");
  const pg = P(page, "order/list"), rows = pg.locator(".orderBox .orderItem");
  if (paid) { // the Unpaid / Paid switch is not always there
    const tab = pg.locator(".payTab .name").nth(1);
    if (!(await tab.isVisible().catch(() => false))) return [];
    await tab.click(); await settle(page);
  }
  for (let i = 0; i < 10 && !(await rows.count()); i++) await page.waitForTimeout(1000);
  const read = () => rows.evaluateAll(els => els.map(r => {
    const t = c => r.querySelector(c)?.textContent.replace(/ /g, " ").trim() ?? "";
    return { time: t(".orderTime"), status: t(".orderStatus"), delivery: t(".orderItem-time .txt2"), total: t(".orderAmount"),
      lines: [...r.querySelectorAll(".orderItem-goods-info")].map(g => ({ code: g.querySelector(".code")?.textContent.trim() ?? "", qty: Number(g.querySelector(".quantity")?.textContent.trim()) })) };
  }));
  let all = await read();
  // older orders load as the list is scrolled: go on until it reaches back far enough
  for (let i = 0; since && i < 12 && all.length && isoDay(all[all.length - 1].time) >= since; i++) {
    await rows.last().scrollIntoViewIfNeeded().catch(() => {}); await page.mouse.wheel(0, 3000); await page.waitForTimeout(2500);
    const more = await read();
    if (more.length === all.length) break;
    all = more;
  }
  return all.map(o => ({ time: o.time, date: isoDay(o.time), status: o.status || null, delivery: isoDay(o.delivery), total: Number(o.total) || null, lines: o.lines }));
}
/** One order's own screen, opened from the list as it stands (a tap on the order's items — never on its buttons). */
async function orderDetail(page, index) {
  const goods = P(page, "order/list").locator(".orderBox .orderItem").nth(index).locator(".orderItem-goodsBox");
  await goods.evaluate(e => e.scrollIntoView({ block: "center" })); // clear of the bar fixed to the top of the list
  await page.waitForTimeout(400);
  await goods.click({ timeout: 10_000 });
  for (let i = 0; i < 15 && at(page) !== "order/detail"; i++) await page.waitForTimeout(1000);
  if (at(page) !== "order/detail") throw new Error("Green Star: an order's own screen did not open");
  await settle(page);
  const pg = P(page, "order/detail").last();
  const info = Object.fromEntries(await pg.locator(".orderInfo-item").evaluateAll(els => els.map(e => [e.querySelector(".name")?.textContent.trim() ?? "", e.querySelector(".data")?.textContent.trim() ?? ""])));
  if (!info["Order Number"]) throw new Error("Green Star: the order number could not be read on the order's screen");
  return { no: info["Order Number"], text: await pg.innerText().catch(() => "") };
}
export default {
  hosts: ["98260693.com"],
  home: route("home/index"),
  loginUrl: route("login/pwLogin"),
  cartUrl: route("cart/index"),
  async loggedIn(page) { return !at(page).startsWith("login/") && !!(await page.evaluate(() => localStorage.getItem("gsf-token")).catch(() => null)); }, // the app keeps its login under this name (seen 3 Dec 2026)
  /** { ticked } when a login was typed: whether the agreement box had to be ticked. */
  async ensureLogin(page, getLogin) {
    await open(page, "home/index");
    if (await this.loggedIn(page)) return {};
    // straight to the password screen ("Use password" leads here): it has no "Send" button at all
    await open(page, "login/pwLogin");
    const form = P(page, "login/pwLogin");
    const pass = form.locator('input[type="password"]'), phone = form.locator('input[type="text"]'), button = form.locator("uni-button.login-btn");
    if (at(page) !== "login/pwLogin" || (await pass.count()) !== 1 || (await phone.count()) !== 1 || (await button.count()) !== 1 || (await form.getByText("Send", { exact: true }).count()))
      throw stop(`Green Star: the password login form was not found (screen "${at(page)}") — nothing typed, no code requested`);
    const creds = await getLogin();
    if (creds?.locked) throw stop("Logins to this supplier are paused after two failed tries — check the login saved in Crew, then resume");
    if (!creds) throw stop("Login needed and no login is saved in Crew for this supplier");
    await phone.fill(creds.login);
    await pass.fill(creds.password);
    let r = await pressLogin(page, button), tick = false;
    if (!r.in && /agree/i.test(r.said)) { // their own "Please read and agree to the agreement first!" — only then the box is ticked
      await form.locator(".dealBox uni-image.checked-image").click();
      tick = true;
      r = await pressLogin(page, button);
    }
    await page.waitForLoadState("networkidle", { timeout: 15_000 }).catch(() => {});
    if (r.in) { await open(page, "home/index"); r.in = await this.loggedIn(page); }
    await getLogin.report?.(r.in);
    if (!r.in) throw stop(`Green Star login was refused${r.said ? `: "${r.said}"` : ""} — check the login saved in Crew`, { refused: true });
    if (tick) console.log("greenstar: the agreement box had to be ticked to log in");
    return { ticked: tick };
  },
  // cart: one .store-box per product — code, the amount in a number box, the price in two parts ("66" + ".20")
  async readCart(page) {
    if (!(await openCart(page))) return [];
    const lines = await cartRows(page).evaluateAll(els => els.map(r => ({ code: r.querySelector(".goods-stockCode")?.textContent.trim() ?? "", qty: Number(r.querySelector(".uni-numbox__value input")?.value),
      price: Number((r.querySelector(".goods-price")?.textContent ?? "").trim() + (r.querySelector(".decimal-part")?.textContent ?? "").trim()) || null })));
    if (lines.some(l => !l.code || !(l.qty > 0))) throw new Error("Green Star: a cart line could not be read");
    return lines;
  },
  // search by code, take only the line whose code is exactly that, tap its cart icon (adds one), then set the amount in the cart
  async addItem(page, l) {
    const have = (await this.readCart(page)).find(c => exact(l.code).test(c.code))?.qty ?? 0, want = have + l.qty;
    if (!have) {
      await open(page, "product/index");
      const pg = P(page, "product/index"), box = pg.locator('input[type="search"]');
      await box.fill(l.code); await box.press("Enter");
      await settle(page);
      const hit = pg.locator(".cu-item").filter({ has: page.locator(".code", { hasText: exact(l.code) }) });
      // shortcut: a sold-out product has not been seen yet — "not found" stops the order for a person, upgrade when one is seen
      if ((await hit.count()) !== 1) throw stop(`Green Star: ${await hit.count()} products with the code ${l.code} — nothing added`, { why: { items: [{ code: l.code, asked: Number(l.qty) }] } });
      await hit.locator(".icon-img").click();
      let said = "";
      for (let i = 0; i < 8 && !/success/i.test(said); i++) { await page.waitForTimeout(500); said = (await toast(page)) || (await dialog(page)) || ""; }
      if (!/success/i.test(said)) throw stop(`Green Star did not add ${l.code}${said ? `: "${said.slice(0, 120)}"` : ""}`, { why: { said: said || null, items: [{ code: l.code, asked: Number(l.qty), site: 0 }] } });
      if (!(await openCart(page))) throw Object.assign(new Error(`Green Star: ${l.code} did not arrive in the cart`), { why: { items: [{ code: l.code, asked: Number(l.qty), site: 0 }] } });
    }
    const row = cartRows(page).filter({ has: page.locator(".goods-stockCode", { hasText: exact(l.code) }) });
    if ((await row.count()) !== 1) throw Object.assign(new Error(`Green Star: ${l.code} did not arrive in the cart`), { why: { items: [{ code: l.code, asked: Number(l.qty), site: 0 }] } });
    const box = row.locator(".uni-numbox__value input");
    if (Number(await box.inputValue()) !== want) { await typeQty(box, want); await settle(page); }
  },
  // the bin icon turns on "Batch Delete": only the lines to go are left ticked, then their one confirm box is answered
  async removeItems(page, codes) {
    if (!(await openCart(page))) return;
    const pg = P(page, "cart/index"), rows = cartRows(page), gone = codes.map(exact);
    await pg.locator(".addressBox-right uni-image").click();
    await page.waitForTimeout(800);
    const marks = async () => { const out = []; for (let i = 0; i < (await rows.count()); i++) { const r = rows.nth(i), mark = r.locator("uni-image.checked-image"); const code = (await r.locator(".goods-stockCode").innerText()).trim(); out.push({ mark, want: gone.some(g => g.test(code)), on: await ticked(mark) }); } return out; };
    for (const m of await marks()) if (m.on !== m.want) { await m.mark.click(); await page.waitForTimeout(400); }
    const set = await marks();
    if (set.some(m => m.on !== m.want)) throw stop("Green Star: the lines to delete could not be ticked — nothing deleted");
    if (!set.some(m => m.want)) return;
    await (await only(pg.locator(".delBtn"), "Batch Delete button")).click();
    await page.waitForTimeout(1000);
    const asked = await dialog(page);
    if (!/delete the selected product/i.test(asked ?? "")) throw stop(`Green Star: expected the delete question, got "${asked ?? "nothing"}" — nothing pressed`);
    await page.locator("uni-modal .uni-modal__btn_primary").click();
    await settle(page);
  },
  // The order screen made ready, nothing sent: opened from the cart, the note typed in Remark, then all of it read back.
  async setNote(page, note) {
    if (!(await openCart(page))) throw stop("Green Star: the cart is empty");
    const rows = cartRows(page);
    for (let i = 0; i < (await rows.count()); i++) { const mark = rows.nth(i).locator("uni-image.checked-image"); if (!(await ticked(mark))) { await mark.click(); await page.waitForTimeout(400); } } // only ticked lines go to the order screen
    await (await only(P(page, "cart/index").locator(".statistics .btn").filter({ has: page.locator(".btnCheckout") }), "Checkout button")).click(); // opens the order screen, orders nothing
    for (let i = 0; i < 15 && at(page) !== "order/index"; i++) await page.waitForTimeout(1000);
    if (at(page) !== "order/index") throw stop(`Green Star: the order screen did not open (${at(page)}${(await dialog(page)) ? `, "${await dialog(page)}"` : ""})`);
    await settle(page);
    const box = await only(P(page, "order/index").locator(".remark-box input"), "Remark box");
    await box.fill(note);
    await box.press("Tab"); // leave the box like a person would
    await page.waitForTimeout(500);
    const now = await checkoutState(page);
    if (now.remark !== note) throw stop(`Green Star: the Remark box reads "${String(now.remark).slice(0, 60)}" instead of the Crew note "${note.slice(0, 60)}"`, { why: { note: { limit: 200, kept: String(now.remark ?? "") } } });
    if (now.ship !== "Delivery") throw stop(`Green Star: the order screen is set to "${now.ship}" instead of Delivery — nothing pressed`);
    if (now.warn || !gsDay(now.delivery)) throw stop(`Green Star shows no delivery day${now.warn ? `: "${now.warn}"` : ""} — nothing pressed`);
    return now;
  },
  /** The final step, pressed once; after that only read. The order screen's own item list must equal the order. */
  async place(page, job, { press, save }) {
    const note = (job.note ?? "").trim(); // what was typed in Crew — empty is a note too: the box must then be empty
    const before = new Set((await listOrders(page)).map(o => o.time));
    const at0 = await this.setNote(page, note);
    const wrong = compareCart(job.lines, at0.lines);
    if (wrong.length) throw new Error(`Green Star's order screen does not match the order: ${wrong.join("; ")}`);
    // shortcut: the day can be changed on their order screen (a wheel chooser nobody has looked at yet); the robot only compares. Drive the chooser once its screen has been seen.
    if (job.deliverOn && gsDay(at0.delivery) !== job.deliverOn) throw Object.assign(new Error(`Green Star's order screen is set to deliver on ${at0.delivery}, not ${dayName(job.deliverOn)} as asked in Crew — nothing pressed`), { why: { day: { asked: job.deliverOn, offered: [gsDay(at0.delivery)], site: gsDay(at0.delivery) } } });
    const btn = await only(P(page, "order/index").locator(".statistics-box .btn"), "order button at the bottom of the order screen");
    await save("order screen before the button");
    const now = await checkoutState(page); // read it all once more right before the button
    if (now.remark !== note || now.ship !== at0.ship || now.delivery !== at0.delivery || compareCart(job.lines, now.lines).length) throw new Error(`Green Star: the order screen changed just before the button (remark "${String(now.remark).slice(0, 60)}", items ${now.lines.map(l => `${l.code}×${l.qty}`).join(", ")})`);
    const up = await dialog(page);
    if (up) throw new Error(`Green Star shows a box before ordering: "${up.slice(0, 120)}" — nothing pressed`);
    await press();
    await btn.click();
    // The order button is never pressed again from here. Their app asks one question on every delivery order ("Please confirm the delivery time: <day>");
    // its Confirm is what sends the order. That one is pressed, once, and only when it is word for word that question with the day the order screen shows.
    // Any other box (a restricted day, a split delivery, pre-order items, an unusual amount) is left alone for a person. Cancel is never pressed.
    const wait = async () => { let a = null; for (let i = 0; i < 30 && at(page) !== "order/orderCallBack" && !a; i++) { await page.waitForTimeout(1000); a = await dialog(page); if (/^Parameter error!?$/i.test(a ?? "")) a = null; } return a; };
    let asked = await wait(), confirmed = false;
    await save("after the order button");
    if (asked?.replace(/\s+/g, " ") === `Please confirm the delivery time: ${now.delivery}`) {
      const under = await checkoutState(page), yes = page.locator("uni-modal .uni-modal__btn_primary");
      if (under.delivery !== now.delivery || !gsDay(now.delivery) || (await yes.count()) !== 1) throw new Error(`Green Star asked "${asked.slice(0, 150)}" but the order screen shows "${under.delivery}" — nothing pressed on it. It is ordered only if their order list shows it`);
      await yes.click();
      confirmed = true;
      asked = await wait();
      await save("after Confirm on the delivery day");
    }
    if (asked) throw new Error(`Green Star asked "${asked.slice(0, 150)}" after ${confirmed ? "Confirm on the delivery day" : "the order button"} — nothing pressed on it. It is ordered only if their order list shows it`);
    for (let i = 0; ; i++) {
      const all = await listOrders(page), fresh = all.filter(o => !before.has(o.time));
      if (fresh.length > 1) throw new Error(`Green Star: ${fresh.length} new orders in their list (${fresh.map(o => o.time).join(", ")}) — their order list is being checked`);
      if (fresh.length) {
        const o = fresh[0], d = await orderDetail(page, all.indexOf(o));
        // shortcut: whether their order screen shows the Remark is not known until the first real order with a note
        return { orderNo: d.no, total: o.total, delivery: o.delivery ?? gsDay(now.delivery), message: !note || d.text.includes(note) ? null : `Order ${d.no} went in, but the note does not show on Green Star's order screen — tell them the note another way` };
      }
      if (i >= 3) throw new Error("The order button was pressed, but no new order shows in Green Star's order list yet");
      await page.waitForTimeout(5000);
    }
  },
  // unpaid and paid orders are separate lists; the order number is only on each order's own screen
  async readOrders(page, { since, known, save }) {
    const orders = [];
    let oldest = null;
    for (const paid of [false, true]) {
      const all = await listOrders(page, { paid, since });
      if (!paid) { await save("list"); if (!all.length) throw new Error("Green Star: no orders found on the order list"); }
      if (all.some(o => !o.date)) throw new Error("Green Star: an order date could not be read");
      for (const d of all.map(o => o.date)) if (!oldest || d < oldest) oldest = d;
      for (let i = 0; i < all.length; i++) {
        const { time, ...o } = all[i];
        if (o.date < since) continue;
        if (o.lines.some(l => !l.code || !(l.qty > 0))) throw new Error(`Green Star: the order of ${time} could not be read`);
        if (at(page) !== "order/list" || (await P(page, "order/list").locator(".orderBox .orderItem").count()) <= i) await listOrders(page, { paid, since });
        const d = await orderDetail(page, i);
        if (!orders.length) await save("detail");
        if (!orders.some(x => x.no === d.no)) orders.push({ no: d.no, ...o });
        await page.goBack().catch(() => {}); await page.waitForTimeout(1500);
      }
    }
    return { from: oldest > since ? oldest : since, orders };
  },
};
