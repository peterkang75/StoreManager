import { ensureLogin } from "./common.mjs";
// shortcut: cart steps not written yet (written from the logged-in pages) — they fail, so the order goes to a person.
export const notYet = name => ({
  async ensureLogin(page, getLogin) { return ensureLogin(this, page, getLogin); },
  async readCart() { throw new Error(`This supplier's site (${name}) is not set up for ordering from Crew yet`); },
  async addItem() { throw new Error(`This supplier's site (${name}) is not set up for ordering from Crew yet`); },
});
