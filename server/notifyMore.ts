// Notifications, the situations beyond ordering (owner, 2026-12-06: "all the remaining stages"). Each one only reads
// what the rest of the app already keeps and tells people through notify() — the store's rule decides who, how and
// whether at all. Told once: a claim row (notify_claims), so a restart or a second press neither skips nor doubles.
// Nothing here looks back: an event is told when it happens, a daily look tells about today.
import { sql } from "drizzle-orm";
import { db } from "./db";
import { notify } from "./notify";
import { dueAt, sydney } from "@shared/orderAuto";
import { dayShift } from "@shared/orderQty";
import { mondayOf, noticeNewText, rosterOutText, shiftChangedText, shiftTomorrowText, timesheetChangedText, timesheetsWaitingText, type Span } from "@shared/notifyTexts";

const rows = async (q: any) => ((await db.execute(q)) as any).rows as any[];
const today = () => sydney(new Date()).day;
const claim = async (key: string) => (await rows(sql`INSERT INTO notify_claims (key) VALUES (${key}) ON CONFLICT DO NOTHING RETURNING 1`)).length > 0;
/** A notice must never break the action that caused it. */
const quietly = (what: string, work: () => Promise<unknown>) => work().catch(e => console.error(`[notify] ${what}:`, e?.message ?? e));
const storeName = async (id: string) => ((await rows(sql`SELECT name FROM stores WHERE id = ${id}`))[0]?.name as string | undefined) ?? "store";
const published = async (storeId: string, day: string) => (await rows(sql`SELECT 1 FROM roster_publications WHERE store_id = ${storeId} AND week_start = ${mondayOf(day)} LIMIT 1`)).length > 0;
const roster = (role: string) => (role === "ADMIN" ? "/admin/rosters" : "/m/portal?dest=schedule");

// ── Roster ──────────────────────────────────────────────────────────────────
/** A week's roster was just published: the people rostered that week, once per store and week (unpublish + publish again is not news). */
export const rosterPublished = (storeId: string, weekStart: string) => quietly("roster out", async () => {
  if (dayShift(weekStart, 6) < today()) return; // a past week
  const only = (await rows(sql`SELECT DISTINCT employee_id FROM rosters WHERE store_id = ${storeId} AND date BETWEEN ${weekStart} AND ${dayShift(weekStart, 6)}`)).map(r => r.employee_id as string);
  if (!only.length || !(await claim(`roster_out:${storeId}:${weekStart}`))) return;
  await notify(storeId, "roster_out", { text: rosterOutText(weekStart), ref: `${storeId}:${weekStart}`, only, link: roster });
});
/**
 * One shift was saved or removed: that person, if the week is already published, the day is not past and somebody else did it.
 * shortcut: the two bulk tools (Generate shifts, Copy week) do not tell — they fill a week before it is published; hook them here if they are ever used on a published one.
 */
export const shiftChanged = (storeId: string, employeeId: string, date: string, was: Span | null, now: Span | null, by?: string) => quietly("shift changed", async () => {
  if (date < today() || by === employeeId || !(await published(storeId, date))) return;
  const text = shiftChangedText(await storeName(storeId), date, was, now);
  if (text) await notify(storeId, "shift_changed", { text, ref: `${employeeId}:${date}`, person: employeeId, link: roster });
});
/** 6 pm: each person who works tomorrow on a published roster — one notice, also for two shifts. */
async function shiftsTomorrow(now: Date) {
  if (!dueAt(now, "18:00", null)) return;
  const day = dayShift(sydney(now).day, 1), by = new Map<string, Array<Span & { store: string; storeId: string }>>();
  for (const r of await rows(sql`SELECT r.employee_id, r.store_id, s.name, r.start_time, r.end_time FROM rosters r JOIN stores s ON s.id = r.store_id JOIN employees e ON e.id = r.employee_id AND e.status = 'ACTIVE'
      WHERE r.date = ${day} AND EXISTS (SELECT 1 FROM roster_publications p WHERE p.store_id = r.store_id AND p.week_start = ${mondayOf(day)}) ORDER BY r.start_time`))
    by.set(r.employee_id, [...(by.get(r.employee_id) ?? []), { store: r.name, storeId: r.store_id, start: r.start_time, end: r.end_time }]);
  for (const [person, shifts] of Array.from(by))
    if (await claim(`shift_tomorrow:${person}:${day}`)) await notify(shifts[0].storeId, "shift_tomorrow", { text: shiftTomorrowText(shifts), ref: `${person}:${day}`, person, link: roster });
}

// ── Timesheets and notices ──────────────────────────────────────────────────
const approvals = (role: string) => (role === "ADMIN" ? "/admin/approvals" : "/m/portal?dest=manage");
/** A manager changed the hours of somebody's timesheet (now) or took it out (null): that person only. Old ones (over 5 weeks) are bookkeeping, not news. */
export const timesheetChanged = (sheet: { storeId: string; employeeId: string; date: string; actualStartTime: string; actualEndTime: string }, now: Span | null, reason?: string | null, by?: string) =>
  quietly("timesheet changed", async () => {
    if (by === sheet.employeeId || sheet.date < dayShift(today(), -35)) return;
    const text = timesheetChangedText(sheet.date, { start: sheet.actualStartTime, end: sheet.actualEndTime }, now, reason);
    if (text) await notify(sheet.storeId, "timesheet_changed", { text, ref: `${sheet.employeeId}:${sheet.date}`, person: sheet.employeeId, link: () => "/m/portal?dest=timesheets" });
  });
/** 9 am: a store whose timesheets of the last 30 days still wait for approval — one line with the count. Older leftovers are not counted. */
async function timesheetsWaiting(now: Date) {
  if (!dueAt(now, "09:00", null)) return;
  const day = sydney(now).day;
  for (const r of await rows(sql`SELECT store_id, count(*)::int AS n, min(date) AS oldest FROM shift_timesheets WHERE status = 'PENDING' AND date BETWEEN ${dayShift(day, -30)} AND ${day} GROUP BY store_id`))
    if (await claim(`timesheets_waiting:${r.store_id}:${day}`)) await notify(r.store_id, "timesheets_waiting", { text: timesheetsWaitingText(r.n, r.oldest), ref: `${r.store_id}:${day}`, link: approvals });
}
/** A notice was posted: the staff of its store — or of every store, each person once. Not the person who wrote it. */
export const noticeNew = (title: string, storeId: string | null, by?: string) => quietly("new notice", async () => {
  const told = new Set<string>(by ? [by] : []);
  const stores = storeId ? [storeId] : (await rows(sql`SELECT id FROM stores WHERE active ORDER BY name`)).map(r => r.id as string);
  for (const s of stores) await notify(s, "notice_new", { text: noticeNewText(title), told, link: role => (role === "ADMIN" ? "/admin/notices" : "/m/portal") });
});

/** Every minute: the daily looks. Each is due for three hours after its time and claims its day, so it runs once. */
export async function notifyTick(now = new Date()) {
  for (const look of [shiftsTomorrow, timesheetsWaiting]) await quietly(look.name, () => look(now));
}
