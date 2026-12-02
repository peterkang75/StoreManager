// shortcut: placeholder until the real script is written from the logged-in pages — every call fails, so the order goes to a person.
export const notYet = name => ({
  async ensureLogin() { throw new Error(`No robot script for ${name} yet`); },
  async readCart() { throw new Error(`No robot script for ${name} yet`); },
  async addItem() { throw new Error(`No robot script for ${name} yet`); },
});
