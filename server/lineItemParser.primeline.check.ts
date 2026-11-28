// npx tsx server/lineItemParser.primeline.check.ts — both Primeline layouts as production's poppler reads them
import assert from "node:assert";
import { parseInvoiceLines } from "./lineItemParser";

const xero = ["Tax Invoice", "Invoice number", "INV-0117", "View online", "Description Quantity Price Amount",
  "Eatem BF 3.44 10.70 36.81", "View online", "Bank Transfer Details:", "Subtotal 36.81", "Total GST 0.00", "Total 36.81", "Amount due $36.81"].join("\n");
const a = parseInvoiceLines(xero);
assert.ok(a.ok, JSON.stringify(a));
if (a.ok) {
  assert.equal(a.result.family, "primeline-xero");
  assert.deepEqual(a.result.lines.map(l => [l.description, l.qty, l.unit, l.unitPrice, l.lineTotal]), [["Eatem BF", 3.44, "KG", 10.7, 36.81]]);
  assert.equal(a.result.docTotal, 36.81);
}

const tcpdf = ["TAX INVOICE", "INV-20261114-0005", "Item Description Qty Price GST Total", "Sushime DF 2.57 $9.00 $0.00 $23.13",
  "Subtotal: $23.13", "GST: $0.00", "Total: $23.13", "Balance Due: $23.13"].join("\n");
const b = parseInvoiceLines(tcpdf);
assert.ok(b.ok, JSON.stringify(b));
if (b.ok) {
  assert.equal(b.result.family, "primeline-tcpdf");
  assert.deepEqual(b.result.lines.map(l => [l.description, l.qty, l.unit, l.lineTotal, l.gstAmount]), [["Sushime DF", 2.57, "KG", 23.13, 0]]);
  assert.equal(b.result.docTotal, 23.13);
}
console.log("primeline ok");
