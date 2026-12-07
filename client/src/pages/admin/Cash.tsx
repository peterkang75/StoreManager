// Cash & close (owner's approved mockup data/mockups/cash-close.png, 2026-12-07): the week — every day and whether its cash
// was right — then one day: sales, the cash check line by line down to the difference, and a fold with the notes counted,
// the cash-out list and the staff note. Phone first; on a computer the week and the day sit side by side.
import { useState, useMemo, useEffect } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { AdminLayout } from "@/components/layouts/AdminLayout";
import { AppHeader, useBackCloses } from "@/components/AppHeader";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ChevronLeft, ChevronRight, ChevronDown, Trash2, Loader2 } from "lucide-react";
import { useToast } from "@/hooks/use-toast";
import { useIsMobile } from "@/hooks/use-mobile";
import { apiRequest } from "@/lib/queryClient";
import type { Store, DailyClosing, DailyCloseForm, CashExpense, Supplier } from "@shared/schema";
import { latestPerDay } from "@shared/latestClose";
import { useAdminRole } from "@/contexts/AdminRoleContext";

// ─── Date helpers (local-calendar, no UTC drift) ────────────────────────────
function toYMD(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
function getMonday(date: Date): string {
  const d = new Date(date), day = d.getDay();
  d.setDate(d.getDate() + (day === 0 ? -6 : 1 - day));
  return toYMD(d);
}
function addDays(dateStr: string, n: number): string {
  const [y, m, day] = dateStr.split("-").map(Number);
  const d = new Date(y, m - 1, day);
  d.setDate(d.getDate() + n);
  return toYMD(d);
}
const at = (ymd: string) => new Date(ymd + "T00:00:00");
const dayLabel = (ymd: string) => at(ymd).toLocaleDateString("en-AU", { weekday: "short", day: "numeric", month: "short" }).replace(",", "");
const weekLabel = (a: string, b: string) => {
  const A = at(a), B = at(b), mon = (d: Date) => d.toLocaleDateString("en-AU", { month: "short" });
  return A.getMonth() === B.getMonth() ? `${A.getDate()} – ${B.getDate()} ${mon(B)}` : `${A.getDate()} ${mon(A)} – ${B.getDate()} ${mon(B)}`;
};
const money = (n: number) => `$${n.toLocaleString("en-AU", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

// Edit form mirrors the editable surface of a DailyClosing. Numeric fields are kept as strings while typing;
// creditAmount and differenceAmount are recomputed from the inputs on save.
type EditFields = {
  date: string; storeId: string; staffNames: string; previousFloat: string; salesTotal: string; cashSales: string; cashOut: string;
  actualCashCounted: string; nextFloat: string; ubereatsAmount: string; doordashAmount: string; notes: string;
};
function closingToEditFields(c: DailyClosing): EditFields {
  return {
    date: c.date, storeId: c.storeId, staffNames: c.staffNames ?? "",
    previousFloat: String(c.previousFloat ?? 0), salesTotal: String(c.salesTotal ?? 0), cashSales: String(c.cashSales ?? 0),
    cashOut: String(c.cashOut ?? 0), actualCashCounted: String(c.actualCashCounted ?? 0), nextFloat: String(c.nextFloat ?? 0),
    ubereatsAmount: String(c.ubereatsAmount ?? 0), doordashAmount: String(c.doordashAmount ?? 0), notes: c.notes ?? "",
  };
}
const num = (s: string): number => {
  const n = parseFloat(s);
  return Number.isFinite(n) ? n : 0;
};

// the cash state of a close: short (red) when less was counted than should be there, over (green) when more
const gap = (diff: number) => (diff > 0.005 ? "short" : diff < -0.005 ? "over" : "right") as "short" | "over" | "right";
const TAG = "inline-flex shrink-0 items-center whitespace-nowrap rounded-full px-2.5 py-0.5 text-[12.5px] font-semibold";
function CashTag({ diff }: { diff: number | null }) {
  if (diff === null) return <span className={`${TAG} bg-amber-100 text-amber-800`}>Waiting</span>;
  const g = gap(diff);
  if (g === "short") return <span className={`${TAG} bg-red-100 text-red-700`}>{money(Math.abs(diff))} short</span>;
  if (g === "over") return <span className={`${TAG} bg-green-100 text-green-700`}>{money(Math.abs(diff))} over</span>;
  return <span className={`${TAG} bg-[#f0f0f0] text-[#555555]`}>Cash right</span>;
}
function Line({ label, value, sub, bold, sign }: { label: React.ReactNode; value: number; sub?: boolean; bold?: boolean; sign?: "+" | "–" }) {
  return (
    <div className={`flex items-baseline justify-between gap-3 border-b border-black/[0.08] py-2.5 ${sub ? "pl-4 text-[15px] text-[#555555]" : "text-[16px]"} ${bold ? "font-semibold" : ""}`}>
      <span>{label}</span>
      <span className="whitespace-nowrap tabular-nums">{sign ? `${sign} ` : ""}{money(value)}</span>
    </div>
  );
}
const HEAD = "mb-1 mt-6 text-[13.5px] text-[#6a6a6a]";

export function AdminCash() {
  const { currentRole } = useAdminRole();
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const phone = useIsMobile() || window.innerWidth < 768;
  const [storeFilter, setStoreFilter] = useState<string>("");
  const [weekStart, setWeekStart] = useState<string>(() => getMonday(new Date()));
  const weekEnd = addDays(weekStart, 6);
  const [day, setDay] = useState<string | null>(null);
  useBackCloses(!!day, () => setDay(null)); // one day is a step the phone can go back from
  const [editing, setEditing] = useState<{ id: string; fields: EditFields } | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<DailyClosing | null>(null);

  const { data: stores } = useQuery<Store[]>({ queryKey: ["/api/stores"] });
  // Cash & close is only relevant to Sushi + Sandwich operations.
  const activeStores = useMemo(() => (stores ?? []).filter(s => s.active && /sushi|sandwich/i.test(s.name)), [stores]);
  useEffect(() => {
    if (storeFilter !== "" || activeStores.length === 0) return;
    setStoreFilter((activeStores.find(s => /sushi/i.test(s.name)) ?? activeStores[0]).id);
  }, [activeStores, storeFilter]);
  const storeName = stores?.find(s => s.id === storeFilter)?.name ?? "";

  const range = (a: string, b: string, c: string) => new URLSearchParams({ [a]: storeFilter, [b]: weekStart, [c]: weekEnd }).toString();
  const get = async (url: string) => {
    const res = await fetch(url);
    if (!res.ok) throw new Error("Failed to fetch");
    return res.json();
  };
  const { data: dailyClosings, isLoading } = useQuery<DailyClosing[]>({
    queryKey: ["/api/daily-closings", storeFilter, weekStart, weekEnd],
    queryFn: () => get(`/api/daily-closings?${range("store_id", "start_date", "end_date")}`),
    enabled: storeFilter !== "",
  });
  // The notes counted (daily_close_forms). Managers did not see the old "Cash Details" tab: the same rule, so they do not get this.
  const seesNotes = currentRole !== "MANAGER";
  const { data: closeForms } = useQuery<DailyCloseForm[]>({
    queryKey: ["/api/daily-close-forms", storeFilter, weekStart, weekEnd],
    queryFn: () => get(`/api/daily-close-forms?${range("storeId", "startDate", "endDate")}`),
    enabled: seesNotes && storeFilter !== "",
  });
  const { data: cashExpenses } = useQuery<CashExpense[]>({
    queryKey: ["/api/cash-expenses", storeFilter, weekStart, weekEnd],
    queryFn: () => get(`/api/cash-expenses?${range("storeId", "from", "to")}`),
    enabled: storeFilter !== "",
  });
  const { data: suppliers } = useQuery<Supplier[]>({ queryKey: ["/api/suppliers"] });
  const supplierName = (id: string) => suppliers?.find(s => s.id === id)?.name ?? "(unknown)";

  // One close per day — the one sent last (shared/latestClose.ts). A day sent twice used to be counted twice in the totals.
  const todayStr = toYMD(new Date());
  const closes = useMemo(() => new Map(latestPerDay(dailyClosings ?? []).map(c => [c.date, c])), [dailyClosings]);
  const forms = useMemo(() => new Map(latestPerDay(closeForms ?? []).map(f => [f.date, f])), [closeForms]);
  const income = (c: DailyClosing) => c.salesTotal + c.ubereatsAmount + c.doordashAmount;
  const totals = useMemo(() => {
    let weekdays = 0, weekend = 0;
    closes.forEach(c => {
      if (c.date > todayStr) return; // running totals, not days that have not happened
      const dow = at(c.date).getDay();
      if (dow === 0 || dow === 6) weekend += income(c); else weekdays += income(c);
    });
    return { weekdays, weekend, all: weekdays + weekend };
  }, [closes, todayStr]);
  // newest first; a day with no close shows as waiting, but only up to today
  const days = Array.from({ length: 7 }, (_, i) => addDays(weekStart, 6 - i)).filter(d => d <= todayStr || closes.has(d));

  const done = (what: string, close?: boolean) => () => {
    queryClient.invalidateQueries({ queryKey: ["/api/daily-closings"] });
    queryClient.invalidateQueries({ queryKey: ["/api/daily-close-forms"] });
    setEditing(null); setConfirmDelete(null);
    if (close) setDay(null);
    toast({ title: what });
  };
  const updateMutation = useMutation({
    mutationFn: async (vars: { id: string; fields: EditFields }) => {
      const f = vars.fields;
      const previousFloat = num(f.previousFloat), salesTotal = num(f.salesTotal), cashSales = num(f.cashSales), cashOut = num(f.cashOut);
      const nextFloat = num(f.nextFloat), actualCashCounted = num(f.actualCashCounted);
      const creditAmount = previousFloat + cashSales - cashOut - nextFloat;
      const differenceAmount = creditAmount - actualCashCounted;
      await apiRequest("PUT", `/api/daily-closings/${vars.id}`, {
        date: f.date, storeId: f.storeId, staffNames: f.staffNames || null, previousFloat, salesTotal, cashSales, cashOut, nextFloat,
        actualCashCounted, creditAmount, differenceAmount, ubereatsAmount: num(f.ubereatsAmount), doordashAmount: num(f.doordashAmount), notes: f.notes || null,
      });
    },
    onSuccess: done("Day updated"),
    onError: () => toast({ title: "Could not save the change", variant: "destructive" }),
  });
  const deleteMutation = useMutation({
    mutationFn: async (id: string) => { await apiRequest("DELETE", `/api/daily-closings/${id}`); },
    onSuccess: done("Day deleted", true),
    onError: () => toast({ title: "Could not delete the day", variant: "destructive" }),
  });

  const editPreview = (() => {
    if (!editing) return null;
    const f = editing.fields;
    const credit = num(f.previousFloat) + num(f.cashSales) - num(f.cashOut) - num(f.nextFloat);
    return { credit, diff: credit - num(f.actualCashCounted) };
  })();
  const setField = (key: keyof EditFields, v: string) => setEditing(prev => prev && { ...prev, fields: { ...prev.fields, [key]: v } });

  const open = day ? closes.get(day) ?? null : null;
  const closedBy = (c: DailyClosing) => `Closed by ${c.staffNames || "—"}`;
  const closedAt = (c: DailyClosing) => new Date(c.createdAt).toLocaleTimeString("en-AU", { hour: "numeric", minute: "2-digit" }).toLowerCase();

  // ── one day ──
  const dayView = open && (() => {
    const c = open, g = gap(c.differenceAmount), form = forms.get(c.date), spent = (cashExpenses ?? []).filter(e => e.expenseDate === c.date);
    const notes = form ? ([["$100", form.note100Count], ["$50", form.note50Count], ["$20", form.note20Count], ["$10", form.note10Count], ["$5", form.note5Count]] as const) : null;
    const foldName = [seesNotes && "Notes counted", "cash-out list", "staff note"].filter(Boolean).join(", ");
    return (
      <div data-testid={`day-${c.date}`}>
        {phone
          ? <AppHeader title={dayLabel(c.date)} sub={`${closedBy(c)} · ${closedAt(c)}`} onBack={() => setDay(null)} />
          : <div className="mb-4"><p className="text-[20px] font-bold tracking-tight">{dayLabel(c.date)}</p><p className="text-[13.5px] text-[#6a6a6a]">{closedBy(c)} · {closedAt(c)}</p></div>}
        <div className="rounded-[20px] bg-[#f5f5f5] px-5 py-4">
          <p className="text-[13.5px] text-[#555555]">Total income</p>
          <p className="text-[30px] font-bold leading-tight tracking-[-0.5px] tabular-nums" data-testid="text-day-income">{money(income(c))}</p>
        </div>
        {c.sent > 1 && <p className="mt-2 text-[12.5px] text-[#6a6a6a]" data-testid="text-sent-twice">This day was sent {c.sent} times. The last one is shown and counted.</p>}

        <p className={HEAD}>Sales</p>
        <Line label="POS sales" value={c.salesTotal} />
        <Line label="Card" value={Math.max(0, c.salesTotal - c.cashSales)} sub />
        <Line label="Cash" value={c.cashSales} sub />
        <Line label="Uber Eats" value={c.ubereatsAmount} />
        <Line label="DoorDash" value={c.doordashAmount} />

        <p className={HEAD}>Cash check</p>
        <Line label="Float at the start" value={c.previousFloat} />
        <Line label="Cash sales" value={c.cashSales} sign="+" />
        <Line label={spent.length ? `Cash out · ${spent.length}` : "Cash out"} value={c.cashOut} sign="–" />
        <Line label="Float left for tomorrow" value={c.nextFloat} sign="–" />
        <Line label="Should be in the envelope" value={c.creditAmount} bold />
        <Line label="Counted cash" value={c.actualCashCounted} bold />
        <div className={`mt-4 flex items-center justify-between rounded-[20px] px-5 py-4 ${g === "short" ? "bg-red-50 text-red-700" : g === "over" ? "bg-green-50 text-green-700" : "bg-[#f5f5f5] text-[#222222]"}`} data-testid="text-day-diff">
          <span className="text-[15px] font-semibold">{g === "short" ? "Short" : g === "over" ? "Over" : "Cash right"}</span>
          <span className="text-[26px] font-bold tracking-[-0.4px] tabular-nums">{money(Math.abs(c.differenceAmount))}</span>
        </div>

        <Collapsible>
          <CollapsibleTrigger className="group mt-3 flex w-full items-center justify-between gap-3 py-3 text-left text-[15px] font-medium text-[#555555]" data-testid="button-day-more">
            <span>{foldName.charAt(0).toUpperCase() + foldName.slice(1)}</span>
            <ChevronDown className="h-5 w-5 shrink-0 transition-transform group-data-[state=open]:rotate-180" />
          </CollapsibleTrigger>
          <CollapsibleContent className="space-y-4 pb-2 text-[14.5px]">
            {seesNotes && (
              <div>
                <p className="mb-1.5 text-[13px] text-[#6a6a6a]">Notes counted</p>
                {notes ? (
                  <div className="grid grid-cols-5 gap-1.5" data-testid="notes-counted">
                    {notes.map(([l, n]) => <div key={l} className="rounded-xl bg-[#f5f5f5] py-2 text-center"><p className="text-[12px] text-[#6a6a6a]">{l}</p><p className="text-[17px] font-semibold tabular-nums">{n}</p></div>)}
                  </div>
                ) : <p className="text-[#6a6a6a]">No note count was sent with this close.</p>}
              </div>
            )}
            <div>
              <p className="mb-1.5 text-[13px] text-[#6a6a6a]">Cash out</p>
              {spent.length ? spent.map(e => (
                <div key={e.id} className="flex items-baseline justify-between gap-3 py-1">
                  <span className="min-w-0">
                    {supplierName(e.supplierId)}
                    {e.reviewStatus === "PENDING" && <span className={`${TAG} ml-2 bg-amber-100 !text-[11.5px] text-amber-800`}>Pending</span>}
                    {e.memo && <span className="block text-[13px] text-[#6a6a6a]">{e.memo}</span>}
                  </span>
                  <span className="whitespace-nowrap tabular-nums">{money(e.amount)}</span>
                </div>
              )) : <p className="text-[#6a6a6a]">Nothing was paid out in cash.</p>}
            </div>
            <div>
              <p className="mb-1.5 text-[13px] text-[#6a6a6a]">Staff note</p>
              <p className={c.notes ? "whitespace-pre-wrap" : "text-[#6a6a6a]"}>{c.notes || "No note."}</p>
            </div>
          </CollapsibleContent>
        </Collapsible>

        <div className="mt-3 flex gap-2">
          <button type="button" className="h-12 flex-1 rounded-full bg-[#ececec] text-[16px] font-semibold text-[#222222] transition-transform active:scale-[0.98]" onClick={() => setEditing({ id: c.id, fields: closingToEditFields(c) })} data-testid={`button-edit-${c.id}`}>Edit this day</button>
          <button type="button" className="flex h-12 w-12 items-center justify-center rounded-full bg-[#ececec] text-red-700 transition-transform active:scale-[0.98]" aria-label="Delete this day" title="Delete this day" onClick={() => setConfirmDelete(c)} data-testid={`button-delete-${c.id}`}><Trash2 className="h-5 w-5" /></button>
        </div>
      </div>
    );
  })();

  // ── the week ──
  const weekView = (
    <div>
      {phone && <AppHeader title="Cash & close" sub={storeName} />}
      <div className="flex items-center justify-between gap-3">
        <Select value={storeFilter} onValueChange={v => { setStoreFilter(v); setDay(null); }}>
          <SelectTrigger className="h-11 w-auto gap-2 rounded-full border-0 bg-[#222222] px-5 text-[16px] font-semibold text-white" data-testid="select-store"><SelectValue /></SelectTrigger>
          <SelectContent>{activeStores.map(s => <SelectItem key={s.id} value={s.id} data-testid={`option-store-${s.id}`}>{s.name}</SelectItem>)}</SelectContent>
        </Select>
        <div className="flex items-center">
          <Button size="icon" variant="ghost" className="h-10 w-10 rounded-full" aria-label="Previous week" onClick={() => { setWeekStart(addDays(weekStart, -7)); setDay(null); }} data-testid="button-prev-week"><ChevronLeft className="h-5 w-5" /></Button>
          <span className="whitespace-nowrap px-1 text-[16px] font-semibold" data-testid="text-week-range">{weekLabel(weekStart, weekEnd)}</span>
          <Button size="icon" variant="ghost" className="h-10 w-10 rounded-full" aria-label="Next week" onClick={() => { setWeekStart(addDays(weekStart, 7)); setDay(null); }} data-testid="button-next-week"><ChevronRight className="h-5 w-5" /></Button>
        </div>
      </div>
      <div className="mt-4 rounded-[20px] bg-[#f5f5f5] px-5 py-4" data-testid="card-week-total">
        <p className="text-[13.5px] text-[#555555]">Total income this week</p>
        <p className="text-[30px] font-bold leading-tight tracking-[-0.5px] tabular-nums" data-testid="text-week-income">{money(totals.all)}</p>
        <p className="mt-1.5 flex flex-wrap gap-x-5 text-[14px] text-[#555555]">
          <span>Weekdays <b className="font-semibold text-[#222222] tabular-nums">{money(totals.weekdays)}</b></span>
          <span>Weekend <b className="font-semibold text-[#222222] tabular-nums">{money(totals.weekend)}</b></span>
        </p>
      </div>
      {isLoading || storeFilter === "" ? <Skeleton className="mt-4 h-72 w-full rounded-[20px]" /> : (
        <div className="mt-2" data-testid="list-days">
          {days.length === 0 && <p className="py-10 text-center text-[14.5px] text-[#6a6a6a]">Nothing in this week yet.</p>}
          {days.map(d => {
            const c = closes.get(d);
            if (!c) return (
              <div key={d} className="flex items-center justify-between gap-3 border-b border-black/[0.08] px-1 py-3.5 text-[#8a8a8a]" data-testid={`row-day-${d}`}>
                <div><p className="text-[16.5px] font-semibold">{dayLabel(d)}</p><p className="text-[13.5px]">Not closed yet</p></div>
                <CashTag diff={null} />
              </div>
            );
            return (
              <button key={d} type="button" onClick={() => setDay(d)} data-testid={`row-day-${d}`}
                className={`flex w-full items-center gap-2 border-b border-black/[0.08] px-1 py-3.5 text-left transition-colors hover:bg-black/[0.02] ${day === d ? "md:bg-black/[0.04]" : ""}`}>
                <div className="min-w-0 flex-1"><p className="text-[16.5px] font-semibold">{dayLabel(d)}</p><p className="truncate text-[13.5px] text-[#6a6a6a]">{closedBy(c)}</p></div>
                <div className="flex flex-col items-end gap-1 md:flex-row md:items-center md:gap-4">
                  <span className="text-[16.5px] font-semibold tabular-nums">{money(income(c))}</span>
                  <CashTag diff={c.differenceAmount} />
                </div>
                <ChevronRight className="h-5 w-5 shrink-0 text-[#9a9a9a]" />
              </button>
            );
          })}
        </div>
      )}
    </div>
  );

  return (
    <AdminLayout title="Cash & close">
      <div className="mx-auto w-full max-w-5xl px-4 pb-16 pt-4 text-[#222222] md:px-6 md:pt-6" data-testid="page-cash">
        {phone ? (dayView || weekView) : (
          <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,400px)] gap-10">
            {weekView}
            <div>{dayView || <p className="mt-24 text-center text-[14.5px] text-[#6a6a6a]">Pick a day to see its sales and cash check.</p>}</div>
          </div>
        )}
      </div>

      {/* Edit dialog */}
      <Dialog open={editing !== null} onOpenChange={(o) => { if (!o) setEditing(null); }}>
        <DialogContent className="max-h-[90vh] max-w-2xl overflow-y-auto">
          <DialogHeader><DialogTitle>Edit this day</DialogTitle></DialogHeader>
          {editing && (
            <div className="grid grid-cols-1 gap-4 py-2 md:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="edit-date">Date</Label>
                <Input id="edit-date" type="date" value={editing.fields.date} onChange={(e) => setField("date", e.target.value)} data-testid="input-edit-date" />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="edit-store">Store</Label>
                <Select value={editing.fields.storeId} onValueChange={(v) => setField("storeId", v)}>
                  <SelectTrigger id="edit-store" data-testid="select-edit-store"><SelectValue /></SelectTrigger>
                  <SelectContent>{(stores ?? []).map(s => <SelectItem key={s.id} value={s.id}>{s.name}</SelectItem>)}</SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5 md:col-span-2">
                <Label htmlFor="edit-staff">Closed by</Label>
                <Input id="edit-staff" value={editing.fields.staffNames} onChange={(e) => setField("staffNames", e.target.value)} data-testid="input-edit-staff" />
              </div>
              {([
                ["salesTotal", "POS sales"],
                ["cashSales", "Cash (part of POS sales)"],
                ["ubereatsAmount", "Uber Eats"],
                ["doordashAmount", "DoorDash"],
                ["previousFloat", "Float at the start"],
                ["nextFloat", "Float left for tomorrow"],
                ["cashOut", "Cash out"],
                ["actualCashCounted", "Counted cash"],
              ] as const).map(([key, label]) => (
                <div key={key} className="space-y-1.5">
                  <Label htmlFor={`edit-${key}`}>{label}</Label>
                  <Input id={`edit-${key}`} type="text" inputMode="decimal" value={editing.fields[key]} onChange={(e) => setField(key, e.target.value)} data-testid={`input-edit-${key}`} />
                </div>
              ))}
              <div className="space-y-1.5 md:col-span-2">
                <Label htmlFor="edit-notes">Staff note</Label>
                <Textarea id="edit-notes" value={editing.fields.notes} onChange={(e) => setField("notes", e.target.value)} data-testid="input-edit-notes" />
              </div>
              {editPreview && (
                <div className="grid grid-cols-2 gap-3 rounded-md border bg-muted/40 p-3 md:col-span-2">
                  <div>
                    <p className="text-xs text-muted-foreground">Should be in the envelope</p>
                    <p className="text-base font-semibold tabular-nums">{money(editPreview.credit)}</p>
                  </div>
                  <div>
                    <p className="text-xs text-muted-foreground">{{ short: "Short", over: "Over", right: "Cash right" }[gap(editPreview.diff)]}</p>
                    <p className={`text-base font-semibold tabular-nums ${{ short: "text-red-600", over: "text-green-600", right: "" }[gap(editPreview.diff)]}`}>{money(Math.abs(editPreview.diff))}</p>
                  </div>
                </div>
              )}
            </div>
          )}
          <DialogFooter>
            <Button variant="ghost" onClick={() => setEditing(null)} data-testid="button-edit-cancel">Cancel</Button>
            <Button onClick={() => editing && updateMutation.mutate(editing)} disabled={!editing || updateMutation.isPending} data-testid="button-edit-save">
              {updateMutation.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              Save
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Delete confirmation */}
      <AlertDialog open={confirmDelete !== null} onOpenChange={(o) => { if (!o) setConfirmDelete(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete this day?</AlertDialogTitle>
            <AlertDialogDescription>
              {confirmDelete && <>This permanently removes the {dayLabel(confirmDelete.date)} close for {stores?.find(s => s.id === confirmDelete.storeId)?.name || "-"} and its note count. This cannot be undone.</>}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel data-testid="button-delete-cancel">Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={() => confirmDelete && deleteMutation.mutate(confirmDelete.id)} disabled={deleteMutation.isPending}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90" data-testid="button-delete-confirm">
              {deleteMutation.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </AdminLayout>
  );
}
