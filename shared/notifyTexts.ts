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

// ── Timesheets and notices ──────────────────────────────────────────────────
const many = (n: number, one: string, more = `${one}s`) => `${n} ${n === 1 ? one : more}`;
const clip = (s: string, n: number) => { const t = s.replace(/\s+/g, " ").trim(); return t.length > n ? `${t.slice(0, n - 1).trimEnd()}…` : t; };
export const timesheetsWaitingText = (n: number, oldest: string) => `[Timesheets] ${many(n, "timesheet")} ${n === 1 ? "is" : "are"} waiting for approval. The oldest is from ${dayLabel(oldest)}.`;
/** A manager changed the hours of a person's timesheet (now = the new hours) or took it out (now = null). Null when the hours are the same. */
export function timesheetChangedText(date: string, was: Span, now: Span | null, reason?: string | null): string | null {
  const head = `[Timesheets] Your timesheet for ${dayLabel(date)}`;
  if (!now) return `${head} was removed by your manager. Ask them if that is not right.`;
  if (was.start === now.start && was.end === now.end) return null;
  return `${head} was changed: now ${span(now)} (was ${span(was)}).${reason?.trim() ? ` Reason: ${clip(reason, 80)}` : ""}`;
}
export const noticeNewText = (title: string) => `[Notice] New notice: ${clip(title, 120)}`;
