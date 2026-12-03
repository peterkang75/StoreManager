// npx tsx shared/packSize.check.ts
import assert from "node:assert/strict";
import { parsePack, unitPriceLabel } from "./packSize";

assert.deepEqual(parsePack("PET Cup 14oz (1000/CTN)", ""), { qty: 1000, unit: "ea" });
assert.deepEqual(parsePack("Sushi Box SS, SMALL (100/PCK)", ""), { qty: 100, unit: "ea" });
assert.deepEqual(parsePack("MASAGO ORANGE 400G/20", ""), { qty: 0.4, unit: "kg" });
assert.equal(unitPriceLabel(18.25, { qty: 0.4, unit: "kg" }), "$4.56/100g");
assert.equal(unitPriceLabel(6, { qty: 2, unit: "L" }), "$0.30/100ml");
assert.equal(unitPriceLabel(45, { qty: 1000, unit: "ea" }), "$0.045/개");
assert.equal(unitPriceLabel(null, { qty: 1, unit: "kg" }), null);
assert.equal(unitPriceLabel(5, null), null);
console.log("packSize ok");
