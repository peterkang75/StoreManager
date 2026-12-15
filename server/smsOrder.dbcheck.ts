// An order text goes in plain characters, in marked parts when long, and "Send again" after a half-sent order sends only the rest —
// tried against a THROWAWAY Postgres with the provider imitated (nothing is sent anywhere).
//   DATABASE_URL=postgres://t@127.0.0.1:54398/postgres npx tsx server/smsOrder.dbcheck.ts
import assert from "node:assert/strict";
import { sql } from "drizzle-orm";

if (!/@127\.0\.0\.1:\d+\/postgres$/.test(process.env.DATABASE_URL ?? "")) throw new Error("a throwaway local database only");
process.env.GUNI_API_KEY = "made-up";
(async () => {
const { db, pool } = await import("./db");
const { sendSms } = await import("./sms");
const { orderText } = await import("@shared/orderText");
await db.execute(sql.raw(`DROP TABLE IF EXISTS sms_log; CREATE TABLE sms_log (id varchar PRIMARY KEY DEFAULT gen_random_uuid(), direction text NOT NULL, phone text NOT NULL, body text NOT NULL,
  kind text, ref text, status text, error text, provider_id text, created_at timestamp NOT NULL DEFAULT (now() AT TIME ZONE 'UTC'))`));
const got: string[] = []; let refuse = (_m: string) => false;
globalThis.fetch = (async (_url: any, init: any) => {
  const m = JSON.parse(init.body).message as string;
  // the provider as it answered on 15 Dec: over 851 characters of a "unicode" text is refused
  if (refuse(m) || (/[^\x00-\x7f]/.test(m) && m.length > 851)) return new Response(JSON.stringify({ status: false, message: "character limit exceeds (maximum 851 character allowed for unicode sms)" }), { status: 203, headers: { server: "nginx" } });
  got.push(m); return new Response(JSON.stringify({ status: true, data: { queueResponse: [{ MessageId: "x" }] } }), { status: 200 });
}) as any;
const items = Array.from({ length: 18 }, (_, i) => ({ qty: i + 1, unit: "CTN", name: `SOME PRODUCT WITH A LONG NAME NUMBER ${i}`, sku: `YZ${1000 + i}` }));
const order = orderText({ store: "Sushi", acc: "00040", items, note: "Please don’t forget to include takeaway ginger for sushi🙏", sms: true });
assert.ok(order.length > 851);

// today's order: it goes, as two marked texts in plain characters
assert.deepEqual(await sendSms("0400000001", order, "order", "o1"), { ok: true, id: "x" });
assert.equal(got.length, 2); assert.ok(got[0].startsWith("(1/2) Sushi") && got[1].startsWith("(2/2) Sushi") && got.every(m => !/[^\x00-\x7f]/.test(m)));

// the second text refused: said in plain words; Send again sends only the second; a third press sends nothing
got.length = 0; refuse = m => m.startsWith("(2/2)");
const r = await sendSms("0400000001", order, "order", "o2");
assert.ok(!r.ok && r.error.includes("Part 1 of 2 went") && !/Guni|nginx/.test(r.error)); assert.equal(got.length, 1);
refuse = () => false;
assert.ok((await sendSms("0400000001", order, "order", "o2")).ok); assert.equal(got.length, 2); assert.ok(got[1].startsWith("(2/2)"));
assert.ok((await sendSms("0400000001", order, "order", "o2")).ok); assert.equal(got.length, 2);
// the provider's own words are kept in the log
assert.equal((((await db.execute(sql`SELECT count(*)::int AS n FROM sms_log WHERE ref = 'o2' AND status = 'failed' AND error LIKE 'Guni 203%'`)) as any).rows)[0].n, 1);

// any other kind of text is sent exactly as written
got.length = 0; await sendSms("0400000001", "Hi 🙏 don’t", "onboarding", null); assert.deepEqual(got, ["Hi 🙏 don’t"]);
console.log("smsOrder ok"); await pool.end();
})().catch(e => { console.error(e); process.exit(1); });
