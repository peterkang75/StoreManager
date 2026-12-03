import { ensureLogin, go, typeQty, dbg, confirmBox, money } from "./common.mjs";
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
    await typeQty(card.locator('input[id$="_qtyInput"]'), l.qty);
    await dbg(page, `pearl-${l.code}-qty`);
    await card.locator('a[id$="_addToCart"]').click();
    await page.waitForTimeout(2000);
    await dbg(page, `pearl-${l.code}-added`);
    await closePopups(page);
    return {};
  },
  // cart: one ul#cartitem_<CODE> per product, amount in its text box
  async readCart(page) {
    await go(page, this.cartUrl);
    await closePopups(page);
    await page.waitForTimeout(1500);
    const rows = page.locator('ul[id^="cartitem_"]');
    const out = [];
    for (let i = 0; i < (await rows.count()); i++) {
      const r = rows.nth(i);
      out.push({ code: (await r.getAttribute("id")).replace(/^cartitem_/, ""), qty: Number(await r.locator("input.cartWidth").first().inputValue()),
        price: money(await r.locator("li.center").first().innerText().catch(() => "")) }); // the price column
    }
    return out;
  },
  // shortcut: not written yet — saves the history page and one order page (a plain OrderDetails link only, never the re-order cart icon)
  async readOrders(page, { save }) {
    await go(page, `${BASE}/Main/OrderHistory`);
    await closePopups(page);
    await page.waitForTimeout(2000);
    await save("list");
    const href = await page.locator("a[href]").evaluateAll(as => as.map(a => a.href).find(h => /\/Main\/OrderDetails\?/i.test(h)) ?? null);
    if (href) { await go(page, href); await closePopups(page); await page.waitForTimeout(1500); await save("detail"); }
    throw new Error("Pearl: order-history script not written yet (pages saved)");
  },
  async removeItems(page, codes) { for (const c of codes) await this.removeItem(page, c); },
  async removeItem(page, code) {
    await go(page, this.cartUrl);
    await closePopups(page);
    // the tick box is drawn over the real one: click its label
    const id = await page.locator(`ul[id="cartitem_${code}"] input.chk`).getAttribute("id");
    await page.locator(`label[for="${id}"]`).click();
    await page.locator("#items a.blue-border-btn", { hasText: "DELETE" }).click();
    await page.waitForTimeout(1500);
    await dbg(page, `pearl-remove-${code}`);
    await confirmBox(page);
  },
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
