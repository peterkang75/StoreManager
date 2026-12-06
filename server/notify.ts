// Notifications (owner, 2026-12-06): the app is the ledger — every notice is a row in the person's inbox;
// a push on their phone, a text, a WhatsApp message are only the knock on the door.
//
// notify() is the one door. Stage 2: it reads the store's rule for the situation (shared/notifyRules.ts) — who is told,
// how, what happens if nobody opens it. A text is never sent from here directly: a notice carries the time its text is
// due, and one sweep (sendDueTexts) sends what is due, unopened, outside quiet hours and under the daily cap.
import crypto from "crypto";
import webpush from "web-push";
import { sql } from "drizzle-orm";
import { db } from "./db";
import { seal, unseal } from "./gmailInbox";
import { noticeOf, pushEndpointOk } from "@shared/notify";
import { KIND, STORE_DEF, STORE_KEY, ruleOf, ruleOk, storeRuleOk, type How, type Rule, type StoreRule, type Who } from "@shared/notifyRules";
import { orderPeople } from "./orderingStore";
import { quietHours } from "./sms";

const rows = async (q: any) => ((await db.execute(q)) as any).rows as any[];
// who is asking, for the push services (they require a contact; the app's own address, never a person's)
const SUBJECT = `https://${process.env.RAILWAY_PUBLIC_DOMAIN || "storemanager-production-103d.up.railway.app"}`;

let keys: Promise<{ publicKey: string; privateKey: string }> | null = null;
/** The server's own push key pair: made on first use, kept sealed in the database. Never printed, logged or sent anywhere (the public half goes to the phones). */
const vapid = () => (keys ??= (async () => {
  await db.execute(sql`INSERT INTO server_secrets (name, value) VALUES ('vapid', ${seal(JSON.stringify(webpush.generateVAPIDKeys()))}) ON CONFLICT (name) DO NOTHING`);
  const [r] = await rows(sql`SELECT value FROM server_secrets WHERE name = 'vapid'`);
  return JSON.parse(unseal(r.value));
})().catch(e => { keys = null; throw new Error("push keys are not available"); }));
export const pushKey = async () => (await vapid()).publicKey;

type Push = { title: string; body: string; link?: string | null; urgent?: boolean };
/** One phone. A subscription the push service says is gone (404 / 410) is removed. */
async function pushOne(s: { endpoint: string; p256dh: string; auth: string }, m: Push): Promise<{ ok: boolean; error?: string }> {
  try {
    const k = await vapid();
    await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, JSON.stringify({ title: m.title, body: m.body, link: m.link ?? null }),
      { vapidDetails: { subject: SUBJECT, ...k }, TTL: 12 * 3600, urgency: m.urgent ? "high" : "normal" });
    await db.execute(sql`UPDATE push_subscriptions SET last_ok_at = now() WHERE endpoint = ${s.endpoint}`);
    return { ok: true };
  } catch (e: any) {
    if (e?.statusCode === 404 || e?.statusCode === 410) await db.execute(sql`DELETE FROM push_subscriptions WHERE endpoint = ${s.endpoint}`).catch(() => {});
    else console.warn("[push] not delivered:", e?.statusCode ?? e?.message ?? e);
    return { ok: false, error: e?.statusCode === 404 || e?.statusCode === 410 ? "This phone's notifications were turned off. Turn them on again." : "The notification could not be sent." };
  }
}

/** The two ways out of this server, replaceable so a test sends nothing: a phone's push, and a text (set by routes: Crew's own sender). */
export const deps = {
  push: pushOne,
  text: null as null | ((to: string, text: string, ref: string | null) => Promise<{ ok: boolean }>),
};

