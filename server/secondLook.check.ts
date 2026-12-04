// npx tsx server/secondLook.check.ts — what a verdict may and may not change (no API call).
import assert from "node:assert/strict";
process.env.DATABASE_URL ??= "postgres://unused@127.0.0.1:1/unused";
(async () => {
const { applyVerdict, LOOK_AT } = await import("./secondLook");
const v = (o: any) => ({ reason: "min_order", who: "staff", confidence: "high", sentence: "The supplier needs at least $250; this order is $120.", said: "Minimum order $250", items: null, day: null, note: null, min: { minimum: 250, total: 120 }, ...o });
const no = { reason: "unknown_screen", who: "dev", ordered: "no" } as any, unclear = { ...no, ordered: "unclear" };
assert.deepEqual(applyVerdict(no, v({})), { reason: "min_order", who: "staff", ordered: "no", said: "Minimum order $250", min: { minimum: 250, total: 120 } });
assert.equal(applyVerdict(no, v({ confidence: "low" })), null);      // not sure → nothing changes
assert.equal(applyVerdict(no, v({ reason: "unknown" })), null);
assert.equal(applyVerdict(unclear, v({})), null);                    // after a pressed button the order-list check decides, never the model
assert.equal(applyVerdict(null, v({})), null); assert.equal(applyVerdict(no, null), null);
assert.equal(applyVerdict(no, v({ ordered: "yes" }))!.ordered, "no"); // it cannot say the order went through
assert.deepEqual(applyVerdict(no, v({ reason: "delivery_day", min: null, day: { asked: "2026-12-06", offered: ["2026-12-07", "next Tuesday"], site: null } }))!.day, { asked: "2026-12-06", offered: ["2026-12-07"], site: null });
assert.ok(!LOOK_AT.includes("login") && !LOOK_AT.includes("site_down"));
console.log("second look rules ok");
process.exit(0);
})();
