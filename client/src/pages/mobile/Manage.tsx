// The phone "Manage" menu: the admin pages an owner or manager reaches from the Staff Portal.
// Which rows a person sees comes from Access Control (the same table the computer's sidebar reads);
// whether a page has a phone screen at all is fixed here.
import { useEffect } from "react";
import { useQuery } from "@tanstack/react-query";
import { ahead } from "@/lib/ahead";
import { useLocation } from "wouter";
import { phoneTarget } from "@shared/phonePages";
import { Bell, MessageSquareText, SlidersHorizontal, CalendarDays, LayoutDashboard, ChevronRight, ClipboardCheck, FileText, History, Megaphone, Package, Store, Truck, UserCheck, Users, Wallet, type LucideIcon } from "lucide-react";
import { getPayrollCycleStart, shiftDate } from "@shared/payrollCycle";
import { CARD_SHADOW } from "@/pages/admin/Ordering";

type Row = { title: string; url: string; icon: LucideIcon; sub?: string; ownerOnly?: boolean };
export const APPROVALS_URL = "/admin/approvals";
const GROUPS: { label: string; rows: Row[] }[] = [
  { label: "Team", rows: [
    { title: "Pending approvals", url: APPROVALS_URL, icon: ClipboardCheck },
    { title: "Roster", url: "/admin/rosters", icon: CalendarDays },
    { title: "Attendance history", url: "/admin/timesheets", icon: History },
    { title: "Employees", url: "/admin/employees", icon: Users },
    { title: "Candidates", url: "/admin/candidates", icon: UserCheck },
  ] },
  { label: "Suppliers and money", rows: [
    { title: "Cash & close", url: "/admin/cash", icon: Wallet },
    { title: "Invoices", url: "/admin/suppliers/invoices", icon: FileText },
    { title: "Suppliers", url: "/admin/suppliers", icon: Truck },
    { title: "Products", url: "/admin/products", icon: Package },
  ] },
  { label: "Store", rows: [
    { title: "Notices", url: "/admin/notices", icon: Megaphone },
    // not in Access Control: the computer keeps every Settings page to the owner
    { title: "Store settings", url: "/admin/settings/store-config", icon: Store, ownerOnly: true },
    { title: "Notification settings", url: "/admin/settings/notifications", icon: Bell, ownerOnly: true },
    { title: "Welcome text", url: "/admin/settings/welcome-text", icon: MessageSquareText, ownerOnly: true, sub: "What a new starter is texted when hired" },
    { title: "Employee fields", url: "/admin/settings/employee-fields", icon: SlidersHorizontal, ownerOnly: true, sub: "What staff must fill in, and what only you see" },
  ] },
];
const DASHBOARD: Row = { title: "Dashboard", url: "/admin", icon: LayoutDashboard, sub: "Today's sales, labour, what needs you" };
// A phone (narrower than 768 px) only opens pages that have a phone layout (shared/phonePages.ts): the other rows are
// named in the last line instead. A wider screen keeps every row, the Dashboard one included.
const onPhone = () => window.innerWidth < 768;
const shown = (row: Row) => !onPhone() || !!phoneTarget(row.url);
const computerOnly = () => [DASHBOARD, ...GROUPS.flatMap(g => g.rows)].filter(row => !shown(row)).map(row => row.title).concat("Accounts payable", "Cash flow", "Payroll", "Storage", "Stores").join(", ");

type Perm = { role: string; route: string; allowed: boolean };
type Pending = { date: string; actualStartTime: string; actualEndTime: string; scheduledStartTime: string | null; scheduledEndTime: string | null; isUnscheduled: boolean };
/** A timesheet that is exactly the rostered shift: these can be approved in one go. */
export const asRostered = (t: Pending) => !t.isUnscheduled && !!t.scheduledStartTime && !!t.scheduledEndTime
  && t.actualStartTime.slice(0, 5) === t.scheduledStartTime.slice(0, 5) && t.actualEndTime.slice(0, 5) === t.scheduledEndTime.slice(0, 5);
export { isManagerial } from "@/components/BottomNav";

