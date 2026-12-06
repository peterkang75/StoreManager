// Shared basket, stage 2: every minute, the reminder to check and the automatic send (rules: shared/orderAuto.ts).
//
// Once only, restart-proof: nothing is held in memory. Each job is "due" from its minute for three hours, and before it
// acts it claims one row in order_auto_log (store + supplier + day + kind + person, a primary key). A restart at 7:59 pm
// simply does the 8:00 pm job on its first look after boot; a second look, or a second server, finds the row and does nothing.
// It works per basket (store + supplier + day), so dated baskets can be added later without changing this.
import { sql } from "drizzle-orm";
import { db } from "./db";
import { orderingSheet, queueRobotOrder, sendOrderSms, sendOrder, basketSent, orderPeople, prepareBaskets } from "./orderingStore";
import { notify as tellPerson } from "./notify";
import { noticeOf } from "@shared/notify";
import { autoAction, byHandText, dueAt, farText, holdText, mustSendText, remindText, resultText, sydney, type BasketLine } from "@shared/orderAuto";

type Sent = { ok: true } | { ok: false; error: string };
export type AutoDeps = {
  /** a text to our own people (Crew's own sender) */ notify: (to: string, text: string, ref: string) => Promise<unknown>;
  /** the order itself, by text / by email — the same senders a person's send uses */
  orderSms: (to: string, text: string, ref: string) => Promise<Sent>; orderMail: (m: { to: string; subject: string; text: string }) => Promise<void>;
};
const HELD_REMIND = "15:00";
const rows = async (q: any) => ((await db.execute(q)) as any).rows as any[];

/** True for the one caller that gets to act. */
const claim = async (storeId: string, supplierId: string, day: string, kind: "remind" | "send" | "result", person = "") =>
  (await rows(sql`INSERT INTO order_auto_log (store_id, supplier_id, day, kind, person) VALUES (${storeId}, ${supplierId}, ${day}::date, ${kind}, ${person}) ON CONFLICT DO NOTHING RETURNING 1`)).length > 0;

/** Who is told: the store's senders once the owner has made the list, and the owner (always for results; for a reminder only while there is no list). Only people with a mobile number in Crew. */
async function people(storeId: string, withOwner: boolean) {
  const all = await orderPeople(storeId);
  const set = all.some(p => p.listSet);
  const seen = new Set<string>();
  // the text goes once per mobile number, as before; a person without one is still told in the app (phone: null)
  return all.filter(p => (p.role === "ADMIN" ? withOwner || !set : set && p.on))
    .map(p => ({ id: p.id, role: p.role, phone: p.phone && !seen.has(p.phone) && seen.add(p.phone) ? p.phone : null }));
}
/** One person: the same text as before (to their mobile, if Crew has one), and now also their inbox and any phone with notifications on. */
const say = (d: AutoDeps, p: { id: string; role: string; phone: string | null }, storeId: string, kind: string, urgent: boolean, text: string, ref: string) =>
  tellPerson([{ id: p.id, sms: p.phone ? () => d.notify(p.phone!, text, ref) : null }],
    { storeId, kind, urgent, link: p.role === "ADMIN" ? "/admin/ordering" : "/m/portal?dest=order", ...noticeOf(text) });
/** One result text per person per supplier per day. */
async function tell(d: AutoDeps, storeId: string, supplierId: string, day: string, text: string, urgent = true) {
  for (const p of await people(storeId, true)) if (await claim(storeId, supplierId, day, "result", p.id)) await say(d, p, storeId, "order_result", urgent, text, `auto:${storeId}:${supplierId}`);
}

