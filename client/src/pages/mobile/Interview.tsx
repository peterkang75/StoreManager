// The interview form (owner, 2026-12-07): filled in by the owner or a manager at the interview — who the person is,
// when they can work, and "for us only" what pay was talked about. It only saves the candidate; hiring (and any text)
// happens on the candidate's page behind its own confirm. The same fields are the "Edit details" sheet in Candidates.
import { useState } from "react";
import { useLocation } from "wouter";
import { Loader2 } from "lucide-react";
import { AdminLayout } from "@/components/layouts/AdminLayout";
import { AppHeader, goBack } from "@/components/AppHeader";
import { AreaBox, PickBox, TextBox } from "@/components/BoxField";
import { Switch } from "@/components/ui/switch";
import { useToast } from "@/hooks/use-toast";
import { apiRequest, queryClient } from "@/lib/queryClient";
import type { Candidate } from "@shared/schema";

export const DAYS = [["mon", "Mon"], ["tue", "Tue"], ["wed", "Wed"], ["thu", "Thu"], ["fri", "Fri"], ["sat", "Sat"], ["sun", "Sun"]] as const;
export const SLOTS = [["NONE", "–"], ["MORNING", "AM"], ["AFTERNOON", "PM"], ["ALLDAY", "All"]] as const;
export const VISAS = [["Student", "Student"], ["WHV", "Working Holiday"], ["PR", "PR"], ["CTZ", "Citizen"], ["Other", "Other"]] as const;
export const GENDERS = [["male", "Male"], ["female", "Female"], ["other", "Other"]] as const;
type Days = Record<string, string>;

export type InterviewForm = {
  name: string; phone: string; gender: string; birthYear: string; nationality: string; visaType: string; visaExpiryMonth: string;
  hasExperience: boolean; experience: string; availabilityDays: Days; availabilityCommitment: string; desiredRate: string; interviewNotes: string;
};
const NO_DAYS: Days = Object.fromEntries(DAYS.map(([k]) => [k, "NONE"]));
export const formOf = (c?: Candidate | null): InterviewForm => ({
  name: c?.name ?? "", phone: c?.phone ?? "", gender: c?.gender ?? "", birthYear: c?.birthYear ? String(c.birthYear) : "", nationality: c?.nationality ?? "",
  visaType: c?.visaType ?? "", visaExpiryMonth: c?.visaExpiryMonth ?? "", hasExperience: !!c?.hasExperience, experience: c?.experience ?? "",
  availabilityDays: { ...NO_DAYS, ...((c?.availabilityDays as Days | null) ?? {}) }, availabilityCommitment: c?.availabilityCommitment ?? "",
  desiredRate: c?.desiredRate ?? "", interviewNotes: c?.interviewNotes ?? "",
});
/** What is saved: empty answers as "no answer", never as empty text. */
export const candidateOf = (f: InterviewForm) => {
  const year = parseInt(f.birthYear, 10);
  return {
    name: f.name.trim(), phone: f.phone.trim() || null, gender: f.gender || null, birthYear: Number.isFinite(year) ? year : null,
    nationality: f.nationality.trim() || null, visaType: f.visaType || null, visaExpiryMonth: f.visaExpiryMonth || null,
    hasExperience: f.hasExperience, experience: f.hasExperience ? f.experience.trim() || null : null,
    availabilityDays: f.availabilityDays, availabilityCommitment: f.availabilityCommitment.trim() || null,
    desiredRate: f.desiredRate.trim() || null, interviewNotes: f.interviewNotes.trim() || null,
  };
};

const H = ({ children }: { children: React.ReactNode }) => <p className="mb-2 mt-6 text-[13px] text-[#6a6a6a]">{children}</p>;

