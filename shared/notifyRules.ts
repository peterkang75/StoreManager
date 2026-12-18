// Notifications, stage 2 (owner, 2026-12-06): the situations are fixed in code; per store the owner chooses who is told,
// how, what happens if nobody opens it, and how often. No database in here — the server reads a rule and obeys it,
// the settings page shows the same choices, and shared/notifyRules.check.ts tries them offline.

export type Who = "senders" | "owner" | "managers" | "staff" | "person";
export type How = "app" | "push" | "sms" | "whatsapp";
/**
 * after — only with how = "push": minutes until a text goes to anyone who has not opened it; 0 = a text at once as well;
 * negative = that many minutes before the supplier's cut-off, if it is still not sorted; null = leave it.
 */
export type Rule = { on: boolean; who: Who[]; how: How; after: number | null; again: boolean };
export type Kind = {
  key: string; group: string; title: string; desc: string;
  /** built and obeyed today; the others are listed greyed */ live: boolean;
  /** about one person's own pay / shift / timesheet: that person only, never a group — closed here, not by the page */ personal?: boolean;
  /** breaks through the daily text cap */ urgent?: boolean;
  /** routine news: a person with no phone notifications on is NOT texted instead — a text goes only where the rule says "text" */ noText?: boolean;
  /** why a greyed line is still greyed */ why?: string;
  who: Who[]; how: How[]; after: number[]; again: boolean; def: Rule;
  /** how often it happens, for the one-line summary of a group message */ every?: string;
  /** the summary line of a situation not built yet */ soon?: string;
};
export type StoreRule = { quietFrom: number; quietTo: number; cap: number };
export const STORE_DEF: StoreRule = { quietFrom: 22, quietTo: 7, cap: 6 };
export const STORE_KEY = "_store";

const EVERYONE: Who[] = ["senders", "owner", "managers", "staff"], ANY: How[] = ["app", "push", "sms", "whatsapp"];
const soon = (key: string, group: string, title: string, line: string, why: string, personal = false): Kind => ({
  key, group, title, desc: "", live: false, personal, soon: line, why, who: personal ? ["person"] : ["owner", "managers", "staff"], how: personal ? ["app", "push", "sms"] : ANY,
  after: [1440], again: false, def: { on: false, who: personal ? ["person"] : ["owner"], how: "push", after: null, again: false },
});
const OFFICE: Who[] = ["owner", "managers"], QUIET: How[] = ["app", "push", "sms"];
/** A situation that is built: who may be chosen, the approved default (on, a phone notification, once). */
const live = (key: string, group: string, title: string, desc: string, who: Who[], defWho: Who[], extra: Partial<Kind> = {}): Kind => ({
  key, group, title, desc, live: true, who, how: who.includes("staff") ? ANY : QUIET, after: [15, 60], again: false,
  def: { on: true, who: defWho, how: "push", after: null, again: false }, ...extra,
});
const mine = (key: string, group: string, title: string, desc: string, extra: Partial<Kind> = {}): Kind =>
  live(key, group, title, desc, ["person"], ["person"], { personal: true, ...extra });

