import assert from "node:assert/strict";
import { robotSite, ROBOT_READY } from "./orderRobot";
assert.equal(robotSite("https://orders.pearlseafoods.au"), null); // not ready yet → no robot
for (const s of ["nippon", "unleashed", "pearl"]) ROBOT_READY.add(s);
assert.equal(robotSite("https://www.nipponfoodsupplies.com.au/login"), "nippon");
assert.equal(robotSite("ehs.store.unleashedsoftware.com"), "unleashed");
assert.equal(robotSite("https://orders.pearlseafoods.au/Main/DefaultPantry"), "pearl");
assert.equal(robotSite("https://escalatehospitality.com.au"), null);
assert.equal(robotSite(""), null);
assert.equal(robotSite("not a url %%"), null);

// order check screen flags
import { muchMore, cheaperMate } from "./orderQty";
assert.equal(muchMore(6, 3), true);
assert.equal(muchMore(2, 1), false); // one more is not "much more"
assert.equal(muchMore(5, 3), false);
assert.equal(muchMore(9, null), false);
const kg = (productId: string, price: number | null, qty: number, groupName: string | null = "g", unit = "kg") => ({ productId, groupName, price, pack: { qty, unit } });
assert.equal(cheaperMate(kg("a", 10, 1), [kg("a", 10, 1), kg("b", 18, 2), kg("c", 9.8, 1)])?.productId, "b"); // $9/kg beats $10/kg; 2% cheaper is ignored
assert.equal(cheaperMate(kg("a", 10, 1), [kg("b", 1, 1, "other"), kg("c", 1, 1, "g", "L"), kg("d", null, 1)]), null);
assert.equal(cheaperMate(kg("a", 10, 1, null), [kg("b", 1, 1, null)]), null); // no group, nothing to compare
// staff get the robot on a site that can order by itself only once the owner's auto-order switch is on
{
  const { robotSiteFor } = await import("./orderRobot");
  ROBOT_READY.clear(); // (the lines above marked every site ready)
  assert.equal(robotSiteFor("https://orders.pearlseafoods.au/Main/Cart", false), null);
  assert.equal(robotSiteFor("https://orders.pearlseafoods.au/Main/Cart", true), "pearl");
  assert.equal(robotSiteFor("https://www.nipponfoodsupplies.com.au", true), null); // no order-button script there yet
}
console.log("orderRobot ok");
