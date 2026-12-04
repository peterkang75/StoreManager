import assert from "node:assert/strict";
import { matchOrders, lineDiffs, priceCheck, mayPress, loginAfter, settlePress, type CrewOrder, type SiteOrder } from "./orderWatch";

const L = (s: string) => s.split(" ").map(x => { const [code, qty] = x.split("="); return { code, qty: Number(qty) }; });
assert.deepEqual(lineDiffs(L("a=1 b=2"), L("A=1 B=2")), []);
assert.deepEqual(lineDiffs(L("a=1 b=2"), L("a=3 c=1")), ["a qty 3 (ordered 1)", "b missing", "C not ordered"]);

const crew = (id: string, date: string, lines: string, no: string | null = null): CrewOrder => ({ id, date, no, lines: L(lines) });
const site = (no: string, date: string, lines: string | null, total: number | null = null): SiteOrder => ({ no, date, total, status: null, lines: lines ? L(lines) : null });
const kinds = (rows: ReturnType<typeof matchOrders>) => rows.map(r => `${r.kind}:${r.crew?.id ?? "-"}:${r.site?.no ?? "-"}`).sort();

// by order number, whatever the day
assert.deepEqual(kinds(matchOrders([crew("c1", "2026-12-01", "a=1", "SO-1")], [site("SO-1", "2026-12-09", "a=1")], "2026-11-01")), ["match:c1:SO-1"]);
// a known number that is not on the site = not there (never paired with another order by date)
assert.deepEqual(kinds(matchOrders([crew("c1", "2026-12-01", "a=1", "SO-9")], [site("SO-1", "2026-12-01", "a=1")], "2026-11-01")), ["crew_only:c1:-", "site_only:-:SO-1"]);
// no number: same items within a day wins over another order that day
assert.deepEqual(kinds(matchOrders([crew("c1", "2026-12-01", "a=1")], [site("X", "2026-12-01", "b=5"), site("Y", "2026-12-02", "a=1")], "2026-11-01")), ["match:c1:Y", "site_only:-:X"]);
// the only order that day with other amounts = found but different
const d = matchOrders([crew("c1", "2026-12-01", "a=1")], [site("X", "2026-12-01", "a=2")], "2026-11-01");
assert.equal(d[0].kind, "differs"); assert.deepEqual(d[0].diffs, ["a qty 2 (ordered 1)"]);
// site shows no items: the only one that day is taken; two that day are not guessed
assert.deepEqual(kinds(matchOrders([crew("c1", "2026-12-01", "a=1")], [site("X", "2026-12-01", null)], "2026-11-01")), ["match:c1:X"]);
assert.deepEqual(kinds(matchOrders([crew("c1", "2026-12-01", "a=1")], [site("X", "2026-12-01", null), site("Y", "2026-12-01", null)], "2026-11-01")), ["crew_only:c1:-", "site_only:-:X", "site_only:-:Y"]);
// two days apart is not the same order; Crew orders older than the site list covers are left out
assert.deepEqual(kinds(matchOrders([crew("c1", "2026-12-01", "a=1"), crew("old", "2026-10-01", "a=1")], [site("X", "2026-12-03", "a=1")], "2026-11-01")), ["crew_only:c1:-", "site_only:-:X"]);
// one site order is never used twice
assert.deepEqual(kinds(matchOrders([crew("c1", "2026-12-01", "a=1"), crew("c2", "2026-12-01", "a=1")], [site("X", "2026-12-01", "a=1")], "2026-11-01")), ["crew_only:c2:-", "match:c1:X"]);

