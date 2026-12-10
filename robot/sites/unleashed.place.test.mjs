// Escalate's order step against a made-up final page (no supplier site is contacted).   node sites/unleashed.place.test.mjs
import { chromium } from "playwright-core";
import assert from "node:assert/strict";
import { SITES } from "./index.mjs";

const browser = await chromium.launch({ channel: "chrome", headless: true });
const history = nos => nos.map(n => `<unl-order-history-row><div class="so-number-cell">${n.split(" ")[0]}</div><div class="total-cell">${n.split(" ")[1] ?? "203.72"}</div></unl-order-history-row>`).join("");
const row = (code, qty) => `<unl-shopping-cart-row><div class="description-cell"><div class="cart-cell-header" title="${code}">${code}</div></div><div class="quantity-cell"><div class="cart-cell-header">Quantity</div><div class="cart-value-label">${qty}</div></div></unl-shopping-cart-row>`;
// kind: "" the page as read on 10 Dec 2026 | "two" a second saved address | "post" another postcode | "off" the button stays off | "silent" nothing shown after the press | "thanks" what the real site does: its thank-you page with no number, then a Pending line in the order history
const confirm = (kind, rows) => `<select name="deliveryAddress" id="deliveryAddress" onchange="postCode.value='${kind === "post" ? "2000" : "2217"}';${kind === "off" ? "" : "go.disabled=false;"}">
  <option value="1: null">-- Select an Address --</option><option value="0: Object">-- Create a New Address --</option><option disabled></option><option value="3: Object">Olitin Pty Ltd T/A Sushime</option>${kind === "two" ? `<option value="4: Object">Somewhere Else</option>` : ""}</select>
  <input id="postCode" disabled><input id="customerReference"><input id="requiredDate" placeholder="yyyy-mm-dd"><textarea id="comments"></textarea>${rows}
  <div>SUB TOTAL (excl. tax)</div><div>778.28</div><div>TAX</div><div>53.05</div><div>TOTAL</div><div>831.33</div>
  <button type="button" disabled onclick="document.title+='STANDING'"> Make this a Standing Order </button>
  <button type="submit" id="go" disabled onclick="document.title+='PLACED';${kind === "silent" ? "" : kind === "thanks" ? "document.body.insertAdjacentHTML('beforeend','<h2>Thank You For Your Order</h2>')" : "document.body.insertAdjacentHTML('beforeend','<p>Thank you, your order SO-00046100 has been placed</p>')"}">Place Order Now</button>`;
const want = [{ code: "AA-1", qty: 2 }, { code: "BB-2", qty: 20 }];
const run = async (kind, { rows = want, job = {} } = {}) => {
  const ctx = await browser.newContext(); let reads = 0;
  await ctx.route("**/*", route => route.fulfill({ contentType: "text/html", body: /orderHistory/.test(route.request().url()) ? history([...(kind === "thanks" && reads++ ? ["Pending 831.33"] : []), "SO-00046040", "SO-00045990"]) : confirm(kind, rows.map(l => row(l.code, l.qty)).join("")) }));
  const page = await ctx.newPage(), seen = [];
  let pressed = 0, r, err, why;
  try { r = await SITES.unleashed.place(page, { note: null, deliverOn: null, lines: want, ...job }, { press: async () => { pressed++; }, save: async l => { seen.push(l); } }); } catch (e) { err = e.message; why = e.why; }
  const title = await page.title(); await ctx.close();
  return { r, err, why, pressed, seen, title };
};
const ok = await run("");
assert.deepEqual([ok.r, ok.pressed, ok.title], [{ orderNo: "SO-00046100", total: 831.33, delivery: null, message: null }, 1, "PLACED"]); // pressed once, never the standing-order button; an old SO number is not taken for ours
assert.deepEqual(ok.seen, ["final page before Place Order Now", "after Place Order Now"]);
const noted = await run("", { job: { note: "Back door please", deliverOn: "2099-01-06" } }); assert.deepEqual([noted.r?.orderNo, noted.r?.delivery, noted.pressed], ["SO-00046100", "2099-01-06", 1]);
for (const kind of ["two", "post"]) { const r = await run(kind); assert.match(r.err, /address.*nothing pressed, nothing was ordered/); assert.deepEqual([r.pressed, r.title, r.why.reason, r.why.ordered], [0, "", "delivery_address", "no"]); }
const diff = await run("", { rows: [{ code: "AA-1", qty: 2 }, { code: "BB-2", qty: 2 }] }); assert.match(diff.err, /final page does not match the order/); assert.deepEqual([diff.pressed, diff.title], [0, ""]);
const extra = await run("", { rows: [...want, { code: "CC-3", qty: 1 }] }); assert.match(extra.err, /final page does not match the order/); assert.equal(extra.pressed, 0);
const off = await run("off"); assert.match(off.err, /switched off.*nothing pressed/); assert.deepEqual([off.pressed, off.title], [0, ""]);
const silent = await run("silent"); assert.match(silent.err, /No order number seen/); assert.equal(silent.pressed, 1); // pressed once (the page is then their order history), unclear: settled from their order history, never pressed again
const thanks = await run("thanks"); assert.deepEqual([thanks.r, thanks.pressed], [{ orderNo: "Pending 831.33", total: 831.33, delivery: null, message: null }, 1]); // the real site, 10 Dec 2026
console.log("escalate order step ok (made-up page)");
await browser.close();
