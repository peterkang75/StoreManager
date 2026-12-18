// One supplier + one delivery day = one live order, changed or added to only by a person's answer (C), and the same press twice or from two phones is harmless (A) — tried against a real but THROWAWAY Postgres; it makes its own tables.
//   DATABASE_URL=postgres://t@127.0.0.1:54399/postgres npx tsx server/oneOrder.dbcheck.ts     (start one as in standingPause.dbcheck.ts)
import assert from "node:assert/strict";
import { sql } from "drizzle-orm";

if (!/@127\.0\.0\.1:\d+\/postgres$/.test(process.env.DATABASE_URL ?? "")) throw new Error("a throwaway local database only");
(async () => {
const { db, pool } = await import("./db");
const { sydney } = await import("@shared/orderAuto");
const { robotResult, queueRobotOrder, sendOrder, basketSent, resolveRobotOrder, retryOrder, orderLive, orderMeets, OrderHeld, claimRobotJob } = await import("./orderingStore");
const q = async (x: any) => ((await db.execute(x)) as any).rows as any[];
await db.execute(sql.raw(`
  DROP TABLE IF EXISTS purchase_order_lines, purchase_orders, ordering_supplier_settings, stores, suppliers, supplier_products, product_prices, order_basket, order_basket_log, order_auto_log, order_robot_heartbeat, employees, robot_sites, robot_checks;
  CREATE TABLE robot_sites (site text PRIMARY KEY, login_fails int NOT NULL DEFAULT 0, locked_at timestamptz);
  CREATE TABLE robot_checks (id varchar PRIMARY KEY DEFAULT gen_random_uuid(), site text NOT NULL, reason text NOT NULL, status text NOT NULL DEFAULT 'queued');
  CREATE TABLE employees (id varchar PRIMARY KEY, nickname text, first_name text); INSERT INTO employees VALUES ('mina', NULL, 'Mina');
  CREATE TABLE stores (id varchar PRIMARY KEY, name text, order_name text, body_aliases text[]); INSERT INTO stores VALUES ('s', 'Sushi', NULL, NULL);
  CREATE TABLE suppliers (id varchar PRIMARY KEY, name text, order_email text); INSERT INTO suppliers VALUES ('p', 'Pearl', NULL), ('e', 'Mail Co', 'orders@example.test');
  CREATE TABLE ordering_supplier_settings (store_id varchar, supplier_id varchar, order_method text, order_target text, robot_staff boolean, robot_auto_place boolean, next_only boolean, cutoff text, order_days int[], account_no text, whatsapp_link text, order_login text, order_password text);
  INSERT INTO ordering_supplier_settings (store_id, supplier_id, order_method, order_target, robot_staff, order_days, order_login, order_password) VALUES ('s', 'p', 'website', 'https://orders.pearlseafoods.au/', true, '{1,2,3,4,5}', 'made-up', 'made-up'), ('s', 'e', 'email', 'orders@example.test', false, NULL, NULL, NULL);
  CREATE TABLE supplier_products (id varchar PRIMARY KEY, supplier_id varchar, name text, nickname text, raw_description text, sku text, unit text, staff_unit text, staff_per numeric, order_unit text, weighed boolean, unit_kg numeric);
  INSERT INTO supplier_products (id, supplier_id, name, sku, unit) VALUES ('a', 'p', 'Salmon', 'SAL', 'EA'), ('b', 'p', 'Tuna', 'TUN', 'EA'), ('c', 'p', 'Prawn', 'PRA', 'KG'), ('m', 'e', 'Rice', NULL, 'BAG'), ('n', 'e', 'Nori', NULL, 'PK');
  CREATE TABLE product_prices (product_id varchar, store_id varchar, unit text, unit_price numeric, price_date date);
  CREATE TABLE purchase_orders (id varchar PRIMARY KEY DEFAULT gen_random_uuid(), store_id varchar, supplier_id varchar, status text, channel text, to_email text, to_phone text, subject text, body text, note text, sent_by varchar,
    sent_at timestamp, created_at timestamp NOT NULL DEFAULT (now() AT TIME ZONE 'UTC'), robot_site text, deliver_on date, expect_day date, basket jsonb, supplier_order_no text, site_check jsonb, site_candidate jsonb, attempts int NOT NULL DEFAULT 0, next_try_at timestamp, last_alert_at timestamp,
    error text, stop_reason jsonb, left_out jsonb, robot_note text, robot_shot text, robot_claimed_at timestamp, place_pressed_at timestamptz, press_note text, auto boolean NOT NULL DEFAULT false, auto_result text);
  CREATE TABLE purchase_order_lines (order_id varchar, product_id varchar, name text, sku text, unit text, qty numeric, stock numeric);
  CREATE TABLE order_basket (store_id varchar NOT NULL, product_id varchar NOT NULL, supplier_id varchar NOT NULL, qty numeric NOT NULL, prev_qty numeric, set_by varchar, set_at timestamptz NOT NULL DEFAULT now(), standing boolean NOT NULL DEFAULT false, day text NOT NULL DEFAULT '', PRIMARY KEY (store_id, product_id, day));
  CREATE TABLE order_basket_log (id bigserial PRIMARY KEY, store_id varchar NOT NULL, supplier_id varchar, product_id varchar, qty numeric, prev_qty numeric, set_by varchar, at timestamptz NOT NULL DEFAULT now(), order_id varchar, day text);
  CREATE TABLE order_auto_log (store_id varchar NOT NULL, supplier_id varchar NOT NULL, day date NOT NULL, kind text NOT NULL, person varchar NOT NULL DEFAULT '', at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (store_id, supplier_id, day, kind, person));
  CREATE TABLE order_robot_heartbeat (id text PRIMARY KEY, seen_at timestamptz NOT NULL DEFAULT now(), info text);`));
const L = (x: Record<string, number>) => Object.entries(x).map(([productId, qty]) => ({ productId, qty, stock: null }));
type How = "combine" | "replace" | "extra";
/** what a phone holds after it was shown the sheet: the choice for the state it saw */
const seen = async (how: How, day: string | null = null) => { const m = await orderLive("s", "p", "robot", day); return { how, id: (m.live as any)?.id ?? "", stamp: m.stamp }; };
const send = async (x: Record<string, number>, how?: How | { how: How; id: string; stamp: string }, by: string | null = null) => {
  const r = await queueRobotOrder("s", "p", L(x), null, by, false, null, typeof how === "string" ? await seen(how) : how ?? null); await basketSent("s", "p", r.id, L(x), null); return r.id as string; };
const lines = async (id: string) => (await q(sql`SELECT product_id, qty::float AS qty FROM purchase_order_lines WHERE order_id = ${id} ORDER BY 1`)).map(r => `${r.product_id}:${r.qty}`).join(" ");
const kept = async (id: string) => ((await q(sql`SELECT basket FROM purchase_orders WHERE id = ${id}`))[0].basket as any[]).map(r => `${r.productId}:${r.qty}`).sort().join(" ");
const st = async (id: string) => (await q(sql`SELECT status FROM purchase_orders WHERE id = ${id}`))[0].status as string;
const count = async (sup = "p") => Number((await q(sql`SELECT count(*) AS n FROM purchase_orders WHERE supplier_id = ${sup}`))[0].n);
const heldAs = async (f: () => Promise<unknown>) => { try { await f(); } catch (e) { if (e instanceof OrderHeld) return e.live.kind; throw e; } return "went"; };
const both = async (f: Array<() => Promise<unknown>>) => (await Promise.all(f.map(heldAs))).sort().join(" ");

// the first order of a delivery: nothing to ask, it goes
assert.equal(await orderMeets("s", "p", null), null);
const o1 = await send({ a: 2, b: 1 }, undefined, "mina");
// the day's story (10 Dec): the order stops, Try again, the same items go back into the basket and are sent
await db.execute(sql`UPDATE purchase_orders SET status = 'failed', error = 'certificate', attempts = 3 WHERE id = ${o1}`);
assert.equal(await resolveRobotOrder("s", o1, "retry", null), true);
assert.equal(await resolveRobotOrder("s", o1, "retry", null), true);             // A: Try again twice / from a second phone — fine, still one queued order
assert.equal(await st(o1), "queued");
// C: an order is already waiting — Crew does not guess: nothing is saved until a person chooses
assert.equal(await heldAs(() => send({ a: 3, c: 5 })), "fold");
assert.equal(await count(), 1); assert.equal(await lines(o1), "a:2 b:1");
const m1 = (await orderMeets("s", "p", null))!;                                  // what the sheet shows
assert.equal(m1.kind, "fold"); assert.equal(m1.was!.by, "Mina"); assert.equal(m1.was!.status, "queued");
assert.deepEqual(m1.was!.lines.map(l => `${l.name}:${l.qty}`), ["Salmon:2", "Tuna:1"]);
assert.equal(await heldAs(() => send({ a: 3, c: 5 }, "extra")), "fold");          // not a choice a waiting order offers
// "Combine into one order": the same record, the same item's amounts added
assert.equal(await send({ a: 3, c: 5 }, "combine"), o1);
assert.equal(await count(), 1); assert.equal(await lines(o1), "a:5 b:1 c:5"); assert.equal(await kept(o1), "a:5 b:1 c:5"); assert.equal(await st(o1), "queued");
// two phones were shown the same sheet and answer differently: the first is carried out, the second gets the state as it is now — never a blind repeat
const phone2 = await seen("combine");
assert.equal(await send({ b: 9 }, "replace"), o1);                                // "Send this one instead"
assert.equal(await lines(o1), "b:9"); assert.equal(await kept(o1), "b:9");
assert.equal(await heldAs(() => send({ a: 1 }, phone2)), "fold");
assert.equal(await lines(o1), "b:9");
// the same answer from two phones at the very same moment: carried out once
const same = await seen("combine");
assert.equal(await both([() => send({ a: 1 }, same), () => send({ a: 1 }, same)]), "fold went");
assert.equal(await lines(o1), "a:1 b:9"); assert.equal(await count(), 1);

// A: while Crew is ordering — a press is refused with the plain reason; C: a send waits, whatever was answered before
const stale = await seen("combine");
const job = await claimRobotJob(null);
assert.equal(job?.id, o1); assert.equal(job?.lines.length, 2);
assert.equal(await resolveRobotOrder("s", o1, "cancel", "x"), "Crew is ordering this now");
assert.equal(await resolveRobotOrder("s", o1, "retry", null), true);              // already running: as asked
assert.equal(await heldAs(() => send({ b: 9 })), "busy");
assert.equal(await heldAs(() => send({ b: 9 }, stale)), "busy");
assert.equal(await lines(o1), "a:1 b:9");                                         // a job in hand is never changed

// in the cart, not ordered yet: still certain nothing has gone — it can be combined
await db.execute(sql`UPDATE purchase_orders SET status = 'in_cart' WHERE id = ${o1}`);
assert.equal(await send({ b: 4 }, "combine"), o1);
assert.equal(await lines(o1), "a:1 b:13");
// cancelled before it was placed: everything it held goes back into the basket
assert.equal(await resolveRobotOrder("s", o1, "cancel", "changed my mind"), true);
assert.equal(await resolveRobotOrder("s", o1, "cancel", "changed my mind"), true); // A: Cancel twice
assert.equal((await q(sql`SELECT product_id, qty::float AS qty FROM order_basket ORDER BY 1`)).map(r => `${r.product_id}:${r.qty}`).join(" "), "a:1 b:13");
await db.execute(sql`DELETE FROM order_basket`);

// two phones send the first order of a delivery at the same moment: one order, the other is shown it
assert.equal(await both([() => send({ a: 1 }), () => send({ a: 1 })]), "fold went");
const o2 = (await q(sql`SELECT id FROM purchase_orders WHERE status = 'queued'`))[0].id as string;
assert.equal(await count(), 2);
// really placed: never changed — nothing more goes until a person chooses
await db.execute(sql`UPDATE purchase_orders SET status = 'sent', sent_at = now(), supplier_order_no = 'PSF_70969' WHERE id = ${o2}`);
const m2 = (await orderMeets("s", "p", null))!;
assert.equal(m2.kind, "second"); assert.equal(m2.was!.no, "PSF_70969"); assert.ok(m2.was!.at);
assert.equal(await heldAs(() => send({ b: 2 })), "second");
assert.equal(await heldAs(() => send({ b: 2 }, "combine")), "second");            // an order that has gone is never combined or replaced
assert.equal(await heldAs(() => send({ b: 2 }, "replace")), "second");
assert.equal(await count(), 2); assert.equal(await lines(o2), "a:1");             // nothing was saved
// "Send as an extra order" from two phones at once: one extra order, not two
const extra = await seen("extra");
assert.equal(await both([() => send({ b: 2 }, extra), () => send({ b: 2 }, extra)]), "fold went");
assert.equal(await count(), 3);
const o3 = (await q(sql`SELECT id FROM purchase_orders WHERE status = 'queued'`))[0].id as string;
assert.equal(await lines(o2), "a:1"); assert.equal(await lines(o3), "b:2");
assert.equal(await heldAs(() => send({ b: 2 }, extra)), "fold");                  // pressed again later: the extra order is there now, and is what is shown
assert.equal(await resolveRobotOrder("s", o2, "cancel", "x"), "This order has already been placed");
assert.equal(await resolveRobotOrder("s", o2, "placed", null), true);            // A: "Ordered on site" on an order already ordered

// a pressed order (unclear, or judged not ordered after a press) is not "certainly un-sent": it is shown as gone, and its lines never change
await db.execute(sql`UPDATE purchase_orders SET status = 'failed', press_note = 'pressed' WHERE id = ${o3}`);
assert.equal(await heldAs(() => send({ c: 1 })), "second");
const forged = { how: "combine" as const, id: o3, stamp: (await seen("extra")).stamp };
assert.equal(await heldAs(() => send({ c: 1 }, forged)), "second");
assert.equal(await lines(o3), "b:2");
// another delivery day is its own order: never asked
await db.execute(sql`UPDATE purchase_orders SET status = 'cancelled'`);
const d1 = (await queueRobotOrder("s", "p", L({ a: 1 }), null, null, false, "2026-12-14")).id, d2 = (await queueRobotOrder("s", "p", L({ a: 1 }), null, null, false, "2026-12-15")).id;
assert.notEqual(d1, d2);

// email: a failed one is still waiting — combined on the person's answer it goes out once, as one order; "Send again" twice sends once
let mails = 0; const mail = async () => { mails++; };
const ans = async (how: How) => { const m = await orderLive("s", "e", "email", null); return { how, id: (m.live as any).id as string, stamp: m.stamp }; };
const e1 = await sendOrder("s", "e", L({ m: 1 }), null, null, async () => { throw new Error("smtp down"); });
assert.equal(e1.status, "failed"); await basketSent("s", "e", e1.id, L({ m: 1 }), null);
assert.equal(await heldAs(() => sendOrder("s", "e", L({ n: 2 }), null, null, mail)), "fold");
assert.equal(mails, 0);
const e2 = await sendOrder("s", "e", L({ n: 2 }), null, null, mail, null, await ans("combine"));
assert.equal(e2.id, e1.id); assert.equal(e2.status, "sent"); assert.equal(mails, 1); assert.equal(await count("e"), 1);
assert.equal(await lines(e1.id), "m:1 n:2");
assert.match((await q(sql`SELECT body FROM purchase_orders WHERE id = ${e1.id}`))[0].body, /Rice[^]*Nori/);   // the supplier reads one order with both
assert.deepEqual(await retryOrder("s", e1.id, false, mail, async () => ({ ok: true as const })), { status: "sent" }); // A: already sent — nothing goes again
assert.equal(mails, 1);
assert.equal(await heldAs(() => sendOrder("s", "e", L({ m: 5 }), null, null, mail)), "second");
assert.equal(mails, 1);
const x = await ans("extra");
assert.match(await both([() => sendOrder("s", "e", L({ m: 5 }), null, null, mail, null, x), () => sendOrder("s", "e", L({ m: 5 }), null, null, mail, null, x)]), /^(busy|second) went$/); // the other phone is shown the state as it is now (still sending, or the new order)
assert.equal(mails, 2); assert.equal(await count("e"), 2);

// ── E: "Ordered on site" becomes ordered only when the supplier's order list shows it ──
await db.execute(sql`UPDATE purchase_orders SET status = 'cancelled' WHERE supplier_id = 'p'`);
const CHECK = "Checking the supplier's order list";
const cart = async (day: string) => { const id = (await queueRobotOrder("s", "p", L({ a: 1 }), null, null, false, day)).id as string; await db.execute(sql`UPDATE purchase_orders SET status = 'in_cart' WHERE id = ${id}`); return id; };
const chk = async (id: string) => (await q(sql`SELECT site_check FROM purchase_orders WHERE id = ${id}`))[0].site_check as any;
const robotSays = (id: string, c: object, ago = "0 minutes") => db.execute(sql`UPDATE purchase_orders SET site_check = site_check || ${JSON.stringify(c)}::jsonb || jsonb_build_object('at', to_char((now() - ${ago}::interval) AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')) WHERE id = ${id}`);
const settle = () => claimRobotJob(null); // every look by the ordering computer (and every read of the order list on a phone) acts on the answers
const s1 = await cart("2026-12-16");
assert.equal(await resolveRobotOrder("s", s1, "placed", null), true);
assert.equal(await resolveRobotOrder("s", s1, "placed", null), true);              // pressed twice / from two phones: one question
assert.equal(await st(s1), "in_cart"); assert.equal((await chk(s1)).state, "asked"); // NOT ordered yet
assert.equal((await q(sql`SELECT count(*)::int AS n FROM robot_checks`))[0].n, 1);
assert.equal(await resolveRobotOrder("s", s1, "retry", null), CHECK);              // while their list is read nothing else happens to it: a Try again here could order it twice
assert.equal(await resolveRobotOrder("s", s1, "cancel", "x"), CHECK);
assert.equal(await resolveRobotOrder("s", s1, "placed_sure", null), CHECK);
assert.equal(await heldAs(() => queueRobotOrder("s", "p", L({ b: 1 }), null, null, false, "2026-12-16")), "second"); // a person says it is ordered: not "certainly un-sent"
await db.execute(sql`UPDATE purchase_orders SET status = 'queued' WHERE id = ${s1}`);
assert.equal(await claimRobotJob(null), null);                                      // and it is not run meanwhile
await db.execute(sql`UPDATE purchase_orders SET status = 'in_cart' WHERE id = ${s1}`);
// their list does not show it: read once more five minutes later (a list can lag) — still checking until then
await robotSays(s1, { state: "not_found", reads: 1, why: "Not on their order list" });
await settle(); assert.equal((await chk(s1)).state, "not_found"); assert.equal(await resolveRobotOrder("s", s1, "retry", null), CHECK);
await robotSays(s1, {}, "6 minutes"); await settle();
assert.equal((await chk(s1)).state, "asked"); assert.equal((await chk(s1)).reads, 1);
// still not there: it does NOT become ordered, and the buttons are back — Try again orders it
await robotSays(s1, { state: "not_found", reads: 2, why: "Not on their order list" }); await settle();
assert.equal(await st(s1), "in_cart");
assert.equal(await resolveRobotOrder("s", s1, "placed_sure", null), "Crew checks the supplier's order list first"); // "not found" is never overruled by a press
assert.equal(await resolveRobotOrder("s", s1, "retry", null), true);
assert.equal(await st(s1), "queued"); assert.equal(await chk(s1), null);
// found: ordered, with their number
await db.execute(sql`UPDATE purchase_orders SET status = 'in_cart' WHERE id = ${s1}`);
assert.equal(await resolveRobotOrder("s", s1, "placed", null), true);
await robotSays(s1, { state: "found", reads: 1, no: "PSF_1" }); await settle();
assert.equal(await st(s1), "sent"); assert.equal((await q(sql`SELECT supplier_order_no AS no FROM purchase_orders WHERE id = ${s1}`))[0].no, "PSF_1");
assert.equal(await resolveRobotOrder("s", s1, "placed", null), true);              // pressed again afterwards: fine, nothing changes
// no answer in ten minutes (the ordering computer is silent): cannot tell — the owner looks on the site and says so
const s2 = await cart("2026-12-17");
assert.equal(await resolveRobotOrder("s", s2, "placed", null), true);
await db.execute(sql`UPDATE purchase_orders SET site_check = site_check || jsonb_build_object('askedAt', to_char((now() - interval '11 minutes') AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')) WHERE id = ${s2}`);
await settle();
assert.equal((await chk(s2)).state, "cannot_tell"); assert.equal(await st(s2), "in_cart");
assert.equal(await resolveRobotOrder("s", s2, "placed_sure", null), true);
assert.equal(await resolveRobotOrder("s", s2, "placed_sure", null), true);         // twice: fine
assert.equal(await st(s2), "sent");
// logins to their site are paused: said at once, nothing is left "checking" for ever
await db.execute(sql`INSERT INTO robot_sites (site, locked_at) VALUES ('pearl', now())`);
const s3 = await cart("2026-12-18");
assert.equal(await resolveRobotOrder("s", s3, "placed", null), true);
assert.equal((await chk(s3)).state, "cannot_tell"); assert.equal(await st(s3), "in_cart");
assert.equal(await resolveRobotOrder("s", s3, "cancel", "x"), true);               // never stuck: the other buttons work

// ── B: the supplier's site is not answering (outside Crew): Crew keeps trying by itself until 30 minutes before the cut-off, then one thing is left — contact the supplier ──
await db.execute(sql`UPDATE purchase_orders SET status = 'cancelled' WHERE supplier_id = 'p'`); await db.execute(sql`DELETE FROM robot_sites`);
const down = { ok: false, message: "ERR_CERT_DATE_INVALID", shot: null, why: { reason: "site_down", who: "retry", ordered: "no", outside: true, cause: "certificate", said: "certificate has expired" } };
const stopOf = async (id: string) => (await q(sql`SELECT stop_reason FROM purchase_orders WHERE id = ${id}`))[0].stop_reason as any;
const due = (id: string) => db.execute(sql`UPDATE purchase_orders SET next_try_at = now() WHERE id = ${id}`);
const b1 = (await queueRobotOrder("s", "p", L({ a: 1 }), null, null, false, "2026-12-21")).id as string;
let until = "";
for (let i = 0; i < 5; i++) {                                                         // five failures — more than the three tries a person is normally asked after
  assert.equal((await claimRobotJob(null))?.id, b1);
  assert.equal(await robotResult(b1, down), "queued");
  const s = await stopOf(b1); assert.equal(s.outside, true); assert.equal(s.noCutoff, true); assert.ok(!s.gaveUp);
  if (i) assert.equal(s.until, until); until = s.until;                               // the last moment is fixed at the first failure
  assert.equal(await claimRobotJob(null), null);                                      // not at once: some minutes later
  await due(b1);
}
assert.ok(Math.abs(Date.parse(until) - Date.now() - 2 * 3600e3) < 120e3);            // no cut-off set: two hours
// the last moment has passed: a person's, with the one thing to do
await db.execute(sql`UPDATE purchase_orders SET stop_reason = stop_reason || '{"until":"2026-01-01T00:00:00Z"}'::jsonb WHERE id = ${b1}`);
assert.equal((await claimRobotJob(null))?.id, b1);
assert.equal(await robotResult(b1, down), "failed");
assert.equal((await stopOf(b1)).gaveUp, true);
assert.equal(await resolveRobotOrder("s", b1, "placed_phone", null), true);
assert.equal(await resolveRobotOrder("s", b1, "placed_phone", null), true);          // twice: fine
assert.equal(await st(b1), "sent");
// with a cut-off: 30 minutes before the next one
await db.execute(sql`UPDATE ordering_supplier_settings SET cutoff = '03:00' WHERE supplier_id = 'p'`);
const b2 = (await queueRobotOrder("s", "p", L({ a: 1 }), null, null, false, "2026-12-22")).id as string;
assert.equal((await claimRobotJob(null))?.id, b2);
const went = await robotResult(b2, down), sb = await stopOf(b2);
assert.equal(sydney(new Date(sb.until)).hm, "02:30"); assert.ok(!sb.noCutoff);
assert.ok(Date.parse(sb.until) - Date.now() < 24 * 3600e3);                           // the NEXT cut-off, not a later one
assert.equal(went, Date.parse(sb.until) > Date.now() ? "queued" : "failed");          // inside the last 30 minutes there is no time left: a person at once
// a failure that is NOT outside (a person is needed) is asked after three tries as before, and "Ordered by phone" is not offered for it
const b3 = (await queueRobotOrder("s", "p", L({ a: 1 }), null, null, false, "2026-12-23")).id as string;
await db.execute(sql`UPDATE purchase_orders SET status = 'cancelled' WHERE id = ${b2}`);
for (let i = 0; i < 3; i++) { await due(b3); assert.equal((await claimRobotJob(null))?.id, b3); assert.equal(await robotResult(b3, { ...down, why: { reason: "site_down", who: "retry", ordered: "no" } }), i < 2 ? "queued" : "failed"); }
assert.equal(await resolveRobotOrder("s", b3, "placed_phone", null), "This order can't be changed now");

// ── The automatic send meets an order for the same delivery that is still waiting: combined into it, one order (owner, 2026-12-18) ──
const { autoSend } = await import("./orderAuto");
await db.execute(sql.raw(`ALTER TABLE purchase_orders ADD COLUMN IF NOT EXISTS auto_note text; UPDATE purchase_orders SET status = 'cancelled' WHERE status <> 'sent'`));
const noSend = { orderSms: async () => ({ ok: true as const }), orderMail: async () => {} };
const B = (day: string) => ({ supplierId: "p", orderMethod: "website", canAuto: true, noCancel: false, nextOnly: false, heldDay: day, items: [] });
const bl = (x: Record<string, number>) => Object.entries(x).map(([productId, qty]) => ({ productId, qty, name: productId, last: null }));
const old = (_id: string) => db.execute(sql`UPDATE purchase_orders SET created_at = created_at - interval '10 minutes'`); // no order of this supplier was "sent this very minute"
const liveOn = async (day: string) => (await q(sql`SELECT id FROM purchase_orders WHERE deliver_on = ${day}::date AND status <> 'cancelled'`)).map(r => r.id as string);
const today = sydney(new Date()).day;
const w1 = (await queueRobotOrder("s", "p", L({ a: 2 }), null, "mina", false, "2026-12-24")).id as string; await basketSent("s", "p", w1, L({ a: 2 }), "mina"); await old(w1);
await autoSend(noSend, "s", B("2026-12-24"), bl({ a: 1, b: 3 }), "Pearl", today);
assert.equal(await lines(w1), "a:3 b:3"); assert.equal(await kept(w1), "a:3 b:3");            // the same item: amounts added — as the button does
assert.deepEqual(await liveOn("2026-12-24"), [w1]);                                          // one order, not two
assert.equal((await q(sql`SELECT auto, status FROM purchase_orders WHERE id = ${w1}`))[0].auto, true); assert.equal(await st(w1), "queued");
// the run and a person's press at the same moment, and the run twice: never two orders, never a line doubled
const w2 = (await queueRobotOrder("s", "p", L({ a: 2 }), null, "mina", false, "2026-12-25")).id as string; await basketSent("s", "p", w2, L({ a: 2 }), "mina"); await old(w2);
const mine = await seen("combine", "2026-12-25");
await Promise.allSettled([autoSend(noSend, "s", B("2026-12-25"), bl({ a: 1, b: 3 }), "Pearl", today), autoSend(noSend, "s", B("2026-12-25"), bl({ a: 1, b: 3 }), "Pearl", today),
  queueRobotOrder("s", "p", L({ c: 1 }), null, "mina", false, "2026-12-25", mine)]);
assert.deepEqual(await liveOn("2026-12-25"), [w2]);
assert.ok(["a:3 b:3", "a:2 c:1"].includes(await lines(w2)), await lines(w2));
// the ordering computer has just started on it: nothing is changed, and the send is looked at again next minute (its claim is given back)
const w3 = (await queueRobotOrder("s", "p", L({ a: 2 }), null, "mina", false, "2026-12-26")).id as string; await basketSent("s", "p", w3, L({ a: 2 }), "mina"); await old(w3);
await db.execute(sql`UPDATE purchase_orders SET status = 'working', robot_claimed_at = now() WHERE id = ${w3}`);
await db.execute(sql`INSERT INTO order_auto_log (store_id, supplier_id, day, kind) VALUES ('s', 'p', ${today}::date, 'send') ON CONFLICT DO NOTHING`);
await autoSend(noSend, "s", B("2026-12-26"), bl({ b: 3 }), "Pearl", today);
assert.equal(await lines(w3), "a:2"); assert.deepEqual(await liveOn("2026-12-26"), [w3]);
assert.equal((await q(sql`SELECT 1 FROM order_auto_log WHERE supplier_id = 'p' AND kind = 'send' AND day = ${today}::date`)).length, 0);
// ── …and one that has certainly reached the supplier: what was added since goes as an extra order, the basket as it is (owner, 2026-12-18) ──
const claimed = async () => (await q(sql`SELECT 1 FROM order_auto_log WHERE supplier_id = 'p' AND kind = 'send' AND day = ${today}::date`)).length;
const claimIt = () => db.execute(sql`INSERT INTO order_auto_log (store_id, supplier_id, day, kind) VALUES ('s', 'p', ${today}::date, 'send') ON CONFLICT DO NOTHING`);
// unclear whether it went (the order button was pressed, no answer): never guessed — nothing sent, and it is not looked at again (one notice)
await db.execute(sql`UPDATE purchase_orders SET status = 'failed', press_note = 'pressed', error = 'not clear' WHERE id = ${w3}`); await claimIt();
await autoSend(noSend, "s", B("2026-12-26"), bl({ b: 3 }), "Pearl", today).catch(() => {}); // the notice itself needs tables this check does not make
assert.deepEqual(await liveOn("2026-12-26"), [w3]); assert.equal(await claimed(), 1);
// it has gone: an extra order with exactly the basket — an item that is in both goes again in the basket's amount, as the button does
await db.execute(sql`UPDATE purchase_orders SET status = 'sent', sent_at = now(), press_note = NULL, error = NULL WHERE id = ${w3}`);
await autoSend(noSend, "s", B("2026-12-26"), bl({ a: 1, b: 3 }), "Pearl", today);
const x26 = (await liveOn("2026-12-26")).filter(id => id !== w3); assert.equal(x26.length, 1);
assert.equal(await lines(x26[0]), "a:1 b:3"); assert.equal(await lines(w3), "a:2");
assert.match((await q(sql`SELECT auto_note FROM purchase_orders WHERE id = ${x26[0]} AND auto`))[0].auto_note, /^extra: 1 x a, 3 x b$/);
// under the supplier's minimum (or not certain to reach it — a line with no price): not sent, a person decides
const w4 = (await queueRobotOrder("s", "p", L({ a: 2 }), null, "mina", false, "2026-12-27")).id as string; await basketSent("s", "p", w4, L({ a: 2 }), "mina"); await old(w4);
await db.execute(sql`UPDATE purchase_orders SET status = 'sent', sent_at = now() WHERE id = ${w4}`);
const priced = (price: number | null) => ({ ...B("2026-12-27"), minOrder: 100, items: [{ productId: "b", prevQty: null, price, staffPer: null, exRatio: 1, gstRate: 0 }] });
for (const price of [10, null]) { await claimIt(); await autoSend(noSend, "s", priced(price), bl({ b: 3 }), "Pearl", today).catch(() => {}); assert.deepEqual(await liveOn("2026-12-27"), [w4]); assert.equal(await claimed(), 1); }
await autoSend(noSend, "s", priced(40), bl({ b: 3 }), "Pearl", today);                       // 3 × $40 reaches $100: it goes
assert.equal((await liveOn("2026-12-27")).length, 2);

// ── D: their list shows an order Crew did not send — the owner answers once, for that order number only ──
const candOrder = async (day: string, status = "in_cart") => { const id = (await queueRobotOrder("s", "p", L({ a: 1 }), null, "mina", false, day)).id as string;
  await db.execute(sql`UPDATE purchase_orders SET status = ${status}, site_candidate = '{"no":"SO-9","date":"2026-12-28","total":212.5,"lines":[{"code":"TUN","qty":2}],"seenAt":"2026-12-18T06:00:00Z"}'::jsonb WHERE id = ${id}`); return id; };
const said = (id: string, yes: boolean, no = "SO-9") => resolveRobotOrder("s", id, yes ? "candidate_yes" : "candidate_no", null, undefined, no);
const cd1 = await candOrder("2026-12-28");
assert.equal(await said(cd1, true, "SO-8"), "This question is no longer open");                 // an answer to another order's number is not carried out
assert.equal(await said(cd1, false), true); assert.equal(await said(cd1, false), true);          // No, twice: fine — the order carries on as it was
assert.equal(await st(cd1), "in_cart");
assert.equal(await said(cd1, true), "This was already answered: it is not this order");        // the other answer afterwards (a second phone): refused, with why
assert.equal(await st(cd1), "in_cart");
const cd2 = await candOrder("2026-12-29", "failed");
assert.deepEqual(await Promise.all([said(cd2, true), said(cd2, true)]), [true, true]);           // Yes on two phones at once: one order, ordered once
assert.deepEqual((await q(sql`SELECT status, supplier_order_no AS no FROM purchase_orders WHERE id = ${cd2}`))[0], { status: "sent", no: "SO-9" });
assert.equal(await said(cd2, true), true);                                                     // again later: still fine
assert.equal(await said(cd2, false), "This order has already been placed");                    // No after Yes: nothing is undone
assert.equal(await st(cd2), "sent");
const cd3 = await candOrder("2026-12-30", "working");                                        // Crew is ordering it at this moment: Yes waits, with why
assert.equal(await said(cd3, true), "Crew is ordering this now"); assert.equal(await st(cd3), "working");

// ── D, the owner's "막아" (2026-12-18): while the question is open nothing sends this order again — a person, Crew's own retry, or the automatic send ──
await db.execute(sql`UPDATE purchase_orders SET status = 'cancelled' WHERE status NOT IN ('sent', 'cancelled')`);
const WAIT = "Waiting for the owner to check an order on the supplier's list";
const h1 = await candOrder("2026-12-31"); await basketSent("s", "p", h1, L({ a: 1 }), "mina"); await old(h1);
assert.equal(await resolveRobotOrder("s", h1, "retry", null), WAIT);                         // Try again from a screen that is a step behind: the plain reason, nothing queued
assert.equal(await st(h1), "in_cart");
assert.deepEqual((await orderLive("s", "p", "robot", "2026-12-31")).live, { kind: "busy", why: WAIT }); // a new send for the same delivery waits too
await assert.rejects(queueRobotOrder("s", "p", L({ b: 1 }), null, "mina", false, "2026-12-31", { how: "combine", id: h1, stamp: "old" }), (e: any) => e instanceof OrderHeld && e.live.kind === "busy");
await claimIt(); await autoSend(noSend, "s", B("2026-12-31"), bl({ b: 3 }), "Pearl", today);  // the automatic send: nothing, and it looks again next minute
assert.equal(await lines(h1), "a:1"); assert.deepEqual(await liveOn("2026-12-31"), [h1]); assert.equal(await claimed(), 0);
await db.execute(sql`UPDATE purchase_orders SET status = 'queued', next_try_at = now() - interval '1 minute' WHERE id = ${h1}`);
assert.equal(await claimRobotJob(null), null);                                               // Crew's own next try waits as well
assert.equal(await resolveRobotOrder("s", h1, "retry", null), WAIT);                         // not a silent "fine" on a waiting order either
assert.equal(await said(h1, false), true);                                                   // answered No: everything as before
assert.equal(await resolveRobotOrder("s", h1, "retry", null), true);
assert.equal((await claimRobotJob(null))?.id, h1);
const h2 = await candOrder("2027-01-02");                                                   // Cancel never puts an order in twice: it stays
assert.equal(await resolveRobotOrder("s", h2, "cancel", "not needed"), true); assert.equal(await st(h2), "cancelling");

console.log("oneOrder ok");
await pool.end();
})();
