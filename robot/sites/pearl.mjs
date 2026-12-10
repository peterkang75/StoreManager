import { ensureLogin, go, typeQty, dbg, confirmBox, money, isoDay, dayName } from "./common.mjs";
const BASE = "https://orders.pearlseafoods.au";
// Delivery addresses the owner has confirmed for Pearl's "Your Delivery Address" screen (Sushime Kogarah, owner 2026-12-04 "맞아"), compared on letters and digits only.
// shortcut: one store orders from Pearl; move this to the store's ordering settings when a second one does.
const plain = t => String(t ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
const ADDRESSES = ["Unit 1 9-11 Railway St , KOGARAH, 2217"].map(plain);
const OPEN = ".v-dialog--active:visible, .modal:visible, .jconfirm-box:visible, .swal2-popup:visible, .sweet-alert:visible";
export default {
  hosts: ["orders.pearlseafoods.au"],
  home: `${BASE}/Main/OrderHistory`,
  loginUrl: `${BASE}/Account/Login`,
  // TEMPORARY (owner, 10 Dec 2026: "Pearl 만료 인증서 예외 넣어"): Pearl's certificate ran out on 10 Dec 2026 11:05 am Sydney and was not renewed in time.
  // Chrome accepts a certificate with exactly this public key (theirs: GoDaddy-issued for this address, checked 10 Dec — only the date is wrong) and nothing else;
  // only in a browser opened for a Pearl job, and not after `until`. A renewed certificate makes this do nothing. DELETE this block once Pearl has renewed.
  expiredCert: { spki: "mFTZIIqlnAtuA3YXVW/THx1jsNxcoFy2kSfnXejDPAo=", until: "2026-12-17T00:00:00+11:00" },
  homeIsLogin: true, // not signed in, the home address lands on the login form itself: it is not loaded a second time
  cartUrl: `${BASE}/Main/Cart`,
  async loggedIn(page) { return !/\/Account\/Login/i.test(page.url()) && !(await page.locator('input[type="password"]').first().isVisible().catch(() => false)); },
  async ensureLogin(page, getLogin) { await ensureLogin(this, page, getLogin); await closePopups(page); },
  // search page for the code: the card with "CODE: X", stock text, Qty box, Add To Cart
  async addItem(page, l) {
    await go(page, `${BASE}/Main/SearchProducts?key=${encodeURIComponent(l.code)}`);
    await closePopups(page);
    const card = page.locator(".detail-bar").filter({ has: page.locator("li", { hasText: new RegExp(`^\\s*CODE:\\s*${l.code.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*$`) }) });
    if ((await card.count()) !== 1) throw Object.assign(new Error(`Pearl: ${(await card.count())} products found for code ${l.code}`), { why: { items: [{ code: l.code, asked: Number(l.qty) }] } });
    if (/not available/i.test((await card.locator(".stockH").innerText().catch(() => "")) ?? "")) return { unavailable: true };
    await typeQty(card.locator('input[id$="_qtyInput"]'), l.qty);
    await dbg(page, `pearl-${l.code}-qty`);
    const had = await page.locator("#itemCount").innerText().catch(() => "");
    await card.locator('a[id$="_addToCart"]').click();
    await soon(page, 2000, had => { const n = document.querySelector("#itemCount")?.textContent.trim(); return !!n && n !== had && !document.querySelector(".blockUI"); }, had); // the cart number in the header has changed
    await dbg(page, `pearl-${l.code}-added`);
    await closePopups(page);
    return {};
  },
  // cart: one ul#cartitem_<CODE> per product, amount in its text box
  async readCart(page) {
    await go(page, this.cartUrl);
    await closePopups(page);
    await cartShown(page);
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
    const all = rows.map(c => ({ no: /^PSF_\d+/.exec(c[1] ?? "")?.[0] ?? "", date: isoDay(c[0]), total: null, status: c[2] || null, delivery: null, lines: null, invoice: /\bINV-\d+/.exec(c[1] ?? "")?.[0] ?? null })).filter(o => o.no);
    if (!all.length) throw new Error("Pearl: no orders found on the order history page");
    if (all.some(o => !o.date)) throw new Error("Pearl: an order date could not be read");
    const oldest = all.map(o => o.date).sort()[0];
    return { from: oldest > since ? oldest : since, orders: all.filter(o => o.date >= since) };
  },
  /**
   * Written from the cart page's hidden pop-ups — NOT YET RUN on the real site (Pearl's first real robot order will be the first time).
   * Only the pop-ups named below are answered; any other screen stops the order with nothing pressed on it.
   * "Place Order" is on the cart page and what follows is a chain of pop-ups; where the order becomes final is not known,
   * so the one press is counted at "Place Order" itself. Nothing is clicked on a payment screen, ever.
   */
  async place(page, job, { press, save }) {
    const top = async () => /PSF_\d+/.exec(await page.locator("#tblHistory tbody tr td:nth-child(2)").first().innerText({ timeout: 30_000 }).catch(() => ""))?.[0] ?? null;
    await go(page, `${BASE}/Main/OrderHistory`); await closePopups(page);
    const before = await top(); // newest order before ours, to recognise ours afterwards
    await go(page, this.cartUrl); await closePopups(page); await cartShown(page);
    const said = [];
    if (job.note?.trim()) {
      const n = pearlNote(job.note);
      if (n.text) await addComment(page, n.text);
      if (n.changed) said.push(n.text ? `Note shortened for Pearl's box (30 letters, English only): "${n.text}"` : "The note could not be typed on Pearl's site (English letters and numbers only) — tell them another way");
    }
    const total = money(await page.locator(".top-container-fluid p", { hasText: /^\s*Total/i }).first().innerText().catch(() => ""));
    await save("cart before Place Order");
    await press();
    await page.locator(".order-btn a", { hasText: /^\s*Place Order\s*$/i }).click();
    // from here: no closePopups (it would click through the order pop-ups unasked)
    let delivery = null, orderNo = null, dayAsked = false, addressAsked = false;
    for (let i = 0, idle = 0; i < 10 && idle < 4 && !orderNo; i++) {
      await page.waitForTimeout(2500);
      const body = await page.locator("body").innerText().catch(() => "");
      // their own words when it has gone (seen 4 Dec 2026: "Order has been placed successfully. Your Order No is 69728" + Continue, which is left alone); the order history calls it PSF_69728
      const done = /Order has been placed successfully\.?\s*Your Order No\.? is\s*(\d{3,})/i.exec(body);
      orderNo = done ? `PSF_${done[1]}` : /PSF_\d+/.exec(body)?.[0] ?? null;
      if (orderNo) break;
      const d = page.locator(OPEN).last();
      if (!(await d.isVisible().catch(() => false))) { idle++; continue; }
      idle = 0;
      const id = (await d.getAttribute("id")) ?? "";
      const text = (await d.innerText()).replace(/\s+/g, " ").trim().slice(0, 160);
      const btn = name => d.locator("a, button").filter({ hasText: name });
      if (id === "modalAddStripe" || /stripe|card|payment|\bpay\b/i.test(text)) throw new Error(`Payment screen — nothing pressed: ${text}`);
      if (/^Your Delivery Address\b/i.test(text)) {
        // comes before the date screen (their cart script: OK only sets the address, then asks for the day). OK once, only for the one confirmed address, already ticked.
        await save("delivery address");
        const addrs = await d.locator('.addrSelection input[type="radio"]').evaluateAll(rs => rs.map(r => ({ on: r.getAttribute("aria-checked") === "true" || r.checked, text: (r.closest(".v-radio")?.querySelector("label")?.innerText ?? "").trim() })));
        const ok = d.locator("button").filter({ hasText: /^\s*ok\s*$/i });
        if (addressAsked || delivery || addrs.length !== 1 || !addrs[0].on || !ADDRESSES.includes(plain(addrs[0].text)) || (await ok.count()) !== 1)
          throw Object.assign(new Error(`Pearl's delivery address screen does not show the one address Crew knows, already ticked (it shows: ${addrs.map(a => `${a.text}${a.on ? " ✓" : ""}`).join(" | ") || "none"}) — nothing pressed on it, nothing was ordered`),
            { why: { reason: "delivery_address", who: "owner", ordered: "no", said: addrs.map(a => a.text).join(" | ").slice(0, 300) } });
        addressAsked = true;
        await ok.click();
      } else if (id === "modalPickupDelivery") {
        await save("delivery or pick-up");
        if (!(await d.locator("#cbDelivery").isChecked())) await d.locator('label[for="cbDelivery"]').click();
        await btn(/^\s*continue\s*$/i).click();
      } else if (id === "modalDeliveryDate") {
        // the days are coloured a moment after the screen opens (4 Dec 2026: read too early, every day looked closed) — wait for the colours
        await d.locator(".datepicker--cell-day.bgGreen, .datepicker--cell-day.bgRed").first().waitFor({ timeout: 15_000 }).catch(() => {});
        const cells = await d.locator(".datepicker--cell-day").evaluateAll(cs => cs.map((c, i) => ({ i, cls: c.className, d: Number(c.dataset.date), m: Number(c.dataset.month), y: Number(c.dataset.year) })));
        // no colours at all = the days never loaded: nothing can be told from it, so nothing is chosen (read like this on 4 Dec 2026 it said "no day is open")
        if (!cells.some(c => /\bbg(Green|Red)\b/.test(c.cls))) { await save("delivery date without its colours"); throw Object.assign(new Error("Pearl's date screen did not load which days are open — nothing pressed, nothing was ordered"), { why: { reason: "site_down", who: "retry", ordered: "no" } }); }
        if (delivery) throw new Error(`Pearl's date screen came up a second time — nothing more pressed. It is ordered only if their order history shows it`);
        await save("delivery date");
        const must = job.expectDay ?? job.deliverOn; // expectDay: a next-delivery-only supplier — the arrival day Crew told the person
        const day = chooseDay(cells, new Date().toLocaleDateString("en-CA", { timeZone: "Australia/Sydney" }), job.expectDay ? null : job.deliverOn, job.expectDay);
        if (!day) throw new Error("Delivery date: no day could be chosen — nothing pressed");
        if (!day.selected) await d.locator(".datepicker--cell-day").nth(day.i).click();
        if (must) { // the day asked for in Crew must be the one the calendar now holds, and the only one
          await page.waitForTimeout(500);
          const held = await d.locator(".datepicker--cell-day.-selected-").evaluateAll(cs => cs.map(c => `${c.dataset.year}-${String(Number(c.dataset.month) + 1).padStart(2, "0")}-${String(c.dataset.date).padStart(2, "0")}`));
          if (held.length !== 1 || held[0] !== must) throw Object.assign(new Error(`Pearl's calendar did not take ${dayName(must)} (it holds ${held.map(dayName).join(", ") || "no day"}) — the date screen was left open, nothing was ordered`), { why: { ...(job.expectDay ? { who: "retry" } : {}), ordered: "no", day: { asked: must, offered: day.offered ?? [], site: held[0] ?? null } } });
          await save("delivery date chosen");
        }
        delivery = day.iso;
        await btn(/^\s*continue\s*$/i).click();
      } else if (/^Confirm delivery date\b/i.test(text)) {
        // their own question after the date screen (their cart script: "Is <b>December 5, 2026 …</b> correct?" — cancel / Yes). Yes once, only for the day just chosen.
        const said = /\bIs (\w+ \d{1,2}, \d{4})\b/.exec(text)?.[1], t = said ? new Date(`${said} UTC`) : null, iso = t && !isNaN(t) ? t.toISOString().slice(0, 10) : null;
        await save("confirm delivery date");
        const yes = d.locator("button").filter({ hasText: /^\s*yes\s*$/i });
        if (dayAsked || !delivery || iso !== delivery || (await yes.count()) !== 1) throw new Error(`Pearl asked "${text}"${delivery ? ` but the day chosen was ${dayName(delivery)}` : ""} — nothing pressed on it. It is ordered only if their order history shows it`);
        dayAsked = true;
        await yes.click();
      } else if (id === "modalOrderIn") {
        await save("order-in items");
        await btn(/^\s*yes\s*$/i).click();
      } else {
        await save("unexpected screen");
        throw new Error(`A screen Crew does not know came up after "Place Order" — nothing pressed on it: ${text}`);
      }
    }
    // a screen still open is not "finished": nothing was pressed on it. Before the date screen the order cannot have gone (it is only saved after the day is confirmed).
    if (!orderNo && (await page.locator(OPEN).last().isVisible().catch(() => false))) {
      const left = (await page.locator(OPEN).last().innerText().catch(() => "")).replace(/\s+/g, " ").trim().slice(0, 160);
      await save("a screen left open");
      throw Object.assign(new Error(`A screen Crew does not know was still open after "Place Order" — nothing pressed on it: ${left}`), { why: { reason: "unknown_screen", who: "dev", said: left, ...(delivery ? {} : { ordered: "no" }) } });
    }
    await save("after the last step");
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
    await soon(page, 1500, () => [...document.querySelectorAll("button")].some(b => /^\s*(yes|ok|confirm)\s*$/i.test(b.textContent) && b.offsetParent)); // the "are you sure?" box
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
export function chooseDay(cells, today, want = null, next = null) {
  const all = cells.map(c => ({ ...c, iso: `${c.y}-${String(c.m + 1).padStart(2, "0")}-${String(c.d).padStart(2, "0")}` })); // months count from 0
  if (next) { // "next delivery only" (owner, 6 Dec 2026): only the earliest green day is ever taken, and only when it is the day Crew told the person. Never a later day to match.
    const first = all.filter(c => /\bbgGreen\b/.test(c.cls) && !/-disabled-/.test(c.cls) && c.iso >= today).sort((a, b) => a.iso.localeCompare(b.iso))[0];
    if (first?.iso !== next) throw Object.assign(new Error(`Pearl's next delivery is ${first ? dayName(first.iso) : "not shown"}, not ${dayName(next)} as Crew said — the date screen was left open, nothing was ordered`),
      { why: { reason: "delivery_day", who: "retry", ordered: "no", day: { asked: next, offered: first ? [first.iso] : [], site: first?.iso ?? null } } });
    return { ...first, selected: /-selected-/.test(first.cls), why: "the next delivery, as Crew said", offered: [first.iso] };
  }
  if (want) { // a day asked for in Crew: that day or nothing. Their cart script marks a day that can be had "bgGreen" (a past cut-off is bgRed and disabled).
    const open = all.filter(c => /\bbgGreen\b/.test(c.cls) && !/-disabled-/.test(c.cls) && c.iso >= today).sort((a, b) => a.iso.localeCompare(b.iso));
    const hit = open.filter(c => c.iso === want);
    if (hit.length !== 1) throw Object.assign(new Error(`Pearl cannot deliver on ${dayName(want)} — the days their calendar shows green: ${open.map(c => dayName(c.iso)).join(", ") || "none"}. The date screen was left open, nothing was ordered`), { why: { ordered: "no", day: { asked: want, offered: open.map(c => c.iso), site: null } } }); // their calendar comes after "Place Order", and the order only goes with its Continue and the "Yes" after it: stopping here is certainly not ordered
    return { ...hit[0], selected: /-selected-/.test(hit[0].cls), why: "the day asked for in Crew", offered: open.map(c => c.iso) };
  }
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
  await soon(page, 1000, text => document.querySelector("#commentHolder")?.value.includes(text), text);
  if (!(await page.locator("#commentHolder").inputValue()).includes(text)) throw Object.assign(new Error(`The delivery comment "${text}" did not go into Pearl's box — nothing ordered`), { why: { note: { limit: 30, kept: "" } } });
}

// Instead of a fixed pause: go on as soon as the thing is on the page, and never wait longer than the pause that stood here before
// (so a page is read no earlier than something present, and no later than it used to be).
const soon = (page, ms, fn, arg) => page.waitForFunction(fn, arg, { timeout: ms }).catch(() => {});
// the cart has drawn: as many lines as the number in the header, each with its amount. An empty cart has no such number — it waits the full old pause.
const cartShown = page => soon(page, 1500, () => { const n = Number(document.querySelector("#itemCount")?.textContent), rows = [...document.querySelectorAll('ul[id^="cartitem_"]')];
  return n > 0 && rows.length === n && rows.every(r => r.querySelector("input.cartWidth")?.value) && !document.querySelector(".blockUI"); });

// after login Pearl shows notices (alcohol warning, cut-off time, notice board, specials)
async function closePopups(page) {
  for (let i = 0; i < 6; i++) {
    const b = page.locator('.modal.in button:visible, .modal.show button:visible, .modal.in a.blue-border-btn:visible, .modal.show a.blue-border-btn:visible')
      .filter({ hasText: /^(accept|continue|ok|close)$/i }).first();
    if (!(await b.isVisible().catch(() => false))) break;
    await b.click().catch(() => {}); await page.waitForTimeout(500);
  }
}
