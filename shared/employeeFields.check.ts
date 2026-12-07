import assert from "node:assert/strict";
import { cleanFieldRules, sectionsFor, withoutOwnerOnly } from "./employeeFields";

const emp = { id: "e1", firstName: "Jun", rate: "28", tfn: "123", pin: "$2hash", pinSet: true, vevoUrl: "/uploads/v.pdf", vevoVerifiedBy: "Peter", phone: "0400" };

// nothing marked: the record goes out as it is
assert.deepEqual(withoutOwnerOnly(emp, []), emp);
// "Only me" fields are not in the answer at all — not empty, not null: absent
const seen = withoutOwnerOnly(emp, ["rate", "tfn"]);
assert.ok(!("rate" in seen) && !("tfn" in seen) && seen.phone === "0400" && seen.firstName === "Jun");
// what hangs off a hidden field goes with it
assert.ok(!("pinSet" in withoutOwnerOnly(emp, ["pin"])) && !("vevoVerifiedBy" in withoutOwnerOnly(emp, ["vevoUrl"])));
// a manager's save: a hidden field is dropped from what is written, so it is neither changed nor blanked
assert.deepEqual(withoutOwnerOnly({ rate: "99", tfn: null, phone: "0411" }, ["rate", "tfn"]), { phone: "0411" });
// a store assignment carries the pay under the same names
assert.deepEqual(withoutOwnerOnly({ id: "a1", storeId: "s1", rate: "28", fixedAmount: null }, ["rate", "fixedAmount"]), { id: "a1", storeId: "s1" });

// what may be saved: unknown names go, the name cannot be hidden, "Required" only where staff fill the field
assert.deepEqual(cleanFieldRules({ requiredFields: ["tfn", "pin", "role", "made-up"], ownerOnlyFields: ["rate", "firstName", "nickname", "office", "x"] }),
  { requiredFields: ["tfn"], ownerOnlyFields: ["rate", "office"] });
assert.deepEqual(cleanFieldRules({ requiredFields: "tfn" as any }), { requiredFields: [], ownerOnlyFields: [] });

// a section that is all "Only me" is not there for a manager; the owner keeps every section
const bank = ["tfn", "accountName", "bsb", "accountNo", "superCompany", "superMembershipNo"];
assert.ok(!sectionsFor([...bank, "office"], false).some(s => s.id === "bank" || s.id === "office"));
assert.equal(sectionsFor([...bank, "office"], true).length, 7);
assert.ok(sectionsFor(["rate", "fixedAmount", "salaryType", "contractPosition", "annualLeave"], false).some(s => s.id === "pay")); // the stores stay
console.log("employeeFields ok");
