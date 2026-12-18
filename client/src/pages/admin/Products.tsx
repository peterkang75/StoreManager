// Products (owner approved the mockup data/mockups/products.png, 2026-12-07): phone first, English.
// List = name, supplier and price only; one product = price first, the rest folded; compare = one card per group.
import { AppHeader, HEADER_PRIMARY } from "@/components/AppHeader";
import { useEffect, useMemo, useRef, useState } from "react";
import { onOrderList } from "@shared/orderQty";
import { useQuery } from "@tanstack/react-query";
import { Line, LineChart, YAxis } from "recharts";
import { AdminLayout } from "@/components/layouts/AdminLayout";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Checkbox } from "@/components/ui/checkbox";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from "@/components/ui/accordion";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { ChartContainer, ChartTooltip, ChartTooltipContent, type ChartConfig } from "@/components/ui/chart";
import { useToast } from "@/hooks/use-toast";
import { useAuth } from "@/contexts/AuthContext";
import { ToastAction } from "@/components/ui/toast";
import { useIsMobile } from "@/hooks/use-mobile";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { AlertCircle, Camera, Check, ChevronDown, ChevronLeft, ChevronRight, Image as ImageIcon, Loader2, MoreHorizontal, Plus, RotateCcw, Search, SlidersHorizontal, Star, TrendingDown, TrendingUp } from "lucide-react";
import type { Store, Supplier } from "@shared/schema";
import { formatPack, type Pack } from "@shared/packSize";

type ProductRow = {
  id: string; supplierId: string; supplierName: string; supplierShort: string; name: string; nickname: string | null; photoUrl: string | null;
  conv: { staffUnit: string | null; staffPer: number | null; orderUnit: string | null; weighed: boolean; unitKg: number | null }; brand: string | null; sku: string | null;
  unit: string | null; kind: "goods" | "fee"; hidden: boolean; source: "invoice" | "manual";
  lastPrice: number | null; lastNote: string | null; lastDate: string | null; prevPrice: number | null; buyCount: number; avgQty: number | null; storeIds: string[]; lastOrdered: string | null; pinnedOn: string | null; supplierLatest: string | null;
  groupId: string | null; groupName: string | null; pack: Pack | null; packAuto: boolean; perUnitPrice: number | null;
};
type Group = { id: string; name: string; items: ProductRow[] };
type Suggestion = { word: string; suppliers: number; items: ProductRow[] };
type PriceRow = {
  id: string; date: string; unitPrice: number | null; qty: number | null; unit: string | null; lineTotal: number | null;
  source: "invoice" | "manual"; note: string | null; invoiceNumber: string | null; store: string | null;
};

// the size box takes g / ml too; stored as kg / L / each
type SizeUnit = "g" | "kg" | "ml" | "L" | "ea";
const toBox = (p: Pack | null): { qty: string; unit: SizeUnit } | null => !p ? null
  : p.unit === "kg" && p.qty < 1 ? { qty: String(+(p.qty * 1000).toFixed(2)), unit: "g" }
  : p.unit === "L" && p.qty < 1 ? { qty: String(+(p.qty * 1000).toFixed(2)), unit: "ml" }
  : { qty: String(p.qty), unit: p.unit };
const fromBox = (qty: string, unit: SizeUnit): Pack => {
  const n = Number(qty);
  return unit === "g" ? { qty: n / 1000, unit: "kg" } : unit === "ml" ? { qty: n / 1000, unit: "L" } : { qty: n, unit };
};
const SIZE_UNITS: Array<[SizeUnit, string]> = [["g", "g"], ["kg", "kg"], ["ml", "ml"], ["L", "L"], ["ea", "each"]];

const aud = (n: number | null | undefined) => (n == null ? "—" : `$${n.toLocaleString("en-AU", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`);
const day = (d: string | null | undefined, year = true) => (d ? new Date(`${d}T00:00:00`).toLocaleDateString("en-AU", { day: "numeric", month: "short", ...(year ? { year: "numeric" } : {}) }) : "—");
const pct = (last: number | null, prev: number | null) => (last == null || prev == null || prev === 0 ? null : ((last - prev) / prev) * 100);
const moved = (last: number | null, prev: number | null) => (p => p != null && +Math.abs(p).toFixed(1) !== 0)(pct(last, prev));
/** "1.6 kg", "500 g", "30 pc" */
const packText = (p: Pack | null) => (!p ? null : p.unit === "ea" ? `${p.qty} pc` : formatPack(p).replace(/(\d)([a-zA-Z])/, "$1 $2"));
/** Price per 100 g / 100 ml / each (same sum as shared unitPriceLabel); under 10 cents is shown in cents: "4.5c each", not "$0.045". */
const perLabel = (price: number | null | undefined, pack: Pack | null | undefined, long = false) => {
  if (price == null || !pack || !(pack.qty > 0)) return null;
  const v = pack.unit === "ea" ? price / pack.qty : price / pack.qty / 10;
  const m = v < 0.1 ? `${+(v * 100).toFixed(1)}c` : `$${v.toFixed(2)}`;
  const u = pack.unit === "kg" ? "100\u00a0g" : "100\u00a0ml";
  return pack.unit === "ea" ? `${m} each` : long ? `${m} per ${u}` : `${m}/${u.replace("\u00a0", "")}`;
};
const shownName = (p: { nickname: string | null; name: string }) => p.nickname || p.name;
const fail = (toast: ReturnType<typeof useToast>["toast"], title: string) => (e: any) => toast({ title, description: String(e?.message ?? "").replace(/^\d+: /, ""), variant: "destructive" });

function Change({ last, prev, long }: { last: number | null; prev: number | null; long?: boolean }) {
  const p = pct(last, prev);
  if (p == null || +Math.abs(p).toFixed(1) === 0) return null;
  const up = p > 0;
  const Icon = up ? TrendingUp : TrendingDown;
  return (
    <span className={`inline-flex items-center gap-[3px] ${up ? "text-[#b45309]" : "text-[#15803d]"}`} title={`Was ${aud(prev)}, now ${aud(last)}`} aria-label={`${up ? "up" : "down"} ${+Math.abs(p).toFixed(1)}% from ${aud(prev)}`}>
      <Icon className="h-3.5 w-3.5" aria-hidden />{+Math.abs(p).toFixed(1)}%{long ? " vs the price before" : ""}
    </span>
  );
}

/** The phone's back button / edge swipe closes the open sheet or photo instead of leaving the page (the installed app has no other way out). */
function useBackCloses(onClose: () => void) {
  const close = useRef(onClose); close.current = onClose;
  useEffect(() => {
    const level = Number(window.history.state?.crewOverlay ?? 0) + 1; // nested: only the top one closes
    window.history.pushState({ ...(window.history.state ?? {}), crewOverlay: level }, "");
    let popped = false;
    const onPop = () => { if (Number(window.history.state?.crewOverlay ?? 0) < level) { popped = true; close.current(); } };
    window.addEventListener("popstate", onPop);
    return () => { window.removeEventListener("popstate", onPop); if (!popped) window.history.back(); };
  }, []);
}

// shortcut: a copy of shrinkPhoto in Ordering.tsx (not exported, and that file belongs to another room right now); move both to one lib file when it is free
/** Phone photos are 3-5 MB: shrink to 1200 px JPEG before upload. */
async function shrinkPhoto(file: File): Promise<Blob> {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    await new Promise((ok, bad) => { img.onload = ok; img.onerror = bad; img.src = url; });
    const k = Math.min(1, 1200 / Math.max(img.naturalWidth, img.naturalHeight));
    const c = document.createElement("canvas");
    c.width = Math.round(img.naturalWidth * k); c.height = Math.round(img.naturalHeight * k);
    c.getContext("2d")!.drawImage(img, 0, 0, c.width, c.height);
    return await new Promise<Blob>((ok, bad) => c.toBlob(b => (b ? ok(b) : bad(new Error("Could not read photo"))), "image/jpeg", 0.82));
  } catch { return file; } // odd formats upload as-is; the server rejects what it cannot take
  finally { URL.revokeObjectURL(url); }
}

