// The text a new starter gets when they are hired (owner, 2026-12-07). The owner writes the welcome; the rest is fixed
// here so it cannot be edited away: the joining-form link with how long it stays open (only when the form is sent),
// and the closing line saying where questions go — the sending number cannot receive replies.
export type Welcome = { message: string; askName: string; askMobile: string };

export const WELCOME_DEF = "Hi {first name}, welcome to {store}! We'll add you to the team WhatsApp group soon.";
export const FORM_LINE = "Please fill in your joining form now, it takes about 5 minutes:";
export const FORM_DAYS = 14;
export const MAX_MESSAGE = 300;
export const INSERTS = ["{first name}", "{store}"] as const;

const digits = (s: string) => s.replace(/\D/g, "");
/** What may be saved: a message that is not empty or too long, a short name, and an Australian mobile (or none). */
export function welcomeOk(w: any): w is Welcome {
  return !!w && typeof w.message === "string" && typeof w.askName === "string" && typeof w.askMobile === "string"
    && w.message.trim().length > 0 && w.message.length <= MAX_MESSAGE && w.askName.length <= 40
    && (w.askMobile.trim() === "" || /^(0|61)4\d{8}$/.test(digits(w.askMobile)));
}
export const firstNameOf = (name: string) => name.trim().split(/\s+/)[0] ?? "";

/** The whole text, exactly as it goes. `link`: the joining form's address — left out, only the welcome goes. */
export function hireText(w: Welcome, o: { firstName: string; store: string; link?: string | null }): string {
  const hello = w.message.trim().split("{first name}").join(o.firstName).split("{store}").join(o.store);
  const ask = [w.askName.trim() && `message ${w.askName.trim()}`, w.askMobile.trim() && `on ${w.askMobile.trim()}`].filter(Boolean).join(" ");
  return [hello, o.link ? `${FORM_LINE}\n${o.link} (open for ${FORM_DAYS} days)` : "",
    `This number can't receive replies.${ask ? ` Any questions, ${ask}.` : ""}`].filter(Boolean).join("\n\n");
}

// the GSM 7-bit alphabet a plain text message is written in; one character outside it and the whole text costs double
export const GSM = "@£$¥èéùìòÇ\nØø\rÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ !\"#¤%&'()*+,-./0123456789:;<=>?¡ABCDEFGHIJKLMNOPQRSTUVWXYZÄÖÑÜ§¿abcdefghijklmnopqrstuvwxyzäöñüà", GSM2 = "^{}\\[~]|€";
/** How many text messages it is billed as: 160 characters in one, 153 in each of several; 70 / 67 with a character outside the plain alphabet. */
export function smsParts(text: string): number {
  let n = 0, plain = true;
  for (const c of Array.from(text)) { if (GSM.includes(c)) n += 1; else if (GSM2.includes(c)) n += 2; else { plain = false; break; } }
  if (plain) return n <= 160 ? 1 : Math.ceil(n / 153);
  return text.length <= 70 ? 1 : Math.ceil(text.length / 67); // text.length counts the 16-bit units a text is billed by
}
