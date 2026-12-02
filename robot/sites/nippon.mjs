import { ensureLogin, go } from "./common.mjs";
const BASE = "https://www.nipponfoodsupplies.com.au";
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
  // shortcut: cart rows not seen yet (cart was empty) — written after the trial saves a filled cart
  async readCart() { throw new Error("Nippon cart reading not written yet"); },
};
