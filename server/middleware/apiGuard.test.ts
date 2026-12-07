// Run: npm test   (node's own test runner through tsx)
// A protected route must answer 401 without a login however the path is written; public routes keep answering.
import { test } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import type { AddressInfo } from "net";
import http from "http";
import { apiGuard, fileAccess, managerOnlyApi } from "./apiGuard";

const app = express();
app.use(apiGuard((_req, res) => { res.status(401).json({ error: "AUTH_REQUIRED" }); })); // stands in for requireAuth with no session
app.get("/api/payrolls", (_req, res) => { res.json({ secret: true }); });
app.get("/api/stores/:id", (_req, res) => { res.json({ secret: true }); });
app.get("/api/portal/stores", (_req, res) => { res.json([]); });
app.post("/api/webhooks/inbound", (_req, res) => { res.json({ ok: true }); });
app.get("/api/onboarding/:token", (req, res) => { res.json({ token: req.params.token }); });
app.get("/api/robot/next", (_req, res) => { res.json({}); });
app.get("/health", (_req, res) => { res.send("ok"); });
app.use((_req, res) => { res.status(404).send("not found"); });

// raw request: fetch() would tidy the path before sending it
function status(server: http.Server, path: string, method = "GET"): Promise<number> {
  return new Promise((resolve, reject) => {
    const req = http.request({ port: (server.address() as AddressInfo).port, path, method }, res => { res.resume(); resolve(res.statusCode ?? 0); });
    req.on("error", reject); req.end();
  });
}

test("the login check does not depend on how the path is written", async t => {
  const server = app.listen(0);
  t.after(() => server.close());

  for (const p of ["/api/payrolls", "/API/payrolls", "/Api/Payrolls", "/aPi/payrolls/", "/API/payrolls?x=1", "/api/STORES/1", "/API/stores/1/"])
    assert.equal(await status(server, p), 401, `${p} must need a login`);

  // written so the router may not match at all: then 404 is fine, the handler's 200 never is
  for (const p of ["/api//payrolls", "//api/payrolls", "/%61pi/payrolls", "/%41PI/payrolls", "/api%2Fpayrolls", "/api/%70ayrolls", "/%2561pi/payrolls", "/api\\payrolls", "/API//stores//1", "/api/portal/../payrolls", "/API/portal/%2e%2e/payrolls"])
    assert.notEqual(await status(server, p), 200, `${p} must not reach a handler without a login`);

  // public on purpose, in any letter case the router accepts
  assert.equal(await status(server, "/api/portal/stores"), 200);
  assert.equal(await status(server, "/API/Portal/stores"), 200);
  assert.equal(await status(server, "/api/webhooks/inbound", "POST"), 200);
  assert.equal(await status(server, "/api/onboarding/AbC%20123"), 200);
  assert.equal(await status(server, "/api/robot/next"), 200);
  assert.equal(await status(server, "/health"), 200);
});

test("candidate data is for the owner and managers, however the path is written", () => {
  for (const p of ["/api/candidates", "/api/candidates/", "/api/candidates/abc", "/api/candidates/abc/hire", "/api/candidates/abc/send-form-sms", "/API/Candidates/abc",
    "/api/hiring/candidates", "/api/hiring/candidates/abc/form", "/api/hiring/welcome/s1", "/api//hiring/candidates", "/api/%63andidates", "/api/employees/e1/interview", "/api/Employees/e1/interview/"])
    assert.equal(managerOnlyApi(p), true, p);
  // the joining form's link, other staff routes, and names that merely look alike are not touched
  for (const p of ["/api/onboarding/tok", "/api/employees", "/api/employees/e1", "/api/employees/e1/store-assignments", "/api/payrolls/back-pay-candidates", "/api/ordering/s1/orders/o1/candidates", "/api/candidatesx", "/api/hiringx"])
    assert.equal(managerOnlyApi(p), false, p);
});

test("a passport does not open for whoever has its address", () => {
  const passport = { kind: "personal", owner: "e1" } as const;
  assert.equal(fileAccess(passport, null), 401);                                  // the address alone
  assert.equal(fileAccess(passport, { id: "e2", role: "STAFF" }), 403);           // someone else's
  assert.equal(fileAccess(passport, { id: "e2", role: "EMPLOYEE" }), 403);
  assert.equal(fileAccess(passport, { id: "e1", role: "EMPLOYEE" }), 200);        // their own
  assert.equal(fileAccess(passport, { id: "m", role: "MANAGER" }), 200);
  assert.equal(fileAccess(passport, { id: "o", role: "ADMIN" }), 200);
  assert.equal(fileAccess({ kind: "personal", owner: null }, { id: "e1", role: "STAFF" }), 403);
  // a selfie is the avatar other staff see; a file recorded nowhere may be a photo not saved yet: signed in, any role
  for (const kind of ["selfie", "unknown"] as const) {
    assert.equal(fileAccess({ kind }, null), 401);
    assert.equal(fileAccess({ kind }, { id: "e2", role: "EMPLOYEE" }), 200);
  }
  // a product photo stays open, as before
  assert.equal(fileAccess({ kind: "open" }, null), 200);
});
