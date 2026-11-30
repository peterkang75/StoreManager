import assert from "node:assert/strict";
import { leaders } from "./polls";
assert.deepEqual(leaders({ a: 3, b: 5, c: 1 }), ["b"]);
assert.deepEqual(leaders({ a: 4, b: 4, c: 1 }), ["a", "b"]);
assert.deepEqual(leaders({ a: 0, b: 0 }), []);
console.log("polls ok");
