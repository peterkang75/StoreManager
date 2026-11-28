import assert from "node:assert/strict";
import { daysToNextOrder, suggestQty } from "./orderQty";
assert.equal(daysToNextOrder(1, [1, 5]), 4); // Nippon: order Mon → next Fri
assert.equal(daysToNextOrder(5, [1, 5]), 3); // Fri → Mon
assert.equal(daysToNextOrder(6, [1, 2, 3, 4, 5, 6]), 2); // Green Star Sat → Mon
assert.equal(daysToNextOrder(2, [1]), 6); // Tue, Monday-only → next Mon
assert.equal(daysToNextOrder(1, [1]), 7);
assert.equal(suggestQty(7, 4 / 7, 1), 3); // 1 a day for 4 days, 1 in stock
console.log("orderQty ok");
