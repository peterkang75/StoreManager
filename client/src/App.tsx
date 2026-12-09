import { Switch, Route, Redirect, useLocation } from "wouter";
import { Component, Suspense, lazy, type ComponentType, type ReactNode } from "react";
import { useIsMobile } from "@/hooks/use-mobile";
import { phoneTarget } from "@shared/phonePages";
import { ComputerOnly } from "@/components/layouts/AdminLayout";
import { queryClient } from "./lib/queryClient";
import { QueryClientProvider } from "@tanstack/react-query";
import { Toaster } from "@/components/ui/toaster";
import { TooltipProvider } from "@/components/ui/tooltip";
import { AdminRoleProvider, useAdminRole } from "@/contexts/AdminRoleContext";
import { AuthProvider } from "@/contexts/AuthContext";
import { RequireAuth } from "@/components/RequireAuth";

// Every page is its own file on the wire: the first screen downloads only itself, the rest arrive when opened.
const page = <K extends string>(load: () => Promise<Record<K, ComponentType<any>>>, name: K) => lazy(() => load().then(m => ({ default: m[name] })));
const NotFound = lazy(() => import("@/pages/not-found"));

const AdminLogin = page(() => import("@/pages/admin/Login"), "AdminLogin");
const AdminDashboard = page(() => import("@/pages/admin/Dashboard"), "AdminDashboard");
const ManagerDashboard = page(() => import("@/pages/admin/ManagerDashboard"), "ManagerDashboard");
const AdminStores = page(() => import("@/pages/admin/Stores"), "AdminStores");
const AdminCandidates = page(() => import("@/pages/admin/Candidates"), "AdminCandidates");
const AdminEmployees = page(() => import("@/pages/admin/Employees"), "AdminEmployees");
const AdminEmployeeDetail = page(() => import("@/pages/admin/EmployeeDetail"), "AdminEmployeeDetail");
const AdminRosters = page(() => import("@/pages/admin/Rosters"), "AdminRosters");
const AdminTimesheets = page(() => import("@/pages/admin/Timesheets"), "AdminTimesheets");
const AdminPayrolls = page(() => import("@/pages/admin/Payrolls"), "AdminPayrolls");
const AdminCash = page(() => import("@/pages/admin/Cash"), "AdminCash");
const AdminSuppliers = page(() => import("@/pages/admin/Suppliers"), "AdminSuppliers");
const AdminProducts = page(() => import("@/pages/admin/Products"), "AdminProducts");
const AdminOrdering = page(() => import("@/pages/admin/Ordering"), "AdminOrdering");
const AdminOrderWatch = page(() => import("@/pages/admin/OrderWatch"), "AdminOrderWatch");
const AdminSupplierInvoices = page(() => import("@/pages/admin/SupplierInvoices"), "AdminSupplierInvoices");
const AdminAccountsPayable = page(() => import("@/pages/admin/AccountsPayable"), "AdminAccountsPayable");
const AdminFinance = page(() => import("@/pages/admin/Finance"), "AdminFinance");
const AdminPaySlips = page(() => import("@/pages/admin/PaySlips"), "AdminPaySlips");
const AdminTimesheetApprovals = page(() => import("@/pages/admin/TimesheetApprovals"), "AdminTimesheetApprovals");
const AdminWeeklyPayroll = page(() => import("@/pages/admin/WeeklyPayroll"), "AdminWeeklyPayroll");
const AdminNotices = page(() => import("@/pages/admin/Notices"), "AdminNotices");
const AdminExecutiveDashboard = page(() => import("@/pages/admin/ExecutiveDashboard"), "AdminExecutiveDashboard");
const AdminAccessControl = page(() => import("@/pages/admin/AccessControl"), "AdminAccessControl");
const AdminTriageInbox = page(() => import("@/pages/admin/TriageInbox"), "AdminTriageInbox");
const AdminShiftPresets = page(() => import("@/pages/admin/ShiftPresets"), "AdminShiftPresets");
const AdminStoreConfig = page(() => import("@/pages/admin/StoreConfig"), "AdminStoreConfig");
const AdminAutomations = page(() => import("@/pages/admin/Automations"), "AdminAutomations");
const AdminNotifySettings = page(() => import("@/pages/admin/NotifySettings"), "AdminNotifySettings");
const AdminWelcomeText = page(() => import("@/pages/admin/WelcomeText"), "AdminWelcomeText");
const AdminEmployeeFields = page(() => import("@/pages/admin/EmployeeFields"), "AdminEmployeeFields");
const StorageInventory = lazy(() => import("@/pages/admin/StorageInventory"));

