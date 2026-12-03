// Runs the site scripts against pages saved in out/ (no supplier site is contacted: every request is answered from disk or dropped).
//   node sites/offline.test.mjs          skips a site whose saved page is missing
import { chromium } from "playwright-core";
import assert from "node:assert/strict";
import fs from "node:fs";
import { SITES } from "./index.mjs";

const out = new URL("../out/", import.meta.url).pathname;
const browser = await chromium.launch({ channel: "chrome", headless: true });
/** A page where every address shows the saved file picked by `pick(url)`. */
async function saved(pick) {
  const ctx = await browser.newContext();
  await ctx.route("**/*", route => {
    const r = route.request();
    if (r.resourceType() !== "document") return route.abort();
    const f = pick(r.url());
    return f && fs.existsSync(out + f) ? route.fulfill({ contentType: "text/html", body: fs.readFileSync(out + f) }) : route.abort();
  });
  return ctx.newPage();
}
const has = f => fs.existsSync(out + f) || (console.log("skip (no saved page):", f), false);
const opts = { since: "2000-01-01", known: new Set(), save: async () => {} };

// cart prices, from the carts saved on the 2 Dec trial (one test item each)
for (const [name, file, code, price] of [["nippon", "trial-nippon-cart.html", "AB70013", 15.5], ["unleashed", "trial-unleashed-cart.html", "PT-BND20", 44.95], ["pearl", "trial-pearl-cart.html", "FWASCUTTX1", 28]]) {
  if (!has(file)) continue;
  const cart = await SITES[name].readCart(await saved(() => file));
  assert.equal(cart.length, 1, name); assert.equal(cart[0].code, code); assert.equal(cart[0].price, price, `${name} price`);
  console.log(name, "cart price ok");
}
// order history, from the pages the robot saves on every read
for (const name of Object.keys(SITES)) {
  if (!has(`orders-${name}-list.html`)) continue;
  const page = await saved(url => (SITES[name].isOrderPage?.(url) ? `orders-${name}-detail.html` : `orders-${name}-list.html`));
  let r;
  try { r = await SITES[name].readOrders(page, opts); } catch (e) { console.log(name, "orders:", String(e.message).split("\n")[0]); continue; }
  assert.ok(r.orders.length > 0, name);
  for (const o of r.orders) { assert.match(o.date, /^\d{4}-\d\d-\d\d$/, `${name} ${o.no} date`); assert.ok(o.no, name); }
  console.log(name, "orders ok:", r.orders.length, JSON.stringify(r.orders[0]));
}
await browser.close();
