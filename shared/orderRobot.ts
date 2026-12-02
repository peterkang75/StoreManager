/** Supplier websites the Mac order robot has a script for, by host of the order link in Settings. */
export const ROBOT_SITES: Record<string, string> = {
  "nipponfoodsupplies.com.au": "nippon",
  "ehs.store.unleashedsoftware.com": "unleashed",
  "orders.pearlseafoods.au": "pearl",
};

/** Sites whose script has been written and tried. Staff see the robot button only for these. */
export const ROBOT_READY = new Set<string>([]);

export function robotSite(target: string | null | undefined): string | null {
  if (!target) return null;
  try {
    const host = new URL(/^https?:\/\//i.test(target) ? target : `https://${target}`).hostname.toLowerCase().replace(/^www\./, "");
    const site = ROBOT_SITES[host] ?? null;
    return site && ROBOT_READY.has(site) ? site : null;
  } catch { return null; }
}
