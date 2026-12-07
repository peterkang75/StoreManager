// The bell and the inbox (owner, 2026-12-06): the app is the ledger — everything Crew told this person is listed here;
// a notification on the phone is only the knock on the door. One component for the staff portal and the admin header.
import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Bell, BellRing, Share, SquarePlus } from "lucide-react";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { phoneTarget } from "@shared/phonePages";
import { useToast } from "@/hooks/use-toast";

type Item = { id: string; kind: string; title: string; body: string; link: string | null; urgent: boolean; at: string; read: boolean };
type Inbox = { unread: number; items: Item[]; pushKey: string | null };
// off = can be turned on here; install = an iPhone that must put Crew on the Home Screen first; blocked = refused in the phone's settings
type PushState = "checking" | "on" | "off" | "install" | "blocked" | "unsupported";

const KEY = ["/api/notify"];
const SEEN = "crew_notify_seen"; // the bell carries a quiet dot until the person has opened the inbox once on this phone
const b64 = (s: string) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(s.length / 4) * 4, "=")), c => c.charCodeAt(0));
const isIos = () => /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
const onHomeScreen = () => window.matchMedia("(display-mode: standalone)").matches || (navigator as any).standalone === true;
const canPush = () => "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
const currentSub = async () => (await navigator.serviceWorker.getRegistration("/"))?.pushManager.getSubscription() ?? null;

function ago(at: string) {
  const m = Math.round((Date.now() - new Date(at).getTime()) / 60000);
  if (m < 1) return "now";
  if (m < 60) return `${m} min ago`;
  if (m < 24 * 60) return `${Math.round(m / 60)} h ago`;
  return new Date(at).toLocaleDateString("en-AU", { weekday: "short", day: "numeric", month: "short" });
}

