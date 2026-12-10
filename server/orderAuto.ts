// Shared basket, stage 2: every minute, the reminder to check and the automatic send (rules: shared/orderAuto.ts).
//
// Once only, restart-proof: nothing is held in memory. Each job is "due" from its minute for three hours, and before it
// acts it claims one row in order_auto_log (store + supplier + day + kind + person, a primary key). A restart at 7:59 pm
// simply does the 8:00 pm job on its first look after boot; a second look, or a second server, finds the row and does nothing.
// It works per basket (store + supplier + day), so dated baskets can be added later without changing this.
import { sql } from "drizzle-orm";
import { db } from "./db";
import { orderingSheet, queueRobotOrder, sendOrderSms, sendOrder, basketSent, basketDayOf, prepareBaskets, standingDue, orderLive, OrderHeld } from "./orderingStore";
import { heldText } from "@shared/orderLive";
import { dayLabel } from "@shared/orderText";
import { notify } from "./notify";
import { autoAction, byHandText, dueAt, farText, holdText, mustSendText, remindText, resultText, skipRemindText, standingOffText, sydney, type BasketLine } from "@shared/orderAuto";

type Sent = { ok: true } | { ok: false; error: string };
export type AutoDeps = {
  /** the order itself, by text / by email — the same senders a person's send uses */
  orderSms: (to: string, text: string, ref: string) => Promise<Sent>; orderMail: (m: { to: string; subject: string; text: string }) => Promise<void>;
};
const HELD_REMIND = "15:00";
const rows = async (q: any) => ((await db.execute(q)) as any).rows as any[];

/** True for the one caller that gets to act. */
const claim = async (storeId: string, supplierId: string, day: string, kind: "remind" | "send" | "result", person = "") =>
  (await rows(sql`INSERT INTO order_auto_log (store_id, supplier_id, day, kind, person) VALUES (${storeId}, ${supplierId}, ${day}::date, ${kind}, ${person}) ON CONFLICT DO NOTHING RETURNING 1`)).length > 0;

/** Who is told, and how, is the store's rule for the situation (Settings → Notifications; server/notify.ts). */
const say = (storeId: string, supplierId: string, kind: string, text: string, cutoff: string | null) =>
  notify(storeId, kind, { text, ref: `${storeId}:${supplierId}`, cutoff, link: role => (role === "ADMIN" ? "/admin/ordering" : "/m/portal?dest=order") });
/** One result per supplier per day. */
async function tell(storeId: string, b: { supplierId: string; cutoff?: string | null }, day: string, text: string, kind = "order_stopped") {
  if (await claim(storeId, b.supplierId, day, "result")) await say(storeId, b.supplierId, kind, text, b.cutoff ?? null);
}

