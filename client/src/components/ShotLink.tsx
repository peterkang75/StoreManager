// A file kept by the app (an order's cart and confirmation captures, a staff document) opens over the page, never
// as a bare file: the installed phone app has no address bar and no back button, so a file opened as a link had no
// way out (owner, 2026-12-08: "오더 confirmation 이미지를 본후에 닫기가 없어"). Back closes it too — ui/dialog does that.
// Who may see a file is the server's answer alone (uploadGuard): a refused file shows "can't open", still closable.
import { useEffect, useState, type ReactNode } from "react";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { Download, FileX, X } from "lucide-react";
import { Dialog, DialogOverlay, DialogPortal } from "@/components/ui/dialog";

export const isPdf = (url: string) => /\.pdf($|\?)/i.test(url);
/** Kept somewhere else (old Jotform / Amazon / Google addresses): the phone opens those in its own browser sheet, which has "Done". */
export const isOutside = (url: string) => { try { const u = new URL(url, window.location.href); return /^https?:$/.test(u.protocol) && u.origin !== window.location.origin; } catch { return false; } };
const ROUND = "fixed flex h-11 w-11 items-center justify-center rounded-full bg-white text-[#222222] shadow-[0_0_0_1px_rgba(0,0,0,0.08)]";
const TOP = { top: "calc(env(safe-area-inset-top) + 12px)" };

export function ShotLink({ href, label, className, children, "data-testid": testId }: { href: string; label: string; className?: string; children: ReactNode; "data-testid"?: string }) {
  const [open, setOpen] = useState(false);
  const [big, setBig] = useState(false); // a capture of a whole web page is too small to read at phone width: a tap shows it full size
  const [bad, setBad] = useState(false);
  const pdf = isPdf(href);
  // a picture tells us itself when it cannot load; a framed PDF would show the server's raw refusal, so ask first
  useEffect(() => { if (open && pdf) fetch(href).then(r => { r.body?.cancel(); setBad(!r.ok); }, () => setBad(true)); }, [open, pdf, href]);
  if (isOutside(href)) return <a href={href} target="_blank" rel="noreferrer" className={className} aria-label={label} data-testid={testId}>{children}</a>;
  return (
    <>
      <button type="button" className={className} aria-label={label} onClick={() => { setBig(false); setBad(false); setOpen(true); }} data-testid={testId}>{children}</button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogPortal>
          <DialogOverlay className="bg-black/90" />
          <DialogPrimitive.Content className="fixed inset-0 z-50 overflow-auto outline-none" aria-describedby={undefined} onClick={e => e.target === e.currentTarget && setOpen(false)} data-testid="shot-viewer">
            <DialogPrimitive.Title className="sr-only">{label}</DialogPrimitive.Title>
            <div style={{ paddingTop: "calc(env(safe-area-inset-top) + 64px)", paddingBottom: "calc(env(safe-area-inset-bottom) + 16px)" }} onClick={e => e.target === e.currentTarget && setOpen(false)}>
              {bad ? <p className="mx-auto mt-24 flex w-fit items-center gap-2 text-[15px] font-semibold text-white" data-testid="text-shot-bad"><FileX className="h-5 w-5" strokeWidth={1.8} />Can't open this file</p>
                // shortcut: the phone's own PDF frame (an iPhone may show page one only) — Download is the way to the rest; move to a real PDF reader if long documents matter
                : pdf ? <iframe src={href} title={label} className="mx-auto block w-full max-w-3xl bg-white" style={{ height: "calc(100dvh - env(safe-area-inset-top) - env(safe-area-inset-bottom) - 80px)" }} />
                : <img src={href} alt={label} onError={() => setBad(true)} onClick={() => setBig(!big)} className={big ? "max-w-none cursor-zoom-out" : "mx-auto w-full max-w-3xl cursor-zoom-in"} />}
            </div>
            {pdf && !bad && <a href={href} download aria-label="Download" className={`${ROUND} left-4`} style={TOP} data-testid="link-shot-download"><Download className="h-5 w-5" /></a>}
            <DialogPrimitive.Close aria-label="Close" className={`${ROUND} right-4`} style={TOP} data-testid="button-shot-close"><X className="h-5 w-5" /></DialogPrimitive.Close>
          </DialogPrimitive.Content>
        </DialogPortal>
      </Dialog>
    </>
  );
}
