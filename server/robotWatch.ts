// Website order robot, second half: it reads the supplier's own order history (a "check" job the server
// hands out, never something the robot asks for), Crew pairs that with its own orders, and the pieces the
// supplier's order button will need are kept here: the press-once lock, the proof of the order, the login pause.
import type { Express, Request, Response } from "express";
import { sql } from "drizzle-orm";
import { db } from "./db";
import { unseal } from "./gmailInbox";
import { robotSiteOf } from "@shared/orderRobot";
import { matchOrders, priceCheck, loginAfter, settlePress, cleanStop, cleanLeftOut, type CrewOrder, type SiteOrder, type WatchRow } from "@shared/orderWatch";

const q = async (s: any) => ((await db.execute(s)) as any).rows as any[];
const ms = (t: any) => (t ? new Date(t).getTime() : 0);

const CHECK_EVERY_H = 24;     // once a day each site is read even with no order (finds orders placed outside Crew)
const AFTER_ORDER_MIN = 5;    // after the order button: look the order up in the supplier's history
const CHECK_GAP_MIN = 10;     // never read one site more often than this
const CHECKS_A_DAY = 8;       // …nor more than this many times a day on its own
const CHECK_STALE_MIN = 10;
const WATCH_DAYS = 30;

/** Website suppliers the robot has a script for, per store (login kept sealed). */
async function accounts() {
  const r = await q(sql`SELECT x.store_id, x.supplier_id, x.order_target, x.order_login, x.order_password, s.name AS supplier_name
    FROM ordering_supplier_settings x JOIN suppliers s ON s.id = x.supplier_id WHERE x.order_method = 'website'`);
  return r.map(x => ({ storeId: x.store_id as string, supplierId: x.supplier_id as string, supplierName: x.supplier_name as string,
    site: robotSiteOf(x.order_target), login: x.order_login as string | null, sealed: x.order_password as string | null })).filter(x => x.site) as
    { storeId: string; supplierId: string; supplierName: string; site: string; login: string | null; sealed: string | null }[];
}

export async function siteLocked(site: string | null | undefined) {
  if (!site) return false;
  return (await q(sql`SELECT 1 FROM robot_sites WHERE site = ${site} AND locked_at IS NOT NULL`)).length > 0;
}

/** The saved login for a site, or { locked } while its logins are paused. */
async function siteLogin(site: string) {
  if (await siteLocked(site)) return { locked: true as const };
  const a = (await accounts()).find(a => a.site === site && a.login && a.sealed);
  return a ? { login: a.login!, password: unseal(a.sealed!) } : null;
}

/** The robot typed a login: count failures; the second in a row pauses that site until a person resumes it. */
export async function loginResult(site: string, ok: boolean) {
  const [r] = await q(sql`INSERT INTO robot_sites (site) VALUES (${site}) ON CONFLICT (site) DO UPDATE SET site = excluded.site RETURNING login_fails`);
  const n = loginAfter(Number(r.login_fails), ok);
  await db.execute(sql`UPDATE robot_sites SET login_fails = ${n.fails}, locked_at = ${n.locked ? sql`coalesce(locked_at, now())` : null} WHERE site = ${site}`);
  return n;
}
export async function resumeLogin(site: string) {
  await db.execute(sql`UPDATE robot_sites SET login_fails = 0, locked_at = NULL WHERE site = ${site}`);
}

/** Queue the reads that are due: after a pressed order button, and once a day per site. */
export async function queueChecks() {
  await unsure(sql`place_pressed_at < now() - make_interval(mins => ${PRESS_WAIT_MIN})`, `: their order list could not settle it in ${PRESS_WAIT_MIN} minutes`);
  const acc = (await accounts()).filter(a => a.login && a.sealed);
  for (const site of Array.from(new Set(acc.map(a => a.site)))) {
    const [st] = await q(sql`SELECT
      (SELECT locked_at FROM robot_sites WHERE site = ${site}) AS locked,
      (SELECT max(created_at) FROM robot_checks WHERE site = ${site}) AS last,
      (SELECT max(done_at) FROM robot_checks WHERE site = ${site} AND status = 'done') AS done,
      (SELECT count(*)::int FROM robot_checks WHERE site = ${site} AND reason NOT IN ('manual', 'after-order', 'on-site') AND created_at > now() - interval '24 hours') AS today, -- a read after a pressed order is never held back by the day's count (4 Dec 2026: an order sat unread); it ends by itself once the order is settled or with a person
      EXISTS (SELECT 1 FROM purchase_orders WHERE channel = 'robot' AND robot_site = ${site} AND watch_at IS NULL
              AND NOT (status = 'placing' AND error IS NOT NULL) -- already with a person: no more reads for it (the daily read still settles it if their list shows it later)
              AND place_pressed_at BETWEEN now() - interval '2 days' AND now() - make_interval(mins => ${AFTER_ORDER_MIN})) AS after_order`);
    if (st.locked || st.today >= CHECKS_A_DAY || (st.last && Date.now() - ms(st.last) < CHECK_GAP_MIN * 60_000)) continue;
    const daily = !st.done || Date.now() - ms(st.done) > CHECK_EVERY_H * 3600_000;
    if (st.after_order || daily) await db.execute(sql`INSERT INTO robot_checks (site, reason) VALUES (${site}, ${st.after_order ? "after-order" : "daily"})`);
  }
}

