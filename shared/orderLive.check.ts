// npx tsx shared/orderLive.check.ts
import assert from "node:assert/strict";
import { liveFor, answerFits, combine, busyText, heldBand, heldText, type LiveRow, candidateText, candidateNotice, CANDIDATE_WAIT, CANDIDATE_WAIT_OWNER } from "./orderLive";

const o = (x: Partial<LiveRow>): LiveRow => ({ id: "a", status: "failed", channel: "robot", day: "2026-12-11", made: "2026-12-10", pressed: false, error: true, hasBasket: true, ...x });
const T = "2026-12-10", D = "2026-12-11";
assert.equal(liveFor([], "robot", D, T), null);                                                               // the first order of a day meets nothing: never asked, never delayed
assert.deepEqual(liveFor([o({})], "robot", D, T), { kind: "fold", id: "a" });                                  // stopped before anything was ordered: still waiting
assert.deepEqual(liveFor([o({ status: "in_cart" })], "robot", D, T), { kind: "fold", id: "a" });
assert.deepEqual(liveFor([o({ status: "queued", error: false })], "robot", D, T), { kind: "fold", id: "a" });
assert.equal(liveFor([o({})], "robot", "2026-12-12", T), null);                                               // another delivery day: its own order
assert.deepEqual(liveFor([o({ status: "working" })], "robot", D, T), { kind: "busy", why: "Crew is ordering this now" });
assert.deepEqual(liveFor([o({ status: "placing", error: false })], "robot", D, T), { kind: "busy", why: "Checking with the supplier" });
assert.deepEqual(liveFor([o({ status: "sent" })], "robot", D, T), { kind: "second", id: "a", day: D, unclear: false });  // really placed: never changed
assert.deepEqual(liveFor([o({ status: "placing" })], "robot", D, T), { kind: "second", id: "a", day: D, unclear: true }); // unclear press: treated as gone
assert.deepEqual(liveFor([o({ pressed: true })], "robot", D, T), { kind: "second", id: "a", day: D, unclear: true });     // pressed once: not certainly un-sent
assert.deepEqual(liveFor([o({ hasBasket: false })], "robot", D, T), { kind: "second", id: "a", day: D, unclear: true });
assert.deepEqual(liveFor([o({ id: "b" }), o({ status: "sent" })], "robot", D, T), { kind: "fold", id: "b" });   // one gone, one waiting: the waiting one is asked about
assert.deepEqual(liveFor([o({ id: "b", pressed: true }), o({ status: "sent" })], "robot", D, T), { kind: "second", id: "a", day: D, unclear: false }); // the placed one is the one shown
assert.equal(liveFor([o({ status: "cancelled" })], "robot", D, T), null);
assert.equal(liveFor([o({ status: "cancelling" })], "robot", D, T), null);
// no day named: the same delivery only on the day it was made
assert.deepEqual(liveFor([o({ day: "", made: T, status: "sent" })], "email", "", T), { kind: "second", id: "a", day: "", unclear: false });
assert.equal(liveFor([o({ day: "", made: "2026-12-09", status: "sent" })], "email", "", T), null);
assert.deepEqual(liveFor([o({ day: "", made: T, channel: "email" })], "email", "", T), { kind: "fold", id: "a" });
assert.deepEqual(liveFor([o({ day: "", made: T, channel: "sms", status: "sending" })], "sms", "", T), { kind: "busy", why: "Crew is ordering this now" });
assert.deepEqual(liveFor([o({ day: "", made: T, channel: "email" })], "manual", "", T), { kind: "second", id: "a", day: "", unclear: true }); // recorded by hand: never merged

