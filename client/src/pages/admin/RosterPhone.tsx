// The phone layout of the roster page (Rosters.tsx owns the data and every save call; this file only draws).
import { useState } from "react";
import { ChevronLeft, ChevronRight, Copy, Loader2, Pencil, Plus } from "lucide-react";
import { Drawer, DrawerContent, DrawerTitle } from "@/components/ui/drawer";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { useToast } from "@/hooks/use-toast";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { CARD_SHADOW, SupplierMark } from "@/pages/admin/Ordering";
import { TimeStep, dur } from "@/pages/mobile/HomeCards";
import type { Employee, Roster, ShiftPreset, ShiftPresetButton, Store } from "@shared/schema";
import { addDays, addHalfDay, calcHours, isOutsideHours, toMins } from "./Rosters";

export type RosterPhoneProps = {
  onBack?: () => void;
  stores: Store[]; storeId: string; setStoreId: (id: string) => void; store?: Store;
  weekStart: string; weekDates: string[]; today: string; setWeek: (monday: string) => void;
  day: string; setDay: (d: string) => void;
  people: Employee[]; rosterMap: Map<string, Roster>; loading: boolean;
  preset?: ShiftPreset; buttons: ShiftPresetButton[];
  save: (p: { employeeId: string; date: string; startTime: string; endTime: string }, done: () => void) => void;
  remove: (id: string, done: () => void) => void; saving: boolean;
  copy: () => void; copying: boolean;
  hours: number; cost: number; empHours: (id: string) => number; dayHours: (d: string) => number;
  published: boolean; publish: () => void; publishing: boolean; capNote: string;
};

type Quick = { key: string; name: string; start: string; end: string; id?: number; sortOrder?: number };

const FONT = "'Airbnb Cereal VF', Circular, -apple-system, system-ui, Roboto, 'Helvetica Neue', sans-serif";
const card = "rounded-[20px] bg-white px-4 py-4";
const groupTitle = "pl-1 text-[13px] font-semibold text-[#6a6a6a]";
const arrow = "flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[#f2f2f2] text-[#222222] transition-transform active:scale-95 motion-reduce:transition-none";
const chip = (on: boolean) => `min-h-[44px] flex-1 whitespace-nowrap rounded-[14px] px-3 text-[14px] font-semibold ${on ? "bg-[#222222] text-white" : "bg-[#f2f2f2] text-[#6a6a6a]"}`;
const redBtn = "flex h-[52px] w-full items-center justify-center gap-2 rounded-xl bg-[#ef4444] text-[17px] font-semibold text-white transition-transform active:scale-[0.98] disabled:bg-[#f2f2f2] disabled:text-[#b0b0b0] motion-reduce:transition-none";

const date = (ymd: string) => { const [y, m, d] = ymd.split("-").map(Number); return new Date(y, m - 1, d); };
const fmt = (ymd: string, o: Intl.DateTimeFormatOptions) => date(ymd).toLocaleDateString("en-AU", o);
const longDay = (ymd: string) => fmt(ymd, { weekday: "long", day: "numeric", month: "long" });
/** "7 – 13 Dec", "30 Nov – 6 Dec" */
const range = (monday: string) => {
  const end = addDays(monday, 6), sameMonth = monday.slice(0, 7) === end.slice(0, 7);
  return `${fmt(monday, sameMonth ? { day: "numeric" } : { day: "numeric", month: "short" })} – ${fmt(end, { day: "numeric", month: "short" })}`;
};
const hrs = (h: number) => `${+h.toFixed(2)} h`; // tiles and chips: no room for words
const long = (h: number) => dur(Math.round(h * 60)); // "6 h 15 min", as on Home
/** "06:00" → "6", "14:30" → "2:30" — the week chips have no room for more */
const short = (t: string) => { const [h, m] = t.split(":").map(Number); return `${h % 12 || 12}${m ? `:${String(m).padStart(2, "0")}` : ""}`; };
const nameOf = (e: Employee) => e.nickname || `${e.firstName} ${e.lastName ?? ""}`.trim();