/** The robot has no order to work on: give it a read of one site's order history, if one is due. */
export async function claimCheck() {
  await queueChecks();
  for (const x of await q(sql`UPDATE robot_checks SET status = 'failed', done_at = now(), error = 'Reading their order history did not finish in time'
    WHERE status = 'working' AND claimed_at < now() - make_interval(mins => ${CHECK_STALE_MIN}) RETURNING site, claimed_at`)) await answerOnList(x.site, x.claimed_at, false, "the read did not finish in time");
  const [c] = await q(sql`UPDATE robot_checks SET status = 'working', claimed_at = now()
    WHERE id = (SELECT id FROM robot_checks WHERE status = 'queued' ORDER BY created_at LIMIT 1 FOR UPDATE SKIP LOCKED) RETURNING id, site`);
  if (!c) return null;
  // orders whose items are already stored need not be opened again
  const known = (await q(sql`SELECT order_no FROM supplier_site_orders WHERE site = ${c.site} AND lines IS NOT NULL`)).map(r => r.order_no as string);
  return { id: c.id as string, kind: "orders" as const, site: c.site as string, days: WATCH_DAYS, known };
}

/** Login for a read the robot is doing right now (never otherwise). */
export async function checkLogin(id: string) {
  const [c] = await q(sql`SELECT site FROM robot_checks WHERE id = ${id} AND status = 'working'`);
  return c ? siteLogin(c.site) : null;
}

const isDay = (s: any) => typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s);
const numOrNull = (v: any) => (typeof v === "number" && isFinite(v) ? v : null);

/**
 * Escalate lists a new order as "Pending" and gives it its SO number later (the robot reports it as "Pending <total>", first seen 10 Dec 2026).
 * A stored Pending line that this read no longer shows becomes the one line that is new to Crew with the same total and the same items —
 * the line on their site and the Crew order that carries it are renamed together. No such line, or more than one: nothing is touched.
 */
const key = (ls: any) => JSON.stringify((Array.isArray(ls) ? ls : []).map((l: any) => `${String(l.code).trim()}×${Number(l.qty)}`).sort());
export async function pendingToNumber(site: string, orders: any[]) {
  const shown = new Set(orders.map(o => String(o.no).trim()));
  for (const p of await q(sql`SELECT order_no, total::float AS total, lines FROM supplier_site_orders WHERE site = ${site} AND order_no LIKE 'Pending %'`)) {
    if (shown.has(p.order_no) || !Array.isArray(p.lines) || !p.lines.length) continue;
    const same: any[] = [];
    for (const o of orders) if (!/^Pending /.test(String(o.no)) && numOrNull(o.total) === p.total && key(o.lines) === key(p.lines)
      && !(await q(sql`SELECT 1 FROM supplier_site_orders WHERE site = ${site} AND order_no = ${String(o.no).trim()}`)).length) same.push(o);
    if (same.length !== 1) continue;
    const no = String(same[0].no).trim();
    await db.execute(sql`UPDATE supplier_site_orders SET order_no = ${no} WHERE site = ${site} AND order_no = ${p.order_no}`);
    await db.execute(sql`UPDATE purchase_orders SET supplier_order_no = ${no} WHERE robot_site = ${site} AND supplier_order_no = ${p.order_no}`);
    console.log(`[order watch] ${site}: ${p.order_no} is now ${no}`);
  }
}

const siteOrdersOf = (raw: unknown) => (Array.isArray(raw) ? raw : []).filter(o => typeof o?.no === "string" && o.no.trim() && o.no.length <= 60 && isDay(o.date)).slice(0, 300);
/** What a read of their order list showed goes into supplier_site_orders (a line seen before keeps its first-seen time). */
async function storeSiteOrders(site: string, orders: any[]) {
  const c = { site };
  for (const o of orders) {
    const lines = Array.isArray(o.lines) ? JSON.stringify(o.lines.filter((l: any) => typeof l?.code === "string" && l.code && isFinite(Number(l.qty)))
      .slice(0, 200).map((l: any) => ({ code: String(l.code).trim().slice(0, 60), qty: Number(l.qty) }))) : null;
    await db.execute(sql`INSERT INTO supplier_site_orders (site, order_no, order_date, total, status, delivery, lines, invoice_no)
      VALUES (${c.site}, ${o.no.trim()}, ${o.date}, ${numOrNull(o.total)}, ${typeof o.status === "string" ? o.status.slice(0, 60) : null}, ${typeof o.delivery === "string" ? o.delivery.slice(0, 60) : null}, ${lines}::jsonb,
        ${typeof (o as any).invoice === "string" && (o as any).invoice.trim() ? (o as any).invoice.trim().slice(0, 60) : null})
      ON CONFLICT (site, order_no) DO UPDATE SET order_date = excluded.order_date, total = coalesce(excluded.total, supplier_site_orders.total), status = coalesce(excluded.status, supplier_site_orders.status),
        delivery = coalesce(excluded.delivery, supplier_site_orders.delivery), lines = coalesce(excluded.lines, supplier_site_orders.lines), invoice_no = coalesce(excluded.invoice_no, supplier_site_orders.invoice_no), seen_at = now()`);
  }
}

