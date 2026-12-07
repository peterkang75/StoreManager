// One header for every page on a phone (owner, 2026-12-07; mockup data/mockups/header.png): a single solid white bar —
// one back button (only when there is somewhere to go back to), title + small subtitle, the page's own round buttons,
// and the bell always last on the right. The layout (staff portal, admin, standalone phone pages) draws the bar;
// a page inside it that has its own title / back / buttons says so with <AppHeader>, which takes the bar over
// instead of stacking a second one under it.
import { createContext, useContext, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { ArrowLeft } from "lucide-react";
import { NotifyBell } from "@/components/NotifyBell";

/** The round grey button of the bar — the back button, the bell and a page's own buttons all use it. */
export const HEADER_ROUND = "flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#f2f2f2] text-[#222222] transition-transform active:scale-95 motion-reduce:transition-none";
/** The page's one primary action in the bar (add / new): the same round button, filled red. Secondary actions stay grey. */
export const HEADER_PRIMARY = "flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#ef4444] text-white transition-transform active:scale-95 motion-reduce:transition-none";
const FONT = "'Airbnb Cereal VF', Circular, -apple-system, system-ui, Roboto, 'Helvetica Neue', sans-serif";

// How deep this visit is in the browser's history, kept on each entry itself: 0 = the page the visit started on.
// The back button uses it to know whether "back" has anywhere to go (history.length never shrinks, so it cannot tell).
const depth = () => Number(window.history.state?.crewDepth ?? 0);
if (typeof window !== "undefined" && !(window.history as any).crewPatched) {
  (window.history as any).crewPatched = true;
  const push = window.history.pushState.bind(window.history), replace = window.history.replaceState.bind(window.history);
  window.history.pushState = (s: any, t: string, u?: string | URL | null) => push({ ...(s ?? {}), crewDepth: depth() + 1 }, t, u);
  window.history.replaceState = (s: any, t: string, u?: string | URL | null) => replace({ ...(s ?? {}), crewDepth: depth() }, t, u);
}
/** Back: the previous page if this visit has one (the phone's own edge swipe does the same), else the given parent page. */
export function goBack(parent: string) {
  if (depth() > 0) window.history.back();
  else window.location.href = parent;
}
/** Is there a page of this visit behind the current one? */
export const canGoBack = () => depth() > 0;

type Spec = { title: React.ReactNode; sub?: React.ReactNode; onBack?: (() => void) | null; actions?: React.ReactNode; big?: boolean };
const Slot = createContext<{ el: HTMLElement | null; claim: () => () => void; def: Spec } | null>(null);

function Inner({ title, sub, onBack, actions, big }: Spec) {
  return (
    <>
      {onBack && <button type="button" className={HEADER_ROUND} aria-label="Back" onClick={onBack} data-testid="button-header-back"><ArrowLeft className="h-5 w-5" /></button>}
      <div className="min-w-0 flex-1">
        <p className={big ? "truncate text-[24px] font-bold leading-tight tracking-[-0.4px]" : "line-clamp-2 break-words text-[17px] font-semibold leading-[1.15]"} data-testid="text-header-title">{title}</p>
        {sub ? <p className="truncate text-[12.5px] text-[#6a6a6a]" data-testid="text-header-sub">{sub}</p> : null}
      </div>
      {actions}
    </>
  );
}
// sticky even inside a layout that never scrolls it: iOS 26 only leaves the top unblurred under a fixed/sticky opaque box (see index.css)
const BAR = "sticky top-0 z-40 flex shrink-0 items-center gap-2.5 border-b border-black/[0.08] bg-white px-4 pb-2.5 text-[#222222]";
const barStyle = { paddingTop: "calc(env(safe-area-inset-top) + 12px)", minHeight: "calc(env(safe-area-inset-top) + 63px)", fontFamily: FONT } as const;

/**
 * The layout's bar. `children` is the page under it. What the layout passes is the default; a page inside that renders
 * <AppHeader> replaces it. The bell is always last (bell = false on pages a signed-out visitor fills in).
 */
export function HeaderBar({ bell = true, sticky, tools, children, ...def }: Spec & { bell?: boolean; sticky?: boolean; /** the layout's own button (the admin menu): stays whatever page is open */ tools?: React.ReactNode; children: React.ReactNode }) {
  const [el, setEl] = useState<HTMLElement | null>(null);
  const [claims, setClaims] = useState(0);
  const [ctx] = useState(() => ({ claim: () => { setClaims(n => n + 1); return () => setClaims(n => n - 1); } }));
  return (
    <Slot.Provider value={{ el, claim: ctx.claim, def }}>
      <header className={`${BAR} ${sticky ? "sticky top-0" : ""}`} style={barStyle} data-testid="app-header">
        <div ref={setEl} className="contents" />
        {claims === 0 && <Inner {...def} />}
        {tools}
        {bell && <NotifyBell className="!h-10 !w-10" />}
      </header>
      {children}
    </Slot.Provider>
  );
}

/**
 * A page's own header: takes over the layout's bar. What it leaves out (say, the back button) stays as the layout has it.
 * Outside any layout bar it draws the same bar itself (without a bell).
 */
export function AppHeader({ barOnly, ...given }: Partial<Spec> & { /** draw nothing where no layout bar exists (the desktop admin), instead of an own bar */ barOnly?: boolean }) {
  const slot = useContext(Slot);
  const claim = slot?.claim;
  useEffect(() => claim?.(), [claim]);
  const spec: Spec = { title: slot?.def.title ?? "", onBack: slot?.def.onBack, ...Object.fromEntries(Object.entries(given).filter(([, v]) => v !== undefined)) };
  if (!slot && barOnly) return null;
  if (!slot) return <header className={`${BAR} sticky top-0`} style={{ ...barStyle, paddingTop: 12, minHeight: 63 }}><Inner {...spec} /></header>;
  return slot.el ? createPortal(<Inner {...spec} />, slot.el) : null;
}
