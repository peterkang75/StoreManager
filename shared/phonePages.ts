// Phones stay in the phone app (owner, 2026-12-07): on a phone only pages that have a phone layout can be opened.
// This is the one list. Everything under /admin that is not here is "for a computer" on a phone: its links are hidden
// and a direct visit shows a plain page saying so (client/src/components/layouts/AdminLayout.tsx).
// A phone = a screen narrower than 768 px (the same line useIsMobile draws); tablets and computers never read this.
// Role checks are not here and did not change — this only hides and redirects by screen size.
export const PHONE_ADMIN_PAGES = [
  "/admin/approvals",              // one page, two layouts
  "/admin/rosters",                // RosterPhone
  "/admin/timesheets",             // AttendancePhone
  "/admin/cash",
  "/admin/products",
  "/admin/settings/notifications",
  "/admin/settings/welcome-text",
  "/admin/settings/employee-fields",
  // older narrow layouts (a card list instead of the table, a fixed Save bar) — not the new phone design, but built for a phone
  "/admin/employees",              // also /admin/employees/:id
  "/admin/candidates",
];
// admin pages whose phone version lives in the staff portal
const MOVED: Record<string, string> = { "/admin/ordering": "/m/portal?dest=order" };

/** Where a link leads on a phone: the same page, the phone page that replaces it, or null = for a computer only. */
export function phoneTarget(link: string): string | null {
  const path = link.split(/[?#]/)[0].replace(/\/+$/, "") || "/";
  if (!path.startsWith("/admin") || path === "/admin/login") return link;
  if (MOVED[path]) return MOVED[path];
  return PHONE_ADMIN_PAGES.some(p => path === p || path.startsWith(p + "/")) ? link : null;
}
