import { ensureLogin, go, typeQty, dbg, confirmBox, money, isoDay } from "./common.mjs";
const BASE = "https://ehs.store.unleashedsoftware.com";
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
    const orders = got.filter(o => /^SO-\d+$/.test(o.no)).map(o => ({ no: o.no, date: isoDay(o.date), delivery: isoDay(o.delivery), total: money(o.total), status: o.status || null,
      // "PT-L002L - PET Lid For PET Sauce Cup 60ml (2000/CTN)": the code is what is before the first " - "
      lines: o.lines.length ? o.lines.map(l => ({ code: l.name.split(" - ")[0].trim(), qty: Number(l.qty) })) : null }));
    if (!orders.length) throw new Error("Escalate: no orders found on the order history page");
    if (orders.some(o => !o.date)) throw new Error("Escalate: an order date could not be read");
    const oldest = orders.map(o => o.date).sort()[0];
    return { from: oldest > since ? oldest : since, orders: orders.filter(o => o.date >= since) };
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
