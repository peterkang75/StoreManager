// Notifications, stages 3–6: what each notice says — no database in here (shared/notifyTexts.check.ts tries them offline).
// One sentence a text message could carry; the inbox entry is made from it (shared/notify.ts noticeOf: first clause = title).
import { clockLabel, dayShift } from "./orderQty";
import { dayLabel } from "./orderText";

export type Span = { start: string; end: string };
const span = (s: Span) => `${clockLabel(s.start)} – ${clockLabel(s.end)}`;
/** The Monday of a day's week ("YYYY-MM-DD") — how a roster week is named. */
export const mondayOf = (day: string) => dayShift(day, -((new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7));

export const rosterOutText = (weekStart: string) => `[Roster] Roster for the week of ${dayLabel(weekStart)} is out. Open the app to see your shifts.`;
/** A shift on a published roster: added (was = null), removed (now = null) or moved. Null when nothing a person would notice changed. */
export function shiftChangedText(store: string, date: string, was: Span | null, now: Span | null): string | null {
  const head = `[Roster] Your ${store} shift on ${dayLabel(date)}`;
  if (!was && !now) return null;
  if (!was) return `${head} was added: ${span(now!)}.`;
  if (!now) return `${head} was removed. Check your roster.`;
  return was.start === now.start && was.end === now.end ? null : `${head} changed: now ${span(now)} (was ${span(was)}).`;
}
export const shiftTomorrowText = (shifts: Array<Span & { store: string }>) => `[Roster] You work tomorrow: ${shifts.map(s => `${s.store}, ${span(s)}`).join(" and ")}.`;
