// An order text must never be refused for its length or its characters (owner, 2026-12-15: one emoji in a note turned an
// 898-character order into a "unicode" text, which the provider refuses over 851 characters — the order did not go).
// Before sending: phone punctuation becomes its plain form, pictures (emoji) are dropped, and a long text goes as several,
// each marked (1/2) with the first line (who the order is from) and holding whole lines only. The stored order keeps the note as typed.
import { GSM, GSM2 } from "./hireText";

// Per text, under every limit known for the provider: plain 1224 in its documents (the real one was not found),
// other alphabets 536 in its documents / 851 in its own refusal. 765 = five parts of 153, and under 851 however the text is judged.
export const SMS_MAX = 765, SMS_MAX_WIDE = 536;

const SWAP: [RegExp, string][] = [[/[‘’‚′ʼ`´]/g, "'"], [/[“”„″«»]/g, '"'], [/[‐-―−]/g, "-"],
  [/…/g, "..."], [/[•·]/g, "-"], [/×/g, "x"], [/[  -  　\t]/g, " "], [/\r\n?/g, "\n"]];
// built from text: this project's compile target refuses the "u" flag written in a pattern
const MARKS = new RegExp("\\p{M}", "gu"), LETTER = new RegExp("[\\p{L}\\p{N}]", "u");
const plainChar = (c: string) => GSM.includes(c) || GSM2.includes(c);
const isPlain = (s: string) => Array.from(s).every(plainChar);
/** the length a text is judged by: the plain alphabet with its few double characters, else 16-bit units */
const size = (s: string) => (isPlain(s) ? Array.from(s).reduce((n, c) => n + (GSM2.includes(c) ? 2 : 1), 0) : s.length);

/** The text in characters every phone and the provider take. Letters of other alphabets (a note in Korean) are kept: dropping them would lose the message. */
export function smsPlain(text: string): string {
  let s = SWAP.reduce((t, [from, to]) => t.replace(from, to), text);
  s = Array.from(s).map(c => {
    if (plainChar(c)) return c;
    const bare = c.normalize("NFKD").replace(MARKS, ""); // é → e, fullwidth → plain
    if (bare && isPlain(bare)) return bare;
    return LETTER.test(c) ? c : ""; // emoji, pictures, joiners: out
  }).join("");
  return s.replace(/ {2,}/g, " ").replace(/ +$/gm, "").trim();
}

/** A line too long for one text is cut between words (a single endless word: anywhere). */
function wrap(line: string, room: number): string[] {
  const out: string[] = []; let cur = "";
  for (const w of line.split(" ")) {
    let word = w;
    if (cur && size(`${cur} ${word}`) <= room) { cur += ` ${word}`; continue; }
    if (cur) out.push(cur);
    while (size(word) > room) { let n = word.length; while (size(word.slice(0, n)) > room) n--; out.push(word.slice(0, n)); word = word.slice(n); }
    cur = word;
  }
  return [...out, cur];
}

/** What is actually sent: one text, or several marked "(1/2) <first line>" — whole lines only. */
export function smsTexts(raw: string): string[] {
  const text = smsPlain(raw), max = isPlain(text) ? SMS_MAX : SMS_MAX_WIDE;
  if (size(text) <= max) return [text];
  const [first, ...rest] = text.split("\n"), head = wrap(first, 80)[0], room = max - size(head) - 10; // 10: "(12/12) " and the line break
  const parts: string[] = []; let cur: string[] = [];
  for (const l of rest.flatMap(l => wrap(l, room))) {
    if (cur.length && size([...cur, l].join("\n")) > room) { parts.push(cur.join("\n")); cur = []; }
    if (cur.length || l) cur.push(l); // no blank line opening a text
  }
  if (cur.length) parts.push(cur.join("\n"));
  return parts.map((p, i) => `(${i + 1}/${parts.length}) ${head}\n${p.trimEnd()}`);
}

/** Why an order text did not go, for the person at the screen (the provider's own words stay in the text log). */
export function orderSmsWhy(error: string, gone = 0, of = 1): string {
  const some = gone ? ` Part ${gone} of ${of} went. Send again sends only the rest.` : "";
  if (/Daily SMS limit/i.test(error)) return "Crew has sent its limit of texts for today. Contact the supplier directly, or tell the owner." + some;
  if (/not set up/i.test(error)) return "Texting is not set up in Crew. Tell the owner." + some;
  if (/Not an Australian mobile/i.test(error)) return "The supplier's order number is not an Australian mobile. Correct it in Settings, then press Send again.";
  return "The text to the supplier did not go. Press Send again. If it still does not go, contact the supplier directly." + some;
}

/** What may stay in the order-note field: everything but pictures (emoji). The phone's curly quotes and dashes stay — they are made plain when the text is built. */
export const noEmoji = (text: string) => Array.from(text).filter(c => /\s/.test(c) || smsPlain(c) !== "").join("");
