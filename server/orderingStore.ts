import { sql } from "drizzle-orm";
import { MATCH_AFTER_DAYS, pickInvoice, type MatchCand } from "@shared/orderMatch";
import { db } from "./db";
import { storage } from "./storage";
import { classifyWeekSeason, type Season } from "@shared/rosterCaps";
import { parsePack } from "@shared/packSize";
import { INCLUSIVE_FAMILIES } from "./lineItemParser";
import { coverDays } from "@shared/orderQty";
import { arrivalDay } from "@shared/orderQty";
import { resumeFills, sendDayFor, skippedText, sydney, unskippedText } from "@shared/orderAuto";
import { buildReminders, reminderSql } from "@shared/orderReminder";
import { orderText, dayLabel } from "@shared/orderText";
import { pushOnIds, notify, storeRules } from "./notify";
import { seal, unseal } from "./gmailInbox";
import { robotSiteFor, robotSite, robotSiteOf, ROBOT_PLACE } from "@shared/orderRobot";
import { utcIso, cleanStop, cleanLeftOut } from "@shared/orderWatch";
import { askOnList } from "./robotWatch";
import { createHash } from "crypto";
import { ON_LIST_CHECKING, CANDIDATE_WAIT, candidateNotice, liveFor, answerFits, combine, type Live, type LiveRow, type Met, type Was, type Answer } from "@shared/orderLive";
import { staffToOrder, orderToStaff, invoiceToStaff, priceToStaff, type UnitConv } from "@shared/orderUnits";

// Ordering stage C-1/2: per store, how much of each product is used a week in
// school term and in holidays (in the product's invoice unit: boxes, bottles…),
// and how many weeks one order should cover per supplier. The order screen
// turns that and the stock on hand into a suggested quantity.

const sydneyToday = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Australia/Sydney" }).format(new Date());
const addDays = (d: string, n: number) => { const t = new Date(`${d}T00:00:00Z`); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10); };
const monday = (d: string) => addDays(d, -((new Date(`${d}T00:00:00Z`).getUTCDay() + 6) % 7));

const convOf = (r: any): UnitConv => ({ staffUnit: r.staff_unit ?? null, staffPer: r.staff_per == null ? null : Number(r.staff_per), orderUnit: r.order_unit ?? null, weighed: !!r.weighed, unitKg: r.unit_kg == null ? null : Number(r.unit_kg) });

export async function orderingSheet(storeId: string) {
  const holidays = (await storage.getSchoolHolidays()).map(h => ({ startDate: h.startDate, endDate: h.endDate }));
  const thisWeek = monday(sydneyToday());
  const season: Season = classifyWeekSeason(thisWeek, holidays);

  await prepareBaskets(storeId).catch(e => console.error("baskets not prepared:", e)); // never stops the sheet
  // standing order: the amount per delivery weekday ({"1": 4, "4": 6}), only for a supplier where it is switched on
  const standing = new Map<string, Record<string, number>>((((await db.execute(sql`${STANDING} AND s.store_id = ${storeId}`).catch(() => ({ rows: [] }))) as any).rows as any[]).map(r => [r.product_id, r.amounts]));
  // the shared basket: one number per item, who set it and when, and what it was before
  type InBasket = { qty: number; was: number | null; by: string | null; at: string; standing: boolean };
  const basket = new Map<string, InBasket>(), later = new Map<string, Record<string, InBasket>>(), laterBy = new Map<string, Map<string, number>>(); // later: held for a later delivery day, by product then day
  for (const r of ((await db.execute(sql`
    SELECT b.product_id, b.supplier_id, b.day, b.qty, b.prev_qty, b.set_at, b.standing, coalesce(nullif(e.nickname, ''), e.first_name) AS by_name
    FROM order_basket b LEFT JOIN employees e ON e.id = b.set_by WHERE b.store_id = ${storeId}`).catch(e => { console.error("basket not read:", e); return { rows: [] }; })) as any).rows as any[]) { // a basket fault must not stop the order sheet
    const v = { qty: Number(r.qty), was: r.prev_qty == null ? null : Number(r.prev_qty), by: r.by_name ?? null, standing: !!r.standing, at: new Date(r.set_at).toISOString() };
    if (!r.day) { basket.set(r.product_id, v); continue; }
    later.set(r.product_id, { ...(later.get(r.product_id) ?? {}), [r.day]: v });
    const m = laterBy.get(r.supplier_id) ?? new Map<string, number>(); m.set(r.day, (m.get(r.day) ?? 0) + 1); laterBy.set(r.supplier_id, m);
  }
  // a held basket whose day has come is the current basket now: the delivery day it is for (the default day of its order)
  const held = new Map<string, string>((((await db.execute(sql`SELECT supplier_id, min(day)::text AS day FROM order_auto_log WHERE store_id = ${storeId} AND kind = 'promote' AND day >= ${sydneyToday()}::date GROUP BY 1`).catch(() => ({ rows: [] }))) as any).rows as any[]).map(r => [r.supplier_id, r.day]));
  // goods this store has bought, plus any it has usage set for
  const rows: any[] = ((await db.execute(sql`
    SELECT p.id, p.supplier_id, s.name AS supplier_name, s.short_name, s.tagline, s.order_email, p.name, p.nickname, p.unit, p.raw_description, p.pack_qty, p.pack_unit, p.photo_url,
           p.staff_unit, p.staff_per, p.order_unit, p.weighed, p.unit_kg, p.order_hint,
           g.name AS group_name, u.term_weekly, u.holiday_weekly,
           st.qty AS stock_qty, st.counted_at::text AS stock_at, coalesce(nullif(ce.nickname, ''), ce.first_name) AS stock_by,
           (SELECT max(x.price_date)::text FROM product_prices x WHERE x.product_id = p.id AND x.store_id = ${storeId}) AS last_date,
           (SELECT x.unit FROM product_prices x WHERE x.product_id = p.id AND x.store_id = ${storeId} ORDER BY x.price_date DESC LIMIT 1) AS last_unit,
           -- price per order unit on this store's latest invoice
           (SELECT x.unit_price FROM product_prices x WHERE x.product_id = p.id AND x.store_id = ${storeId} AND x.unit_price IS NOT NULL ORDER BY x.price_date DESC LIMIT 1) AS last_price,
           -- last day it was ordered: on an invoice, or in an order sent from Crew (Sydney day)
           greatest((SELECT max(x.price_date)::date FROM product_prices x WHERE x.product_id = p.id AND x.store_id = ${storeId}),
                    (SELECT max(((coalesce(po.sent_at, po.created_at) AT TIME ZONE 'UTC') AT TIME ZONE 'Australia/Sydney')::date)
                       FROM purchase_order_lines pl JOIN purchase_orders po ON po.id = pl.order_id
                      WHERE pl.product_id = p.id AND po.store_id = ${storeId} AND po.status = 'sent' AND pl.qty > 0))::text AS last_ordered,
           ((pin.pinned_at AT TIME ZONE 'UTC') AT TIME ZONE 'Australia/Sydney')::date::text AS pinned_on,
           gx.ex_ratio, gx.gst_rate,
           -- the owner picked another member of this group for this store (still a member, not hidden)
           (SELECT json_build_object('name', coalesce(nullif(pk.nickname, ''), pk.name), 'supplier', pks.name,
                     -- for the "order anyway?" comparison: its latest price (this store's first), size, and whether staff count it in their own unit
                     'price', (SELECT x.unit_price FROM product_prices x WHERE x.product_id = pk.id AND x.unit_price IS NOT NULL ORDER BY (x.store_id = ${storeId}) DESC, x.price_date DESC LIMIT 1),
                     'unit', coalesce((SELECT x.unit FROM product_prices x WHERE x.product_id = pk.id ORDER BY (x.store_id = ${storeId}) DESC, x.price_date DESC LIMIT 1), pk.unit),
                     'pack_qty', pk.pack_qty, 'pack_unit', pk.pack_unit, 'raw', coalesce(pk.raw_description, pk.name), 'staff', pk.staff_per IS NOT NULL)
              FROM group_picks gp JOIN supplier_products pk ON pk.id = gp.product_id AND pk.group_id = gp.group_id AND NOT pk.hidden
              JOIN suppliers pks ON pks.id = pk.supplier_id
             WHERE gp.group_id = p.group_id AND gp.store_id = ${storeId} AND gp.product_id <> p.id) AS picked_other
    FROM supplier_products p
    JOIN suppliers s ON s.id = p.supplier_id
    LEFT JOIN item_groups g ON g.id = p.group_id
    LEFT JOIN ordering_usage u ON u.product_id = p.id AND u.store_id = ${storeId}
    LEFT JOIN ordering_stock st ON st.product_id = p.id AND st.store_id = ${storeId}
    LEFT JOIN employees ce ON ce.id = st.counted_by
    LEFT JOIN ordering_pins pin ON pin.product_id = p.id AND pin.store_id = ${storeId}
    -- GST of the shown price, read off the invoice line it came from (li.unit_price is the printed ex-GST price):
    -- ex_ratio = ex-GST share of the shown price (1 = none in it, 0.909 = 10% in it), gst_rate = GST on top of ex (0 or 0.1).
    -- NULL = not known: GST-inclusive invoice layouts (GST inside the price, share not printed per line), no matching line,
    -- or for gst_rate a line whose GST could not be read.
    LEFT JOIN LATERAL (
      SELECT CASE WHEN r.family = ANY(${sql.raw(`ARRAY[${INCLUSIVE_FAMILIES.map(f => `'${f.replace(/'/g, "''")}'`).join(",") || "''"}]::text[]`)}) THEN NULL
                  WHEN li.unit_price / x.unit_price BETWEEN 0.9 AND 1.001 THEN least(1, li.unit_price / x.unit_price) END AS ex_ratio,
             CASE WHEN r.family = ANY(${sql.raw(`ARRAY[${INCLUSIVE_FAMILIES.map(f => `'${f.replace(/'/g, "''")}'`).join(",") || "''"}]::text[]`)}) OR li.line_total <= 0 THEN NULL
                  ELSE li.gst_amount / li.line_total END AS gst_rate
        FROM product_prices x
        JOIN invoice_line_item_runs r ON r.invoice_id = x.invoice_id AND r.status = 'OK'
        JOIN invoice_line_items li ON li.invoice_id = x.invoice_id AND li.unit_price > 0
             AND (CASE WHEN coalesce(p.sku, '') <> '' THEN li.sku = p.sku ELSE li.description = p.raw_description END)
       WHERE x.product_id = p.id AND x.store_id = ${storeId} AND x.unit_price > 0 ORDER BY x.price_date DESC LIMIT 1) gx ON true
    WHERE p.kind = 'goods' AND NOT p.hidden
      AND (u.product_id IS NOT NULL OR EXISTS (SELECT 1 FROM product_prices x WHERE x.product_id = p.id AND x.store_id = ${storeId}))
    ORDER BY s.name, coalesce(g.name, p.nickname, p.name), coalesce(p.nickname, p.name)`)) as any).rows;

  // hint: average bought per week over the last year, split by term/holiday weeks
  const since = addDays(thisWeek, -52 * 7);
  const buys: any[] = ((await db.execute(sql`
    SELECT product_id, price_date::text AS d, qty FROM product_prices
    WHERE store_id = ${storeId} AND qty IS NOT NULL AND price_date >= ${since}`)) as any).rows;
  const seasonOf = new Map<string, Season>();
  const seasonOfWeek = (w: string) => seasonOf.get(w) ?? seasonOf.set(w, classifyWeekSeason(w, holidays)).get(w)!;
  const byProduct = new Map<string, { first: string; qty: Record<Season, number> }>();
  for (const b of buys) {
    const e = byProduct.get(b.product_id) ?? byProduct.set(b.product_id, { first: b.d, qty: { TERM: 0, HOLIDAY: 0 } }).get(b.product_id)!;
    if (b.d < e.first) e.first = b.d;
    e.qty[seasonOfWeek(monday(b.d))] += Number(b.qty);
  }
  const hint = (productId: string): Record<Season, number | null> => {
    const e = byProduct.get(productId);
    if (!e) return { TERM: null, HOLIDAY: null };
    const weeks: Record<Season, number> = { TERM: 0, HOLIDAY: 0 };
    for (let w = monday(e.first); w < thisWeek; w = addDays(w, 7)) weeks[seasonOfWeek(w)]++; // finished weeks only
    // fewer than 2 weeks of a season says nothing yet
    const avg = (s: Season) => (weeks[s] >= 2 ? Math.round((e.qty[s] / weeks[s]) * 10) / 10 : null);
    return { TERM: avg("TERM"), HOLIDAY: avg("HOLIDAY") };
  };

  const settings: any[] = ((await db.execute(sql`
    SELECT supplier_id, cover_weeks, order_days, place_days, order_method, order_target, order_login, order_password IS NOT NULL AS has_password, robot_auto_place, robot_staff, next_only, cutoff, standing_on, standing_paused, standing_paused_at, (SELECT coalesce(nullif(e.nickname, ''), e.first_name) FROM employees e WHERE e.id = standing_paused_by) AS standing_paused_name, remind_at, auto_at, auto_on, no_cancel, min_order, freight_below, freight_fee, account_no, whatsapp_link FROM ordering_supplier_settings WHERE store_id = ${storeId}`)) as any).rows;
  // delivery days whose standing order is skipped (today on), with who and when
  const skips: any[] = ((await db.execute(sql`SELECT k.supplier_id, k.day::text AS day, k.at, coalesce(nullif(e.nickname, ''), e.first_name) AS name FROM order_standing_skip k
    LEFT JOIN employees e ON e.id = k.by WHERE k.store_id = ${storeId} AND k.day >= ${sydneyToday()}::date ORDER BY k.day`).catch(() => ({ rows: [] }))) as any).rows;
  const cover = new Map<string, number>(settings.filter(r => r.cover_weeks != null).map(r => [r.supplier_id, Number(r.cover_weeks)]));
  const orderDays = new Map<string, number[]>(settings.filter(r => r.order_days?.length).map(r => [r.supplier_id, r.order_days.map(Number)]));
  const how = new Map<string, any>(settings.map(r => [r.supplier_id, r]));
  // Without a set value, one order covers the usual gap between deliveries:
  // the median gap between this store's invoice days from that supplier, last 90 days.
  const days: any[] = ((await db.execute(sql`
    SELECT p.supplier_id, array_agg(DISTINCT pp.price_date ORDER BY pp.price_date) AS days
    FROM product_prices pp JOIN supplier_products p ON p.id = pp.product_id
    LEFT JOIN supplier_invoices i ON i.id = pp.invoice_id
    WHERE pp.store_id = ${storeId} AND pp.price_date >= ${addDays(sydneyToday(), -90)} AND i.status IS DISTINCT FROM 'DELETED'
    GROUP BY 1`)) as any).rows;
  const autoCover = new Map<string, number>();
  for (const r of days) {
    const d: string[] = (r.days ?? []).map(String);
    const gaps = d.slice(1).map((x, i) => (Date.parse(x) - Date.parse(d[i])) / 86400000).sort((a, b) => a - b);
    if (gaps.length) autoCover.set(r.supplier_id, Math.round((gaps[Math.floor(gaps.length / 2)] / 7) * 100) / 100);
  }

  // Default order = the previous order from that supplier: its latest invoice day for this
  // store, or the latest order sent from Crew when that is as new (invoices can arrive late).
  const prevInvoice: any[] = ((await db.execute(sql`
    WITH x AS (
      SELECT p.supplier_id, pp.product_id, pp.price_date, pp.qty FROM product_prices pp
      JOIN supplier_products p ON p.id = pp.product_id
      LEFT JOIN supplier_invoices i ON i.id = pp.invoice_id
      WHERE pp.store_id = ${storeId} AND pp.qty IS NOT NULL AND i.status IS DISTINCT FROM 'DELETED'),
    d AS (SELECT supplier_id, max(price_date) AS day FROM x GROUP BY 1)
    SELECT x.supplier_id, x.product_id, d.day, sum(x.qty) AS qty FROM x JOIN d ON d.supplier_id = x.supplier_id AND d.day = x.price_date
    GROUP BY 1, 2, 3`)) as any).rows;
  const prevCrew: any[] = ((await db.execute(sql`
    WITH o AS (
      SELECT DISTINCT ON (supplier_id) id, supplier_id,
             ((coalesce(sent_at, created_at) AT TIME ZONE 'UTC') AT TIME ZONE 'Australia/Sydney')::date::text AS day,
             to_char((coalesce(sent_at, created_at) AT TIME ZONE 'UTC') AT TIME ZONE 'Australia/Sydney', 'HH24:MI') AS hm
      FROM purchase_orders WHERE store_id = ${storeId} AND status = 'sent'
      ORDER BY supplier_id, coalesce(sent_at, created_at) DESC)
    SELECT o.supplier_id, l.product_id, o.day, o.hm, sum(l.qty) AS qty FROM o JOIN purchase_order_lines l ON l.order_id = o.id
    WHERE l.product_id IS NOT NULL GROUP BY 1, 2, 3, 4`)) as any).rows;
  // gap between orders: the set value, else the usual gap seen on invoices, else a week;
  // the order covers the days to the next delivery (when delivery days are set) plus that gap
  const todayDow = new Date(`${sydneyToday()}T00:00:00Z`).getUTCDay();
  const gapFor = (supplierId: string) => Math.max(1, Math.round((cover.get(supplierId) ?? autoCover.get(supplierId) ?? 1) * 7));
  const coverFor = (supplierId: string) => coverDays(todayDow, orderDays.get(supplierId) ?? [], gapFor(supplierId)) / 7;

  type Prev = { day: string; hm?: string; qty: Map<string, number>; fromCrew?: boolean };
  const bySupplier = (rows: any[]) => {
    const m = new Map<string, Prev>();
    for (const r of rows) (m.get(r.supplier_id) ?? m.set(r.supplier_id, { day: r.day, hm: r.hm, qty: new Map() }).get(r.supplier_id)!).qty.set(r.product_id, Number(r.qty));
    return m;
  };
  const inv = bySupplier(prevInvoice), crew = bySupplier(prevCrew);
  crew.forEach(p => { p.fromCrew = true; });
  const prevOf = (supplierId: string): Prev | undefined => {
    const a = inv.get(supplierId), b = crew.get(supplierId);
    return b && (!a || b.day >= a.day) ? b : a;
  };

  const suppliers = new Map<string, { standingOn: boolean; standingSkips: Array<{ day: string; by: string | null; at: string }>; standingPaused: boolean; standingPausedBy: string | null; standingPausedAt: string | null; supplierId: string; supplierName: string; shortName: string | null; about: string | null; prevFromCrew: boolean; lastCrewOrder: string | null; orderedToday: string | null; orderEmail: string | null; coverWeeks: number; gapDays: number; coverAuto: boolean; orderDays: number[]; placeDays: number[]; orderMethod: string | null; orderTarget: string | null; orderLogin: string | null; hasPassword: boolean; minOrder: number | null; freightBelow: number | null; freightFee: number | null; accountNo: string | null; whatsappLink: string | null; robot: boolean; robotTest: boolean; autoPlace: boolean; robotStaff: boolean; nextOnly: boolean; cutoff: string | null; remindAt: string | null; autoAt: string | null; autoOn: boolean; noCancel: boolean; canAuto: boolean; prevOrderDate: string | null; items: any[] }>();
  for (const r of rows) {
    const sup = suppliers.get(r.supplier_id) ?? suppliers.set(r.supplier_id, { supplierId: r.supplier_id, supplierName: r.supplier_name, shortName: r.short_name ?? null, about: r.tagline ?? null, orderEmail: (how.get(r.supplier_id)?.order_method === "email" && how.get(r.supplier_id)?.order_target) || r.order_email || null, coverWeeks: coverFor(r.supplier_id), gapDays: gapFor(r.supplier_id), coverAuto: !cover.has(r.supplier_id) && autoCover.has(r.supplier_id),
      orderDays: orderDays.get(r.supplier_id) ?? [], placeDays: (how.get(r.supplier_id)?.place_days ?? []).map(Number),
      orderMethod: how.get(r.supplier_id)?.order_method ?? null, orderTarget: how.get(r.supplier_id)?.order_target ?? null, orderLogin: how.get(r.supplier_id)?.order_login ?? null, hasPassword: !!how.get(r.supplier_id)?.has_password,
      robot: how.get(r.supplier_id)?.order_method === "website" && !!robotSiteFor(how.get(r.supplier_id)?.order_target, !!how.get(r.supplier_id)?.robot_staff),
      // script written but not switched on for staff yet: the owner can try it
      robotTest: how.get(r.supplier_id)?.order_method === "website" && !robotSiteFor(how.get(r.supplier_id)?.order_target, !!how.get(r.supplier_id)?.robot_staff) && !!robotSiteOf(how.get(r.supplier_id)?.order_target), autoPlace: !!how.get(r.supplier_id)?.robot_auto_place, robotStaff: !!how.get(r.supplier_id)?.robot_staff,
      // basket stage 2. canAuto: Crew itself can send this supplier's order (text, email, or a site whose order button it presses) — a WhatsApp / by-hand supplier cannot go automatically
      ...((h: any) => ({ remindAt: h?.remind_at ?? null, autoAt: h?.auto_at ?? null, autoOn: !!h?.auto_on, noCancel: h?.no_cancel ?? !!h?.next_only,
        canAuto: h?.order_method === "sms" ? !!h.order_target : h?.order_method === "email" ? !!r.order_email
          : h?.order_method === "website" && !!h.robot_auto_place && ROBOT_PLACE.has(robotSiteFor(h.order_target, !!h.robot_staff) ?? "") }))(how.get(r.supplier_id)),
      standingOn: !!how.get(r.supplier_id)?.standing_on, standingSkips: skips.filter(k => k.supplier_id === r.supplier_id).map(k => ({ day: k.day as string, by: (k.name as string | null) ?? null, at: k.at as string })),
      // switched off for a while: nothing is filled; who did it and when is said on the sheet
      standingPaused: !!how.get(r.supplier_id)?.standing_paused, standingPausedBy: (how.get(r.supplier_id)?.standing_paused_name as string | null) ?? null, standingPausedAt: (how.get(r.supplier_id)?.standing_paused_at as string | null) ?? null,
      nextOnly: !!how.get(r.supplier_id)?.next_only, cutoff: how.get(r.supplier_id)?.cutoff ?? null, // the delivery day cannot be chosen: the sheet says when the order arrives
      minOrder: numOrNull(how.get(r.supplier_id)?.min_order), freightBelow: numOrNull(how.get(r.supplier_id)?.freight_below), freightFee: numOrNull(how.get(r.supplier_id)?.freight_fee), accountNo: how.get(r.supplier_id)?.account_no ?? null, whatsappLink: how.get(r.supplier_id)?.whatsapp_link ?? null,
      // prevOrderDate is the day of the record "last N" comes from: an order sent from Crew (prevFromCrew) or else an invoice — an invoice day is not an order day
      prevOrderDate: prevOf(r.supplier_id)?.day ?? null, prevFromCrew: !!prevOf(r.supplier_id)?.fromCrew, lastCrewOrder: crew.get(r.supplier_id)?.day ?? null,
      // an order has gone today (any way of sending; status sent — not failed, cancelled or still on its way): the time it went, Sydney "HH:MM"
      orderedToday: crew.get(r.supplier_id)?.day === sydneyToday() ? crew.get(r.supplier_id)!.hm ?? null : null, items: [] }).get(r.supplier_id)!;
    const conv = convOf(r);
    const staff = !!conv.staffPer; // staff count in their own unit (e.g. fillets); invoices are converted to it
    const unit = staff ? conv.staffUnit : r.last_unit ?? r.unit;
    const h = hint(r.id);
    const prev = prevOf(r.supplier_id), pq = prev?.qty.get(r.id);
    const hintIn = (v: number | null) => (v == null || !staff ? v : (x => x == null ? null : Math.round(x * 10) / 10)(invoiceToStaff(v, conv, true)));
    sup.items.push({
      productId: r.id, note: r.order_hint ?? null, basket: basket.get(r.id) ?? null, later: later.get(r.id) ?? null, standing: standing.get(r.id) ?? null, photoUrl: r.photo_url, price: r.last_price == null ? null : priceToStaff(Number(r.last_price), conv), lastOrdered: r.last_ordered, pinnedOn: r.pinned_on, exRatio: r.ex_ratio == null ? null : Number(r.ex_ratio), gstRate: r.gst_rate == null ? null : Number(r.gst_rate),
      prevQty: pq == null ? null : prev!.fromCrew ? orderToStaff(pq, conv) : invoiceToStaff(pq, conv), name: r.nickname || r.name, officialName: r.nickname ? r.name : null, unit, groupName: r.group_name, lastDate: r.last_date,
      orderUnit: staff ? conv.orderUnit : null, staffPer: staff ? conv.staffPer : null,
      pack: staff ? null : r.pack_qty > 0 && r.pack_unit ? { qty: Number(r.pack_qty), unit: r.pack_unit } : parsePack(r.raw_description ?? r.name, unit),
      termWeekly: r.term_weekly == null ? null : Number(r.term_weekly),
      holidayWeekly: r.holiday_weekly == null ? null : Number(r.holiday_weekly),
      hintTerm: hintIn(h.TERM), hintHoliday: hintIn(h.HOLIDAY),
      stock: r.stock_qty == null ? null : Number(r.stock_qty), stockAt: r.stock_at, stockBy: r.stock_by,
      // shortcut: no price for a pick counted in a staff unit (e.g. fillets), convert like `price` above if one is ever picked
      pickedOther: r.picked_other ? ((k: any) => ({ name: k.name as string, supplier: k.supplier as string, price: k.staff || k.price == null ? null : Number(k.price),
        pack: k.staff ? null : k.pack_qty > 0 && k.pack_unit ? { qty: Number(k.pack_qty), unit: k.pack_unit } : parsePack(k.raw, k.unit) }))(r.picked_other) : null,
    });
  }
  const [hb] = ((await db.execute(sql`SELECT seen_at FROM order_robot_heartbeat WHERE id = 'mac'`)) as any).rows;
  const [me] = ((await db.execute(sql`SELECT order_name FROM stores WHERE id = ${storeId}`)) as any).rows;
  const blocks = Array.from(suppliers.values()).map(b => ({ ...b, heldDay: held.get(b.supplierId) ?? null, waits: null as { kind: "fold" | "second"; day: string; /** second: the earlier order is not confirmed as placed */ unclear?: boolean } | null,
      laterDays: Array.from(laterBy.get(b.supplierId) ?? []).sort().map(([day, items]) => ({ day, items, sendOn: sendDayFor(day, b) })) }));
  // items in the basket while an order for the same delivery exists: they go only when a person chooses (the band on the supplier's page; the automatic send leaves them)
  await Promise.all(blocks.filter(b => (b.items as any[]).some(i => i.basket)).map(async b => {
    const m = await orderMeets(storeId, b.supplierId, (b as any).nextOnly ? null : b.heldDay).catch(e => { console.error("order meets:", e); return null; });
    if (m && m.kind !== "busy") b.waits = { kind: m.kind, day: m.day, ...(m.kind === "second" ? { unclear: m.unclear } : {}) };
  }));
  return { season, weekStart: thisWeek, today: sydneyToday(), orderName: (me?.order_name as string | null) ?? null, suppliers: blocks, robotSeenAt: hb?.seen_at ?? null, senders: await senderNames(storeId).catch(() => null) };
}