const MobileInterview = page(() => import("@/pages/mobile/Interview"), "MobileInterview");
const MobileOnboarding = page(() => import("@/pages/mobile/Onboarding"), "MobileOnboarding");
const MobileRoster = page(() => import("@/pages/mobile/Roster"), "MobileRoster");
const MobileClock = page(() => import("@/pages/mobile/Clock"), "MobileClock");
const MobileDailyClose = page(() => import("@/pages/mobile/DailyClose"), "MobileDailyClose");
const MobileDirectRegister = page(() => import("@/pages/mobile/DirectRegister"), "MobileDirectRegister");
const EmployeePortal = page(() => import("@/pages/mobile/EmployeePortal"), "EmployeePortal");
const PortalDashboardSample = page(() => import("@/pages/mobile/PortalDashboardSample"), "PortalDashboardSample");
const PortalDashboardSampleAirbnb = page(() => import("@/pages/mobile/PortalDashboardSampleAirbnb"), "PortalDashboardSampleAirbnb");

function DashboardByRole() {
  const { currentRole } = useAdminRole();
  return currentRole === "MANAGER" ? <ManagerDashboard /> : <AdminDashboard />;
}

// Wrap an admin page with RequireAuth (default: any logged-in admin tier).
// Pass `allowed` to restrict to specific roles (e.g., AccessControl is ADMIN-only).
// On a phone (narrower than 768 px) only pages with a phone layout open (shared/phonePages.ts): a page whose phone
// version lives in the staff portal goes there, any other says "This page is for a computer". Screen size only — the role checks are RequireAuth's, as before.
function Admin({ children, allowed }: { children: React.ReactNode; allowed?: string[] }) {
  const [location] = useLocation();
  const phone = useIsMobile() || window.innerWidth < 768;
  const to = phone ? phoneTarget(location) : location;
  if (to === null) return <ComputerOnly path={location} />;
  if (to !== location) return <Redirect to={to} replace />;
  return <RequireAuth allowed={allowed}>{children}</RequireAuth>;
}
// the address with nothing after it: a phone starts in the staff portal, a computer on the dashboard
function Start() {
  return <Redirect to={window.innerWidth < 768 ? "/m/portal" : "/admin"} />;
}

const Waiting = () => <div className="flex h-screen items-center justify-center text-sm text-[#6a6a6a]">Loading…</div>;

// A page that cannot be drawn or downloaded (a new version went out, the line dropped) never leaves a blank screen.
// A missing page file reloads once by itself (main.tsx); what is left shows one button.
class Recover extends Component<{ children: ReactNode }, { bad: boolean }> {
  state = { bad: false };
  static getDerivedStateFromError() { return { bad: true }; }
  render() {
    if (!this.state.bad) return this.props.children;
    return (
      <div className="flex h-screen flex-col items-center justify-center gap-4 px-6 text-center text-[#222222]" data-testid="app-recover">
        <p className="text-base font-semibold">Crew couldn't open this page</p>
        <button type="button" onClick={() => window.location.reload()} className="h-12 rounded-lg bg-[#222222] px-6 text-base font-medium text-white" data-testid="button-try-again">Try again</button>
      </div>
    );
  }
}