/** A store's rules: every situation's rule in force (saved, else the approved default) and the store-wide quiet hours and daily cap. */
export async function storeRules(storeId: string) {
  const saved = new Map((await rows(sql`SELECT kind, rule FROM notify_rules WHERE store_id = ${storeId}`)).map(r => [r.kind as string, r.rule]));
  const rules: Record<string, Rule> = Object.fromEntries(Object.keys(KIND).map(k => [k, ruleOf(k, saved.get(k))]));
  const s = saved.get(STORE_KEY);
  return { rules, store: (storeRuleOk(s) ? { quietFrom: s.quietFrom, quietTo: s.quietTo, cap: s.cap } : STORE_DEF) as StoreRule };
}
/** Only what the situation allows is saved — a personal one (pay, own shift, own timesheet) can never be pointed at a group, whoever posts it. */
export async function saveRule(storeId: string, kind: string, rule: unknown) {
  const ok = kind === STORE_KEY ? storeRuleOk(rule) : !!KIND[kind]?.live && ruleOk(KIND[kind], rule);
  if (!ok) return false;
  const r: any = rule, clean = kind === STORE_KEY ? { quietFrom: r.quietFrom, quietTo: r.quietTo, cap: r.cap } : ruleOf(kind, rule);
  await db.execute(sql`INSERT INTO notify_rules (store_id, kind, rule) VALUES (${storeId}, ${kind}, ${JSON.stringify(clean)}::jsonb)
    ON CONFLICT (store_id, kind) DO UPDATE SET rule = excluded.rule, updated_at = now()`);
  return true;
}

/**
 * Is somebody posting the group messages? Only once a poster has marked a message as posted, and while it still asks for
 * work (it asked within the last 15 minutes). Otherwise a rule set to the WhatsApp group falls back to phone notifications.
 */
export const whatsappLive = async () => (await rows(sql`SELECT (EXISTS (SELECT 1 FROM whatsapp_outbox WHERE posted_at IS NOT NULL)
  AND coalesce((SELECT seen_at FROM order_robot_heartbeat WHERE id = 'whatsapp'), 'epoch') > now() - interval '15 minutes') AS live`))[0].live as boolean;
/** The poster's read: messages waiting (not older than 12 hours — a stale one is not worth posting). Asking is its sign of life. */
export async function outboxWaiting() {
  await db.execute(sql`INSERT INTO order_robot_heartbeat (id, seen_at) VALUES ('whatsapp', now()) ON CONFLICT (id) DO UPDATE SET seen_at = now()`);
  return rows(sql`SELECT o.id, o.store_id AS "storeId", s.name AS store, o.kind, o.text, o.created_at AS "createdAt" FROM whatsapp_outbox o LEFT JOIN stores s ON s.id = o.store_id
    WHERE o.posted_at IS NULL AND o.created_at > now() - interval '12 hours' ORDER BY o.created_at`);
}
export const outboxPosted = async (id: string) => (await rows(sql`UPDATE whatsapp_outbox SET posted_at = now() WHERE id = ${id} AND posted_at IS NULL RETURNING 1`)).length > 0;

type Person = { id: string; role: string };
/** Who a rule's "who" means at this store. No sender list yet: the owner stands in for the senders, as before. */
async function audience(storeId: string, who: Who[], person?: string): Promise<Person[]> {
  const all = await orderPeople(storeId), set = all.some(p => p.listSet), out = new Map<string, Person>();
  let owners: Person[] = all.filter(p => p.role === "ADMIN");
  if (!owners.length) owners = (await rows(sql`SELECT id FROM employees WHERE upper(role) = 'ADMIN' AND status = 'ACTIVE'`)).map(r => ({ id: r.id as string, role: "ADMIN" }));
  const pick: Record<Who, () => Person[]> = {
    senders: () => (set ? all.filter(p => p.role !== "ADMIN" && p.on) : owners), owner: () => owners,
    managers: () => all.filter(p => p.role === "MANAGER"), staff: () => all, person: () => (person ? [{ id: person, role: all.find(p => p.id === person)?.role ?? "EMPLOYEE" }] : []),
  };
  for (const w of who) for (const p of pick[w]()) out.set(p.id, { id: p.id, role: p.role });
  return Array.from(out.values());
}

