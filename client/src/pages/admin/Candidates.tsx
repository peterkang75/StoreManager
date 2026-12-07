// Candidates (owner, 2026-12-07; mockups data/mockups/candidates.png and hire-flow.png phone 1): everyone interviewed and
// where each is on the way in — waiting for a decision, hired (form sent / filled), on the staff list, or not hired.
// Hiring opens a sheet that shows the exact text and the number; nothing is texted without that confirm (server/hiring.ts).
import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useLocation } from "wouter";
import { Check, ChevronRight, Plus, Search } from "lucide-react";
import { AdminLayout } from "@/components/layouts/AdminLayout";
import { AppHeader, HEADER_PRIMARY, useBackCloses } from "@/components/AppHeader";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Switch } from "@/components/ui/switch";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { firstNameOf, hireText, type Welcome } from "@shared/hireText";
import { DAYS, InterviewFields, SLOTS, VISAS, candidateOf, formOf } from "@/pages/mobile/Interview";
import type { Candidate } from "@shared/schema";

type Stage = "waiting" | "hired" | "form_sent" | "form_filled" | "joined" | "not_hired";
type Row = Candidate & { hire: { stage: Stage; storeId: string | null; employeeId: string | null; hiredAt: string | null; formAt: string | null; texted: boolean; filledAt: string | null; linkUntil: string | null; linkLive: boolean; token: string | null } };
const LIST = "/api/hiring/candidates";

const TAG: Record<Stage, [string, string]> = {
  waiting: ["Waiting", "bg-[#fff1cc] text-[#8a5a00]"], hired: ["Hired", "bg-[#f1f1f1] text-[#222222]"], form_sent: ["Form sent", "bg-[#e6effd] text-[#1d4ed8]"],
  form_filled: ["Form filled", "bg-[#e3f5e9] text-[#15803d]"], joined: ["Joined", "bg-[#e3f5e9] text-[#15803d]"], not_hired: ["Not hired", "bg-[#f1f1f1] text-[#6a6a6a]"],
};
const SECTIONS: [string, Stage[]][] = [["Waiting for a decision", ["waiting"]], ["Hired, not started yet", ["hired", "form_sent", "form_filled"]], ["Earlier", ["joined", "not_hired"]]];
const CHIPS: [string, Stage[]][] = [["Waiting", ["waiting"]], ["Hired", ["hired", "form_sent", "form_filled", "joined"]], ["Not hired", ["not_hired"]]];

const day = (d: string | Date | null) => d ? new Date(d).toLocaleDateString("en-AU", { day: "numeric", month: "short", timeZone: "Australia/Sydney" }) : "";
const month = (m: string | null) => m && /^\d{4}-\d{2}$/.test(m) ? new Date(`${m}-01T00:00:00`).toLocaleDateString("en-AU", { month: "short", year: "numeric" }) : m;
const visa = (c: Candidate) => VISAS.find(([k]) => k === c.visaType)?.[1] ?? c.visaType ?? "";
const initials = (name: string) => name.trim().split(/\s+/).slice(0, 2).map(p => p[0]?.toUpperCase() ?? "").join("");
const daysOf = (c: Candidate) => (c.availabilityDays as Record<string, string> | null) ?? null;
const canWork = (c: Candidate) => { const d = daysOf(c), n = d ? DAYS.filter(([k]) => (d[k] ?? "NONE") !== "NONE").length : 0; return n ? `${n} day${n > 1 ? "s" : ""}` : c.availability ?? ""; };
/** the date under a name, said for what it is: an interview has no date of its own — the day it was written down is it */
const dateLine = (c: Row) => {
  const h = c.hire;
  if (h.stage === "form_filled" && h.filledAt) return `Form filled ${day(h.filledAt)}`;
  if (h.stage === "form_sent" && h.formAt) return `${h.texted ? "Form texted" : "Link made"} ${day(h.formAt)}`;
  if ((h.stage === "hired" || h.stage === "joined") && h.hiredAt) return `Hired ${day(h.hiredAt)}`;
  return `Interviewed ${day(c.createdAt)}`;
};
const why = (e: any) => String(e?.message ?? "").replace(/^\d+: /, "").replace(/^\{"error":"(.*)"\}$/, "$1");
const RED = "h-[54px] flex-1 rounded-full bg-[#ef4444] px-4 text-[16.5px] font-semibold text-white disabled:opacity-40";
const GREY = "h-[54px] flex-1 rounded-full bg-[#f1f1f1] px-4 text-[16.5px] font-semibold text-[#222222] disabled:opacity-40";
const Tag = ({ stage }: { stage: Stage }) => <span className={`shrink-0 rounded-full px-2.5 py-1 text-[12.5px] font-semibold ${TAG[stage][1]}`}>{TAG[stage][0]}</span>;
const Face = ({ name, big }: { name: string; big?: boolean }) => <span className={`flex shrink-0 items-center justify-center rounded-full bg-[#f1f1f1] font-semibold text-[#222222] ${big ? "h-16 w-16 text-[22px]" : "h-11 w-11 text-[15px]"}`}>{initials(name)}</span>;