/**
 * An order that is being run AGAIN (a person's "Try again", or a later try): before anything is put in the cart or pressed, the robot reads
 * their order list and asks here. If the list shows this order already — a line first seen since the order was made, dated that day or later,
 * not another Crew order's, with the same items (a list without items, Pearl: only when this order's button was pressed before) — and only one
 * such line, the order is recorded as ordered with that number and nothing is ordered again. So pressing "Try again" on an order that did go
 * through cannot order twice (owner, 10 Dec 2026: "눌러도 문제가 생기지 않도록").
 */
/** Lines on their list that could be this order: first seen since the order was made, dated that day or later, not cancelled, not another Crew order's. */
const newLinesFor = (o: { id: string; robot_site: string; day: string; created_at: any }) => q(sql`SELECT s.order_no, s.order_date::text AS d, s.total::float AS total, s.delivery, s.lines FROM supplier_site_orders s
    WHERE s.site = ${o.robot_site} AND s.order_date >= ${o.day}::date AND s.first_seen_at >= ${new Date(o.created_at).toISOString()}::timestamptz AND coalesce(s.status, '') !~* 'cancel'
      AND NOT EXISTS (SELECT 1 FROM purchase_orders p WHERE p.robot_site = s.site AND p.supplier_order_no = s.order_no AND p.id <> ${o.id}) ORDER BY s.first_seen_at DESC`);
const hasLines = (s: any) => Array.isArray(s.lines) && s.lines.length > 0;
const ORDER_FOR_LIST = sql`o.id, o.robot_site, o.created_at, o.press_note, o.site_check, o.site_candidate, ((o.created_at AT TIME ZONE 'Australia/Sydney')::date)::text AS day,
      coalesce((SELECT json_agg(json_build_object('code', l.sku, 'qty', l.qty)) FROM purchase_order_lines l WHERE l.order_id = o.id AND l.qty > 0 AND coalesce(l.sku, '') <> ''), '[]'::json) AS lines`;

export type SiteCheck = { state: "asked" | "found" | "not_found" | "cannot_tell"; askedAt: string; at?: string; reads?: number; no?: string; total?: number | null; delivery?: string | null; why?: string };
const saveCheck = async (id: string, c: SiteCheck) => { await db.execute(sql`UPDATE purchase_orders SET site_check = ${JSON.stringify(c)}::jsonb WHERE id = ${id}`); return c; };
/**
 * "Is this order on their order list?" — asked when a person says they ordered on the supplier's site (contract: docs/rooms/order-robot-contract.md, E).
 * Queues one read of the list (nothing is ever pressed) and answers in purchase_orders.site_check. Safe to call any number of times.
 */
export async function askOnList(orderId: string): Promise<SiteCheck | null> {
  const [o] = await q(sql`SELECT o.id, o.robot_site, o.site_check FROM purchase_orders o WHERE o.id = ${orderId} AND o.channel = 'robot'`);
  if (!o) return null;
  const was: SiteCheck | null = o.site_check ?? null, now = new Date().toISOString();
  if (was?.state === "asked") return was;
  const cannot = (why: string) => saveCheck(o.id, { state: "cannot_tell", askedAt: now, at: now, reads: was?.reads ?? 0, why });
  if (!o.robot_site) return cannot("This supplier's order list cannot be read from Crew");
  if (await siteLocked(o.robot_site)) return cannot("Logins to the supplier's website are paused");
  if (!(await accounts()).some(a => a.site === o.robot_site && a.login && a.sealed)) return cannot("No saved login for the supplier's website");
  if (!(await q(sql`SELECT 1 FROM robot_checks WHERE site = ${o.robot_site} AND status = 'queued'`)).length)
    await db.execute(sql`INSERT INTO robot_checks (site, reason) VALUES (${o.robot_site}, 'on-site')`);
  return saveCheck(o.id, { state: "asked", askedAt: now, reads: was?.reads ?? 0 });
}
/** A read of one site ended: every question asked before that read began gets its answer. */
async function answerOnList(site: string, began: any, ok: boolean, message: string | null) {
  for (const o of await q(sql`SELECT ${ORDER_FOR_LIST} FROM purchase_orders o WHERE o.robot_site = ${site} AND o.site_check->>'state' = 'asked' AND (o.site_check->>'askedAt')::timestamptz <= ${new Date(began).toISOString()}::timestamptz`)) {
    const c: SiteCheck = o.site_check, at = new Date().toISOString(), reads = (c.reads ?? 0) + (ok ? 1 : 0);
    if (!ok) { await saveCheck(o.id, { ...c, state: "cannot_tell", at, why: `Their order list could not be read (${message?.slice(0, 200) ?? "no reason given"})` }); continue; }
    // a list without items (Pearl) cannot be compared: one new line since the order was made is taken as it — a person has said they ordered
    const fit = (await newLinesFor(o)).filter(s => !hasLines(s) || key(s.lines) === key(o.lines));
    await saveCheck(o.id, fit.length === 1 ? { ...c, state: "found", at, reads, no: fit[0].order_no, total: fit[0].total, delivery: fit[0].delivery ?? null }
      : fit.length ? { ...c, state: "cannot_tell", at, reads, why: `${fit.length} orders on their list could be this one (${fit.map(f => f.order_no).join(", ")})` }
      : { ...c, state: "not_found", at, reads, why: "Not on their order list" });
  }
}

