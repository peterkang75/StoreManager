import assert from "node:assert/strict";
import { buildReminders, cycleOf, remindDay, shortSupplier, type ReminderRow } from "./orderReminder";

const every = (start: string, gap: number, n: number, qty = 2) => Array.from({ length: n }, (_, i) => {
  const d = new Date(`${start}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + i * gap); return { day: d.toISOString().slice(0, 10), qty };
});
const weekly = every("2026-09-04", 7, 13); // Fridays, last one 2026-11-27
assert.deepEqual(cycleOf(weekly), { interval: 7, usualQty: 2, last: "2026-11-27" });
assert.equal(cycleOf(every("2026-10-16", 7, 7)), null); // only 7 weeks: not regular yet
assert.equal(cycleOf([...weekly, { day: "2026-11-30", qty: 9 }])!.usualQty, 2); // one odd order does not move "usual"

// due the day before it usually comes: last Fri 27 Nov + 7 days - 1 = Thu 3 Dec
assert.equal(remindDay("2026-11-27", 7, null), "2026-12-03");
assert.equal(remindDay("2026-11-27", 7, []), "2026-12-03");
assert.equal(remindDay("2026-11-27", 7, [1, 3]), "2026-12-02"); // fixed order days Mon/Wed: nearest is the Wednesday before
assert.equal(remindDay("2026-12-01", 5, [1, 3]), "2026-12-07"); // due Sat: Monday after is nearer than the Wednesday just gone
assert.equal(shortSupplier("YK Investment Pty Ltd T/A MARU FOOD"), "Maru Food");
assert.equal(shortSupplier("Foodlink Australia Pty Ltd"), "Foodlink");
assert.equal(shortSupplier("Pomona (Kaffa Group)"), "Pomona");
assert.equal(shortSupplier("Cn Paultry"), "Cn Paultry");
assert.equal(remindDay("2026-11-27", 7, [4]), "2026-12-03");    // Thursday is an order day

const row = (over: Partial<ReminderRow> = {}): ReminderRow => ({ store: "Sushi", supplier: "Nippon", name: "Soy sauce", unit: "CAR", buys: weekly, placeDays: null, crewDay: null, ...over });
assert.deepEqual(buildReminders([row()], "2026-12-02"), []); // a day early: nothing, and no message at all
assert.deepEqual(buildReminders([row()], "2026-12-04"), []); // a day late: not repeated
assert.equal(buildReminders([row(), row({ name: "Rice 20kg", unit: "EACH", buys: every("2026-09-04", 7, 13, 3) })], "2026-12-03")[0].text,
  "[Order]\nGuys, we usually ordered around now\nNippon\nRice 20kg (usually 3),\nSoy sauce (usually 2 ctn)");
assert.equal(buildReminders([row(), row({ supplier: "YK Investment Pty Ltd T/A MARU FOOD", name: "Nori", unit: null })], "2026-12-03")[0].text,
  "[Order]\nGuys, we usually ordered around now\nNippon\nSoy sauce (usually 2 ctn)\n\nMaru Food\nNori (usually 2)"); // a blank line between suppliers
assert.deepEqual(buildReminders([row({ crewDay: "2026-12-01" })], "2026-12-03"), []); // already in a Crew order
assert.deepEqual(buildReminders([row({ buys: every("2026-11-01", 2, 14) })], "2026-11-29"), []); // comes every 2 days: no reminder
const many = Array.from({ length: 7 }, (_, i) => row({ name: `Item ${i + 1}` }));
assert.ok(buildReminders(many, "2026-12-03")[0].text.endsWith("Item 4 (usually 2 ctn),\nItem 5 (usually 2 ctn), +2 more"));
console.log("orderReminder ok");
