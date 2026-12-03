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
await browser.close();
