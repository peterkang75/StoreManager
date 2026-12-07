// Back on a phone (owner, 2026-12-07: "모든 페이지에서 스와이프로 뒤로가기 가능하게해"). The phone's own edge swipe, Android's
// back key and the header's Back button all do one thing: go one entry back in the browser's history. So every step
// a person takes inside the app has to be an entry there — a page, a tab, an inner page, an open sheet or dialog.
import { useEffect, useRef, useState } from "react";

// How deep this visit is in the browser's history, kept on each entry itself: 0 = the page the visit started on.
// (history.length never shrinks, so it cannot tell whether "back" has anywhere to go.)
const depth = () => Number(window.history.state?.crewDepth ?? 0);
let leaving = 0;                 // history.back() calls of ours the browser has not answered yet (it answers later, with a popstate)
let waiting: (() => void)[] = []; // sheets opened meanwhile: they add their entry once the browser has caught up
if (typeof window !== "undefined" && !(window.history as any).crewPatched) {
  (window.history as any).crewPatched = true;
  const push = window.history.pushState.bind(window.history), replace = window.history.replaceState.bind(window.history);
  window.history.pushState = (s: any, t: string, u?: string | URL | null) => push({ ...(s ?? {}), crewDepth: depth() + 1 }, t, u);
  window.history.replaceState = (s: any, t: string, u?: string | URL | null) => replace({ ...(s ?? {}), crewDepth: depth() }, t, u);
  window.addEventListener("popstate", () => {
    if (leaving > 0) leaving--;
    if (!leaving) waiting.splice(0).forEach(f => f());
  });
}
/** Back: the previous page if this visit has one (the phone's own edge swipe does the same), else the given parent page. */
export function goBack(parent: string) {
  if (depth() > 0) window.history.back();
  else window.location.href = parent;
}
/** Is there a page of this visit behind the current one? */
export const canGoBack = () => depth() > 0;

/**
 * Something that is only a piece of React state (an order sheet, one day, a dialog) becomes a step the phone can go
 * back from: opening it adds a history entry, Back closes it, and closing it any other way takes the entry away again.
 * Phones only (narrower than 768 px) — a computer has no swipe and keeps its history as it was.
 */
export function useBackCloses(open: boolean, close: () => void) {
  const fn = useRef(close);
  fn.current = close;
  useEffect(() => {
    if (!open || window.innerWidth >= 768) return;
    let mine = -1, gone = false;
    const enter = () => { if (gone) return; window.history.pushState(null, "", window.location.href); mine = depth(); };
    // one sheet closing as the next opens: its entry is still on its way out — adding ours now would be the one removed
    if (leaving) waiting.push(enter); else enter();
    const pop = () => { if (depth() < mine) fn.current(); };
    window.addEventListener("popstate", pop);
    return () => {
      gone = true;
      window.removeEventListener("popstate", pop);
      // closed by its own button: drop the entry — unless Back already did, or the app has moved on to another page from here
      if (mine >= 0 && depth() - leaving === mine) { leaving++; window.history.back(); }
    };
  }, [open]);
}

/** For a dialog / sheet / drawer root: the same props, with Back closing it on a phone. */
export function useBackClosable({ open, defaultOpen, onOpenChange }: { open?: boolean; defaultOpen?: boolean; onOpenChange?: (open: boolean) => void }) {
  const [own, setOwn] = useState(!!defaultOpen);
  const isOpen = open ?? own;
  const set = (v: boolean) => { setOwn(v); onOpenChange?.(v); };
  useBackCloses(isOpen, () => set(false));
  return { open: isOpen, onOpenChange: set };
}
