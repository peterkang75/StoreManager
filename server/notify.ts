// Notifications, stage 1 (owner, 2026-12-06): the app is the ledger — every notice is a row in the person's inbox;
// a push on their phone, a text, a WhatsApp message are only the knock on the door.
//
// notify() is the one door. In this stage a notice's text (SMS) goes out exactly as it did before: the caller hands
// over the same send it always made, and notify records the notice and knocks on every phone that turned notifications on.
import webpush from "web-push";
import { sql } from "drizzle-orm";
import { db } from "./db";
import { seal, unseal } from "./gmailInbox";
import { pushEndpointOk } from "@shared/notify";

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

export type Notice = { storeId?: string | null; kind: string; title: string; body: string; link?: string | null; urgent?: boolean };
/**
 * Tell people something. For each person: the text this notice already sends today (sms, if any — first, and exactly as
 * before: nothing here can stop it), then their phones, then the row in their inbox with the channels it went out on.
 * shortcut: rows are kept forever (a few a day); prune by age when the table matters.
 */
export async function notify(people: Array<{ id: string; sms?: (() => Promise<unknown>) | null }>, n: Notice) {
  for (const p of people) {
    const channels: string[] = [];
    if (p.sms) { const r: any = await p.sms(); if (r?.ok !== false) channels.push("sms"); }
    try {
      const subs = await rows(sql`SELECT endpoint, p256dh, auth FROM push_subscriptions WHERE employee_id = ${p.id}`);
      if ((await Promise.all(subs.map(s => pushOne(s, n)))).some(r => r.ok)) channels.push("push");
      await db.execute(sql`INSERT INTO notifications (employee_id, store_id, kind, title, body, link, urgent, channels)
        VALUES (${p.id}, ${n.storeId ?? null}, ${n.kind}, ${n.title.slice(0, 200)}, ${n.body.slice(0, 500)}, ${n.link ?? null}, ${!!n.urgent}, ${`{${channels.join(",")}}`}::text[])`);
    } catch (e: any) { console.error("[notify] not recorded:", e?.message ?? e); }
  }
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
