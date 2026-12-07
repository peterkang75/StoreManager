// The joining form a new starter fills in from the link in their hire text (owner, 2026-12-07; mockup
// data/mockups/join-form.png). One page, no steps: every field the old form had, packed — the label inside the field,
// two or three short fields a row, chips that jump to a section and say how many are still to fill there, and a bottom
// bar that goes to the next empty required field. What is required is the admin's own setting (Employees → required
// fields), plus first and last name. What the interview already knows about the person arrives filled in; what was
// said about pay or noted about them at the interview is never sent to this page (server/routes.ts).
import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useRoute } from "wouter";
import { Camera, Check, ChevronDown, CircleAlert, CircleCheck, Clock, FileText, Loader2, ShieldCheck, Smartphone, type LucideIcon } from "lucide-react";
import { AppHeader } from "@/components/AppHeader";
import { PickBox, TextBox } from "@/components/BoxField";
import { Checkbox } from "@/components/ui/checkbox";
import { useToast } from "@/hooks/use-toast";
import { GENDERS, VISAS } from "@/pages/mobile/Interview";
import { OfficeOnly, type Office } from "@/components/OfficeOnly";

type Known = { name: string; phone: string | null; dob: string | null; gender: string | null; visaType: string | null; visaExpiry: string | null; nationality: string | null };
type Data = { candidate: Known; stores: { id: string; name: string; active?: boolean }[]; store: { id: string; name: string } | null; office: Office | null };
type Field = { name: string; label: string; span: 2 | 3 | 4 | 6; type?: string; mode?: "numeric" | "tel" | "email" | "decimal"; ph?: string; options?: readonly (readonly [string, string])[] };
const pairs = (...v: string[]) => v.map(x => [x, x] as const);