export async function setPhoto(productId: string, url: string) {
  const r: any = await db.execute(sql`UPDATE supplier_products SET photo_url = ${url} WHERE id = ${productId} RETURNING id`);
  return (r.rows ?? r).length > 0;
}

/** "+" on an inactive item: back in the order list for another month. */
export async function pinItem(storeId: string, productId: string) {
  await db.execute(sql`
    INSERT INTO ordering_pins (store_id, product_id, pinned_at) VALUES (${storeId}, ${productId}, now())
    ON CONFLICT (store_id, product_id) DO UPDATE SET pinned_at = now()`);
}

export async function setUsage(storeId: string, productId: string, termWeekly: number | null, holidayWeekly: number | null) {
  if (termWeekly == null && holidayWeekly == null) {
    await db.execute(sql`DELETE FROM ordering_usage WHERE store_id = ${storeId} AND product_id = ${productId}`);
    return;
  }
  await db.execute(sql`
    INSERT INTO ordering_usage (store_id, product_id, term_weekly, holiday_weekly, updated_at)
    VALUES (${storeId}, ${productId}, ${termWeekly}, ${holidayWeekly}, now())
    ON CONFLICT (store_id, product_id) DO UPDATE SET term_weekly = EXCLUDED.term_weekly, holiday_weekly = EXCLUDED.holiday_weekly, updated_at = now()`);
}

// kind "delivery" = days the goods arrive (drives the suggestion), "order" = days the order is placed
export async function setOrderDays(storeId: string, supplierId: string, days: number[], kind: "delivery" | "order" = "delivery") {
  const col = sql.raw(kind === "order" ? "place_days" : "order_days");
  await db.execute(sql`
    INSERT INTO ordering_supplier_settings (store_id, supplier_id, cover_weeks, ${col})
    VALUES (${storeId}, ${supplierId}, NULL, ${days.length ? sql`ARRAY[${sql.join(days.map(d => sql`${d}`), sql`, `)}]::int[]` : sql`NULL`})
    ON CONFLICT (store_id, supplier_id) DO UPDATE SET ${col} = EXCLUDED.${col}`);
}

/**
 * Who we are to suppliers: the store's name on orders (no supplierId), or, at one supplier, our
 * customer number / the WhatsApp link for questions about an order. Empty clears.
 * "short" / "about" are the supplier's own (every store): how the phone order screen shows it, nothing else.
 */
export async function setOrderIdent(storeId: string, supplierId: string | null, value: string | null, field: "account" | "whatsapp" | "short" | "about" = "account") {
  const col = sql.raw(field === "whatsapp" ? "whatsapp_link" : "account_no");
  if (!supplierId) await db.execute(sql`UPDATE stores SET order_name = ${value} WHERE id = ${storeId}`);
  else if (field === "short" || field === "about") await db.execute(sql`UPDATE suppliers SET ${sql.raw(field === "short" ? "short_name" : "tagline")} = ${value} WHERE id = ${supplierId}`);
  else await db.execute(sql`
    INSERT INTO ordering_supplier_settings (store_id, supplier_id, cover_weeks, ${col}) VALUES (${storeId}, ${supplierId}, NULL, ${value})
    ON CONFLICT (store_id, supplier_id) DO UPDATE SET ${col} = EXCLUDED.${col}`);
}

export const ORDER_METHODS = ["sms", "website", "email", "ordermentum"] as const;
// password: undefined keeps the saved one, "" clears it, anything else is sealed; it is never read back to a screen
export async function setOrderMethod(storeId: string, supplierId: string, m: { method: string | null; target: string | null; login: string | null; password?: string }) {
  const pw = m.password === undefined ? undefined : m.password === "" ? null : seal(m.password);
  await db.execute(sql`
    INSERT INTO ordering_supplier_settings (store_id, supplier_id, cover_weeks, order_method, order_target, order_login, order_password)
    VALUES (${storeId}, ${supplierId}, NULL, ${m.method}, ${m.target}, ${m.login}, ${pw ?? null})
    ON CONFLICT (store_id, supplier_id) DO UPDATE SET order_method = EXCLUDED.order_method, order_target = EXCLUDED.order_target, order_login = EXCLUDED.order_login,
      order_password = CASE WHEN ${pw !== undefined} THEN EXCLUDED.order_password ELSE ordering_supplier_settings.order_password END`);
}

const numOrNull = (v: any) => (v == null ? null : Number(v));
/** The supplier's minimum order and its freight rule, both ex GST; null clears. */
export async function setOrderMin(storeId: string, supplierId: string, m: { minOrder: number | null; freightBelow: number | null; freightFee: number | null }) {
  await db.execute(sql`
    INSERT INTO ordering_supplier_settings (store_id, supplier_id, cover_weeks, min_order, freight_below, freight_fee)
    VALUES (${storeId}, ${supplierId}, NULL, ${m.minOrder}, ${m.freightBelow}, ${m.freightFee})
    ON CONFLICT (store_id, supplier_id) DO UPDATE SET min_order = EXCLUDED.min_order, freight_below = EXCLUDED.freight_below, freight_fee = EXCLUDED.freight_fee`);
}

export async function setCoverWeeks(storeId: string, supplierId: string, coverWeeks: number) {
  await db.execute(sql`
    INSERT INTO ordering_supplier_settings (store_id, supplier_id, cover_weeks)
    VALUES (${storeId}, ${supplierId}, ${coverWeeks})
    ON CONFLICT (store_id, supplier_id) DO UPDATE SET cover_weeks = EXCLUDED.cover_weeks`);
}

// ── C-3: sending an order by email ─────────────────────────────────────────

export type OrderLineInput = { productId: string; qty: number; stock?: number | null };
const EMAIL_RE = /^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/;
export const validEmail = (e: string) => EMAIL_RE.test(e.trim());

export async function setOrderEmail(supplierId: string, email: string | null) {
  await db.execute(sql`UPDATE suppliers SET order_email = ${email} WHERE id = ${supplierId}`);
}

