// Staff polls, answered in the staff portal (/m/portal?dest=poll). One open poll at a time;
// shortcut: defined here, not in the database — a new poll is a code change, add a poll editor if they become regular.
export type Poll = { id: string; title: string; question: string; options: { value: string; label: string }[] };

export const CURRENT_POLL: Poll = {
  id: "dinner-2026-12",
  title: "Staff dinner",
  question: "Which dates can you come? Tick every date that works for you.",
  options: [
    { value: "2026-12-06", label: "Sun 6 Dec" },
    { value: "2026-12-13", label: "Sun 13 Dec" },
    { value: "2026-12-20", label: "Sun 20 Dec" },
  ],
};

/** Options with the most votes (several when tied; none before anyone votes). */
export function leaders(counts: Record<string, number>): string[] {
  const top = Math.max(0, ...Object.values(counts));
  return top === 0 ? [] : Object.keys(counts).filter(k => counts[k] === top);
}
