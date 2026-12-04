// The phone layout of Attendance history (Timesheets.tsx owns the data, the figures and the revert call; this file only draws).
import { useState } from "react";
import { Check, ChevronDown, ChevronLeft, ChevronRight, Loader2, Lock } from "lucide-react";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { addDays, entriesForDate, type AttendanceEntry, type AttendanceModel, type AttendanceRow } from "@/components/attendance/attendanceModel";
import { CARD_SHADOW, SupplierMark } from "@/pages/admin/Ordering";
import { dur } from "@/pages/mobile/HomeCards";

export type AttendancePhoneProps = {
  onBack?: () => void;
  /** Sales and wages are the owner's: left out altogether for a manager. */
  owner: boolean;
  cycleStart: string; cycleEnd: string; today: string; goToCycle: (start: string) => void;
  stores: { id: string; name: string }[]; storeFilter: string; setStoreFilter: (id: string) => void;
  model: AttendanceModel; loading: boolean;
  sales: { total: number; days: number }; wages: number; wagesPct: number | null;
  /** employee|date|store of timesheets still waiting for approval: a rostered shift with one of these is not a no-show. */
  pendingKeys: Set<string>;
  paid: Set<string>;
  revert: (ids: string[], who: string) => Promise<void>;
};

const FONT = "'Airbnb Cereal VF', Circular, -apple-system, system-ui, Roboto, 'Helvetica Neue', sans-serif";
const card = "rounded-[20px] bg-white px-4 py-4";
const groupTitle = "pl-1 text-[13px] font-semibold text-[#6a6a6a]";
const arrow = "flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[#f2f2f2] text-[#222222] transition-transform active:scale-95 motion-reduce:transition-none";
const chip = (on: boolean) => `min-h-[44px] flex-1 whitespace-nowrap rounded-[14px] px-3 text-[14px] font-semibold ${on ? "bg-[#222222] text-white" : "bg-[#f2f2f2] text-[#6a6a6a]"}`;
const moreLink = "min-h-[44px] text-[14px] text-[#6a6a6a] underline";
const FIRST = 5; // rows shown before "N earlier …"

const date = (ymd: string) => { const [y, m, d] = ymd.split("-").map(Number); return new Date(y, m - 1, d); };
const fmt = (ymd: string, o: Intl.DateTimeFormatOptions) => date(ymd).toLocaleDateString("en-AU", o);
const range = (a: string, b: string) => `${fmt(a, { day: "numeric", month: "short" })} – ${fmt(b, { day: "numeric", month: "short" })}`;
const mins = (h: number) => Math.round(h * 60);
const signed = (m: number) => `${m > 0 ? "+" : "−"}${dur(Math.abs(m))}`;
/** "61 h 15" — the three summary tiles have no room for "min" */
const tile = (m: number) => `${Math.floor(Math.abs(m) / 60)} h${Math.abs(m) % 60 ? ` ${Math.abs(m) % 60}` : ""}`;
/** One person's difference as the computer's List shows it: worked − rostered over the shifts they worked (a rostered day still ahead is not a shortfall). */
const worked = (r: AttendanceRow) => Array.from(r.cells.values()).flat().filter(e => e.actual);
const listDiff = (r: AttendanceRow) => worked(r).reduce((n, e) => n + e.diffMinutes, 0);
const money = (n: number) => `$${Math.round(n).toLocaleString("en-AU")}`;

const PILL: Record<string, [string, string]> = { amber: ["#FAEEDA", "#633806"], green: ["#EAF3DE", "#27500A"], red: ["#FBE9E7", "#c13515"], grey: ["#f2f2f2", "#6a6a6a"] };
const Pill = ({ tone, children }: { tone: string; children: React.ReactNode }) =>
  <span className="shrink-0 whitespace-nowrap rounded-full px-2.5 py-1 text-[12px] font-semibold" style={{ background: PILL[tone][0], color: PILL[tone][1] }}>{children}</span>;

/** Staff Home appends who approved the extra time to the typed reason (same split as the approvals screen). */
function splitReason(reason: string | null): { text: string; mark: string } {
  const t = (reason ?? "").trim();
  const m = t.match(/^([\s\S]*?)\s*—\s*(Manager approved: .+|Not approved by a manager)$/);
  return m ? { text: m[1].trim(), mark: m[2] } : { text: t, mark: "" };
}

