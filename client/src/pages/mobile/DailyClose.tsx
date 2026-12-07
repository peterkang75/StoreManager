// Daily close, the staff form (owner's approved mockup data/mockups/cash-close.png, 2026-12-07): one screen, the same names
// as the admin Cash & close page — sales today, float, cash out, count the notes, then what should be in the envelope
// against what was counted. The numbers and what is sent are unchanged; only the look and the names moved.
import { useState, useMemo, useEffect } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import { MobileLayout } from "@/components/layouts/MobileLayout";
import { AppHeader } from "@/components/AppHeader";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/hooks/use-toast";
import { CheckCircle2, Loader2, AlertTriangle, Plus, Trash2, ChevronsUpDown, Check } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { apiRequest, queryClient } from "@/lib/queryClient";
import type { Store } from "@shared/schema";

// §7 Wave 1: cash expense picker — minimal supplier fields exposed via
// /api/cash-expenses/suppliers (employee-safe, no bsb/account leak).
type CashExpenseSupplier = { id: string; name: string; defaultGstRate: number };
const OTHER_UNKNOWN_NAME = "Other / Unknown";

type CashExpenseDraftRow = { supplierId: string; supplierName: string; defaultGstRate: number; amount: number; memo: string; gstEstimate: number };

const NOTE_DENOMS = [
  { key: "note100Count", label: "$100", value: 100 },
  { key: "note50Count",  label: "$50",  value: 50 },
  { key: "note20Count",  label: "$20",  value: 20 },
  { key: "note10Count",  label: "$10",  value: 10 },
  { key: "note5Count",   label: "$5",   value: 5 },
] as const;
type NoteDenomKey = typeof NOTE_DENOMS[number]["key"];
type NoteCounts = Record<NoteDenomKey, number>;

