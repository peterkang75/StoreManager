// Which invoice belongs to a sent order (owner, 2026-12-03: "the amount matters most").
// History had no paired orders to measure, so the numbers come from the invoices themselves:
// prices alone move an invoice by under 5% (p99 4.3%), so 20% leaves room for one short line in five;
// and neighbouring invoices of one supplier share a product 98% of the time, so "one product in common" proves nothing.

export const MATCH_AFTER_DAYS = 7;   // an invoice is dated the order day up to a week after — never before it
export const MATCH_AMOUNT_TOL = 0.2; // invoice amount within 20% of what Crew expects the order to cost
export const MATCH_MIN_SHARE = 0.6;  // at least 60% of the order's lines are on the invoice

export type MatchCand = { id: string; gap: number; overlap: number; hasItems: boolean; amount: number | null };

/**
 * auto = pair without asking; suggest = show as the likely one for a person to confirm.
 * estimate null = Crew cannot price the order (a line without a price, or sold by weight): the product rule alone decides.
 */
export function pickInvoice(order: { lines: number; estimate: number | null }, cands: MatchCand[]): { auto: string | null; suggest: string | null } {
  const ok = cands.filter(c => c.gap >= 0 && c.gap <= MATCH_AFTER_DAYS);
  const est = order.estimate && order.estimate > 0 ? order.estimate : null;
  const off = (c: MatchCand) => (est == null || c.amount == null ? 0 : Math.abs(c.amount - est) / est);
  const amountOk = (c: MatchCand) => est == null || (c.amount != null && off(c) <= MATCH_AMOUNT_TOL);
  const rank = (a: MatchCand, b: MatchCand) => off(a) - off(b) || b.overlap - a.overlap || a.gap - b.gap;
  const most = ok.filter(c => c.hasItems && order.lines > 0 && c.overlap / order.lines >= MATCH_MIN_SHARE).sort(rank);
  // an invoice whose items could not be read pairs only as the sole candidate AND on the amount (the one thing we can read)
  const sole = ok.length === 1 && !ok[0].hasItems ? ok[0] : null;
  const auto = most.find(amountOk) ?? (sole && est != null && amountOk(sole) ? sole : null);
  if (auto) return { auto: auto.id, suggest: null };
  const likely = most[0] ?? ok.filter(c => c.overlap > 0).sort((a, b) => b.overlap - a.overlap || a.gap - b.gap)[0] ?? sole;
  return { auto: null, suggest: likely?.id ?? null };
}
