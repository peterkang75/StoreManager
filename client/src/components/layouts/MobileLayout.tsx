import { HeaderBar, canGoBack, goBack } from "@/components/AppHeader";
import { BottomNav, isManagerial, portalRole, type NavTab } from "@/components/BottomNav";

const A = {
  font: "'Airbnb Cereal VF', Circular, -apple-system, system-ui, 'Helvetica Neue', sans-serif",
};

interface MobileLayoutProps {
  children: React.ReactNode;
  title?: string;
  backUrl?: string;
  showHeader?: boolean;
  /** the bottom navigation tab this page belongs to */
  tab?: NavTab;
}

export function MobileLayout({
  children,
  title,
  backUrl,
  showHeader = true,
  tab = "home",
}: MobileLayoutProps) {
  const role = portalRole();
  const signedIn = !!(localStorage.getItem("ep_portal_token_v1") || localStorage.getItem("admin_token_v1"));
  const body = <main style={{ flex: 1, padding: 16 }}>{children}</main>;
  return (
    <div style={{ minHeight: "100vh", background: "#ffffff", display: "flex", flexDirection: "column", fontFamily: A.font }}>
      {/* the one bar of the whole site (components/AppHeader.tsx). The bell only for someone signed in — the registration and interview pages are filled in by visitors. */}
      {showHeader ? (
        <HeaderBar sticky title={title ?? "Crew"} bell={signedIn} onBack={backUrl || canGoBack() ? () => goBack(backUrl ?? "/m/portal") : null}>
          {body}
        </HeaderBar>
      ) : body}
      {/* the same bottom navigation as the portal, for someone signed in to it (visitors filling in a form have none) */}
      {role && <BottomNav active={tab} manage={isManagerial(role)} />}
    </div>
  );
}
