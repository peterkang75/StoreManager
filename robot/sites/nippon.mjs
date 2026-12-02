import { notYet } from "./stub.mjs";
export default {
  hosts: ["nipponfoodsupplies.com.au"],
  home: "https://www.nipponfoodsupplies.com.au/account/order",
  loginUrl: "https://www.nipponfoodsupplies.com.au/login",
  // logged out: the account pages send you to /login
  async loggedIn(page) { return !/\/login/i.test(page.url()) && !(await page.locator('input[type="password"]').first().isVisible().catch(() => false)); },
  ...notYet("Nippon"),
};
