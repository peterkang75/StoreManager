// npx tsx shared/orderAuto.check.ts
import assert from "node:assert/strict";
import { autoAction, byHandText, dueAt, farAbove, holdText, mustSendText, remindText, resultText, sendDayFor, sydney } from "./orderAuto";

const syd = (s: string) => new Date(`${s}+11:00`); // Sydney is UTC+11 in December
assert.deepEqual(sydney(syd("2026-12-07T19:59")), { day: "2026-12-07", hm: "19:59" });
assert.deepEqual(sydney(new Date("2026-07-03T16:30:00Z")), { day: "2026-07-04", hm: "02:30" }); // winter, UTC+10

// due: from the minute itself, for three hours
assert.equal(dueAt(syd("2026-12-07T19:59"), "20:00", null), false);
assert.equal(dueAt(syd("2026-12-07T20:00"), "20:00", null), true);
assert.equal(dueAt(syd("2026-12-07T20:07"), "20:00", null), true);  // the server came back at 8:07 pm: still done (the day's claim stops a second go)
assert.equal(dueAt(syd("2026-12-07T23:00"), "20:00", null), true);
assert.equal(dueAt(syd("2026-12-07T23:01"), "20:00", null), false); // down all evening: not sent in the night
assert.equal(dueAt(syd("2026-12-08T00:10"), "23:30", null), false); // shortcut kept visible: a late-evening time is not caught up after midnight
assert.equal(dueAt(syd("2026-12-07T20:00"), null, null), false);
// a time set after it has passed waits for tomorrow
assert.equal(dueAt(syd("2026-12-07T20:30"), "20:00", syd("2026-12-07T20:20")), false);
assert.equal(dueAt(syd("2026-12-07T20:30"), "20:00", syd("2026-12-07T19:40")), true);
assert.equal(dueAt(syd("2026-12-08T20:00"), "20:00", syd("2026-12-07T20:20")), true);

// amber rows, and what happens at the send time
const usual = [{ name: "Tuna Saku", qty: 3, last: 2 }], odd = [...usual, { name: "Prawn Cutlet 1kg", qty: 20, last: 2 }];
assert.deepEqual(farAbove(odd).map(l => l.name), ["Prawn Cutlet 1kg"]);
assert.equal(autoAction({ noCancel: true, lines: usual }), "send");
assert.equal(autoAction({ noCancel: true, lines: odd }), "hold");   // cannot be cancelled once placed: a person looks first
assert.equal(autoAction({ noCancel: false, lines: odd }), "send");  // every other supplier: goes, and the text names the item

// the texts: short, named item and amount, never "robot"
assert.equal(remindText("Pearl Seafoods", "20:00", usual), "[Order] Pearl Seafoods basket is ready to check. Sends at 8:00 pm.");
assert.equal(remindText("Pearl Seafoods", null, odd), "[Order] Pearl Seafoods basket is ready to check. Check: Prawn Cutlet 1kg 20 (last order 2).");
assert.match(holdText("Pearl Seafoods", odd), /NOT sent: Prawn Cutlet 1kg 20 \(last order 2\)/);
assert.equal(resultText("Green Star", "placed", null, "Avocado 9 (last order 1)"), "[Order] Green Star order was sent automatically. Unusual amount: Avocado 9 (last order 1).");
assert.match(resultText("Pearl Seafoods", "waiting", null, null), /NOT gone yet/);
for (const t of [resultText("Pearl Seafoods", "stopped", "The robot could not log in", null), byHandText("Yangzi"), holdText("P", odd), remindText("P", "20:00", odd)]) assert.doesNotMatch(t, /robot|crew/i);
assert.match(resultText("Pearl Seafoods", "stopped", "NOT ordered — the site shows delivery on Tue 8 Dec, not Mon 7 Dec", null), /did NOT go through: NOT ordered — the site shows delivery on Tue 8 Dec/);
// stage 4: the day a basket held for a later delivery day is sent
assert.equal(sendDayFor("2026-12-14", { nextOnly: true, placeDays: [] }), "2026-12-13");      // Pearl, Monday delivery: Sunday evening, inside the 3 am cut-off
assert.equal(sendDayFor("2026-12-14", { nextOnly: true, placeDays: [2] }), "2026-12-13");     // ordering days do not move a next-delivery-only supplier
assert.equal(sendDayFor("2026-12-17", { nextOnly: false, placeDays: [] }), "2026-12-16");     // no ordering days known: the day before
assert.equal(sendDayFor("2026-12-17", { nextOnly: false, placeDays: [2] }), "2026-12-15");    // orders on Tuesdays: the Tuesday before
assert.equal(sendDayFor("2026-12-15", { nextOnly: false, placeDays: [2] }), "2026-12-08");    // never the delivery day itself
assert.equal(mustSendText("Pearl Seafoods", "2026-12-14"), "[Order] Pearl Seafoods basket for Mon 14 Dec must be sent today. Check it and send it on the Order screen.");
console.log("orderAuto ok");
