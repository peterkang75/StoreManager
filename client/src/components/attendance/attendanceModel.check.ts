// Run: npx tsx client/src/components/attendance/attendanceModel.check.ts
import assert from "node:assert/strict";
import { rosterDue } from "./attendanceModel";
const r = { start: "09:00", end: "15:00", hours: 6 }, now = { date: "2026-12-04", time: "12:00" };
assert.equal(rosterDue({ date: "2026-12-03", roster: r, actual: null }, now), true); // a past day counts
assert.equal(rosterDue({ date: "2026-12-05", roster: r, actual: null }, now), false); // a day to come does not
assert.equal(rosterDue({ date: "2026-12-04", roster: r, actual: null }, now), false); // today, still running
assert.equal(rosterDue({ date: "2026-12-04", roster: r, actual: null }, { ...now, time: "15:00" }), true); // today, ended
assert.equal(rosterDue({ date: "2026-12-04", roster: r, actual: {} as any }, now), true); // today, has a record
assert.equal(rosterDue({ date: "2026-12-05", roster: r, actual: null }), true); // no "now": whole cycle
console.log("attendanceModel ok");
