// Employees (owner, 2026-12-07; mockup data/mockups/employees.png phone 1): everyone by store, the name they go by large,
// the pay on the right, and a tag only where something needs the owner — a visa ending, details missing, no pay rate,
// VEVO not checked (lib/employeeNeeds.ts). Making someone inactive is on their own screen behind a confirm, not here.
import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useLocation } from "wouter";
import { ChevronDown, Search, SlidersHorizontal } from "lucide-react";
import { AdminLayout } from "@/components/layouts/AdminLayout";
import { AppHeader, HEADER_ROUND } from "@/components/AppHeader";
import { Select, SelectContent, SelectItem, SelectTrigger } from "@/components/ui/select";
import { useAdminRole } from "@/contexts/AdminRoleContext";
import { needsOf, payOf, tagOf } from "@/lib/employeeNeeds";
import { FIELD_RULES, type FieldRules } from "./EmployeeFields";
import type { Employee, Store, EmployeeStoreAssignment } from "@shared/schema";

const ORDER: Record<string, number> = { Sushi: 0, Sandwich: 1, HO: 2 };
const STATUS = [["ACTIVE", "Active"], ["INACTIVE", "Inactive"], ["all", "Everyone"]] as const;
export const ROLE_NAME: Record<string, string> = { ADMIN: "Owner", MANAGER: "Manager", STAFF: "Staff", EMPLOYEE: "Staff" };
export const TONE = { red: "bg-[#fdeaea] text-[#c81e1e]", amber: "bg-[#fff7e6] text-[#9a5b00]" };
export const initials = (e: { firstName?: string | null; lastName?: string | null }) => ((e.firstName?.[0] ?? "") + (e.lastName?.[0] ?? "")).toUpperCase() || "?";

export function Face({ e, size = 44 }: { e: Pick<Employee, "firstName" | "lastName" | "selfieUrl">; size?: number }) {
  const [broken, setBroken] = useState(false);
  const box = { width: size, height: size, fontSize: size / 3 };
  return e.selfieUrl && !broken
    ? <img src={e.selfieUrl} alt="" onError={() => setBroken(true)} style={box} className="shrink-0 rounded-full object-cover" />
    : <span style={box} className="flex shrink-0 items-center justify-center rounded-full bg-[#f1f1f1] font-semibold text-[#6a6a6a]">{initials(e)}</span>;
}

