// What about a staff member needs the owner's attention (owner, 2026-12-07): the tag on the Employees list and the card
// on the employee screen come from here, so they always agree. A field the viewer was not sent (the owner's "Only me")
// is not in the record at all, and is never called missing.
import { parseVisaDate } from "@/lib/utils";
import { FIELD_SECTIONS } from "@shared/employeeFields";
import type { Employee } from "@shared/schema";

export type Need = { text: string; tone: "red" | "amber"; section: string };

const LABEL = new Map(FIELD_SECTIONS.flatMap(s => s.fields.map(d => [d.name, { label: d.label, section: s.id }] as const)));
const has = (e: Employee, k: string) => k in e;
const empty = (v: unknown) => v == null || (typeof v === "string" && !v.trim());
export const dayMonth = (d: Date, year = false) => d.toLocaleDateString("en-AU", { day: "numeric", month: "short", ...(year ? { year: "numeric" } : {}) });

/** Days until the visa ends (negative: ended), or null when there is no date on the record. */
export function visaDays(e: Employee): { days: number; on: Date } | null {
  const on = parseVisaDate(e.visaExpiry);
  if (!on || isNaN(on.getTime())) return null;
  const today = new Date(); today.setHours(0, 0, 0, 0);
  return { days: Math.ceil((on.getTime() - today.getTime()) / 86400000), on };
}
export const visaLine = (v: { days: number; on: Date }) => v.days < 0 ? `Visa ended ${dayMonth(v.on, true)}` : v.days === 0 ? "Visa ends today" : `Visa ends in ${v.days} day${v.days === 1 ? "" : "s"}`;

export function needsOf(e: Employee, required: string[]): Need[] {
  const out: Need[] = [];
  const v = visaDays(e);
  if (v && v.days <= 60) out.push({ text: visaLine(v), tone: v.days <= 14 ? "red" : "amber", section: "visa" }); // the same 14 / 60 days as before
  if (e.workEntitlements === "No Work Rights") out.push({ text: "No work rights", tone: "red", section: "visa" });
  for (const name of required) {
    const d = LABEL.get(name);
    if (d && has(e, name) && empty((e as any)[name])) out.push({ text: `${d.label} missing`, tone: "amber", section: d.section });
  }
  if (has(e, "rate") && empty(e.rate) && empty(e.fixedAmount) && !required.includes("rate")) out.push({ text: "Pay rate missing", tone: "amber", section: "pay" });
  // someone on a visa (not a citizen or permanent resident) whose work rights nobody has looked up yet
  const onVisa = !!v || (!empty(e.visaType) && !/citizen|ctz|^pr$|permanent/i.test(e.visaType ?? ""));
  if (onVisa && has(e, "vevoUrl") && empty(e.vevoUrl) && empty(e.lastVevoCheckDate) && empty((e as any).vevoVerifiedAt)) out.push({ text: "VEVO not checked", tone: "amber", section: "visa" });
  return out;
}

/** The one tag a list row has room for: the most urgent thing, or how many details are missing. */
export function tagOf(needs: Need[]): Need | null {
  if (!needs.length) return null;
  const red = needs.find(n => n.tone === "red");
  if (red) return red;
  const missing = needs.filter(n => n.text.endsWith(" missing") && n.text !== "Pay rate missing");
  return missing.length > 1 ? { text: `${missing.length} details missing`, tone: "amber", section: missing[0].section } : needs[0];
}

/** "$28/h" from whatever was typed into the rate ("28", "$28/hr", "28.5"); text that is not a number is shown as it is. */
export function payOf(e: { rate?: string | null; fixedAmount?: string | null }): string | null {
  const n = (v?: string | null) => { const m = /\d+(\.\d+)?/.exec((v ?? "").replace(/,/g, "")); return m ? Number(m[0]) : null; };
  const r = n(e.rate), fx = n(e.fixedAmount);
  if (r) return `$${r}/h`;
  if (fx) return `$${fx.toLocaleString("en-AU")} fixed`;
  return (e.rate ?? "").trim() || null;
}
