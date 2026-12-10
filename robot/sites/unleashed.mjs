import { ensureLogin, go, typeQty, dbg, confirmBox, money, isoDay, dayName } from "./common.mjs";
import { compareCart } from "./check.mjs";
const BASE = "https://ehs.store.unleashedsoftware.com";
// The saved delivery address the order may go to (Sushime Kogarah — the only one on the account, read 10 Dec 2026), compared on letters and digits only.
// shortcut: one store orders from Escalate; move this to the store's ordering settings when a second one does.
const plain = t => String(t ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
const ADDRESS = { name: plain("Olitin Pty Ltd T/A Sushime"), postCode: "2217" };
export default {
  hosts: ["ehs.store.unleashedsoftware.com"],
  home: `${BASE}/orderHistory`,
  loginUrl: `${BASE}/login`,
  cartUrl: `${BASE}/shoppingcart`,
  async loggedIn(page) {
    await page.waitForLoadState("networkidle").catch(() => {}); // Angular app: wait for it to settle
    return !/\/login/i.test(page.url()) && !(await page.locator('input[type="password"]').first().isVisible().catch(() => false));
  },
  async ensureLogin(page, getLogin) { return ensureLogin(this, page, getLogin); },
  // search by code, then the card whose code is exactly it: quantity box + Add
  async addItem(page, l) {
    await go(page, `${BASE}/products;page=1;productFilter=${encodeURIComponent(l.code)}`);
    const card = page.locator("unl-product-card").filter({ has: page.locator(`h5.card-title[title="${l.code}"]`) });
    if ((await card.count()) !== 1) throw Object.assign(new Error(`Escalate: ${(await card.count())} products found for code ${l.code}`), { why: { items: [{ code: l.code, asked: Number(l.qty) }] } });
    const add = card.locator("button.btn-add-to-cart");
    await card.locator(".price-tag").first().waitFor({ state: "visible" }).catch(() => {}); // prices load late
    await typeQty(card.locator('input[name="quantityInput"]'), l.qty);
    for (let i = 0; i < 20 && (await add.isDisabled()); i++) await page.waitForTimeout(500); // Add stays off until the amount counts
    await dbg(page, `unleashed-${l.code}-qty`);
    if (await add.isDisabled()) throw Object.assign(new Error(`Escalate: Add stayed off for ${l.code} (qty box shows "${await card.locator('input[name="quantityInput"]').inputValue()}")`), { why: { items: [{ code: l.code, asked: Number(l.qty), site: 0 }] } });
    await add.click();
    await page.waitForTimeout(2000);
    await dbg(page, `unleashed-${l.code}-added`);
    return {};
  },
  // cart: one unl-shopping-cart-row per product, code in the header's title, amount in the visible quantity box
  async readCart(page) {
    await go(page, this.cartUrl);
    await page.locator("unl-shopping-cart").waitFor({ state: "attached" }).catch(() => {});
    await page.waitForTimeout(1500);
    const rows = page.locator("unl-shopping-cart-row");
    const out = [];
    for (let i = 0; i < (await rows.count()); i++) {
      const r = rows.nth(i);
      const code = (await r.locator(".description-cell .cart-cell-header").first().getAttribute("title"))?.trim();
      if (code) out.push({ code, qty: Number(await r.locator('input[name="quantityInput"]:visible').first().inputValue()),
        price: money(await r.locator(".single-price").first().innerText().catch(() => "")) }); // "(44.95 / EA)"
    }
    return out;
  },
  // order history: one unl-order-history-row per order, its items already in the page (no click needed).
  // Never touches Reorder. Page 1 (the newest 10) is enough: this supplier is ordered every week or two.
  async readOrders(page, { since, save }) {
    await go(page, `${BASE}/orderHistory`);
    await page.locator("unl-order-history-row").first().waitFor({ state: "attached", timeout: 30_000 });
    await page.waitForTimeout(2000);
    await save("list");
    const got = await page.locator("unl-order-history-row").evaluateAll(rows => rows.map(r => {
      const t = sel => r.querySelector(sel)?.textContent?.trim() ?? "";
      const dates = Array.from(r.querySelectorAll(".order-history-grid-row .date-cell")).map(d => d.textContent.trim());
      return { no: t(".so-number-cell"), date: dates[0] ?? "", delivery: dates[1] ?? "", total: t(".total-cell"), status: t(".status-cell"),
        lines: Array.from(r.querySelectorAll(".details-dropdown .order-line-row:not(.header)")).map(l => ({
          name: l.querySelector(".product-name-cell")?.textContent?.trim() ?? "", qty: l.querySelector(".quantity-cell")?.textContent?.trim() ?? "" })) };
    }));
    // a new order has no number or dates yet: "Pending  -  -  831.33  Processing" (first seen 10 Dec 2026 — left out, the order looked "not there").
    // It is reported as "Pending <total>", dated today; the SO number comes later as a row of its own.
    // shortcut: that later SO row is not tied back to the Pending one, do it when a second Escalate order shows how the row changes
    const today = new Date().toLocaleDateString("en-CA", { timeZone: "Australia/Sydney" });
    const orders = got.filter(o => /^SO-\d+$/.test(o.no) || /^Pending$/i.test(o.no)).map(o => /^Pending$/i.test(o.no) ? { ...o, no: `Pending ${o.total}`, date: today, delivery: "" } : { ...o, date: isoDay(o.date) }).map(o => ({ no: o.no, date: o.date, delivery: isoDay(o.delivery), total: money(o.total), status: o.status || null,
      // "PT-L002L - PET Lid For PET Sauce Cup 60ml (2000/CTN)": the code is what is before the first " - "
      lines: o.lines.length ? o.lines.map(l => ({ code: l.name.split(" - ")[0].trim(), qty: Number(l.qty) })) : null }));
    if (!orders.length) throw new Error("Escalate: no orders found on the order history page");
    if (orders.some(o => !o.date)) throw new Error("Escalate: an order date could not be read");
    const oldest = orders.map(o => o.date).sort()[0];
    return { from: oldest > since ? oldest : since, orders: orders.filter(o => o.date >= since) };
  },
  /**
   * Written from the final page read on 10 Dec 2026 (data/escalate-confirm-2026-12-10.html) — what comes AFTER "Place Order Now" has never been seen.
   * /shoppingcart/confirm: Delivery Address (a list), Reference/PO, Required Date, Comments, "Place Order Now". On account: no payment step.
   * "Make this a Standing Order" is never touched. After the press nothing more is pressed, whatever comes up: the order number is read from the
   * page or from the order history, and an unclear end is settled from their order history, never by pressing again.
   */
  async place(page, job, { press, save }) {
    const numbers = async () => { await go(page, `${BASE}/orderHistory`); await page.locator("unl-order-history-row").first().waitFor({ state: "attached", timeout: 30_000 }); await page.waitForTimeout(2000);
      // a new order has no number yet: it is listed as "Pending" with its total — named here as readOrders names it
      return (await page.locator("unl-order-history-row").evaluateAll(rs => rs.map(r => { const no = r.querySelector(".so-number-cell")?.textContent?.trim() ?? ""; return /^Pending$/i.test(no) ? `Pending ${r.querySelector(".total-cell")?.textContent?.trim() ?? ""}` : no; }))).filter(t => /^(SO-\d+|Pending \S+)$/.test(t)); };
    const before = new Set(await numbers()); // to recognise ours afterwards
    if (!before.size) throw new Error("Escalate: the order history could not be read before ordering");
    await go(page, `${BASE}/shoppingcart/confirm`);
    const sel = page.locator('select[name="deliveryAddress"]');
    await sel.waitFor({ state: "visible", timeout: 30_000 });
    await page.locator("unl-shopping-cart-row").first().waitFor({ state: "attached", timeout: 30_000 });
    await page.waitForTimeout(1500);
    // the one saved address Crew knows, and no other to choose from
    const addrs = (await sel.locator("option").evaluateAll(os => os.filter(o => !o.disabled).map(o => o.textContent.trim()))).filter(t => t && !/^--.*--$/.test(t));
    if (addrs.length !== 1 || plain(addrs[0]) !== ADDRESS.name) throw Object.assign(new Error(`Escalate's delivery address list does not show the one address Crew knows (it shows: ${addrs.join(" | ") || "none"}) — nothing pressed, nothing was ordered`),
      { why: { reason: "delivery_address", who: "owner", ordered: "no", said: addrs.join(" | ").slice(0, 300) } });
    await sel.selectOption({ label: addrs[0] });
    await page.waitForFunction(() => document.querySelector("#postCode")?.value, null, { timeout: 15_000 }).catch(() => {});
    const postCode = await page.locator("#postCode").inputValue().catch(() => "");
    if (postCode.trim() !== ADDRESS.postCode) throw Object.assign(new Error(`Escalate filled in a delivery address Crew does not know (postcode "${postCode}") — nothing pressed, nothing was ordered`), { why: { reason: "delivery_address", who: "owner", ordered: "no", said: postCode } });
    const note = (job.note ?? "").trim();
    if (note) { await page.locator("#comments").fill(note.slice(0, 1024)); }
    if (job.deliverOn) { const d = page.locator("#requiredDate"); await d.fill(job.deliverOn); await d.press("Tab"); }
    await page.waitForTimeout(1500); // freight and the button settle after the address
    // read it all back right before the button: the lines, the note, the day
    const lines = await page.locator("unl-shopping-cart-row").evaluateAll(rs => rs.map(r => ({ code: r.querySelector(".description-cell .cart-cell-header")?.getAttribute("title")?.trim() ?? "", qty: Number(r.querySelector(".quantity-cell .cart-value-label")?.textContent) })).filter(l => l.code));
    const wrong = compareCart(job.lines, lines);
    if (wrong.length) throw new Error(`Escalate's final page does not match the order: ${wrong.join("; ")}`);
    if ((await page.locator("#comments").inputValue()) !== note.slice(0, 1024)) throw Object.assign(new Error("The note did not go into Escalate's Comments box — nothing ordered"), { why: { note: { limit: 1024, kept: await page.locator("#comments").inputValue() } } });
    const day = (await page.locator("#requiredDate").inputValue()).trim();
    if ((job.deliverOn ?? "") !== day) throw Object.assign(new Error(`Escalate's Required Date holds "${day}", not ${job.deliverOn ? dayName(job.deliverOn) : "empty"} as asked in Crew — nothing pressed, nothing was ordered`), { why: { ordered: "no", day: { asked: job.deliverOn ?? null, offered: [], site: /^\d{4}-\d\d-\d\d$/.test(day) ? day : null } } });
    const body = await page.locator("body").innerText();
    const total = money(/(?:^|\n)\s*TOTAL\s*\n?\s*(\$?[\d,]+\.\d\d)/i.exec(body.replace(/SUB TOTAL[^\n]*\n?[^\n]*/i, ""))?.[1] ?? "");
    const btn = page.locator("button", { hasText: /^\s*Place Order Now\s*$/ });
    if ((await btn.count()) !== 1 || (await btn.isDisabled())) { await save("Place Order Now is off"); throw Object.assign(new Error("Escalate's \"Place Order Now\" button is switched off on the final page — nothing pressed, nothing was ordered"), { why: { reason: "unknown_screen", who: "dev", ordered: "no" } }); }
    await save("final page before Place Order Now");
    await press();
    await btn.click();
    // from here nothing is pressed. Ours is an SO number that was not in the order history before.
    let orderNo = null;
    const fresh = t => (t.match(/SO-\d{5,}/g) ?? []).find(n => !before.has(n)) ?? null;
    // their own words when it has gone (seen 10 Dec 2026): "Thank You For Your Order" — with no number on the page; the order history then lists it as "Pending"
    let thanked = false;
    for (let i = 0; i < 12 && !orderNo && !thanked; i++) { await page.waitForTimeout(2500); const body = await page.locator("body").innerText().catch(() => ""); orderNo = fresh(body); thanked = /Thank You For Your Order/i.test(body); }
    await save("after Place Order Now");
    for (let i = 0; i < 2 && !orderNo; i++) { if (i) await page.waitForTimeout(5000); orderNo = (await numbers().catch(() => [])).find(n => !before.has(n)) ?? null; }
    if (!orderNo) throw new Error("No order number seen after \"Place Order Now\"");
    return { orderNo, total, delivery: job.deliverOn ?? null, message: null };
  },
  // the bin icon ignores the robot's click; "Clear Cart" works — used only when everything in the cart is ours to remove
  async removeItems(page, codes) {
    const mine = new Set(codes.map(c => c.toUpperCase()));
    const cart = await this.readCart(page);
    if (!cart.length) return;
    const other = cart.filter(c => !mine.has(c.code.toUpperCase()));
    if (other.length) throw Object.assign(new Error(`Escalate: other items are in the cart too (${other.map(c => c.code).join(", ")}) — remove ${codes.join(", ")} from the supplier cart first`), { final: true, why: { items: other.map(c => ({ code: c.code, asked: 0, site: Number(c.qty) })) } });
    await page.locator("button", { hasText: /^\s*Clear Cart\s*$/ }).click();
    await page.waitForTimeout(1500);
    await dbg(page, "unleashed-clear");
    await confirmBox(page);
  },
};
