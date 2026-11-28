/** Suggested order: enough for the cover period, minus stock on hand, whole units, never negative. */
export function suggestQty(weekly: number | null, coverWeeks: number, stock: number | null): number | null {
  if (weekly == null) return null;
  return Math.max(0, Math.ceil(weekly * coverWeeks - (stock ?? 0) - 1e-9)); // 1e-9: 2.0000001 from float maths is still 2
}

/**
 * Days an order placed today must cover, given the supplier's delivery weekdays (0 = Sun):
 * it arrives with the next delivery and has to last until the one after, while the stock
 * on hand covers until then — so count to the second delivery after today.
 */
export function coverDays(dow: number, deliveryDays: number[]) {
  let seen = 0;
  for (let k = 1; k <= 14; k++) if (deliveryDays.includes((dow + k) % 7) && ++seen === 2) return k;
  return 7; // no delivery days
}
