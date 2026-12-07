// Temporary (2026-12-07): lets the owner compare, on his own iPhone, the fixes for iOS 26 blurring the top bar of the
// installed Home Screen app (see index.css). No real iPhone was at hand when this was written. Remove once one is chosen.
import { MobileLayout } from "@/components/layouts/MobileLayout";

const KEY = "crew_hdr";
const CHOICES = [
  { v: "a", name: "A", say: "A solid strip on the very top edge. The bar stays where it is." },
  { v: "b", name: "B", say: "The same strip, and the bar's buttons sit lower, below where the phone blurs." },
  { v: "0", name: "Off", say: "No strip. How it was before." },
];

export function HeaderTest() {
  const now = localStorage.getItem(KEY) || "a";
  const pick = (v: string) => { localStorage.setItem(KEY, v); window.location.reload(); };
  return (
    <MobileLayout title="Top bar test" backUrl="/m/portal">
      <p className="mb-4 text-[14.5px] leading-snug text-[#555555]">
        Pick one, then look at the bar above: are the back button, the title and the bell sharp? The choice stays on this phone only.
      </p>
      <div className="flex flex-col gap-2.5">
        {CHOICES.map(c => (
          <button key={c.v} type="button" onClick={() => pick(c.v)} data-testid={`button-hdr-${c.v}`}
            className={`rounded-2xl px-4 py-3.5 text-left ${now === c.v ? "bg-[#222222] text-white" : "bg-[#f2f2f2] text-[#222222]"}`}>
            <span className="block text-[17px] font-semibold">{c.name}{now === c.v ? " · on now" : ""}</span>
            <span className={`block text-[13.5px] ${now === c.v ? "text-white/80" : "text-[#6a6a6a]"}`}>{c.say}</span>
          </button>
        ))}
      </div>
      {/* something to scroll, so the bar can be checked with content passing under it */}
      <div className="mt-6 flex flex-col gap-2">
        {Array.from({ length: 24 }, (_, i) => <div key={i} className="rounded-xl bg-[#f7f7f7] px-4 py-3 text-[14px] text-[#6a6a6a]">Scroll line {i + 1}</div>)}
      </div>
    </MobileLayout>
  );
}
