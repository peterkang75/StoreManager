// npx tsx shared/notifyTexts.check.ts
import assert from "node:assert/strict";
import { noticeOf } from "./notify";
import * as t from "./notifyTexts";

const all: string[] = [];
const say = (s: string | null) => { assert.ok(s); all.push(s!); return s!; };
assert.equal(t.mondayOf("2026-12-06"), "2026-11-30"); assert.equal(t.mondayOf("2026-12-07"), "2026-12-07"); assert.equal(t.mondayOf("2026-12-09"), "2026-12-07");
assert.equal(say(t.rosterOutText("2026-12-07")), "[Roster] Roster for the week of Mon 7 Dec is out. Open the app to see your shifts.");
const a = { start: "09:00", end: "15:00" }, b = { start: "10:00", end: "16:30" };
assert.equal(say(t.shiftChangedText("Sushi", "2026-12-08", a, b)), "[Roster] Your Sushi shift on Tue 8 Dec changed: now 10:00 am – 4:30 pm (was 9:00 am – 3:00 pm).");
assert.equal(say(t.shiftChangedText("Sushi", "2026-12-08", null, b)), "[Roster] Your Sushi shift on Tue 8 Dec was added: 10:00 am – 4:30 pm.");
assert.equal(say(t.shiftChangedText("Sushi", "2026-12-08", a, null)), "[Roster] Your Sushi shift on Tue 8 Dec was removed. Check your roster.");
assert.equal(t.shiftChangedText("Sushi", "2026-12-08", a, { ...a }), null); // a note edited, the hours the same: not news
assert.equal(say(t.shiftTomorrowText([{ store: "Sushi", ...a }, { store: "Sandwich", start: "16:00", end: "20:00" }])), "[Roster] You work tomorrow: Sushi, 9:00 am – 3:00 pm and Sandwich, 4:00 pm – 8:00 pm.");
assert.deepEqual(noticeOf(all[1]), { title: "Your Sushi shift on Tue 8 Dec changed", body: "now 10:00 am – 4:30 pm (was 9:00 am – 3:00 pm)." });
assert.deepEqual(noticeOf(all[4]), { title: "You work tomorrow", body: "Sushi, 9:00 am – 3:00 pm and Sandwich, 4:00 pm – 8:00 pm." });

// timesheets and notices
assert.equal(say(t.timesheetsWaitingText(17, "2026-11-30")), "[Timesheets] 17 timesheets are waiting for approval. The oldest is from Mon 30 Nov.");
assert.equal(say(t.timesheetsWaitingText(1, "2026-12-05")), "[Timesheets] 1 timesheet is waiting for approval. The oldest is from Sat 5 Dec.");
assert.equal(say(t.timesheetChangedText("2026-12-01", a, b, "  left early,\n as agreed ")), "[Timesheets] Your timesheet for Tue 1 Dec was changed: now 10:00 am – 4:30 pm (was 9:00 am – 3:00 pm). Reason: left early, as agreed");
assert.equal(say(t.timesheetChangedText("2026-12-01", a, null)), "[Timesheets] Your timesheet for Tue 1 Dec was removed by your manager. Ask them if that is not right.");
assert.equal(t.timesheetChangedText("2026-12-01", a, { ...a }, "x"), null);
assert.equal(say(t.noticeNewText("Cash Envelope Count Must Match App Record")), "[Notice] New notice: Cash Envelope Count Must Match App Record");
assert.deepEqual(noticeOf(t.noticeNewText("Closed on Friday")), { title: "New notice", body: "Closed on Friday" });
assert.ok(t.noticeNewText("x".repeat(500)).length <= 141);

// money and the owner's own
assert.equal(say(t.cashDifferenceText("Sandwich", "2026-12-01", 42.15)), "[Cash] Sandwich cash is $42.15 short for Tue 1 Dec. Open Cash to check.");
assert.equal(say(t.cashDifferenceText("Sushi", "2026-12-01", -1250)), "[Cash] Sushi cash is $1,250.00 over for Tue 1 Dec. Open Cash to check.");
assert.equal(noticeOf(all[all.length - 2]).title, "Sandwich cash is $42.15 short for Tue 1 Dec"); // the cents' dot does not end the title
assert.equal(t.laterHm("21:00", 45), "21:45"); assert.equal(t.laterHm("22:45", 45), "23:15"); assert.equal(t.laterHm("23:30", 45), "23:15"); assert.equal(t.laterHm("08:20", 45), "09:05");
assert.equal(say(t.closeNotDoneText("Sushi", "21:00")), "[Close] Sushi daily close is not done yet. The last shift ended at 9:00 pm.");
assert.equal(say(t.invoicesDueText({ soon: 8, total: 1250, overdue: 40 })), "[Invoices] 8 invoices are due this week: $1,250.00. 40 more are already overdue.");
assert.equal(say(t.invoicesDueText({ soon: 1, total: 99.5, overdue: 0 })), "[Invoices] 1 invoice is due this week: $99.50.");
assert.equal(say(t.invoicesDueText({ soon: 0, total: 0, overdue: 1 })), "[Invoices] 1 invoice is overdue. Open Accounts Payable to see it.");
assert.equal(t.invoicesDueText({ soon: 0, total: 0, overdue: 0 }), null);
assert.equal(say(t.reviewInboxText(3)), "[Inbox] 3 new items are waiting in the review inbox. Open it to sort them.");
assert.equal(say(t.morningSummaryText("Sushi", { close: "done", cash: 3.1, waiting: 17, soon: 8, total: 1250, overdue: 40 })),
  "[Summary] Sushi this morning: yesterday's close is done · 17 timesheets waiting · 8 invoices due this week ($1,250.00) · 40 invoices overdue.");
assert.equal(say(t.morningSummaryText("Sandwich", { close: "missing", cash: -22.3, waiting: 0, soon: 0, total: 0, overdue: 0 })), "[Summary] Sandwich this morning: yesterday's close is missing · cash was $22.30 over.");
assert.equal(say(t.morningSummaryText("Sushi", { close: null, cash: null, waiting: 0, soon: 0, total: 0, overdue: 0 })), "[Summary] Sushi this morning: nothing is waiting.");
assert.equal(noticeOf(all[all.length - 3]).title, "Sushi this morning");

// every text: a topic tag first, plain English, no product or machine words, nothing left unfilled
for (const s of all) {
  assert.match(s, /^\[[A-Z][a-z]+\] \S/, s); assert.doesNotMatch(s, /\b(crew|robot|bot|automated)\b/i, s);
  assert.doesNotMatch(s, /undefined|null|NaN|\$\{/, s); assert.ok(s.length <= 300, s); assert.ok(noticeOf(s).title.length <= 80, s);
}
if (process.argv.includes("--show")) for (const s of all) console.log(JSON.stringify(noticeOf(s)));
console.log("notifyTexts ok");
