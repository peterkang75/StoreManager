import assert from "node:assert/strict";
import { phoneTarget } from "./phonePages";

// phone pages and everything outside /admin stay as they are (query kept)
for (const l of ["/m/portal?dest=order", "/m/daily-close", "/admin/login?redirect=x", "/admin/products", "/admin/cash?n=12", "/admin/employees/abc-1", "/admin/settings/notifications", "/admin/settings/welcome-text", "/admin/settings/employee-fields"])
  assert.equal(phoneTarget(l), l);
// the phone version lives in the portal
assert.equal(phoneTarget("/admin/ordering?n=5"), "/m/portal?dest=order");
// for a computer only — a longer name that merely starts like a phone page is not that page
for (const l of ["/admin", "/admin/", "/admin?n=3", "/admin/suppliers", "/admin/suppliers/invoices", "/admin/payrolls", "/admin/settings/store-config", "/admin/cashflow", "/admin/notices", "/admin/accounts-payable", "/admin/triage-inbox"])
  assert.equal(phoneTarget(l), null, l);
console.log("phonePages ok");
