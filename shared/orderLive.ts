// One supplier + one delivery day = one live order (owner, 2026-12-10). What a new send meets among that supplier's orders:
//   busy   — Crew is in the middle of one: wait, the button comes back by itself
//   fold   — one is still waiting (certainly nothing at the supplier yet): the person chooses — combine, send this one instead, keep the waiting one
//   second — one has gone (or may have): the person chooses — an extra order, only the new items, or nothing
// Crew never guesses: a send that meets fold / second goes only with the person's answer to that very state (Answer). The first order of a day meets nothing and is never asked.
// The server decides (orderingStore orderLive); the screen shows the same verdict before anything is sent.

export type LiveRow = {
  id: string; status: string; channel: string; /** the delivery day it is for, '' = none named */ day: string; /** the Sydney day it was made */ made: string;
  /** its order button was pressed at some point: its lines must never change (their order list is matched against them) */ pressed: boolean;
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
export const busyText = (why: string) => ({ title: why, text: "You can send this in a moment — the button comes back by itself." });
/** Items in the basket that an earlier order for the same delivery keeps from going by themselves. */
export const heldBand = (n: number, dayText: string | null, waiting: boolean, autoAt: string | null) => ({
  title: `${n} item${n === 1 ? "" : "s"} not sent`,
  text: `An order${dayText ? ` for ${dayText}` : " for today"} ${waiting ? "is already waiting" : "has already gone"}. ${n === 1 ? "This waits" : "These wait"} here until someone chooses.${autoAt ? ` ${n === 1 ? "It" : "They"} won't go at ${autoAt}.` : ""}`,
});
/** The automatic send met an order for the same delivery: nothing was sent, one thing to do. */
export const heldText = (supplier: string, n: number, dayText: string | null, waiting: boolean) =>
  `[Order] ${supplier}: ${n} item${n === 1 ? "" : "s"} ${n === 1 ? "was" : "were"} NOT sent — an order${dayText ? ` for ${dayText}` : " for today"} ${waiting ? "is already waiting" : "has already gone"}. Open the Order screen and choose what to do.`;
