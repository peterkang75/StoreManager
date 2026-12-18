import { sql } from "drizzle-orm";
import { db } from "./db";
import { parsePack, type Pack, type PackUnit } from "@shared/packSize";
import { shortSupplier } from "@shared/orderReminder";
import { INCLUSIVE_FAMILIES } from "./lineItemParser";

// Product catalogue (stage A). invoice_line_items → one card per supplier product
// (supplier_products) and one price-history row per line (product_prices).
// Line items get deleted and re-inserted when an invoice is re-extracted, so an
// invoice's history rows are replaced as a whole rather than matched line by line.

// Not stock: delivery/fuel/card surcharges, rent and levies, accounting schedules.
const FEE_RE = /surcharge|freight|fuel levy|\blevy\b|delivery|service fee|card fee|\brent\b|outgoings|promotion|schedule/i;

export function productKey(sku: string | null | undefined, description: string): string {
  const code = (sku ?? "").trim();
  // letters+digits only: Pearl prints the same salmon with and without spaces
  return code ? `SKU:${code.toUpperCase()}` : `DESC:${description.toUpperCase().replace(/[^A-Z0-9]/g, "")}`;
}

/**
 * Every price is shown incl. GST. Ex-GST lines get their own GST added (unit price scaled
 * by the same ratio); a line whose GST could not be read keeps the printed ex-GST figure
 * and says so in the note.
 */
export function incGst(l: { unit_price: number | null; line_total: number; gst_amount: number | null }, inclusive: boolean) {
  const lt = Number(l.line_total), up = l.unit_price == null ? null : Number(l.unit_price);
  if (inclusive) return { unitPrice: up, lineTotal: lt, note: null };
  if (l.gst_amount == null) return { unitPrice: up, lineTotal: lt, note: "GST 미확인 — GST 제외 금액" };
  const gst = Number(l.gst_amount);
  const ratio = lt ? (lt + gst) / lt : 1;
  return { unitPrice: up == null ? null : Math.round(up * ratio * 10000) / 10000, lineTotal: Math.round((lt + gst) * 100) / 100, note: null };
}

/**
 * Invoices whose line items are newer than their history rows (or have none yet).
 * apply=false only counts. Returns what would be / was created.
 */
export async function syncProducts(apply: boolean) {
  const pending = ((await db.execute(sql`
    SELECT i.id, i.supplier_id, s.name AS supplier, i.invoice_date, i.store_id, r.family
    FROM supplier_invoices i
    JOIN suppliers s ON s.id = i.supplier_id
    JOIN invoice_line_item_runs r ON r.invoice_id = i.id AND r.status = 'OK'
    WHERE i.status <> 'DELETED'
      AND NOT EXISTS (SELECT 1 FROM product_prices pp WHERE pp.invoice_id = i.id AND pp.source = 'invoice' AND pp.created_at >= r.created_at)
    ORDER BY i.invoice_date`)) as any).rows as Array<{ id: string; supplier_id: string; supplier: string; invoice_date: string; store_id: string | null; family: string | null }>;

  const existing = new Set(((await db.execute(sql`SELECT supplier_id || '|' || product_key AS k FROM supplier_products`)) as any).rows.map((r: any) => r.k));
  const newKeys = new Set<string>();
  const bySupplier: Record<string, { invoices: number; prices: number; newProducts: number }> = {};
  let prices = 0;

  for (const inv of pending) {
    const lines = ((await db.execute(sql`
      SELECT description, sku, qty, unit, unit_price, line_total, gst_amount FROM invoice_line_items WHERE invoice_id = ${inv.id}`)) as any).rows as any[];
    const b = (bySupplier[inv.supplier] ??= { invoices: 0, prices: 0, newProducts: 0 });
    b.invoices++;
    for (const l of lines) {
      const k = `${inv.supplier_id}|${productKey(l.sku, l.description)}`;
      if (!existing.has(k) && !newKeys.has(k)) { newKeys.add(k); b.newProducts++; }
    }
    b.prices += lines.length; prices += lines.length;
    if (!apply) continue;

    await db.transaction(async (tx) => {
      await tx.execute(sql`DELETE FROM product_prices WHERE invoice_id = ${inv.id} AND source = 'invoice'`);
      for (const l of lines) {
        const price = incGst(l, INCLUSIVE_FAMILIES.includes(inv.family ?? ""));
        const key = productKey(l.sku, l.description);
        const kind = FEE_RE.test(l.description) ? "fee" : "goods";
        // newest invoice wins for description/unit, unless the owner renamed the card
        const [p] = ((await tx.execute(sql`
          INSERT INTO supplier_products (supplier_id, product_key, name, raw_description, sku, unit, kind)
          VALUES (${inv.supplier_id}, ${key}, ${l.description}, ${l.description}, ${l.sku}, ${l.unit}, ${kind})
          ON CONFLICT (supplier_id, product_key) DO UPDATE SET
            raw_description = EXCLUDED.raw_description,
            unit = coalesce(EXCLUDED.unit, supplier_products.unit),
            name = CASE WHEN supplier_products.name_edited THEN supplier_products.name ELSE EXCLUDED.name END,
            updated_at = now()
          RETURNING id`)) as any).rows;
        await tx.execute(sql`
          INSERT INTO product_prices (product_id, price_date, unit_price, qty, unit, line_total, invoice_id, store_id, source, note)
          VALUES (${p.id}, ${inv.invoice_date}, ${price.unitPrice}, ${l.qty}, ${l.unit}, ${price.lineTotal}, ${inv.id}, ${inv.store_id}, 'invoice', ${price.note})`);
      }
    });
  }
  console.log(`[products] sync apply=${apply} invoices=${pending.length} prices=${prices} newProducts=${newKeys.size}`);
  return { apply, invoices: pending.length, prices, newProducts: newKeys.size, bySupplier };
}

