import assert from "node:assert/strict";
import { coverDays, minOrderCheck, onOrderList, suggestQty } from "./orderQty";
assert.equal(coverDays(1, [1, 5], 7), 11); // Nippon delivers Mon/Fri, ordered weekly: order Mon → arrives Fri (4) + 7
assert.equal(coverDays(0, [1, 2, 3, 4, 5], 12), 13); // Escalate delivers any weekday, ordered every 12 days: Sun → Mon (1) + 12
assert.equal(coverDays(5, [5], 7), 14); // Fri-only delivery, ordered Fri: arrives next Fri (7) + 7
assert.equal(coverDays(2, [], 9), 9); // no delivery days: just the gap
assert.equal(suggestQty(7, 4 / 7, 1), 3); // 1 a day for 4 days, 1 in stock
const o = { supplierLatest: "2026-12-01", today: "2026-12-03", typed: false, anyway: false };
const item = (lastOrdered: string | null, pinnedOn: string | null, notPicked: boolean) => ({ lastOrdered, pinnedOn, notPicked });
assert.equal(onOrderList(item("2026-11-20", null, false), o), true); // ordered lately
assert.equal(onOrderList(item("2026-10-28", null, false), o), false); // over a month
assert.equal(onOrderList(item("2026-10-28", "2026-11-25", false), o), true); // put back with +
assert.equal(onOrderList(item(null, null, false), { ...o, typed: true }), true); // typed into
assert.equal(onOrderList(item("2026-12-01", "2026-12-02", true), { ...o, typed: true }), false); // not the owner's pick: below, whatever else
assert.equal(onOrderList(item("2026-10-28", null, true), { ...o, anyway: true }), true); // "order anyway", this visit
const L = (amount: number | null, exRatio: number | null = 1 / 1.1, gstRate: number | null = 0.1) => ({ amount, exRatio, gstRate }); // default: a GST item, price shown incl. GST
const free = (amount: number) => L(amount, 1, 0); // GST-free item
assert.equal(minOrderCheck([L(100)], null).state, "none"); // no minimum set: nothing shown
// looks over ($158.40 incl. GST) but is $144.00 ex GST: $6.00 short of $150, blocked
assert.deepEqual(minOrderCheck([L(110), L(48.4)], 150, 300), { state: "under", incl: 158.4, ex: 144, exHigh: 144, short: 6, freightShort: 156, noPrice: 0, gstUnknown: 0 });
assert.deepEqual(minOrderCheck([L(165)], 150), { state: "met", incl: 165, ex: 150, exHigh: 150, short: 0, freightShort: 0, noPrice: 0, gstUnknown: 0 }); // exactly $150 ex
assert.equal(minOrderCheck([L(164.99)], 150).state, "under"); // one cent short ex GST
assert.equal(minOrderCheck([L(300)], 150, 300).freightShort, 27.27); // $300 incl. GST is $272.73 ex: freight still applies
// mixed: $110 GST item (100 ex) + $55 GST-free = $155 ex
assert.deepEqual(minOrderCheck([L(110), free(55)], 150), { state: "met", incl: 165, ex: 155, exHigh: 155, short: 0, freightShort: 0, noPrice: 0, gstUnknown: 0 });
// price stored ex GST, GST on top known (10%): ex exact, incl adds it
assert.deepEqual(minOrderCheck([L(144, 1, 0.1)], 150), { state: "under", incl: 158.4, ex: 144, exHigh: 144, short: 6, freightShort: 0, noPrice: 0, gstUnknown: 0 });
assert.equal(minOrderCheck([L(144, 1, null)], 150).state, "under"); // ex exact even when the GST on top is unknown
assert.equal(minOrderCheck([L(144, 1, null)], 150).gstUnknown, 1);
assert.equal(minOrderCheck([L(155, null, null)], 150).state, "near"); // GST-inclusive layout: 140.91 to 155 ex, cannot tell
assert.equal(minOrderCheck([L(120, null, null)], 150).state, "under"); // short even if GST-free
assert.equal(minOrderCheck([L(100), L(null)], 150).state, "near"); // an item without a price: never blocked
console.log("orderQty ok");