export async function orderAutoTick(d: AutoDeps, now = new Date()) {
  const today = sydney(now).day;
  // stage 3: a basket that holds only the standing order is a basket with items — fill before looking
  // stage 4: and a basket held for a later delivery day moves in on its sending day
  for (const s of await rows(sql`SELECT store_id FROM ordering_supplier_settings WHERE standing_on UNION SELECT store_id FROM order_basket WHERE day <> ''`)) await prepareBaskets(s.store_id, now).catch(e => console.error("baskets not prepared:", e));
  const sched = await rows(sql`
    SELECT x.store_id, x.supplier_id, x.remind_at, x.auto_at, x.auto_on, x.sched_set_at FROM ordering_supplier_settings x
    WHERE (x.remind_at IS NOT NULL OR (x.auto_on AND x.auto_at IS NOT NULL)
        OR EXISTS (SELECT 1 FROM order_auto_log p WHERE p.store_id = x.store_id AND p.supplier_id = x.supplier_id AND p.kind = 'promote' AND p.day >= ${today}::date))
      AND EXISTS (SELECT 1 FROM order_basket b WHERE b.store_id = x.store_id AND b.supplier_id = x.supplier_id AND b.day = '')`);
  const sheets = new Map<string, Awaited<ReturnType<typeof orderingSheet>>>();
  for (const r of sched) {
    try {
      const setAt = r.sched_set_at ? new Date(r.sched_set_at) : null;
      const done = new Set((await rows(sql`SELECT kind FROM order_auto_log WHERE store_id = ${r.store_id} AND supplier_id = ${r.supplier_id} AND day = ${today}::date AND person = ''`)).map(x => x.kind as string));
      // a held basket with no automatic send must not sit forever: on its day the reminder goes even where none is set (3 pm)
      const remind = dueAt(now, r.remind_at ?? (r.auto_on && r.auto_at ? null : HELD_REMIND), r.remind_at ? setAt : null) && !done.has("remind"), send = !!r.auto_on && dueAt(now, r.auto_at, setAt) && !done.has("send");
      if (!remind && !send) continue;
      if (!sheets.has(r.store_id)) sheets.set(r.store_id, await orderingSheet(r.store_id));
      const b = sheets.get(r.store_id)!.suppliers.find(x => x.supplierId === r.supplier_id);
      const lines = (b?.items ?? []).filter((i: any) => i.basket).map((i: any) => ({ productId: i.productId as string, name: i.name as string, qty: i.basket.qty as number, last: (i.basket.standing ? null : i.prevQty) as number | null })); // an untouched standing amount is never "unusual"
      if (!b || !lines.length) continue;
      const name = b.shortName || b.supplierName;
      if (remind && await claim(r.store_id, r.supplier_id, today, "remind"))
        for (const p of await people(r.store_id, false)) {
          const must = !!b.heldDay && !(b.autoOn && b.canAuto);
          await say(d, p, r.store_id, must ? "order_must_send" : "order_remind", must, must ? mustSendText(name, b.heldDay!) : remindText(name, b.autoOn && b.canAuto ? b.autoAt : null, lines), `remind:${r.store_id}:${r.supplier_id}`);
        }
      if (send && await claim(r.store_id, r.supplier_id, today, "send")) await autoSend(d, r.store_id, b, lines, name, today);
    } catch (e) { console.error("order auto:", r.store_id, r.supplier_id, e); }
  }
  await results(d, today);
}

/** The basket goes out exactly as a sender's send would: the same functions the send routes call. */
async function autoSend(d: AutoDeps, storeId: string, b: { supplierId: string; orderMethod: string | null; canAuto: boolean; noCancel: boolean; nextOnly: boolean; heldDay: string | null }, lines: Array<BasketLine & { productId: string }>, name: string, today: string) {
  // a person sent this supplier's order this very minute: theirs stands (their send also refuses for two minutes after ours — routes "left")
  if ((await rows(sql`SELECT 1 FROM purchase_orders WHERE store_id = ${storeId} AND supplier_id = ${b.supplierId} AND created_at > now() - interval '2 minutes' LIMIT 1`)).length) return;
  if (!b.canAuto) return tell(d, storeId, b.supplierId, today, byHandText(name));
  if (autoAction({ noCancel: b.noCancel, lines }) === "hold") return tell(d, storeId, b.supplierId, today, holdText(name, lines));
  const input = lines.map(l => ({ productId: l.productId, qty: l.qty, stock: null }));
  const on = b.nextOnly ? null : b.heldDay; // a held basket's order is for its delivery day; a next-delivery-only supplier is never asked for a day
  try {
    const r = b.orderMethod === "sms" ? await sendOrderSms(storeId, b.supplierId, input, null, null, d.orderSms, on)
      : b.orderMethod === "email" ? await sendOrder(storeId, b.supplierId, input, null, null, d.orderMail, on)
      : await queueRobotOrder(storeId, b.supplierId, input, null, null, false, on);
    await db.execute(sql`UPDATE purchase_orders SET auto = true, auto_note = ${farText(lines) || null} WHERE id = ${r.id}`);
    await basketSent(storeId, b.supplierId, r.id, input, null);
  } catch (e: any) { await tell(d, storeId, b.supplierId, today, resultText(name, "stopped", String(e?.message ?? e), null)); } // no order was made: the basket is untouched
}

/** What became of an automatic order — told once: placed, stopped with its reason, or still waiting for the ordering computer. */
async function results(d: AutoDeps, today: string) {
  const os = await rows(sql`
    SELECT o.id, o.store_id, o.supplier_id, o.status, o.error, o.auto_note, coalesce(nullif(s.short_name, ''), s.name) AS name,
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
    await tell(d, o.store_id, o.supplier_id, today, resultText(o.name, kind, o.error, o.auto_note), kind !== "placed").catch(e => console.error("order auto result:", e));
  }
}

/** A person's send right after ours would be a second order: true for two minutes after an automatic send of this supplier's basket. */
export const autoJustSent = async (storeId: string, supplierId: string) =>
  (await rows(sql`SELECT 1 FROM order_auto_log WHERE store_id = ${storeId} AND supplier_id = ${supplierId} AND kind = 'send' AND person = '' AND at > now() - interval '2 minutes' LIMIT 1`).catch(() => [])).length > 0;
