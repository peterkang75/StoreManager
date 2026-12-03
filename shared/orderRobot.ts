/** Supplier websites the Mac order robot has a script for, by host of the order link in Settings. */
export const ROBOT_SITES: Record<string, string> = {
  "nipponfoodsupplies.com.au": "nippon",
  "ehs.store.unleashedsoftware.com": "unleashed",
  "orders.pearlseafoods.au": "pearl",
};

/** Sites whose script has been written and tried. Staff see the robot button only for these. */
export const ROBOT_READY = new Set<string>([]);

/** Sites whose script can also press the supplier's order button. With the owner's auto-order switch on, staff orders go to the robot there. */
export const ROBOT_PLACE = new Set<string>(["pearl"]);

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

/** The robot for staff: a ready site, or one that can order by itself once the owner switched auto-order on for it. */
export function robotSiteFor(target: string | null | undefined, autoPlace: boolean): string | null {
  const site = robotSiteOf(target);
  return site && (ROBOT_READY.has(site) || (autoPlace && ROBOT_PLACE.has(site))) ? site : null;
}