/**
 * Their list shows a new order that no Crew order owns while a Crew order for that supplier is still open, and its items differ (or cannot be read):
 * it is kept on the newest open order as site_candidate, for the owner to be asked once (contract D). The same items need no question — alreadyOrdered takes them on the next run.
 */
async function candidates(site: string) {
  const [o] = await q(sql`SELECT ${ORDER_FOR_LIST} FROM purchase_orders o WHERE o.channel = 'robot' AND o.robot_site = ${site} AND o.status IN ('queued', 'failed', 'in_cart') ORDER BY o.created_at DESC LIMIT 1`);
  if (!o) return;
  const had = o.site_candidate ?? null;
  const c = (await newLinesFor(o)).find(s => !(hasLines(s) && key(s.lines) === key(o.lines)) && !(had?.answer === "no" && had.no === s.order_no));
  if (c && had?.no !== c.order_no) await db.execute(sql`UPDATE purchase_orders SET site_candidate = ${JSON.stringify({ no: c.order_no, date: c.d, total: c.total, lines: hasLines(c) ? c.lines : null, seenAt: new Date().toISOString() })}::jsonb WHERE id = ${o.id}`);
}

export async function alreadyOrdered(id: string, raw: unknown) {
  const [o] = await q(sql`SELECT ${ORDER_FOR_LIST} FROM purchase_orders o WHERE o.id = ${id} AND o.channel = 'robot' AND o.status = 'working' AND o.place_pressed_at IS NULL`);
  if (!o) return null;
  const orders = siteOrdersOf(raw);
  await pendingToNumber(o.robot_site, orders);
  await storeSiteOrders(o.robot_site, orders);
  const fit = (await newLinesFor(o)).filter(s => hasLines(s) ? key(s.lines) === key(o.lines) : !!o.press_note);
  if (fit.length !== 1) return null;
  const [done] = await q(sql`UPDATE purchase_orders SET status = 'sent', sent_at = coalesce(sent_at, now()), error = NULL, stop_reason = NULL, last_alert_at = NULL,
      supplier_order_no = ${fit[0].order_no}, supplier_total = coalesce(supplier_total, ${fit[0].total}), supplier_delivery = coalesce(supplier_delivery, ${fit[0].delivery ?? null}),
      press_note = ${`not ordered again: already on their order list as ${fit[0].order_no}`}
    WHERE id = ${id} AND status = 'working' AND place_pressed_at IS NULL RETURNING id`);
  return done ? { no: fit[0].order_no as string } : null;
}

/** The robot reports what the supplier's order history shows. */
export async function checkResult(id: string, r: { ok: boolean; message: string | null; from: string | null; orders: any[] }) {
  const orders = siteOrdersOf(r.orders);
  const [c] = await q(sql`UPDATE robot_checks SET status = ${r.ok ? "done" : "failed"}, done_at = now(), error = ${r.message?.slice(0, 500) ?? null},
      found = ${orders.length}, covers_from = ${r.ok && isDay(r.from) ? r.from : null}
    WHERE id = ${id} AND status = 'working' RETURNING site, claimed_at`);
  if (!c) return null;
  if (r.ok) await pendingToNumber(c.site, orders);
  await storeSiteOrders(c.site, orders);
  await answerOnList(c.site, c.claimed_at, r.ok, r.message);
  if (r.ok) await candidates(c.site);
  if (r.ok) await settle(c.site);
  else await unsure(sql`robot_site = ${c.site}`, `: their order list could not be read (${r.message?.slice(0, 200) ?? "no reason given"})`);
  return { site: c.site as string, found: orders.length };
}

type CrewRow = CrewOrder & { storeId: string; supplierId: string; status: string; pressed: boolean; channel: string; sentBy: string | null; est: number | null };

