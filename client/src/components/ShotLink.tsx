// A picture kept by the app (the cart and confirmation captures of an order) opens over the page, never as a bare
// file: the installed phone app has no address bar and no back button, so a picture opened as a link had no way out
// (owner, 2026-12-08: "오더 confirmation 이미지를 본후에 닫기가 없어"). Back closes it too — ui/dialog does that.
import { useState, type ReactNode } from "react";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { X } from "lucide-react";
import { Dialog, DialogOverlay, DialogPortal } from "@/components/ui/dialog";

export function ShotLink({ href, label, className, children, "data-testid": testId }: { href: string; label: string; className?: string; children: ReactNode; "data-testid"?: string }) {
  const [open, setOpen] = useState(false);
  const [big, setBig] = useState(false); // a capture of a whole web page is too small to read at phone width: a tap shows it full size
  return (
    <>
      <button type="button" className={className} aria-label={label} onClick={() => { setBig(false); setOpen(true); }} data-testid={testId}>{children}</button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogPortal>
          <DialogOverlay className="bg-black/90" />
          <DialogPrimitive.Content className="fixed inset-0 z-50 overflow-auto outline-none" aria-describedby={undefined} onClick={e => e.target === e.currentTarget && setOpen(false)} data-testid="shot-viewer">
            <DialogPrimitive.Title className="sr-only">{label}</DialogPrimitive.Title>
            <img src={href} alt={label} onClick={() => setBig(!big)} className={big ? "max-w-none cursor-zoom-out" : "mx-auto w-full max-w-3xl cursor-zoom-in"}
              style={{ paddingTop: "calc(env(safe-area-inset-top) + 64px)", paddingBottom: "calc(env(safe-area-inset-bottom) + 16px)" }} />
            <DialogPrimitive.Close aria-label="Close" className="fixed right-4 flex h-11 w-11 items-center justify-center rounded-full bg-white text-[#222222] shadow-[0_0_0_1px_rgba(0,0,0,0.08)]"
              style={{ top: "calc(env(safe-area-inset-top) + 12px)" }} data-testid="button-shot-close"><X className="h-5 w-5" /></DialogPrimitive.Close>
          </DialogPrimitive.Content>
        </DialogPortal>
      </Dialog>
    </>
  );
}