export type Notice = {
  /** the text as a text message would carry it ("[Order] Pearl basket is ready to check. Sends at 8 pm.") — the inbox entry and the group message are made from it */ text: string;
  /** what it is about, for the text log and for "is it still not sorted" (order id, or store:supplier) */ ref?: string | null;
  /** the supplier's cut-off (HH:MM, Sydney), where the situation has one */ cutoff?: string | null;
  /** the one person a personal notice is about */ person?: string;
  link?: (role: string) => string;
  /** of the staff the rule names, only these (the people on that week's roster); owners and managers the rule names are told anyway */ only?: string[];
  /** one piece of news told through several stores: the people already told — they are skipped, and whoever is told here is added */ told?: Set<string>;
};
/**
 * Tell people something, the way the store's rule for this situation says. Always: a row in each person's inbox.
 * Then by the rule — nothing more (off / app only), their phones, a text, or one message for the team's WhatsApp group.
 * A person with no phone that takes notifications gets the text straight away; with one, the text only if the notice is
 * still unopened when the rule says. shortcut: rows are kept forever (a few a day); prune by age when the table matters.
 */
export async function notify(storeId: string, kind: string, n: Notice) {
  const k = KIND[kind];
  if (!k) throw new Error(`unknown notification: ${kind}`);
  const { rules } = await storeRules(storeId), r = rules[kind], { title, body } = noticeOf(n.text);
  let how: How = r.on ? r.how : "app", group = false;
  if (how === "whatsapp") {
    await db.execute(sql`INSERT INTO whatsapp_outbox (store_id, kind, text) VALUES (${storeId}, ${kind}, ${n.text})`);
    group = await whatsappLive(); how = group ? "app" : "push"; // nobody posting yet: the same people hear it on their phones, so nothing goes silent
  }
  const hm = n.cutoff && /^\d\d:\d\d/.test(n.cutoff) ? n.cutoff.slice(0, 5) : null;
  // the next time the cut-off comes round (Sydney)
  const today = sql`(((now() AT TIME ZONE 'Australia/Sydney')::date + ${hm}::time) AT TIME ZONE 'Australia/Sydney')`;
  const cut = hm ? sql`(CASE WHEN ${today} > now() THEN ${today} ELSE ${today} + interval '1 day' END)` : sql`NULL::timestamptz`;
  for (const p of await audience(storeId, r.who, n.person)) {
    if ((n.only && !n.only.includes(p.id) && p.role !== "ADMIN" && p.role !== "MANAGER") || n.told?.has(p.id)) continue;
    n.told?.add(p.id);
    try {
      const id = crypto.randomUUID(), link = n.link?.(p.role) ?? null, channels: string[] = group ? ["whatsapp"] : [];
      let pushed = false;
      if (how === "push") {
        const subs = await rows(sql`SELECT endpoint, p256dh, auth FROM push_subscriptions WHERE employee_id = ${p.id}`);
        // the phone's link carries the notice, so opening it there counts as opened
        pushed = (await Promise.all(subs.map(s => deps.push(s, { title, body, urgent: k.urgent, link: link && `${link}${link.includes("?") ? "&" : "?"}n=${id}` })))).some(x => x.ok);
        if (pushed) channels.push("push");
      }
      const a = r.after;
      // routine news (noText): with no phone on it stays in the app, unless the rule itself asks for a text
      const due = how === "sms" || (how === "push" && (a === 0 || (!pushed && !(k.noText && a === null)))) ? sql`now()`
        : how === "push" && a !== null ? (a > 0 ? sql`now() + make_interval(mins => ${a})` : hm ? sql`GREATEST(now(), ${cut} - make_interval(mins => ${-a}))` : sql`now() + make_interval(mins => ${-a})`)
        : sql`NULL::timestamptz`;
      await db.execute(sql`INSERT INTO notifications (id, employee_id, store_id, kind, title, body, link, urgent, channels, ref, sms_text, sms_due_at, sms_until)
        VALUES (${id}, ${p.id}, ${storeId}, ${kind}, ${title.slice(0, 200)}, ${body.slice(0, 500)}, ${link}, ${!!k.urgent}, ${`{${channels.join(",")}}`}::text[], ${n.ref ?? null}, ${n.text}, ${due},
          ${kind === "order_stopped" ? cut : sql`NULL::timestamptz`})`); // an order stopped before its cut-off is the one text that may break the quiet hours
    } catch (e: any) { console.error("[notify] not recorded:", e?.message ?? e); }
  }
  await sendDueTexts().catch(e => console.error("[notify] texts:", e?.message ?? e));
}

