import { useState } from "react";
import { HeaderBar, goBack } from "@/components/AppHeader";
import { BottomNav, isManagerial, portalRole, tabUrl } from "@/components/BottomNav";
import { useIsMobile } from "@/hooks/use-mobile";
import { NotifyBell } from "@/components/NotifyBell";
import { useQuery } from "@tanstack/react-query";
import { Link, useLocation } from "wouter";
import { 
  Boxes,
  Monitor,
  Store, 
  Users, 
  UserCheck, 
  LayoutDashboard,
  Calendar,
  Clock,
  DollarSign,
  Wallet,
  Truck,
  FileText,
  ArrowLeftRight,
  ClipboardCheck,
  History,
  CreditCard,
  Megaphone,
  BrainCircuit,
  ShieldCheck,
  ChevronDown,
  ChevronRight,
  Inbox,
  Smartphone,
  Package,
  Settings,
  Building2,
  Repeat,
  Bell,
  MessageSquareText,
  SlidersHorizontal,
  LogOut,
  ShoppingCart,
} from "lucide-react";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarMenuSub,
  SidebarMenuSubButton,
  SidebarMenuSubItem,
  SidebarProvider,
  SidebarTrigger,
} from "@/components/ui/sidebar";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useAdminRole, type AdminRole } from "@/contexts/AdminRoleContext";
import { useAuth } from "@/contexts/AuthContext";

// ─── Nav item definitions ────────────────────────────────────────────────────

const dashboardNavItem = [
  { title: "Dashboard", url: "/admin", icon: LayoutDashboard },
];

const financeNavItems = [
  { title: "Accounts Payable", url: "/admin/accounts-payable",     icon: CreditCard },
  { title: "Cash Flow",        url: "/admin/finance",              icon: ArrowLeftRight },
  { title: "Cash & Close",     url: "/admin/cash",                 icon: Wallet },
  { title: "Suppliers",        url: "/admin/suppliers",            icon: Truck },
  { title: "Products",         url: "/admin/products",             icon: Boxes },
  { title: "Invoices",         url: "/admin/suppliers/invoices",   icon: FileText },
];

const operationsNavItems = [
  { title: "Rosters",           url: "/admin/rosters",   icon: Calendar },
  { title: "Pending Approvals", url: "/admin/approvals", icon: ClipboardCheck },
  { title: "Attendance History",url: "/admin/timesheets",icon: History },
  { title: "Payroll",           url: "/admin/payrolls",  icon: DollarSign },
  { title: "Storage",           url: "/admin/storage",   icon: Package },
  { title: "Ordering",          url: "/admin/ordering",  icon: ShoppingCart },
];

const hiringNavItems = [
  { title: "Employees",  url: "/admin/employees",    icon: UserCheck },
  { title: "Candidates", url: "/admin/candidates",   icon: Users },
  { title: "Stores",     url: "/admin/stores",       icon: Store },
];

const commsNavItems = [
  { title: "Notices", url: "/admin/notices", icon: Megaphone },
];

// Hidden in favour of the whitelist-only pipeline (see Rejected tab in
// Accounts Payable). Routes below remain registered in App.tsx so old
// bookmarks still work, but menu entries are removed from the sidebar.
const executiveNavItems: Array<{ title: string; url: string; icon: any }> = [];

const settingsNavItems = [
  { title: "Access Control", url: "/admin/settings/access-control", icon: ShieldCheck },
  { title: "Shift Presets",  url: "/admin/settings/shift-presets",  icon: Clock },
  { title: "Store Settings", url: "/admin/settings/store-config",   icon: Building2 },
  { title: "Automations",    url: "/admin/automations",             icon: Repeat },
  { title: "Notifications",  url: "/admin/settings/notifications",  icon: Bell },
  { title: "Welcome text",   url: "/admin/settings/welcome-text",   icon: MessageSquareText },
  { title: "Employee fields", url: "/admin/settings/employee-fields", icon: SlidersHorizontal },
];

const ROLE_LABELS: Record<AdminRole, string> = {
  ADMIN:   "Global Admin",
  MANAGER: "Manager",
  STAFF:   "Staff",
};

