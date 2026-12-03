import { ensureLogin, go, money, isoDay } from "./common.mjs";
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
  // shortcut: not written yet — saves the history page and one order page (plain links only, never RE-ORDER) so the script can be written from them
  isOrderPage: url => /\/account\/order\/\d+$/.test(url),
  // the list has no lines: each order's own page is opened (plain link) unless Crew already holds its lines
  async readOrders(page, { since, known, save }) {
    await go(page, `${BASE}/account/order`);
    await save("list");
    const rows = await page.locator("table.orders tbody tr").evaluateAll(trs => trs.map(r => {
      const t = c => r.querySelector(`td.${c}`)?.textContent?.trim() ?? "";
      return { href: r.querySelector("td.order_id a")?.href ?? "", id: t("order_id"), status: t("status"), date: t("date"), total: t("total") };
    }));
    const all = rows.map(r => ({ href: r.href, no: /#(\d+)/.exec(r.id)?.[1] ?? "", date: isoDay(r.date), total: money(r.total), status: r.status || null })).filter(o => o.no);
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
