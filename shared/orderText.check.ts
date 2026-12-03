import assert from "node:assert/strict";
import { orderText } from "./orderText";

const items = [{ qty: 2, unit: null, name: "SUSHI RICE 20KG", sku: "AE10260" }, { qty: 10, unit: "CTN", name: "NORI 100S", sku: null }];
assert.equal(orderText({ store: "Sushime Kogarah", acc: "00040", items, note: null }),
  "Sushime Kogarah (Acc 00040)\n\n2 x SUSHI RICE 20KG (code AE10260)\n10 x CTN NORI 100S\n\nNo need to reply. If there is any problem with this order, please reply to this email.");
// no customer number → no brackets; a note only when there is one
assert.equal(orderText({ store: "Sushime Kogarah", acc: " ", items: items.slice(0, 1), note: " before 10am " }),
  "Sushime Kogarah\n\n2 x SUSHI RICE 20KG (code AE10260)\n\nNote: before 10am\n\nNo need to reply. If there is any problem with this order, please reply to this email.");
assert.equal(orderText({ store: "Sushime Kogarah", acc: "SUIME", items, note: "thanks", sms: true }),
  "Sushime Kogarah (Acc SUIME)\n2 x SUSHI RICE 20KG (AE10260)\n10 x CTN NORI 100S\nNote: thanks\nNo need to reply. If there is any problem with this order, please reply here.");
console.log("orderText ok");
