// Staff polls, answered in the staff portal (/m/portal?dest=poll). One open poll at a time;
// shortcut: defined here, not in the database — a new poll is a code change, add a poll editor if they become regular.
export type Poll = { id: string; title: string; question: string; closesAt: string; closesLabel: string; options: { value: string; label: string }[] };

export const CURRENT_POLL: Poll = {
  id: "dinner-2026-12",
  title: "Staff dinner · Nepali food",
  question: "Which dates can you come? Tick every date that works for you.",
  closesAt: "2026-12-04T10:00:00Z", // Fri 4 Dec, 9 pm Sydney (AEDT, UTC+11)
  closesLabel: "Fri 4 Dec, 9 pm",
  options: [
    { value: "2026-12-06", label: "Sun 6 Dec" },
    { value: "2026-12-13", label: "Sun 13 Dec" },
    { value: "2026-12-20", label: "Sun 20 Dec" },
  ],
};

export const pollClosed = (p: Poll, now = new Date()) => now.getTime() >= Date.parse(p.closesAt);

/** Options with the most votes (several when tied; none before anyone votes). */
export function leaders(counts: Record<string, number>): string[] {
  const top = Math.max(0, ...Object.values(counts));
  return top === 0 ? [] : Object.keys(counts).filter(k => counts[k] === top);
}
