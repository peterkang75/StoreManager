// Hiring (owner, 2026-12-07): where each candidate is on the way in, the hire with its text, the welcome text the owner
// writes per store, and deleting a candidate. The wording of the text is shared/hireText.ts; this file reads and writes.
// Texts go from Crew's own number only (server/sms.ts) — and only when a person pressed "Hire and send" / "Text the form".
import type { Express, Request, Response } from "express";
import { sql } from "drizzle-orm";
import { db } from "./db";
import { storage, generateSecureToken } from "./storage";
import { sendSms } from "./sms";
import { notify } from "./notify";
import { keptFrom, ownerOnlyNow } from "./fieldRules";
import { FORM_DAYS, WELCOME_DEF, firstNameOf, hireText, welcomeOk, type Welcome } from "@shared/hireText";

const rows = async (q: any) => ((await db.execute(q)) as any).rows as any[];
const WELCOME_KEY = "_welcome"; // kept beside the store's notification rules (notify_rules): one row per store
/** tag on the list: waiting → hired (nothing sent) → form_sent → form_filled (on the staff list, no shift yet) → joined; or not_hired */
export type HireStage = "waiting" | "hired" | "form_sent" | "form_filled" | "joined" | "not_hired";

/** The name people know the shop by (the one suppliers get), else the store's short name. */
const storeName = async (storeId: string) => {
  const [s] = await rows(sql`SELECT name, order_name FROM stores WHERE id = ${storeId}`);
  return s ? (String(s.order_name ?? "").trim() || (s.name as string)) : "";
};
/** The store's welcome text: what the owner saved, else the default with the owner's own name and mobile for questions. */
export async function welcomeOf(storeId: string): Promise<Welcome> {
  const [saved] = await rows(sql`SELECT rule FROM notify_rules WHERE store_id = ${storeId} AND kind = ${WELCOME_KEY}`);
  if (welcomeOk(saved?.rule)) return { message: saved.rule.message, askName: saved.rule.askName, askMobile: saved.rule.askMobile };
  const [owner] = await rows(sql`SELECT coalesce(nullif(nickname, ''), first_name) AS name, phone FROM employees WHERE upper(role) = 'ADMIN' AND status = 'ACTIVE' ORDER BY created_at LIMIT 1`);
  return { message: WELCOME_DEF, askName: owner?.name ?? "", askMobile: owner?.phone ?? "" };
}

/** Every candidate with where they are: the hire, the form link, the employee it became. */
async function listCandidates() {
  const extra = new Map((await rows(sql`
    SELECT c.id, c.hired_at, c.hire_store_id, e.id AS employee_id, t.token, t.expires_at, t.used_at,
           (SELECT min(x.created_at) FROM employee_onboarding_tokens x WHERE x.candidate_id = c.id) AS first_token_at,
           (SELECT max(s.created_at) FROM sms_log s WHERE s.kind = 'onboarding' AND s.ref = c.id AND s.status = 'sent') AS texted_at,
           (e.id IS NOT NULL AND (EXISTS (SELECT 1 FROM shifts h WHERE h.employee_id = e.id AND h.date <= (now() AT TIME ZONE 'Australia/Sydney')::date::text)
             OR EXISTS (SELECT 1 FROM shift_timesheets h WHERE h.employee_id = e.id))) AS started
    FROM candidates c
    LEFT JOIN LATERAL (SELECT id FROM employees e WHERE e.candidate_id = c.id ORDER BY e.created_at LIMIT 1) e ON true
    LEFT JOIN LATERAL (SELECT token, expires_at, used_at FROM employee_onboarding_tokens x WHERE x.candidate_id = c.id ORDER BY x.created_at DESC LIMIT 1) t ON true`)).map(r => [r.id as string, r]));
  return (await storage.getCandidates()).map(c => {
    const x = extra.get(c.id) ?? {};
    const stage: HireStage = x.employee_id ? (x.started ? "joined" : "form_filled") : c.hireDecision === "REJECT" ? "not_hired" : c.hireDecision !== "HIRE" ? "waiting" : x.token ? "form_sent" : "hired";
    const live = !!x.token && !x.used_at && new Date(x.expires_at) > new Date();
    return { ...c, hire: {
      stage, storeId: (x.hire_store_id as string | null) ?? null, employeeId: (x.employee_id as string | null) ?? null,
      // older hires have no hire date of their own: the day the first form link was made is the closest record
      hiredAt: x.hired_at ?? x.first_token_at ?? null, formAt: x.texted_at ?? x.first_token_at ?? null, texted: !!x.texted_at, filledAt: x.used_at ?? null,
      linkUntil: x.token && !x.used_at ? x.expires_at : null, linkLive: live, token: live ? (x.token as string) : null,
    } };
  });
}

