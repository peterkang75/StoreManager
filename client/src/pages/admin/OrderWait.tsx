import { useEffect, useState } from "react";
import { AlertTriangle, CalendarDays, Check, FileText } from "lucide-react";
import { dayLabel } from "@shared/orderText";
import type { SentOrder } from "./Ordering";

/**
 * After "Confirm order" on a supplier whose site Crew orders from: the person stays here until the order is really placed.
 * Three faces of one full screen, chosen from the order's real status (never a timer):
 *   waiting  — an order sheet travels from our store to the supplier; no close, no back
 *   success  — "Order complete" and one Done
 *   problem  — the order stopped: a reason staff can fix here (so far: the delivery day) or the plain message with Try again / Cancel
 * It only draws; Ordering.tsx owns the calls. If the person leaves anyway, the red "Action needed" band and the alerts are the safety net.
 * shortcut: English only (the phone order screen is English), add to the ko/en tables if this is ever shown in Korean.
 */

/**
 * Why an order stopped, as the ordering computer reports it (order-robot room, docs/rooms/order-robot.md). Absent on older orders: the plain message is shown.
 * who: staff = the person can fix it here and send again · retry = just try again · owner/dev = the owner has been told, staff can only cancel.
 * Built here so far: delivery_day. The other staff fixes (qty_changed, note_refused, not_found) fall back to the plain message until built.
 */
export type OrderStop = {
  reason: string; who?: "staff" | "owner" | "retry" | "dev"; ordered?: "no" | "unclear"; said?: string;
  items?: { code: string; asked: number; site: number; said?: string }[];
  day?: { asked?: string | null; offered?: string[]; site?: string | null };
  note?: { limit?: number; kept?: string }; min?: { minimum: number; total: number };
};

/** Names of the lines a placed order went without (the ordering computer's "Out of stock, not in the cart: Name (CODE), …"); null when it says nothing of the kind. */
export function leftOut(message: string | null | undefined): string | null {
  const m = message?.match(/Out of stock, not in the cart: ([^;]+)/);
  return m ? m[1].replace(/ \([^)]*\)/g, "").trim() : null;
}

export const LONG_WAIT_MS = 3 * 60_000; // past this, or with the ordering computer silent, the person is offered a way out

const FONT = "'Airbnb Cereal VF', Circular, -apple-system, system-ui, Roboto, 'Helvetica Neue', sans-serif";
const BTN = "flex min-h-[52px] w-full items-center justify-center rounded-full px-4 text-[16px] font-semibold disabled:opacity-40";
const RED = `${BTN} bg-[#ef4444] text-white`, QUIET = `${BTN} bg-[#f2f2f2] text-[#222222]`;
const money = (n: number) => `$${n.toFixed(2)}`;

/** What the sheet said the order would cost: staff amount × the sheet's price, line by line; null when a line is not on the sheet or has no price. */
export function sheetEstimate(lines: { productId?: string; fill?: number | null; flags: string[] }[], priceOf: (id: string) => number | null | undefined): number | null {
  let sum = 0;
  for (const l of lines.filter(x => !x.flags.includes("extra"))) {
    const p = l.productId ? priceOf(l.productId) : null;
    if (p == null || l.fill == null) return null;
    sum += p * l.fill;
  }
  return sum;
}

export type WaitFace = "waiting" | "success" | "problem";
/** Which face an order shows. Cancelled orders have no face — the screen closes. */
export function waitFace(o: Pick<SentOrder, "status" | "error"> | undefined): WaitFace | null {
  if (!o) return "waiting";
  if (o.status === "sent") return "success";
  if (["cancelled", "cancelling", "clearing"].includes(o.status)) return null;
  if (["queued", "working", "sending"].includes(o.status) || (o.status === "placing" && !o.error)) return "waiting";
  return "problem";
}

