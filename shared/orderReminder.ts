// Morning order reminder: "usually ordered around now", from invoice history only.
// No stock counts, no usage settings. (The stock-based suggestion on the order screen is a separate thing.)

export type Buy = { day: string; qty: number }; // one invoice day of one item at one store (YYYY-MM-DD)
export type ReminderRow = {
  store: string; supplier: string; name: string; unit: string | null;
  buys: Buy[];                 // last 26 weeks, before the day asked about
  placeDays: number[] | null;  // fixed order weekdays (0 = Sun), if the owner set them
  crewDay: string | null;      // latest Crew order (open or sent) that has this item
};

export const WINDOW_DAYS = 182;  // 26 weeks of history
export const STEADY_WEEKS = 8;   // "bought regularly" = bought in at least 8 different weeks of those 26
export const MIN_INTERVAL = 4;   // items that come more often than every 4 days need no reminder
export const MAX_ITEMS = 5;      // per supplier in the text; the rest is "+N more"

const num = (d: string) => Math.round(Date.parse(`${d}T00:00:00Z`) / 86400000);
const iso = (n: number) => new Date(n * 86400000).toISOString().slice(0, 10);
const median = (a: number[]) => a.slice().sort((x, y) => x - y)[Math.floor((a.length - 1) / 2)]; // lower middle: always a value that happened

/** How an item is usually bought: null unless it is bought regularly. */
export function cycleOf(buys: Buy[]): { interval: number; usualQty: number; last: string } | null {
  const days = Array.from(new Set(buys.map(b => b.day))).sort();
  if (new Set(days.map(d => Math.floor(num(d) / 7))).size < STEADY_WEEKS) return null;
  const gaps = days.slice(1).map((d, i) => num(d) - num(days[i]));
  return { interval: median(gaps), usualQty: median(buys.map(b => b.qty)), last: days[days.length - 1] };
}

/**
 * The day to remind. An invoice day is a delivery day and the order goes in the day before, so the
 * next order is due at last + interval - 1. A supplier with fixed order days is reminded on the
 * order day nearest to that (the earlier one on a tie).
 */
export function remindDay(last: string, interval: number, placeDays: number[] | null): string {
  const n = num(last) + interval - 1, on = (x: number) => placeDays!.includes(new Date(x * 86400000).getUTCDay());
  if (placeDays?.length) for (let k = 0; k < 7; k++) { if (on(n - k)) return iso(n - k); if (on(n + k)) return iso(n + k); }
  return iso(n);
}

const UNIT: Record<string, string> = { each: "", ea: "", un: "", unit: "", car: "ctn", carton: "ctn", ctn: "ctn" };
const unitWord = (u: string | null) => { const k = (u ?? "").trim().toLowerCase().replace(/-\d+$/, ""); return k in UNIT ? UNIT[k] : k; };
const qtyText = (q: number, u: string | null) => `${Number.isInteger(q) ? q : q.toFixed(1)}${unitWord(u) ? ` ${unitWord(u)}` : ""}`;

/** "YK Investment Pty Ltd T/A MARU FOOD" -> "Maru Food": the name staff use, not the legal one. */
export const shortSupplier = (n: string) => {
  const s = n.replace(/^.*\bT\/A\s+/i, "").replace(/\s*\(.*?\)/g, "").replace(/\s+(Australia\s+)?(Pty\.?\s*)?(Ltd\.?)?\s*$/i, "").trim() || n;
  return s === s.toUpperCase() ? s.toLowerCase().replace(/\b[a-z]/g, c => c.toUpperCase()) : s;
};

export type Reminder = { store: string; text: string; suppliers: { supplier: string; items: { name: string; usualQty: number; unit: string | null; interval: number; last: string }[] }[] };