/** Crew's orders and the supplier's own list for one site, paired. null = the site has never been read. */
async function watch(site: string): Promise<{ checkedAt: Date; from: string; rows: (WatchRow & { crew?: CrewRow })[] } | null> {
  const [last] = await q(sql`SELECT done_at, covers_from::text AS covers_from FROM robot_checks WHERE site = ${site} AND status = 'done' ORDER BY done_at DESC LIMIT 1`);
  if (!last) return null;
  const [{ floor }] = await q(sql`SELECT ((now() AT TIME ZONE 'Australia/Sydney')::date - ${WATCH_DAYS}::int)::text AS floor`);
  const from = last.covers_from && last.covers_from > floor ? last.covers_from : floor;
  const crew: CrewRow[] = [];
  for (const a of (await accounts()).filter(a => a.site === site)) {
    const rows = await q(sql`
      SELECT o.id, o.status, o.channel, o.supplier_order_no, o.place_pressed_at IS NOT NULL AS pressed, e.nickname AS sent_by,
             ((coalesce(o.place_pressed_at AT TIME ZONE 'UTC', o.sent_at, o.created_at) AT TIME ZONE 'UTC') AT TIME ZONE 'Australia/Sydney')::date::text AS day,
             coalesce((SELECT json_agg(json_build_object('code', l.sku, 'qty', l.qty)) FROM purchase_order_lines l WHERE l.order_id = o.id AND l.qty > 0 AND coalesce(l.sku, '') <> ''), '[]'::json) AS lines,
             (SELECT sum(l.qty * (SELECT x.unit_price FROM product_prices x WHERE x.product_id = l.product_id AND x.store_id = o.store_id AND x.unit_price IS NOT NULL ORDER BY x.price_date DESC LIMIT 1))
                FROM purchase_order_lines l WHERE l.order_id = o.id AND l.qty > 0) AS est
      FROM purchase_orders o LEFT JOIN employees e ON e.id = o.sent_by
      WHERE o.store_id = ${a.storeId} AND o.supplier_id = ${a.supplierId}
        AND (o.status IN ('sent', 'placing') OR (o.status = 'cancelled' AND o.supplier_order_no IS NOT NULL))`); // a supplier-cancelled order still owns its line on their site
    for (const r of rows) crew.push({ id: r.id, date: r.day, no: r.supplier_order_no, lines: (r.lines ?? []).map((l: any) => ({ code: String(l.code), qty: Number(l.qty) })),
      storeId: a.storeId, supplierId: a.supplierId, status: r.status, pressed: !!r.pressed, channel: r.channel, sentBy: r.sent_by ?? null, est: r.est == null ? null : Number(r.est) });
  }
  const siteOrders: SiteOrder[] = (await q(sql`SELECT order_no, order_date::text AS d, total, status, lines, delivery, first_seen_at FROM supplier_site_orders WHERE site = ${site} AND order_date >= ${from}`))
    .map(r => ({ no: r.order_no, date: r.d, total: r.total == null ? null : Number(r.total), status: r.status, lines: r.lines ?? null, delivery: r.delivery ?? null, firstSeen: r.first_seen_at ? new Date(r.first_seen_at).toISOString() : null }));
  // a supplier-cancelled order is paired only so its line on their site is not called unknown; it is not shown
  return { checkedAt: new Date(last.done_at), from, rows: (matchOrders(crew, siteOrders, from) as (WatchRow & { crew?: CrewRow })[]).filter(r => r.crew?.status !== "cancelled") };
}

/**
 * After a read: an order whose button was pressed and whose items are found unchanged in the supplier's
 * history is done (this is how an unclear press is settled — never by pressing again). Anything else stays with a person.
 */