export const KINDS: Kind[] = [
  { key: "order_remind", group: "Ordering", title: "Basket is ready to check", desc: "A supplier's basket is ready, at its reminder time.", live: true, every: "once a day",
    who: EVERYONE, how: ANY, after: [15, 60], again: false, def: { on: true, who: ["senders"], how: "whatsapp", after: null, again: false } },
  { key: "order_stopped", group: "Ordering", title: "Order stopped or did not go", desc: "An order failed, was held, or needs a person.", live: true, urgent: true,
    who: EVERYONE, how: ANY, after: [15, 60], again: true, def: { on: true, who: ["senders", "owner"], how: "push", after: 15, again: false } },
  { key: "order_must_send", group: "Ordering", title: "A later order must be sent today", desc: "A basket kept for a later delivery day has reached its sending day.", live: true, urgent: true,
    who: EVERYONE, how: ANY, after: [-120], again: false, def: { on: true, who: ["senders"], how: "push", after: -120, again: false } },
  { key: "order_offline", group: "Ordering", title: "Ordering computer is offline", desc: "An order is waiting because the ordering computer is not answering.", live: true, urgent: true,
    who: ["owner", "senders", "managers"], how: ["app", "push", "sms"], after: [0, 15, 60], again: true, def: { on: true, who: ["owner"], how: "push", after: 0, again: false } },
  { key: "order_sent", group: "Ordering", title: "Order sent", desc: "An order went to the supplier, with anything left out.", live: true, every: "each order",
    who: EVERYONE, how: ANY, after: [15, 60], again: false, def: { on: false, who: ["senders"], how: "whatsapp", after: null, again: false } },
  // D: their order list shows an order Crew did not send — only the owner can answer, so only the owner is told (never staff, never the group)
  live("order_question", "Ordering", "An order needs your answer", "The supplier's order list shows an order Crew did not send. The order waits until you say whether it is that one.", ["owner"], ["owner"], { urgent: true, every: "each question" }),
  // routine news, so no text instead of a phone notification: who skipped a delivery's standing order, or put it back
  live("order_skipped", "Ordering", "A delivery was skipped", "Someone skipped a delivery day's standing order, or put it back.", EVERYONE, ["senders", "owner"], { noText: true, every: "each time" }),

  live("roster_out", "Roster and attendance", "Next week's roster is out", "A week's roster was published. Told to the people rostered that week.", ["staff", "managers", "owner"], ["staff"], { noText: true, every: "each roster" }),
  mine("shift_changed", "Roster and attendance", "My shift was changed", "A shift on a published roster was added, moved or removed."),
  mine("shift_tomorrow", "Roster and attendance", "Tomorrow's shift", "At 6 pm, to each person who works tomorrow.", { noText: true }),
  soon("not_clocked_in", "Roster and attendance", "Not clocked in", "That person, then manager · phone", "waits for clocking in to be used"),
  soon("not_clocked_out", "Roster and attendance", "Not clocked out", "That person, then manager · phone", "waits for clocking in to be used"),
  live("timesheets_waiting", "Pay, timesheets, notices", "Timesheets waiting for approval", "At 9 am, when timesheets of the last 30 days are still waiting.", OFFICE, ["managers"], { noText: true }),
  mine("timesheet_changed", "Pay, timesheets, notices", "My timesheet was changed or rejected", "A manager changed the hours of a person's timesheet, or took it out."),
  soon("payslip_ready", "Pay, timesheets, notices", "Payslip is ready", "Each person · phone · once", "staff have no payslip page yet", true),
  // not the WhatsApp group: a notice for all stores would be posted once per store
  live("notice_new", "Pay, timesheets, notices", "New notice", "A notice was posted for the store, or for all stores.", ["staff", "managers", "owner"], ["staff"], { noText: true, how: QUIET }),
  live("close_not_done", "Money", "Daily close not done", "45 minutes after the day's last rostered shift ends, if the daily close is still missing.", OFFICE, ["managers", "owner"], { noText: true }),
  live("cash_difference", "Money", "Cash difference", "A daily close whose cash is more than $20 short or over.", OFFICE, ["owner"]),
  live("invoices_due", "Money", "Invoices due soon", "Monday at 9 am: the store's unpaid invoices due this week, and those already overdue.", OFFICE, ["owner"], { noText: true }),
  live("review_inbox", "Owner", "Review inbox waiting", "At 9 am, when items that arrived in the last 7 days still wait in the review inbox. It belongs to no store: it stops only when it is off for every store.", OFFICE, ["owner"], { noText: true }),
  live("hire_form_filled", "Owner", "A new starter filled in the joining form", "Someone who was hired sent their joining form: they are on the staff list. The notice carries no name and no pay or personal details.", OFFICE, ["owner"]),
  soon("interview_tomorrow", "Owner", "Interview tomorrow", "Owner · phone · the evening before", "no interview date is kept yet"),
  live("morning_summary", "Owner", "Owner's morning summary", "At 7 am, one line per store: yesterday's close, timesheets waiting, invoices due.", OFFICE, ["owner"], { noText: true }),
];
export const KIND: Record<string, Kind> = Object.fromEntries(KINDS.map(k => [k.key, k]));

/** Is this a rule the situation allows? The server refuses anything else, whoever posts it. */
export function ruleOk(k: Kind | undefined, r: any): r is Rule {
  if (!k || !r || typeof r.on !== "boolean" || typeof r.again !== "boolean" || !Array.isArray(r.who) || !r.who.length) return false;
  if (new Set(r.who).size !== r.who.length || !r.who.every((w: any) => k.who.includes(w)) || !k.how.includes(r.how)) return false;
  if (k.personal && (r.who.length !== 1 || r.who[0] !== "person" || r.how === "whatsapp")) return false; // pay, own shift, own timesheet: that person only, never a group
  if (r.after !== null && (r.how !== "push" || !k.after.includes(r.after))) return false;
  return !r.again || k.again;
}
export function storeRuleOk(s: any): s is StoreRule {
  const hour = (h: any) => Number.isInteger(h) && h >= 0 && h <= 23;
  return !!s && hour(s.quietFrom) && hour(s.quietTo) && Number.isInteger(s.cap) && s.cap >= 1 && s.cap <= 50;
}
/** The rule in force: what the owner saved if it is still allowed, else the approved default. */
export const ruleOf = (kind: string, saved: unknown): Rule => (ruleOk(KIND[kind], saved) ? { on: saved.on, who: saved.who, how: saved.how, after: saved.after, again: saved.again } : KIND[kind].def);