function Router() {
  return (
    <Recover><Suspense fallback={<Waiting />}><Switch>
      <Route path="/"><Start /></Route>

      {/* Phase B: admin login page (no auth required to view) */}
      <Route path="/admin/login" component={AdminLogin} />

      <Route path="/admin"><Admin><DashboardByRole /></Admin></Route>
      <Route path="/admin/stores"><Admin><AdminStores /></Admin></Route>
      <Route path="/admin/candidates"><Admin><AdminCandidates /></Admin></Route>
      <Route path="/admin/employees"><Admin><AdminEmployees /></Admin></Route>
      <Route path="/admin/employees/:id"><Admin><AdminEmployeeDetail /></Admin></Route>
      <Route path="/admin/rosters"><Admin><AdminRosters /></Admin></Route>
      <Route path="/admin/timesheets"><Admin><AdminTimesheets /></Admin></Route>
      <Route path="/admin/approvals"><Admin><AdminTimesheetApprovals /></Admin></Route>
      <Route path="/admin/weekly-payroll"><Admin><AdminWeeklyPayroll /></Admin></Route>
      <Route path="/admin/payrolls"><Admin><AdminPayrolls /></Admin></Route>
      <Route path="/admin/payslips"><Admin><AdminPaySlips /></Admin></Route>
      <Route path="/admin/cash"><Admin><AdminCash /></Admin></Route>
      <Route path="/admin/suppliers"><Admin><AdminSuppliers /></Admin></Route>
      <Route path="/admin/products"><Admin><AdminProducts /></Admin></Route>
      <Route path="/admin/ordering"><Admin><AdminOrdering /></Admin></Route>
      <Route path="/admin/order-watch"><Admin><AdminOrderWatch /></Admin></Route>
      <Route path="/admin/suppliers/invoices"><Admin><AdminSupplierInvoices /></Admin></Route>
      <Route path="/admin/accounts-payable"><Admin><AdminAccountsPayable /></Admin></Route>
      <Route path="/admin/finance"><Admin><AdminFinance /></Admin></Route>
      <Route path="/admin/notices"><Admin><AdminNotices /></Admin></Route>
      <Route path="/admin/executive"><Admin><AdminExecutiveDashboard /></Admin></Route>
      <Route path="/admin/triage-inbox"><Admin><AdminTriageInbox /></Admin></Route>
      <Route path="/admin/settings/access-control"><Admin allowed={["ADMIN"]}><AdminAccessControl /></Admin></Route>
      <Route path="/admin/settings/shift-presets"><Admin allowed={["ADMIN"]}><AdminShiftPresets /></Admin></Route>
      <Route path="/admin/settings/store-config"><Admin allowed={["ADMIN"]}><AdminStoreConfig /></Admin></Route>
      <Route path="/admin/automations"><Admin allowed={["ADMIN"]}><AdminAutomations /></Admin></Route>
      <Route path="/admin/settings/notifications"><Admin allowed={["ADMIN"]}><AdminNotifySettings /></Admin></Route>
      <Route path="/admin/settings/welcome-text"><Admin allowed={["ADMIN"]}><AdminWelcomeText /></Admin></Route>
      <Route path="/admin/settings/employee-fields"><Admin allowed={["ADMIN"]}><AdminEmployeeFields /></Admin></Route>
      <Route path="/admin/storage"><Admin><StorageInventory /></Admin></Route>

      {/* filled in by the owner or a manager, so behind the same sign-in as Candidates (it used to open for anyone; only its save was refused) */}
      <Route path="/m/interview"><Admin><MobileInterview /></Admin></Route>
      <Route path="/m/onboarding/:token" component={MobileOnboarding} />
      <Route path="/m/roster" component={MobileRoster} />
      <Route path="/m/clock" component={MobileClock} />
      <Route path="/m/daily-close" component={MobileDailyClose} />
      <Route path="/m/register" component={MobileDirectRegister} />
      <Route path="/m/portal" component={EmployeePortal} />
      <Route path="/m/portal-sample" component={PortalDashboardSample} />
      <Route path="/m/portal-sample-2" component={PortalDashboardSampleAirbnb} />
      
      <Route component={NotFound} />
    </Switch></Suspense></Recover>
  );
}

function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <AuthProvider>
          <AdminRoleProvider>
            <Toaster />
            <Router />
          </AdminRoleProvider>
        </AuthProvider>
      </TooltipProvider>
    </QueryClientProvider>
  );
}

export default App;
