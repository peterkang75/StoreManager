// "Office use only" (owner, 2026-12-07): what the owner or a manager wrote at the interview — when the person can work,
// their experience, the pay talked about, the memo. Read-only. Shown on the staff record and, to a signed-in owner or
// manager only, on the joining form (the server leaves it out for anyone else: server/hiring.ts officeFor).
import { DAYS, SLOTS } from "@/pages/mobile/Interview";

export type Office = { desiredRate?: string | null; interviewNotes?: string | null; hasExperience?: boolean | null; experience?: string | null; availabilityDays?: unknown; availability?: string | null; availabilityCommitment?: string | null };

export function OfficeOnly({ o, note, extra }: { o: Office; /** a quiet line under the title */ note?: string; /** more label–value lines, e.g. what only the interview knows */ extra?: [string, string | null | undefined][] }) {
  const d = o.availabilityDays as Record<string, string> | null;
  const lines: [string, string | null | undefined][] = [
    ["Pay talked about", o.desiredRate], ["Memo", o.interviewNotes], ["Experience", o.hasExperience ? o.experience || "Yes" : "None"],
    ["For how long", o.availabilityCommitment], ...(extra ?? []),
  ];
  return (
    <div className="rounded-2xl bg-[#fff7e0] px-4 py-3 text-[#222222]" data-testid="card-office-only">
      <p className="text-[14px] font-semibold text-[#8a5a00]">Office use only</p>
      {note && <p className="text-[12.5px] text-[#8a5a00]/80">{note}</p>}
      {lines.filter(([, v]) => v).map(([label, v]) => (
        <div key={label} className="mt-2"><p className="text-[12.5px] text-[#8a5a00]">{label}</p><p className="whitespace-pre-wrap text-[15px]">{v}</p></div>
      ))}
      <p className="mt-2 text-[12.5px] text-[#8a5a00]">Can work</p>
      {d && DAYS.some(([k]) => (d[k] ?? "NONE") !== "NONE") ? (
        <div className="mt-1 grid max-w-md grid-cols-7 gap-1">
          {DAYS.map(([k, label]) => {
            const slot = d[k] ?? "NONE";
            return <div key={k} className={`rounded-lg py-1 text-center ${slot !== "NONE" ? "bg-[#222222] text-white" : "bg-white/70 text-[#b0b0b0]"}`}><p className="text-[11px]">{label}</p><p className="text-[13px] font-semibold">{SLOTS.find(([s]) => s === slot)?.[1]}</p></div>;
          })}
        </div>
      ) : <p className="text-[15px]">{o.availability || "Not written down"}</p>}
    </div>
  );
}
