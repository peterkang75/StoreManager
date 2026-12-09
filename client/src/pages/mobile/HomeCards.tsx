// Staff Portal Home: "My hours today" and "Orders to send today", in the phone order screen's look.
// Hours are entered in the card itself (no drawer). What is saved goes through the same two portal routes as before.
import { useRef, useState } from "react";
import { useQueries, useQuery } from "@tanstack/react-query";
import { ChevronRight, Loader2, Minus, Plus } from "lucide-react";
import { useToast } from "@/hooks/use-toast";
import { CARD_SHADOW, SupplierMark, everyDaySupplier, shown, type SentOrder, type Sheet } from "@/pages/admin/Ordering";
import type { Store } from "@shared/schema";

type Shift = { id: string; storeId: string; startTime: string; endTime: string; date: string };
type Ts = { id: string; actualStartTime: string; actualEndTime: string; status: string; adjustmentReason: string | null };
export type ShiftItem = { shift: Shift; storeName: string; timesheet: Ts | null };
export type ExtraItem = { timesheet: Ts; storeName: string };
type Person = { id: string; name: string };

const toMin = (t: string) => { const [h, m] = t.split(":").map(Number); return h * 60 + m; };
const toTime = (n: number) => `${String(Math.floor(n / 60)).padStart(2, "0")}:${String(n % 60).padStart(2, "0")}`;
const clamp = (n: number) => Math.min(23 * 60 + 45, Math.max(0, n));
export const dur = (mins: number) => [Math.floor(mins / 60) ? `${Math.floor(mins / 60)} h` : "", mins % 60 ? `${mins % 60} min` : ""].filter(Boolean).join(" ") || "0 min";
export const MIN_REASON = 10; // a changed shift is explained in the person's own words

const card = "rounded-[20px] bg-white px-4 py-4";
const field = "w-full rounded-xl border border-[#c1c1c1] bg-white px-3.5 text-[16px] text-[#222222] outline-none focus:border-[#222222]";
// "Submitted", not "Pending": that is the word staff understand (owner, 2026-12-04). Managers still see Pending on the computer.
const BADGE: Record<string, [string, string, string]> = {
  NONE: ["Not submitted", "#FAEEDA", "#633806"], PENDING: ["Submitted", "#FAEEDA", "#633806"],
  APPROVED: ["Approved", "#EAF3DE", "#27500A"], REJECTED: ["Rejected", "#FBE9E7", "#c13515"],
};
export function Badge({ kind, label }: { kind: string; label?: string }) {
  const [text, bg, fg] = BADGE[kind] ?? BADGE.PENDING;
  return <span className="shrink-0 rounded-full px-2.5 py-1 text-[12px] font-semibold" style={{ background: bg, color: fg }} data-testid={`badge-${kind.toLowerCase()}`}>{label ?? text}</span>;
}

/** POST once: a slow second tap does nothing, and the button stays busy until the screen has the saved record. */
function usePost(url: string, onDone: () => Promise<unknown> | void) {
  const { toast } = useToast();
  const busy = useRef(false);
  const [pending, setPending] = useState(false);
  const post = async (body: Record<string, unknown>) => {
    if (busy.current) return;
    busy.current = true; setPending(true);
    try {
      const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, credentials: "include", body: JSON.stringify(body) });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d.error ?? "Failed");
      toast({ title: "Submitted", description: "Your hours are waiting for approval." });
      await onDone();
    } catch (e: any) { toast({ title: "Not submitted", description: e?.message, variant: "destructive" }); }
    finally { busy.current = false; setPending(false); }
  };
  return { pending, post };
}