export function ManageTab({ role, today, onOpenApprovals, onOpenRoster, onOpenAttendance }: { role?: string | null; today: string; onOpenApprovals: () => void; onOpenRoster: () => void; onOpenAttendance: () => void }) {
  const r = (role ?? "").toUpperCase();
  const owner = r === "ADMIN" || r === "OWNER";
  const [, navigate] = useLocation();
  const { data: perms = [] } = useQuery<Perm[]>({ queryKey: ["/api/permissions"], staleTime: 60_000, enabled: !owner });
  const can = (row: Row) => owner || (!row.ownerOnly && perms.some(p => p.role === r && p.route === row.url && p.allowed));
  // the pages this person can open from here are fetched while they read the list
  useEffect(() => { ahead(GROUPS.flatMap(g => g.rows).filter(row => shown(row) && can(row)).map(row => row.url)); }, [owner, perms.length]);

  // the one live line: what is waiting in this pay cycle and the one before (the same list the approvals screen reads)
  const { data: pending } = useQuery<Pending[]>({
    queryKey: ["/api/admin/approvals", "PENDING"],
    queryFn: () => fetch("/api/admin/approvals?status=PENDING").then(x => (x.ok ? x.json() : [])),
    enabled: can(GROUPS[0].rows[0]), staleTime: 30_000,
  });
  const from = shiftDate(getPayrollCycleStart(today), -14);
  const recent = (pending ?? []).filter(t => t.date >= from && t.date <= today);
  const same = recent.filter(asRostered).length, look = recent.length - same;
  const approvalsSub = !pending ? undefined : recent.length === 0 ? "Nothing waiting" : [look && `${look} need a look`, same && `${same} as rostered`].filter(Boolean).join(" · ");

  const open = (row: Row) => (row.url === APPROVALS_URL ? onOpenApprovals() : row.url === "/admin/rosters" ? onOpenRoster() : row.url === "/admin/timesheets" ? onOpenAttendance() : navigate(row.url)); // inside the app (no page reload), so Back and the edge swipe return here
  const line = (row: Row, first: boolean) => {
    const sub = row.url === APPROVALS_URL ? approvalsSub : row.sub;
    return (
      <button key={row.url} type="button" onClick={() => open(row)} data-testid={`manage-row-${row.url.split("/").pop() || "dashboard"}`}
        className={`flex w-full items-center gap-3 py-3.5 text-left ${first ? "" : "border-t border-black/[0.07]"}`}>
        <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-[#f5f5f5]"><row.icon className="h-[22px] w-[22px]" strokeWidth={1.6} /></span>
        <span className="min-w-0 flex-1">
          <span className="block text-[17px] font-semibold leading-snug">{row.title}</span>
          {sub && <span className="block text-[14px] leading-snug text-[#6a6a6a]">{sub}</span>}
        </span>
        {row.url === APPROVALS_URL && look > 0 && <span className="rounded-full bg-[#ef4444] px-2.5 py-0.5 text-[13px] font-bold text-white" data-testid="badge-approvals">{look}</span>}
        <ChevronRight className="h-5 w-5 shrink-0 text-[#b0b0b0]" />
      </button>
    );
  };
  const card = (rows: Row[]) => <div className="rounded-[20px] bg-white px-4" style={{ boxShadow: CARD_SHADOW }}>{rows.map((row, i) => line(row, i === 0))}</div>;
  const groups = GROUPS.map(g => ({ ...g, rows: g.rows.filter(row => can(row) && shown(row)) })).filter(g => g.rows.length);
  const moneyShown = groups.some(g => g.rows.some(x => x.url === "/admin/cash" || x.url === "/admin/suppliers/invoices"));

  return (
    <div className="flex flex-col gap-6 px-4 pb-8 pt-5 text-[#222222]" style={{ background: "#ffffff", minHeight: "100%", fontFamily: "'Airbnb Cereal VF', Circular, -apple-system, system-ui, Roboto, 'Helvetica Neue', sans-serif" }} data-testid="manage-tab">
      <div>
        <p className="text-[13px] text-[#6a6a6a]">{new Date(today + "T00:00:00").toLocaleDateString("en-AU", { weekday: "long", day: "numeric", month: "long" })}</p>
      </div>
      {can(DASHBOARD) && shown(DASHBOARD) && card([DASHBOARD])}
      {groups.map(g => (
        <section key={g.label} className="flex flex-col gap-2.5">
          <p className="pl-1 text-[13px] font-semibold text-[#6a6a6a]">{g.label === "Suppliers and money" && !moneyShown ? "Suppliers" : g.label}</p>
          {card(g.rows)}
        </section>
      ))}
      {owner && <p className="-mt-2 px-1 text-[13px] leading-snug text-[#929292]" data-testid="text-computer-only">On the computer only: {computerOnly()}.</p>}
    </div>
  );
}
