// The order a supplier receives, in the owner's format (2026-12-03): who we are (+ our customer
// number there), the lines, the note if any, and "no need to reply". No greeting, no signature.

export type OrderTextLine = { qty: number; unit: string | null; name: string; sku: string | null };

export const orderHead = (store: string, acc: string | null) => (acc?.trim() ? `${store} (Acc ${acc.trim()})` : store);

export function orderText(o: { store: string; acc: string | null; items: OrderTextLine[]; note: string | null; sms?: boolean }): string {
  const gap = o.sms ? [] : [""]; // a text stays compact; an email gets blank lines between the parts
  return [
    orderHead(o.store, o.acc), ...gap,
    ...o.items.map(i => `${i.qty} x ${i.unit ? `${i.unit} ` : ""}${i.name}${i.sku ? (o.sms ? ` (${i.sku})` : ` (code ${i.sku})`) : ""}`),
    ...(o.note?.trim() ? [...gap, `Note: ${o.note.trim()}`] : []), ...gap,
    `No need to reply. If there is any problem with this order, please reply ${o.sms ? "here" : "to this email"}.`,
  ].join("\n");
}