const SECTIONS: { id: string; chip: string; title: string; fields: Field[] }[] = [
  { id: "about", chip: "About", title: "About you", fields: [
    { name: "firstName", label: "First name", span: 3 }, { name: "lastName", label: "Last name", span: 3 },
    { name: "nickname", label: "Nickname", span: 3, ph: "What we call you" },
    { name: "maritalStatus", label: "Marital status", span: 3, options: [["single", "Single"], ["married", "Married"], ["divorced", "Divorced"], ["widowed", "Widowed"]] },
    { name: "phone", label: "Mobile", span: 3, type: "tel", mode: "tel" }, { name: "dob", label: "Date of birth", span: 3, type: "date" },
    { name: "gender", label: "Gender", span: 2, options: GENDERS }, { name: "email", label: "Email", span: 4, type: "email", mode: "email" },
  ] },
  { id: "address", chip: "Address", title: "Address", fields: [
    { name: "streetAddress", label: "Street address", span: 6, ph: "123 Main Street" },
    { name: "streetAddress2", label: "Unit, apartment", span: 3 }, { name: "suburb", label: "Suburb", span: 3 },
    { name: "state", label: "State", span: 3, options: pairs("NSW", "VIC", "QLD", "WA", "SA", "TAS", "ACT", "NT") }, { name: "postCode", label: "Post code", span: 3, mode: "numeric" },
  ] },
  { id: "visa", chip: "Visa", title: "Visa and contact", fields: [
    { name: "visaType", label: "Visa type", span: 3, options: VISAS }, { name: "visaExpiry", label: "Visa expiry date", span: 3, type: "date" },
    { name: "nationality", label: "Nationality", span: 3 }, { name: "passportNo", label: "Passport number", span: 3 },
    { name: "lineId", label: "LINE ID", span: 3 }, { name: "typeOfContact", label: "Contact type", span: 3, options: [["phone", "Phone"], ["email", "Email"], ["line", "LINE"]] },
  ] },
  { id: "job", chip: "Job", title: "Job", fields: [
    { name: "rate", label: "Rate", span: 2, ph: "$25/hr" }, { name: "fixedAmount", label: "Fixed amount", span: 2 },
    { name: "salaryType", label: "Salary type", span: 2, options: [["hourly", "Hourly"], ["salary", "Salary"], ["casual", "Casual"]] },
    { name: "contractPosition", label: "Position", span: 3 }, { name: "annualLeave", label: "Annual leave", span: 3, ph: "20 days" },
    { name: "storeId", label: "Assigned store", span: 6 },
  ] },
  { id: "bank", chip: "Bank", title: "Bank and tax", fields: [
    { name: "accountName", label: "Account name", span: 6, ph: "Name on the bank account" },
    { name: "bsb", label: "BSB", span: 2, mode: "numeric" }, { name: "accountNo", label: "Account number", span: 4, mode: "numeric" },
    { name: "tfn", label: "Tax file number (TFN)", span: 6, mode: "numeric" },
  ] },
  { id: "super", chip: "Super", title: "Super", fields: [
    { name: "superCompany", label: "Super company", span: 3 }, { name: "superMembershipNo", label: "Membership number", span: 3 },
  ] },
];
// the uploads, under the names the staff record knows them by. The food handler certificate (FHC) used to be a line of
// text here; it is the certificate itself now, and lands as the staff record's FHC document.
const FILES: { name: string; post: string; label: string; hint: string; icon: LucideIcon; accept: string; testId: string }[] = [
  { name: "selfieUrl", post: "selfie", label: "Selfie photo", hint: "Tap to add", icon: Camera, accept: "image/*", testId: "upload-selfie" },
  { name: "passportUrl", post: "passport", label: "Passport cover", hint: "Tap to add", icon: FileText, accept: "image/*,.pdf", testId: "upload-passport" },
  { name: "fhc", post: "fhc", label: "Food handler certificate", hint: "If you have one", icon: ShieldCheck, accept: "image/*,.pdf", testId: "upload-fhc" },
];
// always needed, whatever the admin's required-field setting says (owner, 2026-12-07); the server checks the same
const ALWAYS = ["firstName", "lastName", "selfieUrl", "passportUrl", "signature", "rules"];
const TERMS: [string, string][] = [
  ["Notice of Resignation", "Employees must provide notice of their resignation in accordance with the relevant Fair Work Award. If an employee over 18 years old fails to provide the required notice, the company reserves the right to deduct up to one week's wages from their final pay, strictly as permitted by the applicable Award."],
  ["Return of Company Property", "Upon termination of employment, employees must return all company property in their possession, including but not limited to uniforms, hats, masks, and keys, in a clean and reasonable condition."],
  ["Confidentiality", "Employees must keep all confidential information obtained during their employment strictly private. This includes, but is not limited to, financial data, sales figures, employee personal details, rosters, recipes, and supplier information."],
  ["Zero Tolerance for Theft and Fraud", "The company has a strict zero-tolerance policy regarding theft, fraud, or the mishandling of company funds or property. Any such incidents will result in immediate termination of employment and will be reported to the police for legal action."],
  ["Workplace Surveillance", "Employees are advised that the premises are equipped with continuous video and audio surveillance cameras for the purpose of health, safety, and crime deterrence. By signing this agreement, you acknowledge and consent to being monitored by these cameras while on the premises."],
  ["Attendance and Rostering", "Employees are expected to arrive on time and follow their assigned roster. In the event of illness or an unavoidable emergency requiring a schedule change, the employee must notify the Store Manager directly by phone call as soon as practicably possible prior to the shift."],
  ["Probationary Period", "All new employees are subject to a standard probation period. During this time, both the employer and employee may evaluate the working relationship. During the probation period, employment may be terminated by either party with the appropriate notice as per the relevant Fair Work Award."],
];
const SPAN = { 2: "col-span-2", 3: "col-span-3", 4: "col-span-4", 6: "col-span-6" } as const;