// prices: within 10% says nothing; GST-inclusive expectation is not a price rise
const exp = [{ code: "A", name: "Eel Sauce", qty: 2, price: 15.5 }, { code: "B", name: "Ginger", qty: 1, price: 11 }, { code: "C", name: "No price", qty: 1, price: null }];
assert.equal(priceCheck(exp, [{ code: "a", price: 15.5 }, { code: "B", price: 10 }]).note, null); // 10 = 11 / 1.1
const up = priceCheck(exp, [{ code: "A", price: 20 }, { code: "B", price: 10 }]);
assert.equal(up.over, true);
assert.match(up.note!, /Order total \$50\.00 vs about \$41\.00 expected \(\+22%\); Eel Sauce: \$20\.00, was about \$15\.50 \(\+29%\)/);
const one = priceCheck([...exp, { code: "D", name: "Rice", qty: 10, price: 50 }], [{ code: "A", price: 15.5 }, { code: "B", price: 13 }, { code: "D", price: 50 }]);
assert.equal(one.over, false); assert.match(one.note!, /^Ginger: \$13\.00/); // one line up, the order as a whole is not
assert.equal(priceCheck(exp, []).note, null); // nothing to compare

// the order button: once only
assert.equal(mayPress({ pressedAt: null, status: "working" }), true);
assert.equal(mayPress({ pressedAt: "2026-12-03T01:00:00Z", status: "working" }), false);
assert.equal(mayPress({ pressedAt: null, status: "placing" }), false);
// logins: second failure in a row pauses, a success clears the count
assert.deepEqual(loginAfter(0, false), { fails: 1, locked: false });
assert.deepEqual(loginAfter(1, false), { fails: 2, locked: true });
assert.deepEqual(loginAfter(1, true), { fails: 0, locked: false });
console.log("orderWatch ok");

// order times come out of the database as bare UTC text: they must reach the browser with their zone
import { utcIso } from "./orderWatch";
assert.equal(utcIso("2026-12-03 04:11:08.123"), "2026-12-03T04:11:08.123Z"); // 3:11 pm in Sydney, not 4:11 am
assert.equal(utcIso("2026-12-03 04:00:38.1+00"), "2026-12-03T04:00:38.100Z");
assert.equal(utcIso("2026-12-03T15:11:08+11:00"), "2026-12-03T04:11:08.000Z");
assert.equal(utcIso(new Date("2026-12-03T04:11:08Z")), "2026-12-03T04:11:08.000Z");
assert.deepEqual([utcIso(null), utcIso(""), utcIso("soon")], [null, null, null]);
console.log("order times ok");