/** The email a supplier would get. Products must belong to that supplier; zero-qty lines are dropped. */
/** deliverOn: the day staff asked for (YYYY-MM-DD). inText = false keeps it out of the text: an order nobody is sent (robot, recorded by hand). */
export async function buildOrderEmail(storeId: string, supplierId: string, lines: OrderLineInput[], note: string | null, senderId: string | null, deliverOn: string | null = null, inText = true) {
  const [store] = ((await db.execute(sql`SELECT name, order_name, body_aliases FROM stores WHERE id = ${storeId}`)) as any).rows;
  // the store's own email setting (Order by: Email) wins over the older supplier-wide order email
  const [sup] = ((await db.execute(sql`
    SELECT s.name, o.account_no, o.whatsapp_link, coalesce(CASE WHEN o.order_method = 'email' THEN o.order_target END, s.order_email) AS order_email
    FROM suppliers s LEFT JOIN ordering_supplier_settings o ON o.supplier_id = s.id AND o.store_id = ${storeId} WHERE s.id = ${supplierId}`)) as any).rows;
  if (!store || !sup) throw new Error("Unknown store or supplier");
  const wanted = lines.filter(l => l.qty > 0);
  if (!wanted.length) throw new Error("Nothing to order");
  const ids = wanted.map(l => l.productId);
  const prods = new Map<string, any>(((await db.execute(sql`
    SELECT p.id, coalesce(p.raw_description, p.name) AS name, p.sku, p.unit, p.staff_unit, p.staff_per, p.order_unit, p.weighed, p.unit_kg, -- the supplier's own wording, not the owner's rename
           (SELECT x.unit FROM product_prices x WHERE x.product_id = p.id AND x.store_id = ${storeId} ORDER BY x.price_date DESC LIMIT 1) AS last_unit
    FROM supplier_products p WHERE p.supplier_id = ${supplierId} AND p.id IN (${sql.join(ids.map(id => sql`${id}`), sql`, `)})`)) as any).rows
    .map((r: any) => [r.id, r]));
  if (prods.size !== new Set(ids).size) throw new Error("A product does not belong to this supplier");
  const tradingAs = (store.body_aliases ?? [])[0];
  const storeLabel = store.order_name?.trim() || (tradingAs ? `${store.name} (${tradingAs})` : store.name); // the name suppliers know us by
  const today = new Intl.DateTimeFormat("en-AU", { timeZone: "Australia/Sydney", day: "numeric", month: "short", year: "numeric" }).format(new Date());
  const items = wanted.map(l => {
    const p = prods.get(l.productId);
    const conv = convOf(p); // staff typed their unit (e.g. 4 fillets); the supplier gets theirs (2 fish)
    return { productId: l.productId, name: p.name as string, sku: (p.sku as string | null) ?? null, unit: (conv.staffPer ? conv.orderUnit ?? p.unit : p.last_unit ?? p.unit) as string | null,
      qty: staffToOrder(l.qty, conv), stock: l.stock ?? null };
  });
  const body = orderText({ store: storeLabel, acc: sup.account_no ?? null, items, note, whatsapp: sup.whatsapp_link ?? null, deliverOn: inText ? deliverOn : null });
  return { deliverOn, to: (sup.order_email as string | null) ?? null, subject: `Order - ${storeLabel} - ${today}`, body, items, store: storeLabel as string, acc: (sup.account_no as string | null) ?? null, whatsapp: (sup.whatsapp_link as string | null) ?? null };
}

/**
 * Save the order, then send it. send = null records an order the manager copied
 * into Ordermentum / a text message themselves (channel manual). A failed send is
 * kept (status failed) so nothing is lost and it can be retried.
 */
export async function sendOrder(storeId: string, supplierId: string, lines: OrderLineInput[], note: string | null, senderId: string | null,
  send: ((m: { to: string; subject: string; text: string }) => Promise<void>) | null, deliverOn: string | null = null, answer: Answer | null = null) {
  const m = await meet(storeId, supplierId, send ? "email" : "manual", lines, deliverOn, answer);
  const mail = await buildOrderEmail(storeId, supplierId, m.lines, note, senderId, deliverOn, !!send);
  if (send && (!mail.to || !validEmail(mail.to))) throw new Error("This supplier has no order email yet");
  const o = await saveOrder(storeId, supplierId, mail, note, senderId, send ? "sending" : "sent", send ? "email" : "manual", null, null, m);
  if (!send) return { id: o.id as string, status: "sent" as const };
  try {
    await send({ to: mail.to!, subject: mail.subject, text: mail.body });
    await db.execute(sql`UPDATE purchase_orders SET status = 'sent', sent_at = now() WHERE id = ${o.id}`);
    return { id: o.id as string, status: "sent" as const };
  } catch (e: any) {
    await db.execute(sql`UPDATE purchase_orders SET status = 'failed', error = ${String(e?.message ?? e).slice(0, 500)} WHERE id = ${o.id}`);
    return { id: o.id as string, status: "failed" as const, error: String(e?.message ?? e) };
  }
}

