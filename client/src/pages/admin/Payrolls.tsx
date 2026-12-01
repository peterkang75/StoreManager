import { useState, useCallback, useRef, useEffect, useMemo } from "react";
import { Link } from "wouter";
import { useQuery, useMutation } from "@tanstack/react-query";
import { AdminLayout } from "@/components/layouts/AdminLayout";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Checkbox } from "@/components/ui/checkbox";
import { Skeleton } from "@/components/ui/skeleton";
import { useToast } from "@/hooks/use-toast";
import {
  DollarSign,
  Save,
  Printer,
  FileSpreadsheet,
  ChevronDown,
  ChevronUp,
  ChevronLeft,
  ChevronRight,
  Search,
  User,
  RotateCcw,
  Landmark,
  CheckCircle2,
  Circle,
  ArrowRightLeft,
  Copy,
  Lock,
  LockOpen,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { CashBalances } from "@/components/CashBalances";
import { ConvertForm } from "@/components/ConvertForm";
import type { Store, Employee, Payroll } from "@shared/schema";
import { storeColorFor } from "@shared/storeColors";
import { Calculator } from "lucide-react";
import type { EnrichedTimesheet } from "@/components/attendance/attendanceModel";
import { DiffCell, HistoryModal, groupByEmployee } from "@/pages/admin/Timesheets";

const CASH_DENOMINATIONS = [100, 50, 20, 10, 5] as const;

function CashCounter() {
  const [open, setOpen] = useState(false);
  const [counts, setCounts] = useState<Record<number, number>>({});

  const total = CASH_DENOMINATIONS.reduce(
    (sum, d) => sum + (counts[d] || 0) * d,
    0,
  );

  const handleChange = (denom: number, val: string) => {
    const n = parseInt(val) || 0;
    setCounts((prev) => ({ ...prev, [denom]: n }));
  };

  const handleReset = () => setCounts({});

  return (
    <Card>
      <div
        className="flex items-center gap-2 px-3 py-1.5 cursor-pointer select-none"
        onClick={() => setOpen((v) => !v)}
        data-testid="button-toggle-cash-counter"
      >
        <Calculator className="h-3.5 w-3.5 text-muted-foreground" />
        <span className="text-sm font-semibold">Cash Counter</span>
        {total > 0 && (
          <Badge variant="secondary" className="ml-1">
            ${total.toLocaleString()}
          </Badge>
        )}
        {open ? (
          <ChevronUp className="h-3.5 w-3.5 ml-auto text-muted-foreground" />
        ) : (
          <ChevronDown className="h-3.5 w-3.5 ml-auto text-muted-foreground" />
        )}
      </div>
      {open && (
        <CardContent className="pt-0 pb-3">
          <div className="flex items-end gap-3 flex-wrap">
            {CASH_DENOMINATIONS.map((d) => (
              <div key={d} className="space-y-1">
                <Label className="text-xs text-muted-foreground">
                  ${d}{(counts[d] || 0) > 0 && (
                    <span className="text-foreground font-medium"> / ${((counts[d] || 0) * d).toLocaleString()}</span>
                  )}
                </Label>
                <Input
                  type="number"
                  min="0"
                  className="w-20 text-center"
                  value={counts[d] || ""}
                  onChange={(e) => handleChange(d, e.target.value)}
                  onWheel={(e) => (e.target as HTMLInputElement).blur()}
                  placeholder="0"
                  data-testid={`input-cash-count-${d}`}
                />
              </div>
            ))}
            <div className="flex items-center gap-2 ml-2">
              <span
                className="text-lg font-bold font-mono"
                data-testid="text-cash-counter-total"
              >
                ${total.toLocaleString("en-AU", { minimumFractionDigits: 2 })}
              </span>
              <Button
                size="icon"
                variant="ghost"
                onClick={handleReset}
                data-testid="button-reset-cash-counter"
              >
                <RotateCcw className="h-3.5 w-3.5" />
              </Button>
            </div>
          </div>
        </CardContent>
      )}
    </Card>
  );
}

// Fixed fortnightly pay-cycle anchored to March 23, 2026 (Mon) as the first day
// of a known cycle. Every 14 days from this anchor is a new pay period.
// Example cycles:
//   Mar 23 – Apr 5   (cycle 0)
//   Apr  6 – Apr 19  (cycle 1)
//   Apr 20 – May  3  (cycle 2)  …
const PAY_CYCLE_ANCHOR = new Date(2026, 2, 23); // March 23, 2026 — local midnight

function fmtYMD(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function getCurrentPayCycle(): { start: string; end: string } {
  // Use AEDT "today" so the cycle boundary flips at midnight Sydney time.
  const todayStr = new Date().toLocaleDateString("en-CA", { timeZone: "Australia/Sydney" });
  const today = new Date(todayStr + "T00:00:00"); // local midnight
  const MS_PER_DAY = 24 * 60 * 60 * 1000;
  const daysSinceAnchor = Math.floor((today.getTime() - PAY_CYCLE_ANCHOR.getTime()) / MS_PER_DAY);
  const cycleIndex = Math.floor(daysSinceAnchor / 14);
  const cycleStart = new Date(PAY_CYCLE_ANCHOR);
  cycleStart.setDate(PAY_CYCLE_ANCHOR.getDate() + cycleIndex * 14);
  const cycleEnd = new Date(cycleStart);
  cycleEnd.setDate(cycleStart.getDate() + 13);
  return { start: fmtYMD(cycleStart), end: fmtYMD(cycleEnd) };
}

// Keep for backward-compat with any callers — now delegates to the fixed cycle.
function getLastFortnight(): { start: string; end: string } {
  return getCurrentPayCycle();
}

// Previous (just-closed) pay cycle — used as the default period because payroll
// work is almost always done against the cycle that just ended, not the current one.
function getPreviousPayCycle(): { start: string; end: string } {
  const cur = getCurrentPayCycle();
  const start = new Date(cur.start + "T00:00:00");
  start.setDate(start.getDate() - 14);
  const end = new Date(start);
  end.setDate(start.getDate() + 13);
  return { start: fmtYMD(start), end: fmtYMD(end) };
}

function calculatePaygTax(fortnightlyGross: number): number {
  if (fortnightlyGross < 722) return 0;
  const x = fortnightlyGross + 0.99;

  const brackets: [number, number, number][] = [
    [1730, 0.16, 116.33],
    [5192, 0.32, 354.31],
    [Infinity, 0.39, 717.77],
  ];

  for (const [upper, a, b] of brackets) {
    if (fortnightlyGross < upper) {
      return Math.max(0, Math.round(a * x - b));
    }
  }
  return 0;
}

const SUPER_RATE = 0.115;

interface PayrollRow {
  employeeId: string;
  employeeName: string;
  payrollId: string | null;
  hours: number;
  rate: number;
  fixedAmount: number;
  calculatedAmount: number;
  adjustment: number;
  adjustmentReason: string;
  totalWithAdjustment: number;
  grossAmount: number;
  cashAmount: number;
  taxAmount: number;
  superAmount: number;
  bankDepositAmount: number;
  persistentMemo: string;
  lastEditedField: "gross" | "cash" | null;
  taxOverridden: boolean;
  isCover: boolean;
  // Intercompany settlement fields
  isIntercompany: boolean;
  intercompanyAmount: number; // apportioned share of the fixed salary this store owes
  totalAllStoreHours: number; // for display (ratio denominator)
  // Dual-role: employee has a global fixed salary but is paid hourly at THIS store
  isDualRole: boolean;
  // Set once an Automation Rule prefilled the adjustment, so a manager clearing it sticks
  autoRuleApplied?: boolean;
}

type PayrollAdjRule = {
  actionType: string;
  frequency: string;
  isActive: boolean;
  targetEmployeeId: string | null;
  targetStoreId: string | null;
  payload: { amount?: number | string; reason?: string };
};

// The fortnight paid out around a month's first week: its end date falls from
// 5 days before to 8 days after the 1st (a 14-day window, so exactly one per month).
function isFirstWeekPayPeriod(periodEnd: string): boolean {
  const end = new Date(periodEnd + "T00:00:00");
  for (let off = -8; off <= 5; off++) {
    const d = new Date(end);
    d.setDate(end.getDate() + off);
    if (d.getDate() === 1) return true;
  }
  return false;
}

type ApprovedShift = EnrichedTimesheet;

function roundTo5(v: number): number {
  return Math.round(v / 5) * 5;
}

// Merge a stored draft's manager-typed fields onto a freshly-computed row.
// API-sourced fields (hours, rate, fixedAmount, isCover/Intercompany/DualRole, names)
// always come from `fresh` so that newly approved shifts, rate changes, or
// employee attribute updates surface immediately. Manager-authored inputs
// (adjustment, memo, manual gross/cash split, tax override) are preserved.
function mergeDraftOverManagerInputs(fresh: PayrollRow, prior: PayrollRow): PayrollRow {
  // An untouched prior draft (no adjustment, no reason, never auto-filled) lets a
  // newly matching Automation Rule fill in; anything the manager typed wins.
  const keepPriorAdj = prior.autoRuleApplied || prior.adjustment !== 0 || !!prior.adjustmentReason;
  const merged: PayrollRow = {
    ...fresh,
    adjustment: keepPriorAdj ? prior.adjustment : fresh.adjustment,
    adjustmentReason: keepPriorAdj ? prior.adjustmentReason : fresh.adjustmentReason,
    autoRuleApplied: prior.autoRuleApplied || fresh.autoRuleApplied,
    persistentMemo: prior.persistentMemo,
    taxOverridden: prior.taxOverridden,
    lastEditedField: prior.lastEditedField,
  };
  if (prior.taxOverridden) merged.taxAmount = prior.taxAmount;
  if (prior.lastEditedField === "gross") merged.grossAmount = prior.grossAmount;
  if (prior.lastEditedField === "cash") merged.cashAmount = prior.cashAmount;
  return recalcRow(merged);
}

function recalcRow(row: PayrollRow, changedField?: string): PayrollRow {
  const r = { ...row };
  r.calculatedAmount = r.fixedAmount > 0 ? r.fixedAmount : r.hours * r.rate;
  r.totalWithAdjustment = r.calculatedAmount + r.adjustment;

  if (changedField === "grossAmount") {
    r.cashAmount = roundTo5(Math.max(0, r.totalWithAdjustment - r.grossAmount));
    r.lastEditedField = "gross";
  } else if (changedField === "cashAmount") {
    r.grossAmount = Math.max(0, r.totalWithAdjustment - r.cashAmount);
    r.lastEditedField = "cash";
  } else if (r.lastEditedField === "gross") {
    r.cashAmount = roundTo5(Math.max(0, r.totalWithAdjustment - r.grossAmount));
  } else if (r.lastEditedField === "cash") {
    r.grossAmount = Math.max(0, r.totalWithAdjustment - r.cashAmount);
  } else {
    r.cashAmount = roundTo5(r.totalWithAdjustment);
    r.grossAmount = 0;
  }

  r.superAmount = Math.round(r.grossAmount * SUPER_RATE * 100) / 100;

  if (changedField === "taxAmount") {
    r.taxOverridden = true;
  } else if (!r.taxOverridden) {
    r.taxAmount = calculatePaygTax(r.grossAmount);
  }

  r.bankDepositAmount = Math.max(0, r.grossAmount - r.taxAmount);

  return r;
}

// Each store+period combination gets its own sessionStorage key.
// Format: payrollDraft_${storeId}_${periodStart}_${periodEnd}
const ssKeyFor = (ctxKey: string) =>
  `payrollDraft_${ctxKey.replace(/\|/g, "_")}`;

const PERIOD_SS_KEY = "payroll_selected_period";

export function AdminPayrolls() {
  const { toast } = useToast();
  const fortnight = getPreviousPayCycle();

  // Restore previously selected period from sessionStorage so HMR / navigation
  // doesn't silently reset it back to the default cycle.
  // Validates that the saved start date aligns with the fixed anchor cycle grid.
  const restoredPeriod = (() => {
    try {
      const saved = sessionStorage.getItem(PERIOD_SS_KEY);
      if (saved) {
        const parsed = JSON.parse(saved) as { start: string; end: string };
        if (/^\d{4}-\d{2}-\d{2}$/.test(parsed.start) && /^\d{4}-\d{2}-\d{2}$/.test(parsed.end)) {
          // Confirm the saved start aligns to the fixed cycle grid (multiple of 14 from anchor).
          const savedStart = new Date(parsed.start + "T00:00:00");
          const daysDiff = Math.round((savedStart.getTime() - PAY_CYCLE_ANCHOR.getTime()) / (24 * 60 * 60 * 1000));
          if (daysDiff % 14 === 0) return parsed; // valid cycle boundary
        }
      }
    } catch { /* ignore */ }
    return null;
  })();
  const [periodStart, setPeriodStart] = useState<string>(restoredPeriod?.start ?? fortnight.start);
  const [periodEnd, setPeriodEnd] = useState<string>(restoredPeriod?.end ?? fortnight.end);
  const [selectedStoreId, setSelectedStoreId] = useState("");
  // Global draft state: keyed by ctxKey (`${storeId}|${periodStart}|${periodEnd}`) then employeeId.
  // Each ctxKey is lazily hydrated from its own sessionStorage key on first navigation.
  // Start with empty — individual keys are loaded on demand in the isNewContext effect.
  const [payrollDrafts, setPayrollDrafts] = useState<
    Record<string, Record<string, PayrollRow>>
  >({});
  const [selectedEmployeeId, setSelectedEmployeeId] = useState<string>("");
  // ctxKey (`${storeId}|${periodStart}|${periodEnd}`) the admin has intentionally
  // unlocked for correcting an already-saved past period. Navigating to another
  // store/period re-locks automatically (key no longer matches); a successful save
  // also resets it. Empty string = nothing unlocked.
  const [unlockedCtxKey, setUnlockedCtxKey] = useState<string>("");
  // Tracks which store+period the drafts were initialised for
  const draftContextKey = useRef<string>("");
  const [convertOpen, setConvertOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const listRef = useRef<HTMLDivElement>(null);
  const [globalNote, setGlobalNote] = useState("");
  const [noteLoaded, setNoteLoaded] = useState(false);
  const [bankTrackerOpen, setBankTrackerOpen] = useState(false);
  // Click-to-filter on the per-store total cards inside the tracker modal.
  // null = show all stores; otherwise restrict the list to the named store.
  const [trackerStoreFilter, setTrackerStoreFilter] = useState<string | null>(null);
  // Captures currentCtxKey at the moment save is triggered — prevents stale-closure issues in onSuccess
  const savingCtxKeyRef = useRef<string>("");

  // §6.3.12 Back-pay state: modal open + selected shift IDs per employee
  const [backPayModalOpen, setBackPayModalOpen] = useState(false);
  const [backPaySelections, setBackPaySelections] = useState<Record<string, Set<string>>>({});
  // PENDING-shifts pre-save warning (Q3)
  const [pendingWarningOpen, setPendingWarningOpen] = useState(false);
  const [pendingProceed, setPendingProceed] = useState<(() => void) | null>(null);

  const { data: stores, isLoading: storesLoading } = useQuery<Store[]>({
    queryKey: ["/api/stores"],
  });

  const { data: cashBalances } = useQuery<Record<string, number>>({
    queryKey: ["/api/finance/balances"],
  });

  // One-time migration: nuke ALL old draft data so ghost drafts from the previous
  // single-key architecture never influence balances again.
  useEffect(() => {
    if (!sessionStorage.getItem("payroll_draft_v2_init")) {
      sessionStorage.clear();
      sessionStorage.setItem("payroll_draft_v2_init", "1");
    }
  }, []);

  // Persist selected period so page reload / HMR does not silently reset it.
  useEffect(() => {
    try {
      sessionStorage.setItem(PERIOD_SS_KEY, JSON.stringify({ start: periodStart, end: periodEnd }));
    } catch { /* ignore */ }
  }, [periodStart, periodEnd]);

  // Sync drafts to sessionStorage — each ctxKey gets its OWN key so periods are
  // perfectly isolated and switching stores never overwrites another period's data.
  useEffect(() => {
    for (const [ctxKey, drafts] of Object.entries(payrollDrafts)) {
      try {
        sessionStorage.setItem(ssKeyFor(ctxKey), JSON.stringify(drafts));
      } catch {}
    }
  }, [payrollDrafts]);

  // Stable context key for the current store+period combination
  const currentCtxKey =
    selectedStoreId && periodStart && periodEnd
      ? `${selectedStoreId}|${periodStart}|${periodEnd}`
      : "";
  // The slice of payrollDrafts that belongs to the currently viewed store+period
  const currentDrafts = payrollDrafts[currentCtxKey] ?? {};

  const storeOrder = ["sushi", "sandwich", "ho"];
  const activeInternalStores = (stores || [])
    .filter(
      // HO is switched off elsewhere but still runs payroll.
      (s) => (s.active || s.name.toLowerCase() === "ho") && !s.isExternal && s.name.toLowerCase() !== "trading",
    )
    .sort((a, b) => {
      const ai = storeOrder.indexOf(a.name.toLowerCase());
      const bi = storeOrder.indexOf(b.name.toLowerCase());
      return (ai === -1 ? 99 : ai) - (bi === -1 ? 99 : bi);
    });

  useEffect(() => {
    if (activeInternalStores.length > 0 && !selectedStoreId) {
      setSelectedStoreId(activeInternalStores[0].id);
    }
  }, [activeInternalStores, selectedStoreId]);

  const selectedStore = stores?.find((s) => s.id === selectedStoreId);

  useEffect(() => {
    if (selectedStore && !noteLoaded) {
      setGlobalNote(selectedStore.globalPayrollNote || "");
      setNoteLoaded(true);
    }
  }, [selectedStore, noteLoaded]);

  const handleStoreChange = (storeId: string) => {
    setSelectedStoreId(storeId);
    const store = stores?.find((s) => s.id === storeId);
    setGlobalNote(store?.globalPayrollNote || "");
    setSelectedEmployeeId("");
    draftContextKey.current = ""; // force re-init check for new store's ctx
  };

  const { data: currentData, isLoading: dataLoading } = useQuery<
    { employee: Employee; payroll: Payroll | null }[]
  >({
    queryKey: [
      "/api/payrolls/current",
      selectedStoreId,
      periodStart,
      periodEnd,
    ],
    queryFn: async () => {
      if (!selectedStoreId || !periodStart || !periodEnd) return [];
      const params = new URLSearchParams({
        store_id: selectedStoreId,
        period_start: periodStart,
        period_end: periodEnd,
      });
      const res = await fetch(`/api/payrolls/current?${params}`);
      if (!res.ok) throw new Error("Failed to fetch");
      return res.json();
    },
    enabled: !!selectedStoreId && !!periodStart && !!periodEnd,
  });

  const { data: approvedShifts = [] } = useQuery<ApprovedShift[]>({
    queryKey: ["/api/admin/approvals", "ALL"],
    queryFn: () =>
      fetch("/api/admin/approvals?status=ALL").then((r) => r.json()),
    staleTime: 30000,
  });

  // Automation Rules (Payroll Adjustment, Monthly First Week) prefill unsaved drafts.
  // ADMIN-only endpoint: for other roles the query fails and nothing is prefilled.
  const { data: automationRules = [] } = useQuery<PayrollAdjRule[]>({
    queryKey: ["/api/automation-rules"],
    queryFn: async () => {
      const res = await fetch("/api/automation-rules");
      return res.ok ? res.json() : [];
    },
    staleTime: 60000,
  });

  // §6.3.12 Back-pay candidates — shifts approved AFTER their period's payroll was created.
  type BackPayShift = {
    shiftTimesheetId: string;
    date: string;
    actualStartTime: string;
    actualEndTime: string;
    hours: number;
    amount: number;
    approvedAt: string;
  };
  type BackPayCandidateGroup = {
    employeeId: string;
    employeeName: string;
    storeId: string;
    rate: number;
    isFixedSalary: boolean;
    originalPayrollId: string;
    originalPeriodStart: string;
    originalPeriodEnd: string;
    payrollCreatedAt: string;
    shifts: BackPayShift[];
    totalHours: number;
    totalAmount: number;
  };
  const { data: backPayCandidates = [], refetch: refetchBackPay } = useQuery<BackPayCandidateGroup[]>({
    queryKey: ["/api/payrolls/back-pay-candidates", selectedStoreId, periodStart, periodEnd],
    queryFn: async () => {
      if (!selectedStoreId || !periodStart || !periodEnd) return [];
      const params = new URLSearchParams({
        store_id: selectedStoreId,
        for_period_start: periodStart,
        for_period_end: periodEnd,
      });
      const res = await fetch(`/api/payrolls/back-pay-candidates?${params}`);
      if (!res.ok) throw new Error("Failed to fetch back-pay candidates");
      return res.json();
    },
    enabled: !!selectedStoreId && !!periodStart && !!periodEnd,
    staleTime: 15000,
  });

  const backPayApplyMutation = useMutation({
    mutationFn: async ({ payrollId, shiftTimesheetIds }: { payrollId: string; shiftTimesheetIds: string[] }) => {
      const res = await fetch(`/api/payrolls/${payrollId}/back-pay-apply`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ shiftTimesheetIds }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({ error: "Unknown error" }));
        throw new Error(err.error || "Failed to apply back-pay");
      }
      return res.json();
    },
    onSuccess: (data) => {
      toast({
        title: "Back pay 적용됨",
        description: `${data.appliedCount}건 / +${data.addedHours}h / +$${data.addedAmount}`,
      });
      queryClient.invalidateQueries({ queryKey: ["/api/payrolls/current"] });
      queryClient.invalidateQueries({ queryKey: ["/api/payrolls/back-pay-candidates"] });
      // Back-pay is disbursed as cash, so the store cash balance changed — refresh it.
      queryClient.invalidateQueries({ queryKey: ["/api/finance/balances"] });
      refetchBackPay();
    },
    onError: (e: Error) => {
      toast({ title: "Back pay 적용 실패", description: e.message, variant: "destructive" });
    },
  });

  const totalBackPayCount = backPayCandidates.reduce((sum, g) => sum + g.shifts.length, 0);
  // Banner $ total = actually-payable only; fixed-salary groups are hours-only ($0).
  const totalBackPayAmount = backPayCandidates.reduce((sum, g) => sum + (g.isFixedSalary ? 0 : g.totalAmount), 0);

  // PENDING-shifts in current period (Q3): warn before save
  const pendingShiftsInPeriod = useMemo(() => {
    return approvedShifts.filter((ts) =>
      ts.status === "PENDING" &&
      ts.storeId === selectedStoreId &&
      ts.date >= periodStart &&
      ts.date <= periodEnd
    );
  }, [approvedShifts, selectedStoreId, periodStart, periodEnd]);

  const approvedHoursMap = useMemo(() => {
    const map: Record<string, number> = {};
    for (const ts of approvedShifts) {
      if (ts.status !== "APPROVED") continue;
      if (ts.storeId !== selectedStoreId) continue;
      if (ts.date < periodStart || ts.date > periodEnd) continue;
      const [sh, sm] = ts.actualStartTime.split(":").map(Number);
      const [eh, em] = ts.actualEndTime.split(":").map(Number);
      const diffMins = eh * 60 + em - (sh * 60 + sm);
      const hrs = (diffMins < 0 ? diffMins + 1440 : diffMins) / 60;
      map[ts.employeeId] =
        Math.round(((map[ts.employeeId] || 0) + hrs) * 100) / 100;
    }
    return map;
  }, [approvedShifts, selectedStoreId, periodStart, periodEnd]);

  // Worked vs rostered, per employee, same numbers as the Attendance History modal.
  const attendanceGroups = useMemo(() => {
    const rows = approvedShifts.filter((ts) =>
      ts.status === "APPROVED" &&
      ts.storeId === selectedStoreId &&
      ts.date >= periodStart &&
      ts.date <= periodEnd
    );
    return new Map(groupByEmployee(rows).map((g) => [g.employeeId, g]));
  }, [approvedShifts, selectedStoreId, periodStart, periodEnd]);
  const [historyEmployeeId, setHistoryEmployeeId] = useState<string | null>(null);
  const historyGroup = historyEmployeeId ? attendanceGroups.get(historyEmployeeId) : undefined;

  const renderOvertime = (employeeId: string) => {
    const g = attendanceGroups.get(employeeId);
    if (!g || g.diffMinutes === 0) return null;
    return (
      <button
        type="button"
        className="hover:underline"
        title="Attendance history"
        onClick={(e) => {
          e.stopPropagation();
          setHistoryEmployeeId(employeeId);
        }}
        data-testid={`button-overtime-${employeeId}`}
      >
        <DiffCell diffMinutes={g.diffMinutes} />
      </button>
    );
  };

  // Total approved hours across ALL stores for each employee (used for intercompany ratio)
  const totalAllStoreHoursMap = useMemo(() => {
    const map: Record<string, number> = {};
    for (const ts of approvedShifts) {
      if (ts.status !== "APPROVED") continue;
      if (ts.date < periodStart || ts.date > periodEnd) continue;
      const [sh, sm] = ts.actualStartTime.split(":").map(Number);
      const [eh, em] = ts.actualEndTime.split(":").map(Number);
      const diffMins = eh * 60 + em - (sh * 60 + sm);
      const hrs = (diffMins < 0 ? diffMins + 1440 : diffMins) / 60;
      map[ts.employeeId] =
        Math.round(((map[ts.employeeId] || 0) + hrs) * 100) / 100;
    }
    return map;
  }, [approvedShifts, periodStart, periodEnd]);

  // employeeId -> { amount, reason } for rules that apply to this store+period.
  // A rule without a target store lands on the store where the employee worked
  // the most approved hours this period, so it is applied once, not per store.
  const ruleAdjustmentMap = useMemo(() => {
    const map: Record<string, { amount: number; reason: string }> = {};
    if (!selectedStoreId || !periodEnd || !isFirstWeekPayPeriod(periodEnd)) return map;
    for (const rule of automationRules) {
      if (!rule.isActive || rule.actionType !== "PAYROLL_ADJUSTMENT") continue;
      if (rule.frequency !== "MONTHLY_FIRST_WEEK" || !rule.targetEmployeeId) continue;
      const amount = Number(rule.payload?.amount);
      if (!amount) continue;
      let storeId = rule.targetStoreId;
      if (!storeId) {
        const byStore: Record<string, number> = {};
        for (const ts of approvedShifts) {
          if (ts.status !== "APPROVED" || ts.employeeId !== rule.targetEmployeeId) continue;
          if (ts.date < periodStart || ts.date > periodEnd) continue;
          const [sh, sm] = ts.actualStartTime.split(":").map(Number);
          const [eh, em] = ts.actualEndTime.split(":").map(Number);
          const mins = eh * 60 + em - (sh * 60 + sm);
          byStore[ts.storeId] = (byStore[ts.storeId] || 0) + (mins < 0 ? mins + 1440 : mins);
        }
        storeId = Object.keys(byStore).sort((a, b) => byStore[b] - byStore[a] || a.localeCompare(b))[0] ?? null;
      }
      if (storeId !== selectedStoreId) continue;
      const prev = map[rule.targetEmployeeId];
      const reason = rule.payload?.reason || "";
      map[rule.targetEmployeeId] = prev
        ? { amount: prev.amount + amount, reason: [prev.reason, reason].filter(Boolean).join(", ") }
        : { amount, reason };
    }
    return map;
  }, [automationRules, approvedShifts, selectedStoreId, periodStart, periodEnd]);

  // Build a single PayrollRow from API data + hours maps
  const buildPayrollRow = useCallback(
    (employee: any, payroll: any | null): PayrollRow => {
      const empIsCover = !!employee.isCover;
      const currentHours = approvedHoursMap[employee.id] ?? 0;
      const totalHours = totalAllStoreHoursMap[employee.id] ?? 0;

      // ── Three mutually-exclusive payment modes ──────────────────────────────
      // 1. Direct Fixed Pay   : this store's assignment has fixedAmount > 0
      // 2. Dual Role Hourly   : this store's assignment has rate > 0 (but no fixed)
      //                         → paid directly by hours×rate; ignore global fixed
      // 3. Intercompany       : no local rate/fixed, but employee has totalFixed > 0
      //                         → apportioned debt owed to the primary store
      const isPrimaryStore = !!employee.isPrimaryStore;
      const currentStoreRate = (employee.currentStoreRate as number) ?? 0;
      const totalFixed =
        (employee.totalEmployeeFixed as number) ||
        parseFloat(employee.fixedAmount || "0");
      const isDualRole =
        !isPrimaryStore && currentStoreRate > 0 && totalFixed > 0;

      // Secondary-store intercompany: NOT primary, NO local rate, IS fixed-salary overall,
      // AND actually worked hours here this period.
      const isIntercompany =
        !isPrimaryStore && !isDualRole && totalFixed > 0 && currentHours > 0;
      const intercompanyAmount =
        isIntercompany && totalHours > 0
          ? Math.round(totalFixed * (currentHours / totalHours) * 100) / 100
          : 0;

      // Effective rate/fixed for this row:
      // – Primary:    fixedAmount = totalFixed, rate = employee rate (may be 0)
      // – Dual Role:  fixedAmount = 0, rate = currentStoreRate (hourly only)
      // – Intercompany: both 0 (no direct payment)
      const empRate = isDualRole
        ? currentStoreRate
        : parseFloat(employee.rate || "0");
      const effectiveFixed = isIntercompany
        ? 0
        : isPrimaryStore
          ? totalFixed
          : 0;

      if (payroll) {
        return {
          employeeId: employee.id,
          employeeName:
            employee.nickname || `${employee.firstName} ${employee.lastName}`,
          payrollId: payroll.id,
          hours: payroll.hours,
          rate: payroll.rate || empRate,
          fixedAmount: isIntercompany
            ? 0
            : payroll.fixedAmount || effectiveFixed,
          calculatedAmount: payroll.calculatedAmount,
          adjustment: payroll.adjustment,
          adjustmentReason: payroll.adjustmentReason || "",
          totalWithAdjustment: payroll.totalWithAdjustment,
          grossAmount: payroll.grossAmount,
          cashAmount: payroll.cashAmount,
          taxAmount: payroll.taxAmount,
          superAmount: payroll.superAmount,
          bankDepositAmount: payroll.bankDepositAmount,
          persistentMemo: employee.persistentMemo || "",
          lastEditedField: null,
          taxOverridden: false,
          isCover: empIsCover,
          isIntercompany,
          isDualRole,
          intercompanyAmount,
          totalAllStoreHours: totalHours,
        };
      }

      const base: PayrollRow = {
        employeeId: employee.id,
        employeeName:
          employee.nickname || `${employee.firstName} ${employee.lastName}`,
        payrollId: null,
        hours: currentHours,
        rate: empRate,
        fixedAmount: effectiveFixed,
        calculatedAmount: 0,
        adjustment: 0,
        adjustmentReason: "",
        totalWithAdjustment: 0,
        grossAmount: 0,
        cashAmount: 0,
        taxAmount: 0,
        superAmount: 0,
        bankDepositAmount: 0,
        persistentMemo: employee.persistentMemo || "",
        lastEditedField: null,
        taxOverridden: false,
        isCover: empIsCover,
        isIntercompany,
        isDualRole,
        intercompanyAmount,
        totalAllStoreHours: totalHours,
      };
      const ruleAdj = ruleAdjustmentMap[employee.id];
      if (ruleAdj) {
        base.adjustment = ruleAdj.amount;
        base.adjustmentReason = ruleAdj.reason;
        base.autoRuleApplied = true;
      }
      return recalcRow(base);
    },
    [approvedHoursMap, totalAllStoreHoursMap, ruleAdjustmentMap],
  );

  useEffect(() => {
    if (!currentData || !currentCtxKey) return;
    const isNewContext = draftContextKey.current !== currentCtxKey;

    if (isNewContext) {
      draftContextKey.current = currentCtxKey;

      // If the DB already has saved payroll records for this store+period,
      // discard any stored draft and re-init entirely from DB values.
      const hasSavedPayrolls = currentData.some(
        ({ payroll }) => payroll !== null,
      );

      if (hasSavedPayrolls) {
        // Wipe the individual sessionStorage key for this ctx
        sessionStorage.removeItem(ssKeyFor(currentCtxKey));
        // Re-initialise entirely from DB
        const fresh: Record<string, PayrollRow> = {};
        for (const { employee, payroll } of currentData) {
          fresh[employee.id] = buildPayrollRow(employee, payroll);
        }
        setPayrollDrafts((prev) => ({ ...prev, [currentCtxKey]: fresh }));
      } else {
        // Period not yet saved — hydrate from sessionStorage, but always refresh
        // API-sourced fields (hours, rate, etc.) from the latest currentData so
        // newly approved shifts don't get masked by a stale draft's hours=0.
        let storedDraft: Record<string, PayrollRow> = {};
        try {
          const raw = sessionStorage.getItem(ssKeyFor(currentCtxKey));
          if (raw) storedDraft = JSON.parse(raw) as Record<string, PayrollRow>;
        } catch {}
        const merged: Record<string, PayrollRow> = {};
        for (const { employee, payroll } of currentData) {
          const fresh = buildPayrollRow(employee, payroll);
          const prior = storedDraft[employee.id];
          merged[employee.id] = prior ? mergeDraftOverManagerInputs(fresh, prior) : fresh;
        }
        setPayrollDrafts((prev) => ({ ...prev, [currentCtxKey]: merged }));
      }
      // Auto-select first employee if none selected (or pick persisted selection)
      setSelectedEmployeeId((id) => id || (currentData[0]?.employee.id ?? ""));
    } else {
      // Same context (background refetch) — refresh API-sourced fields on every
      // existing row so newly approved shifts reflect in hours immediately.
      // Manager-typed fields survive via mergeDraftOverManagerInputs.
      setPayrollDrafts((prev) => {
        const existing = prev[currentCtxKey] ?? {};
        const merged: Record<string, PayrollRow> = {};
        for (const { employee, payroll } of currentData) {
          const fresh = buildPayrollRow(employee, payroll);
          const prior = existing[employee.id];
          merged[employee.id] = prior ? mergeDraftOverManagerInputs(fresh, prior) : fresh;
        }
        return { ...prev, [currentCtxKey]: merged };
      });
    }
  }, [currentData, buildPayrollRow, currentCtxKey]);

  // Update a single field in a draft row — triggers instant recalculation, no API call
  const updateDraft = useCallback(
    (employeeId: string, field: keyof PayrollRow, value: number | string) => {
      setPayrollDrafts((prev) => {
        const ctxDrafts = prev[currentCtxKey];
        if (!ctxDrafts?.[employeeId]) return prev;
        const row = { ...ctxDrafts[employeeId], [field]: value };
        return {
          ...prev,
          [currentCtxKey]: {
            ...ctxDrafts,
            [employeeId]: recalcRow(row, field),
          },
        };
      });
    },
    [currentCtxKey],
  );

  // Ordered list of rows (preserves server-defined employee order)
  const rows = useMemo(
    () =>
      (currentData || [])
        .map(({ employee }) => currentDrafts[employee.id])
        .filter((r): r is PayrollRow => !!r),
    [currentData, currentDrafts],
  );

  // Currently selected draft row
  const selectedRow = selectedEmployeeId
    ? (currentDrafts[selectedEmployeeId] ?? null)
    : null;

  // Lock past payroll rows that have already been saved to DB. Admins can
  // intentionally unlock a saved past period to correct mistakes (e.g. wrong
  // Cash/Gross split) via the "Unlock to edit" button — see isPastSavedPeriod /
  // isUnlocked below. Re-saving re-syncs all derived records (CASH_WAGE, settlements).
  const todayStr = new Date().toISOString().slice(0, 10);
  const isPastSavedPeriod = !!(selectedRow?.payrollId && periodEnd < todayStr);
  const isUnlocked = isPastSavedPeriod && currentCtxKey === unlockedCtxKey;
  const isLocked = isPastSavedPeriod && !isUnlocked;

  const saveMutation = useMutation({
    mutationFn: async () => {
      // Capture the ctxKey NOW (at call time) — onSuccess closure may see a stale value
      savingCtxKeyRef.current = currentCtxKey;
      const payloadRows = rows.map((r) => ({
        id: r.payrollId || undefined,
        employeeId: r.employeeId,
        storeId: selectedStoreId || undefined,
        periodStart,
        periodEnd,
        hours: r.hours,
        rate: r.rate,
        fixedAmount: r.fixedAmount,
        calculatedAmount: r.calculatedAmount,
        adjustment: r.adjustment,
        adjustmentReason: r.adjustmentReason || null,
        totalWithAdjustment: r.totalWithAdjustment,
        grossAmount: r.grossAmount,
        cashAmount: r.cashAmount,
        taxAmount: r.taxAmount,
        superAmount: r.superAmount,
        bankDepositAmount: r.bankDepositAmount,
        memo: null,
      }));

      const memoUpdates = rows
        .filter((r) => r.persistentMemo !== undefined)
        .map((r) =>
          apiRequest("PUT", `/api/employees/${r.employeeId}`, {
            persistentMemo: r.persistentMemo || null,
          }),
        );

      const [payrollResult] = await Promise.all([
        apiRequest("POST", "/api/payrolls/bulk", { rows: payloadRows }).then(
          (r) => r.json(),
        ),
        ...memoUpdates,
        selectedStoreId
          ? apiRequest("PUT", `/api/stores/${selectedStoreId}/payroll-note`, {
              globalPayrollNote: globalNote || null,
            })
          : Promise.resolve(),
      ]);
      return payrollResult;
    },
    onSuccess: () => {
      toast({ title: "Payroll saved successfully" });
      // Re-lock: an unlocked past period returns to its protected state after save.
      setUnlockedCtxKey("");
      const savedKey = savingCtxKeyRef.current;
      // 1. Clear from React state
      setPayrollDrafts((prev) => {
        const { [savedKey]: _, ...rest } = prev;
        return rest;
      });
      // 2. Remove the individual sessionStorage key directly (belt-and-braces)
      sessionStorage.removeItem(ssKeyFor(savedKey));
      // Force re-initialise drafts from saved DB data on next fetch
      draftContextKey.current = "";
      savingCtxKeyRef.current = "";
      queryClient.invalidateQueries({
        queryKey: [
          "/api/payrolls/current",
          selectedStoreId,
          periodStart,
          periodEnd,
        ],
      });
      queryClient.invalidateQueries({ queryKey: ["/api/payrolls"] });
      // the Bank Transfer Tracker reads the saved bank deposits: drop what it cached before this save
      queryClient.invalidateQueries({ queryKey: ["/api/payrolls/bank-deposits"] });
      queryClient.invalidateQueries({ queryKey: ["/api/stores"] });
      queryClient.invalidateQueries({ queryKey: ["/api/finance/balances"] });
      queryClient.invalidateQueries({
        queryKey: ["/api/finance/transactions"],
      });
    },
    onError: (error: Error) => {
      toast({
        title: "Error",
        description: error.message,
        variant: "destructive",
      });
    },
  });

  interface BankDepositEntry {
    payrollId: string;
    employeeName: string;
    bsb: string;
    accountNo: string;
    storeName: string;
    storeId: string | null;
    bankDepositAmount: number;
    isBankTransferDone: boolean;
    bankTransferDate: string | null;
    isIntercompany: boolean;
    destinationStoreName: string | null;
  }

  const {
    data: bankDeposits,
    isLoading: bankDepositsLoading,
    refetch: refetchBankDeposits,
  } = useQuery<BankDepositEntry[]>({
    queryKey: ["/api/payrolls/bank-deposits", periodStart, periodEnd],
    queryFn: async () => {
      const qs = new URLSearchParams({
        period_start: periodStart,
        period_end: periodEnd,
      });
      const res = await fetch(`/api/payrolls/bank-deposits?${qs}`);
      if (!res.ok) throw new Error("Failed to fetch bank deposits");
      return res.json();
    },
    enabled: bankTrackerOpen,
    staleTime: 0, // re-read every time the tracker opens (amounts change when a past period is unlocked and re-saved)
  });

  // Rows currently on screen in the tracker. The TOTAL line and the all-done
  // indicator must read from this same list as the rows themselves — summing
  // every store while showing only one store’s rows makes the total look wrong.
  const visibleBankDeposits = useMemo(() => {
    const all = bankDeposits ?? [];
    return trackerStoreFilter
      ? all.filter((e) => e.storeName === trackerStoreFilter)
      : all;
  }, [bankDeposits, trackerStoreFilter]);

  const bankTransferMutation = useMutation({
    mutationFn: async ({
      payrollId,
      isBankTransferDone,
    }: {
      payrollId: string;
      isBankTransferDone: boolean;
    }) => {
      return apiRequest(
        "PATCH",
        `/api/payrolls/${payrollId}/bank-transfer-status`,
        { isBankTransferDone },
      );
    },
    onSuccess: () => {
      refetchBankDeposits();
      queryClient.invalidateQueries({
        queryKey: ["/api/payrolls/bank-deposits", periodStart, periodEnd],
      });
    },
    onError: (error: Error) => {
      toast({
        title: "Error",
        description: error.message,
        variant: "destructive",
      });
    },
  });

  const settlementTransferMutation = useMutation({
    mutationFn: async ({
      settlementId,
      isBankTransferDone,
    }: {
      settlementId: string;
      isBankTransferDone: boolean;
    }) => {
      return apiRequest(
        "PATCH",
        `/api/settlements/${settlementId}/bank-transfer-status`,
        { isBankTransferDone },
      );
    },
    onSuccess: () => {
      refetchBankDeposits();
      queryClient.invalidateQueries({
        queryKey: ["/api/payrolls/bank-deposits", periodStart, periodEnd],
      });
      queryClient.invalidateQueries({ queryKey: ["/api/settlements"] });
    },
    onError: (error: Error) => {
      toast({
        title: "Error",
        description: error.message,
        variant: "destructive",
      });
    },
  });

  // Auto-save memo immediately on blur — prevents data loss on page refresh
  const memoSaveMutation = useMutation({
    mutationFn: async ({
      employeeId,
      memo,
    }: {
      employeeId: string;
      memo: string;
    }) => {
      await apiRequest("PUT", `/api/employees/${employeeId}`, {
        persistentMemo: memo || null,
      });
    },
    onSuccess: () => {
      toast({ title: "Memo saved", description: "Memo saved successfully." });
      queryClient.invalidateQueries({ queryKey: ["/api/employees"] });
    },
    onError: () => {
      toast({ title: "Failed to save memo", variant: "destructive" });
    },
  });

  const shiftPeriod = (direction: number) => {
    const days = 14 * direction;
    const shift = (dateStr: string) => {
      // Append T00:00:00 to parse as LOCAL midnight and avoid UTC±offset date skew.
      const d = new Date(dateStr + "T00:00:00");
      d.setDate(d.getDate() + days);
      const y = d.getFullYear();
      const m = String(d.getMonth() + 1).padStart(2, "0");
      const day = String(d.getDate()).padStart(2, "0");
      return `${y}-${m}-${day}`;
    };
    // Clear current period's drafts — new period will re-initialise cleanly
    setPayrollDrafts((prev) => {
      const { [currentCtxKey]: _, ...rest } = prev;
      return rest;
    });
    draftContextKey.current = "";
    setSelectedEmployeeId("");
    setPeriodStart(shift(periodStart));
    setPeriodEnd(shift(periodEnd));
  };

  // Show "Clear Draft" whenever there are unsaved rows loaded
  const currentCtxHasDraft =
    rows.length > 0 && !currentData?.some(({ payroll }) => payroll !== null);

  // Wipe the current store+period draft and force a fresh re-init from DB
  const clearCurrentDraft = () => {
    sessionStorage.removeItem(ssKeyFor(currentCtxKey));
    setPayrollDrafts((prev) => {
      const { [currentCtxKey]: _, ...rest } = prev;
      return rest;
    });
    draftContextKey.current = ""; // triggers re-init on next render
  };

  // Intercompany rows transfer to the primary store and have no direct
  // payment from this store. Guard direct-pay fields so a stale saved
  // cashAmount/grossAmount from a prior classification (e.g. Dual Role
  // → Intercompany after rate is cleared) cannot pollute the totals.
  const grandTotals = rows.reduce(
    (acc, r) => {
      const isIC = r.isIntercompany;
      return {
        hours: acc.hours + r.hours,
        calculated: acc.calculated + (isIC ? 0 : r.calculatedAmount),
        adjustment: acc.adjustment + (isIC ? 0 : r.adjustment),
        total: acc.total + (isIC ? 0 : r.totalWithAdjustment),
        gross: acc.gross + (isIC ? 0 : r.grossAmount),
        cash: acc.cash + (isIC ? 0 : r.cashAmount),
        tax: acc.tax + (isIC ? 0 : r.taxAmount),
        super: acc.super + (isIC ? 0 : r.superAmount),
        bank: acc.bank + (isIC ? 0 : r.bankDepositAmount),
        directWages: acc.directWages + (isIC ? 0 : r.totalWithAdjustment),
        intercompanyTransfers:
          acc.intercompanyTransfers + (isIC ? r.intercompanyAmount : 0),
      };
    },
    {
      hours: 0,
      calculated: 0,
      adjustment: 0,
      total: 0,
      gross: 0,
      cash: 0,
      tax: 0,
      super: 0,
      bank: 0,
      directWages: 0,
      intercompanyTransfers: 0,
    },
  );
  const hasIntercompany = rows.some((r) => r.isIntercompany);

  const fmtMoney = (v: number) =>
    `$${v.toLocaleString("en-AU", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

  return (
    <AdminLayout title="Timesheet & Payroll">
      <div className="space-y-6">
        <div className="sticky top-0 z-30 bg-background pb-2 space-y-2 border-b">
          {!storesLoading && (
            <CashBalances
              stores={stores || []}
              draftByStore={(() => {
                const result: Record<string, number> = {};
                for (const [ctxKey, drafts] of Object.entries(payrollDrafts)) {
                  const hasSaved = Object.values(drafts).some(
                    (r) => r.payrollId !== null,
                  );
                  if (hasSaved) continue;
                  const storeId = ctxKey.split("|")[0];
                  // Intercompany rows don't pay cash from this store — skip
                  // their (potentially stale) cashAmount, same guard as grandTotals.
                  const totalCash = Object.values(drafts).reduce(
                    (sum, r) => sum + (r.isIntercompany ? 0 : (r.cashAmount || 0)),
                    0,
                  );
                  if (totalCash > 0) result[storeId] = totalCash;
                }
                return result;
              })()}
            />
          )}

          <CashCounter />

          <Card>
            <div
              className="flex items-center gap-2 px-3 py-1.5 cursor-pointer select-none"
              onClick={() => setConvertOpen((v) => !v)}
              data-testid="button-toggle-convert"
            >
              <DollarSign className="h-3.5 w-3.5 text-muted-foreground" />
              <span className="text-sm font-semibold">
                Quick Convert / Remittance
              </span>
              {convertOpen ? (
                <ChevronUp className="h-3.5 w-3.5 ml-auto text-muted-foreground" />
              ) : (
                <ChevronDown className="h-3.5 w-3.5 ml-auto text-muted-foreground" />
              )}
            </div>
            {convertOpen && (
              <CardContent>
                {storesLoading ? (
                  <Skeleton className="h-32 w-full" />
                ) : (
                  <ConvertForm stores={stores || []} />
                )}
              </CardContent>
            )}
          </Card>

          <div className="flex flex-wrap items-end gap-2">
            <div className="space-y-1">
              <Label className="text-xs">Store</Label>
              <div className="flex gap-1.5">
                {activeInternalStores.map((s) => {
                  const isSelected = s.id === selectedStoreId;
                  const color = storeColorFor(s.name);
                  return (
                    <Button
                      key={s.id}
                      type="button"
                      size="sm"
                      className="h-8"
                      style={
                        isSelected
                          ? { backgroundColor: color, borderColor: color, color: "#ffffff" }
                          : { borderColor: color, color, backgroundColor: "transparent" }
                      }
                      variant={isSelected ? "default" : "outline"}
                      onClick={() => handleStoreChange(s.id)}
                      data-testid={`button-payroll-store-${s.name.toLowerCase()}`}
                    >
                      {s.name}
                    </Button>
                  );
                })}
              </div>
            </div>
            <div className="flex items-end gap-0.5 ml-auto">
              <Button
                size="icon"
                variant="ghost"
                className="h-8 w-8"
                onClick={() => shiftPeriod(-1)}
                data-testid="button-period-prev"
              >
                <ChevronLeft className="h-3.5 w-3.5" />
              </Button>
              <div className="text-center">
                <Label className="text-xs">Period Start</Label>
                <span
                  className="block text-xs min-w-[80px]"
                  data-testid="text-period-start"
                >
                  {periodStart}
                </span>
              </div>
              <span className="text-muted-foreground text-xs pb-0.5">~</span>
              <div className="text-center">
                <Label className="text-xs">Period End</Label>
                <span
                  className="block text-xs min-w-[80px]"
                  data-testid="text-period-end"
                >
                  {periodEnd}
                </span>
              </div>
              <Button
                size="icon"
                variant="ghost"
                className="h-8 w-8"
                onClick={() => shiftPeriod(1)}
                data-testid="button-period-next"
              >
                <ChevronRight className="h-3.5 w-3.5" />
              </Button>
            </div>
            <Button
              variant="outline"
              size="sm"
              className="self-end"
              onClick={() => {
                const f = getLastFortnight();
                setPeriodStart(f.start);
                setPeriodEnd(f.end);
              }}
              data-testid="button-this-week"
            >
              This Week
            </Button>
            <Button
              variant="outline"
              size="sm"
              className="self-end"
              onClick={() => {
                const qs = new URLSearchParams({
                  period_start: periodStart,
                  period_end: periodEnd,
                });
                window.open(`/admin/payslips?${qs}`, "_blank");
              }}
              data-testid="button-print-payslips"
            >
              <Printer className="h-4 w-4 mr-1.5" />
              Print Pay Slips
            </Button>
            <Button
              variant="outline"
              size="sm"
              className="self-end"
              onClick={() => setBankTrackerOpen(true)}
              data-testid="button-bank-transfer-tracker"
            >
              <Landmark className="h-4 w-4 mr-1.5" />
              Bank Transfer
            </Button>
          </div>
        </div>

        {/* §6.3.12 Back-pay banner — late-approved shifts from prior periods */}
        {totalBackPayCount > 0 && selectedStore && (
          <div
            className="bg-amber-50 dark:bg-amber-950/20 border border-amber-300 dark:border-amber-700 rounded-md px-4 py-3 flex items-center justify-between gap-3 flex-wrap"
            data-testid="banner-back-pay"
          >
            <div className="flex-1 min-w-0">
              <div className="font-semibold text-amber-900 dark:text-amber-200 text-sm">
                ⚠ 지난 페이롤 기간 누락 {totalBackPayCount}건 — 총 ${totalBackPayAmount.toFixed(2)}
              </div>
              <div className="text-xs text-amber-800 dark:text-amber-300 mt-0.5">
                {backPayCandidates.map((g) => `${g.employeeName} ${g.shifts.length}건`).join(" · ")}
              </div>
            </div>
            <Button
              size="sm"
              variant="outline"
              className="border-amber-400 dark:border-amber-600"
              onClick={() => setBackPayModalOpen(true)}
              data-testid="button-open-back-pay-modal"
            >
              상세보기 / Back Pay 처리
            </Button>
          </div>
        )}

        {rows.length > 0 && selectedStore && (
          <div className="bg-card border rounded-md px-4 py-3 space-y-2">
            {/* Standard totals row */}
            <div className="flex items-center gap-6 flex-wrap text-sm">
              <span className="font-semibold text-muted-foreground uppercase text-xs tracking-wide">
                Store Totals
              </span>
              <div className="flex items-center gap-1">
                <span className="text-muted-foreground">Hours:</span>
                <span
                  className="font-mono font-medium"
                  data-testid="text-total-hours"
                >
                  {grandTotals.hours.toFixed(1)}
                </span>
              </div>
              <div className="flex items-center gap-1">
                <span className="text-muted-foreground">Total:</span>
                <span
                  className="font-mono font-medium"
                  data-testid="text-total-with-adj"
                >
                  {fmtMoney(grandTotals.total)}
                </span>
              </div>
              <div className="flex items-center gap-1">
                <span className="text-muted-foreground">Gross:</span>
                <span
                  className="font-mono font-medium"
                  data-testid="text-total-gross"
                >
                  {fmtMoney(grandTotals.gross)}
                </span>
              </div>
              <div className="flex items-center gap-1">
                <span className="text-muted-foreground">Cash:</span>
                <span
                  className="font-mono font-medium text-amber-700 dark:text-amber-400"
                  data-testid="text-total-cash"
                >
                  {fmtMoney(grandTotals.cash)}
                </span>
              </div>
              <div className="flex items-center gap-1">
                <span className="text-muted-foreground">Bank:</span>
                <span
                  className="font-mono font-medium"
                  data-testid="text-total-bank"
                >
                  {fmtMoney(grandTotals.bank)}
                </span>
              </div>
              {cashBalances &&
                selectedStore.name &&
                cashBalances[selectedStore.name] !== undefined && (
                  <div className="flex items-center gap-1 border-l pl-4 ml-2">
                    <span className="text-muted-foreground">Cash Balance:</span>
                    <span
                      className={`font-mono font-bold ${cashBalances[selectedStore.name] < 0 ? "text-red-600 dark:text-red-400" : "text-green-600 dark:text-green-400"}`}
                      data-testid="text-cash-diff"
                    >
                      {fmtMoney(cashBalances[selectedStore.name])}
                    </span>
                  </div>
                )}
            </div>
            {/* Intercompany breakdown row — shown only when intercompany employees exist */}
            {hasIntercompany && (
              <div className="flex items-center gap-4 flex-wrap border-t pt-2 text-sm">
                <span className="text-muted-foreground uppercase text-xs tracking-wide flex items-center gap-1">
                  <ArrowRightLeft className="h-3 w-3" />
                  Funds Required
                </span>
                <div className="flex items-center gap-1">
                  <span className="text-muted-foreground text-xs">
                    Direct Wages:
                  </span>
                  <span
                    className="font-mono font-medium text-xs"
                    data-testid="text-direct-wages"
                  >
                    {fmtMoney(grandTotals.directWages)}
                  </span>
                </div>
                <span className="text-muted-foreground text-xs">+</span>
                <div className="flex items-center gap-1">
                  <span className="text-muted-foreground text-xs">
                    Intercompany Transfers:
                  </span>
                  <span
                    className="font-mono font-medium text-xs text-blue-600 dark:text-blue-400"
                    data-testid="text-intercompany-total"
                  >
                    {fmtMoney(grandTotals.intercompanyTransfers)}
                  </span>
                </div>
                <span className="text-muted-foreground text-xs">=</span>
                <div className="flex items-center gap-1">
                  <span className="text-muted-foreground text-xs font-semibold">
                    Total Required:
                  </span>
                  <span
                    className="font-mono font-semibold text-sm"
                    data-testid="text-total-required"
                  >
                    {fmtMoney(
                      grandTotals.directWages +
                        grandTotals.intercompanyTransfers,
                    )}
                  </span>
                </div>
              </div>
            )}
          </div>
        )}

        {dataLoading ? (
          <div className="space-y-2">
            {Array.from({ length: 5 }).map((_, i) => (
              <Skeleton key={i} className="h-12 w-full" />
            ))}
          </div>
        ) : rows.length === 0 ? (
          <div className="text-center py-12 text-muted-foreground">
            <FileSpreadsheet className="w-12 h-12 mx-auto mb-4 opacity-50" />
            <p data-testid="text-empty-payroll">
              {selectedStoreId
                ? "해당 매장에 등록된 직원이 없습니다"
                : "매장을 선택하세요"}
            </p>
          </div>
        ) : (
          <>
            {(() => {
              const filtered = rows.filter(
                (row) =>
                  searchQuery === "" ||
                  row.employeeName
                    .toLowerCase()
                    .includes(searchQuery.toLowerCase()),
              );

              const handleListKeyDown = (e: React.KeyboardEvent) => {
                const currentPos = filtered.findIndex(
                  (r) => r.employeeId === selectedEmployeeId,
                );
                if (e.key === "ArrowDown") {
                  e.preventDefault();
                  const next =
                    filtered[Math.min(currentPos + 1, filtered.length - 1)];
                  if (next) setSelectedEmployeeId(next.employeeId);
                } else if (e.key === "ArrowUp") {
                  e.preventDefault();
                  const prev = filtered[Math.max(currentPos - 1, 0)];
                  if (prev) setSelectedEmployeeId(prev.employeeId);
                }
              };

              return (
                <div className="flex gap-4 min-h-[500px]">
                  <div className="w-[38%] min-w-[280px] flex flex-col">
                    <Card className="flex-1 flex flex-col overflow-hidden">
                      <CardHeader className="pb-2 pt-3 px-3 space-y-2">
                        <CardTitle className="text-sm">
                          Employees ({rows.length})
                        </CardTitle>
                        <div className="relative">
                          <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground" />
                          <Input
                            placeholder="Search employee..."
                            value={searchQuery}
                            onChange={(e) => {
                              setSearchQuery(e.target.value);
                            }}
                            className="pl-8 text-sm"
                            data-testid="input-search-employee"
                          />
                        </div>
                      </CardHeader>
                      <CardContent
                        className="flex-1 overflow-y-auto p-0"
                        ref={listRef}
                      >
                        <div
                          className="divide-y"
                          onKeyDown={handleListKeyDown}
                          tabIndex={0}
                          role="listbox"
                          data-testid="list-employees"
                        >
                          {filtered.map((row) => {
                            const isSelected =
                              row.employeeId === selectedEmployeeId;
                            const hasData =
                              row.hours > 0 || row.totalWithAdjustment > 0;
                            return (
                              <div
                                key={row.employeeId}
                                role="option"
                                aria-selected={isSelected}
                                className={`flex items-center justify-between px-3 py-2 cursor-pointer transition-colors ${
                                  isSelected ? "bg-muted" : "hover-elevate"
                                }`}
                                onClick={() =>
                                  setSelectedEmployeeId(row.employeeId)
                                }
                                data-testid={`list-item-employee-${row.employeeId}`}
                              >
                                <div className="flex items-center gap-2 min-w-0">
                                  <User className="h-3.5 w-3.5 text-muted-foreground flex-shrink-0" />
                                  <Link
                                    href={`/admin/employees/${row.employeeId}`}
                                    className="text-sm font-medium truncate hover:underline hover:text-primary"
                                    onClick={(e) => e.stopPropagation()}
                                    data-testid={`text-employee-name-${row.employeeId}`}
                                  >
                                    {row.employeeName}
                                  </Link>
                                  {row.isCover && (
                                    <span
                                      className="text-[10px] italic text-muted-foreground flex-shrink-0"
                                      data-testid={`badge-cover-${row.employeeId}`}
                                    >
                                      (Cover)
                                    </span>
                                  )}
                                  {row.isIntercompany && (
                                    <ArrowRightLeft
                                      className="h-3 w-3 text-blue-500 flex-shrink-0"
                                      data-testid={`icon-intercompany-${row.employeeId}`}
                                    />
                                  )}
                                  {row.isDualRole && (
                                    <span
                                      className="text-[10px] font-medium text-purple-600 dark:text-purple-400 flex-shrink-0"
                                      data-testid={`badge-dualrole-${row.employeeId}`}
                                    >
                                      Dual
                                    </span>
                                  )}
                                </div>
                                <div className="flex items-center gap-2 flex-shrink-0 ml-2">
                                  {row.isIntercompany ? (
                                    <span
                                      className="text-xs font-mono font-medium tabular-nums text-blue-600 dark:text-blue-400"
                                      data-testid={`text-intercompany-amount-list-${row.employeeId}`}
                                    >
                                      {fmtMoney(row.intercompanyAmount)}
                                    </span>
                                  ) : hasData ? (
                                    <>
                                      {renderOvertime(row.employeeId)}
                                      <span className="text-xs text-muted-foreground tabular-nums">
                                        {row.hours}h
                                      </span>
                                      <span className="text-xs font-mono font-medium tabular-nums">
                                        {fmtMoney(row.totalWithAdjustment)}
                                      </span>
                                    </>
                                  ) : (
                                    <span className="text-xs text-muted-foreground">
                                      —
                                    </span>
                                  )}
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </CardContent>
                    </Card>
                  </div>

                  <div className="w-[62%] flex flex-col">
                    {selectedRow ? (
                      <Card
                        className="flex-1"
                        data-testid={`card-detail-${selectedRow.employeeId}`}
                      >
                        <CardHeader className="pb-3 pt-3 px-4">
                          <CardTitle className="text-base flex items-center gap-2 flex-wrap">
                            <User className="h-4 w-4" />
                            {selectedRow.employeeName}
                            {selectedRow.isIntercompany ? (
                              <Badge className="bg-blue-500 text-white text-xs">
                                Intercompany Transfer
                              </Badge>
                            ) : selectedRow.isDualRole ? (
                              <Badge className="bg-purple-500 text-white text-xs">
                                Dual Role
                              </Badge>
                            ) : (
                              selectedRow.fixedAmount > 0 && (
                                <Badge variant="secondary" className="text-xs">
                                  Fixed
                                </Badge>
                              )
                            )}
                          </CardTitle>
                        </CardHeader>
                        <CardContent className="px-4 pb-4 space-y-5">
                          {/* Intercompany banner — shown when this employee's salary is paid by another store */}
                          {selectedRow.isIntercompany && (
                            <div
                              className="rounded-md border border-blue-400/40 bg-blue-400/8 px-4 py-3 space-y-2"
                              data-testid={`banner-intercompany-${selectedRow.employeeId}`}
                            >
                              <div className="flex items-center gap-2">
                                <ArrowRightLeft className="h-4 w-4 text-blue-500 shrink-0" />
                                <span className="text-sm font-semibold text-blue-700 dark:text-blue-400">
                                  Intercompany Cost Allocation
                                </span>
                              </div>
                              <p className="text-xs text-muted-foreground">
                                이 직원의 고정급은 다른 매장에서 지급됩니다.
                                아래 금액은 이 매장의 근무 비율에 따라 산출된
                                정산 금액이며, 페이롤 저장 시 자동으로
                                인터컴퍼니 정산 내역에 기록됩니다.
                              </p>
                              <div className="grid grid-cols-3 gap-3 pt-1">
                                <div className="space-y-0.5">
                                  <p className="text-xs text-muted-foreground">
                                    This Store Hours
                                  </p>
                                  <p
                                    className="text-sm font-mono font-medium"
                                    data-testid={`text-ic-current-hours-${selectedRow.employeeId}`}
                                  >
                                    {selectedRow.hours.toFixed(1)}h
                                  </p>
                                </div>
                                <div className="space-y-0.5">
                                  <p className="text-xs text-muted-foreground">
                                    All Stores Total
                                  </p>
                                  <p
                                    className="text-sm font-mono font-medium"
                                    data-testid={`text-ic-total-hours-${selectedRow.employeeId}`}
                                  >
                                    {selectedRow.totalAllStoreHours.toFixed(1)}h
                                  </p>
                                </div>
                                <div className="space-y-0.5">
                                  <p className="text-xs text-muted-foreground">
                                    Ratio
                                  </p>
                                  <p className="text-sm font-mono font-medium">
                                    {selectedRow.totalAllStoreHours > 0
                                      ? `${Math.round((selectedRow.hours / selectedRow.totalAllStoreHours) * 100)}%`
                                      : "—"}
                                  </p>
                                </div>
                              </div>
                              <div className="pt-1 border-t border-blue-400/20">
                                <p className="text-xs text-muted-foreground">
                                  Apportioned Amount Owed
                                </p>
                                <p
                                  className="text-xl font-mono font-bold text-blue-700 dark:text-blue-400"
                                  data-testid={`text-intercompany-amount-${selectedRow.employeeId}`}
                                >
                                  {fmtMoney(selectedRow.intercompanyAmount)}
                                </p>
                                <p className="text-[11px] text-muted-foreground mt-0.5">
                                  직접 지급액: $0.00 (이 매장은 해당 직원에게
                                  직접 지급하지 않습니다)
                                </p>
                              </div>
                            </div>
                          )}

                          {selectedRow.isIntercompany && (
                            <p
                              className="text-xs text-muted-foreground"
                              data-testid={`text-intercompany-note-${selectedRow.employeeId}`}
                            >
                              Note: The Cash/Bank split for this intercompany
                              transfer will be handled on the main Dashboard
                              after you generate this payroll.
                            </p>
                          )}

                          {/* Dual Role info — employee has global fixed salary but is paid hourly at this store */}
                          {selectedRow.isDualRole && (
                            <div
                              className="rounded-md border border-purple-400/40 bg-purple-400/8 px-4 py-3 space-y-1"
                              data-testid={`banner-dualrole-${selectedRow.employeeId}`}
                            >
                              <div className="flex items-center gap-2">
                                <User className="h-4 w-4 text-purple-500 shrink-0" />
                                <span className="text-sm font-semibold text-purple-700 dark:text-purple-400">
                                  Dual Role — Direct Hourly Pay
                                </span>
                              </div>
                              <p className="text-xs text-muted-foreground">
                                이 직원은 다른 매장에 고정급이 있지만, 이
                                매장에서는 별도의 시급 계약으로 직접 지급됩니다.
                                인터컴퍼니 정산 대상이 아닙니다.
                              </p>
                            </div>
                          )}

                          <div className="space-y-1">
                            <p className="text-xs font-medium text-muted-foreground uppercase tracking-wide">
                              Basis
                            </p>
                            <div className="grid grid-cols-2 gap-3">
                              <div className="space-y-1">
                                <Label className="text-xs">Rate</Label>
                                <div
                                  className="font-mono text-sm bg-muted/50 rounded-md px-3 py-2"
                                  data-testid={`text-rate-${selectedRow.employeeId}`}
                                >
                                  {fmtMoney(selectedRow.rate)}
                                </div>
                              </div>
                              <div className="space-y-1">
                                <Label className="text-xs">Fixed Amount</Label>
                                <div
                                  className="font-mono text-sm bg-muted/50 rounded-md px-3 py-2"
                                  data-testid={`text-fixed-${selectedRow.employeeId}`}
                                >
                                  {selectedRow.fixedAmount > 0
                                    ? fmtMoney(selectedRow.fixedAmount)
                                    : "—"}
                                </div>
                              </div>
                            </div>
                          </div>

                          {!selectedRow.isIntercompany && (
                            <div className="space-y-5">
                              <div className="space-y-1">
                                <p className="text-xs font-medium text-muted-foreground uppercase tracking-wide">
                                  Inputs
                                </p>
                                <div className="grid grid-cols-3 gap-3">
                                  <div className="space-y-1">
                                    <div className="flex items-center gap-2">
                                      <Label className="text-xs">Hours</Label>
                                      {renderOvertime(selectedRow.employeeId)}
                                    </div>
                                    <Input
                                      type="number"
                                      step="0.5"
                                      min="0"
                                      className="text-sm"
                                      value={selectedRow.hours || ""}
                                      onChange={(e) =>
                                        updateDraft(
                                          selectedEmployeeId,
                                          "hours",
                                          parseFloat(e.target.value) || 0,
                                        )
                                      }
                                      onWheel={(e) =>
                                        (e.target as HTMLInputElement).blur()
                                      }
                                      disabled={
                                        selectedRow.isIntercompany || isLocked
                                      }
                                      data-testid={`input-hours-${selectedRow.employeeId}`}
                                    />
                                  </div>
                                  <div className="space-y-1">
                                    <Label className="text-xs">
                                      Adjustment
                                    </Label>
                                    <Input
                                      type="number"
                                      step="0.01"
                                      className="text-sm"
                                      value={selectedRow.adjustment || ""}
                                      onChange={(e) =>
                                        updateDraft(
                                          selectedEmployeeId,
                                          "adjustment",
                                          parseFloat(e.target.value) || 0,
                                        )
                                      }
                                      onWheel={(e) =>
                                        (e.target as HTMLInputElement).blur()
                                      }
                                      disabled={
                                        selectedRow.isIntercompany || isLocked
                                      }
                                      data-testid={`input-adjustment-${selectedRow.employeeId}`}
                                    />
                                  </div>
                                  <div className="space-y-1">
                                    <Label className="text-xs">
                                      Adj Reason
                                    </Label>
                                    <Input
                                      className="text-sm"
                                      placeholder="Reason"
                                      value={selectedRow.adjustmentReason}
                                      onChange={(e) =>
                                        updateDraft(
                                          selectedEmployeeId,
                                          "adjustmentReason",
                                          e.target.value,
                                        )
                                      }
                                      disabled={
                                        selectedRow.isIntercompany || isLocked
                                      }
                                      data-testid={`input-adj-reason-${selectedRow.employeeId}`}
                                    />
                                  </div>
                                </div>
                              </div>

                              <div className="space-y-1">
                                <p className="text-xs font-medium text-muted-foreground uppercase tracking-wide flex items-center gap-2 flex-wrap">
                                  Payment Split
                                  {isLocked && (
                                    <>
                                      <span className="text-[10px] text-muted-foreground font-normal normal-case tracking-normal">
                                        Read-only — past period
                                      </span>
                                      <Button
                                        type="button"
                                        size="sm"
                                        variant="outline"
                                        className="h-6 px-2 text-[10px] gap-1 normal-case tracking-normal font-normal"
                                        onClick={() => setUnlockedCtxKey(currentCtxKey)}
                                        data-testid="button-unlock-period"
                                      >
                                        <LockOpen className="h-3 w-3" />
                                        Unlock to edit
                                      </Button>
                                    </>
                                  )}
                                  {isUnlocked && (
                                    <>
                                      <span className="text-[10px] text-orange-600 dark:text-orange-400 font-normal normal-case tracking-normal">
                                        Editing past period — Save &amp; lock to sync ledger
                                      </span>
                                      <Button
                                        type="button"
                                        size="sm"
                                        variant="ghost"
                                        className="h-6 px-2 text-[10px] gap-1 normal-case tracking-normal font-normal"
                                        onClick={() => saveMutation.mutate()}
                                        disabled={saveMutation.isPending}
                                        data-testid="button-relock-period"
                                      >
                                        <Lock className="h-3 w-3" />
                                        {saveMutation.isPending ? "Saving…" : "Save & lock"}
                                      </Button>
                                    </>
                                  )}
                                </p>
                                <div className="grid grid-cols-3 gap-3">
                                  <div className="space-y-1">
                                    <Label className="text-xs">Gross</Label>
                                    <Input
                                      type="number"
                                      step="0.01"
                                      min="0"
                                      className="text-sm"
                                      value={selectedRow.grossAmount || ""}
                                      onChange={(e) =>
                                        updateDraft(
                                          selectedEmployeeId,
                                          "grossAmount",
                                          parseFloat(e.target.value) || 0,
                                        )
                                      }
                                      onWheel={(e) =>
                                        (e.target as HTMLInputElement).blur()
                                      }
                                      disabled={
                                        selectedRow.isIntercompany || isLocked
                                      }
                                      data-testid={`input-gross-${selectedRow.employeeId}`}
                                    />
                                  </div>
                                  <div className="space-y-1">
                                    <Label className="text-xs">Cash</Label>
                                    <Input
                                      type="number"
                                      step="0.01"
                                      min="0"
                                      className="text-sm"
                                      value={selectedRow.cashAmount || ""}
                                      onChange={(e) =>
                                        updateDraft(
                                          selectedEmployeeId,
                                          "cashAmount",
                                          parseFloat(e.target.value) || 0,
                                        )
                                      }
                                      onWheel={(e) =>
                                        (e.target as HTMLInputElement).blur()
                                      }
                                      disabled={
                                        selectedRow.isIntercompany || isLocked
                                      }
                                      data-testid={`input-cash-${selectedRow.employeeId}`}
                                    />
                                  </div>
                                  <div className="space-y-1">
                                    <Label className="text-xs flex items-center gap-1">
                                      Tax (PAYG)
                                      {selectedRow.taxOverridden && (
                                        <Badge
                                          variant="outline"
                                          className="text-[10px] px-1 py-0 no-default-active-elevate"
                                        >
                                          Manual
                                        </Badge>
                                      )}
                                    </Label>
                                    <div className="flex items-center gap-1">
                                      <Input
                                        type="number"
                                        step="1"
                                        min="0"
                                        className={`text-sm ${selectedRow.taxOverridden ? "border-orange-400 dark:border-orange-600" : ""}`}
                                        value={selectedRow.taxAmount || ""}
                                        onChange={(e) =>
                                          updateDraft(
                                            selectedEmployeeId,
                                            "taxAmount",
                                            parseFloat(e.target.value) || 0,
                                          )
                                        }
                                        onWheel={(e) =>
                                          (e.target as HTMLInputElement).blur()
                                        }
                                        disabled={
                                          selectedRow.isIntercompany || isLocked
                                        }
                                        data-testid={`input-tax-${selectedRow.employeeId}`}
                                      />
                                      {selectedRow.taxOverridden && (
                                        <Button
                                          size="icon"
                                          variant="ghost"
                                          onClick={() => {
                                            setPayrollDrafts((prev) => {
                                              const ctxDrafts =
                                                prev[currentCtxKey];
                                              if (
                                                !ctxDrafts?.[selectedEmployeeId]
                                              )
                                                return prev;
                                              const row = {
                                                ...ctxDrafts[
                                                  selectedEmployeeId
                                                ],
                                                taxOverridden: false,
                                              };
                                              return {
                                                ...prev,
                                                [currentCtxKey]: {
                                                  ...ctxDrafts,
                                                  [selectedEmployeeId]:
                                                    recalcRow(row),
                                                },
                                              };
                                            });
                                          }}
                                          data-testid={`button-reset-tax-${selectedRow.employeeId}`}
                                        >
                                          <RotateCcw className="w-3.5 h-3.5" />
                                        </Button>
                                      )}
                                    </div>
                                  </div>
                                </div>
                              </div>

                              <div className="space-y-1">
                                <p className="text-xs font-medium text-muted-foreground uppercase tracking-wide">
                                  Results
                                </p>
                                <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                                  <div className="space-y-1">
                                    <Label className="text-xs">
                                      Calculated
                                    </Label>
                                    <div
                                      className="font-mono text-sm bg-muted/50 rounded-md px-3 py-2"
                                      data-testid={`text-calculated-${selectedRow.employeeId}`}
                                    >
                                      {fmtMoney(selectedRow.calculatedAmount)}
                                    </div>
                                  </div>
                                  <div className="space-y-1">
                                    <Label className="text-xs">
                                      Total w/ Adj
                                    </Label>
                                    <div
                                      className={`font-mono text-sm font-medium rounded-md px-3 py-2 ${
                                        selectedRow.totalWithAdjustment < 0
                                          ? "bg-red-100 dark:bg-red-950/40 text-red-700 dark:text-red-400"
                                          : "bg-muted/50"
                                      }`}
                                      data-testid={`text-total-${selectedRow.employeeId}`}
                                    >
                                      {fmtMoney(
                                        selectedRow.totalWithAdjustment,
                                      )}
                                    </div>
                                  </div>
                                  <div className="space-y-1">
                                    <Label className="text-xs">
                                      Super (11.5%)
                                    </Label>
                                    <div
                                      className="font-mono text-sm bg-muted/50 rounded-md px-3 py-2"
                                      data-testid={`text-super-${selectedRow.employeeId}`}
                                    >
                                      {fmtMoney(selectedRow.superAmount)}
                                    </div>
                                  </div>
                                  <div className="space-y-1">
                                    <Label className="text-xs">
                                      Bank Deposit
                                    </Label>
                                    <div
                                      className="font-mono text-sm bg-muted/50 rounded-md px-3 py-2 font-medium"
                                      data-testid={`text-bank-${selectedRow.employeeId}`}
                                    >
                                      {fmtMoney(selectedRow.bankDepositAmount)}
                                    </div>
                                  </div>
                                </div>
                              </div>
                            </div>
                          )}

                          <div className="space-y-1">
                            <p className="text-xs font-medium text-muted-foreground uppercase tracking-wide flex items-center gap-2">
                              Memo
                              {memoSaveMutation.isPending && (
                                <span className="text-[10px] text-muted-foreground font-normal">
                                  Saving…
                                </span>
                              )}
                            </p>
                            <Textarea
                              className="text-sm resize-none"
                              placeholder="Employee memo (삭제할 때까지 유지됩니다)"
                              value={selectedRow.persistentMemo}
                              onChange={(e) =>
                                updateDraft(
                                  selectedEmployeeId,
                                  "persistentMemo",
                                  e.target.value,
                                )
                              }
                              onBlur={(e) => {
                                memoSaveMutation.mutate({
                                  employeeId: selectedRow.employeeId,
                                  memo: e.target.value,
                                });
                              }}
                              rows={2}
                              data-testid={`textarea-memo-${selectedRow.employeeId}`}
                            />
                          </div>
                        </CardContent>
                      </Card>
                    ) : (
                      <Card className="flex-1 flex items-center justify-center">
                        <p className="text-muted-foreground text-sm">
                          직원을 선택하세요
                        </p>
                      </Card>
                    )}
                  </div>
                </div>
              );
            })()}

            {selectedStore && (
              <div className="space-y-2">
                <Label className="text-sm">
                  Global Payroll Note ({selectedStore.name})
                </Label>
                <Textarea
                  value={globalNote}
                  onChange={(e) => setGlobalNote(e.target.value)}
                  placeholder="이 매장의 급여 관련 메모를 입력하세요 (삭제할 때까지 유지됩니다)"
                  className="text-sm"
                  data-testid="textarea-global-note"
                />
              </div>
            )}

            <div className="flex justify-end gap-2">
              {currentCtxHasDraft && (
                <Button
                  variant="outline"
                  onClick={clearCurrentDraft}
                  disabled={saveMutation.isPending}
                  data-testid="button-clear-draft"
                  title="Reset all fields to the last saved DB values"
                >
                  <RotateCcw className="h-4 w-4 mr-2" />
                  Clear Draft
                </Button>
              )}
              <Button
                onClick={() => {
                  // §6.3.12 Q3: warn if PENDING shifts remain in this period
                  if (pendingShiftsInPeriod.length > 0) {
                    setPendingProceed(() => () => saveMutation.mutate());
                    setPendingWarningOpen(true);
                  } else {
                    saveMutation.mutate();
                  }
                }}
                disabled={saveMutation.isPending || rows.length === 0}
                data-testid="button-save-payroll"
              >
                <Save className="h-4 w-4 mr-2" />
                {saveMutation.isPending ? "Saving..." : "Save All Payroll"}
              </Button>
            </div>
          </>
        )}
      </div>

      <Dialog
        open={bankTrackerOpen}
        onOpenChange={(open) => {
          setBankTrackerOpen(open);
          if (!open) setTrackerStoreFilter(null);
        }}
      >
        <DialogContent className="max-w-2xl max-h-[80vh] flex flex-col">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Landmark className="h-4 w-4" />
              Bank Transfer Tracker
              <span className="text-sm font-normal text-muted-foreground ml-1">
                {periodStart} ~ {periodEnd}
              </span>
            </DialogTitle>
          </DialogHeader>

          {/* Per-store totals — quick glance at what each store is paying out. */}
          {bankDeposits && bankDeposits.length > 0 && (() => {
            const byStore = new Map<string, { total: number; count: number; doneCount: number; doneAmount: number }>();
            for (const e of bankDeposits) {
              const s = byStore.get(e.storeName) ?? { total: 0, count: 0, doneCount: 0, doneAmount: 0 };
              s.total += e.bankDepositAmount;
              s.count += 1;
              if (e.isBankTransferDone) {
                s.doneCount += 1;
                s.doneAmount += e.bankDepositAmount;
              }
              byStore.set(e.storeName, s);
            }
            const sorted = Array.from(byStore.entries()).sort(([a], [b]) => a.localeCompare(b));
            return (
              <div className="grid gap-2 pb-1" style={{ gridTemplateColumns: `repeat(${sorted.length}, minmax(0,1fr))` }}>
                {sorted.map(([name, s]) => {
                  const remaining = s.total - s.doneAmount;
                  const allDone = s.doneCount === s.count;
                  const isSelected = trackerStoreFilter === name;
                  return (
                    <div
                      key={name}
                      role="button"
                      tabIndex={0}
                      onClick={() =>
                        setTrackerStoreFilter((prev) => (prev === name ? null : name))
                      }
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          setTrackerStoreFilter((prev) => (prev === name ? null : name));
                        }
                      }}
                      aria-pressed={isSelected}
                      data-testid={`card-store-total-${name.toLowerCase()}`}
                      className={`rounded-md border px-3 py-2.5 cursor-pointer transition-colors hover:bg-muted/60 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary ${
                        isSelected
                          ? "bg-primary/10 border-primary ring-1 ring-primary"
                          : "bg-muted/30"
                      }`}
                      title={isSelected ? `Click to clear filter` : `Click to show only ${name}`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{name}</div>
                        <div className="text-[10px] text-muted-foreground">
                          {s.doneCount}/{s.count} done
                        </div>
                      </div>
                      <div className="flex items-center gap-2 mt-1">
                        <span className="font-mono font-semibold text-base tabular-nums">
                          ${s.total.toLocaleString("en-AU", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                        </span>
                        <button
                          type="button"
                          onClick={async (e) => {
                            e.stopPropagation();
                            try {
                              await navigator.clipboard.writeText(s.total.toFixed(2));
                              toast({ title: "Copied", description: `${name} total $${s.total.toFixed(2)} copied` });
                            } catch {
                              toast({ title: "Copy failed", variant: "destructive" });
                            }
                          }}
                          data-testid={`button-copy-store-total-${name.toLowerCase()}`}
                          className="h-6 w-6 flex items-center justify-center rounded text-muted-foreground/60 hover:text-foreground hover:bg-muted transition-colors"
                          title={`Copy ${name} total`}
                          aria-label={`Copy ${name} total`}
                        >
                          <Copy className="h-3 w-3" />
                        </button>
                      </div>
                      {!allDone && s.doneCount > 0 && (
                        <div className="text-[11px] text-amber-600 dark:text-amber-400 mt-0.5 tabular-nums">
                          Remaining: ${remaining.toLocaleString("en-AU", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                        </div>
                      )}
                      {allDone && (
                        <div className="text-[11px] text-green-600 dark:text-green-400 mt-0.5 flex items-center gap-1">
                          <CheckCircle2 className="h-3 w-3" />
                          All transferred
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            );
          })()}

          <div className="flex-1 overflow-y-auto">
            {bankDepositsLoading ? (
              <div className="space-y-2 py-4">
                {Array.from({ length: 5 }).map((_, i) => (
                  <Skeleton key={i} className="h-10 w-full" />
                ))}
              </div>
            ) : !bankDeposits || bankDeposits.length === 0 ? (
              <div className="text-center py-12 text-muted-foreground">
                <Landmark className="w-10 h-10 mx-auto mb-3 opacity-40" />
                <p>이 기간에 은행 이체 대상 직원이 없습니다</p>
              </div>
            ) : (
              <div className="space-y-0 border rounded-md overflow-hidden">
                <div className="grid grid-cols-[1fr_1fr_110px_64px] gap-0 bg-muted/50 px-4 py-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground border-b">
                  <span>Store</span>
                  <span>Employee</span>
                  <span className="text-right">Bank Deposit</span>
                  <span className="text-center">Done</span>
                </div>
                {visibleBankDeposits.map((entry) => {
                  const isPending =
                    bankTransferMutation.isPending ||
                    settlementTransferMutation.isPending;
                  const dimText = entry.isBankTransferDone
                    ? "text-muted-foreground line-through"
                    : "";
                  return (
                    <div
                      key={entry.payrollId}
                      className={`grid grid-cols-[1fr_1fr_110px_64px] gap-0 px-4 py-2.5 text-sm border-b last:border-b-0 items-center transition-colors ${
                        entry.isBankTransferDone
                          ? "bg-muted/30"
                          : entry.isIntercompany
                            ? "bg-blue-50/40 dark:bg-blue-950/20"
                            : ""
                      }`}
                      data-testid={`row-bank-transfer-${entry.payrollId}`}
                    >
                      {/* Store column */}
                      <div className="min-w-0">
                        <span
                          className={`font-medium truncate block ${dimText}`}
                          data-testid={`text-bank-store-${entry.payrollId}`}
                        >
                          {entry.storeName}
                        </span>
                        {entry.isIntercompany && (
                          <span className="text-[10px] font-semibold uppercase tracking-wide text-blue-600 dark:text-blue-400">
                            Intercompany
                          </span>
                        )}
                      </div>

                      {/* Employee / details column */}
                      <div className="min-w-0">
                        <div className="flex items-center gap-1 min-w-0">
                          <span
                            className={`truncate ${dimText}`}
                            data-testid={`text-bank-employee-${entry.payrollId}`}
                          >
                            {entry.employeeName}
                          </span>
                          <button
                            type="button"
                            onClick={async (e) => {
                              e.stopPropagation();
                              try {
                                await navigator.clipboard.writeText(entry.employeeName);
                                toast({ title: "Copied", description: `"${entry.employeeName}" copied` });
                              } catch {
                                toast({ title: "Copy failed", variant: "destructive" });
                              }
                            }}
                            data-testid={`button-copy-bank-name-${entry.payrollId}`}
                            className="h-5 w-5 flex items-center justify-center rounded text-muted-foreground/50 hover:text-foreground hover:bg-muted transition-colors shrink-0"
                            title="Copy employee name"
                            aria-label="Copy employee name"
                          >
                            <Copy className="h-3 w-3" />
                          </button>
                        </div>
                        {entry.isIntercompany ? (
                          <span className="text-xs text-blue-600 dark:text-blue-400 flex items-center gap-1 truncate">
                            <ArrowRightLeft className="h-3 w-3 flex-shrink-0" />
                            Transfer to {entry.destinationStoreName}
                          </span>
                        ) : entry.bsb && entry.accountNo ? (
                          <span className="text-xs text-muted-foreground block truncate">
                            {entry.bsb} / {entry.accountNo}
                          </span>
                        ) : null}
                      </div>

                      {/* Amount + copy button */}
                      <div className="flex items-center justify-end gap-1">
                        <button
                          type="button"
                          onClick={async (e) => {
                            e.stopPropagation();
                            try {
                              await navigator.clipboard.writeText(entry.bankDepositAmount.toFixed(2));
                              toast({ title: "Copied", description: `$${entry.bankDepositAmount.toFixed(2)} copied for ${entry.employeeName}` });
                            } catch {
                              toast({ title: "Copy failed", variant: "destructive" });
                            }
                          }}
                          data-testid={`button-copy-bank-amount-${entry.payrollId}`}
                          className="h-6 w-6 flex items-center justify-center rounded text-muted-foreground/60 hover:text-foreground hover:bg-muted transition-colors"
                          title="Copy amount to clipboard"
                          aria-label="Copy amount"
                        >
                          <Copy className="h-3 w-3" />
                        </button>
                        <span
                          className={`font-mono text-right font-medium ${dimText}`}
                          data-testid={`text-bank-amount-${entry.payrollId}`}
                        >
                          {`$${entry.bankDepositAmount.toLocaleString("en-AU", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`}
                        </span>
                      </div>

                      {/* Done checkbox */}
                      <div className="flex flex-col items-center gap-0.5">
                        <Checkbox
                          checked={entry.isBankTransferDone}
                          disabled={isPending}
                          onCheckedChange={(checked) => {
                            if (entry.isIntercompany) {
                              const settlementId = entry.payrollId.replace(
                                /^ics_/,
                                "",
                              );
                              settlementTransferMutation.mutate({
                                settlementId,
                                isBankTransferDone: !!checked,
                              });
                            } else {
                              bankTransferMutation.mutate({
                                payrollId: entry.payrollId,
                                isBankTransferDone: !!checked,
                              });
                            }
                          }}
                          data-testid={`checkbox-bank-done-${entry.payrollId}`}
                        />
                        {entry.isBankTransferDone && entry.bankTransferDate && (
                          <span className="text-[10px] text-muted-foreground whitespace-nowrap">
                            {entry.bankTransferDate}
                          </span>
                        )}
                      </div>
                    </div>
                  );
                })}
                <div className="grid grid-cols-[1fr_1fr_110px_64px] gap-0 px-4 py-2.5 bg-muted/50 items-center border-t">
                  <span className="text-xs font-semibold uppercase tracking-wide text-muted-foreground col-span-2">
                    {trackerStoreFilter ? `Total · ${trackerStoreFilter}` : "Total"}
                  </span>
                  <span
                    className="font-mono text-right font-semibold text-sm"
                    data-testid="text-bank-total"
                  >
                    {`$${visibleBankDeposits.reduce((s, e) => s + e.bankDepositAmount, 0).toLocaleString("en-AU", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`}
                  </span>
                  <div className="flex items-center justify-center">
                    {visibleBankDeposits.length > 0 && visibleBankDeposits.every((e) => e.isBankTransferDone) ? (
                      <CheckCircle2 className="h-4 w-4 text-green-600 dark:text-green-400" />
                    ) : (
                      <Circle className="h-4 w-4 text-muted-foreground" />
                    )}
                  </div>
                </div>
              </div>
            )}
          </div>
        </DialogContent>
      </Dialog>

      {/* §6.3.12 Back-pay review modal */}
      <Dialog open={backPayModalOpen} onOpenChange={setBackPayModalOpen}>
        <DialogContent className="max-w-3xl max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>지난 페이롤 누락 시프트 — Back Pay 처리</DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <div className="text-xs text-muted-foreground">
              각 시프트는 이미 페이롤이 마감된 기간에 사후 추가/승인됐어. 선택해서 현재
              페이롤({periodStart} ~ {periodEnd})에 Back Pay 라인으로 추가할 수 있어.
              한 번 적용된 시프트는 다시 안 나타남.
            </div>

            {backPayCandidates.length === 0 ? (
              <div className="text-sm text-muted-foreground py-8 text-center">
                현재 처리 대기 중인 누락 시프트가 없어.
              </div>
            ) : (
              backPayCandidates.map((g) => {
                const currentRow = rows.find((r) => r.employeeId === g.employeeId);
                const targetPayrollId = currentRow?.payrollId;
                const selected = backPaySelections[g.employeeId] || new Set<string>();
                const allChecked = g.shifts.length > 0 && g.shifts.every((s) => selected.has(s.shiftTimesheetId));
                const someChecked = g.shifts.some((s) => selected.has(s.shiftTimesheetId));
                const selectedHours = g.shifts
                  .filter((s) => selected.has(s.shiftTimesheetId))
                  .reduce((sum, s) => sum + s.hours, 0);
                const selectedAmount = g.shifts
                  .filter((s) => selected.has(s.shiftTimesheetId))
                  .reduce((sum, s) => sum + s.amount, 0);

                return (
                  <div key={`${g.employeeId}-${g.originalPeriodStart}`} className="border rounded-md p-3 space-y-2" data-testid={`back-pay-group-${g.employeeId}`}>
                    <div className="flex items-center justify-between gap-3 flex-wrap">
                      <div>
                        <div className="font-semibold text-sm">
                          {g.employeeName}
                          {g.isFixedSalary && (
                            <span className="ml-2 text-[10px] font-medium px-1.5 py-0.5 rounded bg-blue-100 text-blue-700 dark:bg-blue-950/40 dark:text-blue-300">
                              고정급 · 시간만 기록
                            </span>
                          )}
                        </div>
                        <div className="text-xs text-muted-foreground">
                          원 페이롤 기간: {g.originalPeriodStart} ~ {g.originalPeriodEnd} · 시급 ${g.rate.toFixed(2)}
                        </div>
                      </div>
                      <div className="text-xs text-right">
                        <div>
                          총 누락: <span className="font-mono">{g.totalHours}h</span>
                          {g.isFixedSalary
                            ? <span className="text-muted-foreground"> · 지급 $0</span>
                            : <span className="font-mono"> / ${g.totalAmount.toFixed(2)}</span>}
                        </div>
                        {someChecked && (
                          <div className="text-amber-700 dark:text-amber-400">
                            선택: <span className="font-mono">+{selectedHours.toFixed(2)}h</span>
                            {g.isFixedSalary
                              ? <span> · 지급 $0</span>
                              : <span className="font-mono"> / +${selectedAmount.toFixed(2)}</span>}
                          </div>
                        )}
                      </div>
                    </div>

                    <div className="space-y-1">
                      <div className="flex items-center gap-2 text-xs border-b pb-1 mb-1">
                        <Checkbox
                          checked={allChecked}
                          onCheckedChange={(v) => {
                            setBackPaySelections((prev) => {
                              const next = new Set(prev[g.employeeId] || []);
                              if (v) g.shifts.forEach((s) => next.add(s.shiftTimesheetId));
                              else g.shifts.forEach((s) => next.delete(s.shiftTimesheetId));
                              return { ...prev, [g.employeeId]: next };
                            });
                          }}
                          data-testid={`checkbox-select-all-${g.employeeId}`}
                        />
                        <span className="text-muted-foreground">전체 선택</span>
                      </div>
                      {g.shifts.map((s) => {
                        const checked = selected.has(s.shiftTimesheetId);
                        return (
                          <div key={s.shiftTimesheetId} className="flex items-center gap-3 text-xs py-1">
                            <Checkbox
                              checked={checked}
                              onCheckedChange={(v) => {
                                setBackPaySelections((prev) => {
                                  const next = new Set(prev[g.employeeId] || []);
                                  if (v) next.add(s.shiftTimesheetId);
                                  else next.delete(s.shiftTimesheetId);
                                  return { ...prev, [g.employeeId]: next };
                                });
                              }}
                              data-testid={`checkbox-shift-${s.shiftTimesheetId}`}
                            />
                            <span className="font-mono">{s.date}</span>
                            <span className="font-mono text-muted-foreground">
                              {s.actualStartTime}–{s.actualEndTime}
                            </span>
                            <span className="font-mono">{s.hours}h</span>
                            <span className="font-mono">${s.amount.toFixed(2)}</span>
                            <span className="ml-auto text-muted-foreground">
                              승인 {new Date(s.approvedAt).toLocaleString("en-AU", { timeZone: "Australia/Sydney", dateStyle: "short", timeStyle: "short" })}
                            </span>
                          </div>
                        );
                      })}
                    </div>

                    <div className="flex justify-end pt-1">
                      {!targetPayrollId ? (
                        <span className="text-xs text-muted-foreground italic">
                          이 직원의 현재 페이롤 row가 없어 — 먼저 페이롤 Save 후 적용 가능
                        </span>
                      ) : (
                        <Button
                          size="sm"
                          disabled={!someChecked || backPayApplyMutation.isPending}
                          onClick={() => {
                            backPayApplyMutation.mutate({
                              payrollId: targetPayrollId,
                              shiftTimesheetIds: Array.from(selected),
                            });
                            // Clear selection optimistically; refetch will repopulate
                            setBackPaySelections((prev) => ({ ...prev, [g.employeeId]: new Set() }));
                          }}
                          data-testid={`button-apply-back-pay-${g.employeeId}`}
                        >
                          현재 페이롤에 Back Pay 적용
                        </Button>
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </DialogContent>
      </Dialog>

      {/* §6.3.12 PENDING-shifts warning before save (Q3) */}
      <Dialog open={pendingWarningOpen} onOpenChange={setPendingWarningOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>미승인 시프트가 남아있어</DialogTitle>
          </DialogHeader>
          <div className="space-y-3">
            <div className="text-sm">
              현재 페이롤 기간({periodStart} ~ {periodEnd})에 아직 PENDING 상태인 시프트가
              <span className="font-semibold text-amber-700 dark:text-amber-400"> {pendingShiftsInPeriod.length}건 </span>
              남아있어. 지금 페이롤을 실행하면 이 시프트들은 포함되지 않고, 나중에 별도 Back Pay로 처리해야 해.
            </div>
            <div className="max-h-48 overflow-y-auto border rounded-md p-2 space-y-1">
              {pendingShiftsInPeriod.slice(0, 20).map((ts) => (
                <div key={ts.id} className="text-xs flex gap-2">
                  <span className="font-mono">{ts.date}</span>
                  <span className="font-mono text-muted-foreground">{ts.actualStartTime}–{ts.actualEndTime}</span>
                  <span className="ml-auto text-muted-foreground">{ts.employeeId.slice(0, 8)}</span>
                </div>
              ))}
              {pendingShiftsInPeriod.length > 20 && (
                <div className="text-xs text-muted-foreground italic">…그 외 {pendingShiftsInPeriod.length - 20}건</div>
              )}
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <Button variant="outline" onClick={() => { setPendingWarningOpen(false); setPendingProceed(null); }}>
                취소
              </Button>
              <Button
                onClick={() => {
                  setPendingWarningOpen(false);
                  const fn = pendingProceed;
                  setPendingProceed(null);
                  fn?.();
                }}
                data-testid="button-proceed-with-pending"
              >
                그래도 저장
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {historyGroup && (
        <HistoryModal
          group={historyGroup}
          cycleStart={periodStart}
          cycleEnd={periodEnd}
          isPaid={
            !!currentData?.find((d) => d.employee.id === historyGroup.employeeId)
              ?.payroll?.isBankTransferDone
          }
          onClose={() => setHistoryEmployeeId(null)}
          onReverted={() => setHistoryEmployeeId(null)}
        />
      )}
    </AdminLayout>
  );
}