async function settle(site: string) {
  const w = await watch(site);
  if (!w) return;
  for (const r of w.rows) {
    if (r.crew?.status === "placing") continue; // an unclear press has its own, stricter rules below
    if (r.kind !== "match" || !r.crew || !r.site?.lines || r.crew.no) continue; // only a sure pairing is written down
    await db.execute(sql`UPDATE purchase_orders SET supplier_order_no = ${r.site.no}, supplier_total = coalesce(supplier_total, ${r.site.total}),
        sent_at = coalesce(sent_at, now())
      WHERE id = ${r.crew.id} AND supplier_order_no IS NULL AND status <> 'placing'`);
  }
  // An order whose button was pressed with no clear result: found on their list → ordered; read twice and not there → not ordered, a person may try again; anything else → a person looks.
  for (const c of w.rows.map(r => r.crew).filter((c): c is CrewRow => c?.status === "placing")) {
    const [o] = await q(sql`SELECT place_pressed_at, press_note, error,
        (SELECT count(*)::int FROM robot_checks k WHERE k.site = ${site} AND k.status = 'done' AND k.created_at > o.place_pressed_at) AS reads
      FROM purchase_orders o WHERE o.id = ${c.id} AND o.status = 'placing'`);
    if (!o) continue;
    const v = settlePress(c.id, w.rows, Number(o.reads), new Date(o.place_pressed_at).toISOString(), o.press_note), at = (d: any) => new Date(d).toLocaleTimeString("en-AU", { timeZone: "Australia/Sydney", hour: "numeric", minute: "2-digit" });
    if (v.verdict === "found") await db.execute(sql`UPDATE purchase_orders SET status = 'sent', sent_at = coalesce(sent_at, now()), error = NULL, stop_reason = NULL, last_alert_at = NULL,
        supplier_order_no = ${v.site.no}, supplier_total = coalesce(supplier_total, ${v.site.total}), supplier_delivery = coalesce(supplier_delivery, ${v.site.delivery ?? null})
      WHERE id = ${c.id} AND status = 'placing'`);
    // not there: the one press is spent and proved empty, so a person may start it again ("Try again" empties the cart first, as always)
    else if (v.verdict === "not_there") await db.execute(sql`UPDATE purchase_orders SET status = 'failed', place_pressed_at = NULL, last_alert_at = NULL, stop_reason = '{"reason":"not_ordered","who":"staff","ordered":"no"}'::jsonb,
        press_note = ${`pressed ${at(o.place_pressed_at)}, not on their order list at ${at(new Date())}${o.press_note ? ` (${o.press_note})` : ""}`.slice(0, 500)},
        error = ${`NOT ordered — the order button was pressed at ${at(o.place_pressed_at)}, but the supplier's order list does not show this order (read ${o.reads} times, last at ${at(new Date())}). Nothing was ordered. Press "Try again" to order it, or "Cancel".`}
      WHERE id = ${c.id} AND status = 'placing'`);
    else if (v.verdict === "unsure" && !o.error) await unsure(sql`id = ${c.id}`, `: ${v.why}`);
  }
  await db.execute(sql`UPDATE purchase_orders SET watch_at = now() WHERE robot_site = ${site} AND place_pressed_at IS NOT NULL AND watch_at IS NULL AND status <> 'placing'`);
}

/** An unclear press nobody could settle: it stays 'placing' (never run again), now with a red band that sends a person to the supplier's order list. */
const unsure = (where: ReturnType<typeof sql>, why: string) => db.execute(sql`UPDATE purchase_orders SET last_alert_at = NULL,
    stop_reason = jsonb_build_object('reason', 'unclear', 'who', 'owner', 'ordered', 'unclear', 'said', ${why.replace(/^: /, "")}::text),
    error = left('The order button was pressed but it is not clear whether the order went through' || ${why} || coalesce(' — seen after the button: ' || press_note, '') || '. Do not send this order again. The owner has been told and will settle it.', 700)
  WHERE status = 'placing' AND error IS NULL AND ${where}`);
const PRESS_WAIT_MIN = 40; // an unclear press not settled by then (their list could not be read, or reads ran out) goes to a person

/** Owner's view for one store: per website supplier, when it was last read and what does not pair up. */
export async function watchView(storeId: string) {
  const out: any[] = [];
  for (const a of (await accounts()).filter(a => a.storeId === storeId)) {
    const [st] = await q(sql`SELECT
      (SELECT locked_at FROM robot_sites WHERE site = ${a.site}) AS locked,
      (SELECT status FROM robot_checks WHERE site = ${a.site} ORDER BY created_at DESC LIMIT 1) AS last_status,
      (SELECT error FROM robot_checks WHERE site = ${a.site} ORDER BY created_at DESC LIMIT 1) AS last_error`);
    const w = await watch(a.site);
    const [{ recent }] = await q(sql`SELECT ((now() AT TIME ZONE 'Australia/Sydney')::date - 14)::text AS recent`);
    out.push({
      site: a.site, supplierId: a.supplierId, supplierName: a.supplierName, hasLogin: !!(a.login && a.sealed), loginPaused: !!st.locked,
      checkedAt: w?.checkedAt ?? null, from: w?.from ?? null, busy: st.last_status === "queued" || st.last_status === "working",
      error: st.last_status === "failed" ? st.last_error ?? "Failed" : null,
      rows: (w?.rows ?? []).filter(r => (r.crew ? r.crew.storeId === storeId && r.crew.supplierId === a.supplierId : true) && (r.crew?.date ?? r.site!.date) >= recent)
        .map(r => ({ kind: r.kind, date: r.crew?.date ?? r.site!.date, no: r.site?.no ?? r.crew?.no ?? null, total: r.site?.total ?? null, siteStatus: r.site?.status ?? null,
          est: r.crew?.est ?? null, crewId: r.crew?.id ?? null, sentBy: r.crew?.sentBy ?? null, channel: r.crew?.channel ?? null, diffs: r.diffs ?? [] }))
        .sort((x, y) => y.date.localeCompare(x.date)),
    });
  }
  return out;
}

/**
 * For the alerts room (texts / group chat): what a person should hear about, in plain English. Nothing sends these yet.
 * Each has a stable key so one problem is told once.
 */
export async function watchProblems() {
  const out: { key: string; storeId: string | null; text: string }[] = [];
  const acc = await accounts();
  for (const site of Array.from(new Set(acc.map(a => a.site)))) {
    const name = acc.find(a => a.site === site)!.supplierName;
    if (await siteLocked(site)) out.push({ key: `login:${site}`, storeId: null, text: `[Order] ${name}: website login failed twice, so logins are paused. Check the saved login, then resume.` });
    const w = await watch(site);
    for (const r of w?.rows ?? []) {
      if (r.kind === "site_only") out.push({ key: `site:${site}:${r.site!.no}`, storeId: null, text: `[Order] ${name}: order ${r.site!.no} (${r.site!.date}) is on their website but was not recorded here.` });
      else if (r.kind === "differs" && r.crew?.pressed) out.push({ key: `diff:${r.crew.id}`, storeId: r.crew.storeId, text: `[Order] ${name}: order ${r.site!.no} on their website differs from what was sent — ${r.diffs!.join("; ")}` });
      else if (r.kind === "crew_only" && r.crew?.pressed) out.push({ key: `missing:${r.crew.id}`, storeId: r.crew.storeId, text: `[Order] ${name}: the order sent on ${r.crew.date} is not in their website's order history.` });
    }
  }
  for (const o of await q(sql`SELECT o.id, o.store_id, s.name FROM purchase_orders o JOIN suppliers s ON s.id = o.supplier_id WHERE o.status = 'placing' AND o.place_pressed_at < now() - interval '30 minutes'`))
    out.push({ key: `placing:${o.id}`, storeId: o.store_id, text: `[Order] ${o.name}: the order may or may not have gone through. Check their website before ordering again.` });
  for (const o of await q(sql`SELECT o.id, o.store_id, s.name FROM purchase_orders o JOIN suppliers s ON s.id = o.supplier_id WHERE o.price_over AND o.created_at > now() - interval '2 days'`))
    out.push({ key: `price:${o.id}`, storeId: o.store_id, text: `[Order] ${o.name}: the order costs over 10% more or less than expected. It was still sent.` });
  return out;
}

