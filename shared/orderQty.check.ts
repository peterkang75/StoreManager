import assert from "node:assert/strict";
import { arrivalDay, clockLabel, coverDays, deliveryChoices, minOrderCheck, onOrderList, pickNote, suggestQty } from "./orderQty";
// "next delivery only" (Pearl: cut-off 3:00 am, delivers Mon–Sat). Sydney is UTC+11 in December.
const syd = (s: string) => new Date(`${s}+11:00`), monSat = [1, 2, 3, 4, 5, 6];
assert.equal(arrivalDay(syd("2026-12-04T02:59"), "03:00", monSat), "2026-12-04"); // Fri before the cut-off: today
assert.equal(arrivalDay(syd("2026-12-04T03:00"), "03:00", monSat), "2026-12-05"); // at the cut-off: too late, Sat
assert.equal(arrivalDay(syd("2026-12-04T19:30"), "03:00", monSat), "2026-12-05"); // Fri evening: Sat
assert.equal(arrivalDay(syd("2026-12-05T22:00"), "03:00", monSat), "2026-12-07"); // Sat night: Monday, not Sunday
assert.equal(arrivalDay(syd("2026-12-06T01:00"), "03:00", monSat), "2026-12-07"); // Sun before the cut-off: still Monday
assert.equal(arrivalDay(syd("2026-12-06T14:00"), "03:00", monSat), "2026-12-07"); // Sun afternoon: Monday
assert.equal(arrivalDay(syd("2026-12-07T02:00"), "03:00", [2, 4]), "2026-12-08"); // today is not a delivery day: the next one
assert.equal(arrivalDay(syd("2026-12-04T10:00"), null, []), "2026-12-05"); // no cut-off, no days set: tomorrow
assert.equal(arrivalDay(new Date("2026-07-03T16:30:00Z"), "03:00", monSat), "2026-07-04"); // winter (UTC+10): 2:30 am Sat is still Sat
// the basket's delivery day for a supplier whose day can be chosen: the next delivery day from tomorrow (standing order fills by it)
assert.equal(arrivalDay(syd("2026-12-03T09:00"), null, [1, 4]), "2026-12-07"); // Thu (a delivery day itself): the basket is Monday's
assert.equal(arrivalDay(syd("2026-12-06T23:59"), null, [1, 4]), "2026-12-07"); // still Monday's on Sunday night
assert.equal(arrivalDay(syd("2026-12-07T00:01"), null, [1, 4]), "2026-12-10"); // from Monday it is Thursday's
assert.equal(clockLabel("03:00"), "3:00 am"); assert.equal(clockLabel("14:30"), "2:30 pm"); assert.equal(clockLabel("00:15"), "12:15 am");
assert.deepEqual(deliveryChoices("2026-12-04", [1, 5]), ["2026-12-07", "2026-12-11"]); // Fri → Mon, next Fri (never today)
assert.equal(deliveryChoices("2026-12-04", []).length, 7); // no delivery days set: the next seven days
assert.equal(deliveryChoices("2026-12-04", [])[0], "2026-12-05");
assert.equal(coverDays(1, [1, 5], 7), 11); // Nippon delivers Mon/Fri, ordered weekly: order Mon → arrives Fri (4) + 7
assert.equal(coverDays(0, [1, 2, 3, 4, 5], 12), 13); // Escalate delivers any weekday, ordered every 12 days: Sun → Mon (1) + 12
assert.equal(coverDays(5, [5], 7), 14); // Fri-only delivery, ordered Fri: arrives next Fri (7) + 7
assert.equal(coverDays(2, [], 9), 9); // no delivery days: just the gap
assert.equal(suggestQty(7, 4 / 7, 1), 3); // 1 a day for 4 days, 1 in stock
const o = { supplierLatest: "2026-12-01", today: "2026-12-03", typed: false };
const item = (lastOrdered: string | null, pinnedOn: string | null) => ({ lastOrdered, pinnedOn });
assert.equal(onOrderList(item("2026-11-20", null), o), true); // ordered lately
assert.equal(onOrderList(item("2026-10-28", null), o), false); // over a month
assert.equal(onOrderList(item("2026-10-28", "2026-11-25"), o), true); // put back with +
assert.equal(onOrderList(item(null, null), { ...o, typed: true }), true); // typed into
// not being the owner's pick no longer moves an item (owner, 2026-12-03): the list knows only the month rule
assert.equal(pickNote({ price: 15, pack: { qty: 1, unit: "kg" }, pickedOther: { name: "Black Sesame 1kg", supplier: "NIPPON", price: 14.8, pack: { qty: 1, unit: "kg" } } }, "ea"), "Owner prefers Black Sesame 1kg from NIPPON · $1.48/100g vs $1.50/100g");
assert.equal(pickNote({ price: 14, pack: { qty: 1, unit: "kg" }, pickedOther: { name: "X", supplier: "S", price: 14.8, pack: { qty: 1, unit: "kg" } } }, "ea"), "Owner prefers X from S"); // the pick is dearer: no prices
assert.equal(pickNote({ price: 15, pack: null, pickedOther: { name: "X", supplier: "S", price: 14.8, pack: { qty: 1, unit: "kg" } } }, "ea"), "Owner prefers X from S"); // a size is missing
assert.equal(pickNote({ price: 15, pack: null, pickedOther: null }, "ea"), null);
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
