// node remind.check.mjs — self-check for the outbox picking and the text rules
import assert from "node:assert";
import { pickOutbox, badText, noTag, sydneyDay } from "./remind.mjs";
const now = Date.parse("2026-12-06T06:00:00Z"), ago = h => new Date(now - h * 3600_000).toISOString(), day = sydneyDay(new Date(now));
const m = (id, h) => ({ id, createdAt: ago(h), text: "[Order] x" });
assert.equal(pickOutbox([m("a", 1), m("b", 0.5)], {}, now).next.id, "a");                          // oldest first
assert.deepEqual(pickOutbox([m("a", 4), m("b", 1)], {}, now).stale.map(x => x.id), ["a"]);          // older than 3 h: dropped
assert.equal(pickOutbox([m("a", 4), m("b", 1)], {}, now).next.id, "b");
assert.equal(pickOutbox([m("a", 1)], { a: { status: "unclear" } }, now).next, null);               // unclear: never again
assert.equal(pickOutbox([m("a", 1)], { a: { status: "posting" } }, now).next, null);               // crashed mid-post: never again
assert.equal(pickOutbox([m("a", 1)], { a: { status: "not sent: login" } }, now).next.id, "a");     // certainly not posted: may retry
const six = Object.fromEntries([1, 2, 3, 4, 5, 6].map(i => [`s${i}`, { status: "sent", day }]));
assert.equal(pickOutbox([m("a", 1)], six, now).next, null); assert.equal(pickOutbox([m("a", 1)], six, now).capped, true); // daily cap
assert.equal(pickOutbox([m("a", 1)], { s1: { status: "sent", day: "2026-12-05" } }, now).next.id, "a"); // yesterday's do not count
assert.equal(noTag("test"), null); assert.equal(noTag("[Order] Pearl basket is ready"), null); assert.equal(noTag("Pearl basket"), "no topic tag");
assert.equal(badText("[Order] sent by the robot"), "robot wording"); assert.equal(badText("[Order] 주문"), "not English");
console.log("ok");