/** Sign with a finger: a small canvas. clear() wipes it, png() is what was drawn. */
type Pad = { clear: () => void; png: () => Promise<Blob | null> };
const SignPad = forwardRef<Pad, { need: boolean; onSigned: (signed: boolean) => void }>(function SignPad({ need, onSigned }, ref) {
  const canvas = useRef<HTMLCanvasElement>(null), down = useRef(false);
  const pen = () => canvas.current!.getContext("2d")!;
  useEffect(() => { // as many pixels as the screen really has, so the line is not blurred
    const c = canvas.current!, r = window.devicePixelRatio || 1;
    c.width = c.offsetWidth * r; c.height = c.offsetHeight * r;
    const g = pen(); g.scale(r, r); g.lineWidth = 2.2; g.lineCap = "round"; g.lineJoin = "round"; g.strokeStyle = "#222222";
  }, []);
  useImperativeHandle(ref, () => ({
    clear: () => { const c = canvas.current!; pen().clearRect(0, 0, c.offsetWidth, c.offsetHeight); onSigned(false); },
    png: () => new Promise(done => canvas.current!.toBlob(done, "image/png")),
  }));
  const at = (e: React.PointerEvent) => { const b = canvas.current!.getBoundingClientRect(); return [e.clientX - b.left, e.clientY - b.top] as const; };
  return (
    <canvas ref={canvas} id="f-signature" tabIndex={-1} aria-label="Sign here" data-testid="pad-signature"
      className={`mt-1.5 block h-[140px] w-full touch-none rounded-xl border-[1.5px] border-dashed bg-white outline-none ${need ? "border-[#ef4444]" : "border-[#15803d]"}`}
      onPointerDown={e => { e.currentTarget.setPointerCapture(e.pointerId); down.current = true; const g = pen(), [x, y] = at(e); g.beginPath(); g.moveTo(x, y); }}
      onPointerMove={e => { if (!down.current) return; const g = pen(), [x, y] = at(e); g.lineTo(x, y); g.stroke(); onSigned(true); }}
      onPointerUp={() => { down.current = false; }} onPointerCancel={() => { down.current = false; }} />
  );
});

/** A plain full-page message: the link is used, has run out, or is not one of ours; and the thank-you. */
function Plain({ icon: Icon, tone, title, children, testId }: { icon: LucideIcon; tone: string; title: string; children: React.ReactNode; testId: string }) {
  return (
    <div className="mx-auto flex min-h-[100dvh] max-w-md flex-col items-center justify-center bg-white px-6 text-center text-[#222222]" data-testid={testId}>
      <span className={`flex h-16 w-16 items-center justify-center rounded-full ${tone}`}><Icon className="h-7 w-7" strokeWidth={1.7} /></span>
      <p className="mt-5 text-[22px] font-bold tracking-tight">{title}</p>
      <div className="mt-2 text-[15px] leading-snug text-[#6a6a6a]">{children}</div>
    </div>
  );
}