// an unclear press, settled from their order list: found / not there (two reads) / cannot tell
{
  const mine = crew("c1", "2026-12-04", "SNB17=6"), from = "2026-11-04";
  const v = (s: SiteOrder[], reads: number, others: CrewOrder[] = []) => settlePress("c1", matchOrders([mine, ...others], s, from), reads);
  assert.deepEqual(v([site("S1", "2026-12-04", "SNB17=6", 400)], 1), { verdict: "found", site: site("S1", "2026-12-04", "SNB17=6", 400) }); // there, same items: ordered
  assert.equal(v([site("OLD", "2026-12-02", "SNB17=7")], 1).verdict, "wait"); // nothing yet: their site may be slow, read again
  assert.equal(v([site("OLD", "2026-12-02", "SNB17=7")], 2).verdict, "not_there"); // read twice, nothing from that day on: not ordered
  assert.equal(v([], 2).verdict, "not_there");
  assert.match((v([site("S1", "2026-12-04", "SNB17=12")], 3) as any).why, /S1 is close but not the same: SNB17 qty 12 \(ordered 6\)/); // similar, not identical: never guessed
  assert.match((v([site("S1", "2026-12-04", null)], 3) as any).why, /S1 .* could be it, but their list does not show its items/);
  assert.match((v([site("S1", "2026-12-04", "A=1"), site("S2", "2026-12-04", "B=1")], 3) as any).why, /orders from that day that Crew cannot account for \(S1, S2\)/); // two candidates
  assert.match((v([site("Y", "2026-12-03", "SNB17=6")], 3) as any).why, /Y .* could be it, but it is from the day before/); // yesterday's identical order is not this one
  assert.equal(v([site("S9", "2026-12-04", "SNB17=6")], 2, [crew("c0", "2026-12-04", "SNB17=6", "S9")]).verdict, "not_there"); // that day's identical order belongs to another Crew order
  assert.match((settlePress("c1", matchOrders([mine], [], "2026-12-05"), 3) as any).why, /does not go back to the day/);
  // Pearl, 4 Dec 2026: their list shows no items and its newest order was yesterday's. Read before the button was pressed → not this order: two reads settle it as not there.
  // First read only after the press → a person looks (their dates alone do not rule it out).
  const at = "2026-12-04T09:14:00.000Z", pearl = (date: string, firstSeen: string | null) => [{ no: "PSF_69195", date, total: null, status: "Invoiced", lines: null, firstSeen }];
  const vp = (s: SiteOrder[], reads: number) => settlePress("c1", matchOrders([mine], s, from), reads, at);
  assert.deepEqual([vp(pearl("2026-12-03", "2026-12-04T05:46:00.000Z"), 1).verdict, vp(pearl("2026-12-03", "2026-12-04T05:46:00.000Z"), 2).verdict], ["wait", "not_there"]);
  assert.equal(vp(pearl("2026-12-04", "2026-12-04T05:46:00.000Z"), 2).verdict, "not_there"); // same day, but on their list before the press
  assert.equal(vp(pearl("2026-12-04", "2026-12-04T09:19:00.000Z"), 2).verdict, "found"); // the one order that appeared after the press, on a list without items
  assert.match((settlePress("c1", matchOrders([mine], pearl("2026-12-04", null), from), 2, at) as any).why, /could be it, but their list does not show its items/); // not known when it was first read: a person looks
  // 4 Dec 2026, 10:08 pm: yesterday's order (first read after the press) and the new one are both within a day, so the pairing takes neither —
  // the screen after the button named 69728, and that settles it; without the number two new lines stay with a person
  const two = [...pearl("2026-12-03", "2026-12-04T11:38:00.000Z"), { no: "PSF_69728", date: "2026-12-04", total: null, status: "Ordered", lines: null, firstSeen: "2026-12-04T11:38:00.000Z" }];
  assert.deepEqual(settlePress("c1", matchOrders([mine], two, from), 1, "2026-12-04T11:08:00.000Z", "Order has been placed successfully. Your Order No is 69728 Continue"), { verdict: "found", site: two[1] });
  assert.equal(settlePress("c1", matchOrders([mine], two, from), 1, "2026-12-04T11:08:00.000Z", null).verdict, "found"); // one new order from the press day on
  const three = [...two, { ...two[1], no: "PSF_69729" }];
  assert.match((settlePress("c1", matchOrders([mine], three, from), 2, "2026-12-04T11:08:00.000Z", null) as any).why, /orders from that day that Crew cannot account for \(PSF_69728, PSF_69729\)/);
  assert.equal(settlePress("c1", matchOrders([mine, crew("c2", "2026-12-04", "A=1")], two, from), 2, "2026-12-04T11:08:00.000Z", null).verdict, "unsure"); // another Crew order is waiting for its line too
  assert.match((vp(pearl("2026-12-03", null), 2) as any).why, /could be it/);
  // …unless the screen after the button named that very order number
  const new1 = [{ no: "PSF_69728", date: "2026-12-04", total: null, status: "Ordered", lines: null, firstSeen: "2026-12-04T11:14:00.000Z" }], rows1 = matchOrders([mine], new1, from);
  assert.equal(settlePress("c1", rows1, 1, at, 'nothing pressed on it: Order has been placed successfully. Your Order No is 69728 Continue').verdict, "found");
  assert.equal(settlePress("c1", rows1, 1, at, "Your Order No is 169728").verdict, "unsure");
}
console.log("settlePress ok");
