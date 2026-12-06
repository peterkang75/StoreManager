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

// every text: a topic tag first, plain English, no product or machine words, nothing left unfilled
for (const s of all) {
  assert.match(s, /^\[[A-Z][a-z]+\] \S/, s); assert.doesNotMatch(s, /\b(crew|robot|bot|automated)\b/i, s);
  assert.doesNotMatch(s, /undefined|null|NaN|\$\{/, s); assert.ok(s.length <= 300, s); assert.ok(noticeOf(s).title.length <= 80, s);
}
if (process.argv.includes("--show")) for (const s of all) console.log(JSON.stringify(noticeOf(s)));
console.log("notifyTexts ok");
