// One employee (owner, 2026-12-07; mockup data/mockups/employees.png phones 2 and 3): what matters first — how to reach
// them, what needs attention, the next shift — and everything else folded into sections that open as their own page
// (Back closes it). Every field the old long form had is still here, only moved. Which fields a manager is sent, and
// which staff must fill, are the owner's switches (Settings → Employee fields, shared/employeeFields.ts): a field the
// server left out is not in the record, so it is not drawn; a section with nothing left in it is not listed.
import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useLocation, useRoute } from "wouter";
import { ChevronRight, CircleAlert, CircleCheck, ClipboardCopy, Eye, FileText, Link2, Loader2, Lock, MessageCircle, Phone, ShieldCheck, TriangleAlert, X } from "lucide-react";
import { AdminLayout } from "@/components/layouts/AdminLayout";
import { AppHeader, goBack, useBackCloses } from "@/components/AppHeader";
import { PickBox, TextBox } from "@/components/BoxField";
import { OfficeOnly } from "@/components/OfficeOnly";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { useToast } from "@/hooks/use-toast";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useAuth } from "@/contexts/AuthContext";
import { useAdminRole } from "@/contexts/AdminRoleContext";
import { dayMonth, needsOf, payOf, visaDays, visaLine } from "@/lib/employeeNeeds";
import { FIELD_SECTIONS, sectionsFor } from "@shared/employeeFields";
import type { Employee, Store, InsertEmployee, EmployeeStoreAssignment, Candidate } from "@shared/schema";
import { Face, ROLE_NAME } from "./Employees";
import { FIELD_RULES, type FieldRules } from "./EmployeeFields";

