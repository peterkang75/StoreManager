// Runs the site scripts against pages saved in out/ (no supplier site is contacted: every request is answered from disk or dropped).
//   node sites/offline.test.mjs          skips a site whose saved page is missing
import { chromium } from "playwright-core";
import assert from "node:assert/strict";
import fs from "node:fs";
import { SITES } from "./index.mjs";

const out = new URL("../out/", import.meta.url).pathname;
const browser = await chromium.launch({ channel: "chrome", headless: true });
/** A page where every address shows the saved file picked by `pick(url)`. */
async function saved(pick) {
  const ctx = await browser.newContext();
  await ctx.route("**/*", route => {
    const r = route.request();
    if (r.resourceType() !== "document") return route.abort();
    const f = pick(r.url());
    return f && fs.existsSync(out + f) ? route.fulfill({ contentType: "text/html", body: fs.readFileSync(out + f) }) : route.abort();
  });
  return ctx.newPage();
}
const has = f => fs.existsSync(out + f) || (console.log("skip (no saved page):", f), false);
const opts = { since: "2000-01-01", known: new Set(), save: async () => {} };

// cart prices, from the carts saved on the 2 Dec trial (one test item each)
for (const [name, file, code, price] of [["nippon", "trial-nippon-cart.html", "AB70013", 15.5], ["unleashed", "trial-unleashed-cart.html", "PT-BND20", 44.95], ["pearl", "trial-pearl-cart.html", "FWASCUTTX1", 28]]) {
  if (!has(file)) continue;
  const cart = await SITES[name].readCart(await saved(() => file));
  assert.equal(cart.length, 1, name); assert.equal(cart[0].code, code); assert.equal(cart[0].price, price, `${name} price`);
  console.log(name, "cart price ok");
}
// order history, from the pages the robot saves on every read
for (const name of Object.keys(SITES)) {
  if (!has(`orders-${name}-list.html`)) continue;
  const page = await saved(url => (SITES[name].isOrderPage?.(url) ? `orders-${name}-detail.html` : `orders-${name}-list.html`));
  let r;
  try { r = await SITES[name].readOrders(page, opts); } catch (e) { console.log(name, "orders:", String(e.message).split("\n")[0]); continue; }
  assert.ok(r.orders.length > 0, name);
  for (const o of r.orders) { assert.match(o.date, /^\d{4}-\d\d-\d\d$/, `${name} ${o.no} date`); assert.ok(o.no, name); }
  console.log(name, "orders ok:", r.orders.length, JSON.stringify(r.orders[0]));
}
// Pearl's order steps on a made-up page with the real pop-up ids (the real ones have never been run): order of presses, stops
{
  const modal = (id, body) => `<div id="${id}" class="modal" style="display:none">${body}</div>`;
  const show = (hide, id) => `document.getElementById('${hide}').style.display='none';${id ? `document.getElementById('${id}').style.display='block'` : "document.body.insertAdjacentHTML('beforeend','<p>Thank you. Order PSF_70001 received</p>')"}`;
  const cart = last => `<div class="top-container-fluid"><p>Total: <span>$617.68</span></p></div><div class="order-btn"><a href="#">Back</a><a href="javascript:;" onclick="document.getElementById('modalPickupDelivery').style.display='block'">Place Order</a></div>`
    + modal("modalPickupDelivery", `<input type="checkbox" id="cbDelivery"><label for="cbDelivery">Delivery</label><a href="javascript:;">Back</a><a href="javascript:;" onclick="if(cbDelivery.checked){${show("modalPickupDelivery", "modalDeliveryDate")}}">Continue</a>`)
    + modal("modalDeliveryDate", `<div class="datepicker--cell datepicker--cell-day -disabled-" data-date="1" data-month="0" data-year="2099">1</div><div class="datepicker--cell datepicker--cell-day" data-date="2" data-month="0" data-year="2099" onclick="this.dataset.hit=1">2</div><a href="javascript:;">BACK</a><a href="javascript:;" onclick="if(document.querySelector('[data-hit]')){${show("modalDeliveryDate", last)}}">CONTINUE</a>`)
    + modal("modalAddStripe", `Enter Payment Details <button id="stripe-ls-submit" onclick="document.title='PAID'">Pay</button>`);
  const run = async (last, step) => {
    const ctx = await browser.newContext();
    await ctx.route("**/*", route => route.fulfill({ contentType: "text/html", body: /OrderHistory/.test(route.request().url()) ? `<table id="tblHistory"><tbody><tr><td>03/12/2026</td><td>PSF_69195 /- INV-84281</td></tr></tbody></table>` : cart(last) }));
    const page = await ctx.newPage();
    const seen = [];
    const gate = Object.assign(async (label, next) => { seen.push(label); await step?.(label, next); }, { save: async () => {} });
    let pressed = 0, r, err;
    try { r = await SITES.pearl.place(page, { note: null }, { press: async () => { pressed++; }, step: gate }); } catch (e) { err = e.message; }
    const title = await page.title(); await ctx.close();
    return { r, err, seen, pressed, title };
  };
  const ok = await run("");
  assert.deepEqual(ok.r, { orderNo: "PSF_70001", total: 617.68, delivery: "2099-01-02", message: null });
  assert.deepEqual([ok.seen, ok.pressed], [["Cart is ready", "Delivery or pick-up", "Delivery date"], 1]);
  const pay = await run("modalAddStripe"); // a card screen: stop, nothing pressed on it
  assert.match(pay.err, /Payment screen — nothing pressed/); assert.equal(pay.title, "");
  const stop = await run("", label => { if (label === "Cart is ready") throw new Error("Stopped by a person"); });
  assert.deepEqual([stop.err, stop.pressed], ["Stopped by a person", 0]); // stopped before the button: the press was never counted
  console.log("pearl order steps ok (made-up page)");
}
// Nippon: the real checkout page as saved on 3 Dec (no site contacted) — the boxes are found, delivery ticked, the comment read back
if (has("nippon-checkout.html")) {
  const at = await SITES.nippon.setNote(await saved(() => "nippon-checkout.html"), "Test order, Please cancel");
  assert.deepEqual([at.ship, at.comment], ["advanced|7", "Test order, Please cancel"]);
  assert.ok(at.lines.length > 0 && at.lines.every(l => l.code && l.qty > 0)); assert.match(at.total, /^\$\d/); // the page is overwritten by every real order
  assert.match(at.delivery, /^\d\d-\d\d-\d{4}$/);
  console.log("nippon checkout page ok:", JSON.stringify(at));
}
// Nippon's order step on a made-up checkout with the real page's names (Confirm Order itself has never been pressed): one press, order read from the history
{
  const { NIPPON_TEST_NOTE: NOTE } = await import("./nippon.mjs");
  const run = async ({ note = NOTE, box = `<textarea name="comments"></textarea>`, qty = 1, step } = {}) => {
    const ctx = await browser.newContext();
    let posted = null;
    const row = (no, date, total) => `<tr><td class="order_id"><a href="https://www.nipponfoodsupplies.com.au/account/order/${no}">Order #${no}</a></td><td class="status">New</td><td class="date">${date}</td><td class="total">${total}</td></tr>`;
    await ctx.route("**/*", route => {
      const r = route.request(), u = new URL(r.url()).pathname;
      if (r.method() === "POST") { posted = (posted ?? 0) + 1; return route.fulfill({ contentType: "text/html", body: "<p>Thank you</p>" }); }
      const body = u === "/account/order" ? `<table class="orders"><tbody>${posted ? row(536999, "03-12-2026", "$15.50") : ""}${row(536152, "30-11-2026", "$221.60")}</tbody></table>`
        : /\/account\/order\/\d+/.test(u) ? `<table><tr><td class="comments">Delivery Date Requested: 07-12-2026 ${NOTE}</td></tr></table>`
        : `<form class="search" method="post" action="/search"><input type="submit" value="Search"></form><form class="checkout" method="post" action="/checkout">
            <input type="radio" name="shipping_method" value="advanced|7"><input type="radio" name="shipping_method" value="pick_up|pick_up"><input readonly name="delivery_date" id="delivery_date" value="04-12-2026">
            <table class="cart"><tbody><tr class="item"><td class="product"><div class="code"><div class="value">AB70013</div></div></td><td class="quantity">${qty}</td></tr></tbody><tfoot><tr class="total"><td class="value">$15.50</td></tr></tfoot></table>
            ${box}<input type="submit" value="Confirm Order"></form>`;
      return route.fulfill({ contentType: "text/html", body });
    });
    const page = await ctx.newPage();
    let pressed = 0, r, err; const seen = [];
    try { r = await SITES.nippon.place(page, { note, lines: [{ code: "AB70013", qty: 1 }] }, { press: async () => { pressed++; }, step: async (l, n) => { seen.push(l); await step?.(page, l, n); } }); } catch (e) { err = e.message; }
    await ctx.close();
    return { r, err, pressed, posted, seen };
  };
  const ok = await run();
  assert.deepEqual([ok.r, ok.pressed, ok.posted], [{ orderNo: "536999", total: 15.5, delivery: "2026-12-07", message: null }, 1, 1]);
  assert.deepEqual(ok.seen, ['Checkout is ready: AB70013×1 · total $15.50 · delivery 04-12-2026 · comment "Test order, Please cancel"']);
  const none = { pressed: 0, posted: null }, pick = ({ pressed, posted }) => ({ pressed, posted });
  const other = await run({ note: "Please deliver Friday" }); // any order but the agreed test: refused before anything
  assert.match(other.err, /allows test orders only for now, and the note of this order reads "Please deliver Friday"/); assert.deepEqual(pick(other), none);
  const dots = await run({ note: "test order. please cancel." }); // the owner's own punctuation: same words, so it goes — written the way Nippon asked
  assert.deepEqual([dots.r?.orderNo, dots.pressed, dots.seen[0].includes('comment "Test order, Please cancel"')], ["536999", 1, true]);
  const nobox = await run({ box: "" }); // no comment box: nothing pressed
  assert.match(nobox.err, /expected one order comment box, found 0/); assert.deepEqual(pick(nobox), none);
  const cut = await run({ box: `<textarea name="comments" maxlength="10"></textarea>` }); // the site shortened the comment: nothing pressed
  assert.match(cut.err, /did not go in as written/); assert.deepEqual(pick(cut), none);
  const more = await run({ qty: 6 }); // the checkout lists another amount than the order
  assert.match(more.err, /does not match the order: AB70013 qty 6/); assert.deepEqual(pick(more), none);
  const wiped = await run({ step: page => page.locator('textarea[name="comments"]').fill("") }); // the comment went missing while the owner looked
  assert.match(wiped.err, /changed while waiting — not pressed/); assert.deepEqual(pick(wiped), none);
  const halt = await run({ step: () => { throw new Error("Stopped by a person"); } });
  assert.deepEqual([halt.err, pick(halt)], ["Stopped by a person", none]);
  console.log("nippon order step ok (made-up page)");
}
await browser.close();
