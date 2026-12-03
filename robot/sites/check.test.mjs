import assert from "node:assert/strict";
import { compareCart } from "./check.mjs";
assert.deepEqual(compareCart([{ code: "a1", qty: 2 }], [{ code: "A1", qty: 2 }]), []);
assert.deepEqual(compareCart([{ code: "A1", qty: 2 }], [{ code: "A1", qty: 3 }]), ["A1 qty 3 (wanted 2)"]);
assert.deepEqual(compareCart([{ code: "A1", qty: 2 }], []), ["A1 missing"]);
assert.deepEqual(compareCart([], [{ code: "B2", qty: 1 }]), ["B2 not ordered"]);
console.log("compareCart ok");

// syncCart: tops up only what is missing, refuses foreign items, reports sold-out lines
import { syncCart } from "./common.mjs";
const fake = cart => ({
  cart, async readCart() { return this.cart.map(c => ({ ...c })); },
  async addItem(_p, l) { if (l.code === "OUT") return { unavailable: true }; const c = this.cart.find(x => x.code === l.code); c ? (c.qty += l.qty) : this.cart.push({ code: l.code, qty: l.qty }); },
});
const job = { lines: [{ code: "A", qty: 3, name: "a" }, { code: "B", qty: 1, name: "b" }, { code: "OUT", qty: 2, name: "o" }] };
const s1 = fake([{ code: "A", qty: 1 }]);
const un = await syncCart(s1, null, job, () => {});
assert.deepEqual(s1.cart, [{ code: "A", qty: 3 }, { code: "B", qty: 1 }]);
assert.deepEqual(un.map(l => l.code), ["OUT"]);
await syncCart(s1, null, job, () => {}); // second run adds nothing
assert.deepEqual(s1.cart, [{ code: "A", qty: 3 }, { code: "B", qty: 1 }]);
await assert.rejects(syncCart(fake([{ code: "Z", qty: 1 }]), null, job, () => {}), e => e.final === true);
await assert.rejects(syncCart(fake([{ code: "A", qty: 9 }]), null, job, () => {}), e => e.final === true);
console.log("syncCart ok");

// the order button: asked once, pressed once, an unclear result is never pressed again
import { pressOrder, money, isoDay } from "./common.mjs";
let presses = 0;
const shop = { async place() { presses++; return { orderNo: "SO-1", total: 12.5, delivery: "2026-12-04" }; } };
assert.deepEqual(await pressOrder(shop, null, {}, async () => true), { pressed: true, placed: true, orderNo: "SO-1", total: 12.5, delivery: "2026-12-04", message: null });
const no = await pressOrder(shop, null, {}, async () => false); // Crew says it was pressed before
assert.equal(no.pressed, false); assert.equal(presses, 1);
const broke = await pressOrder({ async place() { presses++; throw new Error("page went blank"); } }, null, {}, async () => true);
assert.deepEqual([broke.pressed, broke.placed, broke.message, presses], [true, false, "page went blank", 2]); // reported as pressed + unclear, not retried here
await assert.rejects(pressOrder(shop, null, {}, async () => { throw new Error("Crew unreachable"); })); // could not ask → not pressed
assert.equal(presses, 2);
assert.equal(money("$1,234.50 excluding Tax"), 1234.5); assert.equal(money("(44.95 / EA)"), 44.95); assert.equal(money("Free"), null);
assert.deepEqual(["27 Nov 2026", "9 Nov 2026", "29-11-2026", "01/12/2026", "soon"].map(isoDay), ["2026-11-27", "2026-11-09", "2026-11-29", "2026-12-01", null]);
console.log("pressOrder ok");
