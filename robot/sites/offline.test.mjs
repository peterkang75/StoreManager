// Runs the site scripts against pages saved in out/ (no supplier site is contacted: every request is answered from disk or dropped).
//   node sites/offline.test.mjs          skips a site whose saved page is missing
import { chromium } from "playwright-core";
import assert from "node:assert/strict";
import fs from "node:fs";
import { SITES } from "./index.mjs";
process.env.ROBOT_KEEP = "0"; // nothing here may write over the pages kept from real orders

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
// Pearl's order steps on a made-up page with the real pop-up ids (the real ones have never been run): it goes through by itself, stops at a card screen or an unknown one
{
  const modal = (id, body) => `<div id="${id}" class="modal" style="display:none">${body}</div>`;
  const show = (hide, id) => `document.getElementById('${hide}').style.display='none';${id ? `document.getElementById('${id}').style.display='block'` : "document.body.insertAdjacentHTML('beforeend','<p>Thank you. Order PSF_70001 received</p>')"}`;
  const cart = last => `<div class="top-container-fluid"><p>Total: <span>$617.68</span></p></div><div class="order-btn"><a href="#">Back</a><a href="javascript:;" onclick="document.getElementById('modalPickupDelivery').style.display='block'">Place Order</a></div>`
    + modal("modalPickupDelivery", `<input type="checkbox" id="cbDelivery"><label for="cbDelivery">Delivery</label><a href="javascript:;">Back</a><a href="javascript:;" onclick="if(cbDelivery.checked){${show("modalPickupDelivery", "modalDeliveryDate")}}">Continue</a>`)
    + modal("modalDeliveryDate", `<div class="datepicker--cell datepicker--cell-day -disabled-" data-date="1" data-month="0" data-year="2099">1</div><div class="datepicker--cell datepicker--cell-day" data-date="2" data-month="0" data-year="2099" onclick="this.dataset.hit=1">2</div><a href="javascript:;">BACK</a><a href="javascript:;" onclick="if(document.querySelector('[data-hit]')){${show("modalDeliveryDate", last)}}">CONTINUE</a>`)
    + modal("modalAddStripe", `Enter Payment Details <button id="stripe-ls-submit" onclick="document.title='PAID'">Pay</button>`)
    + modal("modalSurprise", `Are you sure about something new? <button onclick="document.title='CLICKED'">OK</button>`);
  const run = async last => {
    const ctx = await browser.newContext();
    await ctx.route("**/*", route => route.fulfill({ contentType: "text/html", body: /OrderHistory/.test(route.request().url()) ? `<table id="tblHistory"><tbody><tr><td>03/12/2026</td><td>PSF_69195 /- INV-84281</td></tr></tbody></table>` : cart(last) }));
    const page = await ctx.newPage();
    const seen = [];
    let pressed = 0, r, err;
    try { r = await SITES.pearl.place(page, { note: null }, { press: async () => { pressed++; }, save: async label => { seen.push(label); } }); } catch (e) { err = e.message; }
    const title = await page.title(); await ctx.close();
    return { r, err, seen, pressed, title };
  };
  const ok = await run("");
  assert.deepEqual(ok.r, { orderNo: "PSF_70001", total: 617.68, delivery: "2099-01-02", message: null });
  assert.deepEqual([ok.seen, ok.pressed], [["cart before Place Order", "delivery or pick-up", "delivery date", "after the last step"], 1]);
  const pay = await run("modalAddStripe"); // a card screen: stop, nothing pressed on it
  assert.match(pay.err, /Payment screen — nothing pressed/); assert.equal(pay.title, "");
  const odd = await run("modalSurprise"); // a pop-up nobody has seen: nothing pressed on it
  assert.match(odd.err, /does not know came up after "Place Order" — nothing pressed on it/); assert.equal(odd.title, "");
  console.log("pearl order steps ok (made-up page)");
}
// Nippon: the real checkout page kept from the last real order (out/step-nippon-1.html) (no site contacted) — the boxes are found, delivery ticked, the comment read back
if (has("step-nippon-1.html")) {
  const at = await SITES.nippon.setNote(await saved(() => "step-nippon-1.html"), "Test order, Please cancel");
  assert.deepEqual([at.ship, at.comment], ["advanced|7", "Test order, Please cancel"]);
  assert.ok(at.lines.length > 0 && at.lines.every(l => l.code && l.qty > 0)); assert.match(at.total, /^\$\d/); // the page is overwritten by every real order
  assert.match(at.delivery, /^\d\d-\d\d-\d{4}$/);
  console.log("nippon checkout page ok:", JSON.stringify(at));
}
// Nippon's order step on a made-up checkout with the real page's names (Confirm Order itself has never been pressed): one press, order read from the history
{
  const NOTE = "Leave at the back door, thanks";
  const run = async ({ note = NOTE, box = `<textarea name="comments"></textarea>`, qty = 1, said = note, during } = {}) => {
    const ctx = await browser.newContext();
    let posted = null;
    const row = (no, date, total) => `<tr><td class="order_id"><a href="https://www.nipponfoodsupplies.com.au/account/order/${no}">Order #${no}</a></td><td class="status">New</td><td class="date">${date}</td><td class="total">${total}</td></tr>`;
    await ctx.route("**/*", route => {
      const r = route.request(), u = new URL(r.url()).pathname;
      if (r.method() === "POST") { posted = (posted ?? 0) + 1; return route.fulfill({ contentType: "text/html", body: "<p>Thank you</p>" }); }
      const body = u === "/account/order" ? `<table class="orders"><tbody>${posted ? row(536999, "03-12-2026", "$15.50") : ""}${row(536152, "30-11-2026", "$221.60")}</tbody></table>`
        : /\/account\/order\/\d+/.test(u) ? `<table><tr><td class="comments">Delivery Date Requested: 07-12-2026 ${said ?? ""}</td></tr></table>`
        : `<form class="search" method="post" action="/search"><input type="submit" value="Search"></form><form class="checkout" method="post" action="/checkout">
            <input type="radio" name="shipping_method" value="advanced|7"><input type="radio" name="shipping_method" value="pick_up|pick_up"><input readonly name="delivery_date" id="delivery_date" value="04-12-2026">
            <table class="cart"><tbody><tr class="item"><td class="product"><div class="code"><div class="value">AB70013</div></div></td><td class="quantity">${qty}</td></tr></tbody><tfoot><tr class="total"><td class="value">$15.50</td></tr></tfoot></table>
            ${box}<input type="submit" value="Confirm Order"></form>`;
      return route.fulfill({ contentType: "text/html", body });
    });
    const page = await ctx.newPage();
    let pressed = 0, r, err; const seen = [];
    try { r = await SITES.nippon.place(page, { note, lines: [{ code: "AB70013", qty: 1 }] }, { press: async () => { pressed++; }, save: async l => { seen.push(l); if (l === "checkout before Confirm Order") await during?.(page); } }); } catch (e) { err = e.message; }
    await ctx.close();
    return { r, err, pressed, posted, seen };
  };
  const ok = await run();
  assert.deepEqual([ok.r, ok.pressed, ok.posted], [{ orderNo: "536999", total: 15.5, delivery: "2026-12-07", message: null }, 1, 1]);
  assert.deepEqual(ok.seen, ["checkout before Confirm Order", "after Confirm Order"]);
  const none = { pressed: 0, posted: null }, pick = ({ pressed, posted }) => ({ pressed, posted });
  const empty = await run({ note: null }); // no note in Crew: the box must be empty, and the order goes
  assert.deepEqual([empty.r?.orderNo, empty.r?.message, empty.pressed], ["536999", null, 1]);
  const nobox = await run({ box: "" }); // no comment box: nothing pressed
  assert.match(nobox.err, /expected one order comment box, found 0/); assert.deepEqual(pick(nobox), none);
  const cut = await run({ box: `<textarea name="comments" maxlength="10"></textarea>` }); // the site shortened the note: nothing pressed, and it says what the box holds
  assert.match(cut.err, /reads "Leave at t" instead of the Crew note "Leave at the back door, thanks"/); assert.deepEqual(pick(cut), none);
  const more = await run({ qty: 6 }); // the checkout lists another amount than the order
  assert.match(more.err, /does not match the order: AB70013 qty 6/); assert.deepEqual(pick(more), none);
  const wiped = await run({ during: page => page.locator('textarea[name="comments"]').fill("") }); // the comment went missing right before the button
  assert.match(wiped.err, /changed just before the button \(comment ""/); assert.deepEqual(pick(wiped), none);
  const lost = await run({ said: "" }); // ordered, but their order page does not show the note: said, not hidden
  assert.match(lost.r.message, /Order 536999 went in, but the note does not show/); assert.equal(lost.pressed, 1);
  console.log("nippon order step ok (made-up page)");
}
// Green Star's login on a made-up page with the real screen's names: password form only, the agreement box only when the site asks, never "Send"
{
  const run = async ({ needTick = false, wrong = false, send = false } = {}) => {
    const ctx = await browser.newContext();
    await ctx.route("**/*", route => route.fulfill({ contentType: "text/html", body: `<uni-page data-page="pages/login/pwLogin">
      <input type="text"><input type="password">${send ? `<uni-button onclick="document.title='SENT'">Send</uni-button>` : ""}
      <uni-button class="login-btn" onclick="login()">Login</uni-button><div class="dealBox"><uni-image class="checked-image" onclick="window.ticked=1">[ ]</uni-image></div></uni-page><uni-toast></uni-toast>
      <script>
        const out = () => { if (!localStorage["gsf-token"] && !location.hash.includes("login/")) location.hash = "#/pages/login/index"; };
        addEventListener("hashchange", out); out();
        function login() { const say = t => document.querySelector("uni-toast").textContent = t;
          if (${needTick} && !window.ticked) return say("Please read and agree to the agreement first!");
          if (${wrong}) return say("Incorrect password");
          localStorage["gsf-token"] = "t"; location.hash = "#/pages/home/index"; }
      </script>` }));
    const page = await ctx.newPage();
    const asked = [], reported = [];
    let r, err;
    try { r = await SITES.greenstar.ensureLogin(page, Object.assign(async () => { asked.push(1); return { login: "0400000000", password: "x" }; }, { report: async ok => { reported.push(ok); } })); } catch (e) { err = e.message; }
    const title = await page.title(); await ctx.close();
    return { r, err, asked: asked.length, reported, title };
  };
  assert.deepEqual(await run(), { r: { ticked: false }, err: undefined, asked: 1, reported: [true], title: "" });
  const tick = await run({ needTick: true }); assert.deepEqual([tick.err, tick.r], [undefined, { ticked: true }]);
  const bad = await run({ wrong: true });
  assert.match(bad.err, /login was refused: "Incorrect password"/); assert.deepEqual(bad.reported, [false]);
  const odd = await run({ send: true }); // a "Send" button on the screen: not the password form — the login is not even asked for
  assert.match(odd.err, /password login form was not found/); assert.deepEqual([odd.asked, odd.title], [0, ""]);
  console.log("greenstar login ok (made-up page)");
}
await browser.close();
