// Green Star Food — the web build of their app (uni-app, hash routes), same version as the phone app (2.610.2 on 3 Dec 2026).
// Owner's login rule (3 Dec 2026): password form only. NEVER "Send" (it texts a code to the account holder's phone), never "Register",
// no fallback to the code flow. The agreement box is ticked only when the site refuses to log in without it.
const BASE = "https://98260693.com";
const route = p => `${BASE}/#/pages/${p}`;
const stop = (m, more) => Object.assign(new Error(m), { final: true }, more);
const notYet = () => { throw stop("No robot script for Green Star yet (login only so far)"); };
const at = page => page.url().split("#/pages/")[1]?.split("?")[0] ?? "";
/** Open one screen of the app and let it settle (a hash change does not reload the page). */
async function open(page, p) {
  await page.setViewportSize({ width: 390, height: 844 }); // the wide layout shows a "Parameter error!" box
  await page.goto(route(p), { waitUntil: "load" }).catch(() => {});
  await page.waitForLoadState("networkidle", { timeout: 15_000 }).catch(() => {});
  await page.waitForTimeout(2500); // logged out, the app sends you on to its login screen a moment later
}
const toast = page => page.locator("uni-toast, uni-modal .uni-modal__bd").allInnerTexts().then(t => t.map(x => x.trim()).filter(Boolean).join(" / ").slice(0, 200)).catch(() => "");
/** Press Login and wait for the app's answer: "in", or what it said. */
async function pressLogin(page, button) {
  await button.click();
  for (let i = 0; i < 20; i++) {
    await page.waitForTimeout(1000);
    if (!at(page).startsWith("login/")) return { in: true };
    const said = await toast(page);
    if (said && !/loading|logging/i.test(said)) return { in: false, said };
  }
  return { in: false, said: "" };
}
export default {
  hosts: ["98260693.com"],
  home: route("home/index"),
  loginUrl: route("login/pwLogin"),
  cartUrl: route("cart/index"),
  async loggedIn(page) { return !at(page).startsWith("login/") && !!(await page.evaluate(() => localStorage.getItem("gsf-token")).catch(() => null)); }, // the app keeps its login under this name (seen 3 Dec 2026)
  /** { ticked } when a login was typed: whether the agreement box had to be ticked. */
  async ensureLogin(page, getLogin) {
    await open(page, "home/index");
    if (await this.loggedIn(page)) return {};
    // straight to the password screen ("Use password" leads here): it has no "Send" button at all
    await open(page, "login/pwLogin");
    const form = page.locator('uni-page[data-page="pages/login/pwLogin"]');
    const pass = form.locator('input[type="password"]'), phone = form.locator('input[type="text"]'), button = form.locator("uni-button.login-btn");
    if (at(page) !== "login/pwLogin" || (await pass.count()) !== 1 || (await phone.count()) !== 1 || (await button.count()) !== 1 || (await form.getByText("Send", { exact: true }).count()))
      throw stop(`Green Star: the password login form was not found (screen "${at(page)}") — nothing typed, no code requested`);
    const creds = await getLogin();
    if (creds?.locked) throw stop("Logins to this supplier are paused after two failed tries — check the login saved in Crew, then resume");
    if (!creds) throw stop("Login needed and no login is saved in Crew for this supplier");
    await phone.fill(creds.login);
    await pass.fill(creds.password);
    let r = await pressLogin(page, button), ticked = false;
    if (!r.in && /agree/i.test(r.said)) { // their own "Please read and agree to the agreement first!" — only then the box is ticked
      await form.locator(".dealBox uni-image.checked-image").click();
      ticked = true;
      r = await pressLogin(page, button);
    }
    await page.waitForLoadState("networkidle", { timeout: 15_000 }).catch(() => {});
    if (r.in) { await open(page, "home/index"); r.in = await this.loggedIn(page); }
    await getLogin.report?.(r.in);
    if (!r.in) throw stop(`Green Star login was refused${r.said ? `: "${r.said}"` : ""} — check the login saved in Crew`, { refused: true });
    if (ticked) console.log("greenstar: the agreement box had to be ticked to log in");
    return { ticked };
  },
  async readCart() { notYet(); },
  async addItem() { notYet(); },
  // shortcut: no order-history reader yet — this pass only keeps the logged-in screens (read-only) so the real script can be written from them
  async readOrders(page, { save }) {
    for (const [label, p] of [["home", "home/index"], ["category", "category/index"], ["cart", "cart/index"], ["list", "order/list"], ["account", "user/index"]]) { await open(page, p); await save(label); }
    throw new Error("Green Star: logged in ✓ — screens saved; the order-history reader is not written yet");
  },
};