// an answer is carried out only for the very state it was given for
const fold = { kind: "fold" as const, id: "a" }, gone = { kind: "second" as const, id: "a", day: D, unclear: false };
assert.ok(answerFits(fold, "s1", { how: "combine", id: "a", stamp: "s1" }));
assert.ok(answerFits(fold, "s1", { how: "replace", id: "a", stamp: "s1" }));
assert.ok(!answerFits(fold, "s1", null));                                          // never silently
assert.ok(!answerFits(fold, "s2", { how: "combine", id: "a", stamp: "s1" }));      // something changed since (another phone answered first)
assert.ok(!answerFits(fold, "s1", { how: "extra", id: "a", stamp: "s1" }));        // not a choice a waiting order offers
assert.ok(answerFits(gone, "s1", { how: "extra", id: "a", stamp: "s1" }));
assert.ok(!answerFits(gone, "s1", { how: "combine", id: "a", stamp: "s1" }));      // an order that has gone is never changed
assert.ok(!answerFits(gone, "s1", { how: "extra", id: "b", stamp: "s1" }));
assert.ok(!answerFits({ kind: "busy", why: "x" }, "s1", { how: "extra", id: "a", stamp: "s1" }));
assert.deepEqual(combine([{ productId: "sal", qty: 3 }, { productId: "king", qty: 2 }], [{ productId: "sal", qty: 2 }, { productId: "tuna", qty: 1 }]),
  [{ productId: "sal", qty: 5 }, { productId: "king", qty: 2 }, { productId: "tuna", qty: 1 }]);

const words = [busyText("Crew is ordering this now"), heldBand(2, "Fri 11 Dec", false, "8:00 pm"), heldBand(1, null, true, null), heldText("Pearl", 3, "Fri 11 Dec", false), heldText("Pearl", 1, null, true)];
assert.ok(!/robot/i.test(JSON.stringify(words)));                                 // staff never read "robot"
assert.deepEqual(heldBand(2, "Fri 11 Dec", false, "8:00 pm"), { title: "2 items not sent", text: "An order for Fri 11 Dec has already gone. These wait here until someone chooses. They won't go at 8:00 pm." });
assert.deepEqual(heldBand(2, "Fri 11 Dec", true, "8:00 pm"), { title: "2 items go at 8:00 pm", text: "An order for Fri 11 Dec is already waiting. These are added to it at 8:00 pm and go as one order." });
assert.equal(heldBand(1, null, true, "8:00 pm").title, "1 item goes at 8:00 pm");
assert.deepEqual(heldBand(2, "Fri 11 Dec", false, "8:00 pm", true, true), { title: "2 items go at 8:00 pm", text: "An order for Fri 11 Dec has already gone. These go at 8:00 pm as an extra order — if it reaches the supplier's minimum order." });
assert.equal(heldBand(1, null, false, "8:00 pm", true).text, "An order for today has already gone. This goes at 8:00 pm as an extra order.");
assert.equal(heldBand(2, "Fri 11 Dec", false, null, true).title, "2 items not sent"); // no automatic send: a person chooses, as before
assert.equal(heldBand(1, null, true, null).text, "An order for today is already waiting. This waits here until someone chooses.");
assert.equal(heldText("Pearl", 3, "Fri 11 Dec", false), "[Order] Pearl: 3 items were NOT sent — an order for Fri 11 Dec has already gone. Open the Order screen and choose what to do.");
// D: while the question is open, a send for the same delivery waits — with the reason
assert.deepEqual(liveFor([o({ day: "", made: T, status: "in_cart", asked: true })], "robot", "", T), { kind: "busy", why: CANDIDATE_WAIT });
assert.deepEqual(liveFor([o({ day: "", made: T, status: "cancelled", asked: true })], "robot", "", T), null);
assert.match(busyText(CANDIDATE_WAIT).text, /owner has answered/);
assert.doesNotMatch(candidateNotice("Sushi", "Pearl", "SO-9") + CANDIDATE_WAIT + CANDIDATE_WAIT_OWNER, /robot/i);
// D: the one question about an order on their list that Crew did not send
const cand = candidateText({ no: "SO-881", date: "2026-12-19", total: 212.5, lines: [{ code: "SAL", qty: 3, name: "Salmon whole" }, { code: "ZZ9", qty: 1, name: null }] }, "Pearl Seafoods", "Sat 19 Dec");
assert.deepEqual(cand, { title: "Is this the order?", text: "Pearl Seafoods shows an order Crew did not send: SO-881, Sat 19 Dec, $212.50. Is it this order?", lines: ["3 × Salmon whole", "1 × ZZ9"] });
assert.equal(candidateText({ no: "77", date: null, total: null, lines: null }, "Pearl", null).text, "Pearl shows an order Crew did not send: 77. Is it this order?");
assert.doesNotMatch(cand.text, /robot/i);
console.log("orderLive ok");
