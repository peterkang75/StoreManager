/** Supplier websites the Mac order robot has a script for, by host of the order link in Settings. */
export const ROBOT_SITES: Record<string, string> = {
  "nipponfoodsupplies.com.au": "nippon",
  "ehs.store.unleashedsoftware.com": "unleashed",
  "orders.pearlseafoods.au": "pearl",
};

export function robotSite(target: string | null | undefined): string | null {
  if (!target) return null;
  try {
    const host = new URL(/^https?:\/\//i.test(target) ? target : `https://${target}`).hostname.toLowerCase().replace(/^www\./, "");
    return ROBOT_SITES[host] ?? null;
  } catch { return null; }
}
