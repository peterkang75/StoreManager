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
