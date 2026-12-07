// Settings → Notifications (owner, 2026-12-06): every situation Crew can tell people about, one line each. The situations
// are fixed (shared/notifyRules.ts); here the owner chooses, per store, who is told, how, what happens if nobody opens it
// and how often. The server obeys the saved rule and refuses anything a situation does not allow.
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Lock } from "lucide-react";
import { AdminLayout } from "@/components/layouts/AdminLayout";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Switch } from "@/components/ui/switch";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { AGAIN_LABEL, HOW_LABEL, KINDS, STORE_KEY, WHO_LABEL, afterLabel, ruleLine, ruleSay, type How, type Kind, type Rule, type StoreRule, type Who } from "@shared/notifyRules";

type Data = { rules: Record<string, Rule>; store: StoreRule; whatsappLive: boolean };
const GROUPS = Array.from(new Set(KINDS.map(k => k.group)));
const hourLabel = (h: number) => `${h % 12 || 12} ${h < 12 ? "am" : "pm"}`;

function Chip({ on, off, onClick, children, testId }: { on: boolean; off?: boolean; onClick?: () => void; children: React.ReactNode; testId?: string }) {
  return (
    <button type="button" disabled={off} onClick={onClick} aria-pressed={on} data-testid={testId}
      className={`h-10 rounded-full border-[1.5px] px-4 text-[14.5px] font-semibold ${off ? "border-dashed border-[#dddddd] text-[#c4c4c4]" : on ? "border-[#222222] bg-[#222222] text-white" : "border-[#dddddd] text-[#222222]"}`}>
      {children}
    </button>
  );
}
const Q = ({ children }: { children: React.ReactNode }) => <p className="mb-2 mt-5 text-[13px] text-[#6a6a6a]">{children}</p>;