/** After the owner's first reviewed fill (any card exists), keep the catalogue current every 15 min. */
export function startProductSync(): void {
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      const any = ((await db.execute(sql`SELECT 1 FROM supplier_products LIMIT 1`)) as any).rows;
      if (any.length) await syncProducts(true);
    } catch (err: any) { console.warn("[products] sync failed:", err?.message ?? err); }
    finally { running = false; }
  };
  // every 5 minutes, first at 2: with deploys less than 15 minutes apart a 15-minute interval never fired,
  // and prices follow the invoice re-read (which starts at 1 minute) without a long wait
  setTimeout(() => void tick(), 2 * 60 * 1000).unref();
  setInterval(() => void tick(), 5 * 60 * 1000).unref();
}

/** Catalogue rows with latest / previous price (previous = the last different unit price). */
export async function listProducts(opts: { supplierId?: string; q?: string; includeHidden?: boolean; includeFees?: boolean; groupId?: string; storeId?: string }) {
  const where = [sql`TRUE`];
  if (opts.supplierId) where.push(sql`p.supplier_id = ${opts.supplierId}`);
  if (!opts.includeHidden) where.push(sql`NOT p.hidden`);
  if (!opts.includeFees) where.push(sql`p.kind = 'goods'`);
  if (opts.groupId) where.push(sql`p.group_id = ${opts.groupId}`);
  // a store "uses" a product once one of its invoices bought it; a product no store has bought yet
  // (added by hand, no invoice) shows under every store, otherwise it is saved but never listed
  if (opts.storeId) where.push(sql`(EXISTS (SELECT 1 FROM product_prices x WHERE x.product_id = p.id AND x.store_id = ${opts.storeId})
    OR NOT EXISTS (SELECT 1 FROM product_prices x WHERE x.product_id = p.id AND x.store_id IS NOT NULL))`);
  if (opts.q?.trim()) {
    const like = `%${opts.q.trim()}%`;
    where.push(sql`(p.name ILIKE ${like} OR coalesce(p.nickname,'') ILIKE ${like} OR coalesce(p.brand,'') ILIKE ${like} OR coalesce(p.sku,'') ILIKE ${like} OR coalesce(p.raw_description,'') ILIKE ${like})`);
  }
  const rows: any[] = ((await db.execute(sql`
    WITH h AS (
      SELECT pp.*, row_number() OVER (PARTITION BY pp.product_id ORDER BY pp.price_date DESC, pp.created_at DESC) rn
      FROM product_prices pp WHERE pp.unit_price IS NOT NULL)
    SELECT p.id, p.supplier_id, s.name AS supplier_name, s.short_name, p.name, p.nickname, p.brand, p.sku, p.unit, p.kind, p.hidden, p.source,
           p.group_id, g.name AS group_name, p.pack_qty, p.pack_unit, p.raw_description, p.photo_url,
           p.staff_unit, p.staff_per, p.order_unit, p.weighed, p.unit_kg,
           last.unit_price AS last_price, last.note AS last_note, last.source AS last_source, last.price_date AS last_date, last.unit AS last_unit,
           (SELECT h2.unit_price FROM h h2 WHERE h2.product_id = p.id AND h2.rn > 1 AND abs(h2.unit_price - last.unit_price) > 0.004 ORDER BY h2.rn LIMIT 1) AS prev_price,
           (SELECT count(*)::int FROM product_prices x WHERE x.product_id = p.id) AS buy_count,
           (SELECT coalesce(array_agg(DISTINCT x.store_id), '{}') FROM product_prices x WHERE x.product_id = p.id AND x.store_id IS NOT NULL) AS store_ids,
           (SELECT round(avg(x.qty)::numeric, 2) FROM product_prices x WHERE x.product_id = p.id AND x.qty IS NOT NULL) AS avg_qty,
           -- the store's "+" (ordering_pins), as the order screen reads it
           (SELECT ((pin.pinned_at AT TIME ZONE 'UTC') AT TIME ZONE 'Australia/Sydney')::date::text FROM ordering_pins pin WHERE pin.product_id = p.id AND pin.store_id = ${opts.storeId ?? null}) AS pinned_on,
           -- last day it was ordered (invoice, or an order sent from Crew), any store: same idea as orderingStore's last_ordered
           greatest((SELECT max(x.price_date)::date FROM product_prices x WHERE x.product_id = p.id),
                    (SELECT max(((coalesce(po.sent_at, po.created_at) AT TIME ZONE 'UTC') AT TIME ZONE 'Australia/Sydney')::date)
                       FROM purchase_order_lines pl JOIN purchase_orders po ON po.id = pl.order_id
                      WHERE pl.product_id = p.id AND po.status = 'sent' AND pl.qty > 0))::text AS last_ordered,
           -- the supplier's latest order day, any store and any product (not narrowed by the search)
           greatest((SELECT max(x.price_date)::date FROM product_prices x JOIN supplier_products sp ON sp.id = x.product_id WHERE sp.supplier_id = p.supplier_id),
                    (SELECT max(((coalesce(po.sent_at, po.created_at) AT TIME ZONE 'UTC') AT TIME ZONE 'Australia/Sydney')::date)
                       FROM purchase_order_lines pl JOIN purchase_orders po ON po.id = pl.order_id JOIN supplier_products sp ON sp.id = pl.product_id
                      WHERE sp.supplier_id = p.supplier_id AND po.status = 'sent' AND pl.qty > 0))::text AS supplier_latest
    FROM supplier_products p
    JOIN suppliers s ON s.id = p.supplier_id
    LEFT JOIN item_groups g ON g.id = p.group_id
    LEFT JOIN h last ON last.product_id = p.id AND last.rn = 1
    WHERE ${sql.join(where, sql` AND `)}
    ORDER BY s.name, p.name`)) as any).rows;
  return rows.map((r: any) => {
    const unit = r.last_unit ?? r.unit;
    const lastPrice = r.last_price == null ? null : Number(r.last_price);
    // the owner's pack wins; otherwise read it from the invoice description (the name may be renamed)
    const owner: Pack | null = r.pack_qty > 0 && r.pack_unit ? { qty: Number(r.pack_qty), unit: r.pack_unit as PackUnit } : null;
    const auto = owner ? null : parsePack(r.raw_description ?? r.name, unit);
    const pack = owner ?? auto;
    return {
      id: r.id, supplierId: r.supplier_id, supplierName: r.supplier_name, supplierShort: (r.short_name as string | null)?.trim() || shortSupplier(r.supplier_name), name: r.name, nickname: r.nickname, brand: r.brand, sku: r.sku, photoUrl: r.photo_url as string | null,
      conv: { staffUnit: r.staff_unit, staffPer: r.staff_per == null ? null : Number(r.staff_per), orderUnit: r.order_unit, weighed: !!r.weighed, unitKg: r.unit_kg == null ? null : Number(r.unit_kg) },
      unit, kind: r.kind, hidden: r.hidden, source: r.source, groupId: r.group_id, groupName: r.group_name,
      pack, packAuto: !owner && !!auto,
      lastPrice, lastNote: r.last_source === "manual" ? null : r.last_note, lastDate: r.last_date,
      prevPrice: r.prev_price == null ? null : Number(r.prev_price),
      perUnitPrice: lastPrice != null && pack ? Math.round((lastPrice / pack.qty) * 10000) / 10000 : null,
      lastOrdered: r.last_ordered as string | null, pinnedOn: r.pinned_on as string | null, supplierLatest: r.supplier_latest as string | null,
      buyCount: r.buy_count, storeIds: (r.store_ids ?? []) as string[], avgQty: r.avg_qty == null ? null : Number(r.avg_qty),
    };
  });
}