interface PortalSession { id: string; nickname: string | null; firstName: string; storeId: string | null; storeIds: string[]; role: string | null }
function loadPortalSession(): PortalSession | null {
  try {
    // Current key (set by EmployeePortal); falls back to the v4 legacy key for sessions that haven't been migrated yet.
    const raw = localStorage.getItem("ep_session_v5") ?? sessionStorage.getItem("ep_session_v4");
    if (!raw) return null;
    const s = JSON.parse(raw);
    return { id: s.id, nickname: s.nickname ?? null, firstName: s.firstName ?? "", storeId: s.storeId ?? null, storeIds: s.storeIds ?? [], role: s.role ?? null };
  } catch { return null; }
}
function emptyNotes(): NoteCounts {
  return { note100Count: 0, note50Count: 0, note20Count: 0, note10Count: 0, note5Count: 0 };
}
const num = (s: string): number => {
  const n = parseFloat(s);
  return Number.isFinite(n) ? n : 0;
};
const money = (n: number) => `$${n.toLocaleString("en-AU", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const HEAD = "mb-2 text-[13.5px] text-[#6a6a6a]";
const HINT = "mt-2 text-[12.5px] leading-snug text-[#6a6a6a]";
/** One grey tile: a small label over a big money box to type in. */
function Tile({ label, value, onChange, testId }: { label: string; value: string; onChange: (v: string) => void; testId: string }) {
  return (
    <label className="block rounded-2xl bg-[#f5f5f5] px-3.5 pb-2 pt-2.5">
      <span className="block text-[13px] text-[#555555]">{label}</span>
      <span className="flex items-center text-[20px] font-bold text-[#222222]">
        <span className={value === "" ? "text-[#b0b0b0]" : ""}>$</span>
        <Input type="text" inputMode="decimal" value={value} onChange={(e) => onChange(e.target.value)} placeholder="0.00" data-testid={testId}
          className="h-9 border-0 bg-transparent px-0.5 text-[20px] font-bold tabular-nums shadow-none placeholder:text-[#b0b0b0] focus-visible:ring-0 focus-visible:ring-offset-0" />
      </span>
    </label>
  );
}

export function MobileDailyClose() {
  const { toast } = useToast();
  const portalSession = useMemo(() => loadPortalSession(), []);
  const displayName = portalSession?.nickname || portalSession?.firstName || "—";

  const [storeId, setStoreId] = useState<string>("");
  const [date, setDate] = useState(() => new Date().toISOString().split("T")[0]);
  const [submitted, setSubmitted] = useState(false);
  const [adding, setAdding] = useState(false); // the "add something paid in cash" form is open

  // String state — empty string ("") means "not entered"; "0" is a valid entry.
  // We require explicit "0" for zero values rather than treating empty as zero.
  const [form, setForm] = useState({
    previousFloat: "",
    salesTotal: "",
    cashSales: "",
    nextFloat: "",
    ubereatsAmount: "",
    doordashAmount: "",
    notes: "",
  });

  const [notes, setNotes] = useState<NoteCounts>(emptyNotes);

  // §7 Wave 1: cash expense rows accumulated locally; submitted alongside the
  // close form. The list is sticky across re-renders but cleared on successful
  // submission via resetForm().
  const [cashExpenses, setCashExpenses] = useState<CashExpenseDraftRow[]>([]);
  const [draftSupplierId, setDraftSupplierId] = useState<string>("");
  const [draftAmount, setDraftAmount] = useState<string>("");
  const [draftMemo, setDraftMemo] = useState<string>("");
  const [supplierPickerOpen, setSupplierPickerOpen] = useState(false);

  const { data: stores, isLoading: storesLoading } = useQuery<Store[]>({
    queryKey: ["/api/stores"],
  });

  const { data: supplierPicker } = useQuery<CashExpenseSupplier[]>({
    queryKey: ["/api/cash-expenses/suppliers"],
  });

  // Determine assigned stores from portal session
  const assignedIds: string[] = portalSession?.storeIds ?? (portalSession?.storeId ? [portalSession.storeId] : []);
  const assignedStores: Store[] = useMemo(() => {
    if (!stores) return [];
    if (assignedIds.length > 0) return stores.filter(s => assignedIds.includes(s.id));
    return stores.filter(s => s.active && !s.isExternal);
  }, [stores, assignedIds]);

  // Auto-select if only one store assigned
  useEffect(() => {
    if (assignedStores.length === 1 && !storeId) {
      setStoreId(assignedStores[0].id);
    }
  }, [assignedStores, storeId]);

  const totalCounted = useMemo(() => {
    let sum = 0;
    for (const d of NOTE_DENOMS) sum += (notes[d.key] || 0) * d.value;
    return Math.round(sum * 100) / 100;
  }, [notes]);

  // §7 Wave 1 Day 6: Cash Expenses are now the only "cash out" path —
  // sum them here so reconciliation and the closingData payload share the
  // same number, and the legacy free-text Cash Out Total field is gone.
  const cashExpenseTotal = useMemo(
    () => Math.round(cashExpenses.reduce((s, r) => s + r.amount, 0) * 100) / 100,
    [cashExpenses],
  );
  const cashExpenseGstTotal = useMemo(
    () => Math.round(cashExpenses.reduce((s, r) => s + r.gstEstimate, 0) * 100) / 100,
    [cashExpenses],
  );

  const expectedCredit =
    num(form.previousFloat) + num(form.cashSales) - cashExpenseTotal - num(form.nextFloat);
  const differenceAmount = expectedCredit - totalCounted;

  const updateNote = (key: NoteDenomKey, val: string) => {
    setNotes(prev => ({ ...prev, [key]: parseInt(val) || 0 }));
  };

  const updateForm = (field: keyof typeof form, value: string) => {
    setForm(prev => ({ ...prev, [field]: value }));
  };

  // §7 Wave 1: supplier picker has "Other / Unknown" pinned to the top so the
  // sentinel option is unmissable. The rest are alphabetised.
  const sortedSuppliers = useMemo<CashExpenseSupplier[]>(() => {
    const list = supplierPicker ?? [];
    const other = list.find(s => s.name === OTHER_UNKNOWN_NAME);
    const rest = list
      .filter(s => s.name !== OTHER_UNKNOWN_NAME)
      .sort((a, b) => a.name.localeCompare(b.name));
    return other ? [other, ...rest] : rest;
  }, [supplierPicker]);

  const draftSupplier = useMemo<CashExpenseSupplier | null>(() => {
    if (!draftSupplierId) return null;
    return sortedSuppliers.find(s => s.id === draftSupplierId) ?? null;
  }, [draftSupplierId, sortedSuppliers]);

  const draftIsOther = draftSupplier?.name === OTHER_UNKNOWN_NAME;

  const draftAmountNum = num(draftAmount);
  const draftGstEstimate = useMemo(() => {
    if (!draftSupplier || draftAmountNum <= 0) return 0;
    const rate = draftSupplier.defaultGstRate ?? 0;
    return rate > 0 ? Math.round((draftAmountNum * rate / 100 / 11) * 100) / 100 : 0;
  }, [draftAmountNum, draftSupplier]);

  const memoTrimmed = draftMemo.trim();
  const canAddCashExpense =
    !!draftSupplier &&
    draftAmountNum > 0 &&
    (!draftIsOther || memoTrimmed.length >= 3);

  const addCashExpense = () => {
    if (!canAddCashExpense || !draftSupplier) return;
    setCashExpenses(prev => [
      ...prev,
      {
        supplierId: draftSupplier.id,
        supplierName: draftSupplier.name,
        defaultGstRate: draftSupplier.defaultGstRate ?? 0,
        amount: draftAmountNum,
        memo: memoTrimmed,
        gstEstimate: draftGstEstimate,
      },
    ]);
    setDraftSupplierId("");
    setDraftAmount("");
    setDraftMemo("");
    setAdding(false);
  };

  const removeCashExpense = (index: number) => {
    setCashExpenses(prev => prev.filter((_, i) => i !== index));
  };

  const submitMutation = useMutation({
    mutationFn: async () => {
      const closingData = {
        storeId, date,
        staffNames: displayName,
        previousFloat: num(form.previousFloat),
        salesTotal: num(form.salesTotal),
        cashSales: num(form.cashSales),
        // §7 Wave 1 Day 6: cashOut is now derived from the Cash Expenses list,
        // so the admin Cash & Close page surfaces the supplier-level total
        // without keeping a redundant free-text input on the mobile form.
        cashOut: cashExpenseTotal,
        nextFloat: num(form.nextFloat),
        actualCashCounted: totalCounted,
        differenceAmount,
        creditAmount: expectedCredit,
        ubereatsAmount: num(form.ubereatsAmount),
        doordashAmount: num(form.doordashAmount),
        notes: form.notes || null,
      };
      const closeFormData = {
        storeId, date,
        submittedBy: portalSession?.id ?? null,
        submitterName: displayName,
        envelopeAmount: expectedCredit,
        totalCalculated: totalCounted,
        // numberOfReceipts dropped from the mobile form; column defaults to 0.
        notes: form.notes || null,
        ...notes,
        coin2Count: 0, coin1Count: 0, coin050Count: 0, coin020Count: 0, coin010Count: 0, coin005Count: 0,
      };
      await apiRequest("POST", "/api/daily-closings", closingData);
      await apiRequest("POST", "/api/daily-close-forms", closeFormData);

      // §7 Wave 1: persist any cash expenses the employee logged. Posted after
      // the close form succeeds so a failed close doesn't leave orphan ledger
      // rows. Each row is independent — partial failures surface in toasts but
      // don't roll back the close itself.
      const cashFailures: string[] = [];
      for (const row of cashExpenses) {
        try {
          await apiRequest("POST", "/api/cash-expenses", {
            storeId,
            supplierId: row.supplierId,
            amount: row.amount,
            expenseDate: date,
            memo: row.memo || null,
            enteredBy: portalSession?.id ?? null,
          });
        } catch (err) {
          cashFailures.push(`${row.supplierName} $${row.amount.toFixed(2)}`);
        }
      }
      return { cashFailures };
    },
    onSuccess: ({ cashFailures }) => {
      queryClient.invalidateQueries({ queryKey: ["/api/daily-closings"] });
      queryClient.invalidateQueries({ queryKey: ["/api/daily-close-forms"] });
      queryClient.invalidateQueries({ queryKey: ["/api/cash-expenses"] });
      queryClient.invalidateQueries({ queryKey: ["/api/cash-expenses/summary"] });
      setSubmitted(true);
      if (cashFailures.length > 0) {
        toast({
          title: "Daily close sent, but some cash-out lines were not saved",
          description: `Not saved: ${cashFailures.join(", ")}. Tell your manager so they can be added.`,
          variant: "destructive",
        });
      } else {
        toast({ title: "Daily close sent" });
      }
    },
    onError: () => {
      toast({ title: "Could not send the daily close. Try again.", variant: "destructive" });
    },
  });

  const resetForm = () => {
    setSubmitted(false);
    setForm({ previousFloat: "", salesTotal: "", cashSales: "", nextFloat: "", ubereatsAmount: "", doordashAmount: "", notes: "" });
    setNotes(emptyNotes());
    setCashExpenses([]);
    setDraftSupplierId("");
    setDraftAmount("");
    setDraftMemo("");
    if (assignedStores.length !== 1) setStoreId("");
  };


  if (storesLoading) {
    return (
      <MobileLayout title="Daily close" backUrl="/m/portal">
        <div className="flex flex-col gap-3">
          {[0, 1].map(i => <div key={i} className="h-20 animate-pulse rounded-2xl bg-[#f2f2f2]" />)}
        </div>
      </MobileLayout>
    );
  }

  if (submitted) {
    return (
      <MobileLayout title="Daily close" backUrl="/m/portal">
        <div className="rounded-[20px] bg-[#f5f5f5] px-6 py-10 text-center text-[#222222]">
          <CheckCircle2 className="mx-auto mb-4 h-14 w-14" strokeWidth={1.6} />
          <h2 className="mb-2 text-[24px] font-bold tracking-[-0.44px]" data-testid="text-success-title">Sent</h2>
          <p className="mb-6 text-[14.5px] text-[#6a6a6a]">The daily close has been recorded.</p>
          <button type="button" className="h-12 w-full rounded-full bg-[#222222] text-[16px] font-semibold text-white" onClick={resetForm} data-testid="button-new-close">Send another</button>
        </div>
      </MobileLayout>
    );
  }

  const isMultiStore = assignedStores.length >= 2;
  const storeName = assignedStores.find(s => s.id === storeId)?.name ?? (assignedStores.length === 0 ? "No store assigned" : "");
  const dateLabel = date ? new Date(date + "T00:00:00").toLocaleDateString("en-AU", { weekday: "short", day: "numeric", month: "short" }).replace(",", "") : "";

  // Required: store, date, and the core money fields. An empty box is not zero — the person must type "0".
  // Cash out is not required; it comes from the list below.
  const requiredFilled = form.previousFloat !== "" && form.salesTotal !== "" && form.cashSales !== "" && form.nextFloat !== "";
  const canSubmit = !!storeId && !!date && requiredFilled && !submitMutation.isPending;
  const state = differenceAmount > 0.005 ? "short" : differenceAmount < -0.005 ? "over" : "right";

  return (
    <MobileLayout title="Daily close" backUrl="/m/portal">
      <AppHeader title="Daily close" sub={[storeName, dateLabel].filter(Boolean).join(" · ")} />
      <div className="flex flex-col gap-7 pb-28 text-[#222222]">

        {/* Store (only when the person works at more than one) and the day being closed */}
        <div className="flex flex-wrap items-center gap-2">
          {isMultiStore && assignedStores.map(store => (
            <button key={store.id} type="button" onClick={() => setStoreId(store.id)} data-testid={`button-store-${store.id}`}
              className={`h-10 rounded-full px-4 text-[15px] font-semibold transition-colors ${storeId === store.id ? "bg-[#222222] text-white" : "bg-[#f2f2f2] text-[#555555]"}`}>
              {store.name}
            </button>
          ))}
          <Input id="date" type="date" value={date} onChange={(e) => setDate(e.target.value)} aria-label="Date" data-testid="input-date"
            className="ml-auto h-10 w-auto rounded-full border-0 bg-[#f2f2f2] px-4 text-[15px] font-medium" />
        </div>

        <section>
          <p className={HEAD}>Sales today</p>
          <div className="grid grid-cols-2 gap-2.5">
            <Tile label="POS sales" value={form.salesTotal} onChange={v => updateForm("salesTotal", v)} testId="input-salesTotal" />
            <Tile label="of that, cash" value={form.cashSales} onChange={v => updateForm("cashSales", v)} testId="input-cashSales" />
            <Tile label="Uber Eats" value={form.ubereatsAmount} onChange={v => updateForm("ubereatsAmount", v)} testId="input-ubereats" />
            <Tile label="DoorDash" value={form.doordashAmount} onChange={v => updateForm("doordashAmount", v)} testId="input-doordash" />
          </div>
          <p className={HINT}>POS sales is today's total on the till, cash and card together. "Of that, cash" is only the cash part.</p>
        </section>

        <section>
          <p className={HEAD}>Float</p>
          <div className="grid grid-cols-2 gap-2.5">
            <Tile label="At the start" value={form.previousFloat} onChange={v => updateForm("previousFloat", v)} testId="input-previousFloat" />
            <Tile label="Left for tomorrow" value={form.nextFloat} onChange={v => updateForm("nextFloat", v)} testId="input-nextFloat" />
          </div>
          <p className={HINT}>At the start is the float carried over from yesterday's close. Left for tomorrow stays in the till.</p>
        </section>

        <section>
          <p className={HEAD}>Cash out</p>
          {cashExpenses.map((row, i) => (
            <div key={i} className="flex items-start gap-2 border-b border-black/[0.08] py-2.5" data-testid={`cash-expense-row-${i}`}>
              <div className="min-w-0 flex-1">
                <div className="flex items-baseline justify-between gap-2">
                  <span className="truncate text-[15.5px] font-semibold">{row.supplierName}</span>
                  <span className="text-[15.5px] font-semibold tabular-nums">{money(row.amount)}</span>
                </div>
                {row.memo && <p className="text-[13px] text-[#6a6a6a]">{row.memo}</p>}
                <p className="text-[12px] text-[#6a6a6a] tabular-nums">GST estimate {money(row.gstEstimate)} ({row.defaultGstRate}%)</p>
              </div>
              <button type="button" onClick={() => removeCashExpense(i)} aria-label="Remove" data-testid={`button-remove-cash-expense-${i}`}
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-[#6a6a6a]"><Trash2 className="h-4 w-4" /></button>
            </div>
          ))}
          {cashExpenses.length > 0 && (
            <p className="flex justify-between py-2.5 text-[14px] text-[#555555]">
              <span>{cashExpenses.length} item{cashExpenses.length === 1 ? "" : "s"} · GST about {money(cashExpenseGstTotal)}</span>
              <b className="text-[15.5px] font-semibold text-[#222222] tabular-nums">{money(cashExpenseTotal)}</b>
            </p>
          )}

          {!adding ? (
            <button type="button" onClick={() => setAdding(true)} data-testid="button-open-cash-expense"
              className="flex w-full items-center gap-3 border-b border-black/[0.08] py-3 text-left text-[16px] font-semibold">
              <Plus className="h-5 w-5" />Add something paid in cash
            </button>
          ) : (
            <div className="mt-1 flex flex-col gap-3 rounded-2xl bg-[#f5f5f5] p-3.5">
              <Popover open={supplierPickerOpen} onOpenChange={setSupplierPickerOpen}>
                <PopoverTrigger asChild>
                  <Button type="button" variant="outline" role="combobox" aria-expanded={supplierPickerOpen} data-testid="button-cash-expense-supplier"
                    className={`h-11 w-full justify-between bg-white px-3 text-[15px] font-normal ${draftSupplier ? "" : "text-[#9a9a9a]"}`}>
                    <span className="truncate">{draftSupplier ? draftSupplier.name : "Choose a supplier…"}</span>
                    <ChevronsUpDown className="h-4 w-4 shrink-0 text-[#6a6a6a]" />
                  </Button>
                </PopoverTrigger>
                <PopoverContent className="p-0" style={{ width: "var(--radix-popover-trigger-width)" }}>
                  <Command>
                    <CommandInput placeholder="Search suppliers…" data-testid="input-cash-expense-supplier-search" />
                    <CommandList>
                      <CommandEmpty>No supplier found. Use "Other / Unknown" if it's not listed.</CommandEmpty>
                      <CommandGroup>
                        {sortedSuppliers.map(s => {
                          const isOther = s.name === OTHER_UNKNOWN_NAME;
                          return (
                            <CommandItem key={s.id} value={s.name} onSelect={() => { setDraftSupplierId(s.id); setSupplierPickerOpen(false); }} data-testid={`option-cash-expense-supplier-${s.id}`}>
                              <Check className={`mr-2 h-4 w-4 ${draftSupplierId === s.id ? "opacity-100" : "opacity-0"}`} />
                              <span className={isOther ? "font-semibold" : ""}>{s.name}</span>
                              {isOther && <span className="ml-auto text-[11px] text-amber-700">needs a note</span>}
                            </CommandItem>
                          );
                        })}
                      </CommandGroup>
                    </CommandList>
                  </Command>
                </PopoverContent>
              </Popover>
              <div className="grid grid-cols-2 gap-2.5">
                <Input id="cashExpenseAmount" type="text" inputMode="decimal" value={draftAmount} onChange={(e) => setDraftAmount(e.target.value)} placeholder="Amount $" aria-label="Amount" className="h-11 bg-white text-base" data-testid="input-cash-expense-amount" />
                <div className="flex h-11 items-center rounded-md px-1 text-[13.5px] text-[#6a6a6a] tabular-nums">
                  {draftSupplier && draftAmountNum > 0 ? `GST estimate ${money(draftGstEstimate)} (${draftSupplier.defaultGstRate}%)` : "GST estimate —"}
                </div>
              </div>
              <div>
                <Input id="cashExpenseMemo" type="text" value={draftMemo} onChange={(e) => setDraftMemo(e.target.value)} aria-label="Note"
                  placeholder={draftIsOther ? "Where and what did you buy? (needed for Other)" : "Short note (optional)"} className="h-11 bg-white text-base" data-testid="input-cash-expense-memo" />
                {draftIsOther && memoTrimmed.length > 0 && memoTrimmed.length < 3 && <p className="mt-1 text-[12px] text-amber-700">At least 3 characters.</p>}
              </div>
              <div className="flex gap-2">
                <button type="button" className="h-11 flex-1 rounded-full text-[15px] font-medium text-[#555555]" onClick={() => setAdding(false)} data-testid="button-cancel-cash-expense">Cancel</button>
                <button type="button" className="h-11 flex-1 rounded-full bg-[#222222] text-[15px] font-semibold text-white disabled:bg-[#e4e4e4] disabled:text-[#9a9a9a]" onClick={addCashExpense} disabled={!canAddCashExpense} data-testid="button-add-cash-expense">Add</button>
              </div>
            </div>
          )}
          <p className={HINT}>Things bought today with cash from the till. The owner checks these for GST.</p>
        </section>

        <section>
          <p className={HEAD}>Count the notes</p>
          <div className="grid grid-cols-5 gap-2">
            {NOTE_DENOMS.map(d => (
              <label key={d.key} className="block rounded-2xl bg-[#f5f5f5] pb-1.5 pt-2 text-center">
                <span className="block text-[13px] text-[#555555]">{d.label}</span>
                <Input type="tel" inputMode="numeric" pattern="[0-9]*" value={notes[d.key] || ""} placeholder="0" onChange={(e) => updateNote(d.key, e.target.value.replace(/\D/g, ""))} data-testid={`input-${d.key}`}
                  className="h-9 border-0 bg-transparent px-0 text-center text-[20px] font-bold tabular-nums shadow-none placeholder:text-[#b0b0b0] focus-visible:ring-0 focus-visible:ring-offset-0" />
              </label>
            ))}
          </div>

          <div className="mt-3 flex items-baseline justify-between border-b border-black/[0.08] py-2.5 text-[16px]">
            <span>Should be in the envelope</span>
            <span className="tabular-nums" data-testid="text-expected-credit">{money(expectedCredit)}</span>
          </div>
          <div className="flex items-baseline justify-between py-2.5 text-[16px] font-semibold">
            <span>Counted cash</span>
            <span className="tabular-nums" data-testid="text-counted-total">{money(totalCounted)}</span>
          </div>
          <div className={`mt-1 flex items-center justify-between rounded-[20px] px-5 py-4 ${state === "short" ? "bg-red-50 text-red-700" : state === "over" ? "bg-green-50 text-green-700" : "bg-[#f5f5f5]"}`} data-testid="text-difference">
            <span className="text-[15px] font-semibold">{state === "short" ? "Short" : state === "over" ? "Over" : "Cash right"}</span>
            <span className="text-[26px] font-bold tracking-[-0.4px] tabular-nums">{money(Math.abs(differenceAmount))}</span>
          </div>
          <p className={HINT}>Should be in the envelope = float at the start + cash sales − cash out − float left for tomorrow.</p>
          {differenceAmount > 20.005 && (
            <div className="mt-3 flex gap-2.5 rounded-2xl border border-red-300 bg-red-50 px-3.5 py-3 text-[13.5px] leading-snug text-red-700" data-testid="warning-shortage-major">
              <AlertTriangle className="mt-0.5 h-[18px] w-[18px] shrink-0" />
              <span><b>Report to your manager immediately.</b> This difference is recorded in your close, and you may be asked to verify it.</span>
            </div>
          )}
        </section>

        <section>
          <p className={HEAD}>Note for the manager</p>
          <Textarea id="notes" value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} placeholder="Anything to add (optional)" className="text-base" data-testid="input-notes" />
          <p className={HINT}>On the envelope, write only the date — nothing else is needed.</p>
        </section>
      </div>

      {/* Fixed send bar. Solid background: iOS Safari mis-places a fixed bar that has a backdrop blur. */}
      <div className="fixed inset-x-0 z-40 border-t border-black/[0.08] bg-white px-4 pt-3" /* above the bottom navigation, which then owns the home-indicator room */
        style={{ bottom: "var(--bottom-nav, 0px)", paddingBottom: "max(12px, calc(12px + env(safe-area-inset-bottom) - var(--bottom-nav, 0px)))" }}>
        {!canSubmit && !submitMutation.isPending && (
          <p className="mb-2 text-center text-[12.5px] text-[#6a6a6a]" data-testid="text-submit-hint">
            {!storeId ? "Choose the store first." : "Fill in POS sales, the cash part and both floats (type 0 if none)."}
          </p>
        )}
        <button type="button" onClick={() => submitMutation.mutate()} disabled={!canSubmit} data-testid="button-submit"
          className="flex h-14 w-full items-center justify-center rounded-full bg-[#ef4444] text-[17px] font-semibold text-white transition-transform active:scale-[0.98] disabled:bg-[#f2f2f2] disabled:text-[#9a9a9a]">
          {submitMutation.isPending && <Loader2 className="mr-2 h-5 w-5 animate-spin" />}
          Send daily close
        </button>
      </div>
    </MobileLayout>
  );
}