/** Is this hour of the day (0–23) inside the quiet hours? They may run over midnight (22 → 7). */
export const inQuiet = (hour: number, from: number, to: number) => (from === to ? false : from < to ? hour >= from && hour < to : hour >= from || hour < to);

export const WHO_LABEL: Record<Who, string> = { senders: "People who can send", owner: "Owner", managers: "Managers", staff: "All staff", person: "That person only" };
export const HOW_LABEL: Record<How, string> = { app: "In the app only", push: "Phone notification", sms: "Text", whatsapp: "WhatsApp group" };
const span = (m: number) => (m >= 1440 ? `${m / 1440} day${m === 1440 ? "" : "s"}` : m >= 60 ? `${m / 60} h` : `${m} min`);
const spanLong = (m: number) => (m >= 1440 ? `${m / 1440} day${m === 1440 ? "" : "s"}` : m >= 60 ? `${m / 60} hour${m === 60 ? "" : "s"}` : `${m} minutes`);
export const afterLabel = (a: number | null) => (a === null ? "Leave it" : a === 0 ? "Text at once as well" : a < 0 ? `Text ${span(-a)} before cut-off` : `Text after ${span(a)}`);
export const AGAIN_LABEL = { once: "Once", again: "Again every hour until sorted" };

const WHO_SHORT: Record<Who, string> = { senders: "senders", owner: "owner", managers: "managers", staff: "all staff", person: "that person" };
const WHO_SAY: Record<Who, string> = { senders: "senders", owner: "the owner", managers: "managers", staff: "all staff", person: "that person" };
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const list = (a: string[]) => (a.length < 2 ? a.join("") : `${a.slice(0, -1).join(", ")} and ${a[a.length - 1]}`);

/** The line under a situation's name: "Senders, owner · phone, then text after 15 min". */
export function ruleLine(k: Kind, r: Rule): string {
  if (!k.live) return `${k.soon ?? ""} · ${k.why ?? "not built yet"}`;
  const tail = r.again ? " · every hour until sorted" : "";
  if (r.how === "whatsapp") return `Team group · WhatsApp${k.every ? ` · ${k.every}` : ""}`;
  const who = cap(r.who.map(w => WHO_SHORT[w]).join(", "));
  if (r.how === "app") return `${who} · in the app only`;
  if (r.how === "sms") return `${who} · text${tail}`;
  const then = r.after === null ? "" : r.after === 0 ? " and text at once" : r.after < 0 ? `, then text ${span(-r.after)} before cut-off` : `, then text after ${span(r.after)}`;
  return `${who} · phone${then}${tail}`;
}

/** The read-back of what was chosen, in one or two sentences: `who` is shown in bold, `rest` follows it. */
export function ruleSay(k: Kind, r: Rule, whatsappLive = true): { who: string; rest: string } {
  const kept = " Always kept in the app.", names = cap(list(r.who.map(w => WHO_SAY[w])));
  const one = r.who.length === 1 && (r.who[0] === "owner" || r.who[0] === "person"), get = one ? "gets" : "get";
  if (!r.on) return { who: "Off.", rest: " Nobody is told — it is only kept in the app." };
  const again = r.again ? " Repeats every hour until it is sorted." : "";
  if (r.how === "whatsapp")
    return { who: "The team group", rest: ` gets a WhatsApp message${k.every ? `, ${k.every}` : ""}.${whatsappLive ? "" : ` Until the group is connected, ${list(r.who.map(w => WHO_SAY[w]))} ${get} a phone notification instead.`}${kept}` };
  if (r.how === "app") return { who: names, rest: ` ${one ? "sees" : "see"} it in the app only — no phone notification, no text.` };
  if (r.how === "sms") return { who: names, rest: ` ${get} a text at once.${again}${kept}` };
  const a = r.after;
  const then = a === null ? "" : a === 0 ? "" : a < 0 ? ` If it is still not sent ${spanLong(-a)} before the cut-off, anyone who has not opened it gets a text.` : ` Anyone who has not opened it after ${spanLong(a)} gets a text.`;
  const none = k.noText && a === null ? " A person with no phone notifications on sees it in the app only." : " A person with no phone notifications on gets the text straight away.";
  return { who: names, rest: ` ${get} a phone notification${a === 0 ? " and a text" : ""} at once.${then}${none}${again}${kept}` };
}
