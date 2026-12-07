// Which requests need a login. Kept apart from auth.ts (which needs the database) so it can be tested alone.
//
// The router matches paths loosely (any letter case, an optional trailing slash), so the guard must not
// decide from the path as written: "/API/payrolls" reached the payroll handler with no login at all
// while the guard only looked for a lowercase "/api/" (open from a62af61, 2026-04-30, closed 2026-12-04).
import type { Request, Response, NextFunction, RequestHandler } from "express";

/** /api paths that are deliberately reachable without the global login check. */
export function isAuthBypassedApi(p: string): boolean {
  // Login routes themselves
  if (p.startsWith("/api/auth/")) return true;
  // Portal routes — already guarded by requirePortalAuth per-route
  if (p.startsWith("/api/portal/")) return true;
  // External webhook callbacks
  if (p.startsWith("/api/webhooks/")) return true;
  // Token-gated public endpoints (token in URL/body)
  if (p.startsWith("/api/onboarding/")) return true;
  if (p === "/api/direct-register") return true;
  // The Mac order robot — its own secret token, checked in the handlers
  if (p.startsWith("/api/robot/")) return true;
  return false;
}

/** The path every way it could be read: letter case folded, %xx decoded, repeated slashes collapsed. */
function readings(path: string): string[] {
  const out = [path.toLowerCase()];
  for (let i = 0; i < 3; i++) { // %2561 → %61 → a: decode a few times, never trust one pass
    let next: string;
    try { next = decodeURIComponent(out[out.length - 1]).toLowerCase(); } catch { break; }
    if (next === out[out.length - 1]) break;
    out.push(next);
  }
  return out.flatMap(p => [p, p.replace(/[\\/]+/g, "/")]);
}

/**
 * "protected" if ANY reading of the path is under /api; "public" only if the path as written
 * (letter case aside) is on the allow-list — which is also the only way the router can reach those routes.
 */
export function apiAccess(path: string): "not-api" | "public" | "protected" {
  if (!readings(path).some(p => p === "/api" || p.startsWith("/api/"))) return "not-api";
  return isAuthBypassedApi(path.toLowerCase()) ? "public" : "protected";
}

/**
 * Candidate data — interview answers, the pay talked about, the memo — is for the owner and managers only (owner,
 * 2026-12-07: any signed-in staff login could read it). True however the path is written, like the login check above.
 * The joining form's own address (/api/onboarding/:token) is not among these: it stays open to whoever holds the link.
 */
export function managerOnlyApi(path: string): boolean {
  return readings(path).some(p => /^\/api\/(candidates|hiring)(\/|$)/.test(p) || /^\/api\/employees\/[^/]+\/interview\/?$/.test(p));
}

/**
 * Who may open an uploaded file (server/uploadGuard.ts finds out what the file is and who is asking; this decides).
 * open: a product photo — anyone. selfie / unknown: anyone signed in. personal (passport, VEVO, certificate, signature):
 * the owner, managers, and the person the file belongs to.
 */
export type FileKind = { kind: "open" } | { kind: "selfie" } | { kind: "unknown" } | { kind: "personal"; owner: string | null };
export function fileAccess(file: FileKind, viewer: { id: string; role: string } | null): 200 | 401 | 403 {
  if (file.kind === "open") return 200;
  if (!viewer) return 401;
  if (file.kind !== "personal") return 200;
  return viewer.role === "ADMIN" || viewer.role === "MANAGER" || viewer.id === file.owner ? 200 : 403;
}

/** The global guard: `protect` (requireAuth → requirePermission) runs for every protected /api request. */
export function apiGuard(protect: RequestHandler) {
  return (req: Request, res: Response, next: NextFunction) => (apiAccess(req.path) === "protected" ? protect(req, res, next) : next());
}
