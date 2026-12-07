import assert from "node:assert/strict";
import { latestPerDay } from "./latestClose";

const r = (id: string, date: string, createdAt: string, storeId = "s") => ({ id, storeId, date, createdAt, total: 100 });
// a day sent twice 70 seconds apart: only the later one counts, whatever order the rows come in
const twice = [r("b", "2026-07-30", "2026-07-30T11:01:10Z"), r("a", "2026-07-30", "2026-07-30T11:00:00Z"), r("c", "2026-07-31", "2026-07-31T11:00:00Z")];
for (const rows of [twice, [...twice].reverse()]) {
  const out = latestPerDay(rows).sort((x, y) => x.date.localeCompare(y.date));
  assert.deepEqual(out.map(x => [x.id, x.sent]), [["b", 2], ["c", 1]]);
  assert.equal(out.reduce((s, x) => s + x.total, 0), 200);
}
// same date in two stores stays two closes
assert.equal(latestPerDay([r("a", "2026-07-30", "2026-07-30T11:00:00Z", "s1"), r("b", "2026-07-30", "2026-07-30T11:00:00Z", "s2")]).length, 2);
assert.deepEqual(latestPerDay([]), []);
console.log("latestClose ok");
