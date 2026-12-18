// One supplier + one delivery day = one live order (owner, 2026-12-10). What a new send meets among that supplier's orders:
//   busy   — Crew is in the middle of one: wait, the button comes back by itself
//   fold   — one is still waiting (certainly nothing at the supplier yet): the person chooses — combine, send this one instead, keep the waiting one
//   second — one has gone (or may have): the person chooses — an extra order, only the new items, or nothing
// Crew never guesses: a send that meets fold / second goes only with the person's answer to that very state (Answer). The first order of a day meets nothing and is never asked.
// The server decides (orderingStore orderLive); the screen shows the same verdict before anything is sent.

export type LiveRow = {
  id: string; status: string; channel: string; /** the delivery day it is for, '' = none named */ day: string; /** the Sydney day it was made */ made: string;
  /** its order button was pressed at some point: its lines must never change (their order list is matched against them) */ pressed: boolean;
  /** D: their list shows an order Crew did not send and the owner has not answered yet — until then nothing sends this order, or adds to it */ asked?: boolean;
  /** it stopped with a message (a "placing" order with one is an unclear press, not one in progress) */ error: boolean; /** Crew knows what went into it, in the sheet's units */ hasBasket: boolean;
};
export type Live = { kind: "fold"; id: string } | { kind: "busy"; why: string } | { kind: "second"; id: string; day: string; /** the earlier order is not confirmed as placed */ unclear: boolean } | null;
export type Amount = { productId: string; qty: number };
/** The earlier order, for the person to compare (amounts in the order sheet's units). */
export type Was = { status: string; no: string | null; by: string | null; /** UTC ISO: when it went, or was made */ at: string | null; lines: Array<Amount & { name: string }> };
/** The verdict as the screen gets it. stamp: the state of this supplier's orders when it was read — an answer is good for that state only. */
export type Met = NonNullable<Live> & { day: string; stamp: string; was?: Was };
/** What the person chose on the sheet, and the state they were looking at. */
export type Answer = { how: "combine" | "replace" | "extra"; id: string; stamp: string };

const OVER = ["cancelled", "cancelling", "clearing", "cancel_failed"]; // on its way out: not a live order
/** channel: how the new order would go (robot / email / sms / manual). day: the day it is for ('' = none). An order with no day is "the same delivery" only on the day it was made. */
export function liveFor(rows: LiveRow[], channel: string, day: string, today: string): Live {
  const same = rows.filter(o => o.day === day && (day !== "" || o.made === today) && !OVER.includes(o.status));
  const busy = same.find(o => o.status === "sending" || (o.channel === "robot" && (o.status === "working" || (o.status === "placing" && !o.error))));
  if (busy) return { kind: "busy", why: busy.status === "placing" ? "Checking with the supplier" : "Crew is ordering this now" };
  if (same.some(o => o.asked)) return { kind: "busy", why: CANDIDATE_WAIT };
  const open = same.find(o => o.channel === channel && !o.pressed && o.hasBasket && (channel === "robot" ? ["queued", "failed", "in_cart"].includes(o.status) : ["email", "sms"].includes(channel) && o.status === "failed"));
  if (open) return { kind: "fold", id: open.id };
  return same.length ? { kind: "second", id: (same.find(o => o.status === "sent") ?? same[0]).id, day, unclear: same.every(o => o.status !== "sent") } : null;
}

/** The answer belongs to the state the server sees now: the same order, nothing changed since, and a choice that state offers. */
export const answerFits = (live: NonNullable<Live>, stamp: string, a: Answer | null): a is Answer =>
  !!a && live.kind !== "busy" && a.id === live.id && a.stamp === stamp && (live.kind === "fold" ? a.how !== "extra" : a.how === "extra");
/** "Combine into one order": every item of both, the same item's amounts added. */
export function combine(was: Amount[], now: Amount[]): Amount[] {
  const m = new Map<string, number>();
  for (const l of [...was, ...now]) m.set(l.productId, (m.get(l.productId) ?? 0) + l.qty);
  return Array.from(m, ([productId, qty]) => ({ productId, qty }));
}

/** While Crew is busy with the supplier's order: the one line under the switched-off button. */
export const busyText = (why: string) => ({ title: why, text: why === CANDIDATE_WAIT ? "The button comes back as soon as the owner has answered." : "You can send this in a moment — the button comes back by itself." });
/** Items in the basket that an earlier order for the same delivery keeps from going by themselves. */
export const heldBand = (n: number, dayText: string | null, waiting: boolean, autoAt: string | null, /** the earlier order has certainly reached the supplier */ gone = false, /** the supplier has a minimum order */ min = false) => (gone && autoAt ? {
  // the earlier order has reached the supplier and the automatic send is on: these go then as an extra order (owner, 2026-12-18) — unless that order alone is under the supplier's minimum
  title: `${n} item${n === 1 ? "" : "s"} go${n === 1 ? "es" : ""} at ${autoAt}`,
  text: `An order${dayText ? ` for ${dayText}` : " for today"} has already gone. ${n === 1 ? "This goes" : "These go"} at ${autoAt} as an extra order${min ? " — if it reaches the supplier's minimum order" : ""}.`,
} : waiting && autoAt ? {
  // the earlier order is still waiting and the automatic send is on: these are added to it then (owner, 2026-12-18) — nothing for a person to choose
  title: `${n} item${n === 1 ? "" : "s"} go${n === 1 ? "es" : ""} at ${autoAt}`,
  text: `An order${dayText ? ` for ${dayText}` : " for today"} is already waiting. ${n === 1 ? "This is" : "These are"} added to it at ${autoAt} and go as one order.`,
} : {
  title: `${n} item${n === 1 ? "" : "s"} not sent`,
  text: `An order${dayText ? ` for ${dayText}` : " for today"} ${waiting ? "is already waiting" : "has already gone"}. ${n === 1 ? "This waits" : "These wait"} here until someone chooses.${autoAt ? ` ${n === 1 ? "It" : "They"} won't go at ${autoAt}.` : ""}`,
});
/** The automatic send met an order for the same delivery: nothing was sent, one thing to do. */
export const heldText = (supplier: string, n: number, dayText: string | null, waiting: boolean) =>
  `[Order] ${supplier}: ${n} item${n === 1 ? "" : "s"} ${n === 1 ? "was" : "were"} NOT sent — an order${dayText ? ` for ${dayText}` : " for today"} ${waiting ? "is already waiting" : "has already gone"}. Open the Order screen and choose what to do.`;