function Form({ token, data, required }: { token: string; data: Data; required: string[] }) {
  const { toast } = useToast();
  const c = data.candidate, [first = "", ...rest] = c.name.trim().split(/\s+/);
  const [v, setV] = useState<Record<string, string>>({
    firstName: first, lastName: rest.join(" "), phone: c.phone ?? "", dob: c.dob ?? "", gender: c.gender ?? "",
    visaType: c.visaType ?? "", visaExpiry: c.visaExpiry ?? "", nationality: c.nationality ?? "", storeId: data.store?.id ?? "",
  });
  const [files, setFiles] = useState<Record<string, File | null>>({});
  const [terms, setTerms] = useState(false);
  const [opened, setOpened] = useState(false); // the rules were opened at least once
  const [agreed, setAgreed] = useState(false);
  const [signed, setSigned] = useState(false);
  const pad = useRef<Pad>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const inputs = useRef<Record<string, HTMLInputElement | null>>({});

  const empty = (name: string) => name === "rules" ? !agreed : name === "signature" ? !signed : FILES.some(f => f.name === name) ? !files[name] : !(v[name] ?? "").trim();
  const need = (name: string) => (ALWAYS.includes(name) || required.includes(name)) && empty(name);
  const left = (names: string[]) => names.filter(need);
  const docs = [...FILES.map(f => f.name), "rules", "signature"], all = [...SECTIONS.flatMap(s => s.fields.map(f => f.name)), ...docs];
  const todo = left(all);
  const jump = (id: string, focus?: boolean) => {
    const el = document.getElementById(id);
    el?.scrollIntoView({ block: focus ? "center" : "start", behavior: "smooth" });
    if (focus) el?.focus({ preventScroll: true });
  };

  const next = () => { if (todo[0] === "rules" && !opened) setTerms(true), setOpened(true); jump(`f-${todo[0]}`, true); };
  const submit = async () => {
    if (todo.length) return next();
    setBusy(true);
    try {
      const fd = new FormData();
      for (const [k, val] of Object.entries(v)) if (val.trim()) fd.append(k, val.trim());
      for (const f of FILES) if (files[f.name]) fd.append(f.post, files[f.name]!);
      const sign = await pad.current?.png();
      if (sign) fd.append("signature", sign, "signature.png");
      fd.append("rulesAgreed", "true");
      const res = await fetch(`/api/onboarding/${token}`, { method: "POST", body: fd, credentials: "include" });
      if (!res.ok) throw new Error((await res.json().catch(() => null))?.error ?? res.statusText);
      setDone(true);
    } catch (e: any) { toast({ title: "That did not send", description: e?.message, variant: "destructive" }); setBusy(false); }
  };

  if (done) return (
    <Plain icon={CircleCheck} tone="bg-[#e3f5e9] text-[#15803d]" title="Welcome aboard" testId="page-joined">
      <p data-testid="text-complete-title">Your joining form is in. You are all set.</p>
      <a href="/m/portal" className="mt-6 flex h-[54px] items-center justify-center gap-2 rounded-full bg-[#ef4444] px-6 text-[16.5px] font-semibold text-white" data-testid="button-open-portal"><Smartphone className="h-5 w-5" />Open the staff app</a>
      <p className="mt-5">Sign in with your mobile number. The first time, you choose a 4-digit PIN; after that this phone remembers you. Your roster, clocking in and out, store notices and payslips are all there.</p>
    </Plain>
  );

  const stores = data.stores.filter(s => s.active !== false).map(s => [s.id, s.name] as const);
  return (
    <div className="min-h-[100dvh] bg-[#f7f7f7] pb-28 text-[#222222]" data-testid="page-joining-form">
      <AppHeader title={`Joining form · ${c.name}`} sub={[data.store?.name, "fill in any order"].filter(Boolean).join(" · ")} onBack={null} />
      <nav className="sticky top-[63px] z-30 flex gap-2 overflow-x-auto border-b border-black/[0.06] bg-white px-4 py-2" aria-label="Sections">
        {[...SECTIONS.map(s => ({ id: s.id, chip: s.chip, n: left(s.fields.map(f => f.name)).length })), { id: "docs", chip: "Documents", n: left(docs).length }].map(s => (
          <button key={s.id} type="button" onClick={() => jump(`s-${s.id}`)} className="flex h-9 shrink-0 items-center gap-1.5 rounded-full border-[1.5px] border-[#dddddd] px-3.5 text-[13.5px] font-semibold" data-testid={`chip-${s.id}`}>
            {s.chip}{s.n ? <span className="flex h-5 min-w-5 items-center justify-center rounded-full bg-[#ef4444] px-1 text-[12px] text-white">{s.n}</span> : <Check className="h-3.5 w-3.5 text-[#15803d]" strokeWidth={3} />}
          </button>
        ))}
      </nav>

      <div className="mx-auto max-w-6xl px-3 pt-4">
        <p className="px-1 text-[15px] leading-snug text-[#6a6a6a]" data-testid="text-join-welcome">Welcome{data.store ? ` to ${data.store.name}` : ""}, {first}. It takes about 5 minutes. Fields outlined in red are needed before you can finish.</p>
        {/* a wide screen spreads the sections side by side, so the whole form is on one screen where it fits */}
        <div className="mt-3 gap-3 md:columns-2 xl:columns-3">
          {SECTIONS.map(s => {
            const n = left(s.fields.map(f => f.name)).length;
            return (
              <section key={s.id} id={`s-${s.id}`} className="mb-3 scroll-mt-[124px] break-inside-avoid rounded-2xl bg-white p-3">
                <p className="mb-2 flex items-baseline justify-between px-0.5"><span className="text-[15.5px] font-semibold">{s.title}</span>{n > 0 && <span className="text-[12.5px] text-[#c13515]">{n} to fill</span>}</p>
                <div className="grid grid-cols-6 gap-2">
                  {s.fields.map(f => {
                    const opts = f.name === "storeId" ? stores : f.options, set = (val: string) => setV(o => ({ ...o, [f.name]: val }));
                    return opts
                      ? <PickBox key={f.name} id={`f-${f.name}`} className={SPAN[f.span]} label={f.label} need={need(f.name)} value={v[f.name] ?? ""} onChange={set} options={opts} testId={`select-${f.name}`} />
                      : <TextBox key={f.name} id={`f-${f.name}`} className={SPAN[f.span]} label={f.label} need={need(f.name)} type={f.type} inputMode={f.mode} placeholder={f.ph} value={v[f.name] ?? ""} onChange={e => set(e.target.value)} testId={`input-${f.name}`} />;
                  })}
                </div>
              </section>
            );
          })}

          <section id="s-docs" className="mb-3 scroll-mt-[124px] break-inside-avoid rounded-2xl bg-white p-3">
            <p className="mb-2 flex items-baseline justify-between px-0.5"><span className="text-[15.5px] font-semibold">Documents and signature</span>{left(docs).length > 0 && <span className="text-[12.5px] text-[#c13515]">{left(docs).length} to do</span>}</p>
            <div className="grid grid-cols-3 gap-2">
              {FILES.map(f => {
                const file = files[f.name];
                return (
                  <button key={f.name} id={`f-${f.name}`} type="button" onClick={() => inputs.current[f.name]?.click()} data-testid={f.testId}
                    className={`flex min-h-[92px] flex-col items-center justify-center gap-1 rounded-xl border-[1.5px] border-dashed px-1.5 py-2 text-center ${file ? "border-[#15803d] bg-[#f1faf4]" : need(f.name) ? "border-[#ef4444]" : "border-[#c4c4c4]"}`}>
                    {file ? <CircleCheck className="h-6 w-6 text-[#15803d]" strokeWidth={1.7} /> : <f.icon className="h-6 w-6 text-[#6a6a6a]" strokeWidth={1.7} />}
                    <span className="text-[13px] font-semibold leading-tight">{f.label}</span>
                    <span className="w-full truncate text-[11.5px] text-[#6a6a6a]">{file ? file.name : f.hint}</span>
                    <input ref={el => { inputs.current[f.name] = el; }} type="file" accept={f.accept} className="hidden" onChange={e => setFiles(o => ({ ...o, [f.name]: e.target.files?.[0] ?? o[f.name] ?? null }))} />
                  </button>
                );
              })}
            </div>

            {/* the rules have to be opened before the box can be ticked, and ticked before Complete works */}
            <button type="button" aria-expanded={terms} onClick={() => { setTerms(!terms); setOpened(true); }} className="mt-3 flex w-full items-center gap-2 rounded-xl bg-[#fff7e0] px-3 py-2.5 text-left" data-testid="button-terms">
              <span className="min-w-0 flex-1"><span className="block text-[14px] font-semibold text-[#8a5a00]">7 house rules — read before you sign</span>{!terms && <span className="block truncate text-[12.5px] text-[#8a5a00]/80">notice, property, confidentiality, theft, cameras, attendance, probation</span>}</span>
              <ChevronDown className={`h-4 w-4 shrink-0 text-[#8a5a00] ${terms ? "rotate-180" : ""}`} />
            </button>
            {terms && <ol className="mt-2 space-y-2.5 px-1" data-testid="list-terms">{TERMS.map(([t, body], i) => <li key={t}><p className="text-[14px] font-semibold">{i + 1}. {t}</p><p className="mt-0.5 text-[13.5px] leading-snug text-[#6a6a6a]">{body}</p></li>)}</ol>}
            <label className={`mt-2 flex items-center gap-3 rounded-xl border-[1.5px] px-3 py-2.5 ${agreed ? "border-[#15803d] bg-[#f1faf4]" : opened ? "border-[#ef4444]" : "border-[#dddddd]"}`}>
              <Checkbox id="f-rules" checked={agreed} disabled={!opened} onCheckedChange={on => setAgreed(on === true)} className="h-6 w-6" data-testid="check-rules" />
              <span className="min-w-0 flex-1"><span className={`block text-[14.5px] font-semibold ${opened ? "" : "text-[#9a9a9a]"}`}>I have read and agree to the house rules</span>{!opened && <span className="block text-[12.5px] text-[#6a6a6a]">Open the rules above first</span>}</span>
            </label>

            <div className="mt-3 flex items-baseline justify-between px-0.5"><span className="text-[14.5px] font-semibold">Your signature</span><button type="button" onClick={() => pad.current?.clear()} className="text-[13.5px] font-semibold underline underline-offset-4" data-testid="button-sign-clear">Clear</button></div>
            <SignPad ref={pad} need={!signed} onSigned={setSigned} />
            <p className="mt-1.5 px-1 text-[12.5px] leading-snug text-[#6a6a6a]">Sign with your finger. By signing, you confirm that you have read, understood, and agree to all of the house rules above.</p>
          </section>

          {/* only in the answer to a signed-in owner or manager; the new starter's phone never receives it */}
          {data.office && <div className="mb-3 break-inside-avoid"><OfficeOnly o={data.office} note={`Only you see this — not shown to ${first}`} /></div>}
        </div>
      </div>

      <div className="fixed inset-x-0 bottom-0 z-30 border-t border-black/[0.08] bg-white px-4 pt-2.5" style={{ paddingBottom: "calc(env(safe-area-inset-bottom) + 10px)" }}>
        <div className="mx-auto flex max-w-6xl items-center gap-3">
          <button type="button" disabled={!todo.length} onClick={next} className="min-w-0 flex-1 text-left" data-testid="button-next-empty">
            <span className="block text-[15.5px] font-semibold">{todo.length ? `${todo.length} left to fill` : "All filled in"}</span>
            <span className="block text-[12.5px] text-[#6a6a6a]">{todo.length ? "Tap to go to the next one" : "Ready to send"}</span>
          </button>
          <button type="button" disabled={busy} onClick={submit} className={`flex h-[50px] items-center gap-2 rounded-full px-7 text-[16.5px] font-semibold text-white ${todo.length ? "bg-[#f3a3a3]" : "bg-[#ef4444]"}`} data-testid="button-submit">
            {busy && <Loader2 className="h-5 w-5 animate-spin" />}Complete
          </button>
        </div>
      </div>
    </div>
  );
}

