import assert from "node:assert/strict";
import { contactHref, orderNote, orderText, whatsappLink } from "./orderText";

const items = [{ qty: 2, unit: null, name: "SUSHI RICE 20KG", sku: "AE10260" }, { qty: 10, unit: "CTN", name: "NORI 100S", sku: null }];
assert.equal(orderText({ store: "Sushime Kogarah", acc: "00040", items, note: null }),
  "Sushime Kogarah (Acc 00040)\n\n2 x SUSHI RICE 20KG (code AE10260)\n10 x CTN NORI 100S\n\nNo need to reply. If there is any problem with this order, please reply to this email.");
// no customer number → no brackets; a note only when there is one
assert.equal(orderText({ store: "Sushime Kogarah", acc: " ", items: items.slice(0, 1), note: " before 10am " }),
  "Sushime Kogarah\n\n2 x SUSHI RICE 20KG (code AE10260)\n\nNote: before 10am\n\nNo need to reply. If there is any problem with this order, please reply to this email.");
assert.equal(orderText({ store: "Sushime Kogarah", acc: "SUIME", items, note: "thanks", sms: true }),
  "Sushime Kogarah (Acc SUIME)\n\n2 x SUSHI RICE 20KG (AE10260)\n10 x CTN NORI 100S\n\nNote: thanks\n\nThis number cannot receive replies. If there is any problem with this order, please contact Sushime Kogarah directly.");
const wa = "https://chat.whatsapp.com/AbC123";
assert.ok(orderText({ store: "S", acc: null, items, note: null, whatsapp: wa }).endsWith("\n\nNo need to reply. If you have any question about this order, please message us on WhatsApp: https://chat.whatsapp.com/AbC123"));
assert.ok(orderText({ store: "S", acc: null, items, note: null, sms: true, whatsapp: wa }).endsWith("10 x CTN NORI 100S\n\nThis number cannot receive replies. Questions about this order: WhatsApp\n\nhttps://chat.whatsapp.com/AbC123"));
assert.ok(!/reply here|reply to this number/i.test(orderText({ store: "S", acc: null, items, note: null, sms: true }))); // a text never invites a reply
for (const sms of [true, false]) assert.ok(orderText({ store: "S", acc: null, items, note: null, sms, whatsapp: wa + "?mode=gi_t" }).endsWith(wa)); // the invite's tail is dropped
assert.ok(orderText({ store: "S", acc: null, items, note: null, sms: true, whatsapp: "https://wa.me/61400000000?text=Hi" }).endsWith("https://wa.me/61400000000?text=Hi"));
assert.equal(whatsappLink(" https://chat.whatsapp.com/AbC123 "), wa);
assert.equal(whatsappLink("https://wa.me/61400000000"), "https://wa.me/61400000000");
for (const bad of ["http://wa.me/61400000000", "https://wa.me/", "https://evil.com/chat.whatsapp.com/x", "https://chat.whatsapp.com.evil.com/x", "wa.me/614", ""]) assert.equal(whatsappLink(bad), null, bad);
assert.equal(contactHref({ whatsapp: wa, phone: "0406 262 343", email: "a@b.com" }), wa);
assert.equal(contactHref({ whatsapp: null, phone: "0406 262 343", email: "a@b.com" }), "tel:0406262343");
assert.equal(contactHref({ whatsapp: "https://evil.com/x", phone: null, email: "order@maru-food.com" }), "mailto:order@maru-food.com");
assert.equal(contactHref({ whatsapp: null, phone: "", email: null }), null);
console.log("orderText ok");

// the day staff picked: one line after the items, none when no day was picked
assert.ok(orderText({ store: "S", acc: null, items, note: "thanks", sms: true, deliverOn: "2026-12-05" }).includes("NORI 100S\n\nDelivery: Sat 5 Dec\nNote: thanks\n\n"));
assert.ok(!orderText({ store: "S", acc: null, items, note: null }).includes("Delivery"));
// a settled order never shows an old stop text in red; an order that still needs someone always does
const unclear = "The order button was pressed but it is not clear whether the order went through. The owner has been told and will settle it.";
assert.equal(orderNote("sent", unclear), null);
assert.equal(orderNote("sent", "NOT ordered — the site stopped"), null);
assert.deepEqual(orderNote("sent", "Price is up on NORI"), { text: "Price is up on NORI", live: false });
assert.deepEqual(orderNote("cancelled", "Cancelled by supplier: no stock"), { text: "Cancelled by supplier: no stock", live: false });
for (const st of ["placing", "failed", "in_cart", "cancel_failed"]) assert.deepEqual(orderNote(st, unclear), { text: unclear, live: true });
assert.equal(orderNote("failed", null), null);
