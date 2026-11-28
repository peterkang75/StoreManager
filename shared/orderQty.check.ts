import assert from "node:assert/strict";
import { coverDays, suggestQty } from "./orderQty";
assert.equal(coverDays(1, [1, 5]), 7); // Nippon delivers Mon/Fri: order Mon → arrives Fri, lasts to next Mon
assert.equal(coverDays(3, [1, 5]), 5); // Wed → Fri, then Mon
assert.equal(coverDays(6, [1, 2, 3, 4, 5, 6]), 3); // Green Star, Sat → Mon, then Tue
assert.equal(coverDays(1, [3]), 9); // weekly Wed delivery, ordered Mon
assert.equal(coverDays(2, []), 7);
assert.equal(suggestQty(7, 4 / 7, 1), 3); // 1 a day for 4 days, 1 in stock
console.log("orderQty ok");