type Emp = Employee & { pinSet?: boolean };
type Roster = { date: string; startTime: string; endTime: string };
const LABEL = Object.fromEntries(FIELD_SECTIONS.flatMap(s => s.fields.map(d => [d.name, d.label])));
const SECRET = ["tfn", "bsb", "accountNo", "passportNo"]; // shown as dots until tapped
const VEVO_FILLED = ["visaSubclass", "visaExpiry", "workEntitlements", "passportNo", "nationality"]; // locked while a VEVO document is on the record
const H = "mb-2 mt-6 text-[13px] text-[#6a6a6a]";
const GREY = "h-12 flex-1 rounded-full bg-[#f1f1f1] px-4 text-[15px] font-semibold text-[#222222] disabled:opacity-40";
const RED = "h-12 flex-1 rounded-full bg-[#ef4444] px-4 text-[15px] font-semibold text-white disabled:opacity-40";
const QUIET = "text-[14.5px] font-semibold text-[#222222] underline underline-offset-4";
const sydney = (d = new Date()) => d.toLocaleDateString("en-CA", { timeZone: "Australia/Sydney" });
const plus = (ymd: string, n: number) => { const d = new Date(`${ymd}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const hours = (r: Roster) => { const m = (t: string) => { const [h, mi] = (t || "0:0").split(":").map(Number); return h * 60 + mi; }; return Math.max(0, m(r.endTime) - m(r.startTime)) / 60; };
const clock = (t: string) => { const [h, m] = t.split(":").map(Number); return `${h % 12 || 12}:${String(m).padStart(2, "0")} ${h < 12 ? "am" : "pm"}`; };
const mask = (name: string, v: string) => { const head = name === "passportNo" && v.length > 5 ? 2 : 0, tail = v.length > 4 ? 2 : 0; return v.slice(0, head) + "•".repeat(Math.max(4, v.length - head - tail)) + (tail ? v.slice(-tail) : ""); };
const isPdf = (url: string) => /\.pdf($|\?)/i.test(url);

export function AdminEmployeeDetail() {
  const { toast } = useToast();
  const { user: viewer } = useAuth();
  const { currentRole } = useAdminRole();
  const isOwner = currentRole === "ADMIN";
  const [, go] = useLocation();
  const [, params] = useRoute("/admin/employees/:id");
  const employeeId = params?.id ?? "";

  const [formData, setFormData] = useState<Partial<InsertEmployee>>({});
  const [selectedStoreIds, setSelectedStoreIds] = useState<string[]>([]);
  const [storesDirty, setStoresDirty] = useState(false);
  const [perStore, setPerStore] = useState<Record<string, { rate: string; fixedAmount: string }>>({});
  const [open, setOpen] = useState<string | null>(null);
  const [revealed, setRevealed] = useState<string[]>([]);
  const [lightbox, setLightbox] = useState<string | null>(null);
  const [vevoModal, setVevoModal] = useState(false);
  const [copied, setCopied] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null); // "save" | "vevo" | "password" | an upload's field name
  const [confirmStatus, setConfirmStatus] = useState(false);
  const [pwd, setPwd] = useState(["", ""]);
  const fileRef = useRef<HTMLInputElement>(null);
  const fileFor = useRef<string>("");
  useBackCloses(!!open, () => setOpen(null));
  useEffect(() => { window.scrollTo(0, 0); document.querySelector("main")?.scrollTo(0, 0); }, [open]);

  const { data: employee, isLoading } = useQuery<Emp>({ queryKey: ["/api/employees", employeeId], enabled: !!employeeId, staleTime: 0 });
  const { data: stores = [] } = useQuery<Store[]>({ queryKey: ["/api/stores"] });
  const { data: rules } = useQuery<FieldRules>({ queryKey: [FIELD_RULES] });
  // What was written at the interview: 404 when there was none, or when the owner keeps it to himself.
  const { data: interview } = useQuery<Candidate | null>({
    queryKey: ["/api/employees", employeeId, "interview"], enabled: !!employeeId, retry: false,
    queryFn: async () => { const r = await fetch(`/api/employees/${employeeId}/interview`); return r.ok ? r.json() : null; },
  });
  const { data: assignments } = useQuery<EmployeeStoreAssignment[]>({
    queryKey: ["/api/employee-store-assignments", employeeId], enabled: !!employeeId,
    queryFn: async () => { const r = await fetch(`/api/employee-store-assignments?employee_id=${employeeId}`); if (!r.ok) throw new Error("Failed to fetch assignments"); return r.json(); },
  });
  const { data: joined } = useQuery<{ docs: { docType: string; url: string }[]; rulesAgreedAt: string | null }>({ queryKey: ["/api/employees", employeeId, "documents"], enabled: !!employeeId, retry: false });
  // The roster from this Monday to two weeks ahead: the next shift and this week's hours. No answer, no facts — never a guess.
  const today = sydney(), monday = plus(today, -((new Date(`${today}T12:00:00Z`).getUTCDay() + 6) % 7));
  const { data: roster } = useQuery<Roster[]>({
    queryKey: ["/api/rosters", employeeId, monday], enabled: !!employeeId, retry: false,
    queryFn: async () => { const r = await fetch(`/api/rosters?employeeId=${employeeId}&startDate=${monday}&endDate=${plus(today, 14)}`); if (!r.ok) throw new Error("no roster"); return r.json(); },
  });

  useEffect(() => { if (employee) setFormData({}); }, [employee]);
  useEffect(() => {
    if (!assignments) return;
    setSelectedStoreIds(assignments.map(a => a.storeId));
    setStoresDirty(false);
    setPerStore(Object.fromEntries(assignments.map(a => [a.id, { rate: a.rate || "", fixedAmount: a.fixedAmount || "" }])));
  }, [assignments]);

  if (isLoading) return <AdminLayout title="Employee"><div className="flex justify-center pt-24 text-[#6a6a6a]"><Loader2 className="h-6 w-6 animate-spin" /></div></AdminLayout>;
  if (!employee) return (
    <AdminLayout title="Employee">
      <AppHeader barOnly title="Employee" onBack={() => goBack("/admin/employees")} />
      <p className="mt-16 text-center text-[15px] text-[#6a6a6a]" data-testid="text-employee-missing">This employee is not on the list any more.</p>
      <p className="mt-4 text-center"><button type="button" className={QUIET} onClick={() => go("/admin/employees")}>All employees</button></p>
    </AdminLayout>
  );

  const cur = { ...employee, ...formData } as Emp;
  const set = (name: string, value: string | null) => setFormData(f => ({ ...f, [name]: value }));
  const full = `${employee.firstName} ${employee.lastName}`.trim();
  const sections = sectionsFor(rules?.ownerOnlyFields ?? [], isOwner).filter(s => s.id !== "office" || !!interview);
  // drawn only if the server sent it: an "Only me" field is not in a manager's copy of the record at all
  const vis = (name: string) => (name === "pin" ? "pinSet" : name) in employee; // the PIN itself is never sent, only whether one is set
  const required = rules?.requiredFields ?? [];
  const needs = employee.status === "ACTIVE" ? needsOf(cur, required) : [];
  const storeName = (id: string) => stores.find(s => s.id === id)?.name ?? "";
  const myStores = (assignments ?? []).map(a => storeName(a.storeId)).filter(Boolean);
  const payDirty = (assignments ?? []).some(a => perStore[a.id] && (perStore[a.id].rate !== (a.rate || "") || perStore[a.id].fixedAmount !== (a.fixedAmount || "")));
  const hasChanges = Object.keys(formData).length > 0 || storesDirty || payDirty;
  const refresh = () => Promise.all([["/api/employees", employeeId], ["/api/employees"], ["/api/employee-store-assignments"], ["/api/payrolls/current"]].map(queryKey => queryClient.invalidateQueries({ queryKey })));
  const oops = (e: any) => toast({ title: "That did not save", description: String(e?.message ?? "").replace(/^\d+: /, ""), variant: "destructive" });
  const put = (data: Record<string, unknown>) => apiRequest("PUT", `/api/employees/${employeeId}`, data);

  const save = async () => {
    setBusy("save");
    try {
      if (Object.keys(formData).length) await put(formData);
      // the stores first, then each store's own pay — in turn, so one does not undo the other
      if (storesDirty) await apiRequest("PUT", `/api/employees/${employeeId}/store-assignments`, { storeIds: selectedStoreIds });
      else if (payDirty) for (const a of assignments ?? []) {
        const p = perStore[a.id];
        if (p && (p.rate !== (a.rate || "") || p.fixedAmount !== (a.fixedAmount || ""))) await apiRequest("PATCH", `/api/employee-store-assignments/${a.id}`, { rate: p.rate || null, fixedAmount: p.fixedAmount || null });
      }
      await refresh();
      // required fields are for the staff member to fill (their portal insists): here it is only a reminder
      const left = needsOf(cur, required).filter(n => n.text.endsWith(" missing") && n.text !== "Pay rate missing").map(n => n.text.replace(" missing", ""));
      toast({ title: "Saved", description: left.length ? `Still for ${employee.nickname || employee.firstName} to fill in: ${left.join(", ")}` : undefined });
    } catch (e) { oops(e); } finally { setBusy(null); }
  };

  const copy = async (text: string, what: string) => { if (!text) return; await navigator.clipboard.writeText(text); setCopied(what); setTimeout(() => setCopied(null), 2000); };

  const upload = async (file: File) => {
    const name = fileFor.current;
    setBusy(name);
    try {
      const fd = new FormData(); fd.append("file", file);
      if (name !== "vevoUrl") {
        const r = await fetch("/api/upload", { method: "POST", body: fd });
        if (!r.ok) throw new Error("Upload failed");
        set(name, (await r.json()).url); // saved with "Save changes", like any other field
        return;
      }
      // a VEVO document is read for the visa details and saved at once
      const r = await fetch(`/api/employees/${employeeId}/vevo-upload`, { method: "POST", body: fd });
      if (!r.ok) throw new Error("Upload failed");
      const data = await r.json(), parsed: Record<string, string | null> = data.parsedData ?? {};
      const patch: Record<string, string | null> = { vevoUrl: data.url, lastVevoCheckDate: sydney() };
      for (const k of VEVO_FILLED) if (parsed[k]) patch[k] = parsed[k];
      await put(patch);
      await refresh();
      const read = [parsed.visaExpiry && `Ends ${parsed.visaExpiry}`, parsed.visaSubclass && `Subclass ${parsed.visaSubclass}`, parsed.workEntitlements].filter(Boolean).join(" · ");
      toast({ title: "VEVO document saved", description: read || "The details could not be read from this file. Type them in below and save." });
    } catch { toast({ title: "The upload did not work", variant: "destructive" }); }
    finally { setBusy(null); if (fileRef.current) fileRef.current.value = ""; }
  };
  const pick = (name: string) => { fileFor.current = name; fileRef.current?.click(); };

  const markChecked = async () => {
    setBusy("vevo");
    try { await put({ vevoVerifiedAt: new Date().toISOString(), vevoVerifiedBy: viewer?.nickname || viewer?.firstName || "Manager", lastVevoCheckDate: sydney() }); await refresh(); toast({ title: "Marked as checked today" }); }
    catch (e) { oops(e); } finally { setBusy(null); }
  };

  const changeStatus = async () => {
    const status = employee.status === "ACTIVE" ? "INACTIVE" : "ACTIVE";
    try { await put({ status }); await refresh(); toast({ title: status === "ACTIVE" ? "Active again" : "Made inactive" }); } catch (e) { oops(e); }
  };

  const setPassword = async () => {
    if (pwd[0].length < 8) return toast({ title: "At least 8 characters", variant: "destructive" });
    if (pwd[0] !== pwd[1]) return toast({ title: "The two passwords are not the same", variant: "destructive" });
    setBusy("password");
    try { await apiRequest("POST", `/api/admin/employees/${employeeId}/set-password`, { password: pwd[0] }); setPwd(["", ""]); toast({ title: "Password set", description: "They are signed out everywhere and sign in with the new one." }); }
    catch (e) { oops(e); } finally { setBusy(null); }
  };

  const v = vis("visaExpiry") ? visaDays(cur) : null;
  // ── one field ────────────────────────────────────────────────────────────────
  const span = (n: number) => ({ 2: "col-span-2", 3: "col-span-3", 6: "col-span-6" }[n]);
  const fixedBox = (name: string, n: number, text: string, icon: React.ReactNode, onTap?: () => void) => (
    <button key={name} type="button" disabled={!onTap} onClick={onTap} className={`${span(n)} rounded-xl bg-[#f7f7f7] px-3 py-1.5 text-left`} data-testid={`box-${name}`}>
      <span className="flex items-center gap-1 text-[11.5px] leading-tight text-[#6a6a6a]">{LABEL[name]}{icon}</span>
      <span className="block truncate text-[16px] leading-6 text-[#222222]">{text || "–"}</span>
    </button>
  );
  const field = (name: string, n: 2 | 3 | 6 = 3, more: { type?: string; ph?: string; mode?: "numeric" | "tel" | "email"; options?: readonly (readonly [string, string])[] } = {}) => {
    if (!vis(name)) return null;
    const value = String((cur as any)[name] ?? "");
    if (VEVO_FILLED.includes(name) && cur.vevoUrl && value) return fixedBox(name, n, SECRET.includes(name) && !revealed.includes(name) ? mask(name, value) : name === "visaExpiry" && v ? dayMonth(v.on, true) : value, <Lock className="h-[11px] w-[11px]" strokeWidth={2} />, SECRET.includes(name) ? () => setRevealed(r => [...r, name]) : undefined);
    if (SECRET.includes(name) && value && !revealed.includes(name)) return fixedBox(name, n, mask(name, value), <Eye className="h-[11px] w-[11px]" strokeWidth={2} />, () => setRevealed(r => [...r, name]));
    const need = required.includes(name) && !value.trim();
    if (more.options) return <PickBox key={name} className={span(n)} label={LABEL[name]} need={need} value={value} onChange={v => set(name, v || null)} options={more.options} testId={`select-${name}`} />;
    return <TextBox key={name} className={span(n)} label={LABEL[name]} need={need} type={more.type} inputMode={more.mode} placeholder={more.ph} value={value} onChange={e => set(name, e.target.value || null)} autoComplete="off" testId={`input-${name}`} />;
  };
  const grid = (...boxes: React.ReactNode[]) => boxes.some(Boolean) ? <div className="grid grid-cols-6 gap-2">{boxes}</div> : null;

  // ── a photo or a document ────────────────────────────────────────────────────
  const doc = (name: string, withAddress = false) => {
    if (!vis(name)) return null;
    const url = String((cur as any)[name] ?? "");
    return (
      <div key={name} className="mt-2 rounded-2xl bg-white p-3" data-testid={`doc-${name}`}>
        <div className="flex items-center gap-3">
          {url && !isPdf(url)
            ? <img src={url} alt={LABEL[name]} onClick={() => setLightbox(url)} className="h-16 w-16 shrink-0 cursor-zoom-in rounded-xl bg-[#f1f1f1] object-cover" />
            : <span className="flex h-16 w-16 shrink-0 items-center justify-center rounded-xl bg-[#f1f1f1] text-[#6a6a6a]"><FileText className="h-6 w-6" strokeWidth={1.8} /></span>}
          <span className="min-w-0 flex-1">
            <span className="block text-[15.5px] font-semibold text-[#222222]">{LABEL[name]}{required.includes(name) && !url && <span className="ml-1.5 text-[12.5px] font-semibold text-[#c81e1e]">needed</span>}</span>
            <span className="mt-1 flex flex-wrap gap-x-4 gap-y-1">
              {url && <a href={url} target="_blank" rel="noreferrer" className={QUIET}>Open</a>}
              <button type="button" className={QUIET} disabled={busy === name} onClick={() => pick(name)} data-testid={`button-upload-${name}`}>{busy === name ? "Uploading…" : url ? "Replace" : "Add"}</button>
              {url && <button type="button" className={`${QUIET} !text-[#c81e1e]`} onClick={() => set(name, null)}>Remove</button>}
            </span>
          </span>
        </div>
        {withAddress && <TextBox className="mt-2" label="Photo address" placeholder="https://…" value={url} onChange={e => set(name, e.target.value || null)} testId={`input-${name}`} />}
      </div>
    );
  };

  // ── the sections ─────────────────────────────────────────────────────────────
  const banner = (tone: "red" | "amber" | "green" | "grey", text: string, sub?: string) => (
    <div key={text} className={`mt-2 flex items-start gap-2.5 rounded-2xl px-3.5 py-3 text-[14.5px] font-semibold ${{ red: "bg-[#fdeaea] text-[#c81e1e]", amber: "bg-[#fff7e6] text-[#9a5b00]", green: "bg-[#e7f6ec] text-[#15803d]", grey: "bg-[#f1f1f1] text-[#6a6a6a]" }[tone]}`}>
      {tone === "green" ? <CircleCheck className="mt-px h-[18px] w-[18px] shrink-0" /> : <TriangleAlert className="mt-px h-[18px] w-[18px] shrink-0" />}
      <span>{text}{sub && <span className="block text-[13px] font-normal">{sub}</span>}</span>
    </div>
  );
  const body: Record<string, () => React.ReactNode> = {
    personal: () => <>
      {grid(field("firstName"), field("lastName"), field("nickname"), field("phone", 3, { type: "tel", mode: "tel" }), field("email", 6, { type: "email", mode: "email" }),
        field("dob", 3, { ph: "DD-MM-YYYY" }), field("gender"), field("maritalStatus"), field("lineId"), field("typeOfContact"))}
      {["streetAddress", "streetAddress2", "suburb", "state", "postCode"].some(vis) && <p className={H}>Address</p>}
      {grid(field("streetAddress", 6), field("streetAddress2"), field("suburb"), field("state", 3, { ph: "NSW" }), field("postCode", 3, { mode: "numeric" }))}
    </>,
    visa: () => <>
      {v && v.days <= 60 && banner(v.days <= 14 ? "red" : "amber", `${visaLine(v).replace("Visa e", "E")} · ${dayMonth(v.on, true)}`, v.days < 0 ? "They cannot legally work in Australia." : "Check their work rights and ask about the renewal.")}
      {cur.workEntitlements === "No Work Rights" && banner("red", "No work rights", "Do not roster or pay this person for any work.")}
      {v && v.days > 60 && (cur.vevoUrl ? banner("green", `Work rights valid · visa ends ${dayMonth(v.on, true)}`, cur.workEntitlements === "Restricted" ? "Work allowed 48 hours a fortnight while the course is in session." : undefined)
        : vis("vevoUrl") && banner("grey", "Add the VEVO document to confirm their work rights"))}
      <p className={H}>{cur.vevoUrl ? "From the VEVO document" : "Visa"}</p>
      {grid(field("visaType", 3, { ph: "Student, Working Holiday, PR" }), field("visaSubclass", 3, { ph: "500, 417, 485" }), field("visaExpiry", 3, { type: "date" }),
        field("workEntitlements", 3, { options: [["Full Work Rights", "Full work rights"], ["Restricted", "Restricted"], ["No Work Rights", "No work rights"]] }), field("passportNo"), field("nationality", 3, { ph: "Nepal, Japan" }))}
      {cur.vevoUrl && <p className="mt-2 flex items-center gap-1.5 text-[13px] text-[#6a6a6a]"><Lock className="h-3.5 w-3.5" />Filled from the VEVO document. Remove the document to change them.</p>}
      {vis("vevoUrl") && <>
        <p className={H}>VEVO check</p>
        {cur.vevoUrl && (
          <div className="flex items-center gap-3 rounded-2xl bg-white px-3.5 py-3">
            <FileText className="h-5 w-5 shrink-0 text-[#6a6a6a]" strokeWidth={1.8} />
            <span className="min-w-0 flex-1 text-[15px] font-semibold text-[#222222]">VEVO document</span>
            <a href={cur.vevoUrl} target="_blank" rel="noreferrer" aria-label="Open the VEVO document" className="p-1 text-[#6a6a6a]" data-testid="button-view-vevo"><Eye className="h-5 w-5" strokeWidth={1.8} /></a>
            <button type="button" aria-label="Remove the VEVO document" className="p-1 text-[#6a6a6a]" onClick={async () => { try { await put({ vevoUrl: null }); await refresh(); } catch (e) { oops(e); } }} data-testid="button-remove-vevo"><X className="h-5 w-5" strokeWidth={1.8} /></button>
          </div>
        )}
        {(cur as any).vevoVerifiedAt && (
          <div className="mt-2 flex items-center gap-3 rounded-2xl bg-white px-3.5 py-3" data-testid="vevo-last-verified">
            <ShieldCheck className="h-5 w-5 shrink-0 text-[#6a6a6a]" strokeWidth={1.8} />
            <span className="text-[15px] text-[#222222]"><b className="font-semibold">Last checked {dayMonth(new Date((cur as any).vevoVerifiedAt), true)}</b><span className="block text-[13px] text-[#6a6a6a]">by {(cur as any).vevoVerifiedBy}</span></span>
          </div>
        )}
        <div className="mt-2">{grid(field("lastVevoCheckDate", 3, { type: "date" }))}</div>
        <div className="mt-3 flex gap-2">
          <button type="button" className={GREY} onClick={() => setVevoModal(true)} data-testid="button-open-vevo-modal">Open VEVO</button>
          <button type="button" className={GREY} disabled={busy === "vevoUrl"} onClick={() => pick("vevoUrl")} data-testid="button-upload-vevo">{busy === "vevoUrl" ? "Uploading…" : cur.vevoUrl ? "Replace document" : "Add document"}</button>
        </div>
        <div className="mt-2 flex"><button type="button" className={RED} disabled={busy === "vevo"} onClick={markChecked} data-testid="button-mark-verified">Mark as checked today</button></div>
      </>}
    </>,
    documents: () => <>
      {doc("selfieUrl", true)}{doc("passportUrl", true)}{doc("fhc")}
      {(joined?.rulesAgreedAt || joined?.docs.some(d => d.docType === "SIGNATURE")) && <p className={H}>From the joining form</p>}
      {joined?.rulesAgreedAt && <p className="text-[14.5px] text-[#222222]" data-testid="text-rules-agreed">House rules read and agreed on {new Date(joined.rulesAgreedAt).toLocaleString("en-AU", { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit", timeZone: "Australia/Sydney" })}.</p>}
      {/* the signature, and — for forms sent before the photos were saved on the record itself — the selfie and passport */}
      {(joined?.docs ?? []).filter(d => d.docType === "SIGNATURE" || (d.docType === "SELFIE" && !cur.selfieUrl) || (d.docType === "PASSPORT_COVER" && !cur.passportUrl)).map(d => (
        <div key={d.docType} className="mt-2 rounded-2xl bg-white p-3">
          <p className="mb-1 text-[13px] text-[#6a6a6a]">{{ SIGNATURE: "Signature", SELFIE: "Selfie", PASSPORT_COVER: "Passport cover" }[d.docType]}</p>
          {isPdf(d.url) ? <a href={d.url} target="_blank" rel="noreferrer" className={QUIET}>Open the PDF</a> : <img src={d.url} alt="" onClick={() => setLightbox(d.url)} className="h-24 max-w-full cursor-zoom-in object-contain" data-testid={`img-join-${d.docType.toLowerCase()}`} />}
        </div>
      ))}
    </>,
    pay: () => <>
      <p className="mb-2 text-[13px] text-[#6a6a6a]">Works at</p>
      <div className="flex flex-wrap gap-2" data-testid="checkbox-group-stores">
        {stores.filter(s => s.active).map(s => {
          const on = selectedStoreIds.includes(s.id);
          return <button key={s.id} type="button" aria-pressed={on} onClick={() => { setSelectedStoreIds(ids => on ? ids.filter(i => i !== s.id) : [...ids, s.id]); setStoresDirty(true); }} data-testid={`checkbox-store-${s.id}`}
            className={`h-10 rounded-full border-[1.5px] px-4 text-[14.5px] font-semibold ${on ? "border-[#222222] bg-[#222222] text-white" : "border-[#dddddd] bg-white text-[#222222]"}`}>{s.name}</button>;
        })}
      </div>
      {storesDirty && (assignments?.length ?? 0) > 1 && <p className="mt-2 text-[13px] text-[#6a6a6a]">Save the stores first; each store's own pay can be changed after.</p>}
      <p className={H}>Pay</p>
      {grid(field("rate", 3, { ph: "$25/hr" }), field("fixedAmount"), field("salaryType", 3, { options: [["hourly", "Hourly"], ["salary", "Salary"], ["casual", "Casual"]] }), field("contractPosition"), field("annualLeave", 3, { ph: "20 days" }))}
      {!storesDirty && (assignments?.length ?? 0) > 1 && (vis("rate") || vis("fixedAmount")) && <>
        <p className={H}>Pay at each store</p>
        {assignments!.map(a => perStore[a.id] && (
          <div key={a.id} className="mb-2 grid grid-cols-6 items-center gap-2">
            <span className="col-span-2 text-[15px] font-semibold text-[#222222]" data-testid={`text-assign-store-${storeName(a.storeId)}`}>{storeName(a.storeId)}</span>
            {(["rate", "fixedAmount"] as const).map(k => vis(k) && <TextBox key={k} className="col-span-2" label={k === "rate" ? "Rate" : "Fixed"} placeholder="–" value={perStore[a.id][k]} onChange={e => setPerStore(p => ({ ...p, [a.id]: { ...p[a.id], [k]: e.target.value } }))} testId={`input-assign-${k === "rate" ? "rate" : "fixed"}-${storeName(a.storeId).toLowerCase()}`} />)}
          </div>
        ))}
      </>}
    </>,
    portal: () => <>
      {vis("role") && (isOwner
        ? grid(field("role", 6, { options: [["ADMIN", "Owner (everything)"], ["MANAGER", "Manager"], ["STAFF", "Staff (some of the office screens)"], ["EMPLOYEE", "Employee (the portal only)"]] }))
        : grid(fixedBox("role", 6, ROLE_NAME[cur.role] ?? cur.role, <Lock className="h-[11px] w-[11px]" strokeWidth={2} />)))}
      {vis("pin") && <>
        <p className={H}>PIN for the phone app</p>
        <div className="flex items-center gap-3 rounded-2xl bg-white px-3.5 py-3" data-testid="text-pin-state">
          <span className="flex-1 text-[15px] font-semibold text-[#222222]">{formData.pin === null ? "PIN will be removed" : employee.pinSet ? "PIN set" : "No PIN yet"}</span>
          {employee.pinSet && formData.pin !== null && <button type="button" className={`${QUIET} !text-[#c81e1e]`} onClick={() => set("pin", null)} data-testid="button-remove-pin">Remove</button>}
        </div>
        {/* the PIN on file is scrambled and never shown: a new one is typed here, or nothing changes */}
        <TextBox className="mt-2" label={employee.pinSet ? "Set a new PIN" : "Set a PIN"} placeholder="4 digits" inputMode="numeric" maxLength={4} autoComplete="off" value={typeof formData.pin === "string" ? formData.pin : ""}
          onChange={e => { const pin = e.target.value.replace(/\D/g, "").slice(0, 4); setFormData(f => { const { pin: _old, ...rest } = f as any; return pin ? { ...rest, pin } : rest; }); }} testId="input-pin" />
        {typeof formData.pin === "string" && formData.pin.length < 4 && <p className="mt-1 text-[13px] text-[#c81e1e]">A PIN is 4 digits.</p>}
      </>}
      {isOwner && ["ADMIN", "MANAGER", "STAFF"].includes(cur.role) && <>
        <p className={H}>Password for the office screens</p>
        {cur.email
          ? <>
            <p className="mb-2 text-[13.5px] leading-snug text-[#6a6a6a]">They sign in with <b className="font-semibold text-[#222222]">{cur.email}</b>. Setting a password signs them out everywhere.</p>
            {grid(<TextBox key="p1" className="col-span-3" label="New password" type="password" autoComplete="new-password" placeholder="8 or more" value={pwd[0]} onChange={e => setPwd([e.target.value, pwd[1]])} testId="input-admin-password" />,
              <TextBox key="p2" className="col-span-3" label="Again" type="password" autoComplete="new-password" value={pwd[1]} onChange={e => setPwd([pwd[0], e.target.value])} testId="input-admin-password-confirm" />)}
            <div className="mt-2 flex"><button type="button" className={GREY} disabled={!pwd[0] || !pwd[1] || busy === "password"} onClick={setPassword} data-testid="button-set-admin-password">Set password</button></div>
          </>
          : <p className="text-[13.5px] text-[#6a6a6a]">Add their email under Personal first: it is what they sign in with.</p>}
      </>}
    </>,
    bank: () => <>
      {grid(field("tfn", 6, { mode: "numeric" }), field("accountName", 6), field("bsb", 2, { mode: "numeric" }), field("accountNo", 3, { mode: "numeric" }))}
      {(vis("superCompany") || vis("superMembershipNo")) && <p className={H}>Super</p>}
      {grid(field("superCompany"), field("superMembershipNo"))}
    </>,
    office: () => interview ? <OfficeOnly o={interview} extra={[["Birth year", interview.birthYear?.toString()], ["Nationality", interview.nationality], ["Visa at the interview", [interview.visaType, interview.visaExpiryMonth && `to ${interview.visaExpiryMonth}`].filter(Boolean).join(" · ")]]} /> : null,
  };

  // the one line under each section's name on the first screen
  const have = [vis("selfieUrl") && cur.selfieUrl && "selfie", vis("passportUrl") && cur.passportUrl && "passport", vis("fhc") && cur.fhc && "food handler certificate"].filter(Boolean);
  const eachStore = (assignments ?? []).length > 1 ? (assignments ?? []).map(a => [storeName(a.storeId), payOf(a)?.replace("/h", "")].filter(Boolean).join(" ")) : [payOf(cur), ...myStores].filter(Boolean);
  const line: Record<string, string> = {
    personal: [/\d{4}/.test(cur.dob ?? "") && `Born ${/\d{4}/.exec(cur.dob!)![0]}`, [cur.suburb, cur.state].filter(Boolean).join(" ")].filter(Boolean).join(" · ") || "Name, contact, address",
    visa: [cur.visaType, v && (v.days < 0 ? `ended ${dayMonth(v.on, true)}` : `ends ${dayMonth(v.on, v.days > 300)}`)].filter(Boolean).join(" · ") || "Nothing on record yet",
    documents: [have.join(", "), vis("fhc") && !cur.fhc && "no food handler certificate"].filter(Boolean).join(" · ").replace(/^./, c => c.toUpperCase()) || "Nothing added yet",
    pay: [cur.salaryType && cur.salaryType[0].toUpperCase() + cur.salaryType.slice(1), ...(vis("rate") ? eachStore : myStores)].filter(Boolean).join(" · ") || "No store yet",
    portal: [ROLE_NAME[cur.role] ?? cur.role, vis("pin") && (employee.pinSet ? "PIN set" : "no PIN")].filter(Boolean).join(" · "),
    bank: "Hidden until you open it",
    office: interview?.createdAt ? `From the interview, ${dayMonth(new Date(interview.createdAt))}` : "From the interview",
  };

  const next = (roster ?? []).filter(r => r.date > today || (r.date === today && r.endTime > new Date().toLocaleTimeString("en-GB", { timeZone: "Australia/Sydney", hour: "2-digit", minute: "2-digit" }))).sort((a, b) => (a.date + a.startTime).localeCompare(b.date + b.startTime))[0];
  const week = (roster ?? []).filter(r => r.date >= monday && r.date <= plus(monday, 6)).reduce((n, r) => n + hours(r), 0);
  const facts = [
    next && ["Next shift", `${new Date(`${next.date}T12:00:00Z`).toLocaleDateString("en-AU", { weekday: "short", timeZone: "UTC" })} ${clock(next.startTime)}`],
    roster && week > 0 && ["This week", `${Math.round(week * 10) / 10} h`],
    vis("rate") && payOf(cur) && ["Rate", payOf(cur)!],
  ].filter(Boolean) as [string, string][];
  const wa = (cur.phone ?? "").replace(/\D/g, "").replace(/^0/, "61");
  const section = sections.find(s => s.id === open);
  const first = employee.nickname || employee.firstName;

  return (
    <AdminLayout title="Employee">
      <input ref={fileRef} type="file" accept=".jpg,.jpeg,.png,.webp,.pdf" className="hidden" onChange={e => e.target.files?.[0] && upload(e.target.files[0])} data-testid="input-file" />
      <div className="mx-auto w-full max-w-xl pb-4" data-testid="page-employee">
        {section ? (
          <div data-testid={`section-${section.id}`}>
            <AppHeader barOnly title={section.title} sub={full} onBack={() => setOpen(null)} />
            <button type="button" onClick={() => setOpen(null)} className={`mb-3 max-md:hidden ${QUIET}`}>{full}</button>
            <h1 className="mb-4 text-[26px] font-bold tracking-tight text-[#222222] max-md:hidden">{section.title}</h1>
            {body[section.id]()}
          </div>
        ) : (
          <>
            <AppHeader barOnly title={full} sub={[myStores.join(", "), ROLE_NAME[employee.role] ?? employee.role].filter(Boolean).join(" · ")} onBack={() => goBack("/admin/employees")} />
            <button type="button" onClick={() => go("/admin/employees")} className={`mb-3 max-md:hidden ${QUIET}`}>All employees</button>
            <div className="flex items-center gap-3.5">
              <span className={cur.selfieUrl ? "cursor-zoom-in" : ""} onClick={() => cur.selfieUrl && setLightbox(cur.selfieUrl)}><Face e={cur} size={64} /></span>
              <span className="min-w-0">
                <span className="block truncate text-[21px] font-semibold tracking-tight text-[#222222]" data-testid="text-employee-name">{first}{employee.status !== "ACTIVE" && <span className="ml-2 rounded-[10px] bg-[#f1f1f1] px-2 py-0.5 align-middle text-[12px] font-semibold text-[#6a6a6a]">Inactive</span>}</span>
                <span className="block truncate text-[14px] text-[#6a6a6a]">{[full, cur.phone].filter(Boolean).join(" · ")}</span>
              </span>
            </div>
            <div className="mt-3.5 flex gap-2">
              {cur.phone && <a href={`tel:${cur.phone.replace(/\s/g, "")}`} className="flex h-11 flex-1 items-center justify-center gap-1.5 rounded-full bg-white text-[14.5px] font-semibold text-[#222222] shadow-[0_0_0_1px_rgba(0,0,0,0.08)]" data-testid="button-call"><Phone className="h-[17px] w-[17px]" strokeWidth={1.8} />Call</a>}
              {wa.length > 9 && <a href={`https://wa.me/${wa}`} target="_blank" rel="noreferrer" className="flex h-11 flex-1 items-center justify-center gap-1.5 rounded-full bg-white text-[14.5px] font-semibold text-[#222222] shadow-[0_0_0_1px_rgba(0,0,0,0.08)]" data-testid="button-whatsapp"><MessageCircle className="h-[17px] w-[17px]" strokeWidth={1.8} />WhatsApp</a>}
              <button type="button" onClick={() => copy(`${window.location.origin}/m/portal?dest=edit-profile`, "portal")} className="flex h-11 flex-1 items-center justify-center gap-1.5 rounded-full bg-white text-[14.5px] font-semibold text-[#222222] shadow-[0_0_0_1px_rgba(0,0,0,0.08)]" data-testid="button-copy-portal-link"><Link2 className="h-[17px] w-[17px]" strokeWidth={1.8} />{copied === "portal" ? "Copied" : "Portal link"}</button>
            </div>

            {needs.length > 0 && (
              <div className={`mt-3.5 rounded-[18px] px-3.5 py-2.5 ${needs.some(n => n.tone === "red") ? "bg-[#fdeaea]" : "bg-[#fff7e6]"}`} data-testid="card-needs">
                {needs.map(n => (
                  <button key={n.text} type="button" onClick={() => sections.some(s => s.id === n.section) && setOpen(n.section)} className={`flex w-full items-center gap-2.5 py-1 text-left text-[14.5px] font-semibold ${n.tone === "red" ? "text-[#c81e1e]" : "text-[#9a5b00]"}`}>
                    {n.tone === "red" ? <TriangleAlert className="h-[17px] w-[17px] shrink-0" /> : <CircleAlert className="h-[17px] w-[17px] shrink-0" />}{n.text}{n.section === "visa" && v && n.text.startsWith("Visa ends in") ? ` · ${dayMonth(v.on)}` : ""}
                  </button>
                ))}
              </div>
            )}
            {facts.length > 0 && (
              <div className="mt-2.5 flex gap-2" data-testid="card-facts">
                {facts.map(([k, val]) => <div key={k} className="flex-1 rounded-2xl bg-white px-3 py-2.5"><span className="block text-[12px] text-[#6a6a6a]">{k}</span><b className="mt-0.5 block text-[15px] font-semibold text-[#222222]">{val}</b></div>)}
              </div>
            )}

            <div className="mt-4 overflow-hidden rounded-2xl bg-white">
              {sections.map(s => {
                const warn = needs.some(n => n.section === s.id && n.tone === "red");
                return (
                  <button key={s.id} type="button" onClick={() => setOpen(s.id)} className="flex w-full items-center gap-2 border-b border-[#eeeeee] px-3.5 py-3 text-left last:border-0" data-testid={`row-section-${s.id}`}>
                    <span className="min-w-0 flex-1">
                      <span className="block text-[15.5px] font-semibold text-[#222222]">{s.title}</span>
                      <span className={`block truncate text-[13.5px] ${warn ? "text-[#c81e1e]" : "text-[#6a6a6a]"}`}>{line[s.id]}</span>
                    </span>
                    <ChevronRight className="h-[18px] w-[18px] shrink-0 text-[#c4c4c4]" />
                  </button>
                );
              })}
            </div>
            <p className="mt-5 text-center"><button type="button" className={QUIET} onClick={() => setConfirmStatus(true)} data-testid="button-change-status">{employee.status === "ACTIVE" ? `Make ${first} inactive` : `Make ${first} active again`}</button></p>
          </>
        )}

        {hasChanges && (
          <div className="sticky bottom-0 -mx-3 mt-4 bg-white px-4 pb-3 pt-3 shadow-[0_-1px_0_rgba(0,0,0,0.06)] md:mx-0 md:rounded-2xl">
            <button type="button" disabled={busy === "save" || (typeof formData.pin === "string" && formData.pin.length < 4)} onClick={save} className="flex h-[54px] w-full items-center justify-center gap-2 rounded-full bg-[#ef4444] text-[17px] font-semibold text-white disabled:opacity-50" data-testid="button-save">
              {busy === "save" && <Loader2 className="h-5 w-5 animate-spin" />}Save changes
            </button>
          </div>
        )}
      </div>

      <AlertDialog open={confirmStatus} onOpenChange={setConfirmStatus}>
        <AlertDialogContent data-testid="dialog-status">
          <AlertDialogHeader>
            <AlertDialogTitle>{employee.status === "ACTIVE" ? `Make ${first} inactive?` : `Make ${first} active again?`}</AlertDialogTitle>
            <AlertDialogDescription>{employee.status === "ACTIVE" ? "They come off the active list. Nothing is deleted, and you can make them active again." : "They go back on the active list."}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={changeStatus} className="bg-[#ef4444] text-white hover:bg-[#dc2626]" data-testid="button-status-confirm">{employee.status === "ACTIVE" ? "Make inactive" : "Make active"}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* the three things the government's VEVO page asks for, each copied with a tap, then the page itself */}
      {vevoModal && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 md:items-center" onClick={() => setVevoModal(false)} data-testid="vevo-modal-overlay">
          <div className="w-full max-w-md rounded-t-3xl bg-white p-5 md:rounded-3xl" onClick={e => e.stopPropagation()}>
            <p className="text-[19px] font-semibold text-[#222222]">Check on VEVO</p>
            <p className="mt-1 text-[14px] text-[#6a6a6a]">Tap each one to copy it, then paste it into the VEVO search.</p>
            {([["passportNo", "Passport number"], ["dob", "Date of birth"], ["nationality", "Passport country"]] as const).map(([k, label]) => (
              <button key={k} type="button" disabled={!(cur as any)[k]} onClick={() => copy(String((cur as any)[k] ?? ""), k)} className="mt-2 flex w-full items-center gap-3 rounded-xl bg-[#f7f7f7] px-3 py-2 text-left disabled:opacity-50" data-testid={`button-copy-modal-${k}`}>
                <span className="min-w-0 flex-1"><span className="block text-[11.5px] text-[#6a6a6a]">{label}</span><span className="block truncate text-[16px] text-[#222222]">{(cur as any)[k] || "Not on record"}</span></span>
                {copied === k ? <span className="text-[13px] font-semibold text-[#15803d]">Copied</span> : <ClipboardCopy className="h-[18px] w-[18px] text-[#6a6a6a]" strokeWidth={1.8} />}
              </button>
            ))}
            <div className="mt-4 flex gap-2">
              <button type="button" className={GREY} onClick={() => setVevoModal(false)} data-testid="button-vevo-modal-close">Close</button>
              <button type="button" className={RED} onClick={() => { window.open("https://online.immi.gov.au/lusc/login", "_blank"); setVevoModal(false); }} data-testid="button-open-vevo-login">Open VEVO</button>
            </div>
          </div>
        </div>
      )}

      {lightbox && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80" onClick={() => setLightbox(null)} data-testid="lightbox-overlay">
          <img src={lightbox} alt="" className="max-h-[90vh] max-w-[90vw] rounded-xl object-contain" />
          <button type="button" aria-label="Close" className="absolute right-4 top-4 flex h-10 w-10 items-center justify-center rounded-full bg-white text-[#222222]" data-testid="button-lightbox-close"><X className="h-5 w-5" /></button>
        </div>
      )}
    </AdminLayout>
  );
}
