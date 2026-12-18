// Shared basket, stage 2: the reminder to check and the automatic send — the rules, with no database in them
// (server/orderAuto.ts runs them every minute; shared/orderAuto.check.ts tries them offline).
import { clockLabel, dayShift, muchMore } from "./orderQty";
import { dayLabel } from "./orderText";

/** The Sydney day and time of day of an instant: { day: "2026-12-07", hm: "19:59" }. */
export function sydney(now: Date) {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: "Australia/Sydney", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
    .formatToParts(now).map(x => [x.type, x.value]));
  return { day: `${p.year}-${p.month}-${p.day}`, hm: `${p.hour}:${p.minute}` };
}
const mins = (hm: string) => Number(hm.slice(0, 2)) * 60 + Number(hm.slice(3));

/**
 * Is a daily time ("HH:MM", Sydney) due now? At or after it today and at most `late` minutes after — so a
 * restart at 7:59 pm still does the 8:00 pm job on its first look, and a server that was down all evening
 * does not send in the small hours. A time set (or switched on) after it has passed waits for tomorrow.
 * Once-only is not decided here: the caller claims the day in order_auto_log.
 */
export function dueAt(now: Date, hm: string | null | undefined, setAt: Date | null, late = 180): boolean {
  if (!hm) return false;
  const n = sydney(now), d = mins(n.hm) - mins(hm);
  if (d < 0 || d > late) return false;
  if (!setAt) return true;
  const s = sydney(setAt);
  return `${s.day} ${s.hm}` < `${n.day} ${hm}`;
}

// ── Stage 4: a basket for a later delivery day ─────────────────────────────
/**
 * The day Crew sends a basket held for delivery day `day`: the last ordering day before it. A next-delivery-only
 * supplier: the day before (the evening before, inside its cut-off). Otherwise the supplier's last ordering
 * day before it, or the day before when no ordering days are set. From that day the held basket IS the basket.
 */
export function sendDayFor(day: string, o: { nextOnly: boolean; placeDays: number[] }): string {
  let d = dayShift(day, -1);
  if (!o.nextOnly && o.placeDays.length) for (let k = 0; k < 7 && !o.placeDays.includes(new Date(`${d}T00:00:00Z`).getUTCDay()); k++) d = dayShift(d, -1);
  return d;
}
/** A held basket whose supplier has no automatic send: a person must send it on its day. */
export const mustSendText = (supplier: string, day: string) => `[Order] ${supplier} basket for ${dayLabel(day)} must be sent today. Check it and send it on the Order screen.`;

export type BasketLine = { name: string; qty: number; last: number | null };
/** The amber rows: far above the last order (the order sheet's own rule). */
export const farAbove = (lines: BasketLine[]) => lines.filter(l => muchMore(l.qty, l.last));
export const farText = (lines: BasketLine[]) => farAbove(lines).map(l => `${l.name} ${l.qty} (last order ${l.last})`).join(", ");

/** At the send time: a supplier whose placed orders cannot be cancelled is held while an amber row is in the basket; every other one goes. */
export const autoAction = (o: { noCancel: boolean; lines: BasketLine[] }): "send" | "hold" => (o.noCancel && farAbove(o.lines).length ? "hold" : "send");

// The texts to staff: short, plain English, no "robot".
export const remindText = (supplier: string, autoAt: string | null, lines: BasketLine[]) =>
  `[Order] ${supplier} basket is ready to check.${autoAt ? ` Sends at ${clockLabel(autoAt)}.` : ""}${farAbove(lines).length ? ` Check: ${farText(lines)}.` : ""}`;
export const holdText = (supplier: string, lines: BasketLine[]) =>
  `[Order] ${supplier} order was NOT sent: ${farText(lines)} is far above the last order. Check it and send it on the Order screen.`;
// ── The standing order switched off for a while ───────────────────────────
/**
 * Switched back on: does the current delivery's basket get its standing amounts now? Not after an order has gone today, not after
 * tonight's send time, and — where that day was already filled before the switch — only if the switch itself took the lines out.
 */
export const resumeFills = (o: { claimed: boolean; removedDay: string | null; day: string; orderToday: boolean; hm: string; autoAt: string | null }) =>
  !o.orderToday && !(o.autoAt && o.hm >= o.autoAt) && (!o.claimed || o.removedDay === o.day);
// While the standing order is switched off no notice says so (owner, 2026-12-14: "껐을때는 껐다고 메세지를 보낼 필요 없어") — the Order screen shows it.
// ── One delivery day's standing order skipped ──────────────────────────────
const leftText = (left: number, autoAt: string | null) => `${left} item${left === 1 ? "" : "s"} added by hand will still go${autoAt ? ` at ${clockLabel(autoAt)}` : ""}`;
/** Told to the store's order people when someone skips a day (left = lines people put in, which stay and still go). */
export const skippedText = (supplier: string, day: string, who: string | null, left: number, autoAt: string | null) =>
  `${supplier}: ${who ?? "Someone"} skipped the ${dayLabel(day)} delivery. ${left ? `The standing order is left out, but ${leftText(left, autoAt)}.` : "Nothing will be ordered for that day."} You can undo it on the Order screen.`;
export const unskippedText = (supplier: string, day: string, who: string | null) => `${supplier}: ${who ?? "Someone"} put the ${dayLabel(day)} delivery back. The standing order goes as usual.`;
/** The daily reminder on a skipped day. `usual` = the ordinary reminder when people have put items in. */
export const skipRemindText = (supplier: string, day: string, usual: string | null) =>
  usual ? `${usual} The standing order is skipped for ${dayLabel(day)}: only what people added will go.`
    : `${supplier}: the ${dayLabel(day)} delivery is skipped, so nothing will be ordered. Need some after all? Undo the skip or add items on the Order screen.`;
/** What an automatic extra order carries in auto_note, for its result notice: its lines, and the amounts far above the last order if any. */
export const extraNote = (lines: BasketLine[]) => `extra: ${lines.map(l => `${l.qty} x ${l.name}`).join(", ")}${farText(lines) ? ` | ${farText(lines)}` : ""}`;
export const byHandText = (supplier: string) => `[Order] ${supplier} order was NOT sent: this supplier's orders are sent by a person. Check it and send it on the Order screen.`;
export function resultText(supplier: string, kind: "placed" | "stopped" | "waiting", reason: string | null, unusual: string | null) {
  const x = /^extra: (.*?)(?: \| (.*))?$/.exec(unusual ?? ""); // an extra order (extraNote): said as one, with what was in it
  if (kind === "placed" && x) return `[Order] ${supplier}: an extra order was sent automatically (${x[1]}).${x[2] ? ` Unusual amount: ${x[2]}.` : ""}`;
  if (x) unusual = x[2] ?? null;
  if (kind === "placed") return `[Order] ${supplier} order was sent automatically.${unusual ? ` Unusual amount: ${unusual}.` : ""}`;
  if (kind === "waiting") return `[Order] ${supplier} order has NOT gone yet: the ordering computer is offline. It goes when the computer is back.`;
  const why = (reason ?? "it needs a person").replace(/\b(the )?(order )?robot\b/gi, "the ordering computer").replace(/\s+/g, " ").trim().slice(0, 140);
  return `[Order] ${supplier} order did NOT go through: ${why}. Open the Order screen.`;
}
