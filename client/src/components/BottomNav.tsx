// The phone's bottom navigation (owner, 2026-12-07: "하단 네비게이션은 언제나 떠있어서 다른페이지로 이동 가능해야해").
// One bar for the staff portal, the admin pages that have a phone layout and the standalone phone pages:
// the same tabs for the same role everywhere, solid, above the home indicator. Sheets, dialogs and the keyboard may cover it.
import { useEffect } from "react";
import { useLocation } from "wouter";
import { CalendarDays, ClipboardList, Home, LayoutGrid, Settings } from "lucide-react";

export type NavTab = "home" | "schedule" | "order" | "manage" | "settings";
const NAV_ITEMS: { tab: NavTab; label: string; Icon: typeof Home }[] = [
  { tab: "home",     label: "Home",     Icon: Home },
  { tab: "schedule", label: "Schedule", Icon: CalendarDays },
  { tab: "order",    label: "Order",    Icon: ClipboardList },
  { tab: "manage",   label: "Manage",   Icon: LayoutGrid }, // owner and managers only
  { tab: "settings", label: "Settings", Icon: Settings },
];
export const isManagerial = (role?: string | null) => ["ADMIN", "OWNER", "MANAGER"].includes((role ?? "").toUpperCase());
export const tabUrl = (tab: string) => (tab === "home" ? "/m/portal" : `/m/portal?dest=${tab}`);

/** The role of the person signed in to the staff portal on this phone (null = nobody). */
export function portalRole(): string | null {
  try {
    // current key (set by EmployeePortal), then the keys of older clients
    for (const raw of [localStorage.getItem("ep_session_v5"), sessionStorage.getItem("ep_session_v4"), localStorage.getItem("mobile_session")]) {
      const role = raw && JSON.parse(raw)?.role;
      if (role) return String(role).toUpperCase();
    }
  } catch {}
  return null;
}

// a bar fixed to the bottom of a page (Send daily close, Save) sits above the navigation: it reads this height (0 when there is no navigation)
const HEIGHT = "calc(4rem + 1px + env(safe-area-inset-bottom))";

/** `active`: the tab the page belongs to. `onChange`: the staff portal switches its own tab; elsewhere a tab opens the portal there. */
export function BottomNav({ active, manage, onChange }: { active: string | null; manage: boolean; onChange?: (t: NavTab) => void }) {
  const [, navigate] = useLocation();
  useEffect(() => {
    document.documentElement.style.setProperty("--bottom-nav", HEIGHT);
    return () => { document.documentElement.style.removeProperty("--bottom-nav"); };
  }, []);
  return (
    <nav className="sticky bottom-0 z-40 w-full shrink-0" data-testid="bottom-nav"
      style={{ background: "#ffffff", borderTop: "1px solid #c1c1c1", paddingBottom: "env(safe-area-inset-bottom)", fontFamily: "'Airbnb Cereal VF', Circular, -apple-system, system-ui, sans-serif" }}>
      <div className="flex h-16 items-stretch">
        {NAV_ITEMS.filter(n => manage || n.tab !== "manage").map(({ tab, label, Icon }) => {
          const isActive = active === tab;
          return (
            <button key={tab} type="button" data-testid={`nav-tab-${tab}`} aria-current={isActive ? "page" : undefined}
              className="flex flex-1 flex-col items-center justify-center gap-1 transition-colors"
              onClick={() => (onChange ? onChange(tab) : navigate(tabUrl(tab)))}>
              <Icon style={{ width: 24, height: 24, color: isActive ? "#222222" : "#6a6a6a", transition: "color 160ms" }} strokeWidth={isActive ? 2.5 : 1.8} />
              <span style={{ fontSize: 11, fontWeight: isActive ? 600 : 500, letterSpacing: "0.02em", color: isActive ? "#222222" : "#6a6a6a", transition: "color 160ms" }}>{label}</span>
            </button>
          );
        })}
      </div>
    </nav>
  );
}
