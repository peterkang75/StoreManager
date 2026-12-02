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