/** One short message per store for `today`; a store with nothing due is left out. */
export function buildReminders(rows: ReminderRow[], today: string): Reminder[] {
  const stores = new Map<string, Map<string, Reminder["suppliers"][number]["items"]>>();
  for (const r of rows) {
    const c = cycleOf(r.buys.filter(b => b.day < today && num(b.day) >= num(today) - WINDOW_DAYS));
    if (!c || c.interval < MIN_INTERVAL) continue;
    if (r.crewDay && r.crewDay >= c.last) continue; // already in a Crew order since it last came
    if (remindDay(c.last, c.interval, r.placeDays) !== today) continue;
    const sup = stores.get(r.store) ?? stores.set(r.store, new Map()).get(r.store)!;
    (sup.get(r.supplier) ?? sup.set(r.supplier, []).get(r.supplier)!).push({ name: r.name, usualQty: c.usualQty, unit: r.unit, interval: c.interval, last: c.last });
  }
  return Array.from(stores, ([store, sup]) => {
    const suppliers = Array.from(sup, ([supplier, items]) => ({ supplier, items: items.sort((a, b) => a.name.localeCompare(b.name)) })).sort((a, b) => a.supplier.localeCompare(b.supplier));
    // the owner's wording and shape (2026-12-03): no store name (the chat is the store's), supplier on its own line, one item per line
    const blocks = suppliers.map(s => `${shortSupplier(s.supplier)}\n${s.items.slice(0, MAX_ITEMS).map(i => `${i.name} (usually ${qtyText(i.usualQty, i.unit)})`).join(",\n")}${s.items.length > MAX_ITEMS ? `, +${s.items.length - MAX_ITEMS} more` : ""}`);
    return { store, text: `[Order]\nGuys, we usually ordered around now\n${blocks.join("\n\n")}`, suppliers };
  }).sort((a, b) => a.store.localeCompare(b.store));
}

/**
 * The rows buildReminders needs, as plain SQL (the day is validated, nothing else goes in).
 * Left out: hidden products, fees, products the owner did not pick for that store, credit lines.
 */
export function reminderSql(today: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(today)) throw new Error("day must be YYYY-MM-DD");
  return `
    SELECT st.name AS store, s.name AS supplier, coalesce(nullif(p.nickname, ''), p.name) AS name,
           (array_agg(b.unit ORDER BY b.day DESC))[1] AS unit,
           json_agg(json_build_object('day', b.day, 'qty', b.qty) ORDER BY b.day) AS buys,
           o.place_days AS "placeDays",
           (SELECT max(((coalesce(po.sent_at, po.created_at) AT TIME ZONE 'UTC') AT TIME ZONE 'Australia/Sydney')::date)::text
              FROM purchase_order_lines pl JOIN purchase_orders po ON po.id = pl.order_id
             WHERE pl.product_id = p.id AND po.store_id = st.id AND pl.qty > 0
               AND po.status IN ('sent', 'sending', 'queued', 'working', 'in_cart')) AS "crewDay"
    FROM (SELECT x.product_id, x.store_id, x.price_date AS day, sum(x.qty)::float AS qty, max(x.unit) AS unit
            FROM product_prices x
           WHERE x.source = 'invoice' AND x.store_id IS NOT NULL AND x.qty > 0
             AND x.price_date < '${today}' AND x.price_date >= (date '${today}' - ${WINDOW_DAYS})::text
           GROUP BY 1, 2, 3) b
    JOIN supplier_products p ON p.id = b.product_id AND p.kind = 'goods' AND NOT p.hidden
    JOIN suppliers s ON s.id = p.supplier_id
    JOIN stores st ON st.id = b.store_id
    LEFT JOIN ordering_supplier_settings o ON o.store_id = st.id AND o.supplier_id = s.id
    WHERE NOT EXISTS (SELECT 1 FROM group_picks gp WHERE gp.group_id = p.group_id AND gp.store_id = st.id AND gp.product_id <> p.id)
    GROUP BY st.id, st.name, s.id, s.name, p.id, o.place_days`;
}
