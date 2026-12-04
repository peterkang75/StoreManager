// Watching website orders: does the supplier's own order history agree with what Crew sent,
// and does the cart cost what Crew expected. Pure logic (checked in orderWatch.check.ts).

export type WatchLine = { code: string; qty: number };
export type SiteOrder = { no: string; date: string /* YYYY-MM-DD */; total: number | null; status: string | null; lines: WatchLine[] | null; delivery?: string | null; firstSeen?: string | null /* ISO: when Crew first read this order on their list */ };
export type CrewOrder = { id: string; date: string; no: string | null /* supplier order number, once known */; lines: WatchLine[] };
export type WatchRow = { kind: "match" | "differs" | "crew_only" | "site_only"; crew?: CrewOrder; site?: SiteOrder; diffs?: string[] };

const norm = (c: string) => c.trim().toUpperCase();

/**
 * A database time as a full ISO time. Order times are stored without a zone (they are UTC) and come out of the
 * database as bare text ("2026-12-03 04:11:08"), which a browser would read as its own local time — 11 hours off in Sydney.
 */
export function utcIso(v: unknown): string | null {
  if (v == null || v === "") return null;
  if (v instanceof Date) return v.toISOString();
  const s = String(v).trim().replace(" ", "T");
  const d = new Date(/([zZ]|[+-]\d\d(:?\d\d)?)$/.test(s) ? s.replace(/([+-]\d\d)$/, "$1:00") : `${s}Z`);
  return isNaN(d.getTime()) ? null : d.toISOString();
}

