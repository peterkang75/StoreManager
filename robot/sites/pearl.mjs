import { notYet } from "./stub.mjs";
export default {
  hosts: ["orders.pearlseafoods.au"],
  home: "https://orders.pearlseafoods.au/Main/OrderHistory",
  loginUrl: "https://orders.pearlseafoods.au/Account/Login",
  async loggedIn(page) { return !/\/Account\/Login/i.test(page.url()) && !(await page.locator('input[type="password"]').first().isVisible().catch(() => false)); },
  ...notYet("Pearl"),
};