function Summary({ worked, rostered, diff }: { worked: number; rostered: number; diff: number }) {
  return (
    <div className="flex gap-2.5">
      {([["Worked", tile(worked), false], ["Rostered", tile(rostered), false], ["Difference", diff === 0 ? "0 h" : `${diff > 0 ? "+" : "−"}${tile(diff)}`, diff > 0]] as const).map(([k, v, red]) => (
        <div key={k} className="min-w-0 flex-1 rounded-xl bg-[#f2f2f2] px-3 py-2.5">
          <span className="block text-[12.5px] text-[#6a6a6a]">{k}</span>
          <span className={`block whitespace-nowrap text-[16.5px] font-bold tracking-tight tabular-nums ${red ? "text-[#c13515]" : ""}`} data-testid={`text-att-${k.toLowerCase()}`}>{v}</span>
        </div>
      ))}
    </div>
  );
}

export function AttendancePhone(p: AttendancePhoneProps) {
  const [mode, setMode] = useState<"day" | "person">("day");
  const [openDay, setOpenDay] = useState<string | null>(null);
  const [allDays, setAllDays] = useState(false);
  const [person, setPerson] = useState<string | null>(null);

  /** What one roster/worked pair is called. "wait": a no-show that is not one (yet). */
  const state = (e: AttendanceEntry): { tone: string; label: string; wait?: boolean } =>
    e.status === "MATCH" ? { tone: "green", label: "As rostered" }
      : e.status === "DIFF" ? { tone: "amber", label: signed(e.diffMinutes) }
      : e.status === "UNSCHEDULED" ? { tone: "grey", label: "Not on roster" }
      : p.pendingKeys.has(`${e.employeeId}|${e.date}|${e.storeId}`) ? { tone: "amber", label: "Not approved yet", wait: true }
      : e.date >= p.today ? { tone: "grey", label: e.date === p.today ? "Not submitted yet" : "Rostered", wait: true }
      : { tone: "red", label: "No show" };

  const row = person ? p.model.rows.find(r => r.employeeId === person) : undefined;
  if (row) return <PersonView row={row} p={p} state={state} onBack={() => setPerson(null)} />;

  const days = Array.from({ length: 14 }, (_, i) => addDays(p.cycleEnd, -i)).filter(d => d <= p.today)
    .map(d => ({ d, list: entriesForDate(p.model.rows, d) }))
    .filter(x => x.list.some(y => y.entry.actual || !state(y.entry).wait)); // a day with nothing approved and nobody missing is not history yet
  const shownDays = allDays ? days : days.slice(0, FIRST);
  const people = p.model.rows.filter(r => r.actualHours > 0 || r.cycleRosterHours > 0);

  return (
    <div className="flex flex-col gap-6 px-4 pb-8 pt-5 text-[#222222]" style={{ background: "#ffffff", minHeight: "100%", fontFamily: FONT }} data-testid="attendance-phone">
      <div>
        {p.onBack && <button type="button" onClick={p.onBack} className="-ml-1 flex items-center py-1 text-[14px] text-[#6a6a6a]" data-testid="button-back-manage"><ChevronLeft className="h-4 w-4" />Manage</button>}
        <h2 className="text-[26px] font-bold leading-tight tracking-[-0.44px]">Attendance history</h2>
      </div>

      <div className="-mt-2 flex rounded-full bg-[#f2f2f2] p-1" role="tablist">
        {(["day", "person"] as const).map(m => (
          <button key={m} type="button" role="tab" aria-selected={mode === m} onClick={() => setMode(m)} data-testid={`tab-by-${m}`}
            className={`min-h-[40px] flex-1 rounded-full text-[14.5px] font-semibold ${mode === m ? "bg-[#222222] text-white" : "text-[#6a6a6a]"}`}>{m === "day" ? "By day" : "By person"}</button>
        ))}
      </div>

      <div className="rounded-[20px] bg-white px-3 py-3" style={{ boxShadow: CARD_SHADOW }}>
        <div className="flex items-center justify-between gap-2">
          <button type="button" aria-label="Previous pay cycle" className={arrow} onClick={() => { setAllDays(false); setOpenDay(null); p.goToCycle(addDays(p.cycleStart, -14)); }} data-testid="button-cycle-prev"><ChevronLeft className="h-5 w-5" /></button>
          <span className="text-center"><span className="block text-[17px] font-semibold" data-testid="text-cycle">{range(p.cycleStart, p.cycleEnd)}</span><span className="block text-[13px] text-[#6a6a6a]">Pay cycle</span></span>
          <button type="button" aria-label="Next pay cycle" className={arrow} onClick={() => { setAllDays(false); setOpenDay(null); p.goToCycle(addDays(p.cycleStart, 14)); }} data-testid="button-cycle-next"><ChevronRight className="h-5 w-5" /></button>
        </div>
        {p.stores.length > 1 && (
          <div className="mt-3 flex gap-2">
            <button type="button" aria-pressed={p.storeFilter === "ALL"} className={chip(p.storeFilter === "ALL")} onClick={() => p.setStoreFilter("ALL")} data-testid="chip-store-all">All stores</button>
            {p.stores.map(s => <button key={s.id} type="button" aria-pressed={p.storeFilter === s.id} className={chip(p.storeFilter === s.id)} onClick={() => p.setStoreFilter(s.id)} data-testid={`chip-store-${s.name.toLowerCase()}`}>{s.name}</button>)}
          </div>
        )}
      </div>

      {p.loading ? <div className="flex justify-center py-12"><Loader2 className="h-6 w-6 animate-spin text-[#b0b0b0]" /></div> : (<>
        <div className={`${card} -mt-2`} style={{ boxShadow: CARD_SHADOW }}>
          <Summary worked={mins(p.model.totalActualHours)} rostered={mins(p.model.totalRosterHours)} diff={p.model.totalDiffMinutes} />
          {p.model.totalCycleRosterHours > p.model.totalRosterHours && <p className="mt-2 text-[12.5px] text-[#6a6a6a]" data-testid="text-att-to-date">Rostered up to today. Whole cycle: {tile(mins(p.model.totalCycleRosterHours))}</p>}
          {p.owner && (
            <div className="mt-3 text-[14.5px]" data-testid="block-owner-money">
              <p className="flex justify-between py-1"><span className="text-[#6a6a6a]">Sales</span><b className="font-semibold tabular-nums" data-testid="text-att-sales">{p.sales.days === 0 ? "No sales recorded" : money(p.sales.total)}</b></p>
              <p className="flex justify-between py-1"><span className="text-[#6a6a6a]">Wages</span><b className="font-semibold tabular-nums" data-testid="text-att-wages">{money(p.wages)}{p.wagesPct !== null && ` · ${Math.round(p.wagesPct)}% of sales`}</b></p>
            </div>
          )}
        </div>

        {mode === "day" ? (
          <div className="flex flex-col gap-2">
            <p className={groupTitle}>Day by day</p>
            <div className={`${card} !py-1.5`} style={{ boxShadow: CARD_SHADOW }}>
              {days.length === 0 && <p className="py-3 text-[15px] text-[#6a6a6a]">Nothing in this pay cycle yet.</p>}
              {shownDays.map(({ d, list }, i) => {
                const worked = list.reduce((n, x) => n + mins(x.entry.actual?.hours ?? 0), 0);
                const count = new Set(list.filter(x => x.entry.actual).map(x => x.row.employeeId)).size;
                const st = list.map(x => state(x.entry));
                const diff = list.reduce((n, x) => n + (x.entry.status === "DIFF" ? x.entry.diffMinutes : 0), 0);
                const noShow = st.filter(s => s.label === "No show").length, extra = st.filter(s => s.label === "Not on roster").length;
                const quiet = st.every(s => s.label === "As rostered");
                const on = openDay === d;
                return (
                  <div key={d} className={i > 0 ? "border-t border-[#ececec]" : ""}>
                    <button type="button" aria-expanded={on} onClick={() => setOpenDay(on ? null : d)} className="flex w-full items-center gap-3 py-3.5 text-left" data-testid={`row-day-${d}`}>
                      <span className="w-11 shrink-0 text-center"><span className="block text-[12px] text-[#6a6a6a]">{fmt(d, { weekday: "short" })}</span><span className="block text-[20px] font-bold leading-tight">{date(d).getDate()}</span></span>
                      <span className="min-w-0 flex-1">
                        <span className="block text-[17px] font-semibold leading-snug">{dur(worked)}</span>
                        <span className="block text-[14px] text-[#6a6a6a]">{count} {count === 1 ? "person" : "people"}{quiet && " · as rostered"}</span>
                      </span>
                      {noShow > 0 ? <Pill tone="red">{noShow} no show</Pill> : diff !== 0 ? <Pill tone="amber">{signed(diff)}</Pill> : extra > 0 ? <Pill tone="grey">{extra} not on roster</Pill> : null}
                      {on ? <ChevronDown className="h-5 w-5 shrink-0 text-[#b0b0b0]" /> : <ChevronRight className="h-5 w-5 shrink-0 text-[#b0b0b0]" />}
                    </button>
                    {on && list.map(({ row: r, entry: e }) => {
                      const s = state(e);
                      return (
                        <div key={`${r.employeeId}|${e.storeId}`} className="flex items-center gap-2.5 border-t border-dashed border-[#ececec] py-2.5 pl-14" data-testid={`row-day-person-${r.employeeId}`}>
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-[15.5px] font-semibold">{r.displayName}</span>
                            <span className="block text-[13px] text-[#6a6a6a]">
                              {e.actual ? `${e.actual.start} – ${e.actual.end}` : `Rostered ${e.roster!.start} – ${e.roster!.end}`}
                              {e.actual && e.roster && e.status === "DIFF" && ` · rostered ${e.roster.start} – ${e.roster.end}`}
                              {p.storeFilter === "ALL" && p.stores.length > 1 && ` · ${e.storeName}`}
                            </span>
                          </span>
                          <Pill tone={s.tone}>{s.label}</Pill>
                        </div>
                      );
                    })}
                  </div>
                );
              })}
            </div>
            {!allDays && days.length > FIRST && <button type="button" onClick={() => setAllDays(true)} className={moreLink} data-testid="button-earlier-days">{days.length - FIRST} earlier {days.length - FIRST === 1 ? "day" : "days"}</button>}
          </div>
        ) : (
          <div className="flex flex-col gap-2">
            <p className={groupTitle}>{people.length} {people.length === 1 ? "person" : "people"}</p>
            <div className={`${card} !py-1.5`} style={{ boxShadow: CARD_SHADOW }}>
              {people.length === 0 && <p className="py-3 text-[15px] text-[#6a6a6a]">Nothing in this pay cycle yet.</p>}
              {people.map((r, i) => {
                const n = worked(r).length, d = listDiff(r);
                return (
                  <button key={r.employeeId} type="button" onClick={() => setPerson(r.employeeId)} className={`flex w-full items-center gap-3 py-3 text-left ${i > 0 ? "border-t border-[#ececec]" : ""}`} data-testid={`row-person-${r.employeeId}`}>
                    <SupplierMark id={r.employeeId} name={r.fullName} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[17px] font-semibold leading-snug">{r.displayName}</span>
                      <span className="block text-[14px] text-[#6a6a6a]">{n} shift{n === 1 ? "" : "s"} · {dur(mins(r.actualHours))}</span>
                    </span>
                    {d !== 0 && <Pill tone={d > 0 ? "amber" : "grey"}>{signed(d)}</Pill>}
                    <ChevronRight className="h-5 w-5 shrink-0 text-[#b0b0b0]" />
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </>)}
    </div>
  );
}

function PersonView({ row, p, state, onBack }: { row: AttendanceRow; p: AttendancePhoneProps; state: (e: AttendanceEntry) => { tone: string; label: string; wait?: boolean }; onBack: () => void }) {
  const [all, setAll] = useState(false);
  const [ask, setAsk] = useState<string[] | null>(null); // timesheet ids waiting for a yes
  const [busy, setBusy] = useState(false);
  const paid = p.paid.has(row.employeeId);
  // future rostered days are not history yet
  const list = Array.from(row.cells.values()).flat().filter(e => e.actual || e.date <= p.today).sort((a, b) => b.date.localeCompare(a.date));
  const ids = list.flatMap(e => (e.actual ? [e.actual.id] : []));
  const shown = all ? list : list.slice(0, FIRST);
  const link = "min-h-[44px] text-left text-[14px] text-[#6a6a6a] underline";
  return (
    <div className="flex flex-col gap-5 px-4 pb-8 pt-5 text-[#222222]" style={{ background: "#ffffff", minHeight: "100%", fontFamily: FONT }} data-testid="attendance-person">
      <div>
        <button type="button" onClick={onBack} className="-ml-1 flex items-center py-1 text-[14px] text-[#6a6a6a]" data-testid="button-back-attendance"><ChevronLeft className="h-4 w-4" />Attendance history</button>
        <div className="mt-1 flex items-center gap-3">
          <SupplierMark id={row.employeeId} name={row.fullName} />
          <div className="min-w-0">
            <h2 className="truncate text-[24px] font-bold leading-tight tracking-[-0.44px]">{row.fullName}</h2>
            <p className="text-[14px] text-[#6a6a6a]">{range(p.cycleStart, p.cycleEnd)} · {row.storeNames.join(", ")}</p>
          </div>
        </div>
      </div>
      <div className={card} style={{ boxShadow: CARD_SHADOW }}><Summary worked={mins(row.actualHours)} rostered={mins(worked(row).reduce((n, e) => n + (e.roster?.hours ?? 0), 0))} diff={listDiff(row)} /></div>
      {paid && <p className="-mt-2 flex items-start gap-2 rounded-[14px] bg-[#f7f7f7] px-3.5 py-3 text-[14px] leading-snug text-[#6a6a6a]" data-testid="text-paid-locked"><Lock className="mt-0.5 h-4 w-4 shrink-0" />Paid for this cycle. These shifts are locked.</p>}

      <div className="flex flex-col gap-2">
        <p className={groupTitle}>{ids.length} shift{ids.length === 1 ? "" : "s"}</p>
        <div className={`${card} !py-1.5`} style={{ boxShadow: CARD_SHADOW }}>
          {list.length === 0 && <p className="py-3 text-[15px] text-[#6a6a6a]">Nothing in this pay cycle yet.</p>}
          {shown.map((e, i) => {
            const s = state(e), { text, mark } = splitReason(e.actual?.reason ?? null);
            const plain = e.status === "MATCH";
            return (
              <div key={`${e.date}|${e.storeId}`} className={`flex items-start gap-3 py-3.5 ${i > 0 ? "border-t border-[#ececec]" : ""}`} data-testid={`row-shift-${e.date}`}>
                <span className="w-11 shrink-0 text-center"><span className="block text-[12px] text-[#6a6a6a]">{fmt(e.date, { weekday: "short" })}</span><span className="block text-[20px] font-bold leading-tight">{date(e.date).getDate()}</span></span>
                <div className="min-w-0 flex-1">
                  <div className="flex items-start justify-between gap-2">
                    <p className="text-[17px] font-semibold leading-snug tabular-nums">{e.actual ? `${e.actual.start} – ${e.actual.end}` : s.wait ? s.label : "Did not work"}</p>
                    {plain ? <Pill tone="green">Approved</Pill> : !s.wait && <Pill tone={s.tone}>{s.label}</Pill>}
                  </div>
                  <p className="text-[14px] text-[#6a6a6a]">{plain ? "As rostered" : e.roster ? `Rostered ${e.roster.start} – ${e.roster.end}` : "Not on roster"} · {e.storeName}</p>
                  {(text || mark) && (
                    <div className="mt-2 rounded-xl bg-[#f7f7f7] px-3 py-2.5 text-[14px] leading-snug">
                      {text && <p>{text}</p>}
                      {mark && <p className={`flex items-center gap-1 font-semibold ${mark.startsWith("Manager") ? "text-[#27500A]" : "text-[#c13515]"}`}>{mark.startsWith("Manager") && <Check className="h-4 w-4 shrink-0" />}{mark}</p>}
                    </div>
                  )}
                  {e.actual && !plain && !paid && <button type="button" onClick={() => setAsk([e.actual!.id])} className={`${link} mt-1`} data-testid={`button-revert-${e.actual.id}`}>Send back to pending</button>}
                </div>
              </div>
            );
          })}
        </div>
        {!all && list.length > FIRST && <button type="button" onClick={() => setAll(true)} className={`${moreLink} text-center`} data-testid="button-earlier-shifts">{list.length - FIRST} earlier {list.length - FIRST === 1 ? "shift" : "shifts"}</button>}
        {!paid && ids.length > 1 && <button type="button" onClick={() => setAsk(ids)} className={`${moreLink} text-center`} data-testid="button-revert-all">Send all {ids.length} shifts back to pending</button>}
      </div>

      <AlertDialog open={!!ask} onOpenChange={o => !o && !busy && setAsk(null)}>
        <AlertDialogContent className="max-w-[340px] rounded-[20px]" data-testid="dialog-revert-confirm">
          <AlertDialogHeader>
            <AlertDialogTitle>Send back to pending?</AlertDialogTitle>
            <AlertDialogDescription>
              {ask?.length === 1 ? "This approved shift" : `All ${ask?.length} approved shifts`} for {row.displayName} will go back to Pending approvals, where the times can be changed and approved again.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={busy} data-testid="button-revert-cancel">Keep approved</AlertDialogCancel>
            <AlertDialogAction disabled={busy} className="bg-[#ef4444] hover:bg-[#dc2626]" data-testid="button-revert-confirm"
              onClick={async ev => { ev.preventDefault(); setBusy(true); try { await p.revert(ask!, row.displayName); } finally { setBusy(false); setAsk(null); } }}>
              {busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Send back
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