// ── E: "Ordered on site" becomes ordered only when the supplier's order list shows it (owner, 2026-12-10; docs/rooms/order-robot-contract.md) ──
/** purchase_orders.site_check as the screen needs it. */
export type OnList = { state: "asked" | "found" | "not_found" | "cannot_tell"; reads?: number; why?: string } | null | undefined;
/** Their list is being read (a list that does not show it is read once more, five minutes later): the order's buttons are off until the answer. */
export const onListChecking = (c: OnList) => c?.state === "asked" || (c?.state === "not_found" && (c.reads ?? 0) < 2);
export const ON_LIST_CHECKING = "Checking the supplier's order list";
/** The answer when it is not "found": what the person reads, with the one next step. owner: this person may press "Mark as ordered". */
export function onListText(c: OnList, supplier: string, owner: boolean): { title: string; text: string } | null {
  if (!c || onListChecking(c)) return null;
  if (c.state === "not_found") return { title: "Not on their order list", text: `${supplier} does not show this order on their order list, so it is not marked as ordered. Tap Try again and Crew orders it — or Cancel if it is not needed.` };
  if (c.state === "cannot_tell") return { title: "Crew can't check their order list", text: `${(c.why ?? "Their order list could not be read").replace(/\.$/, "")}. ${owner ? "Look on the supplier's site yourself: if the order is there, tap Mark as ordered." : "The owner confirms this one."}` };
  return null;
}

// ── D: their order list shows an order Crew did not place while a Crew order for that supplier is open (owner, 2026-12-10; docs/rooms/order-robot-contract.md) ──
/** While the question is open, this order is not sent again by anyone or anything (owner, 2026-12-18: "막아") — it could be the same order twice. The reason on every switched-off button, and the server's answer to a press. */
export const CANDIDATE_WAIT = "Waiting for the owner to check an order on the supplier's list";
/** The same, for the owner — who is the one to answer. */
export const CANDIDATE_WAIT_OWNER = "Answer the question above first. Until then this order is not sent again.";
/** The one notice to the owner when the question first appears. */
export const candidateNotice = (store: string, supplier: string, no: string) => `[Order] ${store} ${supplier}: their order list shows an order Crew did not send (${no}). This order waits until you answer. Open the Order screen.`;
/** purchase_orders.site_candidate as the owner's screen gets it (never sent once answered, or to anyone else). name: Crew's name for the code, when it knows one. */
export type Candidate = { no: string; date: string | null; total: number | null; lines: Array<{ code: string; qty: number; name: string | null }> | null } | null | undefined;
/** The one question, asked once: is that order this one? Yes = this order is ordered, under their number. No = carry on; that number is not asked about again. */
export function candidateText(c: NonNullable<Candidate>, supplier: string, dayText: string | null): { title: string; text: string; lines: string[] } {
  return { title: "Is this the order?",
    text: `${supplier} shows an order Crew did not send: ${c.no}${dayText ? `, ${dayText}` : ""}${c.total != null ? `, $${c.total.toFixed(2)}` : ""}. Is it this order?`,
    lines: (c.lines ?? []).map(l => `${l.qty} × ${l.name ?? l.code}`) };
}

// ── B: the cause is outside Crew (the supplier's site is not answering): Crew keeps trying by itself and says until when; after that one thing is left — contact the supplier ──
/** The order's stop as the screen needs it. until: the last moment Crew tries (30 minutes before the supplier's cut-off). noCutoff: no cut-off is set, two hours were used. gaveUp: that moment has passed. */
export type Outside = { outside?: boolean; until?: string; noCutoff?: boolean; gaveUp?: boolean } | null | undefined;
export const retryingItself = (status: string, s: Outside) => !!s?.outside && !s.gaveUp && !!s.until && ["queued", "working"].includes(status);
export const gaveUpOutside = (status: string, s: Outside) => status === "failed" && !!s?.outside && !!s.gaveUp;
/** untilText: that moment as the person reads it ("2:30 pm"). */
export function outsideText(status: string, s: Outside, supplier: string, untilText: string): { title: string; text: string } | null {
  if (retryingItself(status, s)) return { title: `Trying again by itself until ${untilText}`,
    text: `The website of ${supplier} is not answering. Nothing is wrong at the store and there is nothing for you to do — Crew tries again every few minutes. ${s!.noCutoff ? "No cut-off time is set for this supplier, so Crew tries for two hours." : `${untilText} is 30 minutes before their cut-off.`}` };
  if (gaveUpOutside(status, s)) return { title: "Contact the supplier",
    text: `The website of ${supplier} did not answer by ${untilText}, so this order was NOT placed. Phone or message them to place it, then tell Crew what happened: Ordered by phone, or Cancel.` };
  return null;
}
