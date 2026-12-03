import assert from "node:assert/strict";
import { coverDays, onOrderList, suggestQty } from "./orderQty";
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
console.log("orderQty ok");