// ─── Sidebar component ───────────────────────────────────────────────────────

function AdminSidebar() {
  const [location] = useLocation();
  const { currentRole, setCurrentRole, hasAccess } = useAdminRole();
  const isSettingsActive = location.startsWith("/admin/settings") || location === "/admin/automations";
  const [settingsOpen, setSettingsOpen] = useState(isSettingsActive);

  const isActive = (url: string) => {
    if (url === "/admin") return location === url;
    return location === url || location.startsWith(url + "/");
  };

  function renderGroup(label: string, items: { title: string; url: string; icon: React.ElementType }[]) {
    const visible = items.filter((item) => hasAccess(item.url));
    if (visible.length === 0) return null;
    return (
      <SidebarGroup>
        {label && <SidebarGroupLabel>{label}</SidebarGroupLabel>}
        <SidebarGroupContent>
          <SidebarMenu>
            {visible.map((item) => (
              <SidebarMenuItem key={item.title}>
                <SidebarMenuButton
                  asChild
                  isActive={isActive(item.url)}
                  tooltip={item.title}
                >
                  <Link href={item.url} data-testid={`link-admin-${item.title.toLowerCase().replace(/\s+/g, "-")}`}>
                    <item.icon className="w-4 h-4" />
                    <span>{item.title}</span>
                  </Link>
                </SidebarMenuButton>
              </SidebarMenuItem>
            ))}
          </SidebarMenu>
        </SidebarGroupContent>
      </SidebarGroup>
    );
  }

  return (
    <Sidebar collapsible="icon">
      <SidebarHeader className="p-4 border-b border-sidebar-border">
        <div className="flex items-center gap-3">
          <div className="w-8 h-8 rounded-md bg-primary flex items-center justify-center shrink-0">
            <Store className="w-4 h-4 text-primary-foreground" />
          </div>
          <div className="flex flex-col min-w-0 group-data-[collapsible=icon]:hidden">
            <span className="text-sm font-semibold truncate">Staff Manager</span>
            <span className="text-xs text-muted-foreground truncate">Admin Portal</span>
          </div>
        </div>

        {/* Role switcher */}
        <div className="mt-3 group-data-[collapsible=icon]:hidden">
          <Select value={currentRole} onValueChange={(v) => setCurrentRole(v as AdminRole)}>
            <SelectTrigger
              className="h-8 text-xs"
              data-testid="select-admin-role"
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="ADMIN" data-testid="role-option-admin">
                <span className="text-blue-700 dark:text-blue-400 font-medium">Global Admin</span>
              </SelectItem>
              <SelectItem value="MANAGER" data-testid="role-option-manager">
                <span className="text-purple-700 dark:text-purple-400 font-medium">Manager</span>
              </SelectItem>
              <SelectItem value="STAFF" data-testid="role-option-staff">
                <span className="text-green-700 dark:text-green-400 font-medium">Staff</span>
              </SelectItem>
            </SelectContent>
          </Select>
        </div>
      </SidebarHeader>

      <SidebarContent>
        {renderGroup("", dashboardNavItem)}
        {renderGroup("Finance", financeNavItems)}
        {renderGroup("Operations", operationsNavItems)}
        {renderGroup("Hiring", hiringNavItems)}
        {renderGroup("Communications", commsNavItems)}
        {renderGroup("Executive", executiveNavItems)}
        {/* Settings — collapsible with sub-menu items (ADMIN only) */}
        {currentRole === "ADMIN" && (
          <SidebarGroup>
            <SidebarGroupLabel>System</SidebarGroupLabel>
            <SidebarGroupContent>
              <SidebarMenu>
                <Collapsible open={settingsOpen} onOpenChange={setSettingsOpen} className="group/collapsible">
                  <SidebarMenuItem>
                    <CollapsibleTrigger asChild>
                      <SidebarMenuButton
                        isActive={isSettingsActive}
                        tooltip="Settings"
                        data-testid="link-admin-settings"
                      >
                        <Settings className="w-4 h-4" />
                        <span>Settings</span>
                        <ChevronRight className="ml-auto w-4 h-4 transition-transform duration-200 group-data-[state=open]/collapsible:rotate-90" />
                      </SidebarMenuButton>
                    </CollapsibleTrigger>
                    <CollapsibleContent>
                      <SidebarMenuSub>
                        {settingsNavItems.map((item) => (
                          <SidebarMenuSubItem key={item.title}>
                            <SidebarMenuSubButton
                              asChild
                              isActive={isActive(item.url)}
                            >
                              <Link href={item.url} data-testid={`link-admin-${item.title.toLowerCase().replace(/\s+/g, "-")}`}>
                                <item.icon className="w-3.5 h-3.5" />
                                <span>{item.title}</span>
                              </Link>
                            </SidebarMenuSubButton>
                          </SidebarMenuSubItem>
                        ))}
                      </SidebarMenuSub>
                    </CollapsibleContent>
                  </SidebarMenuItem>
                </Collapsible>
              </SidebarMenu>
            </SidebarGroupContent>
          </SidebarGroup>
        )}
      </SidebarContent>

      <SidebarFooter className="border-t border-sidebar-border p-2">
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton
              asChild
              tooltip="Employee Portal"
            >
              <Link
                href="/m/portal"
                data-testid="link-admin-employee-portal"
              >
                <Smartphone className="w-4 h-4" />
                <span>Employee Portal</span>
              </Link>
            </SidebarMenuButton>
          </SidebarMenuItem>
          <UserFooter />
        </SidebarMenu>
      </SidebarFooter>
    </Sidebar>
  );
}

