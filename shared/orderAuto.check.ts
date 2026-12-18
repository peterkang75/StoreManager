// npx tsx shared/orderAuto.check.ts
import assert from "node:assert/strict";
import { autoAction, byHandText, extraNote, dueAt, farAbove, holdText, mustSendText, remindText, resultText, resumeFills, sendDayFor, skipRemindText, skippedText, sydney, unskippedText } from "./orderAuto";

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
// an automatic extra order: said as one, with what was in it
assert.equal(resultText("Pearl", "placed", null, extraNote([{ name: "Tuna", qty: 3, last: 3 }, { name: "Salmon", qty: 1, last: null }])), "[Order] Pearl: an extra order was sent automatically (3 x Tuna, 1 x Salmon).");
assert.equal(resultText("Pearl", "placed", null, extraNote(odd)), `[Order] Pearl: an extra order was sent automatically (${odd.map(l => `${l.qty} x ${l.name}`).join(", ")}). Unusual amount: ${farAbove(odd).map(l => `${l.name} ${l.qty} (last order ${l.last})`).join(", ")}.`);
assert.match(resultText("Pearl", "stopped", "It needs a person", extraNote([{ name: "Tuna", qty: 3, last: 3 }])), /did NOT go through: It needs a person/);
for (const t of [resultText("Pearl Seafoods", "stopped", "The robot could not log in", null), byHandText("Yangzi"), holdText("P", odd), remindText("P", "20:00", odd)]) assert.doesNotMatch(t, /robot|crew/i);
assert.match(resultText("Pearl Seafoods", "stopped", "NOT ordered — the site shows delivery on Tue 8 Dec, not Mon 7 Dec", null), /did NOT go through: NOT ordered — the site shows delivery on Tue 8 Dec/);
// stage 4: the day a basket held for a later delivery day is sent
assert.equal(sendDayFor("2026-12-14", { nextOnly: true, placeDays: [] }), "2026-12-13");      // Pearl, Monday delivery: Sunday evening, inside the 3 am cut-off
assert.equal(sendDayFor("2026-12-14", { nextOnly: true, placeDays: [2] }), "2026-12-13");     // ordering days do not move a next-delivery-only supplier
assert.equal(sendDayFor("2026-12-17", { nextOnly: false, placeDays: [] }), "2026-12-16");     // no ordering days known: the day before
assert.equal(sendDayFor("2026-12-17", { nextOnly: false, placeDays: [2] }), "2026-12-15");    // orders on Tuesdays: the Tuesday before
assert.equal(sendDayFor("2026-12-15", { nextOnly: false, placeDays: [2] }), "2026-12-08");    // never the delivery day itself
assert.equal(mustSendText("Pearl Seafoods", "2026-12-14"), "[Order] Pearl Seafoods basket for Mon 14 Dec must be sent today. Check it and send it on the Order screen.");
// the standing order switched back on: fill the current delivery's basket now?
const on = { claimed: false, removedDay: null, day: "2026-12-09", orderToday: false, hm: "14:00", autoAt: "20:00" };
assert.equal(resumeFills(on), true);                                                        // off since last week, nothing filled for this day yet
assert.equal(resumeFills({ ...on, claimed: true, removedDay: "2026-12-09" }), true);         // the switch took today's lines out: they come back
assert.equal(resumeFills({ ...on, claimed: true }), false);                                  // filled and already sent (or emptied by a person) before the switch: not again
assert.equal(resumeFills({ ...on, claimed: true, removedDay: "2026-12-08" }), false);        // the lines taken out were another day's
assert.equal(resumeFills({ ...on, orderToday: true }), false);                               // someone sent an order by hand while it was off
assert.equal(resumeFills({ ...on, hm: "20:00" }), false);                                    // tonight's send time has come: from the next delivery
assert.equal(resumeFills({ ...on, hm: "23:30", autoAt: null }), true);                       // no automatic send: there is no send time to miss
// a delivery day skipped: what people are told
assert.equal(skippedText("Pearl", "2026-12-09", "Peter", 0, "20:00"), "Pearl: Peter skipped the Wed 9 Dec delivery. Nothing will be ordered for that day. You can undo it on the Order screen.");
assert.equal(skippedText("Pearl", "2026-12-09", null, 1, "20:00"), "Pearl: Someone skipped the Wed 9 Dec delivery. The standing order is left out, but 1 item added by hand will still go at 8:00 pm. You can undo it on the Order screen.");
assert.equal(unskippedText("Pearl", "2026-12-09", "Peter"), "Pearl: Peter put the Wed 9 Dec delivery back. The standing order goes as usual.");
assert.match(skipRemindText("Pearl", "2026-12-09", null), /^Pearl: the Wed 9 Dec delivery is skipped, so nothing will be ordered\./);
assert.match(skipRemindText("Pearl", "2026-12-09", remindText("Pearl", "20:00", [])), /Sends at 8:00 pm\. The standing order is skipped for Wed 9 Dec/);
console.log("orderAuto ok");
