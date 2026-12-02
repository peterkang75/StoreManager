// Shared steps for supplier scripts.

/** Log in on a plain email + password form (the robot gets the login from Crew for this order only). */
export async function loginForm(page, getLogin) {
  const user = page.locator('input[type="email"], input[name*="email" i], input[name*="user" i], input[id*="email" i]').first();
  const pass = page.locator('input[type="password"]').first();
  const creds = await getLogin();
  if (!creds) throw Object.assign(new Error("Login needed and no login is saved in Crew for this supplier"), { final: true });
  await user.fill(creds.login);
  await pass.fill(creds.password);
  await Promise.all([page.waitForLoadState("load").catch(() => {}), pass.press("Enter")]);
  await page.waitForTimeout(2000);
  if (await page.locator('input[type="password"]').first().isVisible().catch(() => false))
    throw Object.assign(new Error("Login was refused — check the login saved in Crew"), { final: true });
}

/** Go to the site; log in with the saved login if it is not logged in; confirm it worked. */
export async function ensureLogin(site, page, getLogin) {
  await page.goto(site.home, { waitUntil: "load" });
  if (await site.loggedIn(page)) return;
  await page.goto(site.loginUrl, { waitUntil: "load" });
  if (await page.locator('input[type="password"]').first().isVisible().catch(() => false)) await loginForm(page, getLogin);
  await page.goto(site.home, { waitUntil: "load" });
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
  const unavailable = [];
  for (const l of job.lines) {
    const short = l.qty - (have.get(l.code.toUpperCase()) ?? 0);
    if (short <= 0) continue;
    log("add", l.code, short);
    const r = await site.addItem(page, { ...l, qty: short });
    if (r?.unavailable) unavailable.push(l);
  }
  return unavailable;
}
