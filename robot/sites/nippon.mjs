import fs from "node:fs";
import { ensureLogin, go, money, isoDay, dayName } from "./common.mjs";
import { compareCart } from "./check.mjs";
const BASE = "https://www.nipponfoodsupplies.com.au";
const stop = (m, why) => Object.assign(new Error(m), { final: true }, why ? { why } : {}); // trying again would only log in again
// every checkout visit is kept (overwritten) so the script can be fixed from what the site really showed
const keep = async (page, label) => { if (process.env.ROBOT_KEEP === "0") return; try { // (the self-check runs on made-up pages: it must not overwrite the real ones)
  fs.writeFileSync(new URL(`../out/nippon-${label}.html`, import.meta.url), await page.content());
  await page.screenshot({ path: new URL(`../out/nippon-${label}.png`, import.meta.url).pathname, fullPage: true });
} catch {} };
/** The one visible box/button matching, or a stop that says what was there instead. */
async function only(loc, what) {
  const seen = [];
  for (let i = 0; i < (await loc.count()); i++) if (await loc.nth(i).isVisible().catch(() => false)) seen.push(loc.nth(i));
  if (seen.length !== 1) throw stop(`Nippon checkout: expected one ${what}, found ${seen.length} — nothing pressed`);
  return seen[0];
}
// The checkout is one page (seen 3 Dec 2026, out/nippon-checkout.html): delivery or pick-up (none chosen at first), a delivery date
// the site fills in itself, payment on account, the items, a Comments box and "Confirm Order".
const FORM = "form.checkout";
const orderButton = page => only(page.locator(`${FORM} input[type="submit"][value="Confirm Order"]`), "Confirm Order button");
const checkoutState = page => page.locator(FORM).evaluate(f => ({
  ship: f.querySelector('input[name="shipping_method"]:checked')?.value ?? null,
  comment: f.querySelector('textarea[name="comments"]')?.value ?? null,
  delivery: f.querySelector("#delivery_date")?.value ?? null,
  lines: [...f.querySelectorAll("table.cart tbody tr.item")].map(r => ({ code: r.querySelector(".code .value")?.textContent.trim() ?? "", qty: Number(r.querySelector("td.quantity")?.textContent.trim()) })),
  total: [...f.querySelectorAll("table.cart tfoot tr.total")].pop()?.querySelector("td.value")?.textContent.trim() ?? null,
}));
// The delivery day asked for in Crew, taken in the checkout's own calendar like a person would (seen 3 Dec 2026: the page lists the days it allows in "possibleDates").
async function chooseDate(page, iso) {
  const dmy = iso.split("-").reverse().join("-"), box = page.locator(`${FORM} #delivery_date`);
  if ((await box.inputValue()) === dmy) return;
  const offered = (/possibleDates\s*=\s*\[([^\]]*)\]/.exec(await page.content())?.[1].match(/\d{4}\D{1,2}\d\d\D{1,2}\d\d/g) ?? []).map(s => s.replace(/\D+/g, "-"));
  if (!offered.includes(iso)) throw stop(`Nippon cannot deliver on ${dayName(iso)} — their checkout offers: ${offered.map(dayName).join(", ") || "no day it lists"}. Nothing pressed`, { day: { asked: iso, offered, site: isoDay(await box.inputValue()) } });
  await page.locator(`${FORM} #delivery-date-div .add-on`).click();
  const cal = page.locator(".datepicker.dropdown-menu:visible .datepicker-days"), month = new Date(`${iso}T12:00:00Z`).toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
  for (let i = 0; i < 2 && (await cal.locator("th.switch").innerText()).trim() !== month; i++) await cal.locator("th.next").click();
  if ((await cal.locator("th.switch").innerText()).trim() !== month) throw stop(`Nippon: the checkout calendar did not reach ${month} — nothing pressed`);
  await (await only(cal.locator("td.day:not(.disabled):not(.old):not(.new)").filter({ hasText: new RegExp(`^\\s*${Number(iso.slice(8))}\\s*$`) }), `${dayName(iso)} in the checkout calendar`)).click();
  await page.waitForLoadState("networkidle", { timeout: 15_000 }).catch(() => {});
  await page.waitForTimeout(1000);
  if (await cal.isVisible().catch(() => false)) await page.locator(`${FORM} fieldset.delivery-date legend`).click().catch(() => {}); // the calendar closes when the page is clicked elsewhere
  if ((await box.inputValue()) !== dmy) throw stop(`Nippon: the checkout shows delivery ${await box.inputValue()} after ${dayName(iso)} was chosen — nothing pressed`, { day: { asked: iso, offered, site: isoDay(await box.inputValue()) } });
}
const listOrders = async page => {
  await go(page, `${BASE}/account/order`);
  const rows = await page.locator("table.orders tbody tr").evaluateAll(trs => trs.map(r => {
    const t = c => r.querySelector(`td.${c}`)?.textContent?.trim() ?? "";
    return { href: r.querySelector("td.order_id a")?.href ?? "", id: t("order_id"), status: t("status"), date: t("date"), total: t("total") };
  }));
  return rows.map(r => ({ href: r.href, no: /#(\d+)/.exec(r.id)?.[1] ?? "", date: isoDay(r.date), total: money(r.total), status: r.status || null })).filter(o => o.no);
};
export default {
  hosts: ["nipponfoodsupplies.com.au"],
  home: `${BASE}/account/order`,
  loginUrl: `${BASE}/login`,
  cartUrl: `${BASE}/cart`,
  // logged out: the account pages send you to /login
  async loggedIn(page) { return !/\/login/i.test(page.url()) && !(await page.locator('input[type="password"]').first().isVisible().catch(() => false)); },
  async ensureLogin(page, getLogin) { return ensureLogin(this, page, getLogin); },
  // "Direct Text Entry" on the order upload page: one "Stockcode,Quantity" per line
  async addItems(page, lines) {
    await go(page, `${BASE}/cart/upload-order-csv`);
    await page.locator('input[name="method"][value="text"]').check();
    await page.locator("textarea#text").fill(lines.map(l => `${l.code},${l.qty}`).join("\n"));
    await Promise.all([page.waitForLoadState("load").catch(() => {}), page.locator('input[type="submit"][value="Upload"]').click()]);
    await page.waitForLoadState("networkidle", { timeout: 15_000 }).catch(() => {});
    return { unavailable: [] }; // shortcut: sold-out detection comes from the cart check (missing lines) until a real case is seen
  },
  // cart table: one tr.item per product, code in .code .value, amount in input.quantity
  async readCart(page) {
    await go(page, this.cartUrl);
    const rows = page.locator("table.cart tbody tr.item");
    const out = [];
    for (let i = 0; i < (await rows.count()); i++) {
      const r = rows.nth(i);
      out.push({ code: (await r.locator(".code .value").innerText()).trim(), qty: Number(await r.locator("input.quantity").inputValue()),
        price: money(await r.locator("td.price").first().innerText().catch(() => "")) }); // "$15.50 excluding Tax"
    }
    return out;
  },
  // Checkout made ready, nothing sent: delivery chosen, the comment typed, then all of it read back from the page.
  // A comment that is not there exactly as written stops the order.
  async setNote(page, note, deliverOn = null) {
    await go(page, `${BASE}/checkout`);
    await keep(page, "checkout");
    if (!/^\/checkout\/?$/i.test(new URL(page.url()).pathname)) throw stop(`Nippon: the checkout page did not open (${new URL(page.url()).pathname})`);
    const ship = await only(page.locator(`${FORM} input[name="shipping_method"][value^="advanced"]`), "delivery choice");
    if (!(await ship.isChecked())) { // the page talks to the site when this changes: let it settle before typing
      await ship.check();
      await page.waitForLoadState("networkidle", { timeout: 15_000 }).catch(() => {});
      await page.waitForTimeout(1500);
    }
    if (deliverOn) await chooseDate(page, deliverOn);
    const box = await only(page.locator(`${FORM} textarea[name="comments"]`), "order comment box");
    await box.fill(note);
    await box.press("Tab"); // leave the box like a person would
    await page.waitForTimeout(500);
    const now = await checkoutState(page);
    if (now.comment !== note) throw stop(`Nippon: the comment box on their checkout reads "${String(now.comment).slice(0, 60)}" instead of the Crew note "${note.slice(0, 60)}"`, { note: { limit: null, kept: String(now.comment ?? "") } });
    if (!/^advanced/.test(now.ship ?? "")) throw stop("Nippon: delivery could not be chosen on the checkout page");
    await keep(page, "checkout-comment");
    return now;
  },
  /** The final step, pressed once; after that only read. The checkout's own item list must equal the order. */
  async place(page, job, { press, save }) {
    const note = (job.note ?? "").trim(); // what was typed in Crew — empty is a note too: the box must then be empty
    const before = new Set((await listOrders(page)).map(o => o.no));
    if (!before.size) throw new Error("Nippon: the order history could not be read before ordering");
    const at = await this.setNote(page, note, job.deliverOn);
    // shortcut: a sold-out line (left out of the cart) stops here too; pass the dropped lines in once sold-out handling is decided
    const wrong = compareCart(job.lines, at.lines);
    if (wrong.length) throw new Error(`Nippon checkout does not match the order: ${wrong.join("; ")}`);
    const btn = await orderButton(page);
    await save("checkout before Confirm Order");
    const now = await checkoutState(page); // read it all once more right before the button
    if (job.deliverOn && isoDay(now.delivery) !== job.deliverOn) throw Object.assign(new Error(`Nippon: the checkout shows delivery ${now.delivery}, not ${dayName(job.deliverOn)} as asked in Crew — nothing pressed`), { why: { day: { asked: job.deliverOn, offered: [], site: isoDay(now.delivery) } } });
    if (now.comment !== note || now.ship !== at.ship || compareCart(job.lines, now.lines).length) throw new Error(`Nippon: the checkout changed just before the button (comment "${String(now.comment).slice(0, 60)}", items ${now.lines.map(l => `${l.code}×${l.qty}`).join(", ")})`);
    await press();
    await Promise.all([page.waitForLoadState("load").catch(() => {}), btn.click()]);
    await page.waitForLoadState("networkidle", { timeout: 20_000 }).catch(() => {});
    await save("after Confirm Order");
    // never pressed again from here: the order is the new line in the order history
    for (let i = 0; ; i++) {
      const fresh = (await listOrders(page)).filter(o => !before.has(o.no));
      if (fresh.length > 1) throw new Error(`Nippon: ${fresh.length} new orders in the history (${fresh.map(o => o.no).join(", ")}) — their order list is being checked`);
      if (fresh.length) {
        const o = fresh[0];
        await go(page, o.href);
        const said = await page.locator("td.comments").first().innerText().catch(() => "");
        const delivery = isoDay(/Delivery Date Requested:\s*([\d-]+)/.exec(said)?.[1]) ?? isoDay(now.delivery);
        return { orderNo: o.no, total: o.total, delivery, message: said.includes(note) ? null : `Order ${o.no} went in, but the note does not show on Nippon's order page ("${said.trim().slice(0, 80)}") — tell Nippon the note another way` };
      }
      if (i >= 3) throw new Error("Confirm Order was pressed, but no new order shows in Nippon's order history yet");
      await page.waitForTimeout(5000);
    }
  },
  isOrderPage: url => /\/account\/order\/\d+$/.test(url),
  // the list has no lines: each order's own page is opened (plain link) unless Crew already holds its lines
  async readOrders(page, { since, known, save }) {
    const all = await listOrders(page);
    await save("list");
    if (!all.length) throw new Error("Nippon: no orders found on the order history page");
    if (all.some(o => !o.date)) throw new Error("Nippon: an order date could not be read");
    const orders = [];
    for (const { href, ...o } of all.filter(o => o.date >= since)) {
      if (known.has(o.no) || !this.isOrderPage(href)) { orders.push({ ...o, delivery: null, lines: null }); continue; }
      await go(page, href);
      if (!orders.some(x => x.lines)) await save("detail");
      const lines = await page.locator("table.products tbody tr.product").evaluateAll(trs => trs.map(r => ({
        code: r.querySelector("td.code")?.textContent?.trim() ?? "", qty: Number(r.querySelector("td.quantity")?.textContent?.trim()) })));
      if (!lines.length || lines.some(l => !l.code || !(l.qty > 0))) throw new Error(`Nippon: order ${o.no} lines could not be read`);
      const asked = /Delivery Date Requested:\s*([\d-]+)/.exec(await page.locator("td.comments").first().innerText().catch(() => ""))?.[1];
      orders.push({ ...o, delivery: isoDay(asked), lines });
    }
    const oldest = all.map(o => o.date).sort()[0]; // one page (35 orders) reaches back months
    return { from: oldest > since ? oldest : since, orders };
  },
  async removeItems(page, codes) { for (const c of codes) await this.removeItem(page, c); },
  async removeItem(page, code) {
    await go(page, this.cartUrl);
    const row = page.locator("table.cart tbody tr.item").filter({ has: page.locator(".code .value", { hasText: code }) });
    // two Remove links per row, one hidden on wide screens: just open the link
    const href = await row.locator('a[href*="/cart/remove/"]').first().getAttribute("href");
    await go(page, href);
  },
};
