// Who may open a file under /uploads (owner, 2026-12-07: a passport must not open for whoever has its address).
// Everything uploaded sits in one folder, so what a file is comes from where it is recorded:
//   a product photo            → open to anyone, as before (the order screen, the installed phone app)
//   a staff selfie             → anyone signed in (it is the avatar other staff already see)
//   passport, VEVO, food handler certificate, signature → the owner, managers, and the person themselves
//   recorded nowhere           → anyone signed in (a photo just uploaded and not saved yet, a robot's screenshot,
//                                or an old file that was replaced — which may have been somebody's passport)
// A picture on a page cannot send the sign-in (a Bearer header), so every signed-in API call leaves the same sign-in
// as a cookie that only /uploads receives. No screen changed. The decision itself is fileAccess in middleware/apiGuard.ts.
import type { Request, Response, NextFunction } from "express";
import { sql } from "drizzle-orm";
import { db } from "./db";
import { storage } from "./storage";
import { fileAccess, type FileKind } from "./middleware/apiGuard";

const COOKIE = "crew_files";
const cookieOf = (req: Request) => { const m = /(?:^|;\s*)crew_files=([^;]+)/.exec(req.headers.cookie ?? ""); try { return m ? decodeURIComponent(m[1]) : null; } catch { return null; } };
const bearerOf = (req: Request) => /^Bearer\s+(\S+)/.exec(String(req.headers.authorization ?? ""))?.[1] ?? null;

/** Leave the sign-in of an API call as the files cookie. Not validated here: /uploads checks it against the sessions each time. */
export function rememberLogin(req: Request, res: Response, next: NextFunction) {
  const p = req.path.toLowerCase(), t = bearerOf(req);
  // the order robot and outside callbacks carry their own secrets in that header — never a person's sign-in
  if (t && p.startsWith("/api/") && !p.startsWith("/api/robot/") && !p.startsWith("/api/webhooks/") && cookieOf(req) !== t)
    res.cookie(COOKIE, t, { httpOnly: true, sameSite: "lax", secure: req.secure || req.headers["x-forwarded-proto"] === "https", path: "/uploads", maxAge: 30 * 86_400_000 });
  next();
}

// shortcut: the kind of a file is remembered for 30 seconds in this process, re-read after; move to a column on a files table if uploads grow past a few thousand
const seen = new Map<string, { at: number; kind: FileKind }>();
async function kindOf(name: string): Promise<FileKind> {
  const hit = seen.get(name);
  if (hit && Date.now() - hit.at < 30_000) return hit.kind;
  const names = [name, encodeURIComponent(name)]; // an address may have been saved either way
  const last = (col: any) => sql`regexp_replace(${col}, '^.*/', '') IN (${names[0]}, ${names[1]})`;
  const [r] = ((await db.execute(sql`SELECT
    coalesce((SELECT id FROM employees WHERE ${last(sql`passport_url`)} OR ${last(sql`vevo_url`)} OR ${last(sql`fhc`)} LIMIT 1),
             (SELECT employee_id FROM employee_documents WHERE doc_type <> 'SELFIE' AND ${last(sql`file_path`)} LIMIT 1)) AS personal,
    (EXISTS (SELECT 1 FROM employees WHERE ${last(sql`selfie_url`)}) OR EXISTS (SELECT 1 FROM employee_documents WHERE doc_type = 'SELFIE' AND ${last(sql`file_path`)})) AS selfie,
    EXISTS (SELECT 1 FROM supplier_products WHERE ${last(sql`photo_url`)}) AS product`)) as any).rows;
  const kind: FileKind = r.personal ? { kind: "personal", owner: r.personal } : r.selfie ? { kind: "selfie" } : r.product ? { kind: "open" } : { kind: "unknown" };
  seen.set(name, { at: Date.now(), kind });
  if (seen.size > 2000) seen.clear();
  return kind;
}

export async function uploadGuard(req: Request, res: Response, next: NextFunction) {
  try {
    const name = decodeURIComponent(req.path.split("/").pop() ?? "");
    const kind = await kindOf(name);
    if (kind.kind === "open") return next();
    const token = cookieOf(req) ?? bearerOf(req);
    const session = token ? await storage.getPortalSession(token) : null;
    const who = session ? await storage.getEmployee(session.employeeId) : null;
    const answer = fileAccess(kind, who ? { id: who.id, role: String(who.role ?? "").toUpperCase() } : null);
    if (answer !== 200) return res.status(answer).json({ error: answer === 401 ? "AUTH_REQUIRED" : "FORBIDDEN" });
    res.setHeader("Cache-Control", "private, max-age=3600"); // never kept by a shared cache
    next();
  } catch (e) {
    console.error("uploads guard:", e);
    res.status(500).end(); // closed, not open, when the check itself fails
  }
}