export function InterviewFields({ form, set }: { form: InterviewForm; set: (p: Partial<InterviewForm>) => void }) {
  return (
    <>
      <div className="grid grid-cols-6 gap-2">
        <TextBox className="col-span-6" label="Full name" need={!form.name.trim()} value={form.name} onChange={e => set({ name: e.target.value })} autoComplete="off" testId="input-name" />
        <TextBox className="col-span-3" label="Mobile" type="tel" inputMode="tel" placeholder="0412 345 678" value={form.phone} onChange={e => set({ phone: e.target.value })} testId="input-phone" />
        <TextBox className="col-span-3" label="Birth year" inputMode="numeric" maxLength={4} placeholder="1998" value={form.birthYear} onChange={e => set({ birthYear: e.target.value.replace(/\D/g, "") })} testId="input-birth-year" />
        <PickBox className="col-span-3" label="Gender" value={form.gender} onChange={gender => set({ gender })} options={GENDERS} testId="select-gender" />
        <TextBox className="col-span-3" label="Nationality" placeholder="Korean" value={form.nationality} onChange={e => set({ nationality: e.target.value })} testId="input-nationality" />
        <PickBox className="col-span-3" label="Visa" value={form.visaType} onChange={visaType => set({ visaType })} options={VISAS} testId="select-visa-type" />
        <TextBox className="col-span-3" label="Visa ends (month)" type="month" value={form.visaExpiryMonth} onChange={e => set({ visaExpiryMonth: e.target.value })} testId="input-visa-expiry-month" />
      </div>

      <H>Can work</H>
      <div className="space-y-1.5">
        {DAYS.map(([day, label]) => (
          <div key={day} className="flex items-center gap-2">
            <span className="w-10 shrink-0 text-[14.5px] font-semibold text-[#222222]">{label}</span>
            <div className="grid flex-1 grid-cols-4 gap-1.5" role="radiogroup" aria-label={label}>
              {SLOTS.map(([slot, text]) => {
                const on = form.availabilityDays[day] === slot;
                return (
                  <button key={slot} type="button" role="radio" aria-checked={on} onClick={() => set({ availabilityDays: { ...form.availabilityDays, [day]: slot } })}
                    className={`h-10 rounded-full border-[1.5px] text-[14px] font-semibold ${on ? (slot === "NONE" ? "border-[#bdbdbd] bg-[#f1f1f1] text-[#6a6a6a]" : "border-[#222222] bg-[#222222] text-white") : "border-[#e4e4e4] text-[#9a9a9a]"}`}
                    data-testid={`pill-${day}-${slot.toLowerCase()}`}>{text}</button>
                );
              })}
            </div>
          </div>
        ))}
      </div>
      <TextBox className="mt-2" label="For how long" placeholder="6 months, until the end of semester" value={form.availabilityCommitment} onChange={e => set({ availabilityCommitment: e.target.value })} testId="input-availability-commitment" />

      <div className="mt-6 flex items-center justify-between">
        <span className="text-[13px] text-[#6a6a6a]">Has done this work before</span>
        <Switch checked={form.hasExperience} onCheckedChange={hasExperience => set({ hasExperience })} aria-label="Has done this work before" data-testid="switch-has-experience" />
      </div>
      {form.hasExperience && <AreaBox className="mt-2" label="Experience" placeholder="Where, what, how long" value={form.experience} onChange={e => set({ experience: e.target.value })} testId="input-experience" />}

      <div className="mt-6 space-y-2 rounded-2xl bg-[#fff7e0] p-3">
        <p className="text-[13px] font-semibold text-[#8a5a00]">Office use only — the new starter never sees this</p>
        <TextBox label="Pay talked about" placeholder="$28 an hour" value={form.desiredRate} onChange={e => set({ desiredRate: e.target.value })} testId="input-rate" />
        <AreaBox label="Memo" placeholder="Impression, concerns, what was agreed" value={form.interviewNotes} onChange={e => set({ interviewNotes: e.target.value })} testId="input-notes" />
      </div>
    </>
  );
}

const DECISIONS = [["PENDING", "Decide later"], ["REJECT", "Not this time"], ["HIRE", "Hire"]] as const;

export function MobileInterview() {
  const { toast } = useToast();
  const [, go] = useLocation();
  const [form, setForm] = useState(formOf());
  const [decision, setDecision] = useState<(typeof DECISIONS)[number][0]>("PENDING");
  const [busy, setBusy] = useState(false);

  const save = async () => {
    if (!form.name.trim()) return toast({ title: "Add the name first", variant: "destructive" });
    setBusy(true);
    try {
      // "Hire" is not saved here: it opens the hire sheet on the candidate's page, where the text is shown before anything goes
      const c = await (await apiRequest("POST", "/api/candidates", { ...candidateOf(form), hireDecision: decision === "REJECT" ? "REJECT" : "PENDING" })).json();
      await queryClient.invalidateQueries({ queryKey: ["/api/hiring/candidates"] });
      go(`/admin/candidates?c=${c.id}${decision === "HIRE" ? "&hire=1" : ""}`, { replace: true });
    } catch (e: any) {
      toast({ title: "That did not save", description: String(e?.message ?? "").replace(/^\d+: /, ""), variant: "destructive" });
      setBusy(false);
    }
  };

  return (
    <AdminLayout title="New interview">
      <AppHeader barOnly title="New interview" onBack={() => goBack("/admin/candidates")} />
      <div className="mx-auto w-full max-w-xl px-2 pb-6 pt-1 md:px-5 md:pt-6" data-testid="page-interview">
        <h1 className="mb-4 text-[26px] font-bold tracking-tight text-[#222222] max-md:hidden">New interview</h1>
        <InterviewFields form={form} set={p => setForm(f => ({ ...f, ...p }))} />
        <H>Decision</H>
        <div className="grid grid-cols-3 gap-1.5" role="radiogroup" aria-label="Decision">
          {DECISIONS.map(([d, text]) => (
            <button key={d} type="button" role="radio" aria-checked={decision === d} onClick={() => setDecision(d)}
              className={`h-11 rounded-full border-[1.5px] text-[14.5px] font-semibold ${decision === d ? "border-[#222222] bg-[#222222] text-white" : "border-[#dddddd] text-[#222222]"}`}
              data-testid={`button-decision-${d.toLowerCase()}`}>{text}</button>
          ))}
        </div>
        <p className="mt-2 text-[13px] leading-snug text-[#6a6a6a]">{decision === "HIRE" ? "Next you see the text they will get. Nothing is sent until you confirm it there." : "Nothing is sent to the candidate."}</p>
        <button type="button" disabled={busy} onClick={save} className="mt-5 flex h-[54px] w-full items-center justify-center gap-2 rounded-full bg-[#ef4444] text-[17px] font-semibold text-white disabled:opacity-50" data-testid="button-submit">
          {busy && <Loader2 className="h-5 w-5 animate-spin" />}{decision === "HIRE" ? "Save and hire" : "Save"}
        </button>
      </div>
    </AdminLayout>
  );
}
