// Shared steps for supplier scripts.

/** goto that tolerates the site redirecting on its own (e.g. Pearl sends you on to its pantry page). */
export async function go(page, url) {
  let res = null;
  try { res = await page.goto(url, { waitUntil: "load" }); }
  catch (e) { if (!/interrupted by another navigation/i.test(String(e?.message))) throw e; await page.waitForLoadState("load").catch(() => {}); }
  await page.waitForLoadState("networkidle", { timeout: 15_000 }).catch(() => {});
  // a refusal page (403 etc.) is never "logged in"
  if (res && res.status() >= 400) throw new Error(`The supplier site answered ${res.status()} for ${new URL(url).pathname}`);
}

/** Debug pictures while trying a script (ROBOT_DEBUG=1): out/debug-<label>.png */
export async function dbg(page, label) {
  if (process.env.ROBOT_DEBUG !== "1") return;
  await page.screenshot({ path: new URL(`../out/debug-${label}.png`, import.meta.url).pathname, fullPage: true }).catch(() => {});
}

/** Type a number like a person (app-style sites ignore a pasted value), then leave the box. */
export async function typeQty(box, qty) {
  await box.click();
  await box.press(process.platform === "darwin" ? "Meta+A" : "Control+A");
  await box.press("Backspace");
  await box.pressSequentially(String(qty), { delay: 60 });
  await box.press("Tab");
}

/** Answer an "are you sure?" box if one is open: a visible button named Yes (else OK / Confirm). */
export async function confirmBox(page) {
  for (const name of [/^\s*yes\s*$/i, /^\s*(ok|confirm)\s*$/i]) {
    const all = page.getByRole("button", { name });
    for (let i = 0; i < (await all.count()); i++) {
      const b = all.nth(i);
      if (await b.isVisible().catch(() => false)) { await b.click().catch(() => {}); await page.waitForTimeout(1500); return; }
    }
  }
}

const passwordShown = page => page.locator('input[type="password"]').first().isVisible().catch(() => false);

/** Log in on a plain email + password form (the robot gets the login from Crew, never stored here). */
export async function loginForm(page, getLogin) {
  const user = page.locator('input[type="email"], input[name*="email" i], input[name*="user" i], input[id*="email" i]').first();
  const pass = page.locator('input[type="password"]').first();
  const creds = await getLogin();
  if (!creds) throw Object.assign(new Error("Login needed and no login is saved in Crew for this supplier"), { final: true });
  await user.fill(creds.login);
  await pass.fill(creds.password);
  const submit = page.locator('button[type="submit"], input[type="submit"]').first();
  if (await submit.isVisible().catch(() => false)) await submit.click(); else await pass.press("Enter");
  // wait for the site to answer: the password box goes away (or the address changes), up to 30 s
  for (let i = 0; i < 30 && (await passwordShown(page)); i++) await page.waitForTimeout(1000);
  await page.waitForLoadState("networkidle", { timeout: 15_000 }).catch(() => {});
  if (await passwordShown(page)) {
    const said = (await page.locator('[class*="error" i], [class*="alert" i], [role="alert"], .validation-summary-errors, .text-danger').allInnerTexts().catch(() => []))
      .map(t => t.trim()).filter(Boolean).join(" / ").slice(0, 200);
    throw Object.assign(new Error(`Login was refused${said ? `: "${said}"` : ""} — check the login saved in Crew`), { final: true });
  }
}

/** Go to the site; log in with the saved login if it is not logged in; confirm it worked. */
export async function ensureLogin(site, page, getLogin) {
  await go(page, site.home);
  if (await site.loggedIn(page)) return;
  await go(page, site.loginUrl);
  if (await passwordShown(page)) await loginForm(page, getLogin);
  await go(page, site.home);
  if (!(await site.loggedIn(page))) throw Object.assign(new Error("Could not log in — check the login saved in Crew"), { final: true });
}

/** Make the cart equal the order: only adds what is missing, so running it again never doubles anything. */
export async function syncCart(site, page, job, log) {
  const want = new Map(job.lines.map(l => [l.code.toUpperCase(), l]));
  const before = await site.readCart(page);
  const extra = before.filter(c => !want.has(c.code.toUpperCase()));
  if (extra.length) throw Object.assign(new Error(`The supplier cart already has other items (${extra.map(c => c.code).join(", ")}) — empty it first`), { final: true });
  const have = new Map(before.map(c => [c.code.toUpperCase(), Number(c.qty)]));
  const over = job.lines.filter(l => (have.get(l.code.toUpperCase()) ?? 0) > l.qty);
  if (over.length) throw Object.assign(new Error(`The cart has more than ordered: ${over.map(l => l.code).join(", ")}`), { final: true });
  const todo = job.lines.map(l => ({ ...l, qty: l.qty - (have.get(l.code.toUpperCase()) ?? 0) })).filter(l => l.qty > 0);
  const unavailable = [];
  if (site.addItems) { // one shot for every missing line (Nippon's paste box)
    if (todo.length) { log("add", todo.map(l => `${l.code}×${l.qty}`).join(" ")); unavailable.push(...((await site.addItems(page, todo)).unavailable ?? [])); }
  } else for (const l of todo) {
    log("add", l.code, l.qty);
    if ((await site.addItem(page, l))?.unavailable) unavailable.push(job.lines.find(x => x.code === l.code));
  }
  return unavailable;
}
