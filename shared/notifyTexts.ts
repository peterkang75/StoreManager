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

// ── Money and the owner's own ───────────────────────────────────────────────
const money = (n: number) => `$${n.toLocaleString("en-AU", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
/** The cash counted at a daily close is this far from what was expected before it is worth a notice (the close screen warns at the same amount). */
export const CASH_GAP = 20.005;
/** diff = expected − counted, as the daily close keeps it: positive = short. */
export const cashDifferenceText = (store: string, date: string, diff: number) => `[Cash] ${store} cash is ${money(Math.abs(diff))} ${diff > 0 ? "short" : "over"} for ${dayLabel(date)}. Open Cash to check.`;
/** "HH:MM" some minutes later, never past 11:15 pm — the look for a missing close stays inside the day it is about. */
export const laterHm = (hm: string, mins: number) => { const m = Math.min(Number(hm.slice(0, 2)) * 60 + Number(hm.slice(3, 5)) + mins, 23 * 60 + 15); return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`; };
export const closeNotDoneText = (store: string, lastEnd: string) => `[Close] ${store} daily close is not done yet. The last shift ended at ${clockLabel(lastEnd)}.`;
export type Due = { soon: number; total: number; overdue: number };
/** Unpaid invoices: due within a week, and already past their day. Null when there are none. */
export function invoicesDueText(d: Due): string | null {
  if (d.soon) return `[Invoices] ${many(d.soon, "invoice")} ${d.soon === 1 ? "is" : "are"} due this week: ${money(d.total)}.${d.overdue ? ` ${d.overdue} more ${d.overdue === 1 ? "is" : "are"} already overdue.` : ""}`;
  return d.overdue ? `[Invoices] ${many(d.overdue, "invoice")} ${d.overdue === 1 ? "is" : "are"} overdue. Open Accounts Payable to see ${d.overdue === 1 ? "it" : "them"}.` : null;
}
export const reviewInboxText = (n: number) => `[Inbox] ${many(n, "new item")} ${n === 1 ? "is" : "are"} waiting in the review inbox. Open it to sort ${n === 1 ? "it" : "them"}.`;
/** The owner's morning line for one store. close: yesterday's daily close (null = nobody was rostered); cash: yesterday's gap when it is worth a word. */
export function morningSummaryText(store: string, s: { close: "done" | "missing" | null; cash: number | null; waiting: number } & Due): string {
  const parts = [
    s.close === "done" ? "yesterday's close is done" : s.close === "missing" ? "yesterday's close is missing" : "",
    s.cash !== null && Math.abs(s.cash) > CASH_GAP ? `cash was ${money(Math.abs(s.cash))} ${s.cash > 0 ? "short" : "over"}` : "",
    s.waiting ? `${many(s.waiting, "timesheet")} waiting` : "",
    s.soon ? `${many(s.soon, "invoice")} due this week (${money(s.total)})` : "",
    s.overdue ? `${many(s.overdue, "invoice")} overdue` : "",
  ].filter(Boolean);
  return `[Summary] ${store} this morning: ${parts.length ? parts.join(" · ") : "nothing is waiting"}.`;
}
