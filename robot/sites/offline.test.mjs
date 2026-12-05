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
    + modal("modalDeliveryDate", `<div class="datepicker--cell datepicker--cell-day -disabled-" data-date="1" data-month="0" data-year="2099">1</div><div class="datepicker--cell datepicker--cell-day" data-date="2" data-month="0" data-year="2099" onclick="this.dataset.hit=1">2</div><div class="datepicker--cell datepicker--cell-day bgRed -disabled-" data-date="5" data-month="0" data-year="2099">5</div><div class="datepicker--cell datepicker--cell-day bgGreen" data-date="6" data-month="0" data-year="2099" onclick="if(!window.DEAF){document.querySelectorAll('.-selected-').forEach(c=>c.classList.remove('-selected-'));this.classList.add('-selected-');this.dataset.hit=1}">6</div><div class="datepicker--cell datepicker--cell-day bgGreen" data-date="8" data-month="0" data-year="2099">8</div><a href="javascript:;">BACK</a><a href="javascript:;" onclick="if(document.querySelector('[data-hit]')){${show("modalDeliveryDate", last)}}">CONTINUE</a>`)
    + `<div id="${/^ask/.test(last) ? last : "ask"}" class="jconfirm-box" style="display:none">Confirm delivery date Is <b>January ${last === "ask7" ? 7 : 6}, 2099 <br> R1 (Kogarah) Dispatch Time 5am</b> correct? <button onclick="document.title='CANCELLED'">cancel</button><button onclick="document.title+='YES';${show(/^ask/.test(last) ? last : "ask", "")}">Yes</button></div>`
    + modal("modalAddStripe", `Enter Payment Details <button id="stripe-ls-submit" onclick="document.title='PAID'">Pay</button>`)
    + modal("modalSurprise", `Are you sure about something new? <button onclick="document.title='CLICKED'">OK</button>`);
  const run = async (last, deliverOn = null, deaf = false, expectDay = null) => {
    const ctx = await browser.newContext(); if (deaf) await ctx.addInitScript(() => { window.DEAF = true; });
    await ctx.route("**/*", route => route.fulfill({ contentType: "text/html", body: /OrderHistory/.test(route.request().url()) ? `<table id="tblHistory"><tbody><tr><td>03/12/2026</td><td>PSF_69195 /- INV-84281</td></tr></tbody></table>` : cart(last) }));
    const page = await ctx.newPage();
    const seen = [];
    let pressed = 0, r, err;
    let why;
    try { r = await SITES.pearl.place(page, { note: null, deliverOn, expectDay }, { press: async () => { pressed++; }, save: async label => { seen.push(label); } }); } catch (e) { err = e.message; why = e.why; }
    const title = await page.title(); await ctx.close();
    return { r, err, seen, pressed, title, why };
  };
  const ok = await run("");
  assert.deepEqual(ok.r, { orderNo: "PSF_70001", total: 617.68, delivery: "2099-01-02", message: null });
  assert.deepEqual([ok.seen, ok.pressed], [["cart before Place Order", "delivery or pick-up", "delivery date", "after the last step"], 1]);
  const pay = await run("modalAddStripe"); // a card screen: stop, nothing pressed on it
  assert.match(pay.err, /Payment screen — nothing pressed/); assert.equal(pay.title, "");
  const odd = await run("modalSurprise"); // a pop-up nobody has seen: nothing pressed on it
  assert.match(odd.err, /does not know came up after "Place Order" — nothing pressed on it/); assert.equal(odd.title, "");
  // a day asked for in Crew: that green day is clicked, their "Is … correct?" is answered Yes once; a day that is not green, a calendar that does not take it, or a question naming another day: nothing more pressed
  const day = await run("ask", "2099-01-06");
  assert.deepEqual([day.r, day.title, day.pressed], [{ orderNo: "PSF_70001", total: 617.68, delivery: "2099-01-06", message: null }, "YES", 1]);
  assert.deepEqual(day.seen, ["cart before Place Order", "delivery or pick-up", "delivery date", "delivery date chosen", "confirm delivery date", "after the last step"]);
  for (const no of ["2099-01-05", "2099-01-02", "2099-01-09"]) { const r = await run("ask", no); assert.match(r.err, /Pearl cannot deliver on \w{3} \d Jan — the days their calendar shows green: Tue 6 Jan, Thu 8 Jan\. The date screen was left open, nothing was ordered/); assert.equal(r.title, "");
    assert.deepEqual(r.why, { ordered: "no", day: { asked: no, offered: ["2099-01-06", "2099-01-08"], site: null } }); } // certainly not ordered, with the days their calendar would take
  const deaf = await run("ask", "2099-01-06", true); assert.deepEqual(deaf.why, { ordered: "no", day: { asked: "2099-01-06", offered: ["2099-01-06", "2099-01-08"], site: null } }); assert.match(deaf.err, /calendar did not take Tue 6 Jan \(it holds no day\)/); assert.equal(deaf.title, "");
  const other = await run("ask7", "2099-01-06"); assert.match(other.err, /Pearl asked "Confirm delivery date Is January 7, 2099.* but the day chosen was Tue 6 Jan — nothing pressed on it/); assert.equal(other.title, "");
  // next delivery only (expectDay): the earliest green day is taken when it is the day Crew said; otherwise it stops before their "Is … correct?" — a later green day is never clicked to match
  const nxt = await run("ask", null, false, "2099-01-06"); assert.deepEqual([nxt.r?.delivery, nxt.title, nxt.pressed], ["2099-01-06", "YES", 1]);
  const late = await run("ask", null, false, "2099-01-08"); assert.match(late.err, /Pearl's next delivery is Tue 6 Jan, not Thu 8 Jan as Crew said — the date screen was left open, nothing was ordered/); assert.equal(late.title, "");
  assert.deepEqual(late.why, { reason: "delivery_day", who: "retry", ordered: "no", day: { asked: "2099-01-08", offered: ["2099-01-06"], site: "2099-01-06" } });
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
  const run = async ({ note = NOTE, box = `<textarea name="comments"></textarea>`, qty = 1, said = note, during, deliverOn = null, deaf = false } = {}) => {
    const ctx = await browser.newContext();
    let posted = null;
    const row = (no, date, total) => `<tr><td class="order_id"><a href="https://www.nipponfoodsupplies.com.au/account/order/${no}">Order #${no}</a></td><td class="status">New</td><td class="date">${date}</td><td class="total">${total}</td></tr>`;
    await ctx.route("**/*", route => {
      const r = route.request(), u = new URL(r.url()).pathname;
      if (r.method() === "POST") { posted = (posted ?? 0) + 1; return route.fulfill({ contentType: "text/html", body: "<p>Thank you</p>" }); }
      const body = u === "/account/order" ? `<table class="orders"><tbody>${posted ? row(536999, "03-12-2026", "$15.50") : ""}${row(536152, "30-11-2026", "$221.60")}</tbody></table>`
        : /\/account\/order\/\d+/.test(u) ? `<table><tr><td class="comments">Delivery Date Requested: 07-12-2026 ${said ?? ""}</td></tr></table>`
        : `<form class="search" method="post" action="/search"><input type="submit" value="Search"></form><form class="checkout" method="post" action="/checkout">
            <input type="radio" name="shipping_method" value="advanced|7"><input type="radio" name="shipping_method" value="pick_up|pick_up"><fieldset class="delivery-date"><legend>Select Delivery Date</legend><div id="delivery-date-div"><input readonly name="delivery_date" id="delivery_date" value="04-12-2026"><span class="add-on" onclick="cal.style.display='block'">cal</span></div></fieldset>
            <script>var possibleDates = [ new Date('2026\\/12\\/04') , new Date('2026\\/12\\/05') , new Date('2026\\/12\\/07') ];</script>
            <div id="cal" class="datepicker dropdown-menu" style="display:none"><div class="datepicker-days"><table><thead><tr><th class="switch">December 2026</th><th class="next">next</th></tr></thead><tbody><tr><td class="day disabled old">30</td><td class="day active">4</td><td class="day ">5</td><td class="day disabled">6</td><td class="day ">7</td><td class="day disabled new">5</td></tr></tbody></table></div></div>
            <script>document.querySelectorAll("#cal td.day").forEach(td => td.onclick = () => { if (!/disabled/.test(td.className) && !${deaf}) delivery_date.value = String(td.textContent).padStart(2, "0") + "-12-2026"; });</script>
            <table class="cart"><tbody><tr class="item"><td class="product"><div class="code"><div class="value">AB70013</div></div></td><td class="quantity">${qty}</td></tr></tbody><tfoot><tr class="total"><td class="value">$15.50</td></tr></tfoot></table>
            ${box}<input type="submit" value="Confirm Order"></form>`;
      return route.fulfill({ contentType: "text/html", body });
    });
    const page = await ctx.newPage();
    let pressed = 0, r, err, why; const seen = [];
    try { r = await SITES.nippon.place(page, { note, deliverOn, lines: [{ code: "AB70013", qty: 1 }] }, { press: async () => { pressed++; }, save: async l => { seen.push(l); if (l === "checkout before Confirm Order") await during?.(page); } }); } catch (e) { err = e.message; why = e.why; }
    await ctx.close();
    return { r, err, pressed, posted, seen, why };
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
  // a day asked for in Crew: taken in the checkout's calendar and read back before the button; a day the page does not list, or a calendar that does not take it: nothing pressed
  const day = await run({ deliverOn: "2026-12-05" }); assert.deepEqual([day.r?.orderNo, day.pressed, day.posted], ["536999", 1, 1]);
  const same = await run({ deliverOn: "2026-12-04" }); assert.deepEqual([same.r?.orderNo, same.pressed], ["536999", 1]); // already the day shown
  const shut = await run({ deliverOn: "2026-12-06" }); assert.match(shut.err, /Nippon cannot deliver on Sun 6 Dec — their checkout offers: Fri 4 Dec, Sat 5 Dec, Mon 7 Dec\. Nothing pressed/); assert.deepEqual(pick(shut), none);
  assert.deepEqual(shut.why, { day: { asked: "2026-12-06", offered: ["2026-12-04", "2026-12-05", "2026-12-07"], site: "2026-12-04" } });
  assert.deepEqual(cut.why, { note: { limit: null, kept: "Leave at t" } });
  const stuck = await run({ deliverOn: "2026-12-07", deaf: true }); assert.match(stuck.err, /checkout shows delivery 04-12-2026 after Mon 7 Dec was chosen — nothing pressed/); assert.deepEqual(pick(stuck), none);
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
// Green Star's cart and order steps on a made-up app with the real screens' names (the real order button has never been pressed)
{
  const { syncCart, pressOrder } = await import("./common.mjs");
  const { gsDay } = await import("./greenstar.mjs");
  assert.equal(gsDay("Friday 4/12", new Date("2026-12-03")), "2026-12-04"); assert.equal(gsDay("Monday 4/1", new Date("2026-12-30")), "2027-01-04"); assert.equal(gsDay("3/12/2026"), "2026-12-03");
  const app = o => `<uni-page></uni-page><uni-toast></uni-toast><uni-modal style="display:none"><div class="uni-modal"><div class="uni-modal__bd"></div><div class="uni-modal__btn_default">Cancel</div><div class="uni-modal__btn_primary">Confirm</div></div></uni-modal>
  <script>
    const O = ${JSON.stringify(o)}, L = localStorage, get = k => JSON.parse(L[k] ?? "[]"), set = (k, v) => L[k] = JSON.stringify(v);
    L["gsf-token"] = "t"; if (!L.seeded) { L.seeded = 1; set("cart", O.cart ?? []); set("orders", [{ time: "1/12/2026 20:00:00", no: "S0", lines: [{ code: "SNB17", qty: 7 }], total: "468.40", note: "" }]); }
    const name = location.hash.split("#/pages/")[1]?.split("?")[0] ?? "", pg = document.querySelector("uni-page"); pg.dataset.page = "pages/" + name;
    addEventListener("hashchange", () => location.reload());
    let then = null; const modal = document.querySelector("uni-modal"), ask = (t, f) => { modal.querySelector(".uni-modal__bd").textContent = t; modal.style.display = ""; then = f; };
    modal.querySelector(".uni-modal__btn_primary").onclick = () => { modal.style.display = "none"; then?.(); };
    ask("Parameter error!", null);
    const item = (l, more = "") => '<div class="goodsInfo"><uni-image class="checked-image"><img src="./static/icon/select.png"></uni-image><span class="goods-stockCode">' + l.code + '</span><span class="goods-price">66</span><span class="decimal-part">.20</span><span class="uni-numbox__value"><input type="number" value="' + l.qty + '" data-code="' + l.code + '"' + more + '></span></div>';
    if (name === "product/index") { pg.innerHTML = '<input type="search"><div id="hits"></div>';
      pg.querySelector("input").onkeydown = e => { if (e.key === "Enter") hits.innerHTML = ["SNB17", "SNB17T", "SNB17U", "ABC"].filter(c => c.includes(e.target.value)).map(c => '<div class="cu-item"><span class="code"><span>' + c + '</span></span><span class="icon-img" data-code="' + c + '">cart</span></div>').join(""); };
      pg.onclick = e => { const c = e.target.dataset.code; if (c) { set("cart", [...get("cart"), { code: c, qty: 1 }]); document.querySelector("uni-toast").textContent = "Add cart Successfully!"; } }; }
    if (name === "cart/index") { const cart = get("cart");
      pg.innerHTML = '<div class="addressBox-right"><uni-image id="bin">bin</uni-image></div>' + (cart.length ? '<div class="shop-car">' + cart.map(l => '<div class="store-box">' + item(l) + '</div>').join("") + '</div>' : "<p>Nothing to see yet</p>") + '<div class="statistics"><div class="btn" id="go"><span class="btnCheckout">Checkout</span></div><div class="btn delBtn" id="del" style="display:none">Batch Delete</div></div>';
      pg.onchange = e => set("cart", get("cart").map(l => l.code === e.target.dataset.code ? { ...l, qty: Number(e.target.value) } : l));
      bin.onclick = () => { del.style.display = ""; go.style.display = "none"; };
      pg.querySelectorAll("uni-image.checked-image").forEach(m => m.onclick = () => { const i = m.querySelector("img"); i.setAttribute("src", /not_/.test(i.getAttribute("src")) ? "./static/icon/select.png" : "./static/icon/not_select.png"); });
      go.onclick = () => location.hash = "#/pages/order/index";
      del.onclick = () => ask("Confirm to delete the selected product?", () => { const keep = [...pg.querySelectorAll(".store-box")].filter(r => /not_/.test(r.querySelector("img").getAttribute("src"))).map(r => r.querySelector("input").dataset.code); set("cart", get("cart").filter(l => keep.includes(l.code))); location.reload(); }); }
    if (name === "order/index") { const cart = get("cart").map(l => ({ ...l, qty: O.screenQty ?? l.qty }));
      pg.innerHTML = '<div class="deliverytimeBox"><span class="selectTime">Friday 4/12</span></div><div class="shop-car">' + cart.map(l => item(l)).join("") + '</div><div class="price-box-bottom"><div class="deliveryType"><img src="./static/icon/select.png">Delivery</div><div class="deliveryType"><img src="./static/icon/not_select.png">Pick up</div></div>'
        + '<div class="remark-box"><input type="text" maxlength="' + (O.max ?? 200) + '"></div><div class="statistics-box"><div class="statistics"><span class="total-price-text">86.20</span><div class="btn greenBtn" id="buy">Confirm</div></div></div>';
      buy.onclick = () => { L.presses = Number(L.presses ?? 0) + 1; ask(O.ask ?? "Please confirm the delivery time: " + (O.askDay ?? "Friday 4/12"), () => { L.confirms = Number(L.confirms ?? 0) + 1; if (O.ask2) return ask(O.ask2, null);
        set("orders", [{ time: "3/12/2026 16:30:00", no: "S26120300001", lines: cart, total: "86.20", note: pg.querySelector(".remark-box input").value }, ...get("orders")]); set("cart", []); location.hash = "#/pages/order/orderCallBack"; }); }; }
    if (name === "order/list") { pg.innerHTML = '<div class="orderBox">' + get("orders").map((o, i) => '<div class="orderItem"><span class="orderTime">' + o.time + '</span><span class="orderStatus">In Process</span><div class="orderItem-time"><span class="txt2">4/12/2026</span></div><div class="orderItem-goodsBox" data-i="' + i + '">' + o.lines.map(l => '<div class="orderItem-goods-info"><span class="code">' + l.code + '</span><span class="quantity">' + l.qty + '</span></div>').join("") + '</div><span class="orderAmount">' + o.total + '</span><span class="btnCancel">Cancel</span></div>').join("") + '</div>';
      pg.querySelectorAll(".orderItem-goodsBox").forEach(g => g.onclick = () => location.hash = "#/pages/order/detail?id=" + g.dataset.i); }
    if (name === "order/detail") { const o = get("orders")[Number(location.hash.split("id=")[1])]; pg.innerHTML = '<div class="orderInfo-item"><span class="name">Order Number</span><span class="data">' + o.no + '</span></div><p>' + (O.hideNote ? "" : o.note) + '</p>'; }
  </script>`;
  process.env.ROBOT_PAUSE = "150";
  const run = async (o, f) => {
    const ctx = await browser.newContext(); ctx.setDefaultTimeout(8000);
    await ctx.route("**/*", route => route.fulfill({ contentType: "text/html", body: app(o) }));
    const page = await ctx.newPage();
    try { return await f(page, () => page.evaluate(() => ({ cart: JSON.parse(localStorage.cart), orders: JSON.parse(localStorage.orders).length, presses: Number(localStorage.presses ?? 0), confirms: Number(localStorage.confirms ?? 0) }))); } finally { await ctx.close(); }
  };
  const gs = SITES.greenstar, lines = [{ code: "SNB17", qty: 3, name: "Schnitzel" }], job = { lines, note: "Back door please" };
  const order = (o, j = job) => run(o, async (page, state) => {
    await gs.ensureLogin(page, async () => null);
    await syncCart(gs, page, j, () => {});
    const cart = await gs.readCart(page);
    const r = await pressOrder(gs, page, j, async () => true);
    return { ...(await state()), filled: cart, r };
  });
  const ok = await order({}); // exactly SNB17 (not SNB17T / SNB17U), amount set in the cart, one press, number read from their list
  assert.deepEqual(ok.filled, [{ code: "SNB17", qty: 3, price: 66.2 }]);
  assert.deepEqual([ok.r, ok.presses, ok.confirms, ok.orders], [{ pressed: true, placed: true, orderNo: "S26120300001", total: 86.2, delivery: "2026-12-04", message: null }, 1, 1, 2]); // the delivery-day question (their real words, 4 Dec 2026) is confirmed once
  const quiet = await order({ hideNote: true }); // ordered, but their order screen does not show the note: said, not hidden
  assert.match(quiet.r.message, /Order S26120300001 went in, but the note does not show/);
  const asks = await order({ ask: "This is more than you usually order. Continue?" }); // a box after the button: nothing pressed on it, never pressed again
  assert.match(asks.r.message, /asked "This is more than you usually order. Continue\?" after the order button — nothing pressed on it/); assert.deepEqual([asks.r.pressed, asks.r.placed, asks.presses, asks.confirms, asks.orders], [true, false, 1, 0, 1]);
  for (const o of [{ askDay: "Saturday 5/12" }, { ask: "Contains pre-order items.Please confirm the delivery time: Friday 4/12" }, { ask: "The selected date is a restricted delivery date. Confirm delivery: Friday 4/12" }]) { // another day than the order screen's, or their other questions: left alone
    const no = await order(o); assert.match(no.r.message, /after the order button — nothing pressed on it|but the order screen shows/); assert.deepEqual([no.r.placed, no.presses, no.confirms, no.orders], [false, 1, 0, 1]);
  }
  const twice = await order({ ask2: "Over the usual amount: SNB17" }); // a second box after Confirm: nothing more pressed
  assert.match(twice.r.message, /asked "Over the usual amount: SNB17" after Confirm on the delivery day — nothing pressed on it/); assert.deepEqual([twice.r.placed, twice.presses, twice.confirms, twice.orders], [false, 1, 1, 1]);
  const sameDay = await order({}, { ...job, deliverOn: "2026-12-04" }); assert.deepEqual([sameDay.r.placed, sameDay.presses, sameDay.confirms], [true, 1, 1]); // the day asked in Crew is the day their screen shows
  const otherDay = await order({}, { ...job, deliverOn: "2026-12-07" }); // another day than their screen shows: the button is not pressed
  assert.match(otherDay.r.message, /set to deliver on Friday 4\/12, not Mon 7 Dec as asked in Crew — nothing pressed/); assert.deepEqual([otherDay.r.pressed, otherDay.presses, otherDay.orders], [false, 0, 1]);
  assert.deepEqual(otherDay.r.why, { reason: "delivery_day", who: "staff", day: { asked: "2026-12-07", offered: ["2026-12-04"], site: "2026-12-04" }, ordered: "no" });
  assert.deepEqual([asks.r.why.reason, asks.r.why.ordered, twice.r.why.ordered], ["unknown_screen", "unclear", "unclear"]);
  const other = await order({ screenQty: 9 }); // the order screen lists another amount than the order
  assert.match(other.r.message, /order screen does not match the order: SNB17 qty 9/); assert.deepEqual([other.r.pressed, other.presses], [false, 0]);
  const cut = await order({ max: 4 }); // the site shortened the note
  assert.match(cut.r.message, /Remark box reads "Back" instead of the Crew note "Back door please"/); assert.equal(cut.presses, 0);
  const left = await run({ cart: [{ code: "SNB17", qty: 1 }, { code: "ABC", qty: 2 }] }, async (page, state) => { await gs.removeItems(page, ["SNB17"]); return (await state()).cart; });
  assert.deepEqual(left, [{ code: "ABC", qty: 2 }]); // only the named line goes
  console.log("greenstar cart + order steps ok (made-up app)");
}
await browser.close();