export async function productHistory(productId: string) {
  return ((await db.execute(sql`
    SELECT pp.id, pp.price_date, pp.unit_price, pp.qty, pp.unit, pp.line_total, pp.source, pp.note,
           i.invoice_number, i.id AS invoice_id, st.name AS store
    FROM product_prices pp
    LEFT JOIN supplier_invoices i ON i.id = pp.invoice_id
    LEFT JOIN stores st ON st.id = pp.store_id
    WHERE pp.product_id = ${productId}
    ORDER BY pp.price_date, pp.created_at`)) as any).rows.map((r: any) => ({
      id: r.id, date: r.price_date, unitPrice: r.unit_price == null ? null : Number(r.unit_price),
      qty: r.qty == null ? null : Number(r.qty), unit: r.unit, lineTotal: r.line_total == null ? null : Number(r.line_total),
      source: r.source, note: r.note, invoiceNumber: r.invoice_number, invoiceId: r.invoice_id, store: r.store,
    }));
}

export async function createManualProduct(input: { supplierId: string; name: string; unit?: string | null; brand?: string | null; price?: number | null; priceDate?: string | null; note?: string | null; storeId?: string | null }) {
  const key = `MANUAL:${input.name.toUpperCase().replace(/[^A-Z0-9가-힣]/g, "")}`;
  const [p] = ((await db.execute(sql`
    INSERT INTO supplier_products (supplier_id, product_key, name, name_edited, unit, brand, source)
    VALUES (${input.supplierId}, ${key}, ${input.name}, true, ${input.unit ?? null}, ${input.brand ?? null}, 'manual')
    ON CONFLICT (supplier_id, product_key) DO NOTHING RETURNING id`)) as any).rows;
  if (!p) throw new Error("A product with this name already exists for this supplier");
  if (input.price != null) await addManualPrice(p.id, { price: input.price, date: input.priceDate, unit: input.unit, note: input.note, storeId: input.storeId });
  return p.id as string;
}