/** One time with − / + in 15-minute steps; tapping the time types it (kept on the 15-minute grid, like the old picker). */
export function TimeStep({ label, value, was, onChange, testId }: { label: string; value: string; was?: string; onChange: (v: string) => void; testId: string }) {
  const changed = was != null && value !== was;
  const btn = "flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-[#dddddd] bg-white text-[#222222] transition-transform active:scale-95 motion-reduce:transition-none";
  return (
    <div className="flex items-center gap-2 py-2.5">
      <span className="flex-1 text-[15px] text-[#6a6a6a]">{label}</span>
      <button type="button" className={btn} aria-label={`${label} 15 minutes earlier`} onClick={() => onChange(toTime(clamp(toMin(value) - 15)))} data-testid={`${testId}-minus`}><Minus className="h-4 w-4" /></button>
      {/* the time is our own 24-hour text; the phone's time picker sits unseen on top of it (shown as is, it reads "10:00 am" and does not fit) */}
      <span className="relative flex w-[84px] flex-col items-center rounded-lg focus-within:ring-2 focus-within:ring-[#222222]">
        <span className={`text-[22px] font-bold tabular-nums leading-tight ${changed ? "text-[#c13515]" : "text-[#222222]"}`}>{value}</span>
        {changed && <span className="text-[12px] text-[#6a6a6a]">was {was}</span>}
        <input type="time" step={900} value={value} aria-label={label} data-testid={testId} className="absolute inset-0 h-full w-full opacity-0"
          onClick={e => { try { e.currentTarget.showPicker?.(); } catch {} }}
          onChange={e => { if (e.target.value) onChange(toTime(clamp(Math.round(toMin(e.target.value) / 15) * 15))); }} />
      </span>
      <button type="button" className={btn} aria-label={`${label} 15 minutes later`} onClick={() => onChange(toTime(clamp(toMin(value) + 15)))} data-testid={`${testId}-plus`}><Plus className="h-4 w-4" /></button>
    </div>
  );
}

function SubmitButton({ mins, can, pending, onClick, testId }: { mins: number; can: boolean; pending: boolean; onClick: () => void; testId: string }) {
  return (
    <button type="button" disabled={!can || pending} onClick={onClick} data-testid={testId}
      className="mt-3 flex h-[52px] w-full items-center justify-center gap-2 rounded-xl bg-[#ef4444] text-[17px] font-semibold text-white transition-transform active:scale-[0.98] disabled:bg-[#f2f2f2] disabled:text-[#b0b0b0] motion-reduce:transition-none">
      {pending && <Loader2 className="h-5 w-5 animate-spin" />}{mins > 0 ? `Submit ${dur(mins)}` : "Submit"}
    </button>
  );
}

/** What was submitted: times, total, where it stands. Nothing to edit here — a manager changes a submitted record. */
function Submitted({ storeName, ts, rostered, extra }: { storeName: string; ts: Ts; rostered?: string; extra?: boolean }) {
  return (
    <div className={card} style={{ boxShadow: CARD_SHADOW }} data-testid={`card-hours-${ts.id}`}>
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-[17px] font-semibold leading-snug">{storeName}</p>
          <p className="text-[13px] text-[#6a6a6a]">{extra ? "Not on the roster" : rostered ? `Rostered ${rostered}` : ""}</p>
        </div>
        <Badge kind={ts.status} />
      </div>
      <p className="mt-2 text-[22px] font-bold tabular-nums leading-tight" data-testid="text-shift-time">{ts.actualStartTime} – {ts.actualEndTime}</p>
      <p className="text-[13px] text-[#6a6a6a]">{dur(toMin(ts.actualEndTime) - toMin(ts.actualStartTime))}</p>
      {ts.adjustmentReason && <p className="mt-2 inline-block rounded-2xl bg-[#f7f7f7] px-3 py-1.5 text-[14px]">{ts.adjustmentReason}</p>}
    </div>
  );
}

