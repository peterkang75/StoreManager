import { unitPriceLabel, type Pack } from "./packSize";
/** Suggested order: enough for the cover period, minus stock on hand, whole units, never negative. */
export function suggestQty(weekly: number | null, coverWeeks: number, stock: number | null): number | null {
  if (weekly == null) return null;
  return Math.max(0, Math.ceil(weekly * coverWeeks - (stock ?? 0) - 1e-9)); // 1e-9: 2.0000001 from float maths is still 2
}

/**
 * Days an order placed today must cover. Delivery days are the days the supplier CAN deliver,
 * not the days we order: the stock on hand lasts until the next delivery after today, and the
 * order then has to last until the next order arrives, the usual gap between orders.
 */
export function coverDays(dow: number, deliveryDays: number[], gapDays = 7) {
  for (let k = 1; k <= 7; k++) if (deliveryDays.includes((dow + k) % 7)) return k + gapDays;
  return gapDays; // no delivery days
}

/**
 * Days an order placed today can ask to be delivered on: the supplier's delivery days in the week ahead
 * (every day when none are set), earliest first. The first one is the day coverDays() already assumes.
 */
export function deliveryChoices(today: string, deliveryDays: number[], ahead = 7): string[] {
  const out: string[] = [];
  for (let k = 1; k <= ahead; k++) { const d = dayShift(today, k); if (!deliveryDays.length || deliveryDays.includes(new Date(`${d}T00:00:00Z`).getUTCDay())) out.push(d); }
  return out;
}

/**
 * A "next delivery only" supplier (the day cannot be chosen): the day an order placed at `now` arrives.
 * Before today's cut-off it is today, after it tomorrow — then the first delivery day from there
 * (every day when none are set). All in Sydney time; cutoff is "HH:MM" (null = midnight: never today).
 */
export function arrivalDay(now: Date, cutoff: string | null, deliveryDays: number[]): string {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: "Australia/Sydney", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
    .formatToParts(now).map(x => [x.type, x.value]));
  const today = `${p.year}-${p.month}-${p.day}`;
  let d = `${p.hour}:${p.minute}` < (cutoff ?? "00:00") ? today : dayShift(today, 1);
  for (let k = 0; k < 7 && deliveryDays.length && !deliveryDays.includes(new Date(`${d}T00:00:00Z`).getUTCDay()); k++) d = dayShift(d, 1);
  return d;
}
/** "03:00" → "3:00 am" */
export const clockLabel = (hm: string) => { const [h, m] = hm.split(":").map(Number); return `${h % 12 || 12}:${String(m).padStart(2, "0")} ${h < 12 ? "am" : "pm"}`; };

export const dayShift = (d: string, n: number) => { const x = new Date(`${d}T00:00:00Z`); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };

/**
 * Upper (order) list or the lower one. Normally: ordered within a month of the supplier's latest
 * order, or put back with "+" in the last month, or typed into just now. Nothing else: a product
 * the owner did not pick is listed like any other (owner, 2026-12-03) and only carries pickNote.
 */
export function onOrderList(it: { lastOrdered: string | null; pinnedOn: string | null },
  o: { supplierLatest: string; today: string; typed: boolean }): boolean {
  return (!!it.lastOrdered && !!o.supplierLatest && it.lastOrdered >= dayShift(o.supplierLatest, -30))
    || (!!it.pinnedOn && it.pinnedOn >= dayShift(o.today, -30))
    || o.typed;
}

type Pk = Pack | null;
/**
 * The notice on a product the owner did not pick: "Owner prefers X from S", plus both prices per
 * 100g / each when the owner's pick is the cheaper one. A notice only; it never stops an order.
 */
export function pickNote(it: { price: number | null; pack: Pk; pickedOther: { name: string; supplier: string; price: number | null; pack: Pk } | null },
  each: string, text: (supplier: string, name: string) => string = (s, n) => `Owner prefers ${n} from ${s}`): string | null {
  const p = it.pickedOther;
  if (!p) return null;
  const per = (price: number | null, pack: Pk) => (price != null && pack && pack.qty > 0 ? price / pack.qty : null);
  const mine = per(it.price, it.pack), theirs = per(p.price, p.pack);
  const cheaper = mine != null && theirs != null && p.pack!.unit === it.pack!.unit && theirs < mine;
  return text(p.supplier, p.name) + (cheaper ? ` · ${unitPriceLabel(p.price, p.pack!, each)} vs ${unitPriceLabel(it.price, it.pack!, each)}` : "");
}

/** Order check screen: "much more than last time" = at least double the last order and 2 or more above it. */
export const muchMore = (qty: number, last: number | null | undefined) => last != null && last > 0 && qty >= last * 2 && qty - last >= 2;

type Priced = { productId: string; groupName: string | null; price: number | null; pack: { qty: number; unit: string } | null };
/** Cheapest other member of the same group, when it is over 5% cheaper per kg / L / each (same kind of size only). */
export function cheaperMate<T extends Priced>(it: Priced, all: T[]): T | null {
  const per = (x: Priced) => (x.price != null && x.pack && x.pack.qty > 0 ? x.price / x.pack.qty : null);
  const mine = per(it);
  if (mine == null || !it.groupName) return null;
  const best = all.filter(m => m.groupName === it.groupName && m.productId !== it.productId && m.pack?.unit === it.pack!.unit && per(m) != null)
    .sort((a, b) => per(a)! - per(b)!)[0];
  return best && per(best)! < mine * 0.95 ? best : null;
}

export type MinOrder = { state: "none" | "under" | "near" | "met"; incl: number; ex: number; exHigh: number; short: number; freightShort: number; noPrice: number; gstUnknown: number };
/**
 * An order against the supplier's minimum. The minimum and the freight line are ex GST, so each
 * line is taken ex GST and summed: amount (the shown price x qty) x exRatio. gstRate (GST on top
 * of ex, 0 or 0.1) gives the incl-GST total people see.
 * Unknowns: exRatio null = the shown amount includes GST of an unknown share (GST-inclusive invoice
 * layouts): ex is between amount/1.1 and amount. gstRate null with exRatio known = ex is exact but
 * the GST on top is not known (counted as none in `incl`).
 * "under" (the order button is blocked) only when it is certain: every line priced and even the
 * high ex-GST figure short. "near" = cannot tell (a line without a price, or an unknown share
 * straddling the minimum).
 */
export function minOrderCheck(lines: { amount: number | null; exRatio: number | null; gstRate: number | null }[], min: number | null, freightBelow: number | null = null): MinOrder {
  let low = 0, high = 0, incl = 0, noPrice = 0, gstUnknown = 0;
  for (const l of lines) {
    if (l.amount == null) { noPrice++; continue; }
    if (l.exRatio == null) { gstUnknown++; low += l.amount / 1.1; high += l.amount; incl += l.amount; continue; }
    const ex = l.amount * l.exRatio;
    if (l.gstRate == null) gstUnknown++;
    low += ex; high += ex; incl += ex * (1 + (l.gstRate ?? 0));
  }
  const r2 = (n: number) => Math.round(n * 100) / 100;
  low = r2(low); high = r2(high);
  const state = !min || !lines.length ? "none" : low >= min ? "met" : high < min && !noPrice ? "under" : "near";
  return { state, incl: r2(incl), ex: low, exHigh: high, short: min ? r2(Math.max(0, min - low)) : 0, freightShort: freightBelow ? r2(Math.max(0, freightBelow - low)) : 0, noPrice, gstUnknown };
}
