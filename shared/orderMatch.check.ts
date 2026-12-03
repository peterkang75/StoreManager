import assert from "node:assert/strict";
import { pickInvoice } from "./orderMatch";

const c = (id: string, gap: number, overlap: number, amount: number | null, hasItems = true) => ({ id, gap, overlap, amount, hasItems });
// 2026-12-03: a 3-line Yangzi test (~$90) against the day-before $800 / 18-line invoice → never paired, not even suggested (dated before the order)
assert.deepEqual(pickInvoice({ lines: 3, estimate: 90 }, [c("y", -1, 3, 800)]), { auto: null, suggest: null });
// the same invoice dated on the order day: all lines are on it but the amount is far off → suggested only
assert.deepEqual(pickInvoice({ lines: 3, estimate: 90 }, [c("y", 0, 3, 800)]), { auto: null, suggest: "y" });
// a normal next-day invoice for the same amount pairs
assert.deepEqual(pickInvoice({ lines: 5, estimate: 400 }, [c("a", 1, 5, 400)]), { auto: "a", suggest: null });
// one line short (-18%) still pairs; half the order missing does not
assert.equal(pickInvoice({ lines: 5, estimate: 400 }, [c("a", 1, 4, 328)]).auto, "a");
assert.deepEqual(pickInvoice({ lines: 5, estimate: 400 }, [c("a", 1, 3, 200)]), { auto: null, suggest: "a" });
// two deliveries with the same products: the amount decides, not the date
assert.equal(pickInvoice({ lines: 4, estimate: 300 }, [c("near", 0, 4, 520), c("right", 2, 4, 305)]).auto, "right");
// one shared product out of five is not "most of the order"
assert.deepEqual(pickInvoice({ lines: 5, estimate: 400 }, [c("a", 1, 1, 400)]), { auto: null, suggest: "a" });
// no expected total (no prices / weighed): the product rule alone
assert.equal(pickInvoice({ lines: 3, estimate: null }, [c("a", 1, 2, 999)]).auto, "a");
assert.equal(pickInvoice({ lines: 3, estimate: null }, [c("a", 1, 1, 999)]).auto, null);
// an unreadable invoice: sole candidate and the amount fits → pairs; amount unknown or off → suggested
assert.equal(pickInvoice({ lines: 3, estimate: 100 }, [c("u", 1, 0, 105, false)]).auto, "u");
assert.deepEqual(pickInvoice({ lines: 3, estimate: 100 }, [c("u", 1, 0, 300, false)]), { auto: null, suggest: "u" });
assert.deepEqual(pickInvoice({ lines: 3, estimate: null }, [c("u", 1, 0, 105, false)]), { auto: null, suggest: "u" });
assert.deepEqual(pickInvoice({ lines: 3, estimate: 100 }, [c("late", 8, 3, 100)]), { auto: null, suggest: null });
console.log("orderMatch ok");
