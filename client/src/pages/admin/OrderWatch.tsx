import { useQuery } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { AdminLayout } from "@/components/layouts/AdminLayout";

type Row = { kind: "match" | "differs" | "crew_only" | "site_only"; date: string; no: string | null; total: number | null; est: number | null; siteStatus: string | null; crewId: string | null; sentBy: string | null; channel: string | null; diffs: string[] };
type Site = { site: string; supplierId: string; supplierName: string; hasLogin: boolean; loginPaused: boolean; checkedAt: string | null; from: string | null; busy: boolean; error: string | null; rows: Row[] };

// their total against Crew's own sum for that order, with the gap when they differ
const money = (r: Row) => (r.total == null || r.est == null ? "" : ` (Crew expected $${r.est.toFixed(2)}${Math.abs(r.total - r.est) >= 0.01 ? `, ${r.total > r.est ? "+" : "−"}$${Math.abs(r.total - r.est).toFixed(2)}` : ""})`);
const day = (d: string) => new Date(`${d}T00:00:00`).toLocaleDateString("en-AU", { day: "numeric", month: "short" });

/** Owner only: each website supplier's own order history against the orders recorded in Crew (last 14 days). */
export function OrderWatch({ storeId, open = false }: { storeId: string; open?: boolean }) {
  const { toast } = useToast();
  const key = `/api/ordering/${storeId}/watch`;
  const { data: sites = [] } = useQuery<Site[]>({ queryKey: [key], refetchInterval: q => (q.state.data?.some(s => s.busy) ? 15_000 : false) });
  if (!sites.length) return null;
  const check = async (s: Site, resume = false) => {
    try { await apiRequest("POST", `${key}/check`, { site: s.site, resume }); queryClient.invalidateQueries({ queryKey: [key] }); toast({ title: "Reading their order history — about a minute" }); }
    catch (e: any) { toast({ title: "Couldn't start the check", description: e?.message, variant: "destructive" }); }
  };
  return (
    <details open={open} className="rounded-md border bg-card text-sm" data-testid="panel-order-watch">
      <summary className="cursor-pointer px-3 py-2 font-medium">
        Supplier website check
        {sites.some(s => s.loginPaused || s.error || s.rows.some(r => r.kind !== "match")) && <span className="ml-2 text-xs font-normal text-amber-700 dark:text-amber-300">⚠ needs a look</span>}
      </summary>
      <div className="divide-y border-t">
        {sites.map(s => {
          const odd = s.rows.filter(r => r.kind !== "match");
          return (
            <div key={s.site} className="space-y-1 px-3 py-2" data-testid={`watch-${s.site}`}>
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <p className="font-medium leading-snug">{s.supplierName}</p>
                  <p className="text-[11px] text-muted-foreground">
                    {!s.hasLogin ? "No website login saved (Settings)" : s.checkedAt ? `Read ${new Date(s.checkedAt).toLocaleString("en-AU", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })} · ${s.rows.length - odd.length} matching` : "Not read yet"}
                  </p>
                </div>
                {s.hasLogin && (
                  <Button variant="outline" size="sm" disabled={s.busy} onClick={() => check(s, s.loginPaused)} data-testid={`button-watch-check-${s.site}`}>
                    {s.busy && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />}{s.loginPaused ? "Resume login" : "Check now"}
                  </Button>
                )}
              </div>
              {s.loginPaused && <p className="text-xs text-destructive">Login failed twice, so logins to this site are paused. Check the saved login in Settings, then resume.</p>}
              {s.error && <p className="text-xs text-destructive">Last read failed: {s.error}</p>}
              {s.rows.filter(r => r.kind === "match").map((r, i) => (
                <p key={`m${i}`} className="text-xs leading-snug text-muted-foreground" data-testid={`watch-match-${r.no}`}>
                  ✓ {day(r.date)}{r.no ? ` · ${r.no}` : ""}{r.total != null ? ` · $${r.total.toFixed(2)}` : ""}{money(r)}{r.siteStatus ? ` · ${r.siteStatus}` : ""}{r.sentBy ? ` · ${r.sentBy}` : ""}
                </p>
              ))}
              {odd.map((r, i) => (
                <p key={i} className="text-xs leading-snug text-amber-700 dark:text-amber-300">
                  {r.kind === "site_only" ? "On their website, not recorded here" : r.kind === "crew_only" ? "Recorded here, not on their website" : "Differs from what was sent"}
                  {": "}{day(r.date)}{r.no ? ` · ${r.no}` : ""}{r.total != null ? ` · $${r.total.toFixed(2)}` : ""}{money(r)}{r.siteStatus ? ` · ${r.siteStatus}` : ""}{r.sentBy ? ` · ${r.sentBy}` : ""}
                  {r.diffs.length > 0 && <span className="block text-[11px]">{r.diffs.join("; ")}</span>}
                </p>
              ))}
            </div>
          );
        })}
      </div>
    </details>
  );
}

/** The same check as a page of its own (/admin/order-watch), one panel per shop, open. */
export function AdminOrderWatch() {
  const { data: stores = [] } = useQuery<{ id: string; name: string; active: boolean }[]>({ queryKey: ["/api/stores"] });
  return (
    <AdminLayout title="Supplier website check">
      <div className="max-w-2xl space-y-4 p-4">
        {["Sushi", "Sandwich"].map(n => stores.find(s => s.active && s.name === n)).filter(s => !!s).map(s => (
          <section key={s!.id} className="space-y-1"><h2 className="text-sm font-semibold">{s!.name}</h2><OrderWatch storeId={s!.id} open /></section>
        ))}
      </div>
    </AdminLayout>
  );
}
