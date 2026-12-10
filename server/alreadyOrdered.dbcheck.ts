// "Try again" on an order that is already on the supplier's order list must not order twice (alreadyOrdered), tried against a real but THROWAWAY Postgres — it makes its own tables.
//   DATABASE_URL=postgres://t@127.0.0.1:54399/postgres npx tsx server/alreadyOrdered.dbcheck.ts     (start one as in standingPause.dbcheck.ts)
import assert from "node:assert/strict";
import { sql } from "drizzle-orm";

if (!/@127\.0\.0\.1:\d+\/postgres$/.test(process.env.DATABASE_URL ?? "")) throw new Error("a throwaway local database only");
(async () => {
const { db, pool } = await import("./db");
const { alreadyOrdered } = await import("./robotWatch");
const q = async (x: any) => ((await db.execute(x)) as any).rows as any[];
const L = [{ code: "AA-1", qty: 2 }, { code: "BB-2", qty: 20 }];
const today = new Date().toLocaleDateString("en-CA", { timeZone: "Australia/Sydney" });
// o1: the order being run again. o2: another Crew order that already owns SO-9.
const reset = async (o1 = "") => { await db.execute(sql.raw(`
  DROP TABLE IF EXISTS supplier_site_orders, purchase_orders, purchase_order_lines;
  CREATE TABLE supplier_site_orders (site text NOT NULL, order_no text NOT NULL, order_date date NOT NULL, total numeric, status text, delivery text, lines jsonb, invoice_no text,
    seen_at timestamptz NOT NULL DEFAULT now(), first_seen_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (site, order_no));
  CREATE TABLE purchase_orders (id text PRIMARY KEY, channel text, status text, robot_site text, created_at timestamptz DEFAULT now() - interval '1 hour', press_note text, place_pressed_at timestamptz,
    sent_at timestamptz, error text, stop_reason jsonb, last_alert_at timestamptz, supplier_order_no text, supplier_total numeric, supplier_delivery text, site_check jsonb, site_candidate jsonb);
  CREATE TABLE purchase_order_lines (order_id text, sku text, qty numeric);
  INSERT INTO purchase_orders (id, channel, status, robot_site) VALUES ('o1', 'robot', 'working', 'unleashed'), ('o2', 'robot', 'sent', 'unleashed');
  UPDATE purchase_orders SET supplier_order_no = 'SO-9' WHERE id = 'o2';
  INSERT INTO purchase_order_lines VALUES ('o1', 'AA-1', 2), ('o1', 'BB-2', 20), ('o1', 'CC-3', 0);
  INSERT INTO supplier_site_orders (site, order_no, order_date, total, lines, first_seen_at) VALUES ('unleashed', 'SO-1', '${today}', 50, '${JSON.stringify(L)}'::jsonb, now() - interval '2 days');
  ${o1}`)); };
const so = (no: string, x: any = {}) => ({ no, date: today, total: 50, status: "Processing", lines: [...L].reverse(), ...x });
const o1 = async () => { const [r] = await q(sql`SELECT status, supplier_order_no AS no, press_note FROM purchase_orders WHERE id = 'o1'`); return `${r.status} ${r.no ?? "-"}`; };

await reset(); assert.equal(await alreadyOrdered("o1", [so("SO-1")]), null); assert.equal(await o1(), "working -"); // the same items, but on their list before this order was made: not ours
await reset(); assert.equal(await alreadyOrdered("o1", [so("SO-9")]), null); // another Crew order's line
await reset(); assert.equal(await alreadyOrdered("o1", [so("SO-2", { lines: [{ code: "AA-1", qty: 3 }, { code: "BB-2", qty: 20 }] })]), null); // other amounts
await reset(); assert.equal(await alreadyOrdered("o1", [so("SO-2", { date: "2020-01-01" })]), null); // an old order read for the first time
await reset(); assert.equal(await alreadyOrdered("o1", [so("SO-2", { status: "Canceled" })]), null);
await reset(); assert.equal(await alreadyOrdered("o1", [so("SO-2"), so("SO-3")]), null); assert.equal(await o1(), "working -"); // two that fit: a person looks, nothing is guessed
await reset(); assert.equal(await alreadyOrdered("o1", [so("PSF_1", { lines: null })]), null); // a list without items, and this order's button was never pressed: not enough to say
await reset(`UPDATE purchase_orders SET press_note = 'pressed 5:52 pm, not on their order list at 6:10 pm' WHERE id = 'o1';`);
assert.deepEqual(await alreadyOrdered("o1", [so("PSF_1", { lines: null })]), { no: "PSF_1" }); assert.equal(await o1(), "sent PSF_1"); // pressed before, and one new line since: that is it
await reset(); assert.deepEqual(await alreadyOrdered("o1", [so("Pending 50.00"), so("SO-1")]), { no: "Pending 50.00" }); assert.equal(await o1(), "sent Pending 50.00"); // 10 Dec 2026: ordered, listed as Pending
assert.equal(await alreadyOrdered("o1", [so("Pending 50.00")]), null); // asked again: the order is no longer being run
await reset(`UPDATE purchase_orders SET place_pressed_at = now(), status = 'placing' WHERE id = 'o1';`); assert.equal(await alreadyOrdered("o1", [so("SO-2")]), null); assert.equal(await o1(), "placing -"); // an unclear press is settled by its own rules
console.log("already ordered → not ordered again ok");
await pool.end();
})();
