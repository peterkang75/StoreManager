import { notYet } from "./stub.mjs";
export default {
  hosts: ["ehs.store.unleashedsoftware.com"],
  home: "https://ehs.store.unleashedsoftware.com/orderHistory",
  loginUrl: "https://ehs.store.unleashedsoftware.com/login",
  async loggedIn(page) {
    await page.waitForLoadState("networkidle").catch(() => {}); // Angular app: wait for it to settle
    return !/\/login/i.test(page.url()) && !(await page.locator('input[type="password"]').first().isVisible().catch(() => false));
  },
  ...notYet("Escalate (Unleashed)"),
};