// Server boot timestamp formatted as YYYYMMDDHHMMSS in Sydney time —
// surfaced in the admin sidebar so it's obvious which deploy is live.
function formatBuildNumber(iso: string | undefined | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  // en-CA gives ISO-style date, en-GB gives 24h time — combined we get
  // a Sydney-anchored timestamp without needing a tz library.
  const date = d.toLocaleDateString("en-CA", { timeZone: "Australia/Sydney" });
  const time = d.toLocaleTimeString("en-GB", {
    timeZone: "Australia/Sydney",
    hour12: false,
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
  return `${date.replace(/-/g, "")}${time.replace(/:/g, "")}`;
}

function UserFooter() {
  const { user, logout } = useAuth();
  const [, navigate] = useLocation();
  // Refetch on every mount + every minute so a fresh deploy (= new server
  // boot time = new build number) shows up without forcing a hard refresh.
  const { data: buildInfo } = useQuery<{ bootAt: string }>({
    queryKey: ["/api/build-info"],
    staleTime: 0,
    refetchOnMount: "always",
    refetchInterval: 60_000,
  });
  if (!user) return null;
  const name = user.firstName ?? user.email ?? "Account";
  const buildNumber = formatBuildNumber(buildInfo?.bootAt);
  return (
    <>
      <SidebarMenuItem>
        <div className="px-2 py-1 text-xs text-sidebar-foreground/60 truncate" title={buildNumber ? `Build ${buildNumber} (Sydney)` : ""}>
          <div className="font-medium text-sidebar-foreground">{name}</div>
          <div className="truncate font-mono tabular-nums" data-testid="text-build-number">{buildNumber || "—"}</div>
        </div>
      </SidebarMenuItem>
      <SidebarMenuItem>
        <SidebarMenuButton
          onClick={async () => {
            await logout();
            navigate("/admin/login", { replace: true });
          }}
          tooltip="Sign out"
          data-testid="button-logout"
        >
          <LogOut className="w-4 h-4" />
          <span>Sign out</span>
        </SidebarMenuButton>
      </SidebarMenuItem>
    </>
  );
}

// ─── Layout ──────────────────────────────────────────────────────────────────

interface AdminLayoutProps {
  children: React.ReactNode;
  title?: string;
}

/**
 * A phone's frame for an admin page: the one bar on top, the page, the bottom navigation — no side menu.
 * Back never leaves the phone app: with nothing behind this page it goes to the Manage tab, not the computer's dashboard.
 */
export function PhoneAdmin({ title, children }: AdminLayoutProps) {
  const { currentRole } = useAdminRole();
  const role = portalRole();
  return (
    <div className="flex h-[100dvh] w-full flex-col overflow-x-hidden bg-white">
      <HeaderBar title={title ?? "Crew"} onBack={() => goBack(tabUrl("manage"))}>
        <main className="flex-1 overflow-y-auto overflow-x-hidden bg-muted/30">
          <div className="mx-auto w-full min-w-0 max-w-7xl p-3 sm:p-6">{children}</div>
        </main>
        <BottomNav active="manage" manage={role ? isManagerial(role) : currentRole !== "STAFF"} />
      </HeaderBar>
    </div>
  );
}

/** A phone opened a page that has no phone layout (an old link, a notification): say so, keep the navigation. */
export function ComputerOnly({ path }: { path: string }) {
  const name = [...dashboardNavItem, ...financeNavItems, ...operationsNavItems, ...hiringNavItems, ...commsNavItems, ...settingsNavItems].find(x => x.url === path)?.title;
  return (
    <PhoneAdmin title={name}>
      <div className="flex flex-col items-center px-6 pt-16 text-center text-[#222222]" data-testid="page-computer-only">
        <span className="flex h-16 w-16 items-center justify-center rounded-full bg-[#f2f2f2]"><Monitor className="h-7 w-7" strokeWidth={1.6} /></span>
        <p className="mt-5 text-[20px] font-bold tracking-tight">This page is for a computer</p>
        <p className="mt-2 text-[15px] leading-snug text-[#6a6a6a]">{name ? `${name} has no phone screen yet.` : "It has no phone screen yet."} Open Crew on a computer to use it.</p>
      </div>
    </PhoneAdmin>
  );
}

export function AdminLayout({ children, title }: AdminLayoutProps) {
  const { currentRole } = useAdminRole();
  const phone = useIsMobile() || window.innerWidth < 768; // known on the first paint, so the page under the bar is not mounted twice
  if (phone) return <PhoneAdmin title={title}>{children}</PhoneAdmin>;

  const style = {
    "--sidebar-width": "16rem",
    "--sidebar-width-icon": "3rem",
  };

  const roleColor =
    currentRole === "ADMIN" ? "text-blue-600 dark:text-blue-400"
    : currentRole === "MANAGER" ? "text-purple-600 dark:text-purple-400"
    : "text-green-600 dark:text-green-400";

  // Vertical scroll only — `overflow-x-hidden` enforces the "no sideways scrolling" rule even if a page has a too-wide child.
  // The inner wrapper is `min-w-0 w-full` so flex/grid descendants don't push past the viewport.
  const main = (
    <main className="flex-1 overflow-y-auto overflow-x-hidden bg-muted/30">
      <div className="p-3 sm:p-6 max-w-7xl mx-auto w-full min-w-0">
        {children}
      </div>
    </main>
  );
  return (
    <SidebarProvider style={style as React.CSSProperties}>
      {/* `overflow-x-hidden` on the outer flex prevents the whole viewport from
          scrolling sideways when a child page accidentally renders something
          wider than the screen on mobile. */}
      <div className="flex h-screen w-full overflow-x-hidden">
        <AdminSidebar />
        <div className="flex flex-col flex-1 min-w-0 max-w-full">
          <header className="h-14 flex items-center gap-4 px-4 border-b bg-white sticky top-0 z-40">
            <SidebarTrigger data-testid="button-sidebar-toggle" />
            {title && (
              <h1
                className="text-lg font-semibold flex-1 min-w-0 truncate"
                data-testid="text-page-title"
              >
                {title}
              </h1>
            )}
            {!title && <span className="flex-1" />}
            <span className={`shrink-0 text-xs font-medium px-2 py-0.5 rounded-full border ${roleColor} border-current/30 bg-current/5`}>
              {ROLE_LABELS[currentRole]}
            </span>
            <NotifyBell />
          </header>
          {main}
        </div>
      </div>
    </SidebarProvider>
  );
}
