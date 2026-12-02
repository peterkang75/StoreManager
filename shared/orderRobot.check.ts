import assert from "node:assert/strict";
import { robotSite } from "./orderRobot";
assert.equal(robotSite("https://www.nipponfoodsupplies.com.au/login"), "nippon");
assert.equal(robotSite("ehs.store.unleashedsoftware.com"), "unleashed");
assert.equal(robotSite("https://orders.pearlseafoods.au/Main/DefaultPantry"), "pearl");
assert.equal(robotSite("https://escalatehospitality.com.au"), null);
assert.equal(robotSite(""), null);
assert.equal(robotSite("not a url %%"), null);
console.log("orderRobot ok");