export function AdminEmployees() {
  const { currentRole } = useAdminRole();
  const [, go] = useLocation();
  const [q, setQ] = useState("");
  const [store, setStore] = useState("all");
  const [status, setStatus] = useState("ACTIVE");
  const { data: employees, isLoading } = useQuery<Employee[]>({ queryKey: ["/api/employees"] });
  const { data: allStores = [] } = useQuery<Store[]>({ queryKey: ["/api/stores"] });
  const { data: assignments = [] } = useQuery<EmployeeStoreAssignment[]>({ queryKey: ["/api/employee-store-assignments"] });
  const { data: rules } = useQuery<FieldRules>({ queryKey: [FIELD_RULES] });

  // the shops, in the usual order; a manager's list has only the two shops, as before
  const stores = useMemo(() => allStores.filter(s => s.active && (currentRole !== "MANAGER" || /sushi|sandwich/i.test(s.name))).sort((a, b) => (ORDER[a.name] ?? 3) - (ORDER[b.name] ?? 3)), [allStores, currentRole]);
  const storesOf = useMemo(() => {
    const m = new Map<string, string[]>();
    for (const a of assignments) m.set(a.employeeId, [...(m.get(a.employeeId) ?? []), a.storeId]);
    return m;
  }, [assignments]);
  const nameOf = (id: string) => allStores.find(s => s.id === id)?.name ?? "";
  // where someone is listed: the first of their shops in the usual order
  const homeOf = (e: Employee) => [...(storesOf.get(e.id) ?? [])].sort((a, b) => (ORDER[nameOf(a)] ?? 3) - (ORDER[nameOf(b)] ?? 3))[0] ?? "";

  const needle = q.trim().toLowerCase();
  const inStatus = (employees ?? []).filter(e => status === "all" || e.status === status);
  const shown = inStatus
    .filter(e => (store === "all" || (storesOf.get(e.id) ?? []).includes(store)) && (!needle || `${e.nickname ?? ""} ${e.firstName} ${e.lastName} ${e.email ?? ""}`.toLowerCase().includes(needle)))
    .sort((a, b) => (a.nickname || a.firstName).localeCompare(b.nickname || b.firstName));
  const groups = store === "all"
    ? [...stores.map(s => ({ id: s.id, title: s.name })), { id: "", title: "Other" }].map(g => ({ ...g, list: shown.filter(e => (stores.some(s => s.id === homeOf(e)) ? homeOf(e) : "") === g.id) }))
    : [{ id: store, title: nameOf(store), list: shown }];

  const chip = (on: boolean) => `flex h-10 shrink-0 items-center gap-1.5 rounded-full border-[1.5px] px-3.5 text-[14.5px] font-semibold ${on ? "border-[#222222] bg-[#222222] text-white" : "border-[#dddddd] bg-white text-[#222222]"}`;
  const count = (on: boolean) => on ? "font-medium text-white/70" : "font-medium text-[#6a6a6a]";
  const settings = currentRole === "ADMIN" && (
    <button type="button" onClick={() => go("/admin/settings/employee-fields")} aria-label="Employee fields" title="Employee fields: required, only me" className={HEADER_ROUND} data-testid="button-employee-fields"><SlidersHorizontal className="h-5 w-5" strokeWidth={1.8} /></button>
  );

  return (
    <AdminLayout title="Employees">
      <div className="mx-auto w-full max-w-xl" data-testid="page-employees">
        <AppHeader barOnly actions={settings || undefined} />
        {settings && <div className="mb-3 flex justify-end max-md:hidden">{settings}</div>}{/* the page's name is already in the bar above: one title only */}
        <label className="flex h-12 items-center gap-2.5 rounded-full bg-white px-4 shadow-[0_0_0_1px_rgba(0,0,0,0.08)]">
          <Search className="h-[18px] w-[18px] text-[#6a6a6a]" />
          <input value={q} onChange={e => setQ(e.target.value)} placeholder="Search by name" aria-label="Search employees" className="min-w-0 flex-1 bg-transparent text-[16px] text-[#222222] outline-none placeholder:text-[#9a9a9a]" data-testid="input-search-employees" />
        </label>
        <div className="mt-3 flex flex-wrap gap-2">
          <button type="button" aria-pressed={store === "all"} onClick={() => setStore("all")} className={chip(store === "all")} data-testid="chip-store-all">All <span className={count(store === "all")}>{inStatus.length}</span></button>
          {stores.map(s => (
            <button key={s.id} type="button" aria-pressed={store === s.id} onClick={() => setStore(store === s.id ? "all" : s.id)} className={chip(store === s.id)} data-testid={`chip-store-${s.name.toLowerCase()}`}>
              {s.name} <span className={count(store === s.id)}>{inStatus.filter(e => (storesOf.get(e.id) ?? []).includes(s.id)).length}</span>
            </button>
          ))}
          <Select value={status} onValueChange={setStatus}>
            <SelectTrigger aria-label="Status" className={`${chip(false)} ml-auto w-auto shadow-none focus:ring-0 [&>svg]:hidden`} data-testid="select-status-filter">
              {STATUS.find(([v]) => v === status)?.[1]}<ChevronDown className="!block h-4 w-4" strokeWidth={2} />
            </SelectTrigger>
            <SelectContent>{STATUS.map(([v, text]) => <SelectItem key={v} value={v}>{text}</SelectItem>)}</SelectContent>
          </Select>
        </div>

        {groups.map(g => g.list.length ? (
          <section key={g.id || "none"}>
            <p className="mb-1.5 mt-6 text-[13px] text-[#6a6a6a]">{g.title}</p>
            <div className="overflow-hidden rounded-2xl bg-white">
              {g.list.map(e => {
                const full = `${e.firstName} ${e.lastName}`.trim();
                const also = (storesOf.get(e.id) ?? []).filter(id => id !== g.id).map(nameOf).filter(Boolean);
                const sub = [e.nickname ? full : "", ["ADMIN", "MANAGER"].includes(e.role) ? ROLE_NAME[e.role] : "", also.length ? `also ${also.join(", ")}` : "", e.status !== "ACTIVE" ? "Inactive" : ""].filter(Boolean).join(" · ");
                const tag = e.status === "ACTIVE" ? tagOf(needsOf(e, rules?.requiredFields ?? [])) : null;
                const pay = payOf(e);
                return (
                  <button key={e.id} type="button" onClick={() => go(`/admin/employees/${e.id}`)} className="flex w-full items-center gap-3 border-b border-[#eeeeee] px-3.5 py-2.5 text-left last:border-0" data-testid={`row-employee-${e.id}`}>
                    <Face e={e} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[16px] font-semibold text-[#222222]" data-testid={`text-employee-name-${e.id}`}>{e.nickname || full}</span>
                      {sub && <span className="block text-[13.5px] leading-snug text-[#6a6a6a]">{sub}</span>}
                    </span>
                    <span className="flex shrink-0 flex-col items-end gap-1">
                      {"rate" in e && <span className={`text-[15.5px] font-semibold ${pay ? "text-[#222222]" : "text-[#9a9a9a]"}`}>{pay ?? "No rate"}</span>}
                      {tag && <span className={`rounded-[10px] px-2 py-0.5 text-[12px] font-semibold ${TONE[tag.tone]}`} data-testid={`tag-employee-${e.id}`}>{tag.text}</span>}
                    </span>
                  </button>
                );
              })}
            </div>
          </section>
        ) : null)}
        {!isLoading && !shown.length && <p className="mt-12 text-center text-[15px] text-[#6a6a6a]" data-testid="text-employees-empty">{employees?.length ? "Nobody matches." : "Nobody here yet. New starters appear once they are hired."}</p>}
      </div>
    </AdminLayout>
  );
}