export function NotifyBell({ className = "", style }: { className?: string; style?: React.CSSProperties }) {
  const { toast } = useToast();
  const [open, setOpen] = useState(false);
  const [push, setPush] = useState<PushState>("checking");
  const [busy, setBusy] = useState(false);
  const [seen, setSeen] = useState(() => { try { return !!localStorage.getItem(SEEN); } catch { return true; } });
  const { data } = useQuery<Inbox>({ queryKey: KEY, queryFn: async () => (await apiRequest("GET", "/api/notify")).json(), refetchInterval: 60_000 });
  const refresh = () => queryClient.invalidateQueries({ queryKey: KEY });

  // what this phone can do, and whether it is already on. A phone that is on tells the server again who is signed in on it.
  useEffect(() => {
    (async () => {
      if (isIos() && !onHomeScreen()) return setPush("install");
      if (!canPush()) return setPush("unsupported");
      if (Notification.permission === "denied") return setPush("blocked");
      const sub = Notification.permission === "granted" ? await currentSub().catch(() => null) : null;
      if (!sub) return setPush("off");
      await apiRequest("POST", "/api/notify/subscribe", sub.toJSON()).catch(() => {});
      setPush("on");
    })();
  }, []);

  // arrived from a phone notification (its link carries the notice): that counts as opened, so no text follows
  useEffect(() => {
    const n = new URLSearchParams(window.location.search).get("n");
    if (n) apiRequest("POST", "/api/notify/read", { id: n }).then(refresh).catch(() => {});
  }, []);

  const fail = (e: any) => toast({ title: "That did not work", description: e?.message, variant: "destructive" });
  // from a tap only: the phone's own question comes up now, never on page load
  const turnOn = async () => {
    if (!data?.pushKey) return fail({ message: "Notifications are not ready on the server yet. Try again in a minute." });
    setBusy(true);
    try {
      const perm = await Notification.requestPermission();
      if (perm !== "granted") return setPush(perm === "denied" ? "blocked" : "off");
      const reg = await navigator.serviceWorker.register("/sw.js");
      await navigator.serviceWorker.ready;
      const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64(data.pushKey) });
      await apiRequest("POST", "/api/notify/subscribe", sub.toJSON());
      setPush("on");
      toast({ title: "Notifications are on for this phone" });
    } catch (e) { fail(e); } finally { setBusy(false); }
  };
  const turnOff = async () => {
    setBusy(true);
    try {
      const sub = await currentSub();
      if (sub) { await apiRequest("POST", "/api/notify/unsubscribe", { endpoint: sub.endpoint }); await sub.unsubscribe(); }
      setPush("off");
    } catch (e) { fail(e); } finally { setBusy(false); }
  };
  const test = async () => {
    setBusy(true);
    try {
      const sub = await currentSub();
      const r = await (await apiRequest("POST", "/api/notify/test", { endpoint: sub?.endpoint ?? "" })).json();
      if (r.ok) toast({ title: "Sent", description: "It should appear on this phone in a moment." });
      else { fail({ message: r.error }); if (!sub) setPush("off"); }
    } catch (e) { fail(e); } finally { setBusy(false); }
  };
  const openItem = async (n: Item) => {
    if (!n.read) await apiRequest("POST", "/api/notify/read", { id: n.id }).catch(() => {});
    const link = n.link && n.link.startsWith("/") && !n.link.startsWith("//") ? n.link : null; // only ever a page of this app
    const to = link && window.innerWidth < 768 ? phoneTarget(link) : link; // a phone does not leave for a page made for a computer: the notice is just marked read
    if (to) window.location.href = to;
    else refresh();
  };
  const readAll = async () => { await apiRequest("POST", "/api/notify/read", {}).catch(() => {}); refresh(); };

  const unread = data?.unread ?? 0;
  const nudge = !seen && (push === "off" || push === "install");
  const quiet = "h-9 rounded-full bg-[#f2f2f2] px-4 text-[13px] font-semibold text-[#222222] disabled:opacity-50";
  return (
    <>
      <button type="button" aria-label={unread ? `Notifications, ${unread} unread` : "Notifications"} data-testid="button-notify-bell"
        onClick={() => { setOpen(true); setSeen(true); try { localStorage.setItem(SEEN, "1"); } catch {} }}
        className={`relative flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#f2f2f2] text-[#222222] ${className}`} style={style}>
        <Bell className="h-[18px] w-[18px]" />
        {unread > 0 ? <span className="absolute right-0 top-0 flex h-4 min-w-4 items-center justify-center rounded-full bg-[#ef4444] px-1 text-[10px] font-bold leading-none text-white ring-2 ring-[#f2f2f2]" /* inside the button's own corner: a badge hanging outside it was cut by the top-edge strip (index.css) */ data-testid="text-notify-unread">{unread > 99 ? "99+" : unread}</span>
          : nudge ? <span className="absolute right-0.5 top-0.5 h-2 w-2 rounded-full bg-[#ef4444]" /> : null}
      </button>
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent side="right" className="flex w-full flex-col gap-0 overflow-y-auto p-0 sm:max-w-sm" data-testid="sheet-notify">
          <SheetHeader className="px-5 pb-3 pt-5 text-left">
            <SheetTitle className="text-[20px] font-bold tracking-tight text-[#222222]">Notifications</SheetTitle>
            <SheetDescription className="text-[13px] text-[#6a6a6a]">Everything Crew has told you is kept here.</SheetDescription>
          </SheetHeader>

          <div className="px-5 pb-4">
            {push === "off" && (
              <div className="rounded-2xl bg-[#f7f7f7] p-4" data-testid="card-notify-optin">
                <p className="flex items-center gap-2 text-[15px] font-semibold text-[#222222]"><BellRing className="h-4 w-4" />Turn on notifications on this phone</p>
                <p className="mt-1.5 text-[13px] leading-snug text-[#6a6a6a]">Crew will ring and show a banner when an order needs you — a basket to check, an order that did not go through. You can turn it off here any time.</p>
                <button type="button" disabled={busy} onClick={turnOn} className="mt-3 h-11 w-full rounded-full bg-[#222222] text-[14px] font-semibold text-white disabled:opacity-50" data-testid="button-notify-on">Turn on</button>
              </div>
            )}
            {push === "install" && (
              <div className="rounded-2xl bg-[#f7f7f7] p-4" data-testid="card-notify-iphone">
                <p className="flex items-center gap-2 text-[15px] font-semibold text-[#222222]"><BellRing className="h-4 w-4" />Get notifications on this iPhone</p>
                <p className="mt-1.5 text-[13px] leading-snug text-[#6a6a6a]">An iPhone only allows this for an app on the Home Screen. Two steps:</p>
                <ol className="mt-3 space-y-2.5 text-[14px] leading-snug text-[#222222]">
                  <li className="flex gap-2.5"><span className="font-bold">1</span><span>In Safari, tap <Share className="inline h-4 w-4 align-[-3px]" /> <b>Share</b>, then <SquarePlus className="inline h-4 w-4 align-[-3px]" /> <b>Add to Home Screen</b>.</span></li>
                  <li className="flex gap-2.5"><span className="font-bold">2</span><span>Open <b>Crew</b> from the new icon, tap the bell and turn on notifications.</span></li>
                </ol>
                <p className="mt-3 text-[12px] text-[#6a6a6a]">Needs iOS 16.4 or later.</p>
              </div>
            )}
            {push === "blocked" && <p className="rounded-2xl bg-[#f7f7f7] p-4 text-[13px] leading-snug text-[#6a6a6a]" data-testid="text-notify-blocked">Notifications are blocked for Crew on this phone. Allow them in the phone's settings for this site or app, then open this again.</p>}
            {push === "unsupported" && <p className="rounded-2xl bg-[#f7f7f7] p-4 text-[13px] leading-snug text-[#6a6a6a]" data-testid="text-notify-unsupported">This browser cannot show notifications. Use Chrome on Android, or an iPhone with iOS 16.4 or later.</p>}
            {push === "on" && (
              <div className="flex flex-wrap items-center gap-2" data-testid="row-notify-on">
                <p className="mr-auto flex items-center gap-2 text-[13px] font-semibold text-[#222222]"><BellRing className="h-4 w-4" />On for this phone</p>
                <button type="button" disabled={busy} onClick={test} className={quiet} data-testid="button-notify-test">Send me a test</button>
                <button type="button" disabled={busy} onClick={turnOff} className="h-9 px-2 text-[13px] font-semibold text-[#6a6a6a] underline-offset-2 hover:underline disabled:opacity-50" data-testid="button-notify-off">Turn off</button>
              </div>
            )}
          </div>

          <div className="flex items-center justify-between border-t border-black/[0.08] px-5 py-2.5">
            <p className="text-[13px] font-semibold text-[#6a6a6a]">{unread ? `${unread} unread` : "All read"}</p>
            {unread > 0 && <button type="button" onClick={readAll} className="text-[13px] font-semibold text-[#222222] underline-offset-2 hover:underline" data-testid="button-notify-read-all">Mark all read</button>}
          </div>
          <div className="divide-y divide-black/[0.06] border-t border-black/[0.06]">
            {(data?.items ?? []).map(n => (
              <button key={n.id} type="button" onClick={() => openItem(n)} className="flex w-full items-start gap-3 px-5 py-3 text-left" data-testid={`row-notify-${n.id}`}>
                <span className={`mt-[7px] h-2 w-2 shrink-0 rounded-full ${n.read ? "bg-transparent" : "bg-[#ef4444]"}`} />
                <span className="min-w-0 flex-1">
                  <span className={`block text-[14px] leading-snug text-[#222222] ${n.read ? "" : "font-semibold"}`}>{n.title}</span>
                  {n.body && <span className="mt-0.5 line-clamp-2 block text-[13px] leading-snug text-[#6a6a6a]">{n.body}</span>}
                  <span className="mt-0.5 block text-[12px] text-[#929292]">{ago(n.at)}</span>
                </span>
              </button>
            ))}
            {data && data.items.length === 0 && <p className="px-5 py-8 text-center text-[13px] text-[#6a6a6a]" data-testid="text-notify-empty">Nothing yet. Order reminders and results will show here.</p>}
          </div>
        </SheetContent>
      </Sheet>
    </>
  );
}
