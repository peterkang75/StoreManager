// Run: npx tsx shared/orderWait.check.ts — which face the waiting screen shows for an order's status
import assert from "node:assert/strict";
import { waitFace, leftOut, sheetEstimate } from "../client/src/pages/admin/OrderWait";
assert.equal(waitFace(undefined), "waiting"); // just sent, not loaded yet
for (const s of ["queued", "working"] as const) assert.equal(waitFace({ status: s, error: null }), "waiting");
assert.equal(waitFace({ status: "placing", error: null }), "waiting");
assert.equal(waitFace({ status: "placing", error: "no confirmation" }), "problem"); // pressed, not confirmed: never "waiting" for ever
assert.equal(waitFace({ status: "sent", error: null }), "success");
for (const s of ["failed", "in_cart", "cancel_failed"] as const) assert.equal(waitFace({ status: s, error: "x" }), "problem");
for (const s of ["cancelled", "cancelling", "clearing"] as const) assert.equal(waitFace({ status: s, error: null }), null); // cancelled: the screen closes
assert.equal(leftOut("Out of stock, not in the cart: Salmon Fillet (SNB17), Tobiko 500g (T5)"), "Salmon Fillet, Tobiko 500g");
assert.equal(leftOut("Note shortened; Out of stock, not in the cart: Eel (E1); more"), "Eel");
assert.equal(leftOut("Note shortened"), null); assert.equal(leftOut(null), null);
assert.equal(sheetEstimate([{ productId: "a", fill: 2, flags: [] }, { productId: "x", fill: 9, flags: ["extra"] }], id => (id === "a" ? 126 : null)), 252);
assert.equal(sheetEstimate([{ productId: "a", fill: 2, flags: [] }, { productId: "b", fill: 1, flags: [] }], id => (id === "a" ? 126 : null)), null); // a line without a price: no figure
console.log("orderWait ok");
