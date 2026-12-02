/**
 * Three units for one product, e.g. Pearl salmon: staff count fillets, the supplier takes orders
 * in whole fish (1 fish = 2 fillets), and the invoice charges the weight (kg × price per kg).
 * staffPer = staff units in one supplier unit; weighed = invoice qty/price are per kg;
 * unitKg = usual kg of one supplier unit (for estimates). Without staffPer nothing converts.
 */
export type UnitConv = { staffUnit: string | null; staffPer: number | null; orderUnit: string | null; weighed: boolean; unitKg: number | null };

const on = (c: UnitConv) => !!c.staffPer && c.staffPer > 0;

/** Staff amount → what is ordered from the supplier (whole units, rounded up: half a fish can't be ordered). */
export const staffToOrder = (qty: number, c: UnitConv) => (on(c) ? Math.ceil(qty / c.staffPer! - 1e-9) : qty);
/** Supplier amount (an order sent from Crew) → staff units. */
export const orderToStaff = (qty: number, c: UnitConv) => (on(c) ? qty * c.staffPer! : qty);
/** An invoice amount (kg when weighed) → staff units; exact = keep fractions (weekly averages). */
export function invoiceToStaff(qty: number, c: UnitConv, exact = false): number | null {
  if (!on(c)) return qty;
  if (!c.weighed) return qty * c.staffPer!;
  if (!c.unitKg) return null;
  const units = qty / c.unitKg;
  return (exact ? units : Math.max(1, Math.round(units))) * c.staffPer!;
}
/** Invoice price (per kg when weighed) → price of one staff unit. */
export function priceToStaff(price: number, c: UnitConv): number | null {
  if (!on(c)) return price;
  const perOrderUnit = c.weighed ? (c.unitKg ? price * c.unitKg : null) : price;
  return perOrderUnit == null ? null : Math.round((perOrderUnit / c.staffPer!) * 100) / 100;
}