/** The photo, big, inside the app: X, tap outside, Esc and the phone's back all close it. */
function PhotoView({ url, name, busy, onChange, onClose }: { url: string; name: string; busy: boolean; onChange: () => void; onClose: () => void }) {
  useBackCloses(onClose);
  return (
    <Dialog open onOpenChange={o => { if (!o) onClose(); }}>
      <DialogContent className="max-w-lg" data-testid="dialog-product-photo">
        <DialogHeader><DialogTitle>{name}</DialogTitle></DialogHeader>
        <img src={url} alt={name} className="max-h-[60vh] w-full rounded-md object-contain" />
        <DialogFooter className="gap-2">
          <Button variant="outline" onClick={onClose} data-testid="button-photo-close">Close</Button>
          <Button onClick={onChange} disabled={busy} data-testid="button-photo-replace">{busy ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <Camera className="mr-1.5 h-4 w-4" />}Change photo</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function Pic({ url, big }: { url: string | null; big?: boolean }) {
  return (
    <span className={`grid shrink-0 place-items-center overflow-hidden bg-[#f1f1f1] ${big ? "h-[72px] w-[72px] rounded-[18px]" : "h-[46px] w-[46px] rounded-xl"}`}>
      {url ? <img src={url} alt="" loading="lazy" className="h-full w-full object-cover" /> : <ImageIcon className={big ? "h-7 w-7 text-[#c4c4c4]" : "h-5 w-5 text-[#c4c4c4]"} strokeWidth={1.6} aria-hidden />}
    </span>
  );
}

const pillBox = "h-[38px] w-auto gap-1.5 rounded-full border-[1.5px] px-3.5 text-[14.5px] font-semibold";

export function AdminProducts() {
  const [q, setQ] = useState("");
  const [supplierId, setSupplierId] = useState("all");
  const [includeFees, setIncludeFees] = useState(false);
  const [includeHidden, setIncludeHidden] = useState(false);
  const [open, setOpen] = useState<ProductRow | null>(null);
  const [adding, setAdding] = useState(false);
  const [view, setView] = useState<"list" | "groups">("list");
  const [pickedStore, setPickedStore] = useState("");
  const [showIdle, setShowIdle] = useState(false);

  const { data: stores = [], isLoading: storesLoading } = useQuery<Store[]>({ queryKey: ["/api/stores"] });
  // only the two shops buy stock; the other "stores" are companies
  const productStores = ["Sushi", "Sandwich"].map(n => stores.find(s => s.active && s.name === n)).filter((s): s is Store => !!s);
  const storeId = pickedStore || productStores[0]?.id || "";
  const params = new URLSearchParams();
  if (q.trim()) params.set("q", q.trim());
  if (includeFees) params.set("includeFees", "true");
  if (includeHidden) params.set("includeHidden", "true");
  params.set("storeId", storeId);
  const { data: storeProducts = [], isLoading: listLoading } = useQuery<ProductRow[]>({ queryKey: [`/api/products?${params.toString()}`], enabled: !!storeId });
  const isLoading = listLoading || storesLoading;
  // supplier choices = suppliers this store has bought from
  const storeSuppliers = Array.from(new Map(storeProducts.map(p => [p.supplierId, p.supplierShort])).entries()).sort((a, b) => a[1].localeCompare(b[1]));
  const products = (supplierId === "all" ? storeProducts : storeProducts.filter(p => p.supplierId === supplierId))
    .slice().sort((a, b) => (b.lastDate ?? "").localeCompare(a.lastDate ?? "")); // newest purchase first, never-bought last
  // same rule as the order page (onOrderList): ordered within a month of ITS SUPPLIER's latest order, dates across both stores
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "Australia/Sydney" });
  const isActive = (p: ProductRow) => onOrderList({ lastOrdered: p.lastOrdered, pinnedOn: p.pinnedOn }, { supplierLatest: p.supplierLatest ?? "", today, typed: false });
  const active = products.filter(isActive), idle = products.filter(p => !isActive(p));
  const idleOpen = showIdle || !!q.trim(); // a search hit must not hide in the folded part
  const { data: suppliers = [] } = useQuery<Supplier[]>({ queryKey: ["/api/suppliers"] });
  const filtersOff = !q.trim() && supplierId === "all" && !includeHidden;
  const storeName = productStores.find(s => s.id === storeId)?.name ?? "";

  // the order screen's "+" (same call, PUT /api/ordering/:storeId/pin): back on the order list for a month, on both pages.
  // Shown to whoever that route lets through: the owner, or someone working at this store.
  const { user } = useAuth();
  const { toast } = useToast();
  const canPin = !!storeId && (user?.role === "ADMIN" || (user?.allowedStoreIds ?? []).includes(storeId));
  const pin = async (p: ProductRow) => {
    try {
      await apiRequest("PUT", `/api/ordering/${storeId}/pin`, { productId: p.id });
      await invalidateProducts(); queryClient.invalidateQueries({ predicate: k => String(k.queryKey[0]).startsWith("/api/ordering") });
    } catch (e) { fail(toast, "Could not put it back on the order list")(e); }
  };
  const side = canPin ? "md:pr-[52px]" : ""; // keeps the columns in line with the rows that carry a "+"
  const row = (p: ProductRow, dim = false) => {
    const per = perLabel(p.lastPrice, p.pack), chg = moved(p.lastPrice, p.prevPrice);
    return (
      <div key={p.id} className={`flex items-center gap-3 border-b border-[#eeeeee] ${dim && canPin ? "" : side}`}>
      <button type="button" onClick={() => setOpen(p)} data-testid={`row-product-${p.id}`}
        className={`flex min-w-0 flex-1 items-center gap-3 py-[11px] text-left ${dim || p.hidden ? "opacity-55" : ""}`}>
        <span className="flex min-w-0 flex-1 items-center gap-3">
          <Pic url={p.photoUrl} />
          <span className="min-w-0 flex-1">
            <b className="block truncate text-[15.5px] font-semibold text-[#222222]">{shownName(p)}</b>
            <span className="mt-0.5 block truncate text-[13px] text-[#6a6a6a]">{[p.supplierShort, packText(p.pack), p.kind === "fee" && "Fee line", p.hidden && "Hidden"].filter(Boolean).join(" · ")}</span>
          </span>
        </span>
        {/* wide screens only */}
        <span className="hidden min-w-0 flex-1 truncate text-[13px] text-[#6a6a6a] lg:block">{[p.nickname && p.name, p.sku && `code ${p.sku}`].filter(Boolean).join(" · ")}</span>
        <span className="hidden w-28 shrink-0 text-[13px] text-[#6a6a6a] md:block">{day(p.lastDate)}</span>
        <span className="hidden w-14 shrink-0 text-right text-[13px] text-[#6a6a6a] md:block">{p.buyCount}</span>
        <span className="shrink-0 text-right md:w-44">
          <b className="block text-[15.5px] font-semibold text-[#222222]">{aud(p.lastPrice)}</b>
          {(chg || per) && <span className="mt-0.5 flex items-center justify-end gap-1 text-[13px] text-[#6a6a6a]"><Change last={p.lastPrice} prev={p.prevPrice} />{chg && per && <span>·</span>}{per && <span>{per}</span>}</span>}
        </span>
      </button>
      {dim && canPin && <button type="button" className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-[#dddddd] bg-white text-[#222222]" aria-label={`Put ${shownName(p)} back on the order list`} title="Put back on the order list"
        onClick={() => pin(p)} data-testid={`button-pin-${p.id}`}><Plus className="h-4 w-4" /></button>}
      </div>
    );
  };

  return (
    <AdminLayout title="Products">
      <div className="mx-auto w-full max-w-5xl px-2 pb-16 pt-3 sm:px-5 sm:pt-6" data-testid="page-products">
        {/* phones: the bar carries the name and the add button (components/AppHeader.tsx); this row is for the computer */}
        <AppHeader barOnly actions={<button type="button" onClick={() => setAdding(true)} aria-label="Add a product" title="Add a product" className={HEADER_PRIMARY} data-testid="button-product-add-bar"><Plus className="h-5 w-5" strokeWidth={2.2} /></button>} />
        <div className="flex items-center justify-between max-md:hidden">
          <h1 className="text-[26px] font-bold tracking-tight text-[#222222]">Products</h1>
          <button type="button" onClick={() => setAdding(true)} aria-label="Add a product" title="Add a product" className="grid h-10 w-10 place-items-center rounded-full bg-[#ef4444] text-white" data-testid="button-product-add"><Plus className="h-5 w-5" strokeWidth={2.2} /></button>
        </div>
        <div className="flex rounded-[14px] bg-[#f1f1f1] p-[3px] md:mt-4 md:max-w-md" role="tablist">
          {([["list", "All products"], ["groups", "Compare prices"]] as const).map(([k, label]) => (
            <button key={k} type="button" role="tab" aria-selected={view === k} onClick={() => setView(k)} data-testid={`tab-products-${k}`}
              className={`flex-1 rounded-[11px] py-[9px] text-[14.5px] font-semibold ${view === k ? "bg-white text-[#222222] shadow-sm" : "text-[#6a6a6a]"}`}>{label}</button>
          ))}
        </div>

        {view === "list" && (
          <div className="relative mt-3.5 md:max-w-md">
            <Search className="pointer-events-none absolute left-4 top-1/2 h-[18px] w-[18px] -translate-y-1/2 text-[#9a9a9a]" aria-hidden />
            <input className="h-[46px] w-full rounded-full bg-[#f7f7f7] pl-11 pr-4 text-[15.5px] text-[#222222] outline-none placeholder:text-[#9a9a9a] focus:ring-2 focus:ring-[#222222]"
              placeholder="Search products" aria-label="Search products" value={q} onChange={e => setQ(e.target.value)} data-testid="input-product-search" />
          </div>
        )}
        <div className="mt-2.5 flex items-center gap-2">
          <Select value={storeId} onValueChange={v => { setPickedStore(v); setSupplierId("all"); }}>
            <SelectTrigger className={`${pillBox} border-[#222222] bg-[#222222] text-white`} aria-label="Store" data-testid="select-product-store"><SelectValue /></SelectTrigger>
            <SelectContent>{productStores.map(s => <SelectItem key={s.id} value={s.id}>{s.name}</SelectItem>)}</SelectContent>
          </Select>
          {view === "list" && <>
            <Select value={supplierId} onValueChange={setSupplierId}>
              <SelectTrigger className={`${pillBox} min-w-0 max-w-[13rem] border-[#dddddd] bg-white text-[#222222] [&>span]:truncate`} aria-label="Supplier" data-testid="select-product-supplier"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All suppliers</SelectItem>
                {storeSuppliers.map(([id, name]) => <SelectItem key={id} value={id}>{name}</SelectItem>)}
              </SelectContent>
            </Select>
            <Popover>
              <PopoverTrigger asChild>
                <button type="button" aria-label="More filters" title="More filters" data-testid="button-product-filters"
                  className={`relative grid h-[38px] w-[38px] shrink-0 place-items-center rounded-full border-[1.5px] ${includeFees || includeHidden ? "border-[#222222] bg-[#222222] text-white" : "border-[#dddddd] bg-white text-[#222222]"}`}>
                  <SlidersHorizontal className="h-[15px] w-[15px]" strokeWidth={2} />
                </button>
              </PopoverTrigger>
              <PopoverContent align="start" className="w-64 space-y-3 rounded-2xl">
                <label className="flex items-center justify-between gap-3 text-[14.5px]">Include fee lines<Switch checked={includeFees} onCheckedChange={setIncludeFees} data-testid="switch-include-fees" /></label>
                <label className="flex items-center justify-between gap-3 text-[14.5px]">Include hidden<Switch checked={includeHidden} onCheckedChange={setIncludeHidden} data-testid="switch-include-hidden" /></label>
              </PopoverContent>
            </Popover>
          </>}
        </div>

        {view === "groups" ? <GroupsView key={storeId} storeId={storeId || undefined} onOpen={setOpen} /> : <>
          {!isLoading && products.length === 0 && filtersOff && <FirstFillPanel />}
          {isLoading ? <p className="py-10 text-center text-[14px] text-[#6a6a6a]"><Loader2 className="mr-2 inline h-4 w-4 animate-spin" />Loading…</p>
            : products.length === 0 ? <p className="py-10 text-center text-[14px] text-[#6a6a6a]">No products match.</p>
            : <>
              <div className={`mb-0.5 mt-[18px] flex items-center gap-3 text-[13px] text-[#6a6a6a] ${side}`}>
                <span className="flex-1">Ordered this month · {active.length}</span>
                <span className="hidden flex-1 lg:block">Supplier's name</span>
                <span className="hidden w-28 md:block">Last bought</span>
                <span className="hidden w-14 text-right md:block">Times</span>
                <span className="hidden w-44 text-right md:block">Last price (incl. GST)</span>
              </div>
              {active.map(p => row(p))}
              {idle.length > 0 && (
                <button type="button" onClick={() => setShowIdle(v => !v)} aria-expanded={idleOpen} data-testid="row-idle-divider"
                  className="mb-0.5 mt-4 flex w-full items-center justify-between py-1 text-left text-[13px] text-[#6a6a6a]">
                  Not ordered for over a month · {idle.length}<ChevronDown className={`h-4 w-4 transition-transform ${idleOpen ? "rotate-180" : ""}`} strokeWidth={2} />
                </button>
              )}
              {idleOpen && idle.map(p => row(p, true))}
            </>}
        </>}
      </div>
      {open && <ProductView key={open.id} row={storeProducts.find(p => p.id === open.id) ?? open} storeId={storeId} storeName={storeName} onClose={() => setOpen(null)} />}
      {adding && <AddProductDialog suppliers={suppliers.filter(s => s.active).sort((a, b) => a.name.localeCompare(b.name))} storeId={storeId} storeName={storeName} onClose={() => setAdding(false)} />}
    </AdminLayout>
  );
}

const invalidateProducts = () => queryClient.invalidateQueries({ predicate: q => /^\/api\/(products|product-groups)/.test(String(q.queryKey[0])) });

// First fill of the catalogue from invoice items: preview, then the owner confirms.
function FirstFillPanel() {
  const { toast } = useToast();
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState<{ invoices: number; prices: number; newProducts: number; bySupplier: Record<string, { invoices: number; prices: number; newProducts: number }> } | null>(null);
  const run = async (apply: boolean) => (await apiRequest("POST", "/api/products/sync", { apply })).json();
  return (
    <div className="mt-4 flex items-center justify-between gap-3 rounded-2xl bg-[#f7f7f7] p-4">
      <p className="text-[13.5px] leading-snug text-[#222222]"><b>No products yet.</b> Crew can make product cards and price records from the invoices it has read so far. You see the numbers first; nothing is saved until you confirm.</p>
      <Button size="sm" variant="outline" className="shrink-0" disabled={busy}
        onClick={async () => { setBusy(true); try { setPreview(await run(false)); } catch (e) { fail(toast, "Could not make the preview")(e); } finally { setBusy(false); } }}
        data-testid="button-products-fill-preview">
        {busy && !preview ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : null}Fill from invoices…
      </Button>
      <Dialog open={preview !== null} onOpenChange={o => { if (!o && !busy) setPreview(null); }}>
        <DialogContent className="max-w-lg">
          <DialogHeader><DialogTitle>Fill from invoices</DialogTitle></DialogHeader>
          {preview && (
            <div className="space-y-2 text-sm">
              <p>This makes <strong>{preview.newProducts}</strong> product cards and <strong>{preview.prices}</strong> price records (from {preview.invoices} invoices).</p>
              <table className="w-full text-xs">
                <thead><tr className="text-left text-muted-foreground"><th>Supplier</th><th className="text-right">Invoices</th><th className="text-right">Products</th><th className="text-right">Price records</th></tr></thead>
                <tbody>{Object.entries(preview.bySupplier).sort((a, b) => b[1].prices - a[1].prices).map(([n, v]) => (
                  <tr key={n}><td>{n}</td><td className="text-right">{v.invoices}</td><td className="text-right">{v.newProducts}</td><td className="text-right">{v.prices}</td></tr>
                ))}</tbody>
              </table>
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" disabled={busy} onClick={() => setPreview(null)}>Cancel</Button>
            <Button disabled={busy || !preview?.prices}
              onClick={async () => {
                setBusy(true);
                try { const r = await run(true); invalidateProducts(); toast({ title: "Products filled", description: `${r.newProducts} products, ${r.prices} price records` }); setPreview(null); }
                catch (e) { fail(toast, "Could not save")(e); }
                finally { setBusy(false); }
              }}
              data-testid="button-products-fill-confirm">
              {busy ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : null}Fill
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

const fieldCls = "h-12 rounded-[14px] border-0 bg-[#f2f2f2] px-3.5 text-[16px] text-[#222222] placeholder:text-[#9a9a9a] focus:ring-2 focus:ring-[#222222] focus:ring-offset-0 focus-visible:ring-2 focus-visible:ring-[#222222] focus-visible:ring-offset-0 md:text-[16px]";
const quietBtn = "flex h-11 w-full items-center justify-center rounded-full bg-[#f1f1f1] text-[15px] font-semibold text-[#222222]";
/** A field of the product sheet: short label above, optional hint under. */
function F({ label, hint, className, children }: { label: string; hint?: string; className?: string; children: React.ReactNode }) {
  return (
    <label className={`block min-w-0 ${className ?? ""}`}>
      <span className="mb-1.5 block text-[13px] text-[#6a6a6a]">{label}</span>
      {children}
      {hint && <span className="mt-1.5 block text-[12.5px] leading-snug text-[#6a6a6a]">{hint}</span>}
    </label>
  );
}

const chartConfig = { unitPrice: { label: "Price", color: "#ef4444" } } satisfies ChartConfig;
type Siblings = { groupId: string; groupName: string; pickId: string | null; items: ProductRow[] } | null;

function Fold({ value, title, summary, children }: { value: string; title: string; summary: string; children: React.ReactNode }) {
  return (
    <AccordionItem value={value} className="border-b border-[#eeeeee]">
      <AccordionTrigger className="min-w-0 gap-3 py-[15px] text-left hover:no-underline [&>svg]:h-5 [&>svg]:w-5 [&>svg]:text-[#b0b0b0]" data-testid={`fold-${value}`}>
        <span className="min-w-0 flex-1">
          <b className="block text-[15.5px] font-semibold text-[#222222]">{title}</b>
          <span className="mt-0.5 block truncate text-[13px] font-normal text-[#6a6a6a]">{summary}</span>
        </span>
      </AccordionTrigger>
      <AccordionContent className="space-y-3 pb-5">{children}</AccordionContent>
    </AccordionItem>
  );
}

/** One product: price first, then folded rows that open to the forms. */
function ProductView({ row, storeId, storeName, onClose }: { row: ProductRow; storeId: string; storeName: string; onClose: () => void }) {
  const { toast } = useToast();
  const id = row.id;
  const { data: history = [], isLoading } = useQuery<PriceRow[]>({ queryKey: [`/api/products/${id}/prices`] });
  const sibKey = `/api/products/${id}/group?storeId=${storeId}`;
  const { data: sib = null } = useQuery<Siblings>({ queryKey: [sibKey], enabled: !!storeId });
  const { data: groups = [] } = useQuery<Group[]>({ queryKey: ["/api/product-groups"] });
  const [name, setName] = useState(row.name);
  const [nickname, setNickname] = useState(row.nickname ?? "");
  const [brand, setBrand] = useState(row.brand ?? "");
  const [unit, setUnit] = useState(row.unit ?? "");
  const [hidden, setHidden] = useState(row.hidden);
  const [fee, setFee] = useState(row.kind === "fee");
  const [groupId, setGroupId] = useState<string>(row.groupId ?? "none");
  const [newGroup, setNewGroup] = useState("");
  // pack: blank = keep the size read from the name; filled = the owner's size
  const box0 = toBox(row.pack);
  const [packQty, setPackQty] = useState(box0?.qty ?? "");
  const [packUnit, setPackUnit] = useState<SizeUnit>(box0?.unit ?? "g");
  const [price, setPrice] = useState(""); const [note, setNote] = useState("");
  const [date, setDate] = useState(() => new Date().toLocaleDateString("en-CA", { timeZone: "Australia/Sydney" })); // today, the same day the server uses when none is sent
  const [addingPrice, setAddingPrice] = useState(false);
  const [busy, setBusy] = useState(false);
  const [allHistory, setAllHistory] = useState(false);
  useBackCloses(onClose);
  const [viewPhoto, setViewPhoto] = useState(false);
  const [uploading, setUploading] = useState(false);
  const photoInput = useRef<HTMLInputElement>(null);
  // same upload the order screen uses (POST /api/ordering/:storeId/photo)
  const uploadPhoto = async (file: File) => {
    setUploading(true);
    try {
      const fd = new FormData();
      fd.append("productId", id);
      fd.append("file", await shrinkPhoto(file), "photo.jpg");
      const r = await fetch(`/api/ordering/${storeId}/photo`, { method: "POST", body: fd, credentials: "include" });
      if (!r.ok) throw new Error((await r.json().catch(() => null))?.error ?? r.statusText);
      await invalidateProducts(); queryClient.invalidateQueries({ predicate: q => String(q.queryKey[0]).startsWith("/api/ordering") });
      setViewPhoto(false); toast({ title: "Photo saved" });
    } catch (e) { fail(toast, "The photo was not saved")(e); }
    finally { setUploading(false); }
  };
  // staff unit ≠ supplier unit ≠ invoice unit (e.g. salmon: Fillet / Fish / kg)
  const [sku, setSku] = useState(row.sku ?? "");
  const [staffUnit, setStaffUnit] = useState(row.conv.staffUnit ?? "");
  const [staffPer, setStaffPer] = useState(row.conv.staffPer == null ? "" : String(row.conv.staffPer));
  const [orderUnit, setOrderUnit] = useState(row.conv.orderUnit ?? "");
  const [weighed, setWeighed] = useState(row.conv.weighed);
  const [unitKg, setUnitKg] = useState(row.conv.unitKg == null ? "" : String(row.conv.unitKg));
  const points = useMemo(() => history.filter(h => h.unitPrice != null).map(h => ({ date: h.date, unitPrice: h.unitPrice })), [history]);
  // anything typed in the forms below: the bottom button turns into Save
  const snap = JSON.stringify([name, nickname, brand, unit, hidden, fee, groupId, newGroup, packQty, packUnit, sku, staffUnit, staffPer, orderUnit, weighed, unitKg]);
  const [snap0] = useState(snap);
  const dirty = snap !== snap0;

  const save = async () => {
    setBusy(true);
    try {
      let gid: string | null = groupId === "none" ? null : groupId;
      if (groupId === "new") {
        if (!newGroup.trim()) { toast({ title: "Give the new group a name", variant: "destructive" }); setBusy(false); return; }
        gid = (await (await apiRequest("POST", "/api/product-groups", { name: newGroup.trim(), productIds: [] })).json()).id;
      }
      // unchanged size read from the name stays automatic (null); anything typed is the owner's
      const same = row.packAuto && box0 && packQty.trim() === box0.qty && packUnit === box0.unit;
      const pack = packQty.trim() === "" || same ? null : fromBox(packQty, packUnit);
      if (pack && !(pack.qty > 0)) { toast({ title: "Pack size must be a number above 0", variant: "destructive" }); setBusy(false); return; }
      await apiRequest("PATCH", `/api/products/${id}`, { name: name.trim() !== row.name ? name : undefined, nickname, brand, unit, hidden, kind: fee ? "fee" : "goods", groupId: gid, pack,
        sku, conv: { staffUnit, staffPer: staffPer.trim() || null, orderUnit, weighed, unitKg: unitKg.trim() || null } });
      invalidateProducts(); toast({ title: "Saved" }); onClose();
    } catch (e) { fail(toast, "Could not save")(e); }
    finally { setBusy(false); }
  };
  const addPrice = async () => {
    if (!(Number(price) >= 0) || price === "") { toast({ title: "Type the price as a number", variant: "destructive" }); return; }
    setBusy(true);
    try {
      await apiRequest("POST", `/api/products/${id}/prices`, { price: Number(price), date: date || null, unit: unit || null, note: note || null });
      setPrice(""); setNote(""); invalidateProducts(); toast({ title: "Price added" });
    } catch (e) { fail(toast, "Could not add the price")(e); }
    finally { setBusy(false); }
  };
  const per = perLabel(row.lastPrice, row.pack, true);
  const hasChange = moved(row.lastPrice, row.prevPrice);
  const supplierUnit = row.conv.orderUnit || row.unit || "unit";

  return (
    <Sheet open onOpenChange={o => { if (!o && !busy) onClose(); }}>
      <SheetContent side="right" className="flex w-full flex-col gap-0 overflow-y-auto overflow-x-hidden p-0 sm:max-w-xl [&>button]:right-3 [&>button]:top-[calc(env(safe-area-inset-top)+14px)] [&>button]:grid [&>button]:h-10 [&>button]:w-10 [&>button]:place-items-center" data-testid="sheet-product">
        <div className="flex-1 px-[22px] pb-6" style={{ paddingTop: "calc(env(safe-area-inset-top) + 20px)" }}>
          <button type="button" onClick={onClose} className="-ml-1 mb-2 flex h-10 items-center gap-1 pr-3 text-[15px] text-[#6a6a6a]" data-testid="button-product-back"><ChevronLeft className="h-[18px] w-[18px]" strokeWidth={2} />Products</button>
          <div className="flex items-center gap-3.5">
            <button type="button" className="relative shrink-0" disabled={uploading} aria-label={row.photoUrl ? "Look at the photo" : "Add a photo"} onClick={() => row.photoUrl ? setViewPhoto(true) : photoInput.current?.click()} data-testid="button-product-photo">
              <Pic url={row.photoUrl} big />
              {uploading && <span className="absolute inset-0 grid place-items-center rounded-[18px] bg-white/70"><Loader2 className="h-5 w-5 animate-spin text-[#222222]" /></span>}
            </button>
            <div className="min-w-0">
              <SheetTitle className="text-[20px] font-bold tracking-tight text-[#222222]">{shownName(row)}</SheetTitle>
              <SheetDescription className="mt-0.5 text-[14px] text-[#6a6a6a]">{[row.supplierShort, row.pack && `${packText(row.pack)} each`].filter(Boolean).join(" · ")}</SheetDescription>
              <button type="button" disabled={uploading || !storeId} onClick={() => photoInput.current?.click()} className="flex h-10 items-center gap-1.5 text-[14px] font-semibold text-[#222222] underline underline-offset-2 disabled:opacity-50" data-testid="button-product-photo-change">
                <Camera className="h-4 w-4" aria-hidden />{uploading ? "Saving the photo…" : row.photoUrl ? "Change photo" : "Add photo"}
              </button>
              <input ref={photoInput} type="file" accept="image/*" className="hidden" data-testid="input-product-photo"
                onChange={e => { const f = e.target.files?.[0]; e.target.value = ""; if (f) uploadPhoto(f); }} />
            </div>
          </div>

          <div className="mt-4 rounded-[20px] bg-[#f7f7f7] px-[18px] py-4" data-testid="card-product-price">
            <p className="text-[30px] font-bold leading-tight tracking-tight text-[#222222]">{aud(row.lastPrice)}<span className="ml-2 text-[13px] font-normal tracking-normal text-[#6a6a6a]">incl. GST{row.unit ? ` · per ${row.unit}` : ""}</span></p>
            {(per || hasChange) && <p className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[14px] text-[#6a6a6a]">{per}{per && hasChange && "·"}<Change last={row.lastPrice} prev={row.prevPrice} long /></p>}
            {row.lastNote && <p className="mt-1.5 flex gap-1.5 text-[13px] leading-snug text-[#b45309]"><AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />{row.lastNote}</p>}
            {isLoading ? <p className="mt-3 text-[13px] text-[#6a6a6a]">Loading…</p>
              : points.length < 2 ? <p className="mt-3 text-[13px] text-[#6a6a6a]">{points.length === 1 ? "One price record so far — no chart yet." : "No price records yet."}</p>
              : (
                <ChartContainer config={chartConfig} className="mt-3 aspect-auto h-[84px] w-full">
                  <LineChart data={points} margin={{ left: 4, right: 8, top: 8, bottom: 4 }}>
                    <YAxis hide domain={["auto", "auto"]} />
                    <ChartTooltip content={<ChartTooltipContent labelFormatter={(_, p) => day(p?.[0]?.payload?.date)} formatter={v => aud(Number(v))} />} />
                    <Line dataKey="unitPrice" type="monotone" stroke="var(--color-unitPrice)" strokeWidth={2.5} dot={false} activeDot={{ r: 5 }} />
                  </LineChart>
                </ChartContainer>
              )}
            <p className="mt-1 flex justify-between gap-2 text-[14px] text-[#6a6a6a]"><span>{points.length >= 2 ? day(points[0].date, false) : ""}</span><span>{row.lastDate ? `Last bought ${day(row.lastDate, false)} · ` : ""}{row.buyCount} {row.buyCount === 1 ? "time" : "times"}</span></p>
          </div>

          <Accordion type="multiple" className="mt-1">
            <Fold value="details" title="Name and details" summary={[row.name, row.unit && `unit ${row.unit}`].filter(Boolean).join(" · ")}>
              <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
                <F label="Our name" hint="What the shop calls it."><Input className={fieldCls} value={nickname} onChange={e => setNickname(e.target.value)} placeholder="e.g. Glove Small" data-testid="input-product-nickname" /></F>
                <F label="Supplier's name"><Input className={fieldCls} value={name} onChange={e => setName(e.target.value)} data-testid="input-product-name" /></F>
                <F label="Brand"><Input className={fieldCls} value={brand} onChange={e => setBrand(e.target.value)} placeholder="e.g. Birch & Waite" /></F>
                <F label="Unit"><Input className={fieldCls} value={unit} onChange={e => setUnit(e.target.value)} placeholder="e.g. EA, KG, CTN" /></F>
                <F className="sm:col-span-2" label="Supplier's item code" hint="The order robot finds the item by this code."><Input className={fieldCls} value={sku} onChange={e => setSku(e.target.value)} placeholder="e.g. FWASCUTTX1" data-testid="input-product-sku" /></F>
                <F className="sm:col-span-2" label={`Pack size (in 1 ${unit || "unit"})`}
                  hint={row.packAuto ? "Auto: read from the invoice name. Fix it here if it is wrong." : packQty ? "Typed by you. Clear it to go back to the size read from the name." : "The invoice shows no size. Add one to compare by price per 100 g."}>
                  <span className="flex gap-2">
                    <Input className={`${fieldCls} min-w-0 flex-1`} inputMode="decimal" value={packQty} onChange={e => setPackQty(e.target.value)} placeholder="e.g. 400" data-testid="input-pack-qty" />
                    <Select value={packUnit} onValueChange={v => setPackUnit(v as SizeUnit)}>
                      <SelectTrigger className={`${fieldCls} w-28 shrink-0`} aria-label="Pack size unit"><SelectValue /></SelectTrigger>
                      <SelectContent>{SIZE_UNITS.map(([v, l]) => <SelectItem key={v} value={v}>{l}</SelectItem>)}</SelectContent>
                    </Select>
                  </span>
                </F>
              </div>
              {row.source === "manual" && <p className="text-[12.5px] text-[#6a6a6a]">Added by hand.</p>}
            </Fold>

            <Fold value="staff" title="How staff order it" summary={row.conv.staffPer ? `In ${row.conv.staffUnit || "staff units"} · 1 ${supplierUnit} = ${row.conv.staffPer} ${row.conv.staffUnit ?? ""}`.trim() : "Same unit as the invoice"}>
              <p className="text-[13px] leading-snug text-[#6a6a6a]">Only when staff count it differently from the supplier. Leave empty to order in the invoice unit.</p>
              <div className="grid grid-cols-2 gap-3">
                <F label="Staff order in"><Input className={fieldCls} value={staffUnit} onChange={e => setStaffUnit(e.target.value)} placeholder="Fillet" data-testid="input-staff-unit" /></F>
                <F label="Supplier sells in"><Input className={fieldCls} value={orderUnit} onChange={e => setOrderUnit(e.target.value)} placeholder="Fish" data-testid="input-order-unit" /></F>
              </div>
              <div className="flex items-center gap-2.5 text-[16px] text-[#222222]">
                <span className="min-w-0 truncate">1 {orderUnit.trim() || "supplier unit"} =</span>
                <Input className={`${fieldCls} w-24 shrink-0 text-center`} value={staffPer} onChange={e => setStaffPer(e.target.value)} inputMode="decimal" placeholder="2" aria-label={`How many ${staffUnit.trim() || "staff units"} in 1 ${orderUnit.trim() || "supplier unit"}`} data-testid="input-staff-per" />
                <span className="min-w-0 truncate">{staffUnit.trim() || "staff units"}</span>
              </div>
              <label className="flex min-h-11 items-center gap-3 text-[15px] text-[#222222]"><Checkbox className="h-5 w-5" checked={weighed} onCheckedChange={v => setWeighed(v === true)} data-testid="checkbox-weighed" />Billed by weight (kg)</label>
              {(weighed || unitKg.trim() !== "") && (
                <F label={`Average weight of 1 ${orderUnit.trim() || "supplier unit"} (kg)`}><Input className={fieldCls} value={unitKg} onChange={e => setUnitKg(e.target.value)} inputMode="decimal" placeholder="4.5" disabled={!weighed} data-testid="input-unit-kg" /></F>
              )}
            </Fold>

            <Fold value="history" title="Price history" summary={`${history.length} ${history.length === 1 ? "record" : "records"} · add a price by hand`}>
              {history.length > 0 && <p className="text-[13px] text-[#6a6a6a]">Prices include GST.</p>}
              <ul data-testid="list-price-history">
                {[...history].reverse().slice(0, allHistory ? undefined : 20).map(h => (
                  <li key={h.id} className="flex items-start justify-between gap-3 border-b border-[#eeeeee] py-2.5">
                    <span className="min-w-0">
                      <span className="block text-[15px] text-[#222222]">{day(h.date)}</span>
                      <span className="block break-words text-[12.5px] leading-snug text-[#6a6a6a]">{[h.source === "manual" ? "By hand" : `Invoice ${h.invoiceNumber ?? ""}`.trim(), h.note].filter(Boolean).join(" · ")}</span>
                    </span>
                    <span className="shrink-0 text-right">
                      <span className="block text-[15px] font-semibold tabular-nums text-[#222222]">{aud(h.unitPrice)}</span>
                      <span className="block text-[12.5px] text-[#6a6a6a]">{[h.qty != null && `${h.qty} ${h.unit ?? ""}`.trim(), h.store].filter(Boolean).join(" · ")}</span>
                    </span>
                  </li>
                ))}
              </ul>
              {!allHistory && history.length > 20 && <button type="button" className={quietBtn} onClick={() => setAllHistory(true)} data-testid="button-history-all">Show all {history.length}</button>}
              {!addingPrice
                ? <button type="button" className={quietBtn} onClick={() => setAddingPrice(true)} data-testid="button-manual-price-open"><Plus className="mr-1.5 h-4 w-4" />Add a price by hand</button>
                : (
                  <div className="space-y-3 rounded-[20px] bg-[#f7f7f7] p-4" data-testid="form-manual-price">
                    <div className="grid grid-cols-2 gap-3">
                      <F label="Price"><Input className={`${fieldCls} bg-white`} inputMode="decimal" value={price} onChange={e => setPrice(e.target.value)} placeholder="12.50" data-testid="input-manual-price" /></F>
                      <F label="Date"><Input className={`${fieldCls} block min-w-0 appearance-none bg-white`} type="date" value={date} onChange={e => setDate(e.target.value)} data-testid="input-manual-date" /></F>
                    </div>
                    <F label="Note (optional)"><Input className={`${fieldCls} bg-white`} value={note} onChange={e => setNote(e.target.value)} placeholder="e.g. phone quote" /></F>
                    <button type="button" disabled={busy} onClick={addPrice} className="flex h-12 w-full items-center justify-center rounded-full bg-[#222222] text-[16px] font-semibold text-white disabled:opacity-50" data-testid="button-manual-price-add">Add price</button>
                  </div>
                )}
            </Fold>

            <Fold value="group" title="Compare with similar" summary={row.groupName ? `Group: ${row.groupName}${sib ? ` · ${sib.items.length - 1} other ${sib.items.length === 2 ? "product" : "products"}` : ""}` : "Not in a group"}>
              <F label="Group" hint="The same item from different suppliers.">
                <Select value={groupId} onValueChange={setGroupId}>
                  <SelectTrigger className={fieldCls} aria-label="Group" data-testid="select-product-group"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">No group</SelectItem>
                    {groups.map(g => <SelectItem key={g.id} value={g.id}>{g.name}</SelectItem>)}
                    <SelectItem value="new">New group…</SelectItem>
                  </SelectContent>
                </Select>
              </F>
              {groupId === "new" && <F label="New group's name"><Input className={fieldCls} value={newGroup} onChange={e => setNewGroup(e.target.value)} placeholder="e.g. Mayonnaise" /></F>}
              {sib && <GroupPick data={sib} productId={id} storeId={storeId} storeName={storeName} queryKey={sibKey} />}
            </Fold>

            <Fold value="hide" title="Hide from lists" summary={[hidden ? "Hidden" : "Shown now", fee && "fee line"].filter(Boolean).join(" · ")}>
              <label className="flex min-h-12 items-center justify-between gap-4 text-[15px] text-[#222222]"><span>Hide this product<span className="block text-[12.5px] leading-snug text-[#6a6a6a]">Gone from this page and the order screen. Its prices are kept.</span></span><Switch checked={hidden} onCheckedChange={setHidden} data-testid="switch-product-hidden" /></label>
              <label className="flex min-h-12 items-center justify-between gap-4 text-[15px] text-[#222222]"><span>Fee line, not a product<span className="block text-[12.5px] leading-snug text-[#6a6a6a]">Delivery, surcharge, subscription and the like.</span></span><Switch checked={fee} onCheckedChange={setFee} data-testid="switch-product-fee" /></label>
            </Fold>
          </Accordion>
        </div>
        <div className="sticky bottom-0 bg-white px-[22px] pt-2" style={{ paddingBottom: "calc(env(safe-area-inset-bottom) + 16px)" }}>
          {dirty
            ? <button type="button" disabled={busy} onClick={save} className="flex h-[52px] w-full items-center justify-center rounded-full bg-[#ef4444] text-[16.5px] font-semibold text-white disabled:opacity-50" data-testid="button-product-save">{busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Save changes</button>
            : <button type="button" disabled={busy} onClick={onClose} className="h-[52px] w-full rounded-full bg-[#f1f1f1] text-[16.5px] font-semibold text-[#222222]" data-testid="button-product-done">Done</button>}
        </div>
      </SheetContent>
      {viewPhoto && row.photoUrl && <PhotoView url={row.photoUrl} name={shownName(row)} busy={uploading} onChange={() => photoInput.current?.click()} onClose={() => setViewPhoto(false)} />}
    </Sheet>
  );
}

/** One-line size entry for a product whose invoice has no size. */
function SizeEntry({ productId, onSaved }: { productId: string; onSaved: () => void }) {
  const { toast } = useToast();
  const [qty, setQty] = useState(""); const [unit, setUnit] = useState<SizeUnit>("g"); const [busy, setBusy] = useState(false);
  const save = async () => {
    if (!(Number(qty) > 0)) { toast({ title: "Type the size as a number", variant: "destructive" }); return; }
    setBusy(true);
    try { await apiRequest("PATCH", `/api/products/${productId}`, { pack: fromBox(qty, unit) }); invalidateProducts(); onSaved(); }
    catch (e) { fail(toast, "Could not save")(e); }
    finally { setBusy(false); }
  };
  return (
    <div className="mt-2">
      <p className="mb-1.5 text-[12.5px] text-[#b45309]">No size yet — add it to compare.</p>
      <div className="flex items-center gap-2">
        <Input className={`${fieldCls} h-11 min-w-0 flex-1 bg-white`} inputMode="decimal" value={qty} onChange={e => setQty(e.target.value)} placeholder="e.g. 400" aria-label="Pack size" />
        <Select value={unit} onValueChange={v => setUnit(v as SizeUnit)}>
          <SelectTrigger className={`${fieldCls} h-11 w-24 shrink-0 bg-white`} aria-label="Size unit"><SelectValue /></SelectTrigger>
          <SelectContent>{SIZE_UNITS.map(([v, l]) => <SelectItem key={v} value={v}>{l}</SelectItem>)}</SelectContent>
        </Select>
        <button type="button" className="h-11 shrink-0 rounded-full bg-[#222222] px-4 text-[14.5px] font-semibold text-white disabled:opacity-50" disabled={busy || !qty} onClick={save}>{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : "Save"}</button>
      </div>
    </div>
  );
}

/** Same-group goods side by side; the owner stars the one this store should order. */
function GroupPick({ data, productId, storeId, storeName, queryKey }: { data: NonNullable<Siblings>; productId: string; storeId: string; storeName: string; queryKey: string }) {
  const { toast } = useToast();
  const [saving, setSaving] = useState<string | null>(null);
  const prices = data.items.map(p => p.perUnitPrice).filter((v): v is number => v != null);
  const units = new Set(data.items.filter(p => p.perUnitPrice != null).map(p => p.pack?.unit));
  const cheapest = prices.length >= 2 && units.size === 1 ? Math.min(...prices) : null;
  const pick = async (pid: string | null) => {
    setSaving(pid ?? data.pickId);
    try {
      await apiRequest("PUT", `/api/product-groups/${data.groupId}/pick`, { storeId, productId: pid });
      await queryClient.invalidateQueries({ queryKey: [queryKey] });
    } catch (e) { fail(toast, "Could not save")(e); }
    finally { setSaving(null); }
  };
  return (
    <div className="space-y-2" data-testid="group-pick">
      <p className="text-[13px] leading-snug text-[#6a6a6a]">In {data.groupName} — star the one {storeName} should order.</p>
      {data.items.map(p => {
        const on = data.pickId === p.id;
        return (
          <div key={p.id} className={`rounded-2xl border p-3 ${on ? "border-[#222222] bg-[#f7f7f7]" : "border-[#eeeeee]"}`}>
            <div className="min-w-0">
              <p className="text-[15px] font-semibold leading-snug text-[#222222]">{shownName(p)}{p.id === productId && <span className="text-xs font-normal text-[#6a6a6a]"> (this one)</span>}{cheapest != null && p.perUnitPrice === cheapest && <Cheapest />}</p>
              <p className="mt-0.5 text-[13px] leading-snug text-[#6a6a6a]">
                {[p.supplierShort, packText(p.pack), `${aud(p.lastPrice)}${p.unit ? `/${p.unit}` : ""}`].filter(Boolean).join(" · ")}
                {perLabel(p.lastPrice, p.pack) && <b className="font-medium text-[#222222]"> · {perLabel(p.lastPrice, p.pack)}</b>}
              </p>
              {!p.pack && <SizeEntry productId={p.id} onSaved={() => queryClient.invalidateQueries({ queryKey: [queryKey] })} />}
            </div>
            <button type="button" disabled={saving !== null} aria-pressed={on} onClick={() => pick(on ? null : p.id)} data-testid={`button-pick-${p.id}`}
              className={`mt-2.5 flex h-10 items-center gap-1.5 rounded-full px-4 text-[14.5px] font-semibold disabled:opacity-50 ${on ? "bg-[#222222] text-white" : "border-[1.5px] border-[#dddddd] bg-white text-[#222222]"}`}>
              {saving === p.id ? <Loader2 className="h-4 w-4 animate-spin" /> : <Star className="h-4 w-4" fill={on ? "currentColor" : "none"} />}{on ? "Recommended" : "Recommend"}
            </button>
          </div>
        );
      })}
    </div>
  );
}

const Cheapest = () => <span className="ml-1.5 rounded-[10px] bg-[#e7f6ec] px-2 py-0.5 text-[12px] font-semibold text-[#15803d]">Cheapest</span>;

function AddProductDialog({ suppliers, storeId, storeName, onClose }: { suppliers: Supplier[]; storeId: string; storeName: string; onClose: () => void }) {
  const { toast } = useToast();
  const [supplierId, setSupplierId] = useState("");
  const [name, setName] = useState(""); const [brand, setBrand] = useState(""); const [unit, setUnit] = useState("");
  const [price, setPrice] = useState(""); const [date, setDate] = useState("");
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    if (!supplierId || !name.trim()) { toast({ title: "Choose a supplier and type a name", variant: "destructive" }); return; }
    setBusy(true);
    try {
      await apiRequest("POST", "/api/products", { supplierId, name, brand, unit, price: price === "" ? null : Number(price), priceDate: date || null, storeId: storeId || null });
      invalidateProducts(); queryClient.invalidateQueries({ predicate: q => String(q.queryKey[0]).startsWith("/api/ordering") }); toast({ title: "Product added" }); onClose();
    } catch (e) { fail(toast, "Could not add it")(e); }
    finally { setBusy(false); }
  };
  return (
    <Dialog open onOpenChange={o => { if (!o && !busy) onClose(); }}>
      <DialogContent className="max-w-md">
        <DialogHeader><DialogTitle>Add a product</DialogTitle></DialogHeader>
        <p className="text-xs text-muted-foreground">For a product from a supplier whose invoices do not reach Crew (for example Yangzi River, Cn Paultry).{storeName ? ` With a price, it also shows on the ${storeName} order screen.` : ""}</p>
        <div className="space-y-3">
          <div>
            <Label>Supplier</Label>
            <Select value={supplierId} onValueChange={setSupplierId}>
              <SelectTrigger data-testid="select-add-product-supplier"><SelectValue placeholder="Choose a supplier" /></SelectTrigger>
              <SelectContent>{suppliers.map(s => <SelectItem key={s.id} value={s.id}>{s.name}</SelectItem>)}</SelectContent>
            </Select>
          </div>
          <div><Label>Name</Label><Input value={name} onChange={e => setName(e.target.value)} placeholder="e.g. Soy sauce 1.8L" /></div>
          <div className="grid grid-cols-2 gap-2">
            <div><Label>Brand</Label><Input value={brand} onChange={e => setBrand(e.target.value)} /></div>
            <div><Label>Unit</Label><Input value={unit} onChange={e => setUnit(e.target.value)} placeholder="e.g. EA, CTN" /></div>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div><Label>Price (incl. GST, optional)</Label><Input inputMode="decimal" value={price} onChange={e => setPrice(e.target.value)} /></div>
            <div><Label>Date</Label><Input type="date" value={date} onChange={e => setDate(e.target.value)} /></div>
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" disabled={busy} onClick={onClose}>Cancel</Button>
          <Button disabled={busy} onClick={submit} data-testid="button-add-product-confirm">{busy ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : null}Add</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

const card = "rounded-[20px] bg-[#f7f7f7] px-4 py-3.5";
const cardRow = "flex w-full items-center gap-3 border-t border-[#e9e9e9] py-2.5 text-left";

// Item groups: the same item across brands/suppliers, compared per 100 g / 100 ml / each.
function GroupsView({ storeId, onOpen }: { storeId?: string; onOpen: (p: ProductRow) => void }) {
  const { toast } = useToast();
  const qs = storeId ? `?storeId=${storeId}` : "";
  const { data: groups = [], isLoading } = useQuery<Group[]>({ queryKey: [`/api/product-groups${qs}`] });
  const { data: suggestions = [] } = useQuery<Suggestion[]>({ queryKey: [`/api/product-groups/suggestions${qs}`] });
  const [pick, setPick] = useState<Suggestion | null>(null);
  const [pickName, setPickName] = useState("");
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [target, setTarget] = useState("new"); // "new" or an existing group id
  const [busy, setBusy] = useState(false);
  const [renaming, setRenaming] = useState<Group | null>(null);
  const [newName, setNewName] = useState("");
  const [deleting, setDeleting] = useState<Group | null>(null);
  const [showHidden, setShowHidden] = useState(false);
  const [sheet, setSheet] = useState<Group | "new" | null>(null); // the tick-the-products sheet: a new group, or more products for one
  const [fresh, setFresh] = useState<string | null>(null); // the group just made or added to: first and outlined until the tab is left
  const { data: allGroups = [] } = useQuery<Group[]>({ queryKey: ["/api/product-groups"] });
  const { data: hiddenWords = [] } = useQuery<string[]>({ queryKey: ["/api/product-groups/suggestions/hidden"] });
  const word = (w: string) => w.charAt(0) + w.slice(1).toLowerCase();
  const free = (sg: Suggestion) => sg.items.filter(i => !i.groupId);

  const createFrom = async () => {
    if ((target === "new" && !pickName.trim()) || picked.size < 1) { toast({ title: "Give the group a name and tick the products", variant: "destructive" }); return; }
    setBusy(true);
    try {
      if (target === "new") {
        await apiRequest("POST", "/api/product-groups", { name: pickName.trim(), productIds: Array.from(picked) });
        toast({ title: "Group made", description: `${pickName.trim()} · ${picked.size} products` });
      } else {
        for (const id of Array.from(picked)) await apiRequest("PATCH", `/api/products/${id}`, { groupId: target });
        toast({ title: "Added to the group", description: `${allGroups.find(g => g.id === target)?.name ?? ""} · ${picked.size} products` });
      }
      invalidateProducts(); setPick(null);
    } catch (e) { fail(toast, "Could not group them")(e); invalidateProducts(); }
    finally { setBusy(false); }
  };
  const setHidden = async (w: string, hidden: boolean) => {
    try { await apiRequest("POST", "/api/product-groups/suggestions/hidden", { word: w, hidden }); invalidateProducts(); if (hidden) setPick(null); }
    catch (e) { fail(toast, hidden ? "Could not hide it" : "Could not bring it back")(e); }
  };
  const rename = async () => {
    const g = renaming, name = newName.trim();
    if (!g || !name) return;
    if (name === g.name) { setRenaming(null); return; }
    setBusy(true);
    try { await apiRequest("PATCH", `/api/product-groups/${g.id}`, { name }); invalidateProducts(); setRenaming(null); }
    catch (e) { fail(toast, "Could not rename it")(e); }
    finally { setBusy(false); }
  };
  const remove = async () => {
    const g = deleting;
    if (!g) return;
    try { await apiRequest("DELETE", `/api/product-groups/${g.id}`); invalidateProducts(); }
    catch (e) { fail(toast, "Could not delete it")(e); }
    finally { setDeleting(null); }
  };

  return (
    <div data-testid="view-compare">
      <div className="mt-3.5 flex items-center gap-3">
        <p className="min-w-0 flex-1 text-[13.5px] leading-snug text-[#6a6a6a]">Same item from different suppliers, by price per 100{"\u00a0"}g or each.</p>
        <button type="button" disabled={!storeId} onClick={() => setSheet("new")} className="flex h-11 shrink-0 items-center gap-1.5 rounded-full bg-[#222222] pl-3.5 pr-4 text-[15px] font-semibold text-white disabled:opacity-50" data-testid="button-new-group"><Plus className="h-[18px] w-[18px]" aria-hidden />New group</button>
      </div>
      <div className="grid items-start gap-3 pt-3 md:grid-cols-2">
        {isLoading ? <p className="text-[14px] text-[#6a6a6a]">Loading…</p>
          : groups.length === 0 ? <p className="text-[14px] text-[#6a6a6a]">No groups yet. Tap New group, or use an idea below.</p>
          : [...groups].sort((a, b) => +(b.id === fresh) - +(a.id === fresh)).map(g => {
            const priced = g.items.filter(i => i.perUnitPrice != null);
            const best = priced[0]?.perUnitPrice ?? null;
            const units = new Set(priced.map(i => i.pack?.unit));
            return (
              <section key={g.id} className={`${card} ${g.id === fresh ? "ring-2 ring-[#222222]" : ""}`} data-testid={`card-group-${g.id}`}>
                <div className="flex items-center gap-2 pb-2.5">
                  <h2 className="min-w-0 flex-1 truncate text-[16px] font-bold text-[#222222]">{g.name}</h2>
                  <span className="text-[13px] text-[#6a6a6a]">{g.items.length} {g.items.length === 1 ? "product" : "products"}</span>
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild><button type="button" aria-label={`Rename or delete ${g.name}`} className="-mr-1.5 grid h-8 w-8 place-items-center rounded-full text-[#6a6a6a]" data-testid={`button-group-menu-${g.id}`}><MoreHorizontal className="h-[18px] w-[18px]" /></button></DropdownMenuTrigger>
                    <DropdownMenuContent align="end">
                      <DropdownMenuItem onSelect={() => { setNewName(g.name); setRenaming(g); }}>Rename</DropdownMenuItem>
                      <DropdownMenuItem onSelect={() => setDeleting(g)}>Delete group</DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                </div>
                {units.size > 1 && <p className="pb-2 text-[12.5px] leading-snug text-[#b45309]">Sizes are mixed here (weight, volume, each), so no cheapest is marked. Set matching pack sizes inside the products.</p>}
                {g.items.map(i => (
                  <button key={i.id} type="button" className={`${cardRow} ${i.hidden ? "opacity-55" : ""}`} onClick={() => onOpen(i)} data-testid={`row-group-item-${i.id}`}>
                    <span className="min-w-0 flex-1">
                      <b className="block text-[14.5px] font-semibold text-[#222222]">{shownName(i)}{best != null && i.perUnitPrice === best && units.size === 1 && priced.length > 1 && <Cheapest />}</b>
                      <span className="block truncate text-[13px] text-[#6a6a6a]">{[i.supplierShort, packText(i.pack), aud(i.lastPrice), i.hidden && "Hidden"].filter(Boolean).join(" · ")}</span>
                    </span>
                    <span className={`shrink-0 text-right ${perLabel(i.lastPrice, i.pack) ? "text-[15px] font-semibold text-[#222222]" : "text-[13px] text-[#6a6a6a]"}`}>{perLabel(i.lastPrice, i.pack) ?? "No size"}</span>
                  </button>
                ))}
                <button type="button" className={`${cardRow} -mb-1 gap-2 text-[14.5px] font-semibold text-[#222222]`} onClick={() => setSheet(g)} data-testid={`button-group-add-${g.id}`}><Plus className="h-[18px] w-[18px]" aria-hidden />Add products</button>
              </section>
            );
          })}
      </div>

      {(suggestions.length > 0 || hiddenWords.length > 0) && (
        <section className={`${card} mt-3 md:max-w-[calc(50%-0.375rem)]`} data-testid="card-suggestions">
          <div className="flex items-center justify-between pb-2.5">
            <h2 className="text-[16px] font-bold text-[#222222]">Could be the same item</h2>
            <span className="text-[13px] text-[#6a6a6a]">{suggestions.length} {suggestions.length === 1 ? "idea" : "ideas"}</span>
          </div>
          {suggestions.slice(0, 30).map(sg => (
            <button key={sg.word} type="button" className={cardRow} data-testid={`button-suggest-${sg.word}`}
              onClick={() => { setPick(sg); setTarget("new"); setPickName(word(sg.word)); setPicked(new Set(free(sg).map(i => i.id))); }}>
              <span className="min-w-0 flex-1">
                <b className="block text-[14.5px] font-semibold text-[#222222]">{word(sg.word)}</b>
                <span className="block text-[13px] text-[#6a6a6a]">{sg.items.length} {sg.items.length === 1 ? "product has this word" : "products look alike"}{free(sg).length < sg.items.length ? ` · ${free(sg).length} not grouped yet` : ""}</span>
              </span>
              <ChevronRight className="h-5 w-5 shrink-0 text-[#b0b0b0]" />
            </button>
          ))}
          {hiddenWords.length > 0 && <>
            <button type="button" className={`${cardRow} text-[13px] text-[#6a6a6a]`} aria-expanded={showHidden} onClick={() => setShowHidden(v => !v)} data-testid="button-hidden-ideas">
              <span className="flex-1">Hidden ideas · {hiddenWords.length}</span><ChevronDown className={`h-4 w-4 transition-transform ${showHidden ? "rotate-180" : ""}`} />
            </button>
            {showHidden && <div className="flex flex-wrap gap-1.5 pb-1">
              {hiddenWords.map(w => <button key={w} type="button" onClick={() => setHidden(w, false)} title="Show this idea again" className="flex h-8 items-center gap-1.5 rounded-full border border-[#dddddd] bg-white px-3 text-[13px] text-[#222222]">{word(w)}<RotateCcw className="h-3.5 w-3.5 text-[#6a6a6a]" aria-label="show again" /></button>)}
            </div>}
          </>}
        </section>
      )}

      {sheet && storeId && <GroupSheet key={sheet === "new" ? "new" : sheet.id} storeId={storeId} group={sheet === "new" ? null : sheet} names={allGroups.map(g => g.name)} onClose={() => setSheet(null)} onDone={setFresh} />}

      <Dialog open={pick !== null} onOpenChange={o => { if (!o && !busy) setPick(null); }}>
        <DialogContent className="max-h-[85vh] max-w-lg overflow-y-auto">
          <DialogHeader><DialogTitle>Group these products</DialogTitle></DialogHeader>
          <div className="space-y-3">
            <div>
              <Label>Which group?</Label>
              <Select value={target} onValueChange={setTarget}>
                <SelectTrigger data-testid="select-group-target"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="new">New group…</SelectItem>
                  {allGroups.map(g => <SelectItem key={g.id} value={g.id}>{g.name} ({g.items.length})</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            {target === "new" && <div><Label>Group name</Label><Input value={pickName} onChange={e => setPickName(e.target.value)} /></div>}
            <p className="text-xs text-muted-foreground">Keep only the ones that are the same item; untick the rest.</p>
            <div className="space-y-1.5">
              {pick?.items.map(i => (
                <label key={i.id} className={`flex items-start gap-2 text-sm ${i.groupId ? "opacity-50" : "cursor-pointer"}`}>
                  <Checkbox className="mt-0.5" disabled={!!i.groupId} checked={picked.has(i.id)} onCheckedChange={v => setPicked(prev => { const n = new Set(prev); v ? n.add(i.id) : n.delete(i.id); return n; })} />
                  <span>{shownName(i)} <span className="text-xs text-muted-foreground">· {[i.supplierShort, packText(i.pack), perLabel(i.lastPrice, i.pack)].filter(Boolean).join(" · ")}</span>
                    {i.groupId && <span className="ml-1 text-xs">· already in "{i.groupName}"</span>}</span>
                </label>
              ))}
            </div>
          </div>
          <DialogFooter className="gap-2 sm:justify-between">
            <Button variant="ghost" disabled={busy} onClick={() => pick && setHidden(pick.word, true)} data-testid="button-suggest-hide">Hide this idea</Button>
            <div className="flex gap-2">
              <Button variant="outline" disabled={busy} onClick={() => setPick(null)}>Cancel</Button>
              <Button disabled={busy || picked.size === 0} onClick={createFrom} data-testid="button-group-create">{busy ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : null}{target === "new" ? "Make group" : "Add to group"} ({picked.size})</Button>
            </div>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={renaming !== null} onOpenChange={o => { if (!o && !busy) setRenaming(null); }}>
        <DialogContent className="max-w-sm">
          <DialogHeader><DialogTitle>Rename group</DialogTitle></DialogHeader>
          <form onSubmit={e => { e.preventDefault(); rename(); }} className="space-y-4">
            <div><Label htmlFor="group-name">Group name</Label><Input id="group-name" autoFocus value={newName} onChange={e => setNewName(e.target.value)} data-testid="input-group-rename" /></div>
            <DialogFooter>
              <Button type="button" variant="outline" disabled={busy} onClick={() => setRenaming(null)}>Cancel</Button>
              <Button type="submit" disabled={busy || !newName.trim()} data-testid="button-group-rename">Save</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <AlertDialog open={deleting !== null} onOpenChange={o => { if (!o) setDeleting(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete the group "{deleting?.name}"?</AlertDialogTitle>
            <AlertDialogDescription>The products stay; they are only taken out of the group.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={remove} data-testid="button-group-delete">Delete group</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

/** Tick products into a group: a new one (name + at least two), or more for an existing one. A product is in one group at a time, so a ticked one leaves its old group. */
function GroupSheet({ storeId, group, names, onClose, onDone }: { storeId: string; group: Group | null; names: string[]; onClose: () => void; onDone: (groupId: string) => void }) {
  const { toast } = useToast();
  const phone = useIsMobile();
  useBackCloses(onClose);
  // the picked store's products, hidden ones and fee lines left out (the list's own defaults)
  const { data: products = [], isLoading } = useQuery<ProductRow[]>({ queryKey: [`/api/products?storeId=${storeId}`] });
  const [name, setName] = useState("");
  const [q, setQ] = useState("");
  const [ticked, setTicked] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const found = useMemo(() => products
    .filter(p => p.groupId !== group?.id)
    .filter(p => { const hay = [p.name, p.nickname, p.brand, p.supplierName, p.supplierShort, p.sku].join(" ").toLowerCase(); return words.every(w => hay.includes(w)); })
    .sort((a, b) => shownName(a).localeCompare(shownName(b))), [products, group?.id, q]);
  const MAX = 60; // enough to scroll; the search finds the rest
  const taken = !group && names.some(n => n.trim().toLowerCase() === name.trim().toLowerCase());
  const need = group ? 1 : 2;
  const why = !group && !name.trim() ? "Give the group a name" : taken ? `There is already a group called "${name.trim()}". Use Add products on it.`
    : ticked.size < need ? (group ? "Tick the products to add" : "Tick at least two products") : null;
  const save = async () => {
    const rows = products.filter(p => ticked.has(p.id));
    const before = rows.map(p => ({ id: p.id, groupId: p.groupId })); // where each one was, for Undo
    const label = group?.name ?? name.trim();
    setBusy(true);
    try {
      const gid = group ? group.id : (await (await apiRequest("POST", "/api/product-groups", { name: label, productIds: before.map(b => b.id) })).json()).id as string;
      if (group) await apiRequest("PUT", "/api/product-groups/members", { moves: before.map(b => ({ id: b.id, groupId: gid })) });
      await invalidateProducts(); onDone(gid); onClose();
      const undo = async () => {
        try { await apiRequest("PUT", "/api/product-groups/members", { moves: before, dropGroupId: group ? null : gid }); await invalidateProducts(); toast({ title: "Put back as it was" }); }
        catch (e) { fail(toast, "Could not undo it")(e); }
      };
      toast({ title: group ? `Added ${rows.length} ${rows.length === 1 ? "product" : "products"} to ${label}` : `Grouped ${rows.length} products as ${label}`,
        duration: 10000, // long enough to read the group and reach Undo on a phone (the default is 5 s)
        action: <ToastAction altText="Undo" onClick={undo} data-testid="button-group-undo">Undo</ToastAction> });
    } catch (e) { fail(toast, "Could not group them")(e); invalidateProducts(); }
    finally { setBusy(false); }
  };
  return (
    <Sheet open onOpenChange={o => { if (!o && !busy) onClose(); }}>
      <SheetContent side={phone ? "bottom" : "right"} className={`flex flex-col gap-0 p-0 [&>button]:right-3 [&>button]:top-4 [&>button]:grid [&>button]:h-10 [&>button]:w-10 [&>button]:place-items-center ${phone ? "h-[92dvh] rounded-t-[28px] border-0" : "w-full sm:max-w-md"}`} data-testid="sheet-group">
        <div className="px-5 pt-5">
          <SheetTitle className="pr-10 text-[22px] font-bold text-[#222222]">{group ? `Add to ${group.name}` : "New group"}</SheetTitle>
          <SheetDescription className="sr-only">Tick the products that are the same item from different suppliers.</SheetDescription>
          {!group && <F label="Group name" className="mt-3"><Input value={name} onChange={e => setName(e.target.value)} maxLength={60} placeholder="e.g. Ginger" className={fieldCls} data-testid="input-group-name" /></F>}
          <label className="relative mt-3 block">
            <Search className="pointer-events-none absolute left-4 top-1/2 h-[18px] w-[18px] -translate-y-1/2 text-[#6a6a6a]" aria-hidden />
            <Input value={q} onChange={e => setQ(e.target.value)} placeholder="Search products" aria-label="Search products" className={`${fieldCls} rounded-full pl-11`} data-testid="input-group-search" />
          </label>
        </div>
        <div className="mt-2 min-h-0 flex-1 overflow-y-auto px-5" role="group" aria-label="Products">
          {isLoading ? <p className="py-4 text-[14px] text-[#6a6a6a]">Loading…</p>
            : found.length === 0 ? <p className="py-4 text-[14px] text-[#6a6a6a]">{q.trim() ? "No product matches." : "No products to add."}</p>
            : found.slice(0, MAX).map(p => {
              const on = ticked.has(p.id);
              return (
                <button key={p.id} type="button" role="checkbox" aria-checked={on} className="flex w-full items-center gap-3 border-b border-[#eeeeee] py-2.5 text-left"
                  onClick={() => setTicked(prev => { const n = new Set(prev); on ? n.delete(p.id) : n.add(p.id); return n; })} data-testid={`row-group-pick-${p.id}`}>
                  <Pic url={p.photoUrl} />
                  <span className="min-w-0 flex-1">
                    <b className="block truncate text-[15px] font-semibold text-[#222222]">{shownName(p)}</b>
                    <span className="block truncate text-[13px] text-[#6a6a6a]">{[p.supplierShort, packText(p.pack) ?? p.unit, p.lastPrice == null ? null : aud(p.lastPrice)].filter(Boolean).join(" · ")}</span>
                    {p.groupId && <span className="block truncate text-[13px] text-[#6a6a6a]">Now in "{p.groupName}" · will move here</span>}
                  </span>
                  <span className={`grid h-7 w-7 shrink-0 place-items-center rounded-full border-2 ${on ? "border-[#222222] bg-[#222222] text-white" : "border-[#cfcfcf] text-transparent"}`}><Check className="h-4 w-4" strokeWidth={3} aria-hidden /></span>
                </button>
              );
            })}
          {found.length > MAX && <p className="py-3 text-[13px] text-[#6a6a6a]">Showing {MAX} of {found.length}. Search to find the rest.</p>}
        </div>
        <div className="border-t border-[#eeeeee] px-5 pt-3" style={{ paddingBottom: "calc(env(safe-area-inset-bottom) + 16px)" }}>
          <p className={`pb-2.5 text-center text-[13.5px] ${why ? "text-[#b45309]" : "text-[#6a6a6a]"}`} aria-live="polite" data-testid="text-group-why">{why ?? "The same item from different suppliers"}</p>
          <button type="button" disabled={busy || !!why} onClick={save} className="flex h-[52px] w-full items-center justify-center gap-2 rounded-full bg-[#222222] text-[16px] font-semibold text-white disabled:bg-[#dddddd] disabled:text-[#8a8a8a]" data-testid="button-group-save">
            {busy && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}{group ? `Add ${ticked.size} ${ticked.size === 1 ? "product" : "products"}` : `Group ${ticked.size} ${ticked.size === 1 ? "product" : "products"}`}
          </button>
        </div>
      </SheetContent>
    </Sheet>
  );
}