/**
 * Every minute, and right after each notice: the texts that are due. A text goes only if the notice is still unopened;
 * not in the store's quiet hours (it waits for the morning — except an order stopped before its cut-off); not past the
 * person's daily cap (urgent ones pass); once per mobile number per message. One that waited 12 hours is dropped.
 */
export async function sendDueTexts(now = new Date()) {
  if (!deps.text) return;
  const due = await rows(sql`SELECT n.id, n.employee_id, n.store_id, n.kind, n.ref, n.sms_text, nullif(trim(e.phone), '') AS phone, (n.sms_until IS NOT NULL AND now() < n.sms_until) AS loud,
      (SELECT count(*)::int FROM notifications x WHERE x.employee_id = n.employee_id AND x.sms_at IS NOT NULL
        AND (x.sms_at AT TIME ZONE 'Australia/Sydney')::date = (now() AT TIME ZONE 'Australia/Sydney')::date) AS today
    FROM notifications n LEFT JOIN employees e ON e.id = n.employee_id
    WHERE n.sms_due_at <= now() AND n.sms_due_at > now() - interval '12 hours' AND n.sms_at IS NULL AND n.read_at IS NULL ORDER BY n.sms_due_at`);
  const stores = new Map<string, StoreRule>(), told = new Set<string>(), count = new Map<string, number>();
  for (const d of due) {
    if (!stores.has(d.store_id)) stores.set(d.store_id, (await storeRules(d.store_id)).store);
    const s = stores.get(d.store_id)!, sentToday = count.get(d.employee_id) ?? d.today;
    if (quietHours(now, s.quietFrom, s.quietTo) && !d.loud) continue;
    if (sentToday >= s.cap && !KIND[d.kind]?.urgent) continue;
    const drop = () => db.execute(sql`UPDATE notifications SET sms_due_at = NULL WHERE id = ${d.id}`);
    if (!d.phone) { await drop(); continue; }
    // "a later order must be sent today": the text is for a basket still not sent
    if (d.kind === "order_must_send" && d.ref && !(await rows(sql`SELECT 1 FROM order_basket WHERE store_id = ${d.store_id} AND supplier_id = ${String(d.ref).split(":")[1] ?? ""} AND day = '' LIMIT 1`)).length) { await drop(); continue; }
    if (!(await rows(sql`UPDATE notifications SET sms_at = now() WHERE id = ${d.id} AND sms_at IS NULL RETURNING 1`)).length) continue; // another look got there first
    const key = `${d.phone}|${d.sms_text}`;
    if (told.has(key)) continue; // two people on one mobile number: one text
    told.add(key); count.set(d.employee_id, sentToday + 1);
    if ((await deps.text(d.phone, d.sms_text, d.ref ?? null)).ok) await db.execute(sql`UPDATE notifications SET channels = array_append(channels, 'sms') WHERE id = ${d.id}`);
  }
}

