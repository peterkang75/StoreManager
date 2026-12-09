// Page files fetched before they are asked for, so opening a page does not start with a download.
// Code only — no data, nothing kept beyond the browser's own file cache. Who may open a page is decided where it always was.
const PAGES: Record<string, () => Promise<unknown>> = {
  "/admin/approvals": () => import("@/pages/admin/TimesheetApprovals"),
  "/admin/rosters": () => import("@/pages/admin/Rosters"),
  "/admin/timesheets": () => import("@/pages/admin/Timesheets"),
  "/admin/employees": () => import("@/pages/admin/Employees"),
  "/admin/employees/": () => import("@/pages/admin/EmployeeDetail"), // one person, opened from the list
  "/admin/candidates": () => import("@/pages/admin/Candidates"),
  "/admin/cash": () => import("@/pages/admin/Cash"),
  "/admin/products": () => import("@/pages/admin/Products"),
  "/admin/settings/notifications": () => import("@/pages/admin/NotifySettings"),
  "/admin/settings/welcome-text": () => import("@/pages/admin/WelcomeText"),
  "/admin/settings/employee-fields": () => import("@/pages/admin/EmployeeFields"),
};

let quiet = 0; // downloads of ours under way: one that fails is simply skipped (the page fetches its file itself when opened)

/** Fetch the files of these pages a moment after the screen is up (2.5 s: its own files and first answers are in by then). Skipped on data saver and on a 2G line. */
export function ahead(urls: string[]) {
  const line = (navigator as any).connection;
  if (line?.saveData || /2g/.test(line?.effectiveType ?? "")) return;
  setTimeout(() => urls.flatMap(u => [PAGES[u], PAGES[u + "/"]]).forEach(load => { if (!load) return; quiet++; load().catch(() => {}).finally(() => { quiet--; }); }), 2500);
}

// A page file that no longer exists (a new version went out while this one was open): load the new version, once.
// A second failure within a minute is left to the "Try again" screen in App.tsx, so it can never loop.
window.addEventListener("vite:preloadError", e => {
  if (quiet) { e.preventDefault(); return; }
  const last = Number(sessionStorage.getItem("crew_reloaded") || 0);
  if (Date.now() - last < 60_000) return;
  sessionStorage.setItem("crew_reloaded", String(Date.now()));
  window.location.reload();
});

// An admin page opened by its address: its file is fetched together with the sign-in check, not after it.
const here = window.location.pathname.replace(/\/+$/, "");
(PAGES[here] ?? PAGES[Object.keys(PAGES).find(p => p.endsWith("/") && here.startsWith(p)) ?? ""])?.().catch(() => {});
