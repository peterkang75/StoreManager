// A "Pending" line on Escalate's order list taking its SO number (pendingToNumber), tried against a real but THROWAWAY Postgres — it makes its own tables.
//   DATABASE_URL=postgres://t@127.0.0.1:54399/postgres npx tsx server/pendingNumber.dbcheck.ts     (start one as in standingPause.dbcheck.ts)
import assert from "node:assert/strict";
import { sql } from "drizzle-orm";

if (!/@127\.0\.0\.1:\d+\/postgres$/.test(process.env.DATABASE_URL ?? "")) throw new Error("a throwaway local database only");
(async () => {
const { db, pool } = await import("./db");
const { pendingToNumber } = await import("./robotWatch");
const q = async (x: any) => ((await db.execute(x)) as any).rows as any[];
const L = [{ code: "AA-1", qty: 2 }, { code: "BB-2", qty: 20 }];
const state = async () => `${(await q(sql`SELECT order_no FROM supplier_site_orders ORDER BY 1`)).map(r => r.order_no).join(",")} | ${(await q(sql`SELECT supplier_order_no FROM purchase_orders`))[0].supplier_order_no}`;
const reset = async () => { await db.execute(sql.raw(`
  DROP TABLE IF EXISTS supplier_site_orders, purchase_orders;
  CREATE TABLE supplier_site_orders (site text NOT NULL, order_no text NOT NULL, order_date date, total numeric, lines jsonb, PRIMARY KEY (site, order_no));
  CREATE TABLE purchase_orders (id text, robot_site text, supplier_order_no text);
  INSERT INTO supplier_site_orders VALUES ('unleashed', 'Pending 831.33', '2026-12-10', 831.33, '${JSON.stringify(L)}'::jsonb), ('unleashed', 'SO-00046040', '2026-11-27', 831.33, '${JSON.stringify(L)}'::jsonb);
  INSERT INTO purchase_orders VALUES ('o1', 'unleashed', 'Pending 831.33')`)); };
const so = (no: string, total = 831.33, lines: any = [...L].reverse()) => ({ no, date: "2026-12-10", total, lines });

await reset(); await pendingToNumber("unleashed", [so("Pending 831.33"), so("SO-00046040")]);
assert.equal(await state(), "Pending 831.33,SO-00046040 | Pending 831.33"); // still listed as Pending: nothing
await reset(); await pendingToNumber("unleashed", [so("SO-00046040")]);
assert.equal(await state(), "Pending 831.33,SO-00046040 | Pending 831.33"); // gone, but the only like line is an old order Crew already has: nothing
await reset(); await pendingToNumber("unleashed", [so("SO-00046200", 800), so("SO-00046201", 831.33, [{ code: "AA-1", qty: 3 }, { code: "BB-2", qty: 20 }]), so("SO-00046040")]);
assert.equal(await state(), "Pending 831.33,SO-00046040 | Pending 831.33"); // another total, other amounts: nothing
await reset(); await pendingToNumber("unleashed", [so("SO-00046200"), so("SO-00046201"), so("SO-00046040")]);
assert.equal(await state(), "Pending 831.33,SO-00046040 | Pending 831.33"); // two that fit: nothing
await reset(); await pendingToNumber("unleashed", [so("SO-00046200"), so("SO-00046040")]);
assert.equal(await state(), "SO-00046040,SO-00046200 | SO-00046200"); // the one new line with the same total and items (in any order): both renamed
await pendingToNumber("nippon", [so("SO-1")]); // another site's read touches nothing
assert.equal(await state(), "SO-00046040,SO-00046200 | SO-00046200");
console.log("pending → order number ok");
await pool.end();
})();
