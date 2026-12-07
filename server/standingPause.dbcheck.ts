// The standing order switched off / on (setStandingPaused) and one delivery day skipped (setStandingSkip), tried against a real but THROWAWAY Postgres — it makes its own tables.
//   initdb -D /tmp/pgx -U t --locale=C && pg_ctl -D /tmp/pgx -o "-p 54399 -c unix_socket_directories='' -c listen_addresses=127.0.0.1" -w start
//   DATABASE_URL=postgres://t@127.0.0.1:54399/postgres npx tsx server/standingPause.dbcheck.ts
import assert from "node:assert/strict";
import { sql } from "drizzle-orm";

if (!/@127\.0\.0\.1:\d+\/postgres$/.test(process.env.DATABASE_URL ?? "")) throw new Error("a throwaway local database only");
(async () => {
const { db, pool } = await import("./db");
const { fillStanding, setStandingPaused, setStandingSkip, standingDue } = await import("./orderingStore");

const syd = (s: string) => new Date(`${s}+11:00`); // Sydney is UTC+11 in December
const q = async (x: any) => ((await db.execute(x)) as any).rows as any[];
const basket = async () => (await q(sql`SELECT product_id, qty::float AS qty, standing FROM order_basket WHERE day = '' ORDER BY 1`)).map(r => `${r.product_id}:${r.qty}${r.standing ? "s" : ""}`).join(" ");

await db.execute(sql`
  DROP TABLE IF EXISTS ordering_supplier_settings, order_basket, order_basket_log, order_auto_log, order_standing, purchase_orders, order_standing_skip, suppliers, employees;
  CREATE TABLE order_standing_skip (store_id varchar NOT NULL, supplier_id varchar NOT NULL, day date NOT NULL, by varchar, at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (store_id, supplier_id, day));
  CREATE TABLE suppliers (id varchar PRIMARY KEY, name text, short_name text); INSERT INTO suppliers VALUES ('p', 'Pearl Seafoods', 'Pearl');
  CREATE TABLE employees (id varchar PRIMARY KEY, nickname text, first_name text); INSERT INTO employees VALUES ('kim', NULL, 'Kim');
  CREATE TABLE ordering_supplier_settings (store_id varchar NOT NULL, supplier_id varchar NOT NULL, order_days int[], place_days int[], next_only boolean, cutoff text, standing_on boolean, auto_on boolean NOT NULL DEFAULT false, auto_at text,
    standing_paused boolean NOT NULL DEFAULT false, standing_paused_by varchar, standing_paused_at timestamptz, standing_paused_day date, PRIMARY KEY (store_id, supplier_id));
  CREATE TABLE order_basket (store_id varchar NOT NULL, product_id varchar NOT NULL, supplier_id varchar NOT NULL, qty numeric NOT NULL, prev_qty numeric, set_by varchar, set_at timestamptz NOT NULL DEFAULT now(), standing boolean NOT NULL DEFAULT false, day text NOT NULL DEFAULT '', PRIMARY KEY (store_id, product_id, day));
  CREATE TABLE order_basket_log (id bigserial PRIMARY KEY, store_id varchar NOT NULL, supplier_id varchar, product_id varchar, qty numeric, prev_qty numeric, set_by varchar, at timestamptz NOT NULL DEFAULT now(), order_id varchar, day text);
  CREATE TABLE order_auto_log (store_id varchar NOT NULL, supplier_id varchar NOT NULL, day date NOT NULL, kind text NOT NULL, person varchar NOT NULL DEFAULT '', at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (store_id, supplier_id, day, kind, person));
  CREATE TABLE order_standing (store_id varchar NOT NULL, product_id varchar NOT NULL, supplier_id varchar NOT NULL, qty numeric, days int[], amounts jsonb, PRIMARY KEY (store_id, product_id));
  CREATE TABLE purchase_orders (id varchar PRIMARY KEY DEFAULT gen_random_uuid(), store_id varchar NOT NULL, supplier_id varchar NOT NULL, status text NOT NULL, created_at timestamp NOT NULL);
  -- next delivery only: an order before 3 am arrives that day, after it the next delivery day; Crew sends at 8 pm; delivers Monday to Friday
  INSERT INTO ordering_supplier_settings (store_id, supplier_id, order_days, next_only, cutoff, standing_on, auto_on, auto_at) VALUES ('s', 'p', '{1,2,3,4,5}', true, '03:00', true, true, '20:00');
  INSERT INTO order_standing (store_id, product_id, supplier_id, amounts) VALUES ('s', 'a', 'p', '{"3": 4, "4": 6, "5": 6}'), ('s', 'b', 'p', '{"3": 2}')`);

// Tuesday 2 pm: the basket is Wednesday's
const tue = syd("2026-12-08T14:00");
await fillStanding("s", tue);
assert.equal(await basket(), "a:4s b:2s");
await db.execute(sql`UPDATE order_basket SET qty = 5, standing = false WHERE product_id = 'b'`); // a person changed one
await db.execute(sql`INSERT INTO order_basket (store_id, product_id, supplier_id, qty) VALUES ('s', 'c', 'p', 1)`); // and added one

// off: the untouched standing line goes, what people set stays; nothing is filled while it is off
assert.deepEqual(await setStandingPaused("s", "p", true, "kim", tue), { ok: true, paused: true, removed: 1, filled: false });
assert.equal(await basket(), "b:5 c:1");
await fillStanding("s", tue);
assert.equal(await basket(), "b:5 c:1");
assert.equal(await standingDue("s", "p", tue), true); // the reminder still has something to say
assert.equal((await q(sql`SELECT 1 FROM order_basket_log WHERE product_id = 'a' AND qty IS NULL AND prev_qty = 4 AND set_by = 'kim'`)).length, 1); // and the history says who took it out

// on again, before the send time: filled now, once; people's amounts stand
assert.equal((await setStandingPaused("s", "p", false, "kim", tue)).filled, true);
assert.equal(await basket(), "a:4s b:5 c:1");
await db.execute(sql`DELETE FROM order_basket WHERE product_id = 'a'`); // someone takes it out by hand
await fillStanding("s", tue);
assert.equal(await basket(), "b:5 c:1"); // not put back a second time

// the order went by hand while it was off: switching on does not fill a second order's worth
await db.execute(sql`DELETE FROM order_auto_log; DELETE FROM order_basket`);
await fillStanding("s", tue);
await setStandingPaused("s", "p", true, null, tue);
assert.equal(await basket(), "");
await db.execute(sql`INSERT INTO purchase_orders (store_id, supplier_id, status, created_at) VALUES ('s', 'p', 'sent', '2026-12-08 04:00')`); // 3 pm Sydney
assert.equal((await setStandingPaused("s", "p", false, null, syd("2026-12-08T16:00"))).filled, false);
await fillStanding("s", syd("2026-12-08T16:01"));
assert.equal(await basket(), "");

// already sent before it was switched off (filled, then emptied by the send): off and on again changes nothing
await db.execute(sql`DELETE FROM purchase_orders`);
assert.equal((await setStandingPaused("s", "p", true, null, tue)).removed, 0);
assert.equal((await setStandingPaused("s", "p", false, null, tue)).filled, false);
assert.equal(await basket(), "");

// off over a day, switched on after the 8 pm send time: that delivery is left alone, the next one fills as usual
await setStandingPaused("s", "p", true, null, tue);
await fillStanding("s", syd("2026-12-09T14:00"));
assert.equal(await basket(), "");
assert.equal((await setStandingPaused("s", "p", false, null, syd("2026-12-09T20:30"))).filled, false);
await fillStanding("s", syd("2026-12-09T20:31"));
assert.equal(await basket(), ""); // Thursday's: not filled tonight, so nothing goes by itself in the three hours after 8 pm
await fillStanding("s", syd("2026-12-10T10:00"));
assert.equal(await basket(), "a:6s"); // Friday's, as always
assert.equal(await standingDue("s", "p", syd("2026-12-11T22:00")), false); // Friday night: the next delivery is Monday, and Monday has no amount

// ── one delivery day skipped (the telling fails here — no notification tables — and the skip must not mind) ──
await db.execute(sql`DELETE FROM order_auto_log; DELETE FROM order_basket; DELETE FROM purchase_orders`);
const WED = "2026-12-09", THU = "2026-12-10";
await fillStanding("s", tue);
await db.execute(sql`UPDATE order_basket SET qty = 5, standing = false WHERE product_id = 'b'`);
// skip Wednesday: the untouched line goes, the one a person set stays (and is counted), and nothing fills it again
assert.deepEqual(await setStandingSkip("s", "p", WED, true, "kim", tue), { ok: true, skip: true, removed: 1, left: 1, filled: false });
assert.equal(await basket(), "b:5");
await fillStanding("s", tue);
assert.equal(await basket(), "b:5");
assert.equal((await setStandingSkip("s", "p", THU, true, null, tue)).removed, 0); // a later day: nothing to take out yet
// put Wednesday back before the send time: filled now
assert.equal((await setStandingSkip("s", "p", WED, false, "kim", tue)).filled, true);
assert.equal(await basket(), "a:4s b:5");
// Wednesday afternoon the basket is Thursday's, and Thursday is skipped: not filled
await db.execute(sql`DELETE FROM order_basket`);
await fillStanding("s", syd("2026-12-09T14:00"));
assert.equal(await basket(), "");
await assert.rejects(setStandingSkip("s", "p", THU, false, null, syd("2026-12-09T20:30")), /send time has passed/); // too late to put back
assert.equal((await setStandingSkip("s", "p", THU, false, null, syd("2026-12-09T15:00"))).filled, true);
assert.equal(await basket(), "a:6s");
// put back after an order went by hand today: no second fill
await setStandingSkip("s", "p", THU, true, null, syd("2026-12-09T15:10"));
await db.execute(sql`INSERT INTO purchase_orders (store_id, supplier_id, status, created_at) VALUES ('s', 'p', 'sent', '2026-12-09 04:30')`);
assert.equal((await setStandingSkip("s", "p", THU, false, null, syd("2026-12-09T16:00"))).filled, false);
await fillStanding("s", syd("2026-12-09T16:01"));
assert.equal(await basket(), "");
await fillStanding("s", syd("2026-12-10T10:00"));
assert.equal(await basket(), "a:6s"); // Friday was never skipped
// days that cannot be skipped: gone by, not a delivery day; and nothing to skip while the standing order is off
await assert.rejects(setStandingSkip("s", "p", "2026-12-08", true, null, tue), /Not a delivery day/);
await assert.rejects(setStandingSkip("s", "p", "2026-12-12", true, null, tue), /Not a delivery day/);
await setStandingPaused("s", "p", true, null, tue);
await assert.rejects(setStandingSkip("s", "p", WED, true, null, tue), /standing order is off/);

await pool.end();
console.log("standingPause ok");
})().catch(e => { console.error(e); process.exit(1); });