/** The form link in force, or a new one for 14 days. */
async function formToken(candidateId: string) {
  const active = await storage.getActiveOnboardingTokenForCandidate(candidateId);
  if (active) return active.token;
  const expiresAt = new Date(Date.now() + FORM_DAYS * 86_400_000);
  return (await storage.createOnboardingToken({ candidateId, token: generateSecureToken(), expiresAt, employeeId: null, usedAt: null })).token;
}
const linkOf = (req: Request, token: string) => `${req.protocol}://${req.get("host")}/m/onboarding/${token}`;

/** After the joining form is in: the store's rule says who hears. Nothing personal in the text — not even the name. */
export const formFilled = (storeId: string, candidateId: string) =>
  notify(storeId, "hire_form_filled", { text: "[Hiring] A new starter filled in the joining form. They are on the staff list now.", ref: candidateId, link: () => "/admin/candidates" })
    .catch(e => console.error("hiring notice:", e));
/** The store a hire was for (set at "Hire"), for the joining form's welcome line and the notice. */
export const hireStore = async (candidateId: string) => {
  const [c] = await rows(sql`SELECT hire_store_id FROM candidates WHERE id = ${candidateId}`);
  const id = (c?.hire_store_id as string | null) ?? null;
  return id ? { id, name: await storeName(id) } : null;
};

/**
 * "Office use only" on the joining form (owner, 2026-12-07): what was written at the interview for us. The form's address
 * is open to whoever holds the link, so this is sent only when the request also carries an owner's or manager's own
 * sign-in — the new starter's phone, which has only the link, never receives it (it is left out, not hidden).
 */
export async function officeFor(req: Request, c: { desiredRate: any; interviewNotes: any; hasExperience: any; experience: any; availabilityDays: any; availability: any; availabilityCommitment: any }) {
  const token = /^Bearer\s+(\S+)/.exec(String(req.headers.authorization ?? ""))?.[1];
  const session = token ? await storage.getPortalSession(token) : null;
  const who = session ? await storage.getEmployee(session.employeeId) : null;
  const role = String(who?.role ?? "").toUpperCase();
  if (!who || !["ADMIN", "MANAGER"].includes(role) || (role !== "ADMIN" && ownerOnlyNow().includes("office"))) return null; // "Only me": the owner alone
  const { desiredRate, interviewNotes, hasExperience, experience, availabilityDays, availability, availabilityCommitment } = c;
  return { desiredRate, interviewNotes, hasExperience, experience, availabilityDays, availability, availabilityCommitment };
}

/** The new starter ticked "I have read and agree to the house rules" on the joining form: when. */
export const rulesAgreed = (employeeId: string) => db.execute(sql`UPDATE employees SET rules_agreed_at = now() WHERE id = ${employeeId}`);

// an uploaded document follows the "Only me" switch of the field it fills
const DOC_FIELD: Record<string, string> = { SELFIE: "selfieUrl", PASSPORT_COVER: "passportUrl", FHC: "fhc" };