/** The quick-time buttons of a store: the three fixed ones (same fallbacks as the computer's cell editor), then the store's own. */
function quicks(preset: ShiftPreset | undefined, buttons: ShiftPresetButton[], open: string, close: string): Quick[] {
  const half = addHalfDay(open, close);
  return [
    { key: "fullDay", name: "Full day", start: preset?.fullDayStart ?? open, end: preset?.fullDayEnd ?? close },
    { key: "openShift", name: "Open", start: preset?.openShiftStart ?? open, end: preset?.openShiftEnd ?? half },
    { key: "closeShift", name: "Close", start: preset?.closeShiftStart ?? half, end: preset?.closeShiftEnd ?? close },
    ...buttons.map(b => ({ key: `b${b.id}`, name: b.name, start: b.startTime, end: b.endTime, id: b.id, sortOrder: b.sortOrder })),
  ];
}

export function RosterPhone(p: RosterPhoneProps) {
  const [mode, setMode] = useState<"day" | "person">("day");
  const [sheet, setSheet] = useState<{ emp?: Employee; date: string } | null>(null); // no emp yet: picking who
  const [editButtons, setEditButtons] = useState(false);
  const [askCopy, setAskCopy] = useState(false);
  const [showIdle, setShowIdle] = useState(false);

  const open = p.store?.openTime ?? "06:00", close = p.store?.closeTime ?? "22:00";
  const qs = quicks(p.preset, p.buttons, open, close);
  const quickName = (r: Roster) => qs.find(q => q.name !== "Full day" && q.start === r.startTime && q.end === r.endTime)?.name;
  const shiftOn = (e: Employee, d: string) => p.rosterMap.get(`${e.id}|${d}`);
  const weekShifts = p.people.reduce((n, e) => n + p.weekDates.filter(d => shiftOn(e, d)).length, 0);
  const dayShifts = p.people.map(e => ({ e, r: shiftOn(e, p.day) })).filter((x): x is { e: Employee; r: Roster } => !!x.r)
    .sort((a, b) => toMins(a.r.startTime) - toMins(b.r.startTime));
  const span = Math.max(1, toMins(close) - toMins(open));
  const pct = (mins: number) => Math.min(100, Math.max(0, (mins / span) * 100));

  if (editButtons && p.store) return <ButtonsEditor store={p.store} list={qs} onBack={() => setEditButtons(false)} />;

  const working = p.people.filter(e => p.weekDates.some(d => shiftOn(e, d)));
  const idle = p.people.filter(e => !working.includes(e));
  const personCard = (e: Employee) => {
    const n = p.weekDates.filter(d => shiftOn(e, d)).length;
    return (
      <div key={e.id} className={card} style={{ boxShadow: CARD_SHADOW }} data-testid={`card-person-${e.id}`}>
        <div className="flex items-center gap-3">
          <SupplierMark id={e.id} name={nameOf(e)} />
          <div className="min-w-0 flex-1">
            <p className="truncate text-[17px] font-semibold leading-snug">{nameOf(e)}</p>
            <p className="text-[14px] text-[#6a6a6a]">{n === 0 ? "No shifts this week" : `${n} shift${n === 1 ? "" : "s"} · ${hrs(p.empHours(e.id))}`}</p>
          </div>
        </div>
        <div className="mt-3 flex gap-1.5">
          {p.weekDates.map(d => {
            const r = shiftOn(e, d);
            return (
              <button key={d} type="button" onClick={() => setSheet({ emp: e, date: d })} data-testid={`chip-${e.id}-${d}`}
                aria-label={`${nameOf(e)}, ${longDay(d)}${r ? `, ${r.startTime} to ${r.endTime}` : ", off"}`}
                className={`min-h-[44px] min-w-0 flex-1 whitespace-nowrap rounded-[10px] text-[11.5px] tracking-tight ${r ? "bg-[#222222] font-semibold text-white" : "bg-[#f2f2f2] text-[#929292]"}`}>
                {r ? `${short(r.startTime)}–${short(r.endTime)}` : fmt(d, { weekday: "short" })}
              </button>
            );
          })}
        </div>
      </div>
    );
  };

  return (
    <div className="flex flex-col gap-6 px-4 pb-8 pt-5 text-[#222222]" style={{ background: "#ffffff", minHeight: "100%", fontFamily: FONT }} data-testid="roster-phone">
      <div>
        {p.onBack && <button type="button" onClick={p.onBack} className="-ml-1 flex items-center py-1 text-[14px] text-[#6a6a6a]" data-testid="button-back-manage"><ChevronLeft className="h-4 w-4" />Manage</button>}
        <h2 className="text-[26px] font-bold leading-tight tracking-[-0.44px]">Roster</h2>
      </div>

      <div className="-mt-2 flex rounded-full bg-[#f2f2f2] p-1" role="tablist">
        {(["day", "person"] as const).map(m => (
          <button key={m} type="button" role="tab" aria-selected={mode === m} onClick={() => setMode(m)} data-testid={`tab-by-${m}`}
            className={`min-h-[40px] flex-1 rounded-full text-[14.5px] font-semibold ${mode === m ? "bg-[#222222] text-white" : "text-[#6a6a6a]"}`}>{m === "day" ? "By day" : "By person"}</button>
        ))}
      </div>

      <div className="rounded-[20px] bg-white px-3 py-3" style={{ boxShadow: CARD_SHADOW }}>
        <div className="flex items-center justify-between gap-2">
          <button type="button" aria-label="Previous week" className={arrow} onClick={() => p.setWeek(addDays(p.weekStart, -7))} data-testid="button-week-prev"><ChevronLeft className="h-5 w-5" /></button>
          <span className="text-[17px] font-semibold" data-testid="text-week">{range(p.weekStart)}</span>
          <button type="button" aria-label="Next week" className={arrow} onClick={() => p.setWeek(addDays(p.weekStart, 7))} data-testid="button-week-next"><ChevronRight className="h-5 w-5" /></button>
        </div>
        {p.stores.length > 1 && (
          <div className="mt-3 flex gap-2">
            {p.stores.map(s => <button key={s.id} type="button" aria-pressed={p.storeId === s.id} className={chip(p.storeId === s.id)} onClick={() => p.setStoreId(s.id)} data-testid={`chip-store-${s.name.toLowerCase()}`}>{s.name}</button>)}
          </div>
        )}
        {mode === "day" && (
          <div className="mt-3 flex gap-1.5">
            {p.weekDates.map(d => {
              const on = d === p.day;
              return (
                <button key={d} type="button" aria-pressed={on} onClick={() => p.setDay(d)} data-testid={`chip-day-${d}`}
                  className={`min-w-0 flex-1 rounded-[14px] pb-1.5 pt-2 text-center ${on ? "bg-[#222222]" : "bg-[#f2f2f2]"}`}
                  style={!on && d === p.today ? { boxShadow: "inset 0 0 0 1.5px #222222" } : undefined}>
                  <span className={`block text-[12px] ${on ? "text-[#d0d0d0]" : "text-[#6a6a6a]"}`}>{fmt(d, { weekday: "short" })}</span>
                  <span className={`block text-[17px] font-bold leading-tight ${on ? "text-white" : ""}`}>{date(d).getDate()}</span>
                  <span className={`block text-[11px] ${on ? "text-[#d0d0d0]" : "text-[#929292]"}`}>{hrs(p.dayHours(d))}</span>
                </button>
              );
            })}
          </div>
        )}
      </div>

      <button type="button" disabled={p.copying || p.loading} onClick={() => (weekShifts > 0 ? setAskCopy(true) : p.copy())} data-testid="button-copy-week"
        className="-mt-2 flex w-full items-center gap-3 rounded-[20px] bg-white px-4 py-3 text-left transition-transform active:scale-[0.99] motion-reduce:transition-none" style={{ boxShadow: CARD_SHADOW }}>
        <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-[15px] bg-[#f5f5f5]">{p.copying ? <Loader2 className="h-5 w-5 animate-spin" /> : <Copy className="h-5 w-5" strokeWidth={1.75} />}</span>
        <span className="min-w-0 flex-1">
          <span className="block text-[17px] font-semibold leading-snug">Copy last week</span>
          <span className="block text-[14px] leading-snug text-[#6a6a6a]">Fills {range(p.weekStart)} with the {range(addDays(p.weekStart, -7))} roster</span>
        </span>
        <ChevronRight className="h-5 w-5 shrink-0 text-[#b0b0b0]" />
      </button>

      {p.loading ? <div className="flex justify-center py-12"><Loader2 className="h-6 w-6 animate-spin text-[#b0b0b0]" /></div> : mode === "day" ? (
        <div className="flex flex-col gap-2">
          <p className={groupTitle} data-testid="text-day-summary">{longDay(p.day)} · {dayShifts.length} shift{dayShifts.length === 1 ? "" : "s"}{dayShifts.length > 0 && `, ${hrs(p.dayHours(p.day))}`}</p>
          <div className={card} style={{ boxShadow: CARD_SHADOW }}>
            {dayShifts.length === 0 && <p className="pb-1 text-[15px] text-[#6a6a6a]">Nobody is rostered this day.</p>}
            {dayShifts.map(({ e, r }, i) => {
              const tag = quickName(r);
              return (
                <button key={e.id} type="button" onClick={() => setSheet({ emp: e, date: p.day })} data-testid={`row-shift-${e.id}`}
                  className={`flex w-full items-center gap-3 py-3 text-left ${i > 0 ? "border-t border-[#ececec]" : "pt-0.5"}`}>
                  <SupplierMark id={e.id} name={nameOf(e)} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[17px] font-semibold leading-snug">{nameOf(e)}</span>
                    {/* where the shift sits inside the store's opening hours */}
                    <span className="relative mt-1.5 block h-1.5 rounded-full bg-[#f2f2f2]">
                      <span className="absolute inset-y-0 rounded-full bg-[#222222]" style={{ left: `${pct(toMins(r.startTime) - toMins(open))}%`, right: `${100 - pct(toMins(r.endTime) - toMins(open))}%` }} />
                    </span>
                  </span>
                  <span className="shrink-0 text-right">
                    <span className="block text-[17px] font-semibold tabular-nums">{r.startTime} – {r.endTime}</span>
                    <span className="block text-[13px] text-[#6a6a6a]">{long(calcHours(r.startTime, r.endTime))}{tag && ` · ${tag}`}</span>
                  </span>
                </button>
              );
            })}
            <button type="button" onClick={() => setSheet({ date: p.day })} data-testid="button-add-shift"
              className="mt-3 flex h-12 w-full items-center justify-center gap-1.5 rounded-xl border-[1.5px] border-dashed border-[#c1c1c1] text-[16px] font-semibold"><Plus className="h-5 w-5" />Add shift</button>
          </div>
        </div>
      ) : (
        <div className="flex flex-col gap-3">
          <p className={groupTitle} data-testid="text-people-summary">{working.length} {working.length === 1 ? "person" : "people"} this week</p>
          {working.map(personCard)}
          {idle.length > 0 && !showIdle && <button type="button" onClick={() => setShowIdle(true)} className="min-h-[44px] text-[14px] text-[#6a6a6a] underline" data-testid="button-more-people">{idle.length} more {idle.length === 1 ? "person" : "people"}</button>}
          {showIdle && idle.map(personCard)}
        </div>
      )}

      <div className="flex flex-col gap-2">
        <p className={groupTitle}>This week</p>
        <div className={card} style={{ boxShadow: CARD_SHADOW }}>
          <div className="flex gap-2.5">
            {[["Hours", hrs(p.hours)], ["Shifts", String(weekShifts)], ["Est. cost", `$${Math.round(p.cost).toLocaleString("en-AU")}`]].map(([k, v]) => (
              <div key={k} className="min-w-0 flex-1 rounded-xl bg-[#f2f2f2] px-3 py-2.5">
                <span className="block text-[12.5px] text-[#6a6a6a]">{k}</span>
                <span className="block text-[18px] font-bold tabular-nums" data-testid={`text-week-${k.toLowerCase().replace(/\W+/g, "-")}`}>{v}</span>
              </div>
            ))}
          </div>
          {p.capNote && <p className="mt-3 rounded-[14px] bg-[#FBE9E7] px-3.5 py-3 text-[14px] leading-snug text-[#c13515]" data-testid="text-over-cap">Over the hours cap: {p.capNote}</p>}
          <div className="mt-3.5 flex items-center justify-between gap-3 border-t border-[#ececec] pt-3.5">
            <div className="min-w-0">
              <p className="text-[16px] font-semibold" data-testid="text-publish-state">{p.published ? "Published" : "Draft"}</p>
              <p className="text-[14px] text-[#6a6a6a]">{p.published ? "Staff can see this week" : "Staff cannot see this week yet"}</p>
            </div>
            <button type="button" disabled={p.publishing} onClick={p.publish} data-testid="button-publish-roster"
              className={`flex h-11 shrink-0 items-center rounded-xl px-5 text-[15.5px] font-semibold ${p.published ? "border border-[#c1c1c1] bg-white text-[#222222]" : "bg-[#ef4444] text-white"}`}>{p.published ? "Unpublish" : "Publish"}</button>
          </div>
        </div>
        <p className="py-1 text-center text-[14px] text-[#6a6a6a]">Roster builder (on the computer)</p>
      </div>

      <Drawer open={!!sheet} onOpenChange={o => !o && setSheet(null)}>
        <DrawerContent className="mx-auto max-w-md px-[18px] pb-6 text-[#222222]" style={{ fontFamily: FONT }}>
          {sheet && !sheet.emp && (() => {
            const free = p.people.filter(e => !shiftOn(e, sheet.date));
            return (
              <div data-testid="sheet-pick-person">
                <DrawerTitle className="pt-3 text-[20px] font-bold">Who is working?</DrawerTitle>
                <p className="text-[14px] text-[#6a6a6a]">{longDay(sheet.date)} · {p.store?.name}</p>
                <div className="mt-2 max-h-[55vh] overflow-y-auto">
                  {free.length === 0 && <p className="py-4 text-[15px] text-[#6a6a6a]">Everyone already has a shift this day.</p>}
                  {free.map((e, i) => (
                    <button key={e.id} type="button" onClick={() => setSheet({ emp: e, date: sheet.date })} data-testid={`pick-${e.id}`}
                      className={`flex w-full items-center gap-3 py-2.5 text-left ${i > 0 ? "border-t border-[#ececec]" : ""}`}>
                      <SupplierMark id={e.id} name={nameOf(e)} /><span className="min-w-0 flex-1 truncate text-[17px] font-semibold">{nameOf(e)}</span><ChevronRight className="h-5 w-5 text-[#b0b0b0]" />
                    </button>
                  ))}
                </div>
              </div>
            );
          })()}
          {sheet?.emp && <ShiftSheet key={`${sheet.emp.id}|${sheet.date}`} emp={sheet.emp} date={sheet.date} roster={shiftOn(sheet.emp, sheet.date)} qs={qs} open={open} close={close}
            storeName={p.store?.name ?? ""} weekHours={p.empHours(sheet.emp.id)} saving={p.saving}
            onSave={(startTime, endTime) => p.save({ employeeId: sheet.emp!.id, date: sheet.date, startTime, endTime }, () => setSheet(null))}
            onRemove={id => p.remove(id, () => setSheet(null))} onEditButtons={() => { setSheet(null); setEditButtons(true); }} />}
        </DrawerContent>
      </Drawer>

      <AlertDialog open={askCopy} onOpenChange={setAskCopy}>
        <AlertDialogContent className="max-w-[340px] rounded-[20px]" data-testid="dialog-copy-confirm">
          <AlertDialogHeader>
            <AlertDialogTitle>Copy over this week?</AlertDialogTitle>
            <AlertDialogDescription>
              {range(p.weekStart)} already has {weekShifts} shift{weekShifts === 1 ? "" : "s"}. Copying the {range(addDays(p.weekStart, -7))} roster replaces a shift where the same person worked the same day last week. Other shifts stay as they are.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel data-testid="button-copy-cancel">Keep this week</AlertDialogCancel>
            <AlertDialogAction className="bg-[#ef4444] hover:bg-[#dc2626]" onClick={p.copy} data-testid="button-copy-confirm">Copy last week</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

function ShiftSheet({ emp, date: day, roster, qs, open, close, storeName, weekHours, saving, onSave, onRemove, onEditButtons }: {
  emp: Employee; date: string; roster?: Roster; qs: Quick[]; open: string; close: string; storeName: string; weekHours: number; saving: boolean;
  onSave: (start: string, end: string) => void; onRemove: (id: string) => void; onEditButtons: () => void }) {
  const [start, setStart] = useState(roster?.startTime ?? open); // same starting times as the computer's cell editor
  const [end, setEnd] = useState(roster?.endTime ?? close);
  const h = calcHours(start, end);
  const week = weekHours - (roster ? calcHours(roster.startTime, roster.endTime) : 0) + h;
  return (
    <div data-testid="sheet-shift">
      <div className="flex items-center gap-3 pt-3">
        <SupplierMark id={emp.id} name={nameOf(emp)} />
        <div className="min-w-0">
          <DrawerTitle className="truncate text-[20px] font-bold leading-snug">{nameOf(emp)}</DrawerTitle>
          <p className="text-[14px] text-[#6a6a6a]">{longDay(day)} · {storeName}</p>
        </div>
      </div>
      <div className="mt-4 flex flex-wrap gap-2">
        {qs.map(q => {
          const on = q.start === start && q.end === end;
          return <button key={q.key} type="button" aria-pressed={on} onClick={() => { setStart(q.start); setEnd(q.end); }} data-testid={`quick-${q.key}`}
            className={`min-h-[44px] rounded-[14px] px-3.5 text-[14px] font-semibold ${on ? "bg-[#222222] text-white" : "bg-[#f2f2f2] text-[#222222]"}`}>{q.name}</button>;
        })}
        <button type="button" onClick={onEditButtons} data-testid="button-edit-quick"
          className="flex min-h-[44px] items-center gap-1.5 rounded-[14px] border border-[#c1c1c1] bg-white px-3.5 text-[14px] font-semibold"><Pencil className="h-4 w-4" strokeWidth={1.75} />Edit</button>
      </div>
      <div className="mt-2 divide-y divide-[#ececec]">
        <TimeStep label="Start" value={start} onChange={setStart} testId="input-shift-start" />
        <TimeStep label="Finish" value={end} onChange={setEnd} testId="input-shift-end" />
      </div>
      <p className="mt-1 text-[14px] text-[#6a6a6a]" data-testid="text-shift-hours">{h > 0 ? `${long(h)} this shift · ${long(week)} this week` : <span className="text-[#c13515]">Finish must be after start</span>}</p>
      {h > 0 && isOutsideHours(start, end, open, close) && <p className="mt-2 rounded-[14px] bg-[#FAEEDA] px-3.5 py-2.5 text-[14px] text-[#633806]" data-testid="text-outside-hours">Outside store hours ({open}–{close})</p>}
      <button type="button" disabled={saving || h <= 0} onClick={() => onSave(start, end)} className={`${redBtn} mt-4`} data-testid="button-save-shift">{saving && <Loader2 className="h-5 w-5 animate-spin" />}Save shift</button>
      {roster && <button type="button" disabled={saving} onClick={() => onRemove(roster.id)} className="mt-1 min-h-[44px] w-full text-[15px] text-[#c13515]" data-testid="button-remove-shift">Remove this shift</button>}
    </div>
  );
}

/** "Shift buttons": the quick times of one store. Fixed three → the store's shift preset row; the others → preset buttons. */
function ButtonsEditor({ store, list, onBack }: { store: Store; list: Quick[]; onBack: () => void }) {
  const { toast } = useToast();
  const [edit, setEdit] = useState<Quick | null>(null); // key "new" = a button not saved yet
  const [busy, setBusy] = useState(false);
  const fixed = (q: Quick) => q.id == null && q.key !== "new";
  const run = async (what: () => Promise<unknown>) => {
    setBusy(true);
    try { await what(); setEdit(null); }
    catch (e) { toast({ title: "Could not save", description: (e as Error).message, variant: "destructive" }); }
    finally {
      await Promise.all([queryClient.invalidateQueries({ queryKey: ["/api/shift-presets"] }), queryClient.invalidateQueries({ queryKey: ["/api/preset-buttons", store.id] })]);
      setBusy(false);
    }
  };
  const saveEdit = (q: Quick) => run(() => {
    if (fixed(q)) {
      // one row holds all three: send the other two as shown now (left out, the server would write its own 06:30 defaults)
      const body: Record<string, string> = {};
      for (const f of list.filter(fixed)) { const v = f.key === q.key ? q : f; body[`${f.key}Start`] = v.start; body[`${f.key}End`] = v.end; }
      return apiRequest("PUT", `/api/shift-presets/${store.id}`, body);
    }
    const body = { storeId: store.id, name: q.name.trim(), startTime: q.start, endTime: q.end, sortOrder: q.sortOrder ?? list.length };
    return q.id == null ? apiRequest("POST", "/api/preset-buttons", body) : apiRequest("PUT", `/api/preset-buttons/${q.id}`, body);
  });
  const ok = !!edit && edit.name.trim().length > 0 && calcHours(edit.start, edit.end) > 0;

  const editor = edit && (
    <div className={card} style={{ boxShadow: CARD_SHADOW }} data-testid="card-button-editor">
      {fixed(edit) ? <p className="text-[17px] font-semibold">{edit.name}</p> : (
        <label className="block text-[14px] text-[#6a6a6a]">Button name
          <input value={edit.name} maxLength={50} onChange={e => setEdit({ ...edit, name: e.target.value })} placeholder="9 to 3" data-testid="input-button-name"
            className="mt-1.5 block h-12 w-full rounded-xl border border-[#c1c1c1] px-3 text-[17px] text-[#222222] outline-none focus:border-[#222222]" />
        </label>
      )}
      <div className="mt-1 divide-y divide-[#ececec]">
        <TimeStep label="Start" value={edit.start} onChange={v => setEdit({ ...edit, start: v })} testId="input-button-start" />
        <TimeStep label="Finish" value={edit.end} onChange={v => setEdit({ ...edit, end: v })} testId="input-button-end" />
      </div>
      {calcHours(edit.start, edit.end) <= 0 && <p className="text-[14px] text-[#c13515]">Finish must be after start</p>}
      <div className="mt-2.5 flex gap-2.5">
        {edit.id != null
          ? <button type="button" disabled={busy} onClick={() => run(() => apiRequest("DELETE", `/api/preset-buttons/${edit.id}`))} className="h-12 flex-1 rounded-xl border border-[#c1c1c1] text-[16px] font-semibold text-[#c13515]" data-testid="button-delete-button">Delete</button>
          : <button type="button" disabled={busy} onClick={() => setEdit(null)} className="h-12 flex-1 rounded-xl border border-[#c1c1c1] text-[16px] font-semibold" data-testid="button-cancel-button">Cancel</button>}
        <button type="button" disabled={busy || !ok} onClick={() => saveEdit(edit)} className={`${redBtn} !h-12 flex-1 !text-[16px]`} data-testid="button-save-button">{busy && <Loader2 className="h-5 w-5 animate-spin" />}Save</button>
      </div>
    </div>
  );
  const row = (q: Quick, first: boolean) => edit?.key === q.key ? null : (
    <button key={q.key} type="button" onClick={() => setEdit(q)} data-testid={`row-button-${q.key}`} className={`flex w-full items-center gap-3 py-3 text-left ${first ? "" : "border-t border-[#ececec]"}`}>
      <span className="min-w-0 flex-1"><span className="block truncate text-[17px] font-semibold leading-snug">{q.name}</span><span className="block text-[14px] tabular-nums text-[#6a6a6a]">{q.start} – {q.end}</span></span>
      <ChevronRight className="h-5 w-5 shrink-0 text-[#b0b0b0]" />
    </button>
  );
  const group = (qs: Quick[], extra?: React.ReactNode) => {
    const rows = qs.filter(q => edit?.key !== q.key);
    return (rows.length > 0 || extra) && <div className={`${card} !py-1.5`} style={{ boxShadow: CARD_SHADOW }}>{rows.map((q, i) => row(q, i === 0))}{extra}</div>;
  };
  // the card being edited opens in place: the rows before it, the editor, the rows after it
  const at = edit ? list.findIndex(q => q.key === edit.key) : -1;
  const before = at < 0 ? list : list.slice(0, at), after = at < 0 ? [] : list.slice(at + 1);
  const add = edit?.key !== "new" && (
    <button type="button" onClick={() => setEdit({ key: "new", name: "", start: "09:00", end: "15:00" })} data-testid="button-add-button"
      className="my-2.5 flex h-12 w-full items-center justify-center gap-1.5 rounded-xl border-[1.5px] border-dashed border-[#c1c1c1] text-[16px] font-semibold"><Plus className="h-5 w-5" />Add a button</button>
  );
  return (
    <div className="flex flex-col gap-4 px-4 pb-8 pt-5 text-[#222222]" style={{ background: "#ffffff", minHeight: "100%", fontFamily: FONT }} data-testid="roster-buttons">
      <div>
        <button type="button" onClick={onBack} className="-ml-1 flex items-center py-1 text-[14px] text-[#6a6a6a]" data-testid="button-back-roster"><ChevronLeft className="h-4 w-4" />Roster</button>
        <h2 className="text-[26px] font-bold leading-tight tracking-[-0.44px]">Shift buttons</h2>
        <p className="mt-1 text-[14px] text-[#6a6a6a]">The quick times you tap when adding a shift · {store.name}</p>
      </div>
      {at < 0 ? group(list, add) : <>{group(before)}{editor}{group(after, add)}</>}
      {edit?.key === "new" && editor}
    </div>
  );
}
