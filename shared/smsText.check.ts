import assert from "node:assert/strict";
import { noEmoji, smsPlain, smsTexts, orderSmsWhy, SMS_MAX, SMS_MAX_WIDE } from "./smsText";
import { smsParts } from "./hireText";
import { orderText } from "./orderText";

// today's failure: a curly apostrophe and an emoji in the note
assert.equal(smsPlain("Please don’t forget to include takeaway ginger for sushi🙏"), "Please don't forget to include takeaway ginger for sushi");
assert.equal(smsPlain("“ok” – 2 × café… 👍🏽 a‍️"), '"ok" - 2 x café... a');
assert.equal(smsPlain("Crème brûlée ＡＢ"), "Crème brulée AB"); // è é are in the alphabet and stay; û is not: u
assert.equal(smsPlain("김치 2박스 🙏"), "김치 2박스"); // another alphabet is kept, the picture is not

const items = Array.from({ length: 18 }, (_, i) => ({ qty: i + 1, unit: "CTN", name: `SOME PRODUCT WITH A LONG NAME NUMBER ${i}`, sku: `YZ${1000 + i}` }));
const note = "Please don’t forget to include takeaway ginger for sushi🙏";
const order = orderText({ store: "Sushime Kogarah", acc: "00040", items, note, sms: true, whatsapp: "https://chat.whatsapp.com/AbC123" });
assert.ok(order.length > 851);
const parts = smsTexts(order);
assert.equal(parts.length, 2);
assert.ok(parts[0].startsWith("(1/2) Sushime Kogarah (Acc 00040)\n") && parts[1].startsWith("(2/2) Sushime Kogarah (Acc 00040)\n"));
for (const p of parts) { assert.ok(p.length <= SMS_MAX); assert.ok(smsParts(p) === Math.ceil(p.length / 153), "plain alphabet only"); }
// whole lines only, nothing lost, nothing twice
const body = parts.map(p => p.split("\n").slice(1)).flat().filter(Boolean);
assert.deepEqual(body, smsPlain(order).split("\n").slice(1).filter(Boolean));
assert.ok(parts[1].endsWith("https://chat.whatsapp.com/AbC123"));
assert.deepEqual(smsTexts(smsTexts("short ’text’")[0]), ["short 'text'"]); // one text stays one, unmarked; and it is stable
assert.deepEqual(smsTexts(order), smsTexts(order));

// a Korean note: several texts under the smaller limit; one endless line is cut, never refused
const wide = smsTexts(orderText({ store: "S", acc: null, items, note: "김치도 부탁드립니다", sms: true }));
assert.ok(wide.length >= 2 && wide.every(p => p.length <= SMS_MAX_WIDE));
const long = smsTexts("Head\n" + "word ".repeat(400) + "\n" + "x".repeat(2000));
assert.ok(long.length > 3 && long.every(p => p.length <= SMS_MAX) && long.join("").split("x").length - 1 === 2000);

assert.ok(!/Guni|nginx|203/.test(orderSmsWhy("Guni 203 (nginx): character limit exceeds")));
assert.ok(orderSmsWhy("Guni 500", 1, 2).includes("Part 1 of 2 went"));
// the note field: pictures go, everything a person means stays (curly quotes, other alphabets, line breaks)
assert.equal(noEmoji("Don’t forget – ginger 🙏👍🏽\n김치 “2” ❤️"), "Don’t forget – ginger \n김치 “2” ");
assert.equal(noEmoji("plain note, 10am"), "plain note, 10am");
console.log("smsText ok");
