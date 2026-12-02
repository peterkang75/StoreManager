import { ensureLogin, go, typeQty, dbg, confirmBox } from "./common.mjs";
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
    if ((await card.count()) !== 1) throw new Error(`Escalate: ${(await card.count())} products found for code ${l.code}`);
    const add = card.locator("button.btn-add-to-cart");
    await card.locator(".price-tag").first().waitFor({ state: "visible" }).catch(() => {}); // prices load late
    await typeQty(card.locator('input[name="quantityInput"]'), l.qty);
    for (let i = 0; i < 20 && (await add.isDisabled()); i++) await page.waitForTimeout(500); // Add stays off until the amount counts
    await dbg(page, `unleashed-${l.code}-qty`);
    if (await add.isDisabled()) throw new Error(`Escalate: Add stayed off for ${l.code} (qty box shows "${await card.locator('input[name="quantityInput"]').inputValue()}")`);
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
      if (code) out.push({ code, qty: Number(await r.locator('input[name="quantityInput"]:visible').first().inputValue()) });
    }
    return out;
  },
  // the bin icon ignores the robot's click; "Clear Cart" works — used only when everything in the cart is ours to remove
  async removeItems(page, codes) {
    const mine = new Set(codes.map(c => c.toUpperCase()));
    const cart = await this.readCart(page);
    if (!cart.length) return;
    const other = cart.filter(c => !mine.has(c.code.toUpperCase()));
    if (other.length) throw Object.assign(new Error(`Escalate: other items are in the cart too (${other.map(c => c.code).join(", ")}) — remove ${codes.join(", ")} by hand`), { final: true });
    await page.locator("button", { hasText: /^\s*Clear Cart\s*$/ }).click();
    await page.waitForTimeout(1500);
    await dbg(page, "unleashed-clear");
    await confirmBox(page);
  },
};
