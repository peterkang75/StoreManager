/** Suggested order: enough for the cover period, minus stock on hand, whole units, never negative. */
export function suggestQty(weekly: number | null, coverWeeks: number, stock: number | null): number | null {
  if (weekly == null) return null;
  return Math.max(0, Math.ceil(weekly * coverWeeks - (stock ?? 0) - 1e-9)); // 1e-9: 2.0000001 from float maths is still 2
}

/**
 * Days an order placed today must cover. Delivery days are the days the supplier CAN deliver,
 * not the days we order: the stock on hand lasts until the next delivery after today, and the
 * order then has to last until the next order arrives, the usual gap between orders.
 */
export function coverDays(dow: number, deliveryDays: number[], gapDays = 7) {
  for (let k = 1; k <= 7; k++) if (deliveryDays.includes((dow + k) % 7)) return k + gapDays;
  return gapDays; // no delivery days
}