export function registerHiring(app: Express) {
  const fail = (res: Response, e: any) => { console.error("hiring:", e); res.status(500).json({ error: e?.message ?? "Failed" }); };
  const owner = (req: Request, res: Response) => (req.user?.role === "ADMIN" ? true : (res.status(403).json({ error: "FORBIDDEN_ADMIN_ONLY" }), false));

  // What the joining form left with a staff record: the uploads (selfie, passport, signature) and when the house rules
  // were agreed. Role: whoever may open Employees (Access Control) — a sub-route of /api/employees.
  app.get("/api/employees/:id/documents", async (req, res) => {
    try {
      const docs = (await storage.getEmployeeDocuments(req.params.id)).filter(d => !keptFrom(req, DOC_FIELD[d.docType] ?? "")).map(d => ({ docType: d.docType, url: `/uploads/${d.filePath.split(/[\\/]/).pop()}`, createdAt: d.createdAt }));
      const [e] = await rows(sql`SELECT rules_agreed_at FROM employees WHERE id = ${req.params.id}`);
      res.json({ docs, rulesAgreedAt: e?.rules_agreed_at ?? null });
    } catch (e) { fail(res, e); }
  });

  app.get("/api/hiring/candidates", async (_req, res) => { try { res.json(await listCandidates()); } catch (e) { fail(res, e); } });

  // The text as it will go, for the hire sheet (the link is not made until the hire is confirmed).
  app.get("/api/hiring/welcome/:storeId", async (req, res) => {
    try { res.json({ welcome: await welcomeOf(req.params.storeId), store: await storeName(req.params.storeId) }); } catch (e) { fail(res, e); }
  });
  app.put("/api/hiring/welcome/:storeId", async (req, res) => {
    if (!owner(req, res)) return;
    if (!welcomeOk(req.body)) return res.status(400).json({ error: "The message is empty or too long, or the mobile is not an Australian mobile" });
    try {
      const clean: Welcome = { message: req.body.message.trim(), askName: req.body.askName.trim(), askMobile: req.body.askMobile.trim() };
      await db.execute(sql`INSERT INTO notify_rules (store_id, kind, rule) VALUES (${req.params.storeId}, ${WELCOME_KEY}, ${JSON.stringify(clean)}::jsonb)
        ON CONFLICT (store_id, kind) DO UPDATE SET rule = excluded.rule, updated_at = now()`);
      res.json({ ok: true });
    } catch (e) { fail(res, e); }
  });
  // "Text it to me": the text as written on the page (saved or not), to the signed-in owner's own mobile and nobody else
  app.post("/api/hiring/welcome/:storeId/test", async (req, res) => {
    if (!owner(req, res)) return;
    if (!welcomeOk(req.body)) return res.status(400).json({ error: "The message is empty or too long, or the mobile is not an Australian mobile" });
    try {
      const [me] = await rows(sql`SELECT first_name, phone FROM employees WHERE id = ${req.user!.id}`);
      if (!me?.phone) return res.status(400).json({ error: "Your own employee record has no mobile number" });
      const text = hireText(req.body, { firstName: me.first_name, store: await storeName(req.params.storeId), link: `${req.protocol}://${req.get("host")}/m/onboarding/example` });
      const r = await sendSms(me.phone, text, "onboarding-test", null);
      r.ok ? res.json({ ok: true }) : res.status(400).json({ error: r.error });
    } catch (e) { fail(res, e); }
  });

  // Hire. text: send the welcome now; form: with the joining-form link. Nothing is texted unless text is true.
  app.post("/api/hiring/candidates/:id/hire", async (req, res) => {
    try {
      const c = await storage.getCandidate(req.params.id), storeId = String(req.body?.storeId ?? ""), text = req.body?.text === true, form = req.body?.form === true;
      if (!c) return res.status(404).json({ error: "Candidate not found" });
      const store = await storeName(storeId);
      if (!store) return res.status(400).json({ error: "Choose the store" });
      if (text && !c.phone) return res.status(400).json({ error: "This candidate has no mobile number" });
      await storage.updateCandidate(c.id, { hireDecision: "HIRE" });
      await db.execute(sql`UPDATE candidates SET hired_at = coalesce(hired_at, now()), hire_store_id = ${storeId} WHERE id = ${c.id}`);
      const link = text && form ? linkOf(req, await formToken(c.id)) : null;
      const sms = text ? await sendSms(c.phone!, hireText(await welcomeOf(storeId), { firstName: firstNameOf(c.name), store, link }), "onboarding", c.id) : null;
      res.json({ ok: true, texted: !!sms?.ok, error: sms && !sms.ok ? sms.error : null });
    } catch (e) { fail(res, e); }
  });
  // The joining form for someone already hired: the link (made if there is none in force), texted when text is true.
  app.post("/api/hiring/candidates/:id/form", async (req, res) => {
    try {
      const c = await storage.getCandidate(req.params.id);
      if (!c) return res.status(404).json({ error: "Candidate not found" });
      if (c.hireDecision !== "HIRE") return res.status(400).json({ error: "Hire them first" });
      if ((await rows(sql`SELECT 1 FROM employees WHERE candidate_id = ${c.id} LIMIT 1`)).length) return res.status(400).json({ error: "They have already filled in the form" });
      const link = linkOf(req, await formToken(c.id));
      if (req.body?.text !== true) return res.json({ ok: true, link, texted: false });
      if (!c.phone) return res.status(400).json({ error: "This candidate has no mobile number" });
      const st = await hireStore(c.id), storeId = st?.id ?? String(req.body?.storeId ?? "");
      const store = st?.name ?? await storeName(storeId);
      if (!store) return res.status(400).json({ error: "Choose the store" });
      const sms = await sendSms(c.phone, hireText(await welcomeOf(storeId), { firstName: firstNameOf(c.name), store, link }), "onboarding", c.id);
      res.json({ ok: true, link, texted: sms.ok, error: sms.ok ? null : sms.error });
    } catch (e) { fail(res, e); }
  });
  // Delete a candidate and their form links. Not once an employee came of it: the staff record points back here.
  app.delete("/api/hiring/candidates/:id", async (req, res) => {
    try {
      if ((await rows(sql`SELECT 1 FROM employees WHERE candidate_id = ${req.params.id} LIMIT 1`)).length) return res.status(400).json({ error: "This person is on the staff list — their interview stays with their staff record" });
      await db.transaction(async tx => {
        await tx.execute(sql`DELETE FROM employee_onboarding_tokens WHERE candidate_id = ${req.params.id}`);
        await tx.execute(sql`DELETE FROM candidates WHERE id = ${req.params.id}`);
      });
      res.json({ ok: true });
    } catch (e) { fail(res, e); }
  });
}