export async function orderAutoTick(d: AutoDeps, now = new Date()) {
  const today = sydney(now).day;
  // stage 3: a basket that holds only the standing order is a basket with items — fill before looking
  // stage 4: and a basket held for a later delivery day moves in on its sending day
  for (const s of await rows(sql`SELECT store_id FROM ordering_supplier_settings WHERE standing_on UNION SELECT store_id FROM order_basket WHERE day <> ''`)) await prepareBaskets(s.store_id, now).catch(e => console.error("baskets not prepared:", e));
  const sched = await rows(sql`
    SELECT x.store_id, x.supplier_id, x.remind_at, x.auto_at, x.auto_on, x.sched_set_at, (x.standing_on AND x.standing_paused) AS paused,
           (x.standing_on AND EXISTS (SELECT 1 FROM order_standing_skip k WHERE k.store_id = x.store_id AND k.supplier_id = x.supplier_id AND k.day >= ${today}::date)) AS skips FROM ordering_supplier_settings x
    WHERE (x.remind_at IS NOT NULL OR (x.auto_on AND x.auto_at IS NOT NULL) OR (x.standing_on AND x.standing_paused)
        OR EXISTS (SELECT 1 FROM order_auto_log p WHERE p.store_id = x.store_id AND p.supplier_id = x.supplier_id AND p.kind = 'promote' AND p.day >= ${today}::date))
      -- the standing order is switched off, or a day of it skipped: its basket may be empty, and the reminder must still say so
      AND (EXISTS (SELECT 1 FROM order_basket b WHERE b.store_id = x.store_id AND b.supplier_id = x.supplier_id AND b.day = '') OR (x.standing_on AND x.standing_paused)
        OR EXISTS (SELECT 1 FROM order_standing_skip k WHERE k.store_id = x.store_id AND k.supplier_id = x.supplier_id AND k.day >= ${today}::date))`);
  const sheets = new Map<string, Awaited<ReturnType<typeof orderingSheet>>>();
  for (const r of sched) {
    try {
      const setAt = r.sched_set_at ? new Date(r.sched_set_at) : null;
      const done = new Set((await rows(sql`SELECT kind FROM order_auto_log WHERE store_id = ${r.store_id} AND supplier_id = ${r.supplier_id} AND day = ${today}::date AND person = ''`)).map(x => x.kind as string));
      // a held basket with no automatic send must not sit forever: on its day the reminder goes even where none is set (3 pm)
      const remind = dueAt(now, r.remind_at ?? (r.auto_on && r.auto_at && !r.paused ? null : HELD_REMIND), r.remind_at ? setAt : null) && !done.has("remind"), send = !!r.auto_on && dueAt(now, r.auto_at, setAt) && !done.has("send");
      if (!remind && !send) continue;
      if (!sheets.has(r.store_id)) sheets.set(r.store_id, await orderingSheet(r.store_id));
      const b = sheets.get(r.store_id)!.suppliers.find(x => x.supplierId === r.supplier_id);
      const lines = (b?.items ?? []).filter((i: any) => i.basket).map((i: any) => ({ productId: i.productId as string, name: i.name as string, qty: i.basket.qty as number, last: (i.basket.standing ? null : i.prevQty) as number | null })); // an untouched standing amount is never "unusual"
      if (!b) continue;
      // nothing in the basket: nothing to do — except to say, on a day the standing order would have filled it, that it is switched off
      // (a skipped delivery likewise: the current basket's day is one of the skipped days)
      const day = basketDayOf({ next_only: b.nextOnly, cutoff: b.cutoff, order_days: b.orderDays }, now), skipped = !r.paused && r.skips && b.standingSkips.some(k => k.day === day);
      if (!lines.length && !((r.paused || skipped) && remind && await standingDue(r.store_id, r.supplier_id, now))) continue;
      const name = b.shortName || b.supplierName;
      if (remind && await claim(r.store_id, r.supplier_id, today, "remind")) {
        const must = !!b.heldDay && !(b.autoOn && b.canAuto);
        await say(r.store_id, r.supplier_id, must ? "order_must_send" : "order_remind", must ? mustSendText(name, b.heldDay!) : (usual => r.paused ? standingOffText(name, lines.length ? usual : null) : skipped ? skipRemindText(name, day, lines.length ? usual : null) : usual)(remindText(name, b.autoOn && b.canAuto ? b.autoAt : null, lines)), b.cutoff ?? null);
      }
      // C: while Crew is in the middle of this supplier's order the automatic send waits — not claimed, so the next minute looks again
      if (send && lines.length && (await orderLive(r.store_id, r.supplier_id, channelOf(b), b.nextOnly ? null : b.heldDay)).live?.kind === "busy") continue;
      if (send && lines.length && await claim(r.store_id, r.supplier_id, today, "send")) await autoSend(d, r.store_id, b, lines, name, today);
    } catch (e) { console.error("order auto:", r.store_id, r.supplier_id, e); }
  }
  await results(today);
}

