import assert from "node:assert/strict";
import { compareCart } from "./check.mjs";
assert.deepEqual(compareCart([{ code: "a1", qty: 2 }], [{ code: "A1", qty: 2 }]), []);
assert.deepEqual(compareCart([{ code: "A1", qty: 2 }], [{ code: "A1", qty: 3 }]), ["A1 qty 3 (wanted 2)"]);
assert.deepEqual(compareCart([{ code: "A1", qty: 2 }], []), ["A1 missing"]);
assert.deepEqual(compareCart([], [{ code: "B2", qty: 1 }]), ["B2 not ordered"]);
console.log("compareCart ok");

// syncCart: tops up only what is missing, empties leftovers first, reports sold-out lines
import { syncCart } from "./common.mjs";
const fake = cart => ({
  cart, async readCart() { return this.cart.map(c => ({ ...c })); },
  async removeItems(_p, codes) { this.cart = this.cart.filter(c => !codes.includes(c.code)); },
  async addItem(_p, l) { if (l.code === "OUT") return { unavailable: true }; const c = this.cart.find(x => x.code === l.code); c ? (c.qty += l.qty) : this.cart.push({ code: l.code, qty: l.qty }); },
});
const job = { lines: [{ code: "A", qty: 3, name: "a" }, { code: "B", qty: 1, name: "b" }, { code: "OUT", qty: 2, name: "o" }] };
const s1 = fake([{ code: "A", qty: 1 }]);
const un = await syncCart(s1, null, job, () => {});
assert.deepEqual(s1.cart, [{ code: "A", qty: 3 }, { code: "B", qty: 1 }]);
assert.deepEqual(un.map(l => l.code), ["OUT"]);
await syncCart(s1, null, job, () => {}); // second run adds nothing
assert.deepEqual(s1.cart, [{ code: "A", qty: 3 }, { code: "B", qty: 1 }]);
for (const old of [[{ code: "Z", qty: 1 }], [{ code: "A", qty: 9 }], [{ code: "A", qty: 3 }, { code: "Z", qty: 2 }]]) { // leftovers (another item, or more than ordered): the whole cart is emptied first, then filled — never 9 + 3
  const s = fake(old), said = [];
  await syncCart(s, null, job, (...a) => said.push(a.join(" ")));
  assert.deepEqual(s.cart, [{ code: "A", qty: 3 }, { code: "B", qty: 1 }]); assert.match(said[0], /^cart had: .* — emptied$/);
}
await assert.rejects(syncCart({ ...fake([{ code: "Z", qty: 1 }]), async removeItems() {} }, null, job, () => {}), e => e.final === true && /could not be emptied/.test(e.message)); // emptying did not work: nothing ordered
console.log("syncCart ok");

// the order button: asked once, pressed once, an unclear result is never pressed again
import { pressOrder, money, isoDay } from "./common.mjs";
let presses = 0;
const shop = { async place(_p, _j, { press }) { await press(); presses++; return { orderNo: "SO-1", total: 12.5, delivery: "2026-12-04" }; } };
assert.deepEqual(await pressOrder(shop, null, {}, async () => true), { pressed: true, placed: true, orderNo: "SO-1", total: 12.5, delivery: "2026-12-04", message: null });
const no = await pressOrder(shop, null, {}, async () => false); // Crew says it was pressed before
assert.equal(no.pressed, false); assert.equal(presses, 1);
const broke = await pressOrder({ async place(_p, _j, { press }) { await press(); presses++; throw new Error("page went blank"); } }, null, {}, async () => true);
assert.deepEqual([broke.pressed, broke.placed, broke.message, presses], [true, false, "page went blank", 2]); // reported as pressed + unclear, not retried here
// stopped before the button (the comment or the cart is not right): not pressed, Crew is not even asked
let asked = 0;
const early = await pressOrder({ async place() { throw new Error("the comment box reads something else"); } }, null, {}, async () => { asked++; return true; });
assert.deepEqual([early.pressed, early.message, asked], [false, "the comment box reads something else", 0]);
assert.equal((await pressOrder({ async place() { return { orderNo: "X" }; } }, null, {}, async () => true)).pressed, false); // a script that never pressed did not order
assert.equal((await pressOrder(shop, null, {}, async () => { throw new Error("Crew unreachable"); })).pressed, false); // could not ask → not pressed
assert.equal(presses, 2);
// Pearl: what fits its comment box, and which calendar day
const { pearlNote, chooseDay } = await import("./pearl.mjs");
assert.deepEqual(pearlNote("Leave at back door, thanks!"), { text: "Leave at back door thanks", changed: false });
assert.deepEqual(pearlNote("Please deliver before 10am Friday morning"), { text: "Please deliver before 10am Fri", changed: true });
assert.deepEqual(pearlNote("뒷문에 놔 주세요"), { text: "", changed: true });
assert.deepEqual(pearlNote("  "), { text: "", changed: false });
const cell = (d, cls = "") => ({ i: d, cls: `datepicker--cell datepicker--cell-day ${cls}`, d, m: 11, y: 2026 });
assert.equal(chooseDay([cell(3, "-disabled-"), cell(4), cell(5)], "2026-12-03").iso, "2026-12-04");
assert.equal(chooseDay([cell(2), cell(3, "-disabled-"), cell(5)], "2026-12-03").iso, "2026-12-05"); // never a past day
assert.deepEqual((({ iso, selected }) => [iso, selected])(chooseDay([cell(4), cell(7, "-selected-")], "2026-12-03")), ["2026-12-07", true]);
assert.equal(chooseDay([cell(3, "-disabled-")], "2026-12-03"), null);
assert.equal(money("$1,234.50 excluding Tax"), 1234.5); assert.equal(money("(44.95 / EA)"), 44.95); assert.equal(money("Free"), null);
assert.deepEqual(["27 Nov 2026", "9 Nov 2026", "29-11-2026", "01/12/2026", "soon"].map(isoDay), ["2026-11-27", "2026-11-09", "2026-11-29", "2026-12-01", null]);
console.log("pressOrder ok");

