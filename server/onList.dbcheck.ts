// "Ordered on site" asks their order list (askOnList → site_check), and an order Crew did not place is kept as a candidate (site_candidate) — tried against a THROWAWAY Postgres.
//   DATABASE_URL=postgres://t@127.0.0.1:54399/postgres npx tsx server/onList.dbcheck.ts
import assert from "node:assert/strict";
import { sql } from "drizzle-orm";

if (!/@127\.0\.0\.1:\d+\/postgres$/.test(process.env.DATABASE_URL ?? "")) throw new Error("a throwaway local database only");
(async () => {
const { db, pool } = await import("./db");
const { askOnList, claimCheck, checkResult } = await import("./robotWatch");
const q = async (x: any) => ((await db.execute(x)) as any).rows as any[];
const L = [{ code: "AA-1", qty: 2 }, { code: "BB-2", qty: 20 }];
const today = new Date().toLocaleDateString("en-CA", { timeZone: "Australia/Sydney" });
const reset = async (more = "") => { await db.execute(sql.raw(`
  DROP TABLE IF EXISTS supplier_site_orders, purchase_orders, purchase_order_lines, robot_checks, robot_sites, ordering_supplier_settings, suppliers, employees, product_prices;
  CREATE TABLE supplier_site_orders (site text NOT NULL, order_no text NOT NULL, order_date date NOT NULL, total numeric, status text, delivery text, lines jsonb, invoice_no text,
    seen_at timestamptz NOT NULL DEFAULT now(), first_seen_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (site, order_no));
  CREATE TABLE purchase_orders (id text PRIMARY KEY, store_id text DEFAULT 's', supplier_id text DEFAULT 'u', channel text DEFAULT 'robot', status text, robot_site text, created_at timestamptz DEFAULT now() - interval '1 hour', press_note text, place_pressed_at timestamptz,
    sent_at timestamptz, sent_by text, error text, stop_reason jsonb, last_alert_at timestamptz, watch_at timestamptz, supplier_order_no text, supplier_total numeric, supplier_delivery text, site_check jsonb, site_candidate jsonb, price_over boolean, invoice_id text);
  CREATE TABLE purchase_order_lines (order_id text, product_id text, sku text, qty numeric);
  CREATE TABLE robot_checks (id varchar PRIMARY KEY DEFAULT gen_random_uuid(), site text NOT NULL, reason text NOT NULL, status text NOT NULL DEFAULT 'queued', created_at timestamptz NOT NULL DEFAULT now(), claimed_at timestamptz, done_at timestamptz, error text, found int, covers_from date);
  CREATE TABLE robot_sites (site text PRIMARY KEY, login_fails int NOT NULL DEFAULT 0, locked_at timestamptz);
  CREATE TABLE suppliers (id text, name text); INSERT INTO suppliers VALUES ('u', 'Escalate'), ('p', 'Pearl');
  CREATE TABLE employees (id text, nickname text); CREATE TABLE product_prices (product_id text, store_id text, unit_price numeric, price_date date);
  CREATE TABLE ordering_supplier_settings (store_id text, supplier_id text, order_method text, order_target text, order_login text, order_password text);
  INSERT INTO ordering_supplier_settings VALUES ('s', 'u', 'website', 'https://ehs.store.unleashedsoftware.com', 'x', 'x'), ('s', 'p', 'website', 'https://orders.pearlseafoods.au', NULL, NULL);
  INSERT INTO robot_checks (site, reason, status, done_at) VALUES ('unleashed', 'daily', 'done', now()); -- today's daily read is done: only an asked read is queued
  INSERT INTO purchase_orders (id, status, robot_site) VALUES ('o1', 'failed', 'unleashed'), ('o2', 'sent', 'unleashed'), ('o3', 'failed', 'pearl'), ('o4', 'failed', NULL);
  UPDATE purchase_orders SET supplier_order_no = 'SO-9' WHERE id = 'o2';
  INSERT INTO purchase_order_lines (order_id, sku, qty) VALUES ('o1', 'AA-1', 2), ('o1', 'BB-2', 20);
  ${more}`)); };
const so = (no: string, x: any = {}) => ({ no, date: today, total: 50, status: "Processing", lines: [...L].reverse(), ...x });
const o1 = async () => (await q(sql`SELECT site_check AS c, site_candidate AS d, status FROM purchase_orders WHERE id = 'o1'`))[0];
const read = async (orders: any[], ok = true) => { const c = await claimCheck(); assert.equal(c?.site, "unleashed"); await checkResult(c!.id, { ok, message: ok ? null : "net::ERR_X", from: today, orders }); };
const queued = async () => (await q(sql`SELECT count(*)::int AS n FROM robot_checks WHERE status = 'queued'`))[0].n;

// E — asked twice = one read; found with its number; the order's status is not touched
await reset();
assert.equal((await askOnList("o1"))!.state, "asked"); assert.equal((await askOnList("o1"))!.state, "asked"); assert.equal(await queued(), 1);
await read([so("SO-2", { delivery: "12 Dec" }), so("SO-9")]);
let r = await o1(); assert.deepEqual([r.c.state, r.c.no, r.c.total, r.c.delivery, r.c.reads, r.status], ["found", "SO-2", 50, "12 Dec", 1, "failed"]);
// not found, asked again → a second read, reads = 2
await reset(); await askOnList("o1"); await read([so("SO-9"), so("SO-3", { lines: [{ code: "ZZ", qty: 1 }] })]);
r = await o1(); assert.deepEqual([r.c.state, r.c.reads], ["not_found", 1]); assert.equal(r.d.no, "SO-3"); // …and the order with other items is kept as a candidate (D)
await askOnList("o1"); assert.equal(await queued(), 1); await read([so("SO-9")]); r = await o1(); assert.deepEqual([r.c.state, r.c.reads], ["not_found", 2]);
// two that fit / the list could not be read / the read never finished → cannot tell
await reset(); await askOnList("o1"); await read([so("SO-2"), so("SO-3")]); assert.equal((await o1()).c.state, "cannot_tell");
await reset(); await askOnList("o1"); await read([], false); r = await o1(); assert.equal(r.c.state, "cannot_tell"); assert.match(r.c.why, /could not be read/);
await reset(); await askOnList("o1"); await claimCheck(); await db.execute(sql`UPDATE robot_checks SET claimed_at = now() - interval '11 minutes' WHERE status = 'working'`); await db.execute(sql`UPDATE purchase_orders SET site_check = jsonb_set(site_check, '{askedAt}', to_jsonb((now() - interval '12 minutes')::text)) WHERE id = 'o1'`); await claimCheck(); assert.equal((await o1()).c.state, "cannot_tell");
// asked while a read was already running: that read does not answer it, the next one does
await reset(); const c0 = await db.execute(sql`INSERT INTO robot_checks (site, reason) VALUES ('unleashed', 'manual')`); const run = await claimCheck(); await new Promise(r => setTimeout(r, 30));
await askOnList("o1"); await checkResult(run!.id, { ok: true, message: null, from: today, orders: [so("SO-2")] }); assert.equal((await o1()).c.state, "asked"); assert.equal(await queued(), 1);
await read([so("SO-2")]); assert.equal((await o1()).c.state, "found");
// no login saved / logins paused / not a website order → cannot tell at once, nothing queued
await reset(); assert.equal((await askOnList("o3"))!.state, "cannot_tell"); assert.equal((await askOnList("o4"))!.state, "cannot_tell"); assert.equal(await askOnList("nope"), null);
await reset(`INSERT INTO robot_sites (site, locked_at) VALUES ('unleashed', now());`); assert.match((await askOnList("o1"))!.why!, /paused/); assert.equal(await queued(), 0);

// D — a candidate only for other items; the same items are left to the next run; "no" is not offered again; a newer one replaces it
await reset(); await db.execute(sql`INSERT INTO robot_checks (site, reason) VALUES ('unleashed', 'manual')`); await read([so("SO-2")]); assert.equal((await o1()).d, null);
await db.execute(sql`INSERT INTO robot_checks (site, reason) VALUES ('unleashed', 'manual')`); await read([so("SO-2"), so("SO-3", { lines: [{ code: "ZZ", qty: 1 }], total: 7 })]);
r = await o1(); assert.deepEqual([r.d.no, r.d.date, r.d.total, r.d.lines], ["SO-3", today, 7, [{ code: "ZZ", qty: 1 }]]);
await db.execute(sql`UPDATE purchase_orders SET site_candidate = site_candidate || '{"answer":"no"}' WHERE id = 'o1'`);
await db.execute(sql`INSERT INTO robot_checks (site, reason) VALUES ('unleashed', 'manual')`); await read([so("SO-3", { lines: [{ code: "ZZ", qty: 1 }] })]); assert.equal((await o1()).d.answer, "no");
await db.execute(sql`UPDATE purchase_orders SET status = 'sent' WHERE id = 'o1'`); // an order that is no longer open gets no candidate
await db.execute(sql`INSERT INTO robot_checks (site, reason) VALUES ('unleashed', 'manual')`); await read([so("SO-4", { lines: null })]); assert.equal((await o1()).d.no, "SO-3");
console.log("on their list? / candidate ok");
await pool.end();
})();
