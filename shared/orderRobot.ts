/** Supplier websites the Mac order robot has a script for, by host of the order link in Settings. */
export const ROBOT_SITES: Record<string, string> = {
  "nipponfoodsupplies.com.au": "nippon",
  "ehs.store.unleashedsoftware.com": "unleashed",
  "orders.pearlseafoods.au": "pearl",
  "98260693.com": "greenstar", // Green Star Food (web build of their app)
};

/** Sites whose script has been written and tried. Staff see the robot button only for these. */
export const ROBOT_READY = new Set<string>([]);

/** Sites whose script can also press the supplier's order button (when the owner's auto-order switch is on for that supplier). */
export const ROBOT_PLACE = new Set<string>(["pearl", "nippon", "greenstar", "unleashed"]);

/** The robot script for an order link, ready or not. */
export function robotSiteOf(target: string | null | undefined): string | null {
  if (!target) return null;
  try {
    const host = new URL(/^https?:\/\//i.test(target) ? target : `https://${target}`).hostname.toLowerCase().replace(/^www\./, "");
    return ROBOT_SITES[host] ?? null;
  } catch { return null; }
}

/** Only sites whose script is ready get the robot. */
export function robotSite(target: string | null | undefined): string | null {
  const site = robotSiteOf(target);
  return site && ROBOT_READY.has(site) ? site : null;
}

/** The robot for staff: a site the owner opened to staff for this supplier (Settings, after its first real order went through), or a ready one. */
export function robotSiteFor(target: string | null | undefined, staffOn: boolean): string | null {
  const site = robotSiteOf(target);
  return site && (ROBOT_READY.has(site) || staffOn) ? site : null;
}