export async function addManualPrice(productId: string, input: { price: number; date?: string | null; qty?: number | null; unit?: string | null; note?: string | null; storeId?: string | null }) {
  const date = input.date || new Date().toLocaleDateString("en-CA", { timeZone: "Australia/Sydney" });
  // the store makes the product show on that store's order screen (orderingSheet needs a store price)
  await db.execute(sql`
    INSERT INTO product_prices (product_id, store_id, price_date, unit_price, qty, unit, source, note)
    VALUES (${productId}, ${input.storeId ?? null}, ${date}, ${input.price}, ${input.qty ?? null}, ${input.unit ?? null}, 'manual', ${input.note ?? null})`);
}

export async function updateProduct(productId: string, patch: { name?: string; nickname?: string | null; brand?: string | null; unit?: string | null; hidden?: boolean; kind?: "goods" | "fee"; groupId?: string | null; pack?: Pack | null;
  sku?: string | null; conv?: { staffUnit: string | null; staffPer: number | null; orderUnit: string | null; weighed: boolean; unitKg: number | null } }) {
  await db.execute(sql`
    UPDATE supplier_products SET
      name = coalesce(${patch.name ?? null}, name),
      name_edited = name_edited OR ${patch.name != null},
      nickname = CASE WHEN ${patch.nickname !== undefined} THEN ${patch.nickname ?? null} ELSE nickname END,
      brand = CASE WHEN ${patch.brand !== undefined} THEN ${patch.brand ?? null} ELSE brand END,
      unit = CASE WHEN ${patch.unit !== undefined} THEN ${patch.unit ?? null} ELSE unit END,
      hidden = coalesce(${patch.hidden ?? null}, hidden),
      kind = coalesce(${patch.kind ?? null}, kind),
      group_id = CASE WHEN ${patch.groupId !== undefined} THEN ${patch.groupId ?? null} ELSE group_id END,
      pack_qty = CASE WHEN ${patch.pack !== undefined} THEN ${patch.pack?.qty ?? null}::real ELSE pack_qty END,
      pack_unit = CASE WHEN ${patch.pack !== undefined} THEN ${patch.pack?.unit ?? null} ELSE pack_unit END,
      sku = CASE WHEN ${patch.sku !== undefined} THEN ${patch.sku ?? null} ELSE sku END,
      staff_unit = CASE WHEN ${!!patch.conv} THEN ${patch.conv?.staffUnit ?? null} ELSE staff_unit END,
      staff_per = CASE WHEN ${!!patch.conv} THEN ${patch.conv?.staffPer ?? null}::real ELSE staff_per END,
      order_unit = CASE WHEN ${!!patch.conv} THEN ${patch.conv?.orderUnit ?? null} ELSE order_unit END,
      weighed = CASE WHEN ${!!patch.conv} THEN ${patch.conv?.weighed ?? false} ELSE weighed END,
      unit_kg = CASE WHEN ${!!patch.conv} THEN ${patch.conv?.unitKg ?? null}::real ELSE unit_kg END,
      updated_at = now()
    WHERE id = ${productId}`);
}

