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
  // Still being tried: a person says Continue in Crew before every click (see stepGate in run.mjs).
  stepwise: true,
  /**
   * Written from the cart page's hidden pop-ups — never run for real before the first owner-approved order.
   * "Place Order" is on the cart page and what follows is a chain of pop-ups; where the order becomes final is not known,
   * so the one press is counted at "Place Order" itself. Nothing is clicked on a payment screen, ever.
   */
  async place(page, job, { press, step }) {
    const top = async () => /PSF_\d+/.exec(await page.locator("#tblHistory tbody tr td:nth-child(2)").first().innerText({ timeout: 30_000 }).catch(() => ""))?.[0] ?? null;
    await go(page, `${BASE}/Main/OrderHistory`); await closePopups(page);
    const before = await top(); // newest order before ours, to recognise ours afterwards
    await go(page, this.cartUrl); await closePopups(page); await page.waitForTimeout(1500);
    const said = [];
    if (job.note?.trim()) {
      const n = pearlNote(job.note);
      if (n.text) { await step("Delivery comment", `type "${n.text}" in the delivery comment box`); await addComment(page, n.text); }
      if (n.changed) said.push(n.text ? `Note shortened for Pearl's box (30 letters, English only): "${n.text}"` : "The note could not be typed on Pearl's site (English letters and numbers only) — tell them another way");
    }
    const total = money(await page.locator(".top-container-fluid p", { hasText: /^\s*Total/i }).first().innerText().catch(() => ""));
    await step("Cart is ready", 'press "Place Order"');
    await press();
    await page.locator(".order-btn a", { hasText: /^\s*Place Order\s*$/i }).click();
    // from here: no closePopups (it would click through the order pop-ups unasked)
    let delivery = null, orderNo = null;
    for (let i = 0, idle = 0; i < 10 && idle < 4 && !orderNo; i++) {
      await page.waitForTimeout(2500);
      orderNo = /PSF_\d+/.exec(await page.locator("body").innerText().catch(() => ""))?.[0] ?? null;
      if (orderNo) break;
      const d = page.locator(".modal:visible, .jconfirm-box:visible, .swal2-popup:visible, .sweet-alert:visible").last();
      if (!(await d.isVisible().catch(() => false))) { idle++; continue; }
      idle = 0;
      const id = (await d.getAttribute("id")) ?? "";
      const text = (await d.innerText()).replace(/\s+/g, " ").trim().slice(0, 160);
      const btn = name => d.locator("a, button").filter({ hasText: name });
      if (id === "modalAddStripe" || /stripe|card|payment|\bpay\b/i.test(text)) throw new Error(`Payment screen — nothing pressed: ${text}`);
      if (id === "modalPickupDelivery") {
        await step("Delivery or pick-up", 'tick "Delivery", then Continue');
        if (!(await d.locator("#cbDelivery").isChecked())) await d.locator('label[for="cbDelivery"]').click();
        await btn(/^\s*continue\s*$/i).click();
      } else if (id === "modalDeliveryDate") {
        const cells = await d.locator(".datepicker--cell-day").evaluateAll(cs => cs.map((c, i) => ({ i, cls: c.className, d: Number(c.dataset.date), m: Number(c.dataset.month), y: Number(c.dataset.year) })));
        const day = chooseDay(cells, new Date().toLocaleDateString("en-CA", { timeZone: "Australia/Sydney" }));
        if (!day) throw new Error("Delivery date: no day could be chosen — nothing pressed");
        await step("Delivery date", `choose ${day.iso} (${day.why}), then CONTINUE`);
        if (!day.selected) await d.locator(".datepicker--cell-day").nth(day.i).click();
        delivery = day.iso;
        await btn(/^\s*continue\s*$/i).click();
      } else if (id === "modalOrderIn") {
        await step(`Order-in items: ${text}`, 'press "YES"');
        await btn(/^\s*yes\s*$/i).click();
      } else {
        // a screen nobody has seen: the robot presses nothing by itself — a person looks at the picture and decides
        const b = btn(/^\s*(yes|ok|confirm|continue|place order)\s*$/i);
        if ((await b.count()) !== 1) throw new Error(`Unexpected screen — nothing pressed: ${text}`);
        await step(`UNEXPECTED screen: ${text}`, `press "${(await b.innerText()).trim()}"`);
        await b.click();
      }
    }
    await step.save("after the last step");
    if (!orderNo) { // no number on the screen: ours is the new top line of the order history
      await page.waitForTimeout(3000);
      await go(page, `${BASE}/Main/OrderHistory`);
      const now = await top();
      if (now && now !== before) orderNo = now;
    }
    if (!orderNo) throw new Error("No order number seen after the last step");
    return { orderNo, total, delivery, message: said.join("; ") || null };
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

/** Pearl's delivery comment box takes 30 characters: English letters, numbers, spaces and dots. changed = something was lost. */
export function pearlNote(note) {
  const flat = String(note ?? "").replace(/\s+/g, " ").trim();
  const clean = flat.replace(/[^A-Za-z0-9 .]+/g, " ").replace(/\s+/g, " ").trim();
  const text = clean.slice(0, 30).trim();
  // punctuation turned into spaces is not a loss; missing letters (other alphabets) or a cut is
  return { text, changed: text !== clean || /[^\x00-\x7F]/.test(flat) };
}

/** The day to take in Pearl's calendar: the one already chosen, else the first day from today that is not greyed out. */
export function chooseDay(cells, today) {
  const all = cells.map(c => ({ ...c, iso: `${c.y}-${String(c.m + 1).padStart(2, "0")}-${String(c.d).padStart(2, "0")}` })); // months count from 0
  const picked = all.filter(c => /-selected-/.test(c.cls));
  if (picked.length === 1) return { ...picked[0], selected: true, why: "already chosen by the site" };
  const free = all.filter(c => !/-disabled-|-other-month-/.test(c.cls) && c.iso >= today).sort((a, b) => a.iso.localeCompare(b.iso))[0];
  return free ? { ...free, selected: false, why: "first day not greyed out — check it is green in the picture" } : null;
}

// the comment box is read-only: it opens a list of saved comments, where a new one is added and ticked OK
async function addComment(page, text) {
  await page.locator("#commentHolder").click();
  await page.locator("#modalComments a, #modalComments button").filter({ hasText: /^\s*Add Comment\s*$/i }).click();
  await page.locator("#modalAddComment #txtComment").fill(text);
  await page.locator("#modalAddComment a, #modalAddComment button").filter({ hasText: /^\s*Add\s*$/i }).click();
  await page.waitForTimeout(1000);
  await page.locator("#modalComments a:visible, #modalComments button:visible").filter({ hasText: /^\s*OK\s*$/i }).click();
  await page.waitForTimeout(1000);
  if (!(await page.locator("#commentHolder").inputValue()).includes(text)) throw new Error(`The delivery comment "${text}" did not go into Pearl's box — add it by hand`);
}

// after login Pearl shows notices (alcohol warning, cut-off time, notice board, specials)
async function closePopups(page) {
  for (let i = 0; i < 6; i++) {
    const b = page.locator('.modal.in button:visible, .modal.show button:visible, .modal.in a.blue-border-btn:visible, .modal.show a.blue-border-btn:visible')
      .filter({ hasText: /^(accept|continue|ok|close)$/i }).first();
    if (!(await b.isVisible().catch(() => false))) break;
    await b.click().catch(() => {}); await page.waitForTimeout(500);
  }
}