export function OrderWait({ order: o, nextOnly, priceOf, nameOf, storeName, supplierName, online, isAdmin, busy, onDone, onLeave, onRetry, onCancel }: {
  order: (SentOrder & { stop?: OrderStop | null }) | undefined; /** the supplier's day cannot be chosen: a day mismatch is the plain reason, never "Pick another day" */ nextOnly?: boolean; /** the sheet's price and name for a product */ priceOf: (id: string) => number | null | undefined; nameOf: (id: string) => string | undefined; storeName: string; supplierName: string; online: boolean; isAdmin: boolean; busy: boolean;
  onDone: () => void; onLeave: () => void; /** a day = send again for that day, null = send again with no day, nothing = unchanged */ onRetry: (deliverOn?: string | null) => void; onCancel: () => void;
}) {
  const face = waitFace(o);
  const [now, setNow] = useState(Date.now());
  const [since] = useState(Date.now); // an order that never shows up in the list still gets the way out
  useEffect(() => { const id = setInterval(() => setNow(Date.now()), 5000); return () => clearInterval(id); }, []);
  const dayStop = o?.stop?.reason === "delivery_day" ? o.stop.day ?? {} : null;
  const [day, setDay] = useState<string | null | undefined>(undefined); // undefined = nothing picked yet, null = "No particular day"
  if (!face) return null;

  // What the person saw on the sheet, not the supplier's cart: one line reads "2 × Salmon", several read "N items" (lines, as the sheet counts them).
  const own = o ? o.lines.filter(l => !l.flags.includes("extra")) : [];
  const items = !o ? null : own.length === 1 ? `${own[0].fill ?? own[0].ordered} × ${(own[0].productId && nameOf(own[0].productId)) || own[0].nick || own[0].name}` : `${own.length} items`;
  // Crew's own estimate (the sheet's figure). The supplier's cart figure is never shown while waiting: by-weight items carry a nominal site price.
  const est = o ? sheetEstimate(own, priceOf) ?? o.crewEstimate ?? null : null;
  // The supplier's figure is the total unless a line is invoiced by weight — their cart figure is nominal then (same rule as orderAmount in Ordering.tsx).
  const exact = o?.supplierTotal != null && !o.byWeight;
  const total = est;
  const shell = (children: React.ReactNode) => (
    <div className="fixed inset-0 z-50 overflow-y-auto bg-white text-[#222222]" style={{ fontFamily: FONT }} role="dialog" aria-modal="true" data-testid={`order-wait-${face}`}>
      <div className="mx-auto flex min-h-full max-w-md flex-col px-6 pb-8 pt-12">{children}</div>
    </div>
  );

  if (face === "success") {
    const rows = [
      ["Delivery", o!.supplierDelivery || (o!.deliverOn ? dayLabel(o!.deliverOn) : null)], ["Items", items],
      exact ? ["Total", money(o!.supplierTotal!)] : ["Estimated total", est != null ? `≈ ${money(est)}` : null], ["Order no.", o!.supplierOrderNo],
    ].filter((r): r is [string, string] => !!r[1]);
    return shell(<>
      <span className="flex h-[72px] w-[72px] items-center justify-center rounded-full bg-[#EAF3DE]"><Check className="h-9 w-9 text-[#27500A]" strokeWidth={2.5} /></span>
      <h1 className="mt-6 text-[28px] font-bold leading-tight tracking-tight">Order complete</h1>
      <p className="mt-1 text-[16px] text-[#6a6a6a]">{supplierName} has your order.</p>
      {/* sold-out lines are left out and the rest goes through (owner, 2026-12-04): still complete, but said where it cannot be missed */}
      {o!.error && (
        <p className="mt-5 flex gap-2.5 rounded-2xl bg-[#FAEEDA] px-4 py-3.5 text-[15px] leading-snug text-[#633806]" role="alert" data-testid="text-wait-left-out">
          <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0" />
          <span>{leftOut(o!.error) ? <><b className="font-semibold">Not included — out of stock:</b> {leftOut(o!.error)}</> : o!.error}</span>
        </p>
      )}
      {rows.length > 0 && (
        <div className="mt-6 divide-y divide-[#e4e4e4] rounded-[20px] bg-[#f7f7f7] px-5">
          {rows.map(([k, v]) => <p key={k} className="flex justify-between gap-4 py-3.5 text-[16px]"><span className="text-[#6a6a6a]">{k}</span><b className="min-w-0 truncate font-semibold">{v}</b></p>)}
        </div>
      )}
      {!exact && o!.supplierTotal != null && <p className="mt-3 px-1 text-[14px] leading-snug text-[#6a6a6a]" data-testid="text-wait-site-total">Supplier's site shows {money(o!.supplierTotal)} — the final price is on the invoice.</p>}
      <div className="mt-auto pt-8"><button type="button" className={RED} onClick={onDone} data-testid="button-wait-done">Done</button></div>
    </>);
  }

  if (face === "problem") {
    const o1 = o!;
    const notPlaced = o1.status === "failed" || o1.status === "in_cart"; // nothing was ordered: it can be sent again or cancelled here
    const text = (o1.status === "cancel_failed" ? o1.robotNote : o1.error) ?? "";
    const who = o1.stop?.who;
    const ownersJob = who === "owner" || who === "dev"; // nothing staff can do here but cancel
    if (notPlaced && dayStop && !nextOnly) return shell(<>
      <span className="flex h-[72px] w-[72px] items-center justify-center rounded-full bg-[#FAEEDA]"><CalendarDays className="h-8 w-8 text-[#633806]" /></span>
      <h1 className="mt-6 text-[28px] font-bold leading-tight tracking-tight">Pick another day</h1>
      <p className="mt-4 text-[17px] leading-snug">{supplierName} cannot deliver{dayStop.asked ? <> on <b>{dayLabel(dayStop.asked)}</b></> : " on that day"}. Choose one of these and we will send it again.</p>
      <div className="mt-4 flex flex-wrap gap-2">
        {[...(dayStop.offered ?? []), null].map(d => <button key={d ?? "any"} type="button" aria-pressed={d === day} onClick={() => setDay(d)} data-testid={`chip-wait-day-${d ?? "any"}`}
          className={`h-12 rounded-full px-5 text-[15px] font-semibold ${d === day ? "bg-[#222222] text-white" : "border border-[#dddddd] bg-white"}`}>{d ? dayLabel(d) : "No particular day"}</button>)}
      </div>
      <p className="mt-4 text-[14px] text-[#6a6a6a]">Nothing has been ordered yet.</p>
      <div className="mt-auto flex flex-col gap-2.5 pt-8">
        <button type="button" className={RED} disabled={busy || day === undefined} onClick={() => day !== undefined && onRetry(day)} data-testid="button-wait-send-again">Send again</button>
        <button type="button" className={QUIET} disabled={busy} onClick={onCancel} data-testid="button-wait-cancel">Cancel this order</button>
      </div>
    </>);
    return shell(<>
      <span className="flex h-[72px] w-[72px] items-center justify-center rounded-full bg-[#FBE9E7]"><AlertTriangle className="h-8 w-8 text-[#c13515]" /></span>
      <h1 className="mt-6 text-[28px] font-bold leading-tight tracking-tight">{notPlaced ? "This order did not go through" : "We could not confirm this order"}</h1>
      {text && <p className="mt-4 rounded-2xl bg-[#f7f7f7] px-4 py-3 text-[15px] leading-snug" data-testid="text-wait-problem">{text}</p>}
      <p className="mt-4 text-[15px] font-semibold">{notPlaced ? "Nothing has been ordered yet." : "Do not send this order again."}</p>
      <p className="mt-1 text-[14px] text-[#6a6a6a]">{isAdmin || who === "retry" ? "It stays in the red band on the Order screen until it is sorted." : "The owner has been told. It stays in the red band on the Order screen until it is sorted."}</p>
      <div className="mt-auto flex flex-col gap-2.5 pt-8">
        {notPlaced ? <>
          {(isAdmin || !ownersJob) && <button type="button" className={RED} disabled={busy} onClick={() => onRetry()} data-testid="button-wait-retry">Try again</button>}
          <button type="button" className={QUIET} disabled={busy} onClick={onCancel} data-testid="button-wait-cancel">Cancel this order</button>
        </> : <button type="button" className={QUIET} onClick={onLeave} data-testid="button-wait-leave">Close</button>}
      </div>
    </>);
  }

  // waiting — the sheet's place follows the real status; between changes it only breathes
  const stage = o?.status === "placing" ? 2 : 1;
  const at = !o ? 6 : o.status === "queued" || o.status === "sending" ? 22 : o.status === "working" ? 52 : 82;
  const long = !online || now - (o ? Date.parse(o.createdAt) : since) > LONG_WAIT_MS;
  const steps = ["Order received", "Adding your items", "Confirming with the supplier"];
  return shell(<>
    <style>{`@keyframes ow-bob{0%,100%{transform:translate(-50%,0)}50%{transform:translate(-50%,-5px)}}@keyframes ow-pulse{0%,100%{box-shadow:0 0 0 0 rgba(239,68,68,.35)}50%{box-shadow:0 0 0 7px rgba(239,68,68,0)}}
.ow-sheet{animation:ow-bob 2.4s ease-in-out infinite;transition:left 1.4s cubic-bezier(.4,0,.2,1)}.ow-fill{transition:width 1.4s cubic-bezier(.4,0,.2,1)}.ow-dot{animation:ow-pulse 1.8s ease-out infinite}
@media (prefers-reduced-motion:reduce){.ow-sheet,.ow-dot{animation:none}.ow-sheet,.ow-fill{transition:none}}`}</style>
    <h1 className="text-[28px] font-bold leading-tight tracking-tight">Placing your order</h1>
    <p className="mt-1 text-[16px] text-[#6a6a6a]">{[supplierName, items, total != null ? `≈ ${money(total)}` : null].filter(Boolean).join(" · ")}</p>

    <div className="mt-10" aria-hidden="true">
      <div className="relative h-[72px]">
        <span className="ow-sheet absolute top-0 flex h-14 w-14 items-center justify-center rounded-2xl bg-white" style={{ left: `${at}%`, transform: "translate(-50%,0)", boxShadow: "rgba(0,0,0,0.02) 0px 0px 0px 1px, rgba(0,0,0,0.04) 0px 2px 6px, rgba(0,0,0,0.1) 0px 4px 8px" }}>
          <FileText className="h-6 w-6 text-[#ef4444]" />
        </span>
        <span className="absolute bottom-0 left-0 right-0 h-1 rounded-full bg-[#ebebeb]" />
        <span className="ow-fill absolute bottom-0 left-0 h-1 rounded-full bg-[#ef4444]" style={{ width: `${at}%` }} />
        <span className="absolute -bottom-1.5 left-0 h-4 w-4 rounded-full bg-[#ef4444]" />
        <span className="absolute -bottom-1.5 right-0 h-4 w-4 rounded-full border-[3px] border-[#d0d0d0] bg-white" />
      </div>
      <p className="mt-4 flex justify-between gap-4 text-[13px] text-[#6a6a6a]"><span className="min-w-0 truncate">{storeName}</span><span className="min-w-0 truncate">{supplierName}</span></p>
    </div>

    <p className="mt-6 text-center text-[17px] font-bold leading-snug" role="status" data-testid="text-wait-dont-close">Don't close this window.<br />Your order is still being placed.</p>

    <ul className="mt-7 space-y-4">
      {steps.map((s, i) => (
        <li key={s} className={`flex items-center gap-3 text-[16px] ${i === stage ? "font-semibold" : i < stage ? "text-[#6a6a6a]" : "text-[#b0b0b0]"}`} data-testid={`step-wait-${i}`} data-state={i < stage ? "done" : i === stage ? "current" : "next"}>
          <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[#f2f2f2]">
            {i < stage ? <Check className="h-3.5 w-3.5 text-[#6a6a6a]" strokeWidth={3} /> : i === stage ? <span className="ow-dot h-2.5 w-2.5 rounded-full bg-[#ef4444]" /> : null}
          </span>{s}
        </li>
      ))}
    </ul>

    <div className="mt-auto pt-8">
      <p className="rounded-2xl bg-[#f7f7f7] px-4 py-3.5 text-[15px] leading-snug" data-testid="text-wait-note">
        {long ? "This is taking longer than usual. Your order is not placed yet." : "This takes about a minute. We will show you when the order is confirmed."}
      </p>
      {long && <button type="button" className={`${QUIET} mt-2.5`} onClick={onLeave} data-testid="button-wait-leave">Leave — I'll check the red band later</button>}
    </div>
  </>);
}
