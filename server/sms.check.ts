import assert from "node:assert/strict";
import { auMobile, quietHours } from "./sms";
assert.equal(auMobile("0406 262 343"), "61406262343");
assert.equal(auMobile("+61 435 754 799"), "61435754799");
assert.equal(auMobile("+61 0435 754 799"), "61435754799");
assert.equal(auMobile("435754799"), "61435754799");
assert.equal(auMobile("02 9999 9999"), null);
assert.equal(auMobile(""), null);
assert.equal(quietHours(new Date("2026-12-02T12:30:00Z")), true);  // 11:30 pm Sydney (AEDT)
assert.equal(quietHours(new Date("2026-12-02T20:30:00Z")), false); // 7:30 am
assert.equal(quietHours(new Date("2026-12-02T18:59:00Z")), true);  // 5:59 am
console.log("sms ok");

// the order text keeps the supplier's wording and codes, the note and who sent it
const { orderSmsText } = await import("./orderingStore");
const t = orderSmsText({ to: null, subject: "Order - Sushi (Olitin) - 2 Dec 2026", body: "Hi X,\n...\nThank you,\nPeter, Sushi (Olitin)",
  items: [{ productId: "p", name: "EEL SAUCE 1.75L", sku: "AB70013", unit: "EA", qty: 2, stock: null }] } as any, "Before 10am");
assert.equal(t, "Order for Sushi (Olitin):\n2 x EA EEL SAUCE 1.75L (AB70013)\nNote: Before 10am\nThanks, Peter, Sushi (Olitin). Please reply here to confirm.");
console.log("order sms ok");
