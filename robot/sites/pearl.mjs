import { ensureLogin, go, typeQty, dbg, confirmBox, money, isoDay } from "./common.mjs";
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
  // shortcut: the list only (no lines, no total) — an invoiced order's page shows weights, not what was ordered, and there is one order a day;
  // open /Main/OrderDetails?oID= for "Ordered" rows when lines are needed to tell two same-day orders apart
  async readOrders(page, { since, save }) {
    await go(page, `${BASE}/Main/OrderHistory`);
    await closePopups(page);
    await page.locator("#tblHistory tbody tr").first().waitFor({ state: "attached", timeout: 30_000 });
    await save("list");
    const rows = await page.locator("#tblHistory tbody tr").evaluateAll(trs => trs.map(r => Array.from(r.querySelectorAll("td")).map(td => td.textContent.trim())));
    // "PSF_69195 /- INV-84281": the order number is the first part, the invoice number comes later
    const all = rows.map(c => ({ no: /^PSF_\d+/.exec(c[1] ?? "")?.[0] ?? "", date: isoDay(c[0]), total: null, status: c[2] || null, delivery: null, lines: null })).filter(o => o.no);
    if (!all.length) throw new Error("Pearl: no orders found on the order history page");
    if (all.some(o => !o.date)) throw new Error("Pearl: an order date could not be read");
    const oldest = all.map(o => o.date).sort()[0];
    return { from: oldest > since ? oldest : since, orders: all.filter(o => o.date >= since) };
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