/** The hire sheet, and "Text the form" for someone already hired (mode "form"): the text as it will go, then the confirm. */
function HireSheet({ c, mode, onClose }: { c: Row; mode: "hire" | "form"; onClose: () => void }) {
  const { toast } = useToast();
  const { data: all = [] } = useQuery<Array<{ id: string; name: string; active?: boolean }>>({ queryKey: ["/api/stores"] });
  const stores = ["Sushi", "Sandwich"].map(n => all.find(s => s.active && s.name === n)).filter((s): s is { id: string; name: string } => !!s); // the two shops, as on Notifications
  const [picked, setPicked] = useState("");
  const [withForm, setWithForm] = useState(true);
  const [busy, setBusy] = useState(false);
  // a candidate belongs to no store until hired: with two shops it has to be said — a guess would welcome them to the wrong one
  const storeId = picked || c.hire.storeId || (stores.length === 1 ? stores[0].id : "");
  const { data: w } = useQuery<{ welcome: Welcome; store: string }>({ queryKey: [`/api/hiring/welcome/${storeId}`], enabled: !!storeId });
  const form = mode === "form" || withForm;
  const text = w ? hireText(w.welcome, { firstName: firstNameOf(c.name), store: w.store, link: form ? "[the link to their form]" : null }) : "";

  const send = async (texting: boolean) => {
    setBusy(true);
    try {
      const r = await (await apiRequest("POST", `${LIST}/${c.id}/${mode}`, mode === "hire" ? { storeId, text: texting, form: withForm } : { storeId, text: true })).json();
      await queryClient.invalidateQueries({ queryKey: [LIST] });
      if (texting && !r.texted) toast({ title: mode === "hire" ? "Hired, but the text did not go" : "The text did not go", description: r.error ?? "Try again from their page.", variant: "destructive" });
      else toast({ title: !texting ? "Hired. Nothing was texted." : mode === "hire" ? `Hired. Text sent to ${c.phone}.` : `Form texted to ${c.phone}.` });
      onClose();
    } catch (e) { toast({ title: "That did not work", description: why(e), variant: "destructive" }); setBusy(false); }
  };

  return (
    <Sheet open onOpenChange={o => !o && onClose()}>
      <SheetContent side="bottom" className="mx-auto flex max-h-[92dvh] w-full max-w-lg flex-col gap-0 overflow-y-auto rounded-t-3xl p-0" data-testid="sheet-hire">
        <SheetHeader className="px-6 pb-0 pt-7 text-left">
          <SheetTitle className="text-[22px] font-bold tracking-tight text-[#222222]">{mode === "hire" ? `Hire ${c.name}?` : `Text the joining form to ${firstNameOf(c.name)}?`}</SheetTitle>
          <SheetDescription className="text-[15px] text-[#6a6a6a]" data-testid="text-hire-number">
            {c.phone ? <>This text goes to <b className="text-[#222222]">{c.phone}</b>.</> : "No mobile number on file, so no text can go. Add it under Edit details to text them later."}
          </SheetDescription>
        </SheetHeader>
        <div className="px-6 pb-2 pt-4">
          {!c.hire.storeId && stores.length > 1 && (
            <>
              <p className="mb-2 text-[13px] text-[#6a6a6a]">Which store</p>
              <div className="mb-4 flex gap-2">
                {stores.map(s => <button key={s.id} type="button" aria-pressed={s.id === storeId} onClick={() => setPicked(s.id)} data-testid={`chip-hire-store-${s.id}`}
                  className={`h-10 rounded-full border-[1.5px] px-4 text-[14.5px] font-semibold ${s.id === storeId ? "border-[#222222] bg-[#222222] text-white" : "border-[#dddddd] text-[#222222]"}`}>{s.name}</button>)}
              </div>
            </>
          )}
          {c.phone && (
            <>
              <p className="mb-2 text-[13px] text-[#6a6a6a]">The text</p>
              <p className="whitespace-pre-wrap rounded-2xl bg-[#f7f7f7] px-4 py-3 text-[14.5px] leading-snug text-[#222222]" data-testid="text-hire-text">{text || "Choose the store to see the text."}</p>
              {mode === "hire" && (
                <label className="mt-4 flex items-center gap-3">
                  <span className="min-w-0 flex-1">
                    <span className="block text-[15.5px] font-semibold text-[#222222]">Send the joining form too</span>
                    <span className="block text-[13px] text-[#6a6a6a]">{withForm ? "The link stays open for 14 days." : "Off: only the welcome goes; send the form later."}</span>
                  </span>
                  <Switch checked={withForm} onCheckedChange={setWithForm} data-testid="switch-hire-form" />
                </label>
              )}
            </>
          )}
        </div>
        <div className="sticky bottom-0 space-y-2.5 bg-white px-6 pb-6 pt-3">
          <div className="flex gap-2.5">
            {mode === "hire" && <button type="button" disabled={busy || !storeId} onClick={() => send(false)} className={c.phone ? GREY : RED} data-testid="button-hire-no-text">Hire, no text</button>}
            {c.phone && <button type="button" disabled={busy || !w} onClick={() => send(true)} className={RED} data-testid="button-hire-send">{mode === "hire" ? "Hire and send" : "Send the text"}</button>}
          </div>
          <button type="button" onClick={onClose} className="h-11 w-full text-[15.5px] font-semibold text-[#222222]" data-testid="button-hire-cancel">Cancel</button>
        </div>
      </SheetContent>
    </Sheet>
  );
}