/** The one moment before the supplier's order button: true exactly once per order. After this the order is never run again. */
export async function pressing(id: string) {
  return (await q(sql`UPDATE purchase_orders SET place_pressed_at = now(), status = 'placing'
    WHERE id = ${id} AND channel = 'robot' AND status = 'working' AND place_pressed_at IS NULL RETURNING id`)).length > 0;
}

/** Result of an order whose button was pressed. Sure (order number read) → sent with its proof; unsure → stays 'placing', shown as being processed, until settle() has read their order list. null = not such an order. */
export async function placeResult(id: string, r: { placed: boolean; orderNo: string | null; total: number | null; delivery: string | null; shot: string | null; cartShot?: string | null; message: string | null; why?: unknown; leftOut?: unknown }) {
  const sure = r.placed && !!r.orderNo, why = cleanStop(r.why), lo = cleanLeftOut(r.leftOut), left = lo ? JSON.stringify(lo) : null;
  // A stop after the order button that the script knows did not order (Pearl: its address and date screens come after "Place Order", and the order only goes with what follows them).
  // It goes straight back as NOT ordered, the press given back — no wait for the order-list check.
  if (!sure && why?.ordered === "no") {
    const next = why.reason === "delivery_day" && why.who !== "retry" /* retry = a next-delivery-only supplier: there is no day to change */ ? 'Change the day in Crew and press "Try again", or press "Cancel".' : why.who === "staff" || why.who === "retry" ? 'Press "Try again", or "Cancel".' : "The owner has been told.";
    const [o] = await q(sql`UPDATE purchase_orders SET status = 'failed', place_pressed_at = NULL, last_alert_at = NULL, stop_reason = ${JSON.stringify(why)}::jsonb,
        placed_shot = coalesce(${r.shot}, placed_shot), robot_shot = coalesce(${r.cartShot ?? null}, robot_shot),
        error = ${`NOT ordered — ${r.message?.slice(0, 400) ?? "the supplier's site stopped before the order went"}. ${next}`}
      WHERE id = ${id} AND channel = 'robot' AND status = 'placing' RETURNING status`);
    return (o?.status as string | undefined) ?? null;
  }
  const [o] = await q(sql`UPDATE purchase_orders SET
      status = ${sure ? "sent" : "placing"}, sent_at = CASE WHEN ${sure} THEN now() ELSE sent_at END,
      supplier_order_no = coalesce(${r.orderNo}, supplier_order_no), supplier_total = coalesce(${r.total}, supplier_total), supplier_delivery = coalesce(${r.delivery}, supplier_delivery),
      placed_shot = coalesce(${r.shot}, placed_shot), robot_shot = coalesce(${r.cartShot ?? null}, robot_shot), last_alert_at = NULL, left_out = ${left}::jsonb,
      error = ${sure ? r.message?.slice(0, 500) ?? null : null}, press_note = ${sure ? null : r.message?.slice(0, 300) ?? "no order number seen"},
      stop_reason = ${sure ? null : JSON.stringify({ ...(why ?? { reason: "unclear", who: "owner" }), ordered: "unclear" })}::jsonb
    WHERE id = ${id} AND channel = 'robot' AND status = 'placing' RETURNING status`);
  return (o?.status as string | undefined) ?? null;
}

/** After the cart is filled: say (never stop) when prices are off or something is sold out, with the same-group products to use instead. */
export async function cartNotes(id: string, cart: any[], unavailable: any[]) {
  const lines = await q(sql`
    SELECT l.sku, l.name, l.qty, p.group_id, p.id AS product_id, o.store_id, coalesce(p.weighed, false) AS weighed,
           (SELECT x.unit_price FROM product_prices x WHERE x.product_id = l.product_id AND x.store_id = o.store_id AND x.unit_price IS NOT NULL ORDER BY x.price_date DESC LIMIT 1) AS price
    FROM purchase_order_lines l JOIN purchase_orders o ON o.id = l.order_id LEFT JOIN supplier_products p ON p.id = l.product_id
    WHERE l.order_id = ${id} AND l.qty > 0`);
  const seen = (Array.isArray(cart) ? cart : []).filter(c => typeof c?.code === "string").map(c => ({ code: c.code as string, price: numOrNull(c.price) }));
  // sold by weight: the site's price is per fish/box while the invoice is per kg — not comparable
  const pc = priceCheck(lines.filter(l => !l.weighed).map(l => ({ code: String(l.sku ?? ""), name: l.name, qty: Number(l.qty), price: l.price == null ? null : Number(l.price) })), seen);
  const gone = new Set((Array.isArray(unavailable) ? unavailable : []).map(c => String(c).trim().toUpperCase()));
  const alts: string[] = [];
  for (const l of lines.filter(l => gone.has(String(l.sku ?? "").trim().toUpperCase()) && l.group_id)) {
    const m = await q(sql`SELECT coalesce(nullif(p.nickname, ''), p.name) AS name, s.name AS supplier FROM supplier_products p JOIN suppliers s ON s.id = p.supplier_id
      WHERE p.group_id = ${l.group_id} AND p.id <> ${l.product_id} AND NOT p.hidden
      ORDER BY EXISTS (SELECT 1 FROM group_picks gp WHERE gp.group_id = p.group_id AND gp.product_id = p.id AND gp.store_id = ${l.store_id}) DESC, p.name LIMIT 3`);
    if (m.length) alts.push(`Instead of ${l.name}: ${m.map(x => `${x.name} (${x.supplier})`).join(", ")}`);
  }
  const note = [pc.note, ...alts].filter(Boolean).join("; ");
  if (note || pc.over) await db.execute(sql`UPDATE purchase_orders SET price_over = ${pc.over}, error = left(concat_ws('; ', nullif(error, ''), ${note || null}), 900) WHERE id = ${id}`);
  return { over: pc.over, note: note || null };
}

