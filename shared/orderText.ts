// The order a supplier receives, in the owner's format (2026-12-03): who we are (+ our customer
// number there), the lines, the note if any, and "no need to reply". No greeting, no signature.

export type OrderTextLine = { qty: number; unit: string | null; name: string; sku: string | null };

export const orderHead = (store: string, acc: string | null) => (acc?.trim() ? `${store} (Acc ${acc.trim()})` : store);

/** A WhatsApp link we may put in an order: https, a group invite (chat.whatsapp.com) or a number link (wa.me). */
export function whatsappLink(v: string): string | null {
  try { const u = new URL(v.trim()); return u.protocol === "https:" && ["chat.whatsapp.com", "wa.me"].includes(u.hostname) && u.pathname.length > 1 ? u.toString() : null; } catch { return null; }
}

export function orderText(o: { store: string; acc: string | null; items: OrderTextLine[]; note: string | null; sms?: boolean; whatsapp?: string | null }): string {
  const gap = o.sms ? [] : [""]; // a text stays compact; an email gets blank lines between the parts
  return [
    orderHead(o.store, o.acc), ...gap,
    ...o.items.map(i => `${i.qty} x ${i.unit ? `${i.unit} ` : ""}${i.name}${i.sku ? (o.sms ? ` (${i.sku})` : ` (code ${i.sku})`) : ""}`),
    ...(o.note?.trim() ? [...gap, `Note: ${o.note.trim()}`] : []), ...gap,
    // questions go to WhatsApp when the owner gave a link for this supplier; the link ends the text so it stays clickable
    o.whatsapp?.trim() ? `No need to reply. If you have any question about this order, please message us on WhatsApp: ${o.whatsapp.trim()}`
      : `No need to reply. If there is any problem with this order, please reply ${o.sms ? "here" : "to this email"}.`,
  ].join("\n");
}
