// The order a supplier receives, in the owner's format (2026-12-03): who we are (+ our customer
// number there), the lines, the note if any, and "no need to reply". No greeting, no signature.

export type OrderTextLine = { qty: number; unit: string | null; name: string; sku: string | null };

/** "Sat 5 Dec" for a YYYY-MM-DD day (the order sheet's "Deliver on" and the line in an order text). */
export const dayLabel = (ymd: string) => new Date(`${ymd}T00:00:00Z`).toLocaleDateString("en-AU", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" }).replace(",", "");

export const orderHead = (store: string, acc: string | null) => (acc?.trim() ? `${store} (Acc ${acc.trim()})` : store);

/** A WhatsApp link we may put in an order: https, a group invite (chat.whatsapp.com) or a number link (wa.me). */
export function whatsappLink(v: string): string | null {
  try { const u = new URL(v.trim()); return u.protocol === "https:" && ["chat.whatsapp.com", "wa.me"].includes(u.hostname) && u.pathname.length > 1 ? u.toString() : null; } catch { return null; }
}

/** In an order text a group invite goes without its "?mode=…" tail (the code is in the path); a wa.me link keeps its "?text=". */
const inText = (v: string) => { try { const u = new URL(v.trim()); return u.hostname === "chat.whatsapp.com" ? u.origin + u.pathname : v.trim(); } catch { return v.trim(); } };

export function orderText(o: { store: string; acc: string | null; items: OrderTextLine[]; note: string | null; sms?: boolean; whatsapp?: string | null; deliverOn?: string | null }): string {
  const wa = o.whatsapp?.trim() ? inText(o.whatsapp) : "";
  const gap = [""]; // a blank line between the parts, in a text too (owner, 2026-12-03: easier to read on a phone)
  return [
    orderHead(o.store, o.acc), ...gap,
    ...o.items.map(i => `${i.qty} x ${i.unit ? `${i.unit} ` : ""}${i.name}${i.sku ? (o.sms ? ` (${i.sku})` : ` (code ${i.sku})`) : ""}`),
    ...(o.deliverOn ? [...gap, `Delivery: ${dayLabel(o.deliverOn)}`] : []),
    ...(o.note?.trim() ? [...(o.deliverOn ? [] : gap), `Note: ${o.note.trim()}`] : []), ...gap,
    // Questions go to WhatsApp when the owner gave a link for this supplier; the link ends the text (on its own line in a text) so it stays clickable.
    // A text never invites a reply: Crew's number cannot receive one (replies only land on the SMS provider's site).
    o.sms ? (wa ? `This number cannot receive replies. Questions about this order: WhatsApp\n\n${wa}`
        : `This number cannot receive replies. If there is any problem with this order, please contact ${o.store} directly.`)
      : wa ? `No need to reply. If you have any question about this order, please message us on WhatsApp: ${wa}`
      : `No need to reply. If there is any problem with this order, please reply to this email.`,
  ].join("\n");
}

/** Where "Contact supplier" goes: the WhatsApp link, else the phone we text orders to, else the order email. Opens an app; Crew sends nothing. */
export function contactHref(c: { whatsapp: string | null; phone: string | null; email: string | null }): string | null {
  const phone = (c.phone ?? "").replace(/[^\d+]/g, "");
  return (c.whatsapp && whatsappLink(c.whatsapp)) || (phone.length >= 8 ? `tel:${phone}` : null) || (c.email?.includes("@") ? `mailto:${c.email.trim()}` : null);
}

/**
 * The line under an order. `live` (red) only while the order still needs someone. A settled order (sent / cancelled) is quiet,
 * and a stop text written before it was settled as sent ("not clear whether it went through", "NOT ordered") is not shown at all.
 */
export function orderNote(status: string, text: string | null | undefined): { text: string; live: boolean } | null {
  if (!text || (status === "sent" && /^(The order button was pressed but it is not clear|NOT ordered)/.test(text))) return null;
  return { text, live: status !== "sent" && status !== "cancelled" };
}
