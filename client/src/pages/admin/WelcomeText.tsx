// Settings → Welcome text (owner, 2026-12-07; mockup data/mockups/hire-flow.png phone 2): the text a new starter gets when
// hired. The owner writes the welcome and says who questions go to; the form link and the closing line are added by the
// server and cannot be edited away (shared/hireText.ts). "Text it to me" goes to the signed-in owner's own mobile only.
import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { AdminLayout } from "@/components/layouts/AdminLayout";
import { AreaBox, TextBox } from "@/components/BoxField";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { INSERTS, MAX_MESSAGE, hireText, smsParts, welcomeOk, type Welcome } from "@shared/hireText";

const EXAMPLE_LINK = "https://crew.example/m/onboarding/a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6"; // as long as a real link, so the count of texts is right

export function AdminWelcomeText() {
  const { toast } = useToast();
  const { data: all = [] } = useQuery<Array<{ id: string; name: string; active?: boolean }>>({ queryKey: ["/api/stores"] });
  const stores = ["Sushi", "Sandwich"].map(n => all.find(s => s.active && s.name === n)).filter((s): s is { id: string; name: string } => !!s);
  const [picked, setPicked] = useState("");
  const storeId = picked || stores[0]?.id || "";
  const key = [`/api/hiring/welcome/${storeId}`];
  const { data } = useQuery<{ welcome: Welcome; store: string }>({ queryKey: key, enabled: !!storeId });
  const [w, setW] = useState<Welcome | null>(null);
  const [busy, setBusy] = useState(false);
  const area = useRef<HTMLTextAreaElement>(null);
  useEffect(() => { setW(data?.welcome ?? null); }, [data]);

  const ok: boolean = welcomeOk(w), changed = !!w && !!data && JSON.stringify(w) !== JSON.stringify(data.welcome);
  const text = w && data ? hireText(w, { firstName: "Yuki", store: data.store, link: EXAMPLE_LINK }) : "";
  const parts = text ? smsParts(text) : 0;
  const insert = (word: string) => {
    if (!w) return;
    const at = area.current?.selectionStart ?? w.message.length;
    setW({ ...w, message: (w.message.slice(0, at) + word + w.message.slice(at)).slice(0, MAX_MESSAGE) });
  };
  const call = async (method: "PUT" | "POST", url: string, done: string) => {
    setBusy(true);
    try { await apiRequest(method, url, w); if (method === "PUT") await queryClient.invalidateQueries({ queryKey: key }); toast({ title: done }); }
    catch (e: any) { toast({ title: "That did not work", description: String(e?.message ?? "").replace(/^\d+: /, "").replace(/^\{"error":"(.*)"\}$/, "$1"), variant: "destructive" }); }
    finally { setBusy(false); }
  };
  const chip = (on: boolean) => `h-10 rounded-full border-[1.5px] px-4 text-[14.5px] font-semibold ${on ? "border-[#222222] bg-[#222222] text-white" : "border-[#dddddd] bg-white text-[#222222]"}`;
  const note = "mt-2 text-[13px] leading-snug text-[#6a6a6a]";

  return (
    <AdminLayout title="Welcome text">
      <div className="mx-auto w-full max-w-xl px-2 pb-6 pt-1 md:px-5 md:pt-6" data-testid="page-welcome-text">
        <h1 className="text-[26px] font-bold tracking-tight text-[#222222] max-md:hidden">Welcome text</h1>
        <p className="text-[15px] text-[#6a6a6a]">Sent when someone is hired</p>
        {stores.length > 1 && <div className="mt-3 flex flex-wrap gap-2">{stores.map(s => <button key={s.id} type="button" aria-pressed={s.id === storeId} onClick={() => setPicked(s.id)} className={chip(s.id === storeId)} data-testid={`chip-store-${s.id}`}>{s.name}</button>)}</div>}

        {w && data && (
          <>
            <AreaBox className="mt-5" label="Message" rows={4} maxLength={MAX_MESSAGE} need={!w.message.trim()} value={w.message} onChange={e => setW({ ...w, message: e.target.value })} inputRef={area} testId="input-welcome-message" />
            <div className="mt-2 flex flex-wrap items-center gap-2">
              {INSERTS.map(word => <button key={word} type="button" onClick={() => insert(word)} className="h-9 rounded-full border-[1.5px] border-[#dddddd] bg-white px-3.5 text-[13.5px] font-semibold text-[#222222]" data-testid={`chip-insert-${word.replace(/\W/g, "")}`}>+ {word.slice(1, -1)}</button>)}
              <span className="ml-auto text-[12.5px] text-[#6a6a6a]">{w.message.length} / {MAX_MESSAGE}</span>
            </div>
            <p className={note}>Added for you when the form is sent: the link and how long it stays open.</p>

            <p className="mb-2 mt-6 text-[13px] text-[#6a6a6a]">Questions go to</p>
            <div className="grid grid-cols-2 gap-2">
              <TextBox label="Name" maxLength={40} value={w.askName} onChange={e => setW({ ...w, askName: e.target.value })} testId="input-welcome-name" />
              <TextBox label="Mobile" type="tel" inputMode="tel" need={!ok && !!w.message.trim()} value={w.askMobile} onChange={e => setW({ ...w, askMobile: e.target.value })} testId="input-welcome-mobile" />
            </div>
            <p className={note}>Always added at the end: "This number can't receive replies. Any questions, message {w.askName.trim() || "…"} on {w.askMobile.trim() || "…"}."</p>

            <p className="mb-2 mt-6 text-[13px] text-[#6a6a6a]">How it reads</p>
            <p className="whitespace-pre-wrap break-words rounded-2xl bg-white px-4 py-3 text-[14.5px] leading-snug text-[#222222] shadow-[0_0_0_1px_rgba(0,0,0,0.08)]" data-testid="text-welcome-preview">{text}</p>
            <p className={note} data-testid="text-welcome-parts">With the form link this is {parts} text message{parts === 1 ? "" : "s"}{parts > 1 ? " joined into one on their phone" : ""}. The name and store here are examples.</p>
            {!ok && <p className="mt-2 text-[13px] text-[#c13515]">{w.message.trim() ? "The mobile has to be an Australian mobile, like 0412 345 678." : "The message cannot be empty."}</p>}

            <div className="mt-5 flex gap-2.5">
              <button type="button" disabled={busy || !ok} onClick={() => call("POST", `${key[0]}/test`, "Sent to your own mobile")} className="h-[54px] flex-1 rounded-full bg-[#f1f1f1] text-[16.5px] font-semibold text-[#222222] disabled:opacity-40" data-testid="button-welcome-test">Text it to me</button>
              <button type="button" disabled={busy || !ok || !changed} onClick={() => call("PUT", key[0], "Saved")} className="h-[54px] flex-1 rounded-full bg-[#ef4444] text-[16.5px] font-semibold text-white disabled:opacity-40" data-testid="button-welcome-save">Save</button>
            </div>
            <p className="mt-2 text-center text-[12px] text-[#6a6a6a]">A test goes to you only, as it is written here, saved or not.</p>
          </>
        )}
      </div>
    </AdminLayout>
  );
}