export function MobileOnboarding() {
  const [, params] = useRoute("/m/onboarding/:token");
  const token = params?.token ?? "";
  const { data, isLoading, error } = useQuery<Data>({ queryKey: ["/api/onboarding", token], enabled: !!token, retry: false });
  // the admin's required fields — the same setting the staff record and the portal profile read (public, read-only)
  const { data: req } = useQuery<{ requiredFields: string[] }>({ queryKey: ["/api/admin/employee-field-requirements"], queryFn: () => fetch("/api/admin/employee-field-requirements").then(r => r.json()), staleTime: 60000 });

  if (isLoading) return <div className="flex min-h-[100dvh] items-center justify-center text-[#6a6a6a]"><Loader2 className="h-6 w-6 animate-spin" /></div>;
  if (!data) {
    const why = String((error as Error | null)?.message ?? "");
    if (/already used/i.test(why)) return <Plain icon={CircleCheck} tone="bg-[#e3f5e9] text-[#15803d]" title="This form is already in" testId="page-link-used">You have filled in your joining form, so this link is closed. If something needs changing, tell your manager.</Plain>;
    if (/expired/i.test(why)) return <Plain icon={Clock} tone="bg-[#fff1cc] text-[#8a5a00]" title="This link has run out" testId="page-link-expired">A joining-form link stays open for 14 days. Ask your manager to text you a new one.</Plain>;
    return <Plain icon={CircleAlert} tone="bg-[#f1f1f1] text-[#222222]" title="This link does not work" testId="page-link-invalid">Check that you opened the whole link from your text message. If it still does not open, ask your manager to send it again.</Plain>;
  }
  return <Form token={token} data={data} required={req?.requiredFields ?? []} />;
}