function EditSheet({ c, onClose }: { c: Row; onClose: () => void }) {
  const { toast } = useToast();
  const [form, setForm] = useState(() => formOf(c));
  const [busy, setBusy] = useState(false);
  const save = async () => {
    if (!form.name.trim()) return toast({ title: "The name cannot be empty", variant: "destructive" });
    setBusy(true);
    try { await apiRequest("PUT", `/api/candidates/${c.id}`, candidateOf(form)); await queryClient.invalidateQueries({ queryKey: [LIST] }); onClose(); }
    catch (e) { toast({ title: "That did not save", description: why(e), variant: "destructive" }); setBusy(false); }
  };
  return (
    <Sheet open onOpenChange={o => !o && onClose()}>
      <SheetContent side="right" className="flex w-full flex-col gap-0 overflow-y-auto p-0 sm:max-w-md" data-testid="sheet-candidate-edit">
        <SheetHeader className="px-5 pb-3 pt-7 text-left">
          <SheetTitle className="text-[22px] font-bold tracking-tight text-[#222222]">Edit details</SheetTitle>
          <SheetDescription className="sr-only">What was written down at the interview</SheetDescription>
        </SheetHeader>
        <div className="flex-1 px-5 pb-4"><InterviewFields form={form} set={p => setForm(f => ({ ...f, ...p }))} /></div>
        <div className="sticky bottom-0 bg-white px-5 pb-6 pt-2"><button type="button" disabled={busy} onClick={save} className={`${RED} w-full`} data-testid="button-save-candidate">Save</button></div>
      </SheetContent>
    </Sheet>
  );
}

const Line = ({ label, children }: { label: string; children: React.ReactNode }) => children ? (
  <div className="border-b border-[#eeeeee] py-3"><p className="text-[13px] text-[#6a6a6a]">{label}</p><p className="mt-0.5 whitespace-pre-wrap text-[15.5px] text-[#222222]">{children}</p></div>
) : null;