// why an order stopped, as data: one sentence per reason, and the data a stop carries
{
  const { whyOf, itemDiffs, nextStep } = await import("./why.mjs");
  const R = (m, more, pressed) => { const w = whyOf(m, more, pressed); return `${w.reason}/${w.who}/${w.ordered}`; };
  for (const [m, want] of [
    ["Nippon cannot deliver on Sun 6 Dec — their checkout offers: Fri 4 Dec. Nothing pressed", "delivery_day/staff/no"],
    ["Green Star's order screen is set to deliver on Saturday 5/12, not Mon 7 Dec as asked in Crew — nothing pressed", "delivery_day/staff/no"],
    ["Pearl: 0 products found for code X1", "not_found/owner/no"], ["Green Star: 2 products with the code SNB17 — nothing added", "not_found/owner/no"],
    ["Green Star did not add SNB17: \"Limit reached\"", "add_failed/staff/no"], ["Escalate: Add stayed off for PT-1 (qty box shows \"3\")", "add_failed/staff/no"],
    ["Cart does not match the order: A qty 9 (ordered 3)", "qty_changed/staff/no"],
    ["Nippon: the comment box on their checkout reads \"Leave\" instead of the Crew note \"Leave at back\"", "note_refused/staff/no"], ["Green Star: the Remark box reads \"Back\" instead of the Crew note \"Back door\"", "note_refused/staff/no"],
    ["Nippon checkout does not match the order: A missing", "checkout_mismatch/retry/no"], ["Green Star: the order screen changed just before the button (remark \"\", items )", "checkout_mismatch/retry/no"],
    ["Green Star: the order screen is set to \"Pick up\" instead of Delivery — nothing pressed", "not_delivery/owner/no"], ["Green Star shows no delivery day: \"closed\" — nothing pressed", "no_delivery_day/owner/no"],
    ["Could not log in to the supplier's site — check the login saved in Crew", "login/owner/no"], ["Logins to this supplier are paused after two failed tries — check the login saved in Crew, then resume", "login/owner/no"],
    ["The supplier cart could not be emptied (still Z×1) — nothing ordered", "cart_stuck/owner/no"], ["This supplier's site (x) is not set up for ordering from Crew yet", "not_set_up/dev/no"],
    ["The supplier site answered 503 for /cart", "site_down/retry/no"], ["locator.click: Timeout 30000ms exceeded.", "site_down/retry/no"],
    ["Green Star shows a box before ordering: \"Maintenance tonight\" — nothing pressed", "unknown_screen/dev/no"],
  ]) assert.equal(R(m), want, m);
  // a stop whose cause is outside Crew says so, with the cause (the server keeps trying by itself); a refused login and a stop after the button never do
  for (const [m, cause] of [["page.goto: net::ERR_CERT_DATE_INVALID at https://x", "certificate"], ["The supplier site answered 503 for /cart", "http"], ["page.goto: net::ERR_CONNECTION_REFUSED", "network"],
    ["locator.click: Timeout 30000ms exceeded.\nCall log", "timeout"]]) assert.deepEqual([whyOf(m).outside, whyOf(m).cause], [true, cause], m);
  assert.equal(whyOf("locator.click: Timeout 30000ms exceeded.\nCall log").said, "locator.click: Timeout 30000ms exceeded.");
  assert.equal(whyOf("Log in was refused").outside, undefined); assert.equal(whyOf("locator.click: Timeout 30000ms exceeded.", null, true).outside, undefined);
  // after the order button a stop is unclear — unless the stop itself knows the order did not go (Pearl's calendar)
  assert.equal(R('Green Star asked "Over the usual amount" after Confirm on the delivery day — nothing pressed on it', null, true), "unknown_screen/dev/unclear");
  assert.equal(R("Payment screen — nothing pressed: Enter card", null, true), "payment_screen/owner/unclear");
  assert.equal(R("The order button was pressed, but no new order shows in Green Star's order list yet", null, true), "unclear/owner/unclear");
  assert.deepEqual(whyOf("Pearl cannot deliver on Sat 5 Dec — …", { ordered: "no", day: { asked: "2026-12-05", offered: ["2026-12-07"], site: null } }, true),
    { reason: "delivery_day", who: "staff", ordered: "no", day: { asked: "2026-12-05", offered: ["2026-12-07"], site: null } });
  assert.equal(whyOf("Something nobody has seen").said, "Something nobody has seen");
  assert.deepEqual(itemDiffs([{ code: "A", qty: 3 }, { code: "B", qty: 1 }, { code: "C", qty: 2 }], [{ code: "a", qty: 5 }, { code: "B", qty: 1 }, { code: "Z", qty: 4 }]),
    [{ code: "A", asked: 3, site: 5 }, { code: "C", asked: 2, site: 0 }, { code: "Z", asked: 0, site: 4 }]);
  for (const who of ["staff", "owner", "retry", "dev"]) assert.doesNotMatch(nextStep(who), /site|robot/i); // nobody is sent to the supplier's site
  assert.deepEqual(whyOf("NOT ordered — every item is out of stock at the supplier: Salmon (S1). Nothing was sent.", { items: [{ code: "S1", asked: 2, site: 0 }] }),
    { reason: "out_of_stock", who: "staff", items: [{ code: "S1", asked: 2, site: 0 }], ordered: "no" });
  console.log("stop reasons ok");
  // Pearl's real date screen as saved on 4 Dec 2026 (robot/out/pearl-calendar.html): Mon 7 Dec is green and is taken; Sun 6 Dec is not offered
  { const fs = await import("node:fs"), f = new URL("../out/pearl-calendar.html", import.meta.url);
    if (fs.existsSync(f)) {
      const { chooseDay } = await import("./pearl.mjs");
      const cells = [...fs.readFileSync(f, "utf8").matchAll(/<div class="(datepicker--cell datepicker--cell-day[^"]*)"[^>]*data-date="(\d+)" data-month="(\d+)" data-year="(\d+)"/g)].map((m, i) => ({ i, cls: m[1], d: +m[2], m: +m[3], y: +m[4] }));
      const mon = chooseDay(cells, "2026-12-04", "2026-12-07");
      assert.equal(mon.iso, "2026-12-07"); assert.deepEqual(mon.offered, ["2026-12-05", "2026-12-07", "2026-12-08", "2026-12-09", "2026-12-10", "2026-12-11", "2026-12-12", "2026-12-14", "2026-12-15", "2026-12-16", "2026-12-17"]);
      assert.throws(() => chooseDay(cells, "2026-12-04", "2026-12-06"), /cannot deliver on Sun 6 Dec/);
      assert.equal(chooseDay(cells, "2026-12-04").iso, "2026-12-05"); // no day asked: the first open one
      // next delivery only: the earliest green day when it is the day Crew said; any other expected day stops, and a later green day is never taken to match
      assert.equal(chooseDay(cells, "2026-12-04", null, "2026-12-05").iso, "2026-12-05");
      try { chooseDay(cells, "2026-12-04", null, "2026-12-07"); assert.fail("took a later day"); } catch (e) { assert.match(e.message, /Pearl's next delivery is Sat 5 Dec, not Mon 7 Dec as Crew said .* nothing was ordered/);
        assert.deepEqual(e.why, { reason: "delivery_day", who: "retry", ordered: "no", day: { asked: "2026-12-07", offered: ["2026-12-05"], site: "2026-12-05" } }); }
      console.log("pearl calendar (saved page) ok");
    } else console.log("skip (no saved page): pearl-calendar.html"); }
}
