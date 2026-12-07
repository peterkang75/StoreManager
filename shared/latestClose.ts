// daily_closings has no uniqueness on (store, date): a close sent twice leaves both rows, and adding them counts the day twice.
// One close per store and day = the row created last (the same rule the server's notifications and daily_sales already use).
// Nothing is deleted; the older rows just are not counted or listed. `sent` says how many rows the day has.
export function latestPerDay<T extends { storeId: string; date: string; createdAt: Date | string }>(rows: T[]): (T & { sent: number })[] {
  const by = new Map<string, T & { sent: number }>();
  for (const r of rows) {
    const k = `${r.storeId}|${r.date}`, had = by.get(k);
    const newer = !had || new Date(r.createdAt).getTime() >= new Date(had.createdAt).getTime();
    by.set(k, { ...(newer ? r : had!), sent: (had?.sent ?? 0) + 1 });
  }
  return Array.from(by.values());
}