/** A rostered shift: the roster's times are already in; submit as is, or change them and say why. */
function RosteredCard({ item, employeeId, managers, onDone }: { item: ShiftItem; employeeId: string; managers: Person[]; onDone: () => Promise<unknown> }) {
  const { shift } = item;
  const [start, setStart] = useState(shift.startTime);
  const [end, setEnd] = useState(shift.endTime);
  const [reason, setReason] = useState("");
  const [approved, setApproved] = useState(false);
  const [by, setBy] = useState("");
  const { pending, post } = usePost("/api/portal/timesheet", onDone);
  const span = `${shift.startTime} – ${shift.endTime}`;
  if (item.timesheet) return <Submitted storeName={item.storeName} ts={item.timesheet} rostered={span} />;

  const worked = toMin(end) - toMin(start), more = worked - (toMin(shift.endTime) - toMin(shift.startTime));
  const changed = start !== shift.startTime || end !== shift.endTime;
  const can = worked > 0 && (!changed || reason.trim().length >= MIN_REASON) && !(more > 0 && approved && !by);
  return (
    <div className={card} style={{ boxShadow: CARD_SHADOW }} data-testid={`card-shift-${shift.storeId}`}>
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-[17px] font-semibold leading-snug">{item.storeName}</p>
          <p className="text-[13px] text-[#6a6a6a]">Rostered {span}</p>
        </div>
        <Badge kind="NONE" />
      </div>
      <div className="mt-1 divide-y divide-black/[0.07]">
        <TimeStep label="Start" value={start} was={shift.startTime} onChange={setStart} testId="input-actual-start" />
        <TimeStep label="Finish" value={end} was={shift.endTime} onChange={setEnd} testId="input-actual-end" />
      </div>
      {worked <= 0 && <p className="text-[13px] text-[#c13515]">Finish must be later than start.</p>}
      {changed && worked > 0 && (
        <div className="mt-1 flex flex-col gap-2.5">
          {more !== 0 && <p className="text-[14px] font-medium text-[#c13515]" data-testid="text-roster-diff">{dur(Math.abs(more))} {more > 0 ? "more" : "less"} than the roster</p>}
          <label className="flex flex-col gap-1.5 text-[13px] text-[#6a6a6a]">What happened? (write it)
            {/* typed, never picked: a reason for paying extra should not be one tap (owner, 2026-12-03) */}
            <textarea rows={2} value={reason} onChange={e => setReason(e.target.value)} className={`${field} resize-none py-2.5 leading-snug`} data-testid="input-adjustment-reason" />
            {reason.trim().length > 0 && reason.trim().length < MIN_REASON && <span className="text-[12px]">A little more — at least {MIN_REASON} letters.</span>}
          </label>
          {more > 0 && (<>
            <label className="flex min-h-[52px] items-center gap-3 rounded-xl bg-[#f2f2f2] px-3.5 text-[15px] font-medium text-[#222222]">
              <input type="checkbox" className="h-5 w-5 accent-[#222222]" checked={approved} onChange={e => setApproved(e.target.checked)} data-testid="check-manager-approved" />
              A manager approved the extra time
            </label>
            {approved && (
              <label className="flex flex-col gap-1.5 text-[13px] text-[#6a6a6a]">Approved by
                <select value={by} onChange={e => setBy(e.target.value)} className={`${field} h-12`} data-testid="select-approved-by">
                  <option value="">Choose…</option>
                  {managers.filter(p => p.id !== employeeId).map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
                </select>
              </label>
            )}
          </>)}
        </div>
      )}
      <SubmitButton mins={worked} can={can} pending={pending} testId="button-submit-timesheet"
        onClick={() => post({ storeId: shift.storeId, employeeId, date: shift.date, actualStartTime: start, actualEndTime: end,
          adjustmentReason: changed ? reason.trim() : null, ...(more > 0 ? { managerApproval: approved ? by : "none" } : {}) })} />
    </div>
  );
}

const WHY = ["Covered for someone", "Busy day", "Catering order", "Other"];
/** Hours with no roster shift behind them. Here the reason is one tap: this is someone helping the shop out. */
function ExtraForm({ stores, homeStoreId, employeeId, today, head, sub, onDone, onCancel }: {
  stores: Person[]; homeStoreId?: string | null; employeeId: string; today: string; head: string; sub: string; onDone: () => Promise<unknown>; onCancel?: () => void }) {
  const now = clamp(Math.floor((new Date().getHours() * 60 + new Date().getMinutes()) / 15) * 15);
  const [storeId, setStoreId] = useState("");
  const [start, setStart] = useState(toTime(clamp(now - 5 * 60))); // most people log this after the work: it ends about now
  const [end, setEnd] = useState(toTime(now));
  const [why, setWhy] = useState("");
  const [memo, setMemo] = useState("");
  const { pending, post } = usePost("/api/portal/unscheduled-timesheet", async () => { await onDone(); onCancel?.(); });
  const store = storeId || (stores.some(s => s.id === homeStoreId) ? homeStoreId! : stores[0]?.id ?? "");
  const worked = toMin(end) - toMin(start);
  const chip = (on: boolean) => `min-h-[44px] rounded-full px-4 text-[14px] font-semibold transition-colors motion-reduce:transition-none ${on ? "bg-[#222222] text-white" : "bg-[#f2f2f2] text-[#6a6a6a]"}`;
  return (
    <div className={card} style={{ boxShadow: CARD_SHADOW }} data-testid="card-extra-hours">
      <div className="flex items-start justify-between gap-2">
        <div><p className="text-[17px] font-semibold leading-snug">{head}</p><p className="text-[13px] text-[#6a6a6a]">{sub}</p></div>
        {onCancel && <button type="button" className="-my-2 py-2 text-[13px] font-semibold text-[#6a6a6a] underline underline-offset-2" onClick={onCancel} data-testid="button-extra-cancel">Cancel</button>}
      </div>
      <p className="mt-3 text-[13px] text-[#6a6a6a]">Store</p>
      <div className="mt-1.5 flex flex-wrap gap-2">
        {stores.map(s => <button key={s.id} type="button" aria-pressed={store === s.id} className={chip(store === s.id)} onClick={() => setStoreId(s.id)} data-testid={`button-extra-store-${s.id}`}>{s.name}</button>)}
      </div>
      <div className="mt-1 divide-y divide-black/[0.07]">
        <TimeStep label="Start" value={start} onChange={setStart} testId="input-extra-start" />
        <TimeStep label="Finish" value={end} onChange={setEnd} testId="input-extra-end" />
      </div>
      {worked <= 0 && <p className="text-[13px] text-[#c13515]">Finish must be later than start.</p>}
      <p className="mt-2 text-[13px] text-[#6a6a6a]">Why did you work today?</p>
      <div className="mt-1.5 flex flex-wrap gap-2">
        {WHY.map(w => <button key={w} type="button" aria-pressed={why === w} className={chip(why === w)} onClick={() => setWhy(w)} data-testid={`button-extra-why-${w.split(" ")[0].toLowerCase()}`}>{w}</button>)}
      </div>
      {why === "Other" && <input value={memo} onChange={e => setMemo(e.target.value)} placeholder="What was it?" className={`${field} mt-2.5 h-12`} data-testid="input-extra-memo" />}
      <SubmitButton mins={worked} can={!!store && worked > 0 && !!why && (why !== "Other" || !!memo.trim())} pending={pending} testId="button-submit-unscheduled"
        onClick={() => post({ storeId: store, employeeId, date: today, actualStartTime: start, actualEndTime: end, adjustmentReason: why === "Other" ? `Other: ${memo.trim()}` : why })} />
    </div>
  );
}

export function MyHours({ employeeId, homeStoreId, today, shifts, extras, loading, onChanged }: {
  employeeId: string; homeStoreId?: string | null; today: string; shifts: ShiftItem[]; extras: ExtraItem[]; loading: boolean; onChanged: () => Promise<unknown> }) {
  const { data: managers = [] } = useQuery<Person[]>({ queryKey: ["/api/portal/managers"], staleTime: 300_000 });
  const { data: stores = [] } = useQuery<Person[]>({ queryKey: ["/api/portal/stores"], staleTime: 60_000 });
  const [adding, setAdding] = useState(false);
  if (loading) return <div className="flex justify-center py-8"><Loader2 className="h-6 w-6 animate-spin text-[#b0b0b0]" /></div>;
  const none = shifts.length === 0 && extras.length === 0;
  const form = (head: string, sub: string, onCancel?: () => void) => <ExtraForm stores={stores} homeStoreId={homeStoreId} employeeId={employeeId} today={today} head={head} sub={sub} onDone={onChanged} onCancel={onCancel} />;
  return (
    <div className="flex flex-col gap-3">
      {shifts.map(item => <RosteredCard key={item.shift.id} item={item} employeeId={employeeId} managers={managers} onDone={onChanged} />)}
      {extras.map(u => <Submitted key={u.timesheet.id} storeName={u.storeName} ts={u.timesheet} extra />)}
      {/* no shift: the form stays folded so nobody pokes at it by accident (owner, 2026-12-04) */}
      {none && !adding ? (
        <div className={card} style={{ boxShadow: CARD_SHADOW }} data-testid="card-no-shift">
          <p className="text-[17px] font-semibold leading-snug">No shift rostered today</p>
          <button type="button" className="mt-3 h-12 w-full rounded-full bg-[#f2f2f2] text-[15px] font-semibold text-[#222222] transition-transform active:scale-[0.98] motion-reduce:transition-none" onClick={() => setAdding(true)} data-testid="button-add-hours-worked">Add hours I worked</button>
        </div>
      ) : none ? form("No shift rostered today", "Worked anyway? Add your hours here.", () => setAdding(false))
        : adding ? form("Other hours", "Hours that are not on today's roster.", () => setAdding(false))
        : <button type="button" className="self-center py-2 text-[14px] font-semibold text-[#222222] underline underline-offset-2" onClick={() => setAdding(true)} data-testid="button-log-unscheduled-secondary">+ Add other hours</button>}
    </div>
  );
}

/** The two shops a person orders for (the other "stores" are companies). */
export const orderStores = (session: { storeId?: string | null; storeIds?: string[] }, stores: Store[]) => {
  const ids = new Set([...(session.storeIds ?? []), ...(session.storeId ? [session.storeId] : [])]);
  return ["Sushi", "Sandwich"].map(n => stores.find(s => s.active && s.name === n && ids.has(s.id))).filter((s): s is Store => !!s);
};

/** Suppliers to order from today (every-day ones, and those whose order day it is), for people who may send orders. Hidden when there are none. */
export function OrdersToday({ session, onOpen }: { session: { storeId?: string | null; storeIds?: string[] }; onOpen: (at: { storeId: string; supplierId: string }) => void }) {
  const { data: all = [] } = useQuery<Store[]>({ queryKey: ["/api/stores"] });
  const mine = orderStores(session, all);
  const sheets = useQueries({ queries: mine.map(s => ({ queryKey: [`/api/ordering/${s.id}`] })) });
  const orders = useQueries({ queries: mine.map((s, i) => ({ queryKey: [`/api/ordering/${s.id}/orders`], enabled: (sheets[i]?.data as Sheet | undefined)?.perms.canOrder !== false })) }); // asked together with the sheet, not after it; the server refuses it to anyone who may not order (orderGate), and nothing shows without canOrder
  const dow = new Date().getDay(), day = new Date().toDateString();
  const rows = mine.flatMap((s, i) => {
    const sheet = sheets[i]?.data as Sheet | undefined;
    if (!sheet?.perms.canOrder) return [];
    return sheet.suppliers.filter(b => b.items.length > 0 && (everyDaySupplier(b) || b.placeDays.includes(dow))).map(b => {
      // sent = an order that went out from Crew today (a failed or waiting one still needs doing)
      const sent = ((orders[i]?.data as SentOrder[] | undefined) ?? []).find(o => o.supplierId === b.supplierId && o.status === "sent" && new Date(o.sentAt ?? o.createdAt).toDateString() === day);
      return { s, b, sentAt: sent ? new Date(sent.sentAt ?? sent.createdAt).toLocaleTimeString("en-AU", { hour: "numeric", minute: "2-digit" }) : null };
    });
  });
  if (!rows.length) return null;
  return (
    <section className="flex flex-col gap-2.5" data-testid="section-orders-today">
      <p className="pl-1 text-[13px] font-semibold text-[#6a6a6a]">Orders to send today</p>
      <div className="divide-y divide-black/[0.07] rounded-[20px] bg-white px-4" style={{ boxShadow: CARD_SHADOW }}>
        {rows.map(({ s, b, sentAt }) => {
          const sub = [mine.length > 1 ? s.name : "", sentAt ? `Sent ${sentAt}` : ""].filter(Boolean).join(" · ");
          return (
            <button key={`${s.id}-${b.supplierId}`} type="button" className="flex w-full items-center gap-3 py-3 text-left" onClick={() => onOpen({ storeId: s.id, supplierId: b.supplierId })} data-testid={`button-order-today-${b.supplierId}`}>
              <SupplierMark id={b.supplierId} name={shown(b)} />
              <span className="min-w-0 flex-1">
                <span className="block text-[16px] font-semibold leading-snug">{shown(b)}</span>
                {sub && <span className="block text-[13px] text-[#6a6a6a]">{sub}</span>}
              </span>
              {sentAt ? <Badge kind="APPROVED" label="Sent" /> : <span className="shrink-0 rounded-full bg-[#ef4444]/10 px-2.5 py-1 text-[12px] font-semibold text-[#ef4444]">To order</span>}
              <ChevronRight className="h-5 w-5 shrink-0 text-[#b0b0b0]" />
            </button>
          );
        })}
      </div>
    </section>
  );
}