export function AdminNotifySettings() {
  const { toast } = useToast();
  const { data: all = [] } = useQuery<Array<{ id: string; name: string; active?: boolean }>>({ queryKey: ["/api/stores"] });
  // the two shops only, Sushi first — the same list as the Ordering page (the other store rows are not shops); nothing is deleted, only not offered
  const stores = ["Sushi", "Sandwich"].map(n => all.find(s => s.active && s.name === n)).filter((s): s is { id: string; name: string; active?: boolean } => !!s);
  const [picked, setPicked] = useState("");
  const storeId = picked || stores[0]?.id || "";
  const key = [`/api/notify/rules/${storeId}`];
  const { data } = useQuery<Data>({ queryKey: key, enabled: !!storeId });
  const [edit, setEdit] = useState<{ k: Kind; r: Rule } | null>(null);
  const [busy, setBusy] = useState(false);

  const fail = (e: any) => toast({ title: "That did not work", description: String(e?.message ?? "").replace(/^\d+: /, ""), variant: "destructive" });
  const save = async (kind: string, rule: Rule | StoreRule, done?: () => void) => {
    setBusy(true);
    try { await apiRequest("PUT", `/api/notify/rules/${storeId}/${kind}`, rule); await queryClient.invalidateQueries({ queryKey: key }); done?.(); }
    catch (e) { fail(e); } finally { setBusy(false); }
  };
  const test = async (how: How) => {
    setBusy(true);
    try {
      const r = await (await apiRequest("POST", "/api/notify/rules-test", { how })).json();
      r.ok ? toast({ title: how === "whatsapp" ? "No test for the group" : "Sent", description: r.note }) : fail({ message: r.error });
    } catch (e) { fail(e); } finally { setBusy(false); }
  };
  const set = (p: Partial<Rule>) => setEdit(e => e && { ...e, r: { ...e.r, ...p, ...(p.how && p.how !== "push" ? { after: null } : {}) } });

  const k = edit?.k, r = edit?.r, said = k && r ? ruleSay(k, r, data?.whatsappLive) : null;
  const usesGroup = !!data && KINDS.some(x => x.live && data.rules[x.key].on && data.rules[x.key].how === "whatsapp");
  return (
    <AdminLayout title="Notifications">
      <div className="mx-auto w-full max-w-xl px-5 pb-16 pt-4 md:pt-6" data-testid="page-notify-settings">
        {/* on a phone the bar already says it */}
        <h1 className="text-[26px] font-bold tracking-tight text-[#222222] max-md:hidden">Notifications</h1>
        {stores.length > 1 ? (
          <div className="flex flex-wrap gap-2 md:mt-3">
            {stores.map(s => <Chip key={s.id} on={s.id === storeId} onClick={() => setPicked(s.id)} testId={`chip-store-${s.id}`}>{s.name}</Chip>)}
          </div>
        ) : <p className="mt-1 text-[15px] text-[#6a6a6a]">{stores[0]?.name}</p>}

        {GROUPS.map(g => (
          <section key={g}>
            <p className="mb-0.5 mt-6 text-[13px] text-[#6a6a6a]">{g}</p>
            {KINDS.filter(x => x.group === g).map(x => {
              const rule = data?.rules[x.key] ?? x.def;
              if (!x.live) return (
                <div key={x.key} className="border-b border-[#eeeeee] py-3" data-testid={`row-soon-${x.key}`}>
                  <p className="text-[15.5px] font-semibold text-[#b0b0b0]">{x.title}</p>
                  <p className="mt-0.5 text-[13px] text-[#b8b8b8]">{ruleLine(x, rule)}</p>
                </div>
              );
              return (
                <div key={x.key} className="flex items-center gap-3 border-b border-[#eeeeee] py-3">
                  <button type="button" className="min-w-0 flex-1 text-left" onClick={() => data && setEdit({ k: x, r: rule })} data-testid={`row-rule-${x.key}`}>
                    <span className={`block text-[15.5px] font-semibold ${rule.on ? "text-[#222222]" : "text-[#9a9a9a]"}`}>{x.title}</span>
                    <span className="mt-0.5 block text-[13px] text-[#6a6a6a]">{ruleLine(x, rule)}</span>
                  </button>
                  <Switch checked={rule.on} disabled={!data || busy} onCheckedChange={on => save(x.key, { ...rule, on })} aria-label={x.title} data-testid={`switch-rule-${x.key}`} />
                </div>
              );
            })}
            {g === "Ordering" && usesGroup && !data?.whatsappLive &&
              <p className="mt-2 text-[13px] leading-snug text-[#6a6a6a]" data-testid="text-group-not-connected">The WhatsApp group is not connected yet. Until it is, those lines reach the same people as a phone notification.</p>}
          </section>
        ))}
        <p className="mt-5 text-center text-[13px] leading-snug text-[#6a6a6a]">Grey lines wait for something else first — each says what.</p>

        {data && (
          <section className="mt-8" data-testid="section-notify-store">
            <p className="mb-0.5 text-[13px] text-[#6a6a6a]">For the whole store</p>
            <div className="border-b border-[#eeeeee] py-3">
              <div className="flex flex-wrap items-center gap-2">
                <span className="mr-auto text-[15.5px] font-semibold text-[#222222]">Quiet hours</span>
                {(["quietFrom", "quietTo"] as const).map(f => (
                  <Select key={f} value={String(data.store[f])} onValueChange={v => save(STORE_KEY, { ...data.store, [f]: Number(v) })}>
                    <SelectTrigger className="h-10 w-[92px] rounded-full" aria-label={f === "quietFrom" ? "Quiet from" : "Quiet until"} data-testid={`select-${f}`}><SelectValue /></SelectTrigger>
                    <SelectContent>{Array.from({ length: 24 }, (_, h) => <SelectItem key={h} value={String(h)}>{hourLabel(h)}</SelectItem>)}</SelectContent>
                  </Select>
                ))}
              </div>
              <p className="mt-1 text-[13px] leading-snug text-[#6a6a6a]">No texts from {hourLabel(data.store.quietFrom)} to {hourLabel(data.store.quietTo)} — they wait for the morning. The one exception: an order that stopped before its cut-off.</p>
            </div>
            <div className="border-b border-[#eeeeee] py-3">
              <div className="flex items-center gap-2">
                <span className="mr-auto text-[15.5px] font-semibold text-[#222222]">Texts a day, per person</span>
                <Select value={String(data.store.cap)} onValueChange={v => save(STORE_KEY, { ...data.store, cap: Number(v) })}>
                  <SelectTrigger className="h-10 w-[92px] rounded-full" aria-label="Texts a day, per person" data-testid="select-cap"><SelectValue /></SelectTrigger>
                  <SelectContent>{[2, 3, 4, 6, 8, 10, 15, 20].map(n => <SelectItem key={n} value={String(n)}>{n}</SelectItem>)}</SelectContent>
                </Select>
              </div>
              <p className="mt-1 text-[13px] leading-snug text-[#6a6a6a]">At most {data.store.cap} texts a day to one person. An order that stopped, or the ordering computer being offline, still gets through.</p>
            </div>
          </section>
        )}
      </div>

      <Sheet open={!!edit} onOpenChange={o => !o && setEdit(null)}>
        <SheetContent side="right" className="flex w-full flex-col gap-0 overflow-y-auto p-0 sm:max-w-md" data-testid="sheet-notify-rule">
          {k && r && said && (
            <>
              <SheetHeader className="px-6 pb-0 pt-7 text-left">
                <SheetTitle className="text-[24px] font-bold tracking-tight text-[#222222]">{k.title}</SheetTitle>
                <SheetDescription className="text-[15px] text-[#6a6a6a]">{k.desc}</SheetDescription>
              </SheetHeader>
              <div className="flex-1 px-6 pb-6">
                <Q>Who is told</Q>
                <div className="flex flex-wrap gap-2">
                  {k.who.map(w => <Chip key={w} on={r.who.includes(w)} testId={`chip-who-${w}`}
                    onClick={() => { const next = r.who.includes(w) ? r.who.filter(x => x !== w) : [...r.who, w]; if (next.length) set({ who: k.who.filter(x => next.includes(x)) as Who[] }); }}>{WHO_LABEL[w]}</Chip>)}
                  {k.personal && (["managers", "staff"] as Who[]).map(w => <Chip key={w} on={false} off>{WHO_LABEL[w]}</Chip>)}
                </div>
                <Q>How</Q>
                <div className="flex flex-wrap gap-2">
                  {k.how.map(h => <Chip key={h} on={r.how === h} onClick={() => set({ how: h })} testId={`chip-how-${h}`}>{HOW_LABEL[h]}</Chip>)}
                  {k.personal && <Chip on={false} off>{HOW_LABEL.whatsapp}</Chip>}
                </div>
                {r.how === "push" && (
                  <>
                    <Q>If nobody opens it</Q>
                    <div className="flex flex-wrap gap-2">
                      {[null, ...k.after].map(a => <Chip key={String(a)} on={r.after === a} onClick={() => set({ after: a })} testId={`chip-after-${a}`}>{afterLabel(a)}</Chip>)}
                    </div>
                  </>
                )}
                <Q>How often</Q>
                <div className="flex flex-wrap gap-2">
                  <Chip on={!r.again} onClick={() => set({ again: false })} testId="chip-once">{AGAIN_LABEL.once}</Chip>
                  {k.again && <Chip on={r.again} onClick={() => set({ again: true })} testId="chip-again">{AGAIN_LABEL.again}</Chip>}
                </div>
                {k.personal && <p className="mt-4 flex gap-2 text-[13px] leading-snug text-[#6a6a6a]"><Lock className="mt-0.5 h-4 w-4 shrink-0" />Pay, a person's own shift and timesheet go to that person only — never to a group.</p>}
                <p className="mt-5 rounded-2xl bg-[#f7f7f7] px-4 py-3 text-[14px] leading-snug text-[#222222]" data-testid="text-rule-say"><b>{said.who}</b>{said.rest}</p>
              </div>
              <div className="sticky bottom-0 space-y-2.5 bg-white px-6 pb-6 pt-2">
                <button type="button" disabled={busy} onClick={() => save(k.key, r, () => setEdit(null))} className="h-[54px] w-full rounded-full bg-[#ef4444] text-[17px] font-semibold text-white disabled:opacity-50" data-testid="button-rule-save">Save</button>
                <button type="button" disabled={busy} onClick={() => test(r.how)} className="h-[54px] w-full rounded-full bg-[#f1f1f1] text-[17px] font-semibold text-[#222222] disabled:opacity-50" data-testid="button-rule-test">Send me a test</button>
                <p className="text-center text-[12px] text-[#6a6a6a]">{r.how === "whatsapp" ? "A test is never posted to the group." : "A test goes to you only."}</p>
              </div>
            </>
          )}
        </SheetContent>
      </Sheet>
    </AdminLayout>
  );
}