/** "Send me a test" on the settings page: to the owner's own phones / mobile only, by the way just chosen. Never to the WhatsApp group. */
export async function testRule(employeeId: string, how: unknown): Promise<{ ok: boolean; note?: string; error?: string }> {
  if (how === "whatsapp") return { ok: true, note: "A test is never posted to the WhatsApp group. Nothing was sent." };
  if (how === "app") {
    await db.execute(sql`INSERT INTO notifications (employee_id, kind, title, body) VALUES (${employeeId}, 'test', 'Test notice', 'This is how a notice kept in the app only looks.')`);
    return { ok: true, note: "It is in your notifications (the bell)." };
  }
  if (how === "sms") {
    const [me] = await rows(sql`SELECT nullif(trim(phone), '') AS phone FROM employees WHERE id = ${employeeId}`);
    if (!me?.phone) return { ok: false, error: "There is no mobile number on your own record." };
    if (!deps.text) return { ok: false, error: "Texts are not set up on the server." };
    return (await deps.text(me.phone, "[Order] Test text from your notification settings. This number cannot receive replies.", "test")).ok ? { ok: true, note: "A text is on its way to your mobile." } : { ok: false, error: "The text could not be sent." };
  }
  if (how !== "push") return { ok: false, error: "Choose how first." };
  const subs = await rows(sql`SELECT endpoint, p256dh, auth FROM push_subscriptions WHERE employee_id = ${employeeId}`);
  if (!subs.length) return { ok: false, error: "None of your phones has notifications on. Open the bell and turn them on first." };
  return (await Promise.all(subs.map(s => deps.push(s, { title: "Test notice", body: "This is how a phone notification from your settings looks.", link: null })))).some(x => x.ok)
    ? { ok: true, note: "It should appear on your phone in a moment." } : { ok: false, error: "The notification could not be sent." };
}

export async function inbox(employeeId: string) {
  const items = await rows(sql`SELECT id, store_id AS "storeId", kind, title, body, link, urgent, created_at AS "at", read_at IS NOT NULL AS read
    FROM notifications WHERE employee_id = ${employeeId} ORDER BY created_at DESC LIMIT 50`);
  const [u] = await rows(sql`SELECT count(*)::int AS n FROM notifications WHERE employee_id = ${employeeId} AND read_at IS NULL`);
  return { unread: u.n as number, items, pushKey: await pushKey().catch(() => null) };
}
/** One notice, or all of them when no id is given. Only the person's own. */
export const markRead = (employeeId: string, id?: string) =>
  db.execute(sql`UPDATE notifications SET read_at = now() WHERE employee_id = ${employeeId} AND read_at IS NULL AND (${id ?? null}::text IS NULL OR id = ${id ?? null})`);

/** This phone, for this person. A phone belongs to whoever turned it on last (two people sharing one phone: the last to sign in). */
export async function subscribe(employeeId: string, s: any, ua: string | null) {
  if (!pushEndpointOk(s?.endpoint) || typeof s?.keys?.p256dh !== "string" || typeof s?.keys?.auth !== "string" || s.keys.p256dh.length > 200 || s.keys.auth.length > 100) return false;
  await db.execute(sql`INSERT INTO push_subscriptions (endpoint, employee_id, p256dh, auth, ua) VALUES (${s.endpoint}, ${employeeId}, ${s.keys.p256dh}, ${s.keys.auth}, ${ua?.slice(0, 300) ?? null})
    ON CONFLICT (endpoint) DO UPDATE SET employee_id = excluded.employee_id, p256dh = excluded.p256dh, auth = excluded.auth, ua = excluded.ua`);
  return true;
}
export const unsubscribe = (employeeId: string, endpoint: string) => db.execute(sql`DELETE FROM push_subscriptions WHERE endpoint = ${endpoint} AND employee_id = ${employeeId}`);
/** "Send me a test": to the one phone that asked, and only if it is this person's. Not recorded in the inbox. */
export async function testPush(employeeId: string, endpoint: string) {
  const [s] = await rows(sql`SELECT endpoint, p256dh, auth FROM push_subscriptions WHERE endpoint = ${endpoint} AND employee_id = ${employeeId}`);
  if (!s) return { ok: false, error: "Notifications are not on for this phone." };
  return pushOne(s, { title: "Crew", body: "Notifications are working on this phone.", link: null });
}
/** Who has at least one phone with notifications on (the owner's view). */
export const pushOnIds = async (ids: string[]) =>
  new Set(ids.length ? (await rows(sql`SELECT DISTINCT employee_id FROM push_subscriptions WHERE employee_id IN (${sql.join(ids.map(i => sql`${i}`), sql`, `)})`)).map(r => r.employee_id as string) : []);