const dayGap = (a: string, b: string) => Math.abs(Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / 86400000;

/** What differs between two orders, by supplier code. Empty = the same order. */
export function lineDiffs(want: WatchLine[], got: WatchLine[]): string[] {
  const have = new Map(got.map(g => [norm(g.code), Number(g.qty)]));
  const out: string[] = [];
  for (const w of want) {
    const q = have.get(norm(w.code));
    if (q == null) out.push(`${w.code} missing`);
    else if (q !== Number(w.qty)) out.push(`${w.code} qty ${q} (ordered ${w.qty})`);
    have.delete(norm(w.code));
  }
  have.forEach((_q, code) => out.push(`${code} not ordered`));
  return out;
}

/**
 * Pair Crew's orders with the supplier's order history.
 * By supplier order number when Crew has it; otherwise the site order within a day whose items are the same
 * (or, when the site shows no items, the only one that day). `from` = the oldest day the site list covers:
 * older Crew orders are left out rather than called missing.
 */
export function matchOrders(crew: CrewOrder[], site: SiteOrder[], from: string): WatchRow[] {
  const free = new Set(site);
  const rows: WatchRow[] = [];
  const pair = (c: CrewOrder, s: SiteOrder) => {
    free.delete(s);
    const diffs = s.lines ? lineDiffs(c.lines, s.lines) : [];
    rows.push(diffs.length ? { kind: "differs", crew: c, site: s, diffs } : { kind: "match", crew: c, site: s });
  };
  const todo: CrewOrder[] = [];
  for (const c of crew.filter(c => c.date >= from)) {
    const s = c.no ? site.find(s => norm(s.no) === norm(c.no!)) : undefined;
    if (s && free.has(s)) pair(c, s); else if (c.no) rows.push({ kind: "crew_only", crew: c }); else todo.push(c);
  }
  for (const c of todo) {
    const near = site.filter(s => free.has(s) && dayGap(s.date, c.date) <= 1);
    const same = near.find(s => s.lines && lineDiffs(c.lines, s.lines).length === 0);
    const s = same ?? (near.length === 1 ? near[0] : undefined);
    if (s) pair(c, s); else rows.push({ kind: "crew_only", crew: c });
  }
  site.forEach(s => { if (free.has(s)) rows.push({ kind: "site_only", site: s }); });
  return rows;
}

/**
 * An order whose button was pressed with no clear result, judged from the supplier's own order list (never by pressing again).
 * rows = matchOrders() of a read made after the press; readsAfter = how many such reads have finished.
 * found: one order from the press day on with exactly these items. not_there: two reads, and nothing on their list from that day on
 * that Crew cannot account for. Anything in between (other items, no items shown, an order nobody can place) is unsure — a person looks.
 */
export type PressVerdict = { verdict: "found"; site: SiteOrder } | { verdict: "not_there" } | { verdict: "wait" } | { verdict: "unsure"; why: string };
export function settlePress(crewId: string, rows: WatchRow[], readsAfter: number, pressedAt?: string | null, note?: string | null): PressVerdict {
  const r = rows.find(x => x.crew?.id === crewId);
  if (!r?.crew) return { verdict: "unsure", why: "their order list does not go back to the day of this order" };
  const day = r.crew.date;
  // An order Crew had already read on their list before the button was pressed cannot be this order, whatever the pairing (which allows a day either way) made of it.
  // This is what settles a site whose list shows no items (Pearl): yesterday's order, seen in an earlier read, is not a candidate.
  // shortcut: an old order first read only after the press still goes to a person (their dates alone are not trusted to rule it out); read the list before pressing if that comes up.
  const fresh = (s: SiteOrder) => !(pressedAt && s.firstSeen && s.firstSeen < pressedAt);
  // every order on their list that could be this press: from the press day on and not read before it — whether the pairing took it or left it loose
  // (two orders a day apart leave the pairing undecided, and the new one then stands alone: Pearl, 4 Dec 2026)
  const cands = rows.filter(x => x.site && (x.kind === "site_only" || x.crew?.id === crewId) && x.site.date >= day && fresh(x.site)).map(x => x.site!);
  // 1. the screen after the button named its order number (kept in the press note) and that number is on their list: that is the order
  const named = cands.find(c => new RegExp(`(^|\\D)${(c.no.match(/\d{4,}/) ?? ["x"])[0]}(\\D|$)`).test(note ?? ""));
  if (named) return { verdict: "found", site: named };
  if (r.site && fresh(r.site)) {
    if (r.kind === "match" && r.site.lines) return r.site.date >= day ? { verdict: "found", site: r.site } : { verdict: "unsure", why: `their order ${r.site.no} (${r.site.date}) could be it, but it is from the day before` };
    if (r.kind === "differs") return { verdict: "unsure", why: `their order ${r.site.no} is close but not the same: ${(r.diffs ?? []).join(", ")}` };
  }
  // 2. a list without items: exactly one order appeared after the press, and no other Crew order to this supplier is waiting for a line of its own → that is the order
  const open = rows.some(x => x.kind === "crew_only" && x.crew && x.crew.id !== crewId && !x.crew.no);
  const other = /order (?:no|number)\.?\s*(?:is)?\s*#?\d{3,}/i.test(note ?? ""); // the screen named a number and it is not on their list: do not guess
  if (!other && cands.length === 1 && !cands[0].lines && !!pressedAt && !!cands[0].firstSeen && cands[0].firstSeen >= pressedAt && !open) return { verdict: "found", site: cands[0] };
  if (r.site && fresh(r.site) && r.kind === "match") return { verdict: "unsure", why: `their order ${r.site.no} (${r.site.date}) could be it, but ${r.site.date >= day ? "their list does not show its items" : "it is from the day before"}` };
  const loose = rows.filter(x => x.kind === "site_only" && x.site && x.site.date >= day && fresh(x.site)).map(x => x.site!.no);
  if (loose.length) return { verdict: "unsure", why: `their list has ${loose.length === 1 ? "an order" : "orders"} from that day that Crew cannot account for (${loose.join(", ")})` };
  return readsAfter >= 2 ? { verdict: "not_there" } : { verdict: "wait" };
}

/** Why a website order stopped, next to the sentence in `error` (written by robot/sites/why.mjs and by the server's own stops). */
export type StopReason = {
  reason: string; who: "staff" | "owner" | "retry" | "dev"; ordered: "no" | "unclear";
  items?: { code: string; asked?: number; site?: number; said?: string }[]; day?: { asked: string | null; offered: string[]; site: string | null };
  note?: { limit: number | null; kept: string }; min?: { minimum: number; total: number }; said?: string | null;
};
/** What the robot sent, kept only if it has the shape (it is shown to staff and acted on). */
export function cleanStop(v: any): StopReason | null {
  if (!v || typeof v !== "object" || typeof v.reason !== "string" || !/^[a-z_]{2,30}$/.test(v.reason)) return null;
  const s = JSON.stringify(v);
  return s.length <= 6000 && ["staff", "owner", "retry", "dev"].includes(v.who) && ["no", "unclear"].includes(v.ordered) ? JSON.parse(s) : null;
}

/** The sold-out lines an order went without ([{ code, name }]), as the robot reports them; null when there are none. */
export function cleanLeftOut(v: any): { code: string; name: string }[] | null {
  const out = (Array.isArray(v) ? v : []).filter(x => typeof x?.code === "string" && x.code).slice(0, 60).map(x => ({ code: String(x.code).slice(0, 60), name: String(x.name ?? x.code).slice(0, 200) }));
  return out.length ? out : null;
}

export type PriceLine = { code: string; name: string; qty: number; price: number | null };
/**
 * Cart price against the price Crew expected (the latest invoice). The order is never stopped for this:
 * it only says so. `over` = the whole order is more than 10% off, which is what the owner is told about.
 * shortcut: Crew's invoice price may or may not include GST while supplier sites show ex-GST, so a cart price
 * counts as unchanged when it is near the expected price either way; upgrade once every price is stored ex-GST.
 */
export function priceCheck(expected: PriceLine[], cart: { code: string; price: number | null }[], limit = 0.1) {
  const seen = new Map(cart.map(c => [norm(c.code), c.price]));
  let exp = 0, got = 0;
  const lines: { name: string; expected: number; cart: number; pct: number }[] = [];
  for (const e of expected) {
    const p = seen.get(norm(e.code));
    if (e.price == null || !(e.price > 0) || p == null) continue;
    const base = Math.abs(p - e.price / 1.1) < Math.abs(p - e.price) ? e.price / 1.1 : e.price;
    exp += base * e.qty; got += p * e.qty;
    const pct = (p - base) / base;
    if (Math.abs(pct) > limit) lines.push({ name: e.name, expected: Math.round(base * 100) / 100, cart: p, pct });
  }
  const pct = exp > 0 ? (got - exp) / exp : 0;
  const pc = (n: number) => `${n > 0 ? "+" : ""}${Math.round(n * 100)}%`;
  const note = [
    Math.abs(pct) > limit ? `Order total $${got.toFixed(2)} vs about $${exp.toFixed(2)} expected (${pc(pct)})` : null,
    ...lines.map(l => `${l.name}: $${l.cart.toFixed(2)}, was about $${l.expected.toFixed(2)} (${pc(l.pct)})`),
  ].filter(Boolean).join("; ");
  return { over: Math.abs(pct) > limit, pct, note: note || null };
}

/** The supplier's order button may be pressed once per order, ever. true = this caller may press it now. */
export const mayPress = (o: { pressedAt: string | Date | null; status: string }) => !o.pressedAt && o.status === "working";

/** Two failed logins in a row pause that site's logins until a person resumes them (accounts lock after repeated failures). */
export const LOGIN_FAILS_MAX = 2;
export const loginAfter = (fails: number, ok: boolean) => (ok ? { fails: 0, locked: false } : { fails: fails + 1, locked: fails + 1 >= LOGIN_FAILS_MAX });