const channelOf = (b: { orderMethod: string | null }) => (b.orderMethod === "sms" ? "sms" : b.orderMethod === "email" ? "email" : "robot") as "sms" | "email" | "robot";
/** The basket goes out exactly as a sender's send would: the same functions the send routes call. */
async function autoSend(d: AutoDeps, storeId: string, b: { supplierId: string; cutoff?: string | null; orderMethod: string | null; canAuto: boolean; noCancel: boolean; nextOnly: boolean; heldDay: string | null }, lines: Array<BasketLine & { productId: string }>, name: string, today: string) {
  // a person sent this supplier's order this very minute: theirs stands (their send also refuses for two minutes after ours — routes "left")
  if ((await rows(sql`SELECT 1 FROM purchase_orders WHERE store_id = ${storeId} AND supplier_id = ${b.supplierId} AND created_at > now() - interval '2 minutes' LIMIT 1`)).length) return;
  if (!b.canAuto) return tell(storeId, b, today, byHandText(name));
  if (autoAction({ noCancel: b.noCancel, lines }) === "hold") return tell(storeId, b, today, holdText(name, lines));
  const input = lines.map(l => ({ productId: l.productId, qty: l.qty, stock: null }));
  const on = b.nextOnly ? null : b.heldDay; // a held basket's order is for its delivery day; a next-delivery-only supplier is never asked for a day
  try {
    const r = b.orderMethod === "sms" ? await sendOrderSms(storeId, b.supplierId, input, null, null, d.orderSms, on)
      : b.orderMethod === "email" ? await sendOrder(storeId, b.supplierId, input, null, null, d.orderMail, on)
      : await queueRobotOrder(storeId, b.supplierId, input, null, null, false, on);
    await db.execute(sql`UPDATE purchase_orders SET auto = true, auto_note = ${farText(lines) || null} WHERE id = ${r.id}`);
    await basketSent(storeId, b.supplierId, r.id, input, null);
  } catch (e: any) {
    // C: an order for this delivery already exists (waiting, or gone) — what happens to these items is a person's choice, never Crew's own. Nothing sent; the basket is untouched
    if (e instanceof OrderHeld && e.live.kind !== "busy") return tell(storeId, b, today, heldText(name, lines.length, e.live.day ? dayLabel(e.live.day) : null, e.live.kind === "fold"));
    await tell(storeId, b, today, resultText(name, "stopped", String(e?.message ?? e), null)); // no order was made: the basket is untouched
  }
}

/** What became of an automatic order — told once: placed, stopped with its reason, or still waiting for the ordering computer. */
async function results(today: string) {
  const os = await rows(sql`
    SELECT o.id, o.store_id, o.supplier_id, o.status, o.error, o.auto_note, coalesce(nullif(s.short_name, ''), s.name) AS name,
           (SELECT x.cutoff FROM ordering_supplier_settings x WHERE x.store_id = o.store_id AND x.supplier_id = o.supplier_id) AS cutoff,
           (o.status IN ('queued', 'working') AND o.created_at < now() - interval '5 minutes'
             AND coalesce((SELECT seen_at FROM order_robot_heartbeat WHERE id = 'mac'), 'epoch') < now() - interval '5 minutes') AS offline
    FROM purchase_orders o JOIN suppliers s ON s.id = o.supplier_id
    WHERE o.auto AND o.auto_result IS NULL AND o.created_at > now() - interval '1 day'`);
  for (const o of os) {
    const kind = o.status === "sent" ? "placed" as const
      : ["failed", "in_cart", "cancel_failed", "cancelled"].includes(o.status) || (o.status === "placing" && o.error) ? "stopped" as const
      : o.offline ? "waiting" as const : null;
    if (!kind) continue;
    if (!(await rows(sql`UPDATE purchase_orders SET auto_result = ${kind} WHERE id = ${o.id} AND auto_result IS NULL RETURNING 1`)).length) continue;
    await tell(o.store_id, { supplierId: o.supplier_id, cutoff: o.cutoff }, today, resultText(o.name, kind, o.error, o.auto_note), kind === "placed" ? "order_sent" : kind === "waiting" ? "order_offline" : "order_stopped").catch(e => console.error("order auto result:", e));
  }
}

/** A person's send right after ours would be a second order: true for two minutes after an automatic send of this supplier's basket. */
export const autoJustSent = async (storeId: string, supplierId: string) =>
  (await rows(sql`SELECT 1 FROM order_auto_log WHERE store_id = ${storeId} AND supplier_id = ${supplierId} AND kind = 'send' AND person = '' AND at > now() - interval '2 minutes' LIMIT 1`).catch(() => [])).length > 0;