function CandidateView({ c, hireNow, onClose }: { c: Row; hireNow: boolean; onClose: () => void }) {
  const { toast } = useToast();
  const [, go] = useLocation();
  const [sheet, setSheet] = useState<"hire" | "form" | "edit" | "delete" | null>(hireNow && c.hire.stage === "waiting" ? "hire" : null);
  const h = c.hire, d = daysOf(c), hired = h.stage !== "waiting" && h.stage !== "not_hired";
  const decide = async (hireDecision: "PENDING" | "REJECT") => {
    try { await apiRequest("PUT", `/api/candidates/${c.id}`, { hireDecision }); await queryClient.invalidateQueries({ queryKey: [LIST] }); }
    catch (e) { toast({ title: "That did not save", description: why(e), variant: "destructive" }); }
  };
  const copy = async () => {
    try {
      const r = await (await apiRequest("POST", `${LIST}/${c.id}/form`, { text: false })).json();
      await navigator.clipboard.writeText(r.link);
      await queryClient.invalidateQueries({ queryKey: [LIST] });
      toast({ title: "Link copied", description: "Nothing was texted. Paste it wherever you talk to them." });
    } catch (e) { toast({ title: "Could not copy the link", description: why(e), variant: "destructive" }); }
  };
  const remove = async () => {
    try { await apiRequest("DELETE", `${LIST}/${c.id}`); await queryClient.invalidateQueries({ queryKey: [LIST] }); onClose(); }
    catch (e) { toast({ title: "Could not delete", description: why(e), variant: "destructive" }); }
  };
  const waited = h.formAt ? Math.max(0, Math.floor((Date.now() - new Date(h.formAt).getTime()) / 86_400_000)) : 0;
  const steps: [boolean, string, string][] = [
    [true, "Hired", day(h.hiredAt)],
    [!!h.formAt, h.formAt ? (h.texted ? "Form texted" : "Form link made, not texted") : "Form not sent yet", day(h.formAt)],
    [!!h.employeeId, h.employeeId ? "Form filled in" : h.formAt ? "Waiting for them to fill it" : "Form filled in", h.employeeId ? day(h.filledAt) : h.formAt ? `${waited} day${waited === 1 ? "" : "s"}` : ""],
    [!!h.employeeId, "On the staff list", ""],
  ];
  const quiet = "text-[14.5px] font-semibold text-[#222222] underline underline-offset-4";

  return (
    <div className="mx-auto flex min-h-full w-full max-w-xl flex-col" data-testid="page-candidate">
      <AppHeader barOnly title={c.name} sub={TAG[h.stage][0]} onBack={onClose} />
      <button type="button" onClick={onClose} className={`mb-3 self-start max-md:hidden ${quiet}`}>All candidates</button>
      <div className="flex-1 rounded-2xl bg-white px-4 pb-4 pt-5">
        <div className="flex items-center gap-4">
          <Face name={c.name} big />
          <div className="min-w-0">
            <p className="text-[21px] font-bold leading-tight tracking-tight text-[#222222]" data-testid="text-candidate-name">{c.name}</p>
            <p className="mt-0.5 text-[14px] text-[#6a6a6a]">{[c.phone, c.nationality, c.birthYear && `born ${c.birthYear}`].filter(Boolean).join(" · ") || "No details yet"}</p>
            <p className="text-[13px] text-[#6a6a6a]">Interviewed {day(c.createdAt)}</p>
          </div>
        </div>

        {hired && (
          <div className="mt-5 rounded-2xl bg-[#f7f7f7] px-4 py-3" data-testid="card-joining">
            <p className="text-[13px] text-[#6a6a6a]">Joining</p>
            {steps.map(([done, label, when]) => (
              <div key={label} className="mt-2 flex items-center gap-2.5">
                <span className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full ${done ? "bg-[#15803d] text-white" : "border-[1.5px] border-[#c4c4c4]"}`}>{done && <Check className="h-3.5 w-3.5" strokeWidth={3} />}</span>
                <span className={`flex-1 text-[15px] ${done ? "font-semibold text-[#222222]" : "text-[#6a6a6a]"}`}>{label}</span>
                <span className="text-[13px] text-[#6a6a6a]">{when}</span>
              </div>
            ))}
            {!h.employeeId && h.linkUntil && <p className="mt-3 text-[13px] leading-snug text-[#6a6a6a]" data-testid="text-link-until">{h.linkLive ? `Link is good until ${day(h.linkUntil)}.` : `The link ran out on ${day(h.linkUntil)}. Text the form again to make a new one.`}</p>}
          </div>
        )}

        <p className="mb-2 mt-5 text-[13px] text-[#6a6a6a]">Can work</p>
        {d && DAYS.some(([k]) => (d[k] ?? "NONE") !== "NONE") ? (
          <div className="grid grid-cols-7 gap-1" data-testid="strip-can-work">
            {DAYS.map(([k, label]) => {
              const slot = d[k] ?? "NONE", on = slot !== "NONE";
              return <div key={k} className={`rounded-xl py-1.5 text-center ${on ? "bg-[#222222] text-white" : "bg-[#f1f1f1] text-[#b0b0b0]"}`}><p className="text-[11.5px]">{label}</p><p className="text-[13.5px] font-semibold">{SLOTS.find(([s]) => s === slot)?.[1]}</p></div>;
            })}
          </div>
        ) : <p className="text-[15.5px] text-[#222222]">{c.availability || <span className="text-[#6a6a6a]">Not written down</span>}</p>}

        <Line label="For how long">{c.availabilityCommitment}</Line>
        <Line label="Visa">{[visa(c), c.visaExpiryMonth && `to ${month(c.visaExpiryMonth)}`].filter(Boolean).join(" · ")}</Line>
        <Line label="Experience">{c.hasExperience ? c.experience || "Yes" : "None"}</Line>
        {(c.desiredRate || c.interviewNotes) && (
          <div className="mt-4 rounded-2xl bg-[#fff7e0] px-4 py-3" data-testid="card-for-us">
            <p className="text-[13px] font-semibold text-[#8a5a00]">Office use only</p>
            {c.desiredRate && <p className="mt-1 text-[15px] text-[#222222]">Pay talked about: {c.desiredRate}</p>}
            {c.interviewNotes && <p className="mt-1 whitespace-pre-wrap text-[15px] text-[#222222]">{c.interviewNotes}</p>}
          </div>
        )}

        <div className="mt-5 flex flex-wrap gap-x-5 gap-y-2">
          <button type="button" onClick={() => setSheet("edit")} className={quiet} data-testid="button-candidate-edit">Edit details</button>
          {h.stage === "not_hired" && <button type="button" onClick={() => decide("PENDING")} className={quiet} data-testid="button-candidate-wait">Back to waiting</button>}
          {hired && !h.employeeId && <button type="button" onClick={() => decide("REJECT")} className={quiet} data-testid="button-candidate-unhire">Not hired after all</button>}
          {!h.employeeId && <button type="button" onClick={() => setSheet("delete")} className="text-[14.5px] font-semibold text-[#c13515] underline underline-offset-4" data-testid="button-candidate-delete">Delete</button>}
        </div>
      </div>

      <div className="sticky bottom-0 -mx-3 flex gap-2.5 bg-white px-4 pb-3 pt-3 md:mx-0 md:rounded-b-2xl">
        {h.employeeId ? <button type="button" onClick={() => go(`/admin/employees/${h.employeeId}`)} className={GREY} data-testid="button-candidate-staff">Open their staff record</button>
          : hired ? <><button type="button" onClick={copy} className={GREY} data-testid="button-candidate-copy">Copy link</button><button type="button" onClick={() => setSheet("form")} className={RED} data-testid="button-candidate-text">{h.texted ? "Text the form again" : "Text the form"}</button></>
          : <>{h.stage === "waiting" && <button type="button" onClick={() => decide("REJECT")} className={GREY} data-testid="button-candidate-reject">Not this time</button>}<button type="button" onClick={() => setSheet("hire")} className={RED} data-testid="button-candidate-hire">Hire</button></>}
      </div>

      {(sheet === "hire" || sheet === "form") && <HireSheet c={c} mode={sheet} onClose={() => setSheet(null)} />}
      {sheet === "edit" && <EditSheet c={c} onClose={() => setSheet(null)} />}
      <AlertDialog open={sheet === "delete"} onOpenChange={o => !o && setSheet(null)}>
        <AlertDialogContent data-testid="dialog-candidate-delete">
          <AlertDialogHeader>
            <AlertDialogTitle>Delete {c.name}?</AlertDialogTitle>
            <AlertDialogDescription>Their interview answers and any joining-form link are removed for good. This cannot be undone.{h.linkLive ? " The link they were sent stops working." : ""}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep</AlertDialogCancel>
            <AlertDialogAction onClick={remove} className="bg-[#c13515] text-white hover:bg-[#a82d12]" data-testid="button-candidate-delete-confirm">Delete</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

export function AdminCandidates() {
  const [, go] = useLocation();
  const { data: rows, isLoading } = useQuery<Row[]>({ queryKey: [LIST] });
  const [q, setQ] = useState("");
  const [chip, setChip] = useState<string | null>(null);
  // ?c=<id>&hire=1: the interview form lands here on the person it just saved
  const [from] = useState(() => new URLSearchParams(window.location.search));
  const [openId, setOpenId] = useState<string | null>(from.get("c"));
  useEffect(() => { if (from.get("c")) window.history.replaceState(window.history.state, "", "/admin/candidates"); }, [from]);
  useBackCloses(!!openId, () => setOpenId(null));
  const open = openId ? rows?.find(c => c.id === openId) : null;

  const all = rows ?? [], needle = q.trim().toLowerCase();
  const stages = CHIPS.find(([label]) => label === chip)?.[1];
  const shown = all.filter(c => (!stages || stages.includes(c.hire.stage)) && (!needle || `${c.name} ${c.phone ?? ""} ${c.nationality ?? ""}`.toLowerCase().includes(needle)));
  const add = <button type="button" onClick={() => go("/m/interview")} aria-label="New interview" title="New interview" className={HEADER_PRIMARY} data-testid="button-new-interview"><Plus className="h-5 w-5" strokeWidth={2.2} /></button>;

  return (
    <AdminLayout title="Candidates">
      {open ? <CandidateView key={open.id} c={open} hireNow={from.get("c") === open.id && from.get("hire") === "1"} onClose={() => setOpenId(null)} /> : (
        <div className="mx-auto w-full max-w-xl" data-testid="page-candidates">
          <AppHeader barOnly actions={add} />
          <div className="mb-4 flex items-center justify-between max-md:hidden"><h1 className="text-[26px] font-bold tracking-tight text-[#222222]">Candidates</h1>{add}</div>
          <label className="flex h-12 items-center gap-2.5 rounded-full bg-white px-4 shadow-[0_0_0_1px_rgba(0,0,0,0.08)]">
            <Search className="h-[18px] w-[18px] text-[#6a6a6a]" />
            <input value={q} onChange={e => setQ(e.target.value)} placeholder="Search a name or number" aria-label="Search candidates" className="min-w-0 flex-1 bg-transparent text-[16px] text-[#222222] outline-none placeholder:text-[#9a9a9a]" data-testid="input-search-candidates" />
          </label>
          <div className="mt-3 flex flex-wrap gap-2">
            {CHIPS.map(([label, st]) => (
              <button key={label} type="button" aria-pressed={chip === label} onClick={() => setChip(chip === label ? null : label)} data-testid={`chip-${label.toLowerCase().replace(" ", "-")}`}
                className={`h-10 rounded-full border-[1.5px] px-4 text-[14.5px] font-semibold ${chip === label ? "border-[#222222] bg-[#222222] text-white" : "border-[#dddddd] bg-white text-[#222222]"}`}>
                {label} <span className={chip === label ? "text-white/70" : "text-[#6a6a6a]"}>{all.filter(c => st.includes(c.hire.stage)).length}</span>
              </button>
            ))}
          </div>

          {SECTIONS.map(([title, st]) => {
            const list = shown.filter(c => st.includes(c.hire.stage));
            return list.length ? (
              <section key={title}>
                <p className="mb-1.5 mt-6 text-[13px] text-[#6a6a6a]">{title}</p>
                <div className="overflow-hidden rounded-2xl bg-white">
                  {list.map(c => (
                    <button key={c.id} type="button" onClick={() => setOpenId(c.id)} className="flex w-full items-center gap-3 border-b border-[#eeeeee] px-3.5 py-3 text-left last:border-0" data-testid={`row-candidate-${c.id}`}>
                      <Face name={c.name} />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[16px] font-semibold text-[#222222]">{c.name}</span>
                        <span className="block truncate text-[13.5px] text-[#6a6a6a]">{[visa(c), canWork(c)].filter(Boolean).join(" · ") || "No details yet"}</span>
                        <span className="block text-[12.5px] text-[#6a6a6a]">{dateLine(c)}</span>
                      </span>
                      <Tag stage={c.hire.stage} />
                      <ChevronRight className="h-4 w-4 shrink-0 text-[#c4c4c4]" />
                    </button>
                  ))}
                </div>
              </section>
            ) : null;
          })}
          {!isLoading && !shown.length && <p className="mt-12 text-center text-[15px] text-[#6a6a6a]" data-testid="text-candidates-empty">{all.length ? "Nobody matches." : "No interviews yet. Tap + after the first one."}</p>}
        </div>
      )}
    </AdminLayout>
  );
}
