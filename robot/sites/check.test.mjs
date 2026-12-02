import assert from "node:assert/strict";
import { compareCart } from "./check.mjs";
assert.deepEqual(compareCart([{ code: "a1", qty: 2 }], [{ code: "A1", qty: 2 }]), []);
assert.deepEqual(compareCart([{ code: "A1", qty: 2 }], [{ code: "A1", qty: 3 }]), ["A1 qty 3 (wanted 2)"]);
assert.deepEqual(compareCart([{ code: "A1", qty: 2 }], []), ["A1 missing"]);
assert.deepEqual(compareCart([], [{ code: "B2", qty: 1 }]), ["B2 not ordered"]);
console.log("compareCart ok");
