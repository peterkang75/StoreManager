import assert from "node:assert/strict";
import { FORM_LINE, MAX_MESSAGE, WELCOME_DEF, firstNameOf, hireText, smsParts, welcomeOk } from "./hireText";

const w = { message: WELCOME_DEF, askName: "Peter", askMobile: "0412 000 000" };
// with the form: welcome, the form line + link + how long, the closing line — in that order
assert.equal(hireText(w, { firstName: "Yuki", store: "Sushime Kogarah", link: "https://x/m/onboarding/abc" }),
  `Hi Yuki, welcome to Sushime Kogarah! We'll add you to the team WhatsApp group soon.\n\n${FORM_LINE}\nhttps://x/m/onboarding/abc (open for 14 days)\n\nThis number can't receive replies. Any questions, message Peter on 0412 000 000.`);
// welcome only: no form line, the closing line stays
const only = hireText(w, { firstName: "Yuki", store: "Sushi" });
assert.ok(!only.includes(FORM_LINE) && only.endsWith("message Peter on 0412 000 000."));
// the closing line cannot be edited away, and survives a missing name or mobile
assert.ok(hireText({ message: "Hi", askName: "", askMobile: "" }, { firstName: "A", store: "B" }).endsWith("This number can't receive replies."));
assert.ok(hireText({ message: "Hi", askName: "Peter", askMobile: "" }, { firstName: "A", store: "B" }).endsWith("Any questions, message Peter."));
// an insert used twice is filled twice
assert.equal(hireText({ ...w, message: "{first name} {first name} {store}" }, { firstName: "Yu", store: "S" }).split("\n")[0], "Yu Yu S");
assert.equal(firstNameOf("  Yuki  Tanaka "), "Yuki");

assert.ok(welcomeOk(w) && welcomeOk({ ...w, askMobile: "" }) && welcomeOk({ ...w, askMobile: "61412000000" }));
for (const bad of [null, { ...w, message: "  " }, { ...w, message: "x".repeat(MAX_MESSAGE + 1) }, { ...w, askMobile: "02 9000 0000" }, { ...w, askName: "n".repeat(41) }, { message: "hi" }])
  assert.ok(!welcomeOk(bad));

assert.equal(smsParts("x".repeat(160)), 1);
assert.equal(smsParts("x".repeat(161)), 2);
assert.equal(smsParts("x".repeat(306)), 2);
assert.equal(smsParts("x".repeat(307)), 3);
assert.equal(smsParts("x".repeat(159) + "{"), 2); // a brace counts as two
assert.equal(smsParts("We’ll"), 1);               // a curly apostrophe: the short alphabet no longer fits — 70 a part
assert.equal(smsParts("’" + "x".repeat(70)), 2);
console.log("hireText ok");
