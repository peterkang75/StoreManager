// Shared: the cart must match the order exactly (code and quantity), or the robot reports a failure.
export function compareCart(want, got) {
  const norm = c => String(c).trim().toUpperCase();
  const have = new Map(got.map(g => [norm(g.code), Number(g.qty)]));
  const problems = [];
  for (const w of want) {
    const q = have.get(norm(w.code));
    if (q == null) problems.push(`${w.code} missing`);
    else if (q !== Number(w.qty)) problems.push(`${w.code} qty ${q} (wanted ${w.qty})`);
    have.delete(norm(w.code));
  }
  for (const [code] of have) problems.push(`${code} not ordered`);
  return problems;
}