// ── Item groups (stage B) ─────────────────────────────────────────────────────

export async function listGroups(storeId?: string) {
  const groups = ((await db.execute(sql`SELECT id, name FROM item_groups ORDER BY name`)) as any).rows as Array<{ id: string; name: string }>;
  const members = await listProducts({ includeHidden: true, includeFees: true, storeId });
  return groups.map(g => {
    const items = members.filter(m => m.groupId === g.id)
      .sort((a, b) => (a.perUnitPrice ?? Infinity) - (b.perUnitPrice ?? Infinity));
    return { ...g, items };
  }).filter(g => !storeId || g.items.length > 0); // with a store picked, only groups that store buys from
}

/** The other goods in this product's group and the store's pick (null when there is nothing to compare). */
export async function groupSiblings(productId: string, storeId: string) {
  const [p] = ((await db.execute(sql`SELECT p.group_id, g.name FROM supplier_products p JOIN item_groups g ON g.id = p.group_id WHERE p.id = ${productId}`)) as any).rows;
  if (!p) return null;
  const items = await listProducts({ groupId: p.group_id });
  if (items.length < 2) return null;
  const [pk] = ((await db.execute(sql`SELECT product_id FROM group_picks WHERE group_id = ${p.group_id} AND store_id = ${storeId}`)) as any).rows;
  return { groupId: p.group_id as string, groupName: p.name as string, pickId: (pk?.product_id as string) ?? null, items };
}

export async function setGroupPick(groupId: string, storeId: string, productId: string | null) {
  if (!productId) { await db.execute(sql`DELETE FROM group_picks WHERE group_id = ${groupId} AND store_id = ${storeId}`); return; }
  const [ok] = ((await db.execute(sql`SELECT 1 FROM supplier_products WHERE id = ${productId} AND group_id = ${groupId}`)) as any).rows;
  if (!ok) throw new Error("That product is not in this group");
  await db.execute(sql`INSERT INTO group_picks (group_id, store_id, product_id) VALUES (${groupId}, ${storeId}, ${productId})
    ON CONFLICT (group_id, store_id) DO UPDATE SET product_id = EXCLUDED.product_id`);
}

export async function createGroup(name: string, productIds: string[]) {
  const [g] = ((await db.execute(sql`INSERT INTO item_groups (name) VALUES (${name}) ON CONFLICT (name) DO NOTHING RETURNING id`)) as any).rows;
  if (!g) throw new Error("A group with this name already exists");
  if (productIds.length) await db.execute(sql`UPDATE supplier_products SET group_id = ${g.id}, updated_at = now() WHERE id IN (${sql.join(productIds.map(id => sql`${id}`), sql`, `)})`);
  return g.id as string;
}

