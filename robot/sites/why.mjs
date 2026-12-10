// Why an order stopped, as data the order screen can act on — next to the sentence a person reads.
// { reason, who, ordered, items?, day?, note?, min?, said? }  (the list and its meaning: docs/rooms/order-robot.md §28)
//   who: staff = change the order in Crew and send it again · owner = settings / login / needs a look · retry = nothing to change, try again later · dev = the script must be fixed
//   ordered: "no" = certainly not ordered · "unclear" = the order button was pressed and the result is not known yet
// A stop that knows more than its sentence (which day, which item) throws with { why: { … } }; the rest is read from the sentence here, in one place.
const RULES = [
  [/cannot deliver on|calendar did not take|as asked in Crew|after .* was chosen|calendar did not reach/i, "delivery_day", "staff"],
  [/products? (found for|with the) code/i, "not_found", "owner"],
  [/did not add|did not arrive in the cart|Add stayed off/i, "add_failed", "staff"],
  [/^Cart does not match the order/i, "qty_changed", "staff"],
  [/Remark box reads|comment box .* reads|did not go into Pearl's box/i, "note_refused", "staff"],
  [/does not match the order|changed just before the button|the cart is empty/i, "checkout_mismatch", "retry"],
  [/instead of Delivery|delivery could not be chosen/i, "not_delivery", "owner"],
  [/no delivery day|no day could be chosen/i, "no_delivery_day", "owner"],
  [/Payment screen/i, "payment_screen", "owner"],
  [/could not be emptied|Still in the cart|could not be ticked|other items are in the cart|expected the delete question/i, "cart_stuck", "owner"],
  [/not set up for ordering/i, "not_set_up", "dev"],
  [/already pressed once|new orders in|no new order shows|No order number seen/i, "unclear", "owner"],
  [/log ?in/i, "login", "owner"],
  [/every item is out of stock/i, "out_of_stock", "staff"],
  [/answered \d+|did not open|did not load|could not be read before ordering|Timeout|net::ERR|browser .* did not start/i, "site_down", "retry"],
];
// A site_down stop is "outside Crew": nothing in Crew can be changed and a later run may simply work, so the server keeps trying by itself (contract B). A refused login is not: more tries lock the account.
const CAUSES = [[/ERR_CERT|certificate/i, "certificate"], [/answered \d+/i, "http"], [/net::ERR/i, "network"], [/browser .* did not start/i, "browser"]];
/** pressed = the supplier's order button was pressed in this run. A stop after it is "unclear" unless the stop itself knows the order did not go ("no"). */
export function whyOf(message, more = null, pressed = false) {
  const [, reason, who] = RULES.find(([re]) => re.test(message ?? "")) ?? [null, "unknown_screen", "dev"];
  const out = reason === "site_down" && !pressed ? { outside: true, cause: CAUSES.find(([re]) => re.test(message))?.[1] ?? "timeout", said: String(message).split("\n")[0].slice(0, 300) } : {};
  const w = { reason, who, ...(reason === "unknown_screen" ? { said: String(message ?? "").slice(0, 300) } : {}), ...out, ...more };
  return { ...w, ordered: pressed ? w.ordered ?? "unclear" : "no" };
}
/** What a person is told to do next, by who can fix it. Nobody is sent to the supplier's site. */
export const nextStep = who => who === "staff" ? 'Change the order in Crew and press "Try again", or press "Cancel".'
  : who === "retry" ? 'Nothing needs changing — press "Try again" in a few minutes, or "Cancel".' : 'The owner has been told. Do not send this order again until it is settled.';
/** Order lines against the supplier cart, as items: asked = ordered in Crew, site = what their cart holds (0 = not there). Only the lines that differ. */
export function itemDiffs(lines, cart) {
  const have = new Map(cart.map(c => [c.code.toUpperCase(), Number(c.qty)])), want = new Set(lines.map(l => l.code.toUpperCase()));
  return [...lines.filter(l => (have.get(l.code.toUpperCase()) ?? 0) !== Number(l.qty)).map(l => ({ code: l.code, asked: Number(l.qty), site: have.get(l.code.toUpperCase()) ?? 0 })),
    ...cart.filter(c => !want.has(c.code.toUpperCase())).map(c => ({ code: c.code, asked: 0, site: Number(c.qty) }))];
}
