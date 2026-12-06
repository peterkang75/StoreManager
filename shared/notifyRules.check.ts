// npx tsx shared/notifyRules.check.ts
import assert from "node:assert/strict";
import { KIND, KINDS, STORE_DEF, inQuiet, ruleLine, ruleOf, ruleOk, ruleSay, storeRuleOk, afterLabel } from "./notifyRules";

// every default is a rule its own situation allows
for (const k of KINDS) assert.ok(ruleOk(k, k.def), k.key);
assert.equal(new Set(KINDS.map(k => k.key)).size, KINDS.length);

// the approved table, as the page shows it
const line = (k: string) => ruleLine(KIND[k], KIND[k].def);
assert.equal(line("order_remind"), "Team group · WhatsApp · once a day");
assert.equal(line("order_stopped"), "Senders, owner · phone, then text after 15 min");
assert.equal(line("order_must_send"), "Senders · phone, then text 2 h before cut-off");
assert.equal(line("order_offline"), "Owner · phone and text at once");
assert.equal(line("order_sent"), "Team group · WhatsApp · each order");
assert.equal(KIND.order_sent.def.on, false);
assert.equal(line("payslip_ready"), "Each person · phone · once · staff have no payslip page yet");
assert.equal(line("close_not_done"), "Managers, owner · phone"); assert.equal(line("cash_difference"), "Owner · phone"); assert.equal(line("morning_summary"), "Owner · phone");
for (const k of ["close_not_done", "cash_difference", "invoices_due", "review_inbox", "morning_summary"]) assert.ok(!KIND[k].how.includes("whatsapp") && !KIND[k].who.includes("staff"), k); // money never goes to the staff or the group
assert.equal(line("timesheets_waiting"), "Managers · phone"); assert.ok(!KIND.notice_new.how.includes("whatsapp") && !KIND.timesheets_waiting.who.includes("staff"));
// stage 3 of the plan: the roster ones
assert.equal(line("roster_out"), "All staff · phone"); assert.equal(line("shift_changed"), "That person · phone");
assert.ok(ruleSay(KIND.roster_out, KIND.roster_out.def).rest.includes("sees it in the app only"));
assert.ok(ruleSay(KIND.shift_changed, KIND.shift_changed.def).rest.includes("gets the text straight away"));
assert.ok(!KIND.not_clocked_in.live && KIND.not_clocked_in.why);
// what is still grey says why, and nothing grey can be saved or fire
assert.deepEqual(KINDS.filter(k => !k.live).map(k => k.key), ["not_clocked_in", "not_clocked_out", "payslip_ready", "candidate_new", "interview_tomorrow"]);
for (const k of KINDS.filter(k => !k.live)) assert.ok(k.why && k.why !== "not built yet" && !k.def.on, k.key);
const say = ruleSay(KIND.order_stopped, KIND.order_stopped.def);
assert.equal(say.who, "Senders and the owner");
assert.ok(say.rest.startsWith(" get a phone notification at once. Anyone who has not opened it after 15 minutes gets a text."));
assert.ok(ruleSay(KIND.order_remind, KIND.order_remind.def, false).rest.includes("Until the group is connected, senders get a phone notification instead."));
assert.equal(afterLabel(-120), "Text 2 h before cut-off"); assert.equal(afterLabel(15), "Text after 15 min"); assert.equal(afterLabel(null), "Leave it");

// what a situation does not allow is refused
const st = KIND.order_stopped, ok: any = { on: true, who: ["senders"], how: "push", after: 15, again: false };
assert.ok(ruleOk(st, ok));
assert.ok(!ruleOk(st, { ...ok, who: [] }));
assert.ok(!ruleOk(st, { ...ok, who: ["person"] }));
assert.ok(!ruleOk(st, { ...ok, who: ["senders", "senders"] }));
assert.ok(!ruleOk(st, { ...ok, how: "fax" }));
assert.ok(!ruleOk(st, { ...ok, after: 7 }));
assert.ok(!ruleOk(st, { ...ok, how: "sms" }), "a text after N belongs to a phone notification only");
assert.ok(ruleOk(st, { ...ok, how: "sms", after: null }));
assert.ok(!ruleOk(KIND.order_remind, { ...ok, after: null, again: true }));
assert.ok(!ruleOk(KIND.order_offline, { ...ok, who: ["owner"], how: "whatsapp", after: null }));
assert.ok(!ruleOk(undefined, ok));
// personal ones: that person only, never a group — whatever is posted
const pay = KIND.payslip_ready;
assert.ok(pay.personal && KIND.shift_changed.personal && KIND.timesheet_changed.personal && KIND.shift_tomorrow.personal);
assert.ok(ruleOk(pay, { on: true, who: ["person"], how: "push", after: null, again: false }));
for (const bad of [{ who: ["managers"] }, { who: ["staff"] }, { who: ["person", "owner"] }, { how: "whatsapp" }])
  assert.ok(!ruleOk(pay, { on: true, who: ["person"], how: "push", after: null, again: false, ...bad }), JSON.stringify(bad));
assert.ok(!ruleOk({ ...pay, who: ["person", "managers"], how: ["push", "whatsapp"] }, { on: true, who: ["managers"], how: "push", after: null, again: false }), "closed even if the lists were opened by mistake");
// a saved rule that is no longer allowed falls back to the default
assert.deepEqual(ruleOf("order_stopped", Object.assign({}, ok, { after: 7 })), st.def);
assert.deepEqual(ruleOf("order_stopped", Object.assign({}, ok, { extra: 1 })), ok);

// quiet hours, over midnight
assert.ok(inQuiet(23, 22, 7) && inQuiet(0, 22, 7) && inQuiet(6, 22, 7) && inQuiet(22, 22, 7));
assert.ok(!inQuiet(7, 22, 7) && !inQuiet(21, 22, 7) && !inQuiet(12, 22, 7));
assert.ok(inQuiet(2, 1, 5) && !inQuiet(5, 1, 5) && !inQuiet(3, 4, 4));
assert.ok(storeRuleOk(STORE_DEF) && !storeRuleOk({ ...STORE_DEF, cap: 0 }) && !storeRuleOk({ ...STORE_DEF, quietFrom: 24 }) && !storeRuleOk(null));
console.log("notifyRules ok");