async function siteOfOrder(id: string) {
  return ((await q(sql`SELECT robot_site FROM purchase_orders WHERE id = ${id}`))[0]?.robot_site as string | undefined) ?? null;
}

export function registerRobotWatch(app: Express, robotOk: (req: Request) => boolean, saveShot: (b64: unknown, tag: string) => Promise<string | null>) {
  const robot = (fn: (req: Request, res: Response) => Promise<unknown>) => async (req: Request, res: Response) => {
    if (!robotOk(req)) return res.status(401).json({ error: "Bad robot token" });
    try { await fn(req, res); } catch (err: any) { res.status(500).json({ error: err?.message ?? "Failed" }); }
  };
  const str = (v: unknown, n = 500) => (typeof v === "string" && v.trim() ? v.trim().slice(0, n) : null);
  app.post("/api/robot/checks/:id/login", robot(async (req, res) => { const l = await checkLogin(req.params.id); l ? res.json(l) : res.status(404).json({ error: "No saved login for this check" }); }));
  app.post("/api/robot/checks/:id/result", robot(async (req, res) => {
    const b = req.body ?? {};
    const r = await checkResult(req.params.id, { ok: b.ok === true, message: str(b.message), from: str(b.from, 10), orders: b.orders });
    r ? res.json(r) : res.status(409).json({ error: "Not a running check" });
  }));
  app.post("/api/robot/login-result", robot(async (req, res) => {
    const site = str(req.body?.site, 40);
    if (!site) return res.status(400).json({ error: "site is required" });
    res.json(await loginResult(site, req.body?.ok === true));
  }));
  // the single gate in front of the supplier's order button
  app.post("/api/robot/orders/:id/already", robot(async (req, res) => { res.json({ already: await alreadyOrdered(req.params.id, req.body?.orders) }); }));
  app.post("/api/robot/orders/:id/pressing", robot(async (req, res) => { res.json({ go: await pressing(req.params.id) }); }));
  app.post("/api/robot/orders/:id/placed", robot(async (req, res) => {
    const b = req.body ?? {};
    const status = await placeResult(req.params.id, { placed: b.placed === true, orderNo: str(b.orderNo, 60), total: numOrNull(b.total), delivery: str(b.delivery, 60), shot: await saveShot(b.screenshot, "robot-placed"), cartShot: await saveShot(b.cartScreenshot, "robot-cart"), message: str(b.message), why: b.why, leftOut: b.leftOut });
    if (status === "failed" || status === "placing") setTimeout(() => import("./secondLook").then(m => m.secondLook(req.params.id, { shotB64: b.screenshot, pageText: b.pageText })).catch(e => console.error("second look failed", e)), 0);
    status ? res.json({ status }) : res.status(409).json({ error: "The order button was not pressed for this order" });
  }));
  // owner: what the supplier sites show against Crew's orders; read a site now; resume paused logins
  const admin = (fn: (req: Request, res: Response) => Promise<unknown>) => async (req: Request, res: Response) => {
    if (req.user?.role !== "ADMIN") return res.status(403).json({ error: "FORBIDDEN_ADMIN_ONLY" });
    try { await fn(req, res); } catch (err: any) { res.status(500).json({ error: err?.message ?? "Failed" }); }
  };
  app.get("/api/ordering/:storeId/watch", admin(async (req, res) => { res.json(await watchView(req.params.storeId)); }));
  app.post("/api/ordering/:storeId/watch/check", admin(async (req, res) => {
    const a = (await accounts()).find(a => a.storeId === req.params.storeId && a.site === req.body?.site);
    if (!a) return res.status(400).json({ error: "No such website supplier in this store" });
    if (req.body?.resume === true) await resumeLogin(a.site);
    if (!(await q(sql`SELECT 1 FROM robot_checks WHERE site = ${a.site} AND status IN ('queued', 'working')`)).length)
      await db.execute(sql`INSERT INTO robot_checks (site, reason) VALUES (${a.site}, 'manual')`);
    res.json({ ok: true });
  }));
}

export { siteOfOrder };
