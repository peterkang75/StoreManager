import { LayoutDashboard } from "lucide-react";
import { HeaderBar, HEADER_ROUND, canGoBack, goBack } from "@/components/AppHeader";
import { Link } from "wouter";
import { useQuery } from "@tanstack/react-query";

const A = {
  font: "'Airbnb Cereal VF', Circular, -apple-system, system-ui, 'Helvetica Neue', sans-serif",
};

interface MobileLayoutProps {
  children: React.ReactNode;
  title?: string;
  backUrl?: string;
  showHeader?: boolean;
}

function loadPortalRole(): string | null {
  try {
    // Current key (set by EmployeePortal); fall back through legacy keys for
    // any unmigrated sessions still on older clients.
    const candidates = [
      localStorage.getItem("ep_session_v5"),
      sessionStorage.getItem("ep_session_v4"),
      localStorage.getItem("mobile_session"),
    ];
    for (const raw of candidates) {
      if (!raw) continue;
      const s = JSON.parse(raw);
      if (s?.role) return String(s.role).toUpperCase();
    }
  } catch {}
  return null;
}

export function MobileLayout({
  children,
  title,
  backUrl,
  showHeader = true,
}: MobileLayoutProps) {
  const role = loadPortalRole();

  const { data: permissions = [] } = useQuery<Array<{ role: string; route: string; allowed: boolean }>>({
    queryKey: ["/api/permissions"],
    enabled: role === "MANAGER",
    staleTime: 60_000,
  });

  const isAdmin =
    role === "OWNER" ||
    (role === "MANAGER" && permissions.some(p => p.role === "MANAGER" && p.allowed));

  const signedIn = !!(localStorage.getItem("ep_portal_token_v1") || localStorage.getItem("admin_token_v1"));
  const body = <main style={{ flex: 1, padding: 16 }}>{children}</main>;
  return (
    <div style={{ minHeight: "100vh", background: "#ffffff", display: "flex", flexDirection: "column", fontFamily: A.font }}>
      {/* the one bar of the whole site (components/AppHeader.tsx). The bell only for someone signed in — the registration and interview pages are filled in by visitors. */}
      {showHeader ? (
        <HeaderBar sticky title={title ?? "Crew"} bell={signedIn} onBack={backUrl || canGoBack() ? () => goBack(backUrl ?? "/m/portal") : null}
          actions={isAdmin ? <Link href="/admin"><button type="button" className={HEADER_ROUND} aria-label="Dashboard" title="Dashboard" data-testid="button-dashboard"><LayoutDashboard className="h-5 w-5" /></button></Link> : null}>
          {body}
        </HeaderBar>
      ) : body}
    </div>
  );
}
