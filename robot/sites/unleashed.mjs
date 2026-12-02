import { ensureLogin, go } from "./common.mjs";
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
    await card.locator('input[name="quantityInput"]').fill(String(l.qty));
    await add.waitFor({ state: "visible" });
    for (let i = 0; i < 20 && (await add.isDisabled()); i++) await page.waitForTimeout(500); // prices load late; Add stays off until then
    if (await add.isDisabled()) return { unavailable: true };
    await add.click();
    await page.waitForTimeout(1500);
    return {};
  },
  async readCart() { throw new Error("Escalate cart reading not written yet"); },
};
