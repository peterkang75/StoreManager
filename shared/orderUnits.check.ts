import assert from "node:assert/strict";
import { staffToOrder, orderToStaff, invoiceToStaff, priceToStaff, type UnitConv } from "./orderUnits";
const salmon: UnitConv = { staffUnit: "Fillet", staffPer: 2, orderUnit: "Fish", weighed: true, unitKg: 4.5 };
const plain: UnitConv = { staffUnit: null, staffPer: null, orderUnit: null, weighed: false, unitKg: null };
assert.equal(staffToOrder(4, salmon), 2);
assert.equal(staffToOrder(5, salmon), 3);      // odd → round up a whole fish
assert.equal(staffToOrder(5, plain), 5);
assert.equal(orderToStaff(3, salmon), 6);
assert.equal(invoiceToStaff(14.16, salmon), 6); // 14.16 kg ≈ 3 fish = 6 fillets
assert.equal(invoiceToStaff(1, salmon), 2);     // at least one fish
assert.equal(invoiceToStaff(9, salmon, true), 4);
assert.equal(invoiceToStaff(14.16, { ...salmon, unitKg: null }), null);
assert.equal(priceToStaff(28, salmon), 63);     // $28/kg × 4.5 kg ÷ 2
assert.equal(priceToStaff(28, plain), 28);
assert.equal(invoiceToStaff(3, { ...salmon, weighed: false }), 6);
console.log("orderUnits ok");