/**
 * Put several products into groups in one go (groupId null = out of any group): "Add products" on a
 * group, and Undo, which sends every product back where it was. dropGroupId removes the group Undo
 * just emptied, and only if it really is empty. group_picks are left alone, as with a single move:
 * a pick whose product left the group is ignored by the order screen and counts again if it comes back.
 */
export async function moveToGroups(moves: Array<{ id: string; groupId: string | null }>, dropGroupId?: string | null) {
  await db.transaction(async tx => {
    for (const m of moves) await tx.execute(sql`UPDATE supplier_products SET group_id = ${m.groupId}, updated_at = now() WHERE id = ${m.id}`);
    if (dropGroupId) await tx.execute(sql`DELETE FROM item_groups g WHERE g.id = ${dropGroupId} AND NOT EXISTS (SELECT 1 FROM supplier_products p WHERE p.group_id = g.id)`);
  });
}

export async function renameGroup(id: string, name: string) {
  await db.execute(sql`UPDATE item_groups SET name = ${name} WHERE id = ${id}`);
}

export async function deleteGroup(id: string) {
  await db.execute(sql`DELETE FROM item_groups WHERE id = ${id}`); // members fall back to ungrouped (ON DELETE SET NULL)
}

// Words that say nothing about what the item is.
const STOP = new Set("WHOLE PACK PACKS TETRA BOTTLE BOTTLES BUCKET CARTON LOOSE FRESH SLICED MEDIUM LARGE SMALL GLUTEN FREE PURE CATERING PIECES PIECE SHEETS CAGED BRAND FARM TRADING STYLE PREMIUM GOURMET PLAIN SAUCE CHEESE OIL".split(" "));
const lev = (a: string, b: string) => {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++)
    d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return d[a.length][b.length];
};

/**
 * Candidate groups: a meaningful word shared by goods of at least two suppliers
 * ("MAYONNAISE": Foodlink, Riverina, Nippon, Maru's "MAYONNEISE"). The supplier
 * count is taken over every product, so a word stays suggested after part of it
 * is grouped (Sandwich mayo grouped, Sushi mayo still left). Items are limited to
 * the picked store; already-grouped ones come along (shown greyed) while at least
 * one is still ungrouped. Only suggestions — the owner picks the members.
 */
export async function suggestGroups(storeId?: string) {
  const items = await listProducts({});
  const inStore = storeId ? new Set((await listProducts({ storeId })).map(p => p.id)) : null;
  const hidden = new Set(await hiddenSuggestions());
  const words = (n: string) => Array.from(new Set(n.toUpperCase().split(/[^A-Z]+/).filter(w => w.length >= 4 && !STOP.has(w))));
  const byWord = new Map<string, typeof items>();
  for (const p of items) for (const w of words(p.name)) {
    // fold near-identical spellings into an existing word (MAYONNEISE -> MAYONNAISE)
    const key = Array.from(byWord.keys()).find(k => k.length >= 7 && Math.abs(k.length - w.length) <= 1 && lev(k, w) <= 1) ?? w;
    (byWord.get(key) ?? byWord.set(key, []).get(key)!).push(p);
  }
  return Array.from(byWord.entries())
    .map(([word, ps]) => ({ word, suppliers: new Set(ps.map(p => p.supplierId)).size, items: inStore ? ps.filter(p => inStore.has(p.id)) : ps }))
    .filter(s => s.suppliers >= 2 && s.items.some(p => !p.groupId) && !hidden.has(s.word))
    .sort((a, b) => b.suppliers - a.suppliers || b.items.length - a.items.length);
}

export async function hiddenSuggestions(): Promise<string[]> {
  return ((await db.execute(sql`SELECT word FROM hidden_group_suggestions ORDER BY word`)) as any).rows.map((r: any) => r.word);
}

export async function setSuggestionHidden(word: string, hidden: boolean) {
  if (hidden) await db.execute(sql`INSERT INTO hidden_group_suggestions (word) VALUES (${word}) ON CONFLICT DO NOTHING`);
  else await db.execute(sql`DELETE FROM hidden_group_suggestions WHERE word = ${word}`);
}
