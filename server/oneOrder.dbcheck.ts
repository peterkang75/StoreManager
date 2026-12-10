// One supplier + one delivery day = one live order, changed or added to only by a person's answer (C), and the same press twice or from two phones is harmless (A) — tried against a real but THROWAWAY Postgres; it makes its own tables.
//   DATABASE_URL=postgres://t@127.0.0.1:54399/postgres npx tsx server/oneOrder.dbcheck.ts     (start one as in standingPause.dbcheck.ts)
import assert from "node:assert/strict";
import { sql } from "drizzle-orm";

if (!/@127\.0\.0\.1:\d+\/postgres$/.test(process.env.DATABASE_URL ?? "")) throw new Error("a throwaway local database only");
(async () => {
const { db, pool } = await import("./db");
const { queueRobotOrder, sendOrder, basketSent, resolveRobotOrder, retryOrder, orderLive, orderMeets, OrderHeld, claimRobotJob } = await import("./orderingStore");
const q = async (x: any) => ((await db.execute(x)) as any).rows as any[];
await db.execute(sql.raw(`
  DROP TABLE IF EXISTS purchase_order_lines, purchase_orders, ordering_supplier_settings, stores, suppliers, supplier_products, product_prices, order_basket, order_basket_log, order_auto_log, order_robot_heartbeat, employees;
  CREATE TABLE employees (id varchar PRIMARY KEY, nickname text, first_name text); INSERT INTO employees VALUES ('mina', NULL, 'Mina');
  CREATE TABLE stores (id varchar PRIMARY KEY, name text, order_name text, body_aliases text[]); INSERT INTO stores VALUES ('s', 'Sushi', NULL, NULL);
  CREATE TABLE suppliers (id varchar PRIMARY KEY, name text, order_email text); INSERT INTO suppliers VALUES ('p', 'Pearl', NULL), ('e', 'Mail Co', 'orders@example.test');
  CREATE TABLE ordering_supplier_settings (store_id varchar, supplier_id varchar, order_method text, order_target text, robot_staff boolean, robot_auto_place boolean, next_only boolean, cutoff text, order_days int[], account_no text, whatsapp_link text, order_login text, order_password text);
  INSERT INTO ordering_supplier_settings (store_id, supplier_id, order_method, order_target, robot_staff, order_days) VALUES ('s', 'p', 'website', 'https://orders.pearlseafoods.au/', true, '{1,2,3,4,5}'), ('s', 'e', 'email', 'orders@example.test', false, NULL);
  CREATE TABLE supplier_products (id varchar PRIMARY KEY, supplier_id varchar, name text, nickname text, raw_description text, sku text, unit text, staff_unit text, staff_per numeric, order_unit text, weighed boolean, unit_kg numeric);
  INSERT INTO supplier_products (id, supplier_id, name, sku, unit) VALUES ('a', 'p', 'Salmon', 'SAL', 'EA'), ('b', 'p', 'Tuna', 'TUN', 'EA'), ('c', 'p', 'Prawn', 'PRA', 'KG'), ('m', 'e', 'Rice', NULL, 'BAG'), ('n', 'e', 'Nori', NULL, 'PK');
  CREATE TABLE product_prices (product_id varchar, store_id varchar, unit text, unit_price numeric, price_date date);
  CREATE TABLE purchase_orders (id varchar PRIMARY KEY DEFAULT gen_random_uuid(), store_id varchar, supplier_id varchar, status text, channel text, to_email text, to_phone text, subject text, body text, note text, sent_by varchar,
    sent_at timestamp, created_at timestamp NOT NULL DEFAULT (now() AT TIME ZONE 'UTC'), robot_site text, deliver_on date, expect_day date, basket jsonb, supplier_order_no text, attempts int NOT NULL DEFAULT 0, next_try_at timestamp, last_alert_at timestamp,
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

console.log("oneOrder ok");
await pool.end();
})();