async function saveOrder(storeId: string, supplierId: string, mail: Awaited<ReturnType<typeof buildOrderEmail>>, note: string | null, senderId: string | null,
  status: string, channel: string, site: string | null, toPhone: string | null, m: Awaited<ReturnType<typeof meet>>) {
  return db.transaction(async tx => {
    // one send at a time per supplier, and only into the state it was decided for: two phones pressing together (or one twice) make one order —
    // the later one is held back with the state as it is now (the transaction's lock is let go when it ends)
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`order:${storeId}:${supplierId}`}))`);
    const now = await m.again();
    if (now.stamp !== m.stamp) throw new OrderHeld(now.met ?? { kind: "busy", why: "Crew is ordering this now", day: now.day, stamp: now.stamp });
    const line = (id: string) => Promise.all(mail.items.map(i => tx.execute(sql`
      INSERT INTO purchase_order_lines (order_id, product_id, name, sku, unit, qty, stock)
      VALUES (${id}, ${i.productId}, ${i.name}, ${i.sku}, ${i.unit}, ${i.qty}, ${i.stock})`)));
    if (!m.into) {
      const [o] = ((await tx.execute(sql`
        INSERT INTO purchase_orders (store_id, supplier_id, status, channel, to_email, to_phone, subject, body, note, sent_by, sent_at, robot_site, deliver_on)
        VALUES (${storeId}, ${supplierId}, ${status}, ${channel}, ${channel === "email" ? mail.to : null}, ${toPhone}, ${mail.subject}, ${mail.body}, ${note?.trim() || null}, ${senderId}, ${status === "sent" ? sql`now()` : null}, ${site}, ${mail.deliverOn})
        RETURNING id`)) as any).rows;
      await line(o.id);
      return o as { id: string };
    }
    // the waiting order itself is changed (combined, or replaced by this one): the same record, its lines the chosen ones, and it runs again from the start.
    // Only while nothing has been pressed for it; the ordering computer taking it at this very moment wins (then: wait and send again).
    const got = ((await tx.execute(sql`UPDATE purchase_orders SET status = ${status}, subject = ${mail.subject}, body = ${mail.body}, note = coalesce(${note?.trim() || null}, note), sent_by = coalesce(${senderId}, sent_by),
        sent_at = ${status === "sent" ? sql`now()` : null}, to_email = ${channel === "email" ? mail.to : null}, to_phone = ${toPhone}, attempts = 0, next_try_at = now(),
        error = NULL, stop_reason = NULL, left_out = NULL, last_alert_at = NULL, auto_result = NULL, basket = ${JSON.stringify(m.lines.map(l => ({ productId: l.productId, qty: l.qty })))}::jsonb
      WHERE id = ${m.into} AND channel = ${channel} AND status IN ('queued', 'failed', 'in_cart') AND place_pressed_at IS NULL AND press_note IS NULL RETURNING id`)) as any).rows;
    if (!got.length) throw new OrderHeld({ kind: "busy", why: "Crew is ordering this now", day: now.day, stamp: now.stamp });
    await tx.execute(sql`DELETE FROM purchase_order_lines WHERE order_id = ${m.into}`);
    await line(m.into);
    return { id: m.into };
  });
}

/**
 * A failed email / text order: send the saved text again, or drop it. The status is claimed first,
 * so two taps can't send twice. Nothing is rebuilt: the supplier gets what staff saw.
 */
export async function retryOrder(storeId: string, id: string, drop: boolean,
  mail: (m: { to: string; subject: string; text: string }) => Promise<void>,
  text: (to: string, text: string, ref: string) => Promise<{ ok: true } | { ok: false; error: string }>) {
  const [o] = ((await db.execute(sql`UPDATE purchase_orders SET status = ${drop ? "cancelled" : "sending"}
    WHERE id = ${id} AND store_id = ${storeId} AND channel IN ('email', 'sms') AND status = 'failed'
    RETURNING channel, to_email, to_phone, subject, body`)) as any).rows;
  // the same press again (a second tap, a second phone): it is already as asked — say so, send nothing twice
  if (!o) return orderNow(storeId, id, drop ? ["cancelled"] : ["sending", "sent"], "channel IN ('email', 'sms')");
  if (drop) { await basketBack(id); return { status: "cancelled" as const }; }
  try {
    if (o.channel === "sms") { const r = await text(o.to_phone, o.body, id); if (!r.ok) throw new Error(r.error); }
    else await mail({ to: o.to_email, subject: o.subject, text: o.body });
    await db.execute(sql`UPDATE purchase_orders SET status = 'sent', sent_at = now(), error = NULL WHERE id = ${id}`);
    return { status: "sent" as const };
  } catch (e: any) {
    await db.execute(sql`UPDATE purchase_orders SET status = 'failed', error = ${String(e?.message ?? e).slice(0, 500)} WHERE id = ${id}`);
    return { status: "failed" as const, error: String(e?.message ?? e) };
  }
}

// ── C: one supplier + one delivery day = one live order (owner, 2026-12-10; shared/orderLive) ──

/** A send that must not go as asked: Crew is busy with this supplier's order, or an order for the same delivery exists and the person has not chosen (for the state as it is now). Nothing was saved. */
export class OrderHeld extends Error {
  constructor(public live: Met) { super(live.kind === "busy" ? live.why : live.kind === "fold" ? "An order for this delivery is already waiting" : "This supplier already has an order for this delivery"); }
}
/** What a new order for this supplier would meet. day: the delivery day it is for ('' = none named). met: the verdict with what the screen shows (the earlier order, and the stamp an answer must carry). */
export async function orderLive(storeId: string, supplierId: string, channel: "robot" | "email" | "sms" | "manual", deliverOn: string | null): Promise<{ day: string; live: Live; stamp: string; met: Met | null }> {
  const [how] = ((await db.execute(sql`SELECT next_only, cutoff, order_days FROM ordering_supplier_settings WHERE store_id = ${storeId} AND supplier_id = ${supplierId}`)) as any).rows;
  // as queueRobotOrder: a next-delivery-only supplier's website order is for the arrival day, whatever was asked
  const day = channel === "robot" && how?.next_only ? arrivalDay(new Date(), how.cutoff ?? null, (how.order_days ?? []).map(Number)) : deliverOn ?? "";
  const rows: Array<LiveRow & { b: string }> = ((await db.execute(sql`
    SELECT id, status, channel, (((created_at AT TIME ZONE 'UTC') AT TIME ZONE 'Australia/Sydney')::date)::text AS made,
           (place_pressed_at IS NOT NULL OR press_note IS NOT NULL OR coalesce(site_check->>'state' IN ('found', 'cannot_tell') OR ${CHECKING}, false)) AS pressed, error IS NOT NULL AS error, coalesce(status IN ('queued', 'failed', 'in_cart') AND ${ASKED}, false) AS asked, basket IS NOT NULL AS "hasBasket", md5(coalesce(basket::text, '')) AS b,
           -- an open next-delivery order is for whatever the next delivery is now (its arrival day is worked out again when it runs)
           CASE WHEN channel = 'robot' AND expect_day IS NOT NULL AND status IN ('queued', 'failed', 'in_cart') AND place_pressed_at IS NULL AND press_note IS NULL THEN ${day}
                ELSE coalesce(deliver_on::text, expect_day::text, '') END AS day
    FROM purchase_orders WHERE store_id = ${storeId} AND supplier_id = ${supplierId} AND status <> 'cancelled' AND created_at > now() - interval '30 days' ORDER BY created_at DESC`)) as any).rows;
  const live = liveFor(rows, channel, day, sydneyToday());
  // any change to this supplier's recent orders makes a new stamp: an answer given to an older state is not carried out
  const stamp = createHash("md5").update(rows.map(r => `${r.id}:${r.status}:${r.pressed}:${r.b}`).join("|")).digest("hex");
  return { day, live, stamp, met: live && { ...live, day, stamp, ...(live.kind === "busy" ? {} : { was: await wasOf(live.id) }) } };
}
/** The same, for a supplier as it is set up now (what the sheet and the check screen ask). */
export async function orderMeets(storeId: string, supplierId: string, deliverOn: string | null) {
  const [how] = ((await db.execute(sql`SELECT order_method FROM ordering_supplier_settings WHERE store_id = ${storeId} AND supplier_id = ${supplierId}`)) as any).rows;
  return (await orderLive(storeId, supplierId, how?.order_method === "website" ? "robot" : how?.order_method === "sms" ? "sms" : how?.order_method === "email" ? "email" : "manual", deliverOn)).met;
}
/** The earlier order as the person compares it: what Crew put into it, in the order sheet's units. */
async function wasOf(id: string): Promise<Was> {
  const [o] = ((await db.execute(sql`SELECT o.status, o.supplier_order_no AS no, coalesce(o.sent_at, o.created_at) AS at, o.basket, (SELECT coalesce(nullif(e.nickname, ''), e.first_name) FROM employees e WHERE e.id = o.sent_by) AS by
    FROM purchase_orders o WHERE o.id = ${id}`)) as any).rows;
  // shortcut: an order with no basket (made before baskets, or recorded by hand from a typed list) shows its lines in the supplier's units, convert with orderToStaff if those ever differ on screen
  const lines = ((await db.execute(o?.basket
    ? sql`SELECT p.id AS "productId", coalesce(nullif(p.nickname, ''), p.name) AS name, (x->>'qty')::float AS qty FROM jsonb_array_elements(${JSON.stringify(o.basket)}::jsonb) x JOIN supplier_products p ON p.id = x->>'productId' ORDER BY 2`
    : sql`SELECT l.product_id AS "productId", l.name, l.qty::float AS qty FROM purchase_order_lines l WHERE l.order_id = ${id} ORDER BY 2`)) as any).rows;
  return { status: o?.status ?? "", no: o?.no ?? null, by: o?.by ?? null, at: utcIso(o?.at), lines };
}
/** Before an order is saved: refuse (OrderHeld), or the lines to send and the waiting order they go into. An order for the same delivery is never met silently — only with the person's answer to the state as it is. */
async function meet(storeId: string, supplierId: string, channel: "robot" | "email" | "sms" | "manual", lines: OrderLineInput[], deliverOn: string | null, answer: Answer | null) {
  const again = () => orderLive(storeId, supplierId, channel, deliverOn);
  const { live, stamp, met } = await again();
  if (!live) return { lines, into: null, stamp, again }; // the first order for this delivery: nothing to ask
  if (!answerFits(live, stamp, answer)) throw new OrderHeld(met!);
  if (answer.how === "extra") return { lines, into: null, stamp, again };
  const was = answer.how === "combine" ? met!.was!.lines : [];
  return { lines: combine(was, lines).map(l => ({ ...l, stock: lines.find(x => x.productId === l.productId)?.stock ?? null })), into: answer.id, stamp, again };
}

// ── Text-message orders (Crew's Guni number) ───────────────────────────────

/** The order as a short text: the supplier's own wording and codes, the store, the note, who sent it. */
export const orderSmsText = (mail: Awaited<ReturnType<typeof buildOrderEmail>>, note: string | null) =>
  orderText({ store: mail.store, acc: mail.acc, items: mail.items, note, sms: true, whatsapp: mail.whatsapp, deliverOn: mail.deliverOn });

/** Where this store texts the supplier (Settings → order by SMS). */
async function smsTarget(storeId: string, supplierId: string) {
  const [how] = ((await db.execute(sql`SELECT order_method, order_target FROM ordering_supplier_settings WHERE store_id = ${storeId} AND supplier_id = ${supplierId}`)) as any).rows;
  return how?.order_method === "sms" && how.order_target ? (how.order_target as string) : null;
}

export async function previewOrderSms(storeId: string, supplierId: string, lines: OrderLineInput[], note: string | null, senderId: string | null, deliverOn: string | null = null) {
  const mail = await buildOrderEmail(storeId, supplierId, lines, note, senderId, deliverOn);
  return { to: await smsTarget(storeId, supplierId), text: orderSmsText(mail, note) };
}

/** Save the order, then text it. A failed text is kept (status failed) so nothing is lost. */
export async function sendOrderSms(storeId: string, supplierId: string, lines: OrderLineInput[], note: string | null, senderId: string | null,
  send: (to: string, text: string, ref: string) => Promise<{ ok: true } | { ok: false; error: string }>, deliverOn: string | null = null, answer: Answer | null = null) {
  const to = await smsTarget(storeId, supplierId);
  if (!to) throw new Error("This supplier has no order phone number yet (Settings → order by SMS)");
  const m = await meet(storeId, supplierId, "sms", lines, deliverOn, answer);
  const mail = await buildOrderEmail(storeId, supplierId, m.lines, note, senderId, deliverOn);
  const text = orderSmsText(mail, note);
  const o = await saveOrder(storeId, supplierId, { ...mail, body: text }, note, senderId, "sending", "sms", null, to, m);
  const r = await send(to, text, o.id);
  if (r.ok) { await db.execute(sql`UPDATE purchase_orders SET status = 'sent', sent_at = now() WHERE id = ${o.id}`); return { id: o.id, status: "sent" as const }; }
  await db.execute(sql`UPDATE purchase_orders SET status = 'failed', error = ${r.error.slice(0, 500)} WHERE id = ${o.id}`);
  return { id: o.id, status: "failed" as const, error: r.error };
}

// ── Website orders: the Mac order robot fills the supplier's cart ─────────

const ROBOT_STALE_MIN = 20;  // a job "working" longer than this went wrong; safe to run again (the robot only tops the cart up to the order)
const ROBOT_TRIES = 3;        // script tries before it needs a person
const OUTSIDE_RETRY_MIN = 12; // B: while the supplier's site is not answering (contract: 10–15 minutes)
const ROBOT_RETRY_MIN = 3;
const ROBOT_DOWN_MIN = 10;    // no "alive" signal this long while orders wait → tell people
const ALERT_EVERY_MIN = 60; // "again every hour until sorted", where the owner chose it (Settings → Notifications)

/** Staff hand a website order to the robot. Every line needs the supplier's code, so it never guesses by name. */
export async function queueRobotOrder(storeId: string, supplierId: string, lines: OrderLineInput[], note: string | null, senderId: string | null, owner = false, deliverOn: string | null = null, answer: Answer | null = null) {
  const [how] = ((await db.execute(sql`SELECT order_method, order_target, robot_staff, next_only, cutoff, order_days FROM ordering_supplier_settings WHERE store_id = ${storeId} AND supplier_id = ${supplierId}`)) as any).rows;
  // next delivery only: no day is asked for (the site's next day applies); the day Crew told the person goes with the job instead
  const expectDay = how?.next_only ? arrivalDay(new Date(), how.cutoff ?? null, (how.order_days ?? []).map(Number)) : null;
  if (expectDay) deliverOn = null;
  const site = how?.order_method === "website" ? (owner ? robotSiteOf(how.order_target) : robotSiteFor(how.order_target, !!how.robot_staff)) : null; // the owner may try a script before staff get it
  if (!site) throw new Error("Crew can't order from this supplier's website yet");
  const m = await meet(storeId, supplierId, "robot", lines, deliverOn, answer);
  const mail = await buildOrderEmail(storeId, supplierId, m.lines, note, senderId, deliverOn, false); // the robot picks the day on the site
  const noCode = mail.items.filter(i => !i.sku?.trim());
  if (noCode.length) throw new Error(`No supplier code for: ${noCode.map(i => i.name).join(", ")}`);
  const o = await saveOrder(storeId, supplierId, mail, note, senderId, "queued", "robot", site, null, m);
  if (expectDay) await db.execute(sql`UPDATE purchase_orders SET expect_day = ${expectDay}::date WHERE id = ${o.id}`);
  return { id: o.id, status: "queued" as const };
}

/** A job nobody finished: "working" / "clearing" longer than ROBOT_STALE_MIN goes back to be run again, or to a person after ROBOT_TRIES. */
async function staleJobs() {
  await db.execute(sql`UPDATE purchase_orders SET attempts = attempts + 1,
      status = CASE WHEN attempts + 1 >= ${ROBOT_TRIES} THEN 'failed' ELSE 'queued' END, next_try_at = now(),
      error = 'The order did not finish in time', stop_reason = '{"reason":"site_down","who":"retry","ordered":"no"}'::jsonb
    WHERE channel = 'robot' AND status = 'working' AND robot_claimed_at < now() - make_interval(mins => ${ROBOT_STALE_MIN})`);
  await db.execute(sql`UPDATE purchase_orders SET attempts = attempts + 1, next_try_at = now(),
      status = CASE WHEN attempts + 1 >= ${ROBOT_TRIES} THEN 'cancel_failed' ELSE 'cancelling' END
    WHERE channel = 'robot' AND status = 'clearing' AND robot_claimed_at < now() - make_interval(mins => ${ROBOT_STALE_MIN})`);
  await settleOnList().catch(e => console.error("on-list answers not settled:", e));
}
// ── E: "Ordered on site" is confirmed by the supplier's own order list (askOnList writes site_check; docs/rooms/order-robot-contract.md) ──
const OPEN = sql`('in_cart', 'failed', 'queued', 'placing')`;
/** their list is being read for this order (shared onListChecking): nothing else may happen to it meanwhile */
const CHECKING = sql`(site_check->>'state' = 'asked' OR (site_check->>'state' = 'not_found' AND coalesce((site_check->>'reads')::int, 0) < 2))`;
/** D: their list shows an order Crew did not send, and the owner has not answered: until then this order is not sent again — by a person, by Crew's own retries, or by the automatic send (owner, 2026-12-18) */
const ASKED = sql`(site_candidate->>'no' IS NOT NULL AND site_candidate->>'answer' IS NULL)`;
/** Acts on the answers: found = ordered, with their number. Not on the list = one more read five minutes later (a list can lag), then it stays not ordered. No answer in ten minutes = cannot tell. */
async function settleOnList() {
  await db.execute(sql`UPDATE purchase_orders SET status = 'sent', sent_at = now(), supplier_order_no = coalesce(supplier_order_no, nullif(site_check->>'no', '')), stop_reason = NULL, error = NULL
    WHERE channel = 'robot' AND site_check->>'state' = 'found' AND status IN ${OPEN}`);
  await db.execute(sql`UPDATE purchase_orders SET site_check = site_check || jsonb_build_object('state', 'cannot_tell', 'at', to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'), 'why', 'Their order list could not be read in time')
    WHERE channel = 'robot' AND site_check->>'state' = 'asked' AND (site_check->>'askedAt')::timestamptz < now() - interval '10 minutes'`);
  for (const o of ((await db.execute(sql`SELECT id FROM purchase_orders WHERE channel = 'robot' AND status IN ${OPEN} AND site_check->>'state' = 'not_found'
      AND coalesce((site_check->>'reads')::int, 0) < 2 AND (site_check->>'at')::timestamptz < now() - interval '5 minutes'`)) as any).rows) await askOnList(o.id);
}
/** The robot asks for work: oldest due queued job, or nothing. Also its "still alive" signal. */
export async function claimRobotJob(info: string | null) {
  await db.execute(sql`INSERT INTO order_robot_heartbeat (id, seen_at, info) VALUES ('mac', now(), ${info}) ON CONFLICT (id) DO UPDATE SET seen_at = now(), info = ${info}`);
  await staleJobs();
  // orders to fill (queued) and cancelled ones whose items must come back out of the cart (cancelling)
  const [o] = ((await db.execute(sql`
    UPDATE purchase_orders SET status = CASE WHEN status = 'cancelling' THEN 'clearing' ELSE 'working' END, robot_claimed_at = now()
    WHERE id = (SELECT id FROM purchase_orders WHERE channel = 'robot' AND status IN ('queued', 'cancelling') AND coalesce(next_try_at, created_at) <= now() AND NOT coalesce(${CHECKING}, false) AND NOT (status = 'queued' AND coalesce(${ASKED}, false))
                ORDER BY created_at LIMIT 1 FOR UPDATE SKIP LOCKED)
    RETURNING id, store_id, supplier_id, robot_site, note, attempts, status, deliver_on::text AS deliver_on, expect_day::text AS expect_day,
              (attempts > 0 OR robot_shot IS NOT NULL OR press_note IS NOT NULL) AS again`)) as any).rows;
  if (!o) return null;
  const [how] = ((await db.execute(sql`SELECT order_target, robot_auto_place, next_only, cutoff, order_days FROM ordering_supplier_settings WHERE store_id = ${o.store_id} AND supplier_id = ${o.supplier_id}`)) as any).rows;
  // F: the arrival day Crew expects is worked out again each time the order runs (a person's Try again or Crew's own) — yesterday's day would stop at their calendar again
  if (o.expect_day && o.status === "working" && how?.next_only) {
    const d = arrivalDay(new Date(), how.cutoff ?? null, (how.order_days ?? []).map(Number));
    if (d !== o.expect_day) { await db.execute(sql`UPDATE purchase_orders SET expect_day = ${d}::date WHERE id = ${o.id}`); o.expect_day = d; }
  }
  const lines = ((await db.execute(sql`SELECT sku, name, unit, qty FROM purchase_order_lines WHERE order_id = ${o.id} ORDER BY name`)) as any).rows
    .map((l: any) => ({ code: String(l.sku).trim(), name: l.name, unit: l.unit, qty: Number(l.qty) }));
  return { id: o.id as string, kind: (o.status === "clearing" ? "clear" : "fill") as "clear" | "fill", site: o.robot_site as string, url: (how?.order_target as string | null) ?? null,
    note: (o.note as string | null) ?? null, attempt: Number(o.attempts) + 1, autoPlace: !!how?.robot_auto_place,
    deliverOn: (o.deliver_on as string | null) ?? null, // the day staff asked for on the order sheet (YYYY-MM-DD); null = earliest, as before
    expectDay: (o.expect_day as string | null) ?? null, // next-delivery-only supplier: the arrival day Crew told the person (YYYY-MM-DD). Nothing to choose on the site — stop before the order button if the site's day differs
    again: !!o.again, // this order has been run before: the robot looks at their order list first (robotWatch alreadyOrdered)
    lines };
}

/** Login for the supplier of a job the robot is working on right now (never otherwise). */
export async function robotLogin(id: string) {
  const [r] = ((await db.execute(sql`
    SELECT x.order_login, x.order_password FROM purchase_orders o
    JOIN ordering_supplier_settings x ON x.store_id = o.store_id AND x.supplier_id = o.supplier_id
    WHERE o.id = ${id} AND o.channel = 'robot' AND o.status IN ('working', 'clearing')`)) as any).rows;
  if (!r?.order_login || !r?.order_password) return null;
  return { login: r.order_login as string, password: unseal(r.order_password) };
}

/**
 * The robot reports back. placed = it pressed the supplier's own order button (auto-place on);
 * ok = the cart matches the order; otherwise it tries again a few times, then a person is needed.
 * final = trying again will not help (e.g. someone else's items already in the cart).
 */
export async function robotResult(id: string, r: { ok: boolean; placed?: boolean; final?: boolean; message: string | null; shot: string | null; why?: unknown; leftOut?: unknown }) {
  const msg = r.message?.slice(0, 500) ?? null, why = cleanStop(r.why), stop = why ? JSON.stringify(why) : null, lo = cleanLeftOut(r.leftOut), left = lo ? JSON.stringify(lo) : null;
  // a cancelled order the robot was taking back out of the cart
  const cleared: any = await db.execute(sql`
    UPDATE purchase_orders SET attempts = attempts + 1, robot_shot = coalesce(${r.shot}, robot_shot), next_try_at = now() + make_interval(mins => ${ROBOT_RETRY_MIN}), last_alert_at = NULL,
      robot_note = ${r.ok ? null : msg},
      status = CASE WHEN ${r.ok} THEN 'cancelled' WHEN ${!!r.final} OR attempts + 1 >= ${ROBOT_TRIES} THEN 'cancel_failed' ELSE 'cancelling' END
    WHERE id = ${id} AND channel = 'robot' AND status = 'clearing' RETURNING status`);
  if ((cleared.rows ?? cleared).length) return (cleared.rows ?? cleared)[0].status as string;
  // B: the cause is outside Crew (their site is not answering — never after the order button, never a refused login): no person is asked after three tries.
  // Crew keeps trying every OUTSIDE_RETRY_MIN until 30 minutes before the supplier's cut-off (none set: two hours), then it is a person's: contact the supplier.
  // The moment is fixed at the first such failure of a run of tries (a person's Try again starts a new run).
  let out: "keep" | "gaveUp" | null = null, stopNow = stop;
  if (!r.ok && !r.final && why && (why as any).outside === true) {
    const [u] = ((await db.execute(sql`SELECT coalesce(o.stop_reason->>'until', to_char(CASE WHEN s.cutoff IS NULL THEN now() + interval '2 hours' ELSE
          ((SELECT CASE WHEN n::date + s.cutoff::time <= n THEN n::date + s.cutoff::time + interval '1 day' ELSE n::date + s.cutoff::time END FROM (SELECT now() AT TIME ZONE 'Australia/Sydney' AS n) x) - interval '30 minutes') AT TIME ZONE 'Australia/Sydney' END
          AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')) AS until, (s.cutoff IS NULL) AS "noCutoff"
        FROM purchase_orders o LEFT JOIN ordering_supplier_settings s ON s.store_id = o.store_id AND s.supplier_id = o.supplier_id WHERE o.id = ${id}`)) as any).rows;
    if (u?.until) {
      out = Date.parse(u.until) > Date.now() ? "keep" : "gaveUp";
      stopNow = JSON.stringify({ ...why, until: u.until, ...(u.noCutoff ? { noCutoff: true } : {}), ...(out === "gaveUp" ? { gaveUp: true } : {}) });
    }
  }
  const res: any = await db.execute(sql`
    UPDATE purchase_orders SET attempts = attempts + 1, robot_shot = coalesce(${r.shot}, robot_shot), error = ${msg ?? (r.ok ? null : "Failed")}, stop_reason = ${stopNow}::jsonb, left_out = ${left}::jsonb,
      status = CASE WHEN ${r.ok && !!r.placed} THEN 'sent' WHEN ${r.ok} THEN 'in_cart' WHEN ${out === "keep"} THEN 'queued' WHEN ${out === "gaveUp"} THEN 'failed'
                    WHEN ${!!r.final} OR attempts + 1 >= ${ROBOT_TRIES} THEN 'failed' ELSE 'queued' END,
      sent_at = CASE WHEN ${r.ok && !!r.placed} THEN now() ELSE sent_at END,
      next_try_at = now() + make_interval(mins => ${out === "keep" ? OUTSIDE_RETRY_MIN : ROBOT_RETRY_MIN}), last_alert_at = NULL
    WHERE id = ${id} AND channel = 'robot' AND status = 'working' RETURNING status`);
  return ((res.rows ?? res)[0]?.status as string | undefined) ?? null;
}

/**
 * The supplier cancelled an order that had gone out (any way it was sent): it stops waiting for an invoice and no longer
 * counts as "last ordered" — every such rule reads status 'sent'. The reason is kept on the order.
 */
export async function supplierCancelled(storeId: string, id: string, reason: string, orderNo = "") {
  // the supplier's order number ties a later invoice to this cancelled order: what Crew has, else what the owner typed,
  // else the site order named in the stop text this order was settled from ("…cannot account for (PSF_69728)")
  const r: any = await db.execute(sql`UPDATE purchase_orders o SET status = 'cancelled', error = ${`Cancelled by supplier: ${reason}`}, last_alert_at = NULL, supplier_cancelled_at = now(),
      supplier_order_no = coalesce(o.supplier_order_no, nullif(${orderNo}, ''),
        (SELECT s.order_no FROM supplier_site_orders s WHERE s.site = o.robot_site AND position(s.order_no in coalesce(o.error, '')) > 0 ORDER BY s.order_date DESC LIMIT 1))
    WHERE o.id = ${id} AND o.store_id = ${storeId} AND o.status = 'sent' AND o.invoice_id IS NULL RETURNING o.id`);
  return (r.rows ?? r).length > 0;
}

/** The owner records that the supplier moved a placed order's delivery day (asked by message or phone). Crew's record only: nothing is done on the supplier's site. The day their site gave at order time is kept. */
export async function setDeliveryDay(storeId: string, id: string, day: string, by: string) {
  const r: any = await db.execute(sql`UPDATE purchase_orders SET
      delivery_change = jsonb_build_object('was', CASE WHEN delivery_change IS NULL THEN supplier_delivery ELSE delivery_change->>'was' END, 'by', ${by}::text, 'at', now()),
      supplier_delivery = ${day}
    WHERE id = ${id} AND store_id = ${storeId} AND status = 'sent' RETURNING id`);
  return (r.rows ?? r).length > 0;
}

/** A person closes a robot order: placed it on the site, hand it back to the robot, or cancel (with why). */
/** deliverOn, on a retry only ("Send again" on the waiting screen): a day = that day, null = no day, undefined = as it was. Same order record either way. */
export async function resolveRobotOrder(storeId: string, id: string, action: "placed" | "placed_sure" | "placed_phone" | "retry" | "cancel" | "cleared" | "candidate_yes" | "candidate_no", reason: string | null, deliverOn?: string | null, /** D: their order number the owner was shown — an answer is for that order only */ candidateNo?: string) {
  // D: their list shows an order Crew did not send, and the owner answers once. Yes = this order is that one: ordered, under their number. No = it is not; that number is not asked about again, and the order carries on.
  if (action === "candidate_yes" || action === "candidate_no") {
    const yes = action === "candidate_yes", no = candidateNo ?? "";
    const done = ((await db.execute(yes
      ? sql`UPDATE purchase_orders SET status = 'sent', sent_at = now(), supplier_order_no = site_candidate->>'no', stop_reason = NULL, error = NULL
            WHERE id = ${id} AND store_id = ${storeId} AND channel = 'robot' AND status IN ('queued', 'failed', 'in_cart') AND site_candidate->>'no' = ${no} AND site_candidate->>'answer' IS NULL AND NOT coalesce(${CHECKING}, false) RETURNING id`
      : sql`UPDATE purchase_orders SET site_candidate = site_candidate || '{"answer":"no"}'::jsonb
            WHERE id = ${id} AND store_id = ${storeId} AND channel = 'robot' AND status IN ('queued', 'failed', 'in_cart', 'working') AND site_candidate->>'no' = ${no} RETURNING id`)) as any).rows.length > 0;
    if (done) return true;
    // the same answer again (a second tap, a second phone): fine. The other answer after the first, or a question that is no longer open: the plain reason
    const [o] = ((await db.execute(sql`SELECT status, supplier_order_no, site_candidate->>'no' AS no, site_candidate->>'answer' AS answer FROM purchase_orders WHERE id = ${id} AND store_id = ${storeId} AND channel = 'robot'`)) as any).rows;
    if (yes && o?.status === "sent" && o.supplier_order_no === no) return true;
    if (o?.status === "sent") return WHY_NOT.sent;
    if (o && o.no === no && o.answer === "no") return "This was already answered: it is not this order";
    if (o && o.no !== no) return "This question is no longer open";
    return WHY_NOT[o?.status ?? ""] ?? (((await db.execute(sql`SELECT 1 FROM purchase_orders WHERE id = ${id} AND ${CHECKING}`)) as any).rows.length ? ON_LIST_CHECKING : "This order can't be changed now");
  }
  // E: "Ordered on site" does not record anything by itself — their order list is read, and the order becomes ordered when it shows there (settleOnList)
  if (action === "placed") {
    const [o] = ((await db.execute(sql`SELECT status FROM purchase_orders WHERE id = ${id} AND store_id = ${storeId} AND channel = 'robot'`)) as any).rows;
    if (o && ["in_cart", "failed", "queued", "placing"].includes(o.status)) { await askOnList(id); return true; }
  }
  // D: while the owner's question is open, Try again waits — said plainly, whichever screen pressed it
  if (action === "retry" && ((await db.execute(sql`SELECT 1 FROM purchase_orders WHERE id = ${id} AND store_id = ${storeId} AND channel = 'robot' AND status IN ('queued', 'failed', 'in_cart') AND ${ASKED}`)) as any).rows.length) return CANDIDATE_WAIT;
  const r: any = await db.execute(
    action === "cleared" ? sql`UPDATE purchase_orders SET status = 'cancelled', robot_note = NULL WHERE id = ${id} AND store_id = ${storeId} AND channel = 'robot' AND status IN ('cancel_failed', 'cancelling') RETURNING id` : // cancelling: the cart could not be emptied for them (ordering computer silent) and the person did it
    action === "placed" ? sql`SELECT id FROM purchase_orders WHERE false` : // not open any more: answered below (already ordered = fine, otherwise the reason)
    // the list could not be read and the owner has looked on the site: recorded as ordered on their word — only then
    // B: their site never answered and Crew stopped trying — the person contacted the supplier and says the order is in
    action === "placed_phone" ? sql`UPDATE purchase_orders SET status = 'sent', sent_at = now(), stop_reason = NULL, error = NULL, robot_note = 'Ordered by phone' WHERE id = ${id} AND store_id = ${storeId} AND channel = 'robot' AND status = 'failed' AND stop_reason->>'outside' = 'true' AND stop_reason->>'gaveUp' = 'true' RETURNING id` :
    action === "placed_sure" ? sql`UPDATE purchase_orders SET status = 'sent', sent_at = now(), stop_reason = NULL, error = NULL WHERE id = ${id} AND store_id = ${storeId} AND channel = 'robot' AND status IN ${OPEN} AND site_check->>'state' = 'cannot_tell' RETURNING id`
    : action === "retry" ? sql`UPDATE purchase_orders SET status = 'queued', attempts = 0, next_try_at = now(), error = NULL, stop_reason = NULL, left_out = NULL, last_alert_at = NULL, site_check = NULL, deliver_on = CASE WHEN ${deliverOn === null} THEN NULL ELSE COALESCE(${deliverOn ?? null}::date, deliver_on) END WHERE id = ${id} AND store_id = ${storeId} AND channel = 'robot' AND status IN ('failed', 'in_cart') AND NOT coalesce(${CHECKING}, false) RETURNING id`
    // cancel: nothing was added yet → done; otherwise the robot takes this order's items back out of the supplier cart
    : sql`UPDATE purchase_orders SET error = ${reason}, attempts = 0, next_try_at = now(), last_alert_at = NULL,
            status = CASE WHEN status = 'queued' THEN 'cancelled' ELSE 'cancelling' END
          -- an unclear press that is still being settled from their order list cannot be cancelled: the order may have gone, and its items would go back into the basket to be ordered again
          WHERE id = ${id} AND store_id = ${storeId} AND channel = 'robot' AND (status IN ('in_cart', 'failed', 'queued') OR (status = 'placing' AND error IS NOT NULL)) AND NOT coalesce(${CHECKING}, false) RETURNING id`);
  const done = (r.rows ?? r).length > 0;
  if (done && action === "cancel") await basketBack(id);
  if (done) return true;
  // the same press again (a second tap, a second phone looking at an older list): already as asked = fine, nothing is done twice.
  // Anything else: the plain reason, for the screen to show instead of "Couldn't save"
  const same = { retry: ["queued", "working", "placing", "sent"], placed: ["sent"], placed_sure: ["sent"], placed_phone: ["sent"], cancel: ["cancelled", "cancelling", "clearing"], cleared: ["cancelled"] }[action];
  if (await orderNow(storeId, id, same, "channel = 'robot'")) return true;
  if (((await db.execute(sql`SELECT 1 FROM purchase_orders WHERE id = ${id} AND store_id = ${storeId} AND status IN ${OPEN} AND ${CHECKING}`)) as any).rows.length) return ON_LIST_CHECKING;
  if (action === "placed_sure") return "Crew checks the supplier's order list first";
  return WHY_NOT[(await orderNow(storeId, id, Object.keys(WHY_NOT), "channel = 'robot'"))?.status ?? ""] ?? "This order can't be changed now";
}
/** Why a press on an order cannot be done at this moment — staff wording (never "robot"). The screen shows the same lines on its disabled buttons. */
export const WHY_NOT: Record<string, string> = { working: "Crew is ordering this now", placing: "Checking with the supplier", sent: "This order has already been placed", cancelled: "This order was cancelled", cancelling: "This order is being cancelled", clearing: "This order is being cancelled" };
/** The order's status when it is one of `among` (and of this store and kind), else null. */
async function orderNow(storeId: string, id: string, among: string[], kind: "channel = 'robot'" | "channel IN ('email', 'sms')") {
  const [o] = ((await db.execute(sql`SELECT status FROM purchase_orders WHERE id = ${id} AND store_id = ${storeId} AND ${sql.raw(kind)}`)) as any).rows;
  return o && among.includes(o.status) ? { status: o.status as "sent" | "sending" | "cancelled" } : null;
}

/** One-time setup: the saved login for a robot site (the route only allows it inside the owner's short setup window). */
export async function robotSetupLogin(site: string) {
  const rows: any[] = ((await db.execute(sql`SELECT order_target, order_login, order_password FROM ordering_supplier_settings
    WHERE order_method = 'website' AND order_login IS NOT NULL AND order_password IS NOT NULL`)) as any).rows;
  const r = rows.find(x => robotSiteOf(x.order_target) === site);
  return r ? { login: r.order_login as string, password: unseal(r.order_password) } : null;
}

export async function setAutoPlace(storeId: string, supplierId: string, on: boolean) {
  await db.execute(sql`UPDATE ordering_supplier_settings SET robot_auto_place = ${on} WHERE store_id = ${storeId} AND supplier_id = ${supplierId}`);
}
/** "Next delivery only" and its cut-off time of day; a blank cut-off keeps the saved one. */
export async function setDeliveryRule(storeId: string, supplierId: string, nextOnly: boolean, cutoff: string | null) {
  await db.execute(sql`INSERT INTO ordering_supplier_settings (store_id, supplier_id, next_only, cutoff) VALUES (${storeId}, ${supplierId}, ${nextOnly}, ${cutoff})
    ON CONFLICT (store_id, supplier_id) DO UPDATE SET next_only = ${nextOnly}, cutoff = COALESCE(${cutoff}, ordering_supplier_settings.cutoff)`);
}
/** The reminder time, the automatic-send time and its switch, and "placed orders cannot be cancelled". Any change restarts the day's schedule from now. */
export async function setAutoRule(storeId: string, supplierId: string, r: { remindAt: string | null; autoAt: string | null; autoOn: boolean; noCancel: boolean | null }) {
  await db.execute(sql`INSERT INTO ordering_supplier_settings (store_id, supplier_id, remind_at, auto_at, auto_on, no_cancel, sched_set_at) VALUES (${storeId}, ${supplierId}, ${r.remindAt}, ${r.autoAt}, ${r.autoOn}, ${r.noCancel}, now())
    ON CONFLICT (store_id, supplier_id) DO UPDATE SET remind_at = EXCLUDED.remind_at, auto_at = EXCLUDED.auto_at, auto_on = EXCLUDED.auto_on, no_cancel = EXCLUDED.no_cancel, sched_set_at = now()`);
}
export async function setRobotStaff(storeId: string, supplierId: string, on: boolean) {
  await db.execute(sql`UPDATE ordering_supplier_settings SET robot_staff = ${on} WHERE store_id = ${storeId} AND supplier_id = ${supplierId}`);
}

/**
 * Every few minutes: robot orders a person must act on (failed, waiting in the cart, cancelled but still in the cart,
 * or the ordering computer is off). People are told once, the way the store's notification rule says ("Order stopped or
 * did not go" / "Ordering computer is offline") — again every hour until sorted only where the owner chose that.
 * Quiet hours and the daily cap are the notification rules' own (server/notify.ts).
 */
/** D: the question has just appeared — the owner is told once per question (the store's "An order needs your answer" rule; owner only). */
async function tellCandidates() {
  const rows: any[] = ((await db.execute(sql`
    UPDATE purchase_orders o SET site_candidate = o.site_candidate || '{"told":true}'::jsonb
    WHERE o.channel = 'robot' AND o.status IN ('queued', 'failed', 'in_cart') AND ${ASKED} AND o.site_candidate->>'told' IS NULL
    RETURNING o.id, o.store_id, o.supplier_id, o.site_candidate->>'no' AS no`)) as any).rows;
  for (const o of rows) {
    const [n] = ((await db.execute(sql`SELECT coalesce(nullif(s.short_name, ''), s.name) AS supplier, (SELECT name FROM stores WHERE id = ${o.store_id}) AS store FROM suppliers s WHERE s.id = ${o.supplier_id}`)) as any).rows;
    await notify(o.store_id, "order_question", { text: candidateNotice(n?.store ?? "", n?.supplier ?? "Supplier", o.no), ref: o.id, link: () => "/admin/ordering" }).catch(e => console.error("candidate notice:", e));
  }
}
export async function alertRobotOrders() {
  await tellCandidates().catch(e => console.error("candidate notices:", e));
  const rows: any[] = ((await db.execute(sql`
    SELECT o.id, o.status, o.store_id, o.supplier_id, o.last_alert_at, coalesce(nullif(s.short_name, ''), s.name) AS supplier, st.name AS store,
           (SELECT x.cutoff FROM ordering_supplier_settings x WHERE x.store_id = o.store_id AND x.supplier_id = o.supplier_id) AS cutoff
    FROM purchase_orders o JOIN suppliers s ON s.id = o.supplier_id JOIN stores st ON st.id = o.store_id
    WHERE o.channel = 'robot' AND o.created_at > now() - interval '7 days'
      AND (o.last_alert_at IS NULL OR o.last_alert_at < now() - make_interval(mins => ${ALERT_EVERY_MIN}))
      AND (o.status IN ('failed', 'cancel_failed')
        OR (o.status = 'in_cart' AND o.robot_claimed_at < now() - interval '15 minutes')
        OR (o.status = 'placing' AND o.error IS NOT NULL) -- an unclear press the order-list reads could not settle (robotWatch settle())
        OR (o.status IN ('queued', 'working', 'cancelling', 'clearing') AND o.created_at < now() - make_interval(mins => ${ROBOT_DOWN_MIN})
            AND coalesce((SELECT seen_at FROM order_robot_heartbeat WHERE id = 'mac'), 'epoch') < now() - make_interval(mins => ${ROBOT_DOWN_MIN}))))`)) as any).rows;
  const rules = new Map<string, Awaited<ReturnType<typeof storeRules>>["rules"]>();
  for (const o of rows) {
    const offline = ["queued", "working", "cancelling", "clearing"].includes(o.status), kind = offline ? "order_offline" : "order_stopped";
    if (!rules.has(o.store_id)) rules.set(o.store_id, (await storeRules(o.store_id)).rules);
    if (o.last_alert_at && !rules.get(o.store_id)![kind].again) continue; // told once
    // one short text (fits one SMS): what is wrong + where to fix it. Staff read it, and it may go to the team's group: no "robot", no "Crew".
    const what = o.status === "cancel_failed" ? "was cancelled but is still in their cart: remove it on their site"
      : o.status === "cancelling" || o.status === "clearing" ? "was cancelled, but the ordering computer is offline: it is still in their cart"
      : o.status === "in_cart" ? "is in their cart, but the order button has not been pressed"
      : o.status === "placing" ? "may not have gone through: the order button was pressed but it is not clear. Check their order list"
      : o.status === "failed" ? "did NOT go through: it could not be added. Order by hand"
      : "has NOT gone yet: the ordering computer is offline. Order by hand";
    await notify(o.store_id, kind, { text: `[Order] ${o.store} ${o.supplier} order ${what}. Open the Order screen.`, ref: o.id, cutoff: o.cutoff,
      link: role => (role === "ADMIN" ? "/admin/ordering" : "/m/portal?dest=order") });
    await db.execute(sql`UPDATE purchase_orders SET last_alert_at = now() WHERE id = ${o.id}`);
  }
  return rows.length;
}

// ── C-4: order vs invoice ──────────────────────────────────────────────────

/**
 * The invoice for a sent order, by the rule in shared/orderMatch.ts: same supplier and store, dated the order day
 * up to a week after, not already another order's; most of the order's lines on it and the amount near
 * what Crew expects. Far-off amount → only suggested, for a person to confirm.
 */
// The supplier's site itself says which invoice an order became (supplier_site_orders.invoice_no). Rows `s` that name invoice `i`;
// the site is known from the supplier's own robot orders, so two suppliers' numbers never meet.
const siteTie = sql`SELECT 1 FROM supplier_site_orders s WHERE s.invoice_no IS NOT NULL AND upper(s.invoice_no) = upper(i.invoice_number)
  AND s.site IN (SELECT r.robot_site FROM purchase_orders r WHERE r.supplier_id = i.supplier_id AND r.robot_site IS NOT NULL)`;

async function invoiceChoice(storeId: string, o: { id: string; supplier_id: string; day: string; supplier_order_no?: string | null }) {
  // what Crew expects the order to cost (same basis as an invoice amount: latest invoice prices); unknown if a line has no price or is sold by weight
  const [t] = ((await db.execute(sql`
    SELECT count(*) AS lines, CASE WHEN bool_and(p.price IS NOT NULL AND NOT coalesce(sp.weighed, false)) THEN sum(l.qty * p.price) END AS estimate
    FROM purchase_order_lines l LEFT JOIN supplier_products sp ON sp.id = l.product_id
    LEFT JOIN LATERAL (SELECT x.unit_price AS price FROM product_prices x WHERE x.product_id = l.product_id AND x.store_id = ${storeId} AND x.unit_price IS NOT NULL ORDER BY x.price_date DESC LIMIT 1) p ON true
    WHERE l.order_id = ${o.id} AND l.qty > 0`)) as any).rows;
  const cands: MatchCand[] = ((await db.execute(sql`
    SELECT i.id, i.invoice_date::date - ${o.day}::date AS gap, i.amount,
           (SELECT count(DISTINCT pp.product_id) FROM product_prices pp WHERE pp.invoice_id = i.id AND pp.product_id IN (SELECT l.product_id FROM purchase_order_lines l WHERE l.order_id = ${o.id} AND l.qty > 0)) AS overlap,
           EXISTS (SELECT 1 FROM product_prices pp WHERE pp.invoice_id = i.id) AS has_items
    FROM supplier_invoices i
    WHERE i.supplier_id = ${o.supplier_id} AND i.store_id = ${storeId} AND i.status <> 'DELETED'
      AND i.invoice_date ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
      AND i.invoice_date::date BETWEEN ${o.day}::date AND ${o.day}::date + ${MATCH_AFTER_DAYS}::int
      AND NOT EXISTS (SELECT 1 FROM purchase_orders x WHERE x.invoice_id = i.id AND x.id <> ${o.id})
      AND NOT EXISTS (${siteTie} AND s.order_no IS DISTINCT FROM ${o.supplier_order_no ?? null})`)) as any).rows
    .map((r: any) => ({ id: r.id, gap: Number(r.gap), overlap: Number(r.overlap), hasItems: !!r.has_items, amount: r.amount == null || isNaN(Number(r.amount)) ? null : Number(r.amount) }));
  return pickInvoice({ lines: Number(t?.lines ?? 0), estimate: t?.estimate == null ? null : Number(t.estimate) }, cands);
}

/** Pair each sent order that is not yet paired and not set by hand. One invoice serves one order; a pairing made by hand is never touched. */
async function autoMatch(storeId: string) {
  // The site's own tie wins over the guess. A guessed pair it contradicts is let go (never one made by hand)…
  await db.execute(sql`UPDATE purchase_orders o SET invoice_id = NULL, match_mode = NULL FROM supplier_invoices i
    WHERE o.store_id = ${storeId} AND o.match_mode = 'auto' AND i.id = o.invoice_id AND EXISTS (${siteTie} AND s.order_no IS DISTINCT FROM o.supplier_order_no)`);
  // …and an order whose number the site ties to an invoice gets that invoice
  await db.execute(sql`UPDATE purchase_orders o SET invoice_id = i.id, match_mode = 'auto' FROM supplier_site_orders s, supplier_invoices i
    WHERE o.store_id = ${storeId} AND o.status = 'sent' AND o.invoice_id IS NULL AND o.match_mode IS NULL
      AND s.site = o.robot_site AND s.order_no = o.supplier_order_no AND s.invoice_no IS NOT NULL
      AND i.supplier_id = o.supplier_id AND i.store_id = o.store_id AND i.status <> 'DELETED' AND upper(i.invoice_number) = upper(s.invoice_no)
      AND NOT EXISTS (SELECT 1 FROM purchase_orders x WHERE x.invoice_id = i.id)`);
  const open: any[] = ((await db.execute(sql`
    SELECT o.id, o.supplier_id, o.supplier_order_no, (o.created_at AT TIME ZONE 'UTC' AT TIME ZONE 'Australia/Sydney')::date::text AS day
    FROM purchase_orders o
    WHERE o.store_id = ${storeId} AND o.status = 'sent' AND o.invoice_id IS NULL AND o.match_mode IS NULL
      AND o.created_at > now() - interval '60 days'
    ORDER BY o.created_at`)) as any).rows;
  for (const o of open) {
    const { auto } = await invoiceChoice(storeId, o);
    if (auto) await db.execute(sql`UPDATE purchase_orders SET invoice_id = ${auto}, match_mode = 'auto' WHERE id = ${o.id} AND invoice_id IS NULL`);
  }
}

/**
 * Invoices that should not simply be paid — a badge in Accounts Payable, nothing else (owner, 2026-12-06).
 * cancelled: the supplier's site ties the invoice to an order the owner marked "cancelled by supplier".
 * no_order: the supplier is ordered through Crew, the invoice is dated from its first Crew order on, the week an order
 *           could still claim it is over, and no Crew order has it. A supplier never ordered through Crew gets none.
 */
export async function invoiceOrderFlags(): Promise<Map<string, { kind: "cancelled" | "no_order"; text: string }>> {
  const day = (d: string | null) => (d ? dayLabel(d) : "");
  const rows: any[] = ((await db.execute(sql`
    SELECT i.id, 'cancelled' AS kind, o.supplier_order_no AS no, (o.created_at AT TIME ZONE 'UTC' AT TIME ZONE 'Australia/Sydney')::date::text AS day,
           (o.supplier_cancelled_at AT TIME ZONE 'Australia/Sydney')::date::text AS at, substr(o.error, 24) AS why
    FROM purchase_orders o JOIN supplier_site_orders s ON s.site = o.robot_site AND s.order_no = o.supplier_order_no AND s.invoice_no IS NOT NULL
    JOIN supplier_invoices i ON i.supplier_id = o.supplier_id AND upper(i.invoice_number) = upper(s.invoice_no) AND i.status <> 'DELETED'
    WHERE o.status = 'cancelled' AND o.error LIKE 'Cancelled by supplier: %'
    UNION ALL
    SELECT i.id, 'no_order', NULL, NULL, NULL, NULL
    FROM supplier_invoices i
    JOIN (SELECT supplier_id, store_id, min((created_at AT TIME ZONE 'UTC' AT TIME ZONE 'Australia/Sydney')::date) AS d FROM purchase_orders WHERE status = 'sent' GROUP BY 1, 2) f
      ON f.supplier_id = i.supplier_id AND f.store_id = i.store_id
    WHERE i.status <> 'DELETED' AND i.invoice_date ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' AND i.invoice_date::date >= f.d
      AND i.invoice_date::date + ${MATCH_AFTER_DAYS}::int < (now() AT TIME ZONE 'Australia/Sydney')::date
      AND NOT EXISTS (SELECT 1 FROM purchase_orders x WHERE x.invoice_id = i.id)
      AND NOT EXISTS (${siteTie})`)) as any).rows; // tied by the site to some order: cancelled (above) or simply not paired yet — not "no order"
  const out = new Map<string, { kind: "cancelled" | "no_order"; text: string }>();
  for (const r of rows) if (!out.has(r.id) || r.kind === "cancelled") out.set(r.id, r.kind === "cancelled"
    ? { kind: "cancelled", text: `This invoice is for order ${r.no} (${day(r.day)}), which the supplier cancelled${r.at ? ` on ${day(r.at)}` : ""}: ${r.why}. Check with the supplier before paying.` }
    : { kind: "no_order", text: "No order in Crew accounts for this invoice. Check that it was ordered before paying." });
  return out;
}

export type OrderCheck = "pending" | "match" | "diff" | "no_items" | "unmatched";

/** Ordered vs invoiced per product; prices (the owner's) only when withPrices. */
async function compareOrder(o: any, withPrices: boolean) {
  const lines: any[] = ((await db.execute(sql`SELECT l.product_id, l.name, nullif(sp.nickname, '') AS nick, l.unit, l.qty, coalesce(sp.weighed, false) AS weighed, sp.staff_unit, sp.staff_per, sp.order_unit, sp.unit_kg FROM purchase_order_lines l LEFT JOIN supplier_products sp ON sp.id = l.product_id WHERE l.order_id = ${o.id} ORDER BY l.name`)) as any).rows;
  // productId + fill: what "Same again" for this one order puts on the sheet (staff units)
  const again = (l: any) => (l.product_id ? { productId: l.product_id as string, fill: orderToStaff(Number(l.qty), convOf(l)) } : {});
  if (!o.invoice_id) return { check: (o.match_mode === "manual" ? "unmatched" : "pending") as OrderCheck, lines: lines.map(l => ({ name: l.name, nick: l.nick, unit: l.unit, ordered: Number(l.qty), received: null, flags: [], ...again(l) })) };
  const got: any[] = ((await db.execute(sql`
    SELECT pp.product_id, p.name, nullif(p.nickname, '') AS nick, pp.unit, sum(pp.qty) AS qty, max(pp.unit_price) AS price,
           (SELECT x.unit_price FROM product_prices x WHERE x.product_id = pp.product_id AND (x.invoice_id IS DISTINCT FROM ${o.invoice_id})
              AND x.price_date <= max(pp.price_date) AND x.unit_price IS NOT NULL ORDER BY x.price_date DESC, x.created_at DESC LIMIT 1) AS prev
    FROM product_prices pp JOIN supplier_products p ON p.id = pp.product_id
    WHERE pp.invoice_id = ${o.invoice_id} AND p.kind = 'goods'
    GROUP BY pp.product_id, p.name, p.nickname, pp.unit`)) as any).rows;
  if (!got.length) return { check: "no_items" as OrderCheck, lines: lines.map(l => ({ name: l.name, nick: l.nick, unit: l.unit, ordered: Number(l.qty), received: null, flags: [], ...again(l) })) };
  const byProduct = new Map(got.map(g => [g.product_id, g]));
  const out: any[] = [];
  for (const l of lines) {
    const g = l.product_id ? byProduct.get(l.product_id) : undefined;
    if (g) byProduct.delete(l.product_id);
    const ordered = Number(l.qty), received = g ? Number(g.qty ?? 0) : 0;
    const price = g?.price == null ? null : Number(g.price), prev = g?.prev == null ? null : Number(g.prev);
    // weighed (e.g. 2 fish → 9.2 kg): the amounts are in different units, so only "missing" can be told
    const flags = [...(l.weighed ? (received === 0 ? ["missing"] : []) : received < ordered ? [received === 0 ? "missing" : "short"] : []), ...(!l.weighed && received > ordered ? ["more"] : []), ...(price != null && prev != null && price > prev + 0.004 ? ["price_up"] : [])];
    out.push({ name: l.name, nick: l.nick, unit: l.unit, ordered, received, flags, ...again(l), ...(withPrices ? { price, prev } : {}) });
  }
  for (const g of Array.from(byProduct.values())) // came without being ordered
    out.push({ name: g.name, nick: g.nick, unit: g.unit, ordered: 0, received: Number(g.qty ?? 0), flags: ["extra"], ...(withPrices ? { price: g.price == null ? null : Number(g.price), prev: g.prev == null ? null : Number(g.prev) } : {}) });
  // a price rise alone is the owner's business: staff see a match unless quantities differ
  const differs = out.some(r => r.flags.some((f: string) => f !== "price_up" || withPrices));
  return { check: (differs ? "diff" : "match") as OrderCheck, lines: out };
}

/** The candidate for the owner's screen: their codes with Crew's names where it knows them. */
async function candidateOf(supplierId: string, c: any) {
  const lines: Array<{ code: string; qty: number }> | null = Array.isArray(c.lines) ? c.lines : null;
  const names = new Map<string, string>(lines?.length ? ((await db.execute(sql`SELECT trim(sku) AS sku, coalesce(nullif(nickname, ''), name) AS name FROM supplier_products WHERE supplier_id = ${supplierId} AND sku IS NOT NULL`)) as any).rows.map((r: any) => [r.sku, r.name]) : []);
  return { no: String(c.no), date: typeof c.date === "string" ? c.date : null, total: c.total == null ? null : Number(c.total), lines: lines?.map(l => ({ code: String(l.code), qty: Number(l.qty), name: names.get(String(l.code).trim()) ?? null })) ?? null };
}
export async function recentOrders(storeId: string, withPrices = false, limit = 20) {
  await autoMatch(storeId);
  await staleJobs(); // a job nobody finished gets its buttons back here too — not only when the ordering computer next asks for work
  const orders: any[] = ((await db.execute(sql`
    SELECT o.id, o.supplier_id, s.name AS supplier_name, o.status, o.channel, o.to_email, o.subject, o.error, o.stop_reason, o.site_check, o.site_candidate, o.left_out, o.delivery_change, o.second_look, o.sent_at, o.created_at, o.robot_shot, o.note, o.robot_note,
           o.supplier_order_no, o.supplier_delivery, o.supplier_total, o.placed_shot, o.deliver_on::text AS deliver_on, o.auto,
           est.crew_estimate, est.by_weight, o.place_pressed_at,
           o.invoice_id, o.match_mode, i.invoice_number, i.invoice_date, i.amount AS invoice_amount,
           coalesce(nullif(e.nickname, ''), e.first_name) AS sent_by_name
    FROM purchase_orders o JOIN suppliers s ON s.id = o.supplier_id LEFT JOIN employees e ON e.id = o.sent_by
    LEFT JOIN supplier_invoices i ON i.id = o.invoice_id
    -- Crew's own sum, on the sheet's basis: a by-weight line is units × kg per unit × price per kg (never units × price per kg); unknown if any line cannot be priced
    LEFT JOIN LATERAL (
      SELECT CASE WHEN bool_and(v.amount IS NOT NULL) THEN sum(v.amount) END AS crew_estimate, coalesce(bool_or(v.weighed), false) AS by_weight
      FROM (SELECT coalesce(sp.weighed, false) AS weighed,
                   l.qty * (SELECT x.unit_price FROM product_prices x WHERE x.product_id = l.product_id AND x.store_id = o.store_id AND x.unit_price IS NOT NULL ORDER BY x.price_date DESC LIMIT 1)
                         * CASE WHEN coalesce(sp.weighed, false) THEN sp.unit_kg ELSE 1 END AS amount
            FROM purchase_order_lines l LEFT JOIN supplier_products sp ON sp.id = l.product_id WHERE l.order_id = o.id AND l.qty > 0) v) est ON true
    WHERE o.store_id = ${storeId} ORDER BY o.created_at DESC LIMIT ${limit}`)) as any).rows;
  const out = [];
  for (const o of orders) {
    const c = o.status === "sent" || o.channel === "robot" ? await compareOrder(o, withPrices && o.status === "sent") : { check: "pending" as OrderCheck, lines: [] };
    out.push({ id: o.id, supplierId: o.supplier_id, supplierName: o.supplier_name, status: o.status, channel: o.channel, toEmail: o.to_email,
      subject: o.subject, error: o.error, stop: o.stop_reason ?? null, onList: o.site_check ? { state: o.site_check.state, reads: o.site_check.reads ?? 0, why: o.site_check.why ?? null } : null,
      ...(o.channel === "robot" && ["queued", "failed", "in_cart"].includes(o.status) && o.site_candidate?.no && !o.site_candidate.answer ? { asked: true } : {}), // everyone: this order waits for the owner's answer
      // D: an order on their list that Crew did not send — the owner is asked once, while this order is still open and unanswered
      ...(withPrices && o.channel === "robot" && ["queued", "failed", "in_cart"].includes(o.status) && o.site_candidate?.no && !o.site_candidate.answer ? { candidate: await candidateOf(o.supplier_id, o.site_candidate) } : {}), leftOut: o.left_out ?? null, deliveryChange: o.delivery_change ?? null, secondLook: o.second_look ? { state: o.second_look.state, sentence: o.second_look.sentence ?? null } : null, robotNote: o.robot_note, robotShot: o.robot_shot, note: o.note,
      supplierOrderNo: o.supplier_order_no ?? null, supplierDelivery: o.supplier_delivery ?? null, deliverOn: o.deliver_on ?? null, placedShot: o.placed_shot ?? null,
      // what the supplier's site charged against Crew's own sum (order lines × latest invoice price) — prices are the owner's business
      ...(withPrices ? { supplierTotal: o.supplier_total == null ? null : Number(o.supplier_total), crewEstimate: o.crew_estimate == null ? null : Number(o.crew_estimate) } : {}),
      byWeight: !!o.by_weight, // a line invoiced by weight: the supplier's cart figure is nominal, never the total
      placedAt: utcIso(o.place_pressed_at ?? o.sent_at), // when it went to the supplier — not when a person later marked it as ordered
      sentAt: utcIso(o.sent_at), createdAt: utcIso(o.created_at), sentByName: o.sent_by_name, auto: !!o.auto, // sent automatically at the set time, by nobody
      invoice: o.invoice_id ? { id: o.invoice_id, number: o.invoice_number, date: o.invoice_date, ...(withPrices ? { amount: Number(o.invoice_amount) } : {}), mode: o.match_mode } : null,
      check: c.check, lines: c.lines });
  }
  return out;
}

/**
 * What came in before Crew orders existed (and since, when no Crew order claimed it): each supplier's latest
 * invoices — three at most, four months back — that are not paired with an order, with their lines.
 * Read only. An invoice paired with an order shows as that order instead. Amounts are the owner's.
 */
export async function recentInvoices(storeId: string, withPrices = false) {
  await autoMatch(storeId); // pair first, so an order and its invoice never show twice
  const rows: any[] = ((await db.execute(sql`
    WITH t AS (
      SELECT i.id, i.supplier_id, s.name AS supplier_name, i.invoice_number, i.invoice_date, i.amount,
             row_number() OVER (PARTITION BY i.supplier_id ORDER BY i.invoice_date DESC, i.created_at DESC) AS rn
      FROM supplier_invoices i JOIN suppliers s ON s.id = i.supplier_id
      WHERE i.store_id = ${storeId} AND i.status <> 'DELETED' AND i.invoice_date ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
        AND i.invoice_date::date > current_date - 120
        AND EXISTS (SELECT 1 FROM product_prices pp JOIN supplier_products p ON p.id = pp.product_id WHERE pp.invoice_id = i.id AND p.kind = 'goods') -- stock we order, not services
        AND NOT EXISTS (SELECT 1 FROM purchase_orders o WHERE o.invoice_id = i.id))
    SELECT t.*, (SELECT json_agg(json_build_object('name', x.name, 'unit', x.unit, 'qty', x.qty, 'product_id', x.id, 'staff_unit', x.staff_unit, 'staff_per', x.staff_per, 'order_unit', x.order_unit, 'weighed', x.weighed, 'unit_kg', x.unit_kg) ORDER BY x.name)
                 FROM (SELECT p.id, p.staff_unit, p.staff_per, p.order_unit, p.weighed, p.unit_kg, coalesce(nullif(p.nickname, ''), p.name) AS name, pp.unit, sum(pp.qty) AS qty
                       FROM product_prices pp JOIN supplier_products p ON p.id = pp.product_id
                       WHERE pp.invoice_id = t.id AND p.kind = 'goods' GROUP BY p.id, pp.unit) x) AS lines
    FROM t WHERE t.rn <= 3 ORDER BY t.invoice_date DESC, t.supplier_name`)) as any).rows;
  return rows.map(r => ({ id: r.id as string, supplierId: r.supplier_id as string, supplierName: r.supplier_name as string, number: r.invoice_number as string, date: r.invoice_date as string,
    ...(withPrices ? { amount: r.amount == null ? null : Number(r.amount) } : {}),
    // productId + fill: what "Same again" for this one invoice puts on the sheet (staff units; null when a weighed amount cannot be turned into units)
    lines: ((r.lines ?? []) as any[]).map(l => ({ name: l.name as string, unit: (l.unit as string | null) ?? null, qty: l.qty == null ? null : Number(l.qty),
      productId: l.product_id as string, fill: l.qty == null ? null : invoiceToStaff(Number(l.qty), convOf(l)) })) }));
}

/** Invoices an order could be paired with (same supplier and store, two weeks either side). */
export async function matchCandidates(storeId: string, orderId: string, withPrices = false): Promise<Array<{ id: string; number: string; date: string; takenBy: string | null; likely: boolean; amount?: number | null }>> {
  const [o] = ((await db.execute(sql`SELECT id, invoice_id, supplier_id, (created_at AT TIME ZONE 'UTC' AT TIME ZONE 'Australia/Sydney')::date::text AS day FROM purchase_orders WHERE id = ${orderId} AND store_id = ${storeId}`)) as any).rows;
  if (!o) throw new Error("Order not found");
  const likely = o.invoice_id ? null : (await invoiceChoice(storeId, o)).suggest; // not paired on its own (amount far off): point at it, a person confirms
  return ((await db.execute(sql`
    SELECT i.id, i.invoice_number AS number, i.invoice_date AS date, i.amount,
           (SELECT x.id FROM purchase_orders x WHERE x.invoice_id = i.id AND x.id <> ${orderId} LIMIT 1) AS taken_by
    FROM supplier_invoices i
    WHERE i.supplier_id = ${o.supplier_id} AND i.store_id = ${storeId} AND i.status <> 'DELETED'
      AND i.invoice_date ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' AND i.invoice_date::date BETWEEN ${o.day}::date - 14 AND ${o.day}::date + 14
    ORDER BY i.invoice_date`)) as any).rows.map((r: any) => ({ id: r.id, number: r.number, date: r.date, takenBy: r.taken_by ?? null, likely: r.id === likely, ...(withPrices ? { amount: r.amount == null || isNaN(Number(r.amount)) ? null : Number(r.amount) } : {}) }));
}

/** Pair by hand (or say "no invoice for this one" with null); auto-matching leaves it alone afterwards. */
export async function setOrderInvoice(storeId: string, orderId: string, invoiceId: string | null) {
  if (invoiceId) {
    const ok = (await matchCandidates(storeId, orderId)).find(c => c.id === invoiceId);
    if (!ok) throw new Error("That invoice is not one of this supplier's for this store around the order date");
    await db.execute(sql`UPDATE purchase_orders SET invoice_id = NULL, match_mode = NULL WHERE invoice_id = ${invoiceId} AND id <> ${orderId} AND match_mode = 'auto'`);
    if (ok.takenBy) { const [t] = ((await db.execute(sql`SELECT match_mode FROM purchase_orders WHERE id = ${ok.takenBy}`)) as any).rows; if (t?.match_mode === "manual") throw new Error("That invoice is already paired with another order by hand"); }
  }
  await db.execute(sql`UPDATE purchase_orders SET invoice_id = ${invoiceId}, match_mode = 'manual' WHERE id = ${orderId} AND store_id = ${storeId}`);
}

// ── staff portal: who may do what, and the stock count ─────────────────────

// Everyone working at the store orders; the Settings view follows the Access Control
// matrix row "Ordering – Settings" (Manager on by default). employees.can_order /
// can_set_order_usage are no longer read.
// ── The shared order basket (stage 1) ──────────────────────────────────────
// One number per item per store, saved here instead of on each phone. A second person changes the
// same number (never summed); the last write wins, and every change is kept in order_basket_log.

/** Set one item's amount in the store's basket; 0 / null takes it out. The same amount again changes nothing. */
export async function setBasket(storeId: string, productId: string, qty: number | null, by: string | null, day = "") {
  const [p] = ((await db.execute(sql`SELECT supplier_id FROM supplier_products WHERE id = ${productId}`)) as any).rows;
  if (!p) throw new Error("Unknown product");
  if (day) await openBasket(storeId, p.supplier_id, day); // checks the day, and the standing order is in it before the first change
  const [old] = ((await db.execute(sql`SELECT qty FROM order_basket WHERE store_id = ${storeId} AND product_id = ${productId} AND day = ${day}`)) as any).rows;
  const was = old ? Number(old.qty) : null, now = qty != null && qty > 0 ? qty : null;
  if (was === now) return { ok: true };
  if (now == null) await db.execute(sql`DELETE FROM order_basket WHERE store_id = ${storeId} AND product_id = ${productId} AND day = ${day}`);
  else await db.execute(sql`
    INSERT INTO order_basket (store_id, product_id, supplier_id, qty, prev_qty, set_by, day) VALUES (${storeId}, ${productId}, ${p.supplier_id}, ${now}, NULL, ${by}, ${day})
    ON CONFLICT (store_id, product_id, day) DO UPDATE SET qty = EXCLUDED.qty, prev_qty = order_basket.qty, set_by = EXCLUDED.set_by, set_at = now(), standing = false`);
  await db.execute(sql`INSERT INTO order_basket_log (store_id, supplier_id, product_id, qty, prev_qty, set_by, day) VALUES (${storeId}, ${p.supplier_id}, ${productId}, ${now}, ${was}, ${by}, ${day || null})`);
  return { ok: true };
}
/** An order was made from the basket: the supplier's basket empties, and the order remembers what went (see basketBack). */
export async function basketSent(storeId: string, supplierId: string, orderId: string, lines: OrderLineInput[], by: string | null) {
  // a waiting order that was combined or replaced already carries what it holds now (saveOrder); a new order gets what was sent
  await db.execute(sql`UPDATE purchase_orders SET basket = ${JSON.stringify(lines.filter(l => l.qty > 0).map(l => ({ productId: l.productId, qty: l.qty })))}::jsonb WHERE id = ${orderId} AND basket IS NULL`);
  await db.execute(sql`DELETE FROM order_basket WHERE store_id = ${storeId} AND supplier_id = ${supplierId} AND day = ''`);
  await db.execute(sql`DELETE FROM order_auto_log WHERE store_id = ${storeId} AND supplier_id = ${supplierId} AND kind = 'promote'`); // the held basket has gone: what is added now is an ordinary next order
  await db.execute(sql`INSERT INTO order_basket_log (store_id, supplier_id, set_by, order_id) VALUES (${storeId}, ${supplierId}, ${by}, ${orderId})`);
}
/** An order cancelled before it was placed: its amounts go back into the basket (an amount someone has set since is kept). */
async function basketBack(orderId: string) {
  await db.execute(sql`
    INSERT INTO order_basket (store_id, product_id, supplier_id, qty, set_by)
    SELECT o.store_id, x->>'productId', o.supplier_id, (x->>'qty')::numeric, o.sent_by FROM purchase_orders o, jsonb_array_elements(o.basket) x WHERE o.id = ${orderId}
    ON CONFLICT (store_id, product_id, day) DO NOTHING`);
}

// ── Standing order (stage 3) ───────────────────────────────────────────────
/** The delivery day the current basket is for: a next-delivery-only supplier's arrival day, otherwise the next delivery day from tomorrow. */
export const basketDayOf = (h: { next_only?: boolean | null; cutoff?: string | null; order_days?: unknown[] | null } | undefined, now = new Date()) =>
  arrivalDay(now, h?.next_only ? h.cutoff ?? null : null, (h?.order_days ?? []).map(Number));

// the standing amounts in use: only a supplier whose standing order is switched on (ordering_supplier_settings.standing_on) shows or fills them
const STANDING = sql`SELECT s.product_id, s.supplier_id, s.amounts, x.next_only, x.cutoff, x.order_days FROM order_standing s
  JOIN ordering_supplier_settings x ON x.store_id = s.store_id AND x.supplier_id = s.supplier_id AND x.standing_on WHERE s.amounts IS NOT NULL`;
const has = async (q: any) => ((await db.execute(q)) as any).rows.length > 0;
// the ones that FILL: not while the standing order is switched off (the amounts stay saved and shown)
const STANDING_LIVE = sql`${STANDING} AND NOT x.standing_paused`;
/** The owner's / a sender's standing amounts for an item: one number per delivery weekday ({"1": 4, "4": 6}, 0 = Sunday). None left removes the item. The basket already filled for today is left as it is. */
export async function setStanding(storeId: string, productId: string, amounts: Record<string, unknown>) {
  const [p] = ((await db.execute(sql`SELECT p.supplier_id, x.standing_on FROM supplier_products p
    LEFT JOIN ordering_supplier_settings x ON x.supplier_id = p.supplier_id AND x.store_id = ${storeId} WHERE p.id = ${productId}`)) as any).rows;
  if (!p) throw new Error("Unknown product");
  if (!p.standing_on) throw new Error("This supplier has no standing order");
  const a = Object.fromEntries(Object.entries(amounts ?? {}).filter(([d, q]) => /^[0-6]$/.test(d) && typeof q === "number" && q > 0 && q < 100000));
  if (!Object.keys(a).length) { await db.execute(sql`DELETE FROM order_standing WHERE store_id = ${storeId} AND product_id = ${productId}`); return { ok: true }; }
  await db.execute(sql`INSERT INTO order_standing (store_id, product_id, supplier_id, amounts) VALUES (${storeId}, ${productId}, ${p.supplier_id}, ${JSON.stringify(a)}::jsonb)
    ON CONFLICT (store_id, product_id) DO UPDATE SET amounts = EXCLUDED.amounts`);
  return { ok: true };
}
/**
 * Each delivery day's basket starts with the standing amounts — filled ONCE per store + supplier + day (the claim row in
 * order_auto_log, kind 'fill'), so it is not refilled after the order went out or after someone took an item out.
 * An amount a person has already set for the item is kept.
 */
export async function fillStanding(storeId: string, now = new Date()) {
  const st: any[] = ((await db.execute(sql`${STANDING_LIVE} AND s.store_id = ${storeId}`)) as any).rows;
  for (const supplierId of Array.from(new Set(st.map(r => r.supplier_id as string)))) {
    const mine = st.filter(r => r.supplier_id === supplierId);
    await fillDay(storeId, supplierId, basketDayOf(mine[0], now), mine, "");
  }
}
/** The standing amounts that apply on delivery day `day`, into the basket `into` ('' = the current one, or the held basket of that day) — once per store + supplier + day. */
async function fillDay(storeId: string, supplierId: string, day: string, standing: any[], into: string) {
  const dow = new Date(`${day}T00:00:00Z`).getUTCDay(); // the DELIVERY day's own amount: Thursday's basket starts with Thursday's number
  const todays = standing.map(r => ({ product_id: r.product_id, qty: Number(r.amounts?.[dow]) })).filter(r => r.qty > 0);
  if (!todays.length) return;
  if (await has(sql`SELECT 1 FROM order_standing_skip WHERE store_id = ${storeId} AND supplier_id = ${supplierId} AND day = ${day}::date`)) return; // skipped: not filled, and not claimed — an undo fills it
  const got = ((await db.execute(sql`INSERT INTO order_auto_log (store_id, supplier_id, day, kind) VALUES (${storeId}, ${supplierId}, ${day}::date, 'fill') ON CONFLICT DO NOTHING RETURNING 1`)) as any).rows.length > 0;
  if (!got) return;
  for (const r of todays) await db.execute(sql`INSERT INTO order_basket (store_id, product_id, supplier_id, qty, standing, day) VALUES (${storeId}, ${r.product_id}, ${supplierId}, ${r.qty}, true, ${into}) ON CONFLICT (store_id, product_id, day) DO NOTHING`);
}
/**
 * The standing order switched off / on again (owner, 2026-12-08) — one flag, standing_paused; the amounts are kept.
 * Off: nothing is filled any more, and the standing lines nobody has touched leave every basket of this supplier now, so tonight's
 * automatic send finds nothing of its own. Amounts a person set or added stay.
 * On: filling resumes; the current delivery's basket is filled now when shared resumeFills says so, otherwise that delivery is left
 * alone and the standing order starts with the next one.
 * shortcut: "left alone" claims the whole delivery day, right for a supplier ordered the evening before (Pearl); for one whose basket
 * stays open several days, fill on the next sending day instead if such a supplier ever gets a standing order.
 */
export async function setStandingPaused(storeId: string, supplierId: string, paused: boolean, by: string | null, now = new Date()) {
  const [h] = ((await db.execute(sql`SELECT standing_on, standing_paused, standing_paused_day::text AS removed_day, next_only, cutoff, order_days, auto_on, auto_at
    FROM ordering_supplier_settings WHERE store_id = ${storeId} AND supplier_id = ${supplierId}`)) as any).rows;
  if (!h?.standing_on) throw new Error("This supplier has no standing order");
  if (!!h.standing_paused === paused) return { ok: true, paused, removed: 0, filled: false };
  const day = basketDayOf(h, now);
  if (paused) {
    const gone: any[] = ((await db.execute(sql`DELETE FROM order_basket WHERE store_id = ${storeId} AND supplier_id = ${supplierId} AND standing RETURNING product_id, qty, day`)) as any).rows;
    for (const g of gone) await db.execute(sql`INSERT INTO order_basket_log (store_id, supplier_id, product_id, qty, prev_qty, set_by, day) VALUES (${storeId}, ${supplierId}, ${g.product_id}, NULL, ${g.qty}, ${by}, ${g.day || null})`);
    await db.execute(sql`UPDATE ordering_supplier_settings SET standing_paused = true, standing_paused_by = ${by}, standing_paused_at = now(), standing_paused_day = ${gone.some(g => g.day === "") ? day : null}::date
      WHERE store_id = ${storeId} AND supplier_id = ${supplierId}`);
    return { ok: true, paused, removed: gone.length, filled: false };
  }
  const fill = resumeFills({ day, removedDay: h.removed_day ?? null, hm: sydney(now).hm, autoAt: h.auto_on ? h.auto_at ?? null : null,
    claimed: await has(sql`SELECT 1 FROM order_auto_log WHERE store_id = ${storeId} AND supplier_id = ${supplierId} AND day = ${day}::date AND kind = 'fill'`),
    orderToday: await has(sql`SELECT 1 FROM purchase_orders WHERE store_id = ${storeId} AND supplier_id = ${supplierId} AND status NOT IN ('failed', 'cancelled')
      AND ((created_at AT TIME ZONE 'UTC') AT TIME ZONE 'Australia/Sydney')::date = ${sydney(now).day}::date LIMIT 1`) });
  await db.execute(sql`UPDATE ordering_supplier_settings SET standing_paused = false, standing_paused_by = ${by}, standing_paused_at = now(), standing_paused_day = NULL WHERE store_id = ${storeId} AND supplier_id = ${supplierId}`);
  // the day's 'fill' row is what "once" means (fillDay): taken away to fill now, put there so the minute-by-minute fill leaves this delivery alone
  if (fill) await db.execute(sql`DELETE FROM order_auto_log WHERE store_id = ${storeId} AND supplier_id = ${supplierId} AND day = ${day}::date AND kind = 'fill'`);
  else await db.execute(sql`INSERT INTO order_auto_log (store_id, supplier_id, day, kind) VALUES (${storeId}, ${supplierId}, ${day}::date, 'fill') ON CONFLICT DO NOTHING`);
  if (fill) await fillStanding(storeId, now);
  return { ok: true, paused, removed: 0, filled: fill && await has(sql`SELECT 1 FROM order_basket WHERE store_id = ${storeId} AND supplier_id = ${supplierId} AND day = '' AND standing LIMIT 1`) };
}
/**
 * ONE delivery day's standing order skipped / put back (owner, 2026-12-08; mockup data/mockups/skip-delivery.png). The switch above is
 * the whole standing order; this is one day of it, the current delivery or a later one.
 * Skip: that day is not filled (fillDay), and the standing lines nobody touched leave its basket now. What people put in stays and still goes.
 * Put back: a later day simply fills when its time comes. The current delivery fills now — but not after an order went today, and after
 * tonight's send time it is refused (the same two reasons as resumeFills): by then a number typed on the line is the way.
 * The store's order people are told each time (notify kind order_skipped).
 */
export async function setStandingSkip(storeId: string, supplierId: string, day: string, skip: boolean, by: string | null, now = new Date()) {
  const [h] = ((await db.execute(sql`SELECT x.standing_on, x.standing_paused, x.next_only, x.cutoff, x.order_days, x.auto_on, x.auto_at, coalesce(nullif(s.short_name, ''), s.name) AS name
    FROM ordering_supplier_settings x JOIN suppliers s ON s.id = x.supplier_id WHERE x.store_id = ${storeId} AND x.supplier_id = ${supplierId}`)) as any).rows;
  if (!h?.standing_on) throw new Error("This supplier has no standing order");
  if (h.standing_paused) throw new Error("The standing order is off — there is nothing to skip");
  const cur = basketDayOf(h, now), days = (h.order_days ?? []).map(Number), autoAt: string | null = h.auto_on ? h.auto_at ?? null : null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || Number.isNaN(Date.parse(day)) || day < cur || day > addDays(sydneyToday(), 60)
    || (days.length && !days.includes(new Date(`${day}T00:00:00Z`).getUTCDay()))) throw new Error("Not a delivery day that can be skipped");
  const was = await has(sql`SELECT 1 FROM order_standing_skip WHERE store_id = ${storeId} AND supplier_id = ${supplierId} AND day = ${day}::date`);
  if (was === skip) return { ok: true, skip, removed: 0, left: 0, filled: false };
  const [who] = by ? ((await db.execute(sql`SELECT coalesce(nullif(nickname, ''), first_name) AS name FROM employees WHERE id = ${by}`).catch(() => ({ rows: [] }))) as any).rows : [];
  const tell = (text: string) => notify(storeId, "order_skipped", { text, ref: `${storeId}:${supplierId}`, cutoff: h.cutoff ?? null, link: role => (role === "ADMIN" ? "/admin/ordering" : "/m/portal?dest=order") })
    .catch(e => console.error("skip not told:", e)); // the skip itself never fails on the telling
  const baskets = day === cur ? sql`day IN ('', ${day})` : sql`day = ${day}`; // the current delivery's basket is '' (a held one of the same day counts too)
  if (skip) {
    await db.execute(sql`DELETE FROM order_standing_skip WHERE store_id = ${storeId} AND day < ${addDays(sydneyToday(), -7)}::date`);
    await db.execute(sql`INSERT INTO order_standing_skip (store_id, supplier_id, day, by) VALUES (${storeId}, ${supplierId}, ${day}::date, ${by}) ON CONFLICT DO NOTHING`);
    const gone: any[] = ((await db.execute(sql`DELETE FROM order_basket WHERE store_id = ${storeId} AND supplier_id = ${supplierId} AND standing AND ${baskets} RETURNING product_id, qty, day`)) as any).rows;
    for (const g of gone) await db.execute(sql`INSERT INTO order_basket_log (store_id, supplier_id, product_id, qty, prev_qty, set_by, day) VALUES (${storeId}, ${supplierId}, ${g.product_id}, NULL, ${g.qty}, ${by}, ${g.day || null})`);
    const left = ((await db.execute(sql`SELECT 1 FROM order_basket WHERE store_id = ${storeId} AND supplier_id = ${supplierId} AND ${baskets}`)) as any).rows.length;
    await tell(skippedText(h.name, day, who?.name ?? null, left, autoAt));
    return { ok: true, skip, removed: gone.length, left, filled: false };
  }
  let filled = false;
  if (day === cur) {
    if (autoAt && sydney(now).hm >= autoAt) throw new Error("Tonight's send time has passed — add what you need on the order sheet instead");
    const sent = await has(sql`SELECT 1 FROM purchase_orders WHERE store_id = ${storeId} AND supplier_id = ${supplierId} AND status NOT IN ('failed', 'cancelled')
      AND ((created_at AT TIME ZONE 'UTC') AT TIME ZONE 'Australia/Sydney')::date = ${sydney(now).day}::date LIMIT 1`);
    await db.execute(sql`DELETE FROM order_standing_skip WHERE store_id = ${storeId} AND supplier_id = ${supplierId} AND day = ${day}::date`);
    // as with the switch: the day's 'fill' row is "once" — taken away to fill now, put there after an order has gone so nothing fills a second order
    if (sent) await db.execute(sql`INSERT INTO order_auto_log (store_id, supplier_id, day, kind) VALUES (${storeId}, ${supplierId}, ${day}::date, 'fill') ON CONFLICT DO NOTHING`);
    else { await db.execute(sql`DELETE FROM order_auto_log WHERE store_id = ${storeId} AND supplier_id = ${supplierId} AND day = ${day}::date AND kind = 'fill'`); await fillStanding(storeId, now); }
    filled = !sent && await has(sql`SELECT 1 FROM order_basket WHERE store_id = ${storeId} AND supplier_id = ${supplierId} AND day = '' AND standing LIMIT 1`);
  } else await db.execute(sql`DELETE FROM order_standing_skip WHERE store_id = ${storeId} AND supplier_id = ${supplierId} AND day = ${day}::date`);
  await tell(unskippedText(h.name, day, who?.name ?? null));
  return { ok: true, skip, removed: 0, left: 0, filled };
}
/** While it is off: would the standing order have put anything into the current delivery's basket? (the reminder goes only on such a day) */
export async function standingDue(storeId: string, supplierId: string, now = new Date()) {
  const st: any[] = ((await db.execute(sql`${STANDING} AND s.store_id = ${storeId} AND s.supplier_id = ${supplierId}`)) as any).rows;
  if (!st.length) return false;
  const dow = new Date(`${basketDayOf(st[0], now)}T00:00:00Z`).getUTCDay();
  return st.some(r => Number(r.amounts?.[dow]) > 0);
}

// ── Send ahead (stage 4): a basket held for a later delivery day ───────────
const supplierHow = async (storeId: string, supplierId: string) =>
  ((await db.execute(sql`SELECT next_only, cutoff, order_days, place_days FROM ordering_supplier_settings WHERE store_id = ${storeId} AND supplier_id = ${supplierId}`)) as any).rows[0] as any | undefined;
/**
 * Open the basket of a later delivery day: a real day after the current basket's, at most 60 days on, and one the supplier delivers on.
 * The standing order goes into it (once). A day already on its sending day is not "later" any more — it is the current basket.
 */
export async function openBasket(storeId: string, supplierId: string, day: string, now = new Date()) {
  const how = await supplierHow(storeId, supplierId), days = (how?.order_days ?? []).map(Number);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || Number.isNaN(Date.parse(day)) || day <= basketDayOf(how, now) || day > addDays(sydneyToday(), 60)
    || (days.length && !days.includes(new Date(`${day}T00:00:00Z`).getUTCDay()))) throw new Error("Not a later delivery day for this supplier");
  if (sydneyToday() >= sendDayFor(day, { nextOnly: !!how?.next_only, placeDays: (how?.place_days ?? []).map(Number) })) throw new Error("That day's order goes today — use the main basket");
  const st: any[] = ((await db.execute(sql`${STANDING_LIVE} AND s.store_id = ${storeId} AND s.supplier_id = ${supplierId}`)) as any).rows;
  await fillDay(storeId, supplierId, day, st, day);
  return { ok: true };
}
/**
 * A held basket whose sending day has come becomes the current basket (before the standing fill, so its amounts stand):
 * the reminder, the automatic send and a person's send then treat it like any basket. Once per store + supplier + day
 * ('promote' in order_auto_log — which also remembers the delivery day the order is for).
 */
async function promoteBaskets(storeId: string) {
  const today = sydneyToday();
  const held: any[] = ((await db.execute(sql`
    SELECT DISTINCT b.supplier_id, b.day, x.next_only, x.cutoff, x.order_days, x.place_days FROM order_basket b
    LEFT JOIN ordering_supplier_settings x ON x.store_id = b.store_id AND x.supplier_id = b.supplier_id WHERE b.store_id = ${storeId} AND b.day <> '' ORDER BY b.day`)) as any).rows;
  for (const h of held) {
    if (today < sendDayFor(h.day, { nextOnly: !!h.next_only, placeDays: (h.place_days ?? []).map(Number) })) continue;
    if (h.next_only && basketDayOf(h) < h.day) continue; // next delivery only: not while an order sent now would still arrive a day earlier (before that day's cut-off)
    await db.execute(sql`INSERT INTO order_auto_log (store_id, supplier_id, day, kind) VALUES (${storeId}, ${h.supplier_id}, ${h.day}::date, 'promote') ON CONFLICT DO NOTHING`);
    // an untouched standing amount in the current basket gives way to the amount planned for this day; an amount a person set there stays
    await db.execute(sql`DELETE FROM order_basket c WHERE c.store_id = ${storeId} AND c.supplier_id = ${h.supplier_id} AND c.day = '' AND c.standing
      AND EXISTS (SELECT 1 FROM order_basket d WHERE d.store_id = c.store_id AND d.product_id = c.product_id AND d.day = ${h.day})`);
    await db.execute(sql`UPDATE order_basket d SET day = '' WHERE d.store_id = ${storeId} AND d.supplier_id = ${h.supplier_id} AND d.day = ${h.day}
      AND NOT EXISTS (SELECT 1 FROM order_basket c WHERE c.store_id = d.store_id AND c.product_id = d.product_id AND c.day = '')`);
    await db.execute(sql`DELETE FROM order_basket WHERE store_id = ${storeId} AND supplier_id = ${h.supplier_id} AND day = ${h.day}`);
  }
}
/** Before a basket is read or acted on: held baskets whose day has come move in, then the standing order fills. */
export async function prepareBaskets(storeId: string, now = new Date()) {
  await promoteBaskets(storeId);
  await fillStanding(storeId, now);
}

// Who may send orders: ONE list per store (stores.order_senders). Until the owner sets it, everyone may, as before. The owner always may.
const senderIds = async (storeId: string) => (((await db.execute(sql`SELECT order_senders FROM stores WHERE id = ${storeId}`)) as any).rows[0]?.order_senders as string[] | null) ?? null;
export async function canSendOrders(user: { id: string; role: string }, storeId: string) {
  if (user.role === "ADMIN") return true;
  const list = await senderIds(storeId).catch(e => { console.error("senders not read:", e); return null; }); // a fault here keeps today's behaviour: ordering never stops on it
  return !list || list.includes(user.id);
}
/** The store's people, each with whether they may send. shortcut: people assigned to the store only — a manager who reaches it another way is not listed, add them if that happens. */
export async function orderPeople(storeId: string) {
  const list = await senderIds(storeId);
  const rows: any[] = ((await db.execute(sql`
    SELECT DISTINCT e.id, coalesce(nullif(e.nickname, ''), e.first_name) AS name, upper(coalesce(e.role, 'EMPLOYEE')) AS role, nullif(trim(e.phone), '') AS phone
    FROM employee_store_assignments a JOIN employees e ON e.id = a.employee_id WHERE a.store_id = ${storeId} AND e.status = 'ACTIVE' ORDER BY 2`)) as any).rows;
  return rows.map(r => ({ id: r.id as string, name: r.name as string, role: r.role as string, on: r.role === "ADMIN" || !list || list.includes(r.id), phone: (r.phone as string | null) ?? null, listSet: !!list }));
}
export async function senderList(storeId: string) {
  const all = await orderPeople(storeId), push = await pushOnIds(all.map(p => p.id)).catch(() => new Set<string>());
  return all.map(({ phone, ...p }) => ({ ...p, hasPhone: !!phone, pushOn: push.has(p.id) })); // texts go only to people with a mobile number in Crew; pushOn = a phone of theirs has notifications on
}
/** Names of the people who send, for "Hana checks and sends it" (null while everyone may). */
async function senderNames(storeId: string) {
  return (await senderIds(storeId)) ? (await senderList(storeId)).filter(p => p.on && p.role !== "ADMIN").map(p => p.name) : null;
}
export async function setSender(storeId: string, employeeId: string, on: boolean) {
  const all = await senderList(storeId);
  if (!all.some(p => p.id === employeeId)) throw new Error("This person does not work at this store");
  const next = all.filter(p => p.role !== "ADMIN" && (p.id === employeeId ? on : p.on)).map(p => p.id);
  await db.execute(sql`UPDATE stores SET order_senders = ${next.length ? sql`ARRAY[${sql.join(next.map(i => sql`${i}`), sql`, `)}]::text[]` : sql`ARRAY[]::text[]`} WHERE id = ${storeId}`);
}

export const ORDERING_SETTINGS_ROUTE = "/admin/ordering/settings";
export function orderingPerms(user: { role: string; allowedRoutes: string[] }) {
  return { canOrder: true, canSetUsage: user.role === "ADMIN" || user.allowedRoutes.includes(ORDERING_SETTINGS_ROUTE) || user.allowedRoutes.includes("*") };
}

/** Latest count wins; null clears it. The product must be one this store buys (or has usage for). */
export async function setStock(storeId: string, productId: string, qty: number | null, countedBy: string | null) {
  if (qty == null) { await db.execute(sql`DELETE FROM ordering_stock WHERE store_id = ${storeId} AND product_id = ${productId}`); return { ok: true }; }
  const [ok] = ((await db.execute(sql`SELECT 1 FROM supplier_products p WHERE p.id = ${productId} AND (
      EXISTS (SELECT 1 FROM product_prices x WHERE x.product_id = p.id AND x.store_id = ${storeId})
      OR EXISTS (SELECT 1 FROM ordering_usage u WHERE u.product_id = p.id AND u.store_id = ${storeId}))`)) as any).rows;
  if (!ok) throw new Error("This product is not on this store's list");
  await db.execute(sql`
    INSERT INTO ordering_stock (store_id, product_id, qty, counted_by, counted_at) VALUES (${storeId}, ${productId}, ${qty}, ${countedBy}, now())
    ON CONFLICT (store_id, product_id) DO UPDATE SET qty = EXCLUDED.qty, counted_by = EXCLUDED.counted_by, counted_at = now()`);
  return { ok: true };
}

/** The morning order reminder for one day (default: today in Sydney). Reads only; `text` is "" when nothing is due. */
export async function orderReminder(day: string = sydneyToday(), store?: string) {
  const stores = buildReminders(((await db.execute(sql.raw(reminderSql(day)))) as any).rows, day).filter(s => !store || s.store.toLowerCase() === store.toLowerCase());
  return { date: day, text: stores.map(s => s.text).join("\n\n"), stores };
}
