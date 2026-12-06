// Notifications — the parts with no database in them, so they can be checked alone.

/**
 * A push subscription's address comes from the phone and the server then posts to it: only the push services of the
 * browsers themselves are accepted (Chrome/Android/Edge, Safari/iPhone, Firefox, Windows), https only.
 */
const PUSH_HOSTS = [/^fcm\.googleapis\.com$/, /(^|\.)push\.apple\.com$/, /(^|\.)push\.services\.mozilla\.com$/, /(^|\.)notify\.windows\.com$/];
export function pushEndpointOk(endpoint: unknown): endpoint is string {
  if (typeof endpoint !== "string" || endpoint.length > 1000) return false;
  try { const u = new URL(endpoint); return u.protocol === "https:" && !u.username && !u.port && PUSH_HOSTS.some(h => h.test(u.hostname)); } catch { return false; }
}

/**
 * A text Crew already sends ("[Order] Pearl basket is ready to check. Sends at 8:00 pm.") as an inbox entry:
 * the first clause is the title, the rest is the one line under it.
 */
export function noticeOf(text: string): { title: string; body: string } {
  const t = text.replace(/^\[[^\]]+\]\s*/, "").trim();
  const m = /^(.+?)(?:\.\s+|:\s+|\.$)([\s\S]*)$/.exec(t);
  return m ? { title: m[1].trim(), body: m[2].trim() } : { title: t, body: "" };
}
