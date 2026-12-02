import { ensureLogin, go } from "./common.mjs";
const BASE = "https://orders.pearlseafoods.au";
export default {
  hosts: ["orders.pearlseafoods.au"],
  home: `${BASE}/Main/OrderHistory`,
  loginUrl: `${BASE}/Account/Login`,
  cartUrl: `${BASE}/Main/Cart`,
  async loggedIn(page) { return !/\/Account\/Login/i.test(page.url()) && !(await page.locator('input[type="password"]').first().isVisible().catch(() => false)); },
  async ensureLogin(page, getLogin) { await ensureLogin(this, page, getLogin); await closePopups(page); },
  // search page for the code: the card with "CODE: X", stock text, Qty box, Add To Cart
  async addItem(page, l) {
    await go(page, `${BASE}/Main/SearchProducts?key=${encodeURIComponent(l.code)}`);
    await closePopups(page);
    const card = page.locator(".detail-bar").filter({ has: page.locator("li", { hasText: new RegExp(`^\\s*CODE:\\s*${l.code.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*$`) }) });
    if ((await card.count()) !== 1) throw new Error(`Pearl: ${(await card.count())} products found for code ${l.code}`);
    if (/not available/i.test((await card.locator(".stockH").innerText().catch(() => "")) ?? "")) return { unavailable: true };
    await card.locator('input[id$="_qtyInput"]').fill(String(l.qty));
    await card.locator('a[id$="_addToCart"]').click();
    await page.waitForTimeout(1500);
    return {};
  },
  async readCart() { throw new Error("Pearl cart reading not written yet"); },
};

// after login Pearl shows notices (alcohol warning, cut-off time, notice board, specials)
async function closePopups(page) {
  for (let i = 0; i < 6; i++) {
    const b = page.locator('.modal.in button:visible, .modal.show button:visible, .modal.in a.blue-border-btn:visible, .modal.show a.blue-border-btn:visible')
      .filter({ hasText: /^(accept|continue|ok|close)$/i }).first();
    if (!(await b.isVisible().catch(() => false))) break;
    await b.click().catch(() => {}); await page.waitForTimeout(500);
  }
}
