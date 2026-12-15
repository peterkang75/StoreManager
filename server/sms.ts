// Guni SMS (gunisms.com.au) — Crew sends from its own dedicated number. The Guni account is shared with
// DSMall: never change the account's default sender or webhooks from here, and keep sending small (daily cap).
import { sql } from "drizzle-orm";
import { db } from "./db";
import { STORE_DEF, inQuiet } from "@shared/notifyRules";
import { smsTexts, orderSmsWhy } from "@shared/smsText";

type SmsResult = { ok: true; id?: string } | { ok: false; error: string };

const API = "https://api.gunisms.com.au/api/v1";
// pasted keys often carry spaces, a line break, quotes or a "Bearer " prefix: drop them
const KEY = () => (process.env.GUNI_API_KEY || process.env.GUNISMS_API_KEY || "").trim().replace(/^["']|["']$/g, "").replace(/^Bearer\s+/i, "").trim();

/** What the saved key looks like (never the key itself) — to tell a bad paste from a bad key. */
function keyShape() {
  const raw = process.env.GUNI_API_KEY || "";
  return `length ${raw.length}${raw !== raw.trim() ? ", spaces/line break around it" : ""}${/^["']/.test(raw.trim()) ? ", quotes" : ""}${/^bearer/i.test(raw.trim()) ? ", starts with Bearer" : ""}${/\s/.test(raw.trim()) ? ", space inside" : ""}, used length ${KEY().length}`;
}
/** Crew's own Guni number (DSMall uses a different one) */
export const CREW_SMS_NUMBER = process.env.CREW_SMS_NUMBER || "61485834235";
/** protects the shared Guni credit (DSMall's texts stop if it runs out) */
const DAILY_CAP = Number(process.env.CREW_SMS_DAILY_CAP || 60);

/** AU mobile → Guni's form 614XXXXXXXX, or null. */
export function auMobile(raw: string | null | undefined): string | null {
  let d = (raw ?? "").replace(/\D/g, "");
  if (d.startsWith("610")) d = "61" + d.slice(3);
  else if (d.startsWith("0")) d = "61" + d.slice(1);
  else if (d.startsWith("4") && d.length === 9) d = "61" + d;
  return /^614\d{8}$/.test(d) ? d : null;
}
/** kept for older callers */
export const normalizeAuPhone = (raw: string | null | undefined) => { const m = auMobile(raw); return m ? `+${m}` : null; };

export const smsConfigured = () => !!KEY();
// a plain client name; some gateways turn away requests with no browser-like identity
const HEADERS = { "User-Agent": "Crew/1.0 (+storemanager)", Accept: "application/json" };

/** Is the key accepted? (no text is sent) */
export async function checkSmsKey(): Promise<{ ok: boolean; detail: string }> {
  if (!KEY()) return { ok: false, detail: "GUNI_API_KEY is not set" };
  try {
    const r = await fetch(`${API}/user/token/verify`, { headers: { Authorization: `Bearer ${KEY()}`, ...HEADERS }, signal: AbortSignal.timeout(10_000) });
    const text = await r.text();
    let j: any = {}; try { j = JSON.parse(text); } catch {}
    return { ok: r.ok && j?.success !== false, detail: r.ok ? `${r.status}` : `${r.status} · answered by ${r.headers.get("server") ?? "?"}${r.headers.get("cf-ray") ? " (Cloudflare)" : ""} · "${text.replace(/\s+/g, " ").slice(0, 120)}" · key ${keyShape()}` };
  } catch (e: any) { return { ok: false, detail: e?.message ?? String(e) } }
}

/**
 * Send a text from Crew's number and log it. kind: why (order, alert, onboarding…), ref: e.g. an order id.
 * Never throws; returns ok:false with the reason.
 */
export async function sendSms(to: string, body: string, kind = "other", ref: string | null = null): Promise<SmsResult> {
  return kind === "order" ? sendOrderTexts(to, body, ref) : sendOne(to, body, kind, ref);
}

/**
 * An order to a supplier (owner, 2026-12-15): never refused for its length or characters — sent in plain characters and, when long,
 * as several marked texts (shared/smsText). A part that already went for this order is not sent again, so "Send again" after a
 * half-sent order sends only the rest. The reason given back is for the person at the screen; the provider's words are in sms_log.
 */
async function sendOrderTexts(to: string, body: string, ref: string | null): Promise<SmsResult> {
  const parts = smsTexts(body);
  const went: string[] = ref ? ((await db.execute(sql`SELECT body FROM sms_log WHERE ref = ${ref} AND kind = 'order' AND direction = 'out' AND status = 'sent'`)) as any).rows.map((r: any) => r.body) : [];
  const skip = went.every(b => parts.includes(b)) ? went : []; // the order was changed since: what went before is not part of this one
  let last: SmsResult = { ok: true }, gone = parts.filter(p => skip.includes(p)).length;
  for (const p of parts) {
    if (skip.includes(p)) continue;
    last = await sendOne(to, p, "order", ref);
    if (!last.ok) return { ok: false, error: orderSmsWhy(last.error, gone, parts.length) };
    gone++;
  }
  return last;
}

async function sendOne(to: string, body: string, kind: string, ref: string | null): Promise<SmsResult> {
  const phone = auMobile(to);
  const log = async (status: string, error: string | null, id: string | null) => {
    await db.execute(sql`INSERT INTO sms_log (direction, phone, body, kind, ref, status, error, provider_id) VALUES ('out', ${phone ?? to}, ${body}, ${kind}, ${ref}, ${status}, ${error}, ${id})`).catch(e => console.error("sms_log failed", e));
  };
  if (!phone) { await log("failed", "not an Australian mobile", null); return { ok: false, error: `Not an Australian mobile number: ${to}` }; }
  if (!KEY()) { await log("failed", "not configured", null); return { ok: false, error: "SMS is not set up (GUNI_API_KEY)" }; }
  const [c] = ((await db.execute(sql`SELECT count(*)::int AS n FROM sms_log WHERE direction = 'out' AND status = 'sent'
    AND (created_at AT TIME ZONE 'UTC' AT TIME ZONE 'Australia/Sydney')::date = (now() AT TIME ZONE 'Australia/Sydney')::date`)) as any).rows;
  if (Number(c?.n) >= DAILY_CAP) { await log("failed", "daily cap", null); return { ok: false, error: `Daily SMS limit (${DAILY_CAP}) reached — protects the shared Guni credit` }; }
  try {
    const r = await fetch(`${API}/gateway`, {
      method: "POST", headers: { Authorization: `Bearer ${KEY()}`, "Content-Type": "application/json", ...HEADERS },
      body: JSON.stringify({ sender: CREW_SMS_NUMBER, message: body, contacts: [phone] }), signal: AbortSignal.timeout(15_000),
    });
    const text = await r.text();
    let j: any = {}; try { j = JSON.parse(text); } catch {}
    if (r.ok && j?.status === true) {
      const id = j?.data?.queueResponse?.[0]?.MessageId ?? null;
      await log("sent", null, id);
      return { ok: true, id: id ?? undefined };
    }
    const err = `Guni ${r.status} (${r.headers.get("server") ?? "?"}): ${j?.message ?? text.replace(/\s+/g, " ").slice(0, 200)}`;
    await log("failed", err, null);
    return { ok: false, error: err };
  } catch (e: any) {
    await log("failed", e?.message ?? String(e), null);
    return { ok: false, error: e?.message ?? String(e) };
  }
}

/** Quiet hours (Sydney; 10 pm – 7 am unless the store's notification settings say otherwise): texts wait for the morning. */
export function quietHours(now = new Date(), from = STORE_DEF.quietFrom, to = STORE_DEF.quietTo) {
  return inQuiet(Number(new Intl.DateTimeFormat("en-AU", { timeZone: "Australia/Sydney", hour: "numeric", hourCycle: "h23" }).format(now)), from, to);
}
