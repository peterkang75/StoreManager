import assert from "node:assert/strict";
import { coverDays, suggestQty } from "./orderQty";
assert.equal(coverDays(1, [1, 5], 7), 11); // Nippon delivers Mon/Fri, ordered weekly: order Mon → arrives Fri (4) + 7
assert.equal(coverDays(0, [1, 2, 3, 4, 5], 12), 13); // Escalate delivers any weekday, ordered every 12 days: Sun → Mon (1) + 12
assert.equal(coverDays(5, [5], 7), 14); // Fri-only delivery, ordered Fri: arrives next Fri (7) + 7
assert.equal(coverDays(2, [], 9), 9); // no delivery days: just the gap
assert.equal(suggestQty(7, 4 / 7, 1), 3); // 1 a day for 4 days, 1 in stock
console.log("orderQty ok");
