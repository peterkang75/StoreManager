import { Fragment, useMemo, useState } from "react";
import { onOrderList } from "@shared/orderQty";
import { useQuery } from "@tanstack/react-query";
import { CartesianGrid, Line, LineChart, XAxis, YAxis } from "recharts";
import { AdminLayout } from "@/components/layouts/AdminLayout";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { ChartContainer, ChartTooltip, ChartTooltipContent, type ChartConfig } from "@/components/ui/chart";
import { useToast } from "@/hooks/use-toast";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { Loader2, Plus, Search, TrendingDown, TrendingUp } from "lucide-react";
import type { Store, Supplier } from "@shared/schema";
import { formatPack, unitPriceLabel, type Pack, type PackUnit } from "@shared/packSize";
import { Checkbox } from "@/components/ui/checkbox";

type ProductRow = {
  id: string; supplierId: string; supplierName: string; name: string; nickname: string | null; photoUrl: string | null;
  conv: { staffUnit: string | null; staffPer: number | null; orderUnit: string | null; weighed: boolean; unitKg: number | null }; brand: string | null; sku: string | null;
  unit: string | null; kind: "goods" | "fee"; hidden: boolean; source: "invoice" | "manual";
  lastPrice: number | null; lastNote: string | null; lastDate: string | null; prevPrice: number | null; buyCount: number; avgQty: number | null; storeIds: string[]; lastOrdered: string | null; supplierLatest: string | null;
  groupId: string | null; groupName: string | null; pack: Pack | null; packAuto: boolean; perUnitPrice: number | null;
};
type Group = { id: string; name: string; items: ProductRow[] };
type Suggestion = { word: string; suppliers: number; items: ProductRow[] };

const perUnit = (p: ProductRow) => unitPriceLabel(p.lastPrice, p.pack) ?? "—";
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
const SIZE_UNITS: Array<[SizeUnit, string]> = [["g", "g"], ["kg", "kg"], ["ml", "ml"], ["L", "L"], ["ea", "개"]];
type PriceRow = {
  id: string; date: string; unitPrice: number | null; qty: number | null; unit: string | null; lineTotal: number | null;
  source: "invoice" | "manual"; note: string | null; invoiceNumber: string | null; store: string | null;
};

const aud = (n: number | null | undefined) => (n == null ? "—" : `$${n.toLocaleString("en-AU", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`);
const day = (d: string | null | undefined) => (d ? new Date(`${d}T00:00:00`).toLocaleDateString("ko-KR", { year: "numeric", month: "short", day: "numeric" }) : "—");
const pct = (last: number | null, prev: number | null) => (last == null || prev == null || prev === 0 ? null : ((last - prev) / prev) * 100);

function Change({ last, prev }: { last: number | null; prev: number | null }) {
  const p = pct(last, prev);
  if (p == null) return <span className="text-muted-foreground">—</span>;
  const up = p > 0;
  const Icon = up ? TrendingUp : TrendingDown;
  return (
    <span className={`inline-flex items-center gap-1 ${up ? "text-amber-700 dark:text-amber-300" : "text-emerald-700 dark:text-emerald-300"}`}
      title={`이전 단가 ${aud(prev)} → 지금 ${aud(last)}`}>
      <Icon className="h-3.5 w-3.5" aria-hidden />{up ? "인상" : "인하"} {Math.abs(p).toFixed(1)}%
    </span>
  );
}

export function AdminProducts() {
  const [q, setQ] = useState("");
  const [supplierId, setSupplierId] = useState("all");
  const [includeFees, setIncludeFees] = useState(false);
  const [includeHidden, setIncludeHidden] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [view, setView] = useState<"list" | "groups">("list");
  const [pickedStore, setPickedStore] = useState("");

  const { data: stores = [] } = useQuery<Store[]>({ queryKey: ["/api/stores"] });
  // only the two shops buy stock; the other "stores" are companies
  const productStores = ["Sushi", "Sandwich"].map(n => stores.find(s => s.active && s.name === n)).filter((s): s is Store => !!s);
  const storeId = pickedStore || productStores[0]?.id || "";
  const params = new URLSearchParams();
  if (q.trim()) params.set("q", q.trim());
  if (includeFees) params.set("includeFees", "true");
  if (includeHidden) params.set("includeHidden", "true");
  params.set("storeId", storeId);
  const { data: storeProducts = [], isLoading } = useQuery<ProductRow[]>({ queryKey: [`/api/products?${params.toString()}`], enabled: !!storeId });
  // supplier buttons = suppliers this store has bought from
  const storeSuppliers = Array.from(new Map(storeProducts.map(p => [p.supplierId, p.supplierName])).entries()).sort((a, b) => a[1].localeCompare(b[1]));
  const products = (supplierId === "all" ? storeProducts : storeProducts.filter(p => p.supplierId === supplierId))
    .slice().sort((a, b) => (b.lastDate ?? "").localeCompare(a.lastDate ?? "")); // newest purchase first, never-bought last
  // same rule as the order page (onOrderList): ordered within a month of ITS SUPPLIER's latest order, dates across both stores
  const isActive = (p: ProductRow) => onOrderList({ lastOrdered: p.lastOrdered, pinnedOn: null, notPicked: false }, { supplierLatest: p.supplierLatest ?? "", today: "", typed: false, anyway: false });
  const idle = products.filter(p => !isActive(p));
  const { data: suppliers = [] } = useQuery<Supplier[]>({ queryKey: ["/api/suppliers"] });
  const filtersOff = !q.trim() && supplierId === "all" && !includeHidden;
  const pill = (on: boolean) => `px-3 py-1.5 text-sm rounded-md border ${on ? "bg-primary text-primary-foreground border-primary" : "text-muted-foreground hover:text-foreground"}`;

  return (
    <AdminLayout title="Products">
      <div className="flex flex-col gap-4">
        <div className="flex flex-wrap items-center gap-3">
        <div className="flex gap-2">
          {productStores.map(s => (
            <button key={s.id} className={pill(storeId === s.id)} aria-pressed={storeId === s.id}
              onClick={() => { setPickedStore(s.id); setSupplierId("all"); }} data-testid={`button-product-store-${s.name}`}>{s.name}</button>
          ))}
        </div>
        <div className="inline-flex rounded-md border p-0.5" role="tablist">
          {([["list", "상품 목록"], ["groups", "품목 묶음 · 가격 비교"]] as const).map(([k, label]) => (
            <button key={k} role="tab" aria-selected={view === k} onClick={() => setView(k)}
              className={`px-3 py-1.5 text-sm rounded ${view === k ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground"}`}
              data-testid={`tab-products-${k}`}>{label}</button>
          ))}
        </div>
        </div>
        {view === "groups" ? <GroupsView key={storeId} storeId={storeId || undefined} onOpen={setOpenId} /> : <>
        <div className="flex flex-wrap gap-2">
          {[["all", "전체"] as const, ...storeSuppliers].map(([id, name]) => (
            <button key={id} className={pill(supplierId === id)} aria-pressed={supplierId === id}
              onClick={() => setSupplierId(id)} data-testid={`button-product-supplier-${id}`}>{name}</button>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative flex-1 min-w-[200px]">
            <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" aria-hidden />
            <Input className="pl-8" placeholder="상품 검색 (예: 연어, milk, 마요네즈)" value={q} onChange={e => setQ(e.target.value)} data-testid="input-product-search" />
          </div>
          <label className="flex items-center gap-2 text-sm"><Switch checked={includeFees} onCheckedChange={setIncludeFees} />비용 항목 포함</label>
          <label className="flex items-center gap-2 text-sm"><Switch checked={includeHidden} onCheckedChange={setIncludeHidden} />숨긴 상품 포함</label>
          <Button size="sm" className="gap-1.5" onClick={() => setAdding(true)} data-testid="button-product-add"><Plus className="h-4 w-4" />상품 추가</Button>
        </div>

        {!isLoading && products.length === 0 && filtersOff && <FirstFillPanel />}

        <div className="rounded-md border overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-muted/40 text-xs text-muted-foreground">
              <tr className="text-left">
                <th className="py-2 px-3">상품</th><th className="py-2 px-3">공급처</th><th className="py-2 px-3">단위</th>
                <th className="py-2 px-3">포장</th>
                <th className="py-2 px-3 text-right">최근 단가 <span className="font-normal">(GST 포함)</span></th><th className="py-2 px-3 text-right">100g·100ml·개당</th><th className="py-2 px-3">이전 대비</th>
                <th className="py-2 px-3">최근 구매</th><th className="py-2 px-3 text-right">구매 횟수</th>
              </tr>
            </thead>
            <tbody>
              {isLoading ? (
                <tr><td colSpan={9} className="py-10 text-center text-muted-foreground"><Loader2 className="inline h-4 w-4 animate-spin mr-2" />불러오는 중…</td></tr>
              ) : products.length === 0 ? (
                <tr><td colSpan={9} className="py-10 text-center text-muted-foreground">조건에 맞는 상품이 없습니다.</td></tr>
              ) : [...products.filter(isActive), ...idle].map((p, i, all) => (<Fragment key={p.id}>
                {idle.length > 0 && i === all.length - idle.length && (
                  <tr className="border-y bg-muted/30"><td colSpan={9} className="py-2 px-3 text-sm font-medium text-muted-foreground" data-testid="row-idle-divider">한 달 넘게 주문 안 한 물품 · {idle.length}</td></tr>
                )}
                <tr className={`border-t cursor-pointer hover:bg-muted/30 ${p.hidden ? "opacity-50" : ""}`} onClick={() => setOpenId(p.id)} data-testid={`row-product-${p.id}`}>
                  <td className="py-2 px-3">
                    <div className="flex items-center gap-3">
                      {/* photo staff added on the order screen */}
                      <div className="h-10 w-10 shrink-0 overflow-hidden rounded border bg-muted/40">
                        {p.photoUrl && <img src={p.photoUrl} alt="" loading="lazy" className="h-full w-full object-cover" />}
                      </div>
                      <div>
                        <div className="font-medium">{p.nickname || p.name}</div>
                        {p.nickname && <div className="text-xs">{p.name}</div>}
                        <div className="text-xs text-muted-foreground">
                          {[p.groupName && `묶음: ${p.groupName}`, p.brand, p.sku && `코드 ${p.sku}`, p.source === "manual" && "직접 등록", p.kind === "fee" && "비용 항목", p.hidden && "숨김"].filter(Boolean).join(" · ")}
                        </div>
                      </div>
                    </div>
                  </td>
                  <td className="py-2 px-3">{p.supplierName}</td>
                  <td className="py-2 px-3">{p.unit ?? "—"}</td>
                  <td className="py-2 px-3 whitespace-nowrap">{formatPack(p.pack)}{p.packAuto && <span className="ml-1 text-[10px] text-muted-foreground" title="상품명에서 자동으로 읽은 값입니다. 틀리면 상품 창에서 고치세요.">자동</span>}</td>
                  <td className="py-2 px-3 text-right font-mono">{aud(p.lastPrice)}{p.lastNote && <span className="ml-1 text-amber-600" title={p.lastNote}>*</span>}</td>
                  <td className="py-2 px-3 text-right font-mono whitespace-nowrap">{perUnit(p)}</td>
                  <td className="py-2 px-3 text-xs"><Change last={p.lastPrice} prev={p.prevPrice} /></td>
                  <td className="py-2 px-3 whitespace-nowrap">{day(p.lastDate)}</td>
                  <td className="py-2 px-3 text-right">{p.buyCount}</td>
                </tr>
              </Fragment>))}
            </tbody>
          </table>
        </div>
        </>}
      </div>
      {openId && <ProductDialog id={openId} row={products.find(p => p.id === openId) ?? null} storeId={storeId} storeName={productStores.find(s => s.id === storeId)?.name ?? ""} onClose={() => setOpenId(null)} />}
      {adding && <AddProductDialog suppliers={suppliers.filter(s => s.active).sort((a, b) => a.name.localeCompare(b.name))} onClose={() => setAdding(false)} />}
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
    <div className="rounded-md border border-blue-300/50 bg-blue-50 dark:bg-blue-950/20 p-3 flex items-center justify-between gap-3">
      <div className="text-xs text-blue-800 dark:text-blue-200">
        <strong>상품 장부가 비어 있습니다.</strong> 지금까지 인보이스에서 읽은 품목으로 상품 카드와 가격 기록을 만듭니다. 숫자를 먼저 보여 드리고, 확인을 누르면 저장합니다. 그다음부터는 자동으로 채워집니다.
      </div>
      <Button size="sm" variant="outline" className="shrink-0" disabled={busy}
        onClick={async () => { setBusy(true); try { setPreview(await run(false)); } catch (e: any) { toast({ title: "미리보기에 실패했습니다", description: e?.message, variant: "destructive" }); } finally { setBusy(false); } }}
        data-testid="button-products-fill-preview">
        {busy && !preview ? <Loader2 className="h-3.5 w-3.5 animate-spin mr-1.5" /> : null}상품 장부 채우기…
      </Button>
      <Dialog open={preview !== null} onOpenChange={o => { if (!o && !busy) setPreview(null); }}>
        <DialogContent className="max-w-lg">
          <DialogHeader><DialogTitle>상품 장부 채우기</DialogTitle></DialogHeader>
          {preview && (
            <div className="space-y-2 text-sm">
              <p>상품 카드 <strong>{preview.newProducts}</strong>개, 가격 기록 <strong>{preview.prices}</strong>줄을 만듭니다(인보이스 {preview.invoices}장).</p>
              <table className="w-full text-xs">
                <thead><tr className="text-left text-muted-foreground"><th>공급처</th><th className="text-right">인보이스</th><th className="text-right">상품</th><th className="text-right">가격 기록</th></tr></thead>
                <tbody>{Object.entries(preview.bySupplier).sort((a, b) => b[1].prices - a[1].prices).map(([n, v]) => (
                  <tr key={n}><td>{n}</td><td className="text-right">{v.invoices}</td><td className="text-right">{v.newProducts}</td><td className="text-right">{v.prices}</td></tr>
                ))}</tbody>
              </table>
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" disabled={busy} onClick={() => setPreview(null)}>취소</Button>
            <Button disabled={busy || !preview?.prices}
              onClick={async () => {
                setBusy(true);
                try { const r = await run(true); invalidateProducts(); toast({ title: "상품 장부를 채웠습니다", description: `상품 ${r.newProducts}개, 가격 기록 ${r.prices}줄` }); setPreview(null); }
                catch (e: any) { toast({ title: "저장에 실패했습니다", description: e?.message, variant: "destructive" }); }
                finally { setBusy(false); }
              }}
              data-testid="button-products-fill-confirm">
              {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin mr-1.5" /> : null}채우기
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

const chartConfig = { unitPrice: { label: "단가", color: "hsl(var(--chart-2))" } } satisfies ChartConfig;

function ProductDialog({ id, row, storeId, storeName, onClose }: { id: string; row: ProductRow | null; storeId: string; storeName: string; onClose: () => void }) {
  const { toast } = useToast();
  const { data: history = [], isLoading } = useQuery<PriceRow[]>({ queryKey: [`/api/products/${id}/prices`] });
  const [name, setName] = useState(row?.name ?? "");
  const [nickname, setNickname] = useState(row?.nickname ?? "");
  const [brand, setBrand] = useState(row?.brand ?? "");
  const [unit, setUnit] = useState(row?.unit ?? "");
  const [hidden, setHidden] = useState(row?.hidden ?? false);
  const [fee, setFee] = useState(row?.kind === "fee");
  const { data: groups = [] } = useQuery<Group[]>({ queryKey: ["/api/product-groups"] });
  const [groupId, setGroupId] = useState<string>(row?.groupId ?? "none");
  const [newGroup, setNewGroup] = useState("");
  // pack: blank = keep the size read from the name; filled = the owner's size
  const box0 = toBox(row?.pack ?? null);
  const [packQty, setPackQty] = useState(box0?.qty ?? "");
  const [packUnit, setPackUnit] = useState<SizeUnit>(box0?.unit ?? "g");
  const [price, setPrice] = useState(""); const [date, setDate] = useState(""); const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  // staff unit ≠ supplier unit ≠ invoice unit (e.g. salmon: Fillet / Fish / kg)
  const [sku, setSku] = useState(row?.sku ?? "");
  const [staffUnit, setStaffUnit] = useState(row?.conv.staffUnit ?? "");
  const [staffPer, setStaffPer] = useState(row?.conv.staffPer == null ? "" : String(row.conv.staffPer));
  const [orderUnit, setOrderUnit] = useState(row?.conv.orderUnit ?? "");
  const [weighed, setWeighed] = useState(row?.conv.weighed ?? false);
  const [unitKg, setUnitKg] = useState(row?.conv.unitKg == null ? "" : String(row.conv.unitKg));
  const points = useMemo(() => history.filter(h => h.unitPrice != null).map(h => ({ date: h.date, unitPrice: h.unitPrice })), [history]);

  const save = async () => {
    setBusy(true);
    try {
      let gid: string | null = groupId === "none" ? null : groupId;
      if (groupId === "new") {
        if (!newGroup.trim()) { toast({ title: "새 묶음 이름을 넣어 주세요", variant: "destructive" }); setBusy(false); return; }
        gid = (await (await apiRequest("POST", "/api/product-groups", { name: newGroup.trim(), productIds: [] })).json()).id;
      }
      // unchanged size read from the name stays automatic (null); anything typed is the owner's
      const same = row?.packAuto && box0 && packQty.trim() === box0.qty && packUnit === box0.unit;
      const pack = packQty.trim() === "" || same ? null : fromBox(packQty, packUnit);
      if (pack && !(pack.qty > 0)) { toast({ title: "포장 수량을 0보다 큰 숫자로 넣어 주세요", variant: "destructive" }); setBusy(false); return; }
      await apiRequest("PATCH", `/api/products/${id}`, { name: name.trim() !== (row?.name ?? "") ? name : undefined, nickname, brand, unit, hidden, kind: fee ? "fee" : "goods", groupId: gid, pack,
        sku, conv: { staffUnit, staffPer: staffPer.trim() || null, orderUnit, weighed, unitKg: unitKg.trim() || null } });
      invalidateProducts(); toast({ title: "저장했습니다" }); onClose();
    } catch (e: any) { toast({ title: "저장에 실패했습니다", description: e?.message, variant: "destructive" }); }
    finally { setBusy(false); }
  };
  const addPrice = async () => {
    if (!(Number(price) >= 0) || price === "") { toast({ title: "단가를 숫자로 넣어 주세요", variant: "destructive" }); return; }
    setBusy(true);
    try {
      await apiRequest("POST", `/api/products/${id}/prices`, { price: Number(price), date: date || null, unit: unit || null, note: note || null });
      setPrice(""); setNote(""); invalidateProducts(); toast({ title: "가격을 기록했습니다" });
    } catch (e: any) { toast({ title: "기록에 실패했습니다", description: e?.message, variant: "destructive" }); }
    finally { setBusy(false); }
  };

  return (
    <Dialog open onOpenChange={o => { if (!o && !busy) onClose(); }}>
      <DialogContent className="max-w-3xl max-h-[90vh] grid-cols-1 overflow-y-auto">
        <DialogHeader><DialogTitle>{row?.nickname || row?.name || "상품"} <span className="text-sm font-normal text-muted-foreground">· {row?.supplierName}</span></DialogTitle></DialogHeader>
        {row?.photoUrl
          ? <img src={row.photoUrl} alt={row.nickname || row.name} className="max-h-72 w-full rounded-md border object-contain" />
          : row && <p className="text-xs text-muted-foreground">사진 없음 — 주문 화면에서 물품 왼쪽 카메라 칸을 눌러 올릴 수 있습니다.</p>}

        <div className="space-y-1">
          <p className="text-sm font-medium">단가 변화{row?.unit ? ` (${row.unit}당)` : ""}{row && unitPriceLabel(row.lastPrice, row.pack) && <span className="ml-2 font-normal text-muted-foreground">최근 {aud(row.lastPrice)} · {unitPriceLabel(row.lastPrice, row.pack)}</span>}</p>
          {isLoading ? <p className="text-sm text-muted-foreground">불러오는 중…</p>
            : points.length < 2 ? <p className="text-sm text-muted-foreground">가격 기록이 {points.length}건이라 그래프를 그릴 수 없습니다.</p>
            : (
              <ChartContainer config={chartConfig} className="h-[220px] w-full">
                <LineChart data={points} margin={{ left: 8, right: 16, top: 8, bottom: 0 }}>
                  <CartesianGrid vertical={false} strokeOpacity={0.4} />
                  <XAxis dataKey="date" tickLine={false} axisLine={false} minTickGap={32} tickFormatter={d => new Date(`${d}T00:00:00`).toLocaleDateString("ko-KR", { month: "numeric", day: "numeric" })} />
                  <YAxis tickLine={false} axisLine={false} width={56} domain={["auto", "auto"]} tickFormatter={v => `$${Number(v).toFixed(2)}`} />
                  <ChartTooltip content={<ChartTooltipContent labelFormatter={(_, p) => day(p?.[0]?.payload?.date)} formatter={v => aud(Number(v))} />} />
                  <Line dataKey="unitPrice" type="monotone" stroke="var(--color-unitPrice)" strokeWidth={2} dot={{ r: 4 }} activeDot={{ r: 6 }} />
                </LineChart>
              </ChartContainer>
            )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div><Label>우리 이름 (매장에서 부르는 이름)</Label><Input value={nickname} onChange={e => setNickname(e.target.value)} placeholder="예: Glove Small" /></div>
          <div><Label>상품명 (공급처 이름)</Label><Input value={name} onChange={e => setName(e.target.value)} /></div>
          <div><Label>브랜드</Label><Input value={brand} onChange={e => setBrand(e.target.value)} placeholder="예: Birch & Waite" /></div>
          <div><Label>단위</Label><Input value={unit} onChange={e => setUnit(e.target.value)} placeholder="예: EA, KG, CTN" /></div>
          <div><Label>공급처 품목 코드 (로봇이 이 코드로 찾음)</Label><Input value={sku} onChange={e => setSku(e.target.value)} placeholder="예: FWASCUTTX1" data-testid="input-product-sku" /></div>
          <div className="sm:col-span-2 rounded-md border p-3 space-y-2">
            <p className="text-sm font-medium">직원 주문 단위 <span className="text-xs font-normal text-muted-foreground">— 직원이 세는 단위가 공급처와 다를 때만 (예: 연어는 필렛으로 세고, 마리로 주문, kg로 청구)</span></p>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              <div><Label className="text-xs">직원 단위</Label><Input value={staffUnit} onChange={e => setStaffUnit(e.target.value)} placeholder="Fillet" data-testid="input-staff-unit" /></div>
              <div><Label className="text-xs">공급처 1개 = 직원 단위</Label><Input value={staffPer} onChange={e => setStaffPer(e.target.value)} inputMode="decimal" placeholder="2" data-testid="input-staff-per" /></div>
              <div><Label className="text-xs">공급처 단위</Label><Input value={orderUnit} onChange={e => setOrderUnit(e.target.value)} placeholder="Fish" data-testid="input-order-unit" /></div>
              <div><Label className="text-xs">공급처 1개 평균 kg</Label><Input value={unitKg} onChange={e => setUnitKg(e.target.value)} inputMode="decimal" placeholder="4.5" disabled={!weighed} data-testid="input-unit-kg" /></div>
            </div>
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={weighed} onChange={e => setWeighed(e.target.checked)} data-testid="checkbox-weighed" /> 인보이스는 무게(kg)로 청구됨</label>
            <p className="text-[11px] text-muted-foreground">비워 두면 인보이스 단위 그대로 주문합니다.</p>
          </div>
          <div>
            <Label>품목 묶음</Label>
            <Select value={groupId} onValueChange={setGroupId}>
              <SelectTrigger data-testid="select-product-group"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="none">묶음 없음</SelectItem>
                {groups.map(g => <SelectItem key={g.id} value={g.id}>{g.name}</SelectItem>)}
                <SelectItem value="new">+ 새 묶음 만들기</SelectItem>
              </SelectContent>
            </Select>
            {groupId === "new" && <Input className="mt-1.5" value={newGroup} onChange={e => setNewGroup(e.target.value)} placeholder="예: 마요네즈" />}
          </div>
          <div>
            <Label>포장 크기 (1{unit || "개"}에 들어 있는 양)</Label>
            <div className="flex gap-2">
              <Input className="w-28" inputMode="decimal" value={packQty} onChange={e => setPackQty(e.target.value)}
                placeholder="예: 400" />
              <Select value={packUnit} onValueChange={v => setPackUnit(v as SizeUnit)}>
                <SelectTrigger className="w-24"><SelectValue /></SelectTrigger>
                <SelectContent>{SIZE_UNITS.map(([v, l]) => <SelectItem key={v} value={v}>{l}</SelectItem>)}</SelectContent>
              </Select>
            </div>
            <p className="text-[11px] text-muted-foreground mt-1">
              {row?.packAuto ? "인보이스 상품명에서 읽은 값입니다. 틀리면 고치세요." : packQty ? "직접 넣은 값입니다. 비우면 상품명에서 읽은 값으로 돌아갑니다." : "인보이스에 크기가 없습니다. 넣으면 100g당 가격으로 비교됩니다."}
            </p>
          </div>
          <div className="flex items-end gap-4 text-sm">
            <label className="flex items-center gap-2"><Switch checked={hidden} onCheckedChange={setHidden} />숨기기</label>
            <label className="flex items-center gap-2"><Switch checked={fee} onCheckedChange={setFee} />비용 항목(상품 아님)</label>
          </div>
        </div>

        <div className="rounded-md border overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-muted/40 text-xs text-muted-foreground">
              <tr className="text-left"><th className="py-1.5 px-3">날짜</th><th className="py-1.5 px-3 text-right">단가 <span className="font-normal">(GST 포함)</span></th><th className="py-1.5 px-3 text-right">수량</th><th className="py-1.5 px-3">매장</th><th className="py-1.5 px-3">출처</th></tr>
            </thead>
            <tbody>
              {[...history].reverse().map(h => (
                <tr key={h.id} className="border-t">
                  <td className="py-1.5 px-3 whitespace-nowrap">{day(h.date)}</td>
                  <td className="py-1.5 px-3 text-right font-mono">{aud(h.unitPrice)}</td>
                  <td className="py-1.5 px-3 text-right">{h.qty ?? "—"} {h.unit ?? ""}</td>
                  <td className="py-1.5 px-3">{h.store ?? "—"}</td>
                  <td className="py-1.5 px-3 text-xs text-muted-foreground">{h.source === "manual" ? `직접 입력${h.note ? ` · ${h.note}` : ""}` : `인보이스 ${h.invoiceNumber ?? ""}${h.note ? ` · ${h.note}` : ""}`}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="flex flex-wrap items-end gap-2">
          <div><Label>단가 직접 기록 (GST 포함)</Label><Input className="w-28" inputMode="decimal" value={price} onChange={e => setPrice(e.target.value)} placeholder="예: 12.50" /></div>
          <div><Label>날짜</Label><Input type="date" value={date} onChange={e => setDate(e.target.value)} /></div>
          <div className="flex-1 min-w-[160px]"><Label>메모</Label><Input value={note} onChange={e => setNote(e.target.value)} placeholder="예: 전화 견적" /></div>
          <Button variant="outline" disabled={busy} onClick={addPrice}>기록 추가</Button>
        </div>

        {storeId && <GroupPick productId={id} storeId={storeId} storeName={storeName} />}

        <DialogFooter>
          <Button variant="outline" disabled={busy} onClick={onClose}>닫기</Button>
          <Button disabled={busy} onClick={save} data-testid="button-product-save">{busy ? <Loader2 className="h-3.5 w-3.5 animate-spin mr-1.5" /> : null}저장</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** One-line size entry for a product whose invoice has no size. */
function SizeEntry({ productId, onSaved }: { productId: string; onSaved: () => void }) {
  const { toast } = useToast();
  const [qty, setQty] = useState(""); const [unit, setUnit] = useState<SizeUnit>("g"); const [busy, setBusy] = useState(false);
  const save = async () => {
    if (!(Number(qty) > 0)) { toast({ title: "크기를 숫자로 넣어 주세요", variant: "destructive" }); return; }
    setBusy(true);
    try { await apiRequest("PATCH", `/api/products/${productId}`, { pack: fromBox(qty, unit) }); invalidateProducts(); onSaved(); }
    catch (e: any) { toast({ title: "저장에 실패했습니다", description: e?.message, variant: "destructive" }); }
    finally { setBusy(false); }
  };
  return (
    <div className="mt-1 flex items-center gap-1.5">
      <span className="text-xs text-amber-700 dark:text-amber-300">크기</span>
      <Input className="h-8 w-20" inputMode="decimal" value={qty} onChange={e => setQty(e.target.value)} placeholder="예: 400" aria-label="포장 크기" />
      <select className="h-8 rounded-md border bg-background px-1.5 text-sm" value={unit} onChange={e => setUnit(e.target.value as SizeUnit)} aria-label="크기 단위">
        {SIZE_UNITS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
      </select>
      <Button size="sm" variant="outline" className="h-8" disabled={busy || !qty} onClick={save}>{busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : "저장"}</Button>
    </div>
  );
}

type Siblings = { groupId: string; groupName: string; pickId: string | null; items: ProductRow[] } | null;

/** Same-group goods side by side; the owner stars the one this store should order. */
function GroupPick({ productId, storeId, storeName }: { productId: string; storeId: string; storeName: string }) {
  const { toast } = useToast();
  const key = `/api/products/${productId}/group?storeId=${storeId}`;
  const { data } = useQuery<Siblings>({ queryKey: [key] });
  const [saving, setSaving] = useState<string | null>(null);
  if (!data) return null;
  const prices = data.items.map(p => p.perUnitPrice).filter((v): v is number => v != null);
  const units = new Set(data.items.filter(p => p.perUnitPrice != null).map(p => p.pack?.unit));
  const cheapest = prices.length >= 2 && units.size === 1 ? Math.min(...prices) : null;
  const pick = async (pid: string | null) => {
    setSaving(pid ?? data.pickId);
    try {
      await apiRequest("PUT", `/api/product-groups/${data.groupId}/pick`, { storeId, productId: pid });
      await queryClient.invalidateQueries({ queryKey: [key] });
    } catch (e: any) { toast({ title: "저장에 실패했습니다", description: e?.message, variant: "destructive" }); }
    finally { setSaving(null); }
  };
  return (
    <div className="space-y-1.5" data-testid="group-pick">
      <p className="text-sm font-medium">같은 묶음 · {data.groupName} <span className="text-xs font-normal text-muted-foreground">— {storeName} 추천</span></p>
      {data.items.map(p => {
        const on = data.pickId === p.id;
        return (
          <div key={p.id} className={`flex items-center gap-2 rounded-md border p-2 text-sm ${on ? "border-primary bg-primary/5" : ""}`}>
            <div className="min-w-0 flex-1">
              <p className="truncate">{p.nickname || p.name}{p.id === productId && <span className="text-xs text-muted-foreground"> (이 상품)</span>}</p>
              <p className="text-xs text-muted-foreground">
                {p.supplierName}{p.pack ? ` · ${formatPack(p.pack)}` : ""} · {aud(p.lastPrice)}{p.unit ? `/${p.unit}` : ""}
                {p.pack && p.lastPrice != null && <b className="font-medium text-foreground"> · {perUnit(p)}</b>}
                {cheapest != null && p.perUnitPrice === cheapest && <span className="text-emerald-700 dark:text-emerald-300"> · 최저가</span>}
              </p>
              {!p.pack && <SizeEntry productId={p.id} onSaved={() => queryClient.invalidateQueries({ queryKey: [key] })} />}
            </div>
            <Button size="sm" variant={on ? "default" : "outline"} className="shrink-0" disabled={saving !== null}
              onClick={() => pick(on ? null : p.id)} data-testid={`button-pick-${p.id}`}>
              {saving === p.id ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : on ? "★ 추천" : "추천"}
            </Button>
          </div>
        );
      })}
    </div>
  );
}

function AddProductDialog({ suppliers, onClose }: { suppliers: Supplier[]; onClose: () => void }) {
  const { toast } = useToast();
  const [supplierId, setSupplierId] = useState("");
  const [name, setName] = useState(""); const [brand, setBrand] = useState(""); const [unit, setUnit] = useState("");
  const [price, setPrice] = useState(""); const [date, setDate] = useState("");
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    if (!supplierId || !name.trim()) { toast({ title: "공급처와 상품명을 넣어 주세요", variant: "destructive" }); return; }
    setBusy(true);
    try {
      await apiRequest("POST", "/api/products", { supplierId, name, brand, unit, price: price === "" ? null : Number(price), priceDate: date || null });
      invalidateProducts(); toast({ title: "상품을 추가했습니다" }); onClose();
    } catch (e: any) { toast({ title: "추가에 실패했습니다", description: e?.message, variant: "destructive" }); }
    finally { setBusy(false); }
  };
  return (
    <Dialog open onOpenChange={o => { if (!o && !busy) onClose(); }}>
      <DialogContent className="max-w-md">
        <DialogHeader><DialogTitle>상품 직접 추가</DialogTitle></DialogHeader>
        <p className="text-xs text-muted-foreground">인보이스가 오지 않는 공급처(예: Yangzi River, Cn Paultry)의 상품을 등록합니다. 나중에 인보이스가 오면 그 가격도 함께 쌓입니다.</p>
        <div className="space-y-3">
          <div>
            <Label>공급처</Label>
            <Select value={supplierId} onValueChange={setSupplierId}>
              <SelectTrigger data-testid="select-add-product-supplier"><SelectValue placeholder="공급처 선택" /></SelectTrigger>
              <SelectContent>{suppliers.map(s => <SelectItem key={s.id} value={s.id}>{s.name}</SelectItem>)}</SelectContent>
            </Select>
          </div>
          <div><Label>상품명</Label><Input value={name} onChange={e => setName(e.target.value)} placeholder="예: 간장 1.8L" /></div>
          <div className="grid grid-cols-2 gap-2">
            <div><Label>브랜드</Label><Input value={brand} onChange={e => setBrand(e.target.value)} /></div>
            <div><Label>단위</Label><Input value={unit} onChange={e => setUnit(e.target.value)} placeholder="예: EA, CTN" /></div>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div><Label>단가 (GST 포함, 선택)</Label><Input inputMode="decimal" value={price} onChange={e => setPrice(e.target.value)} /></div>
            <div><Label>날짜</Label><Input type="date" value={date} onChange={e => setDate(e.target.value)} /></div>
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" disabled={busy} onClick={onClose}>취소</Button>
          <Button disabled={busy} onClick={submit} data-testid="button-add-product-confirm">{busy ? <Loader2 className="h-3.5 w-3.5 animate-spin mr-1.5" /> : null}추가</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// Item groups: the same item across brands/suppliers, compared per kg / L / each.
function GroupsView({ storeId, onOpen }: { storeId?: string; onOpen: (id: string) => void }) {
  const { toast } = useToast();
  const qs = storeId ? `?storeId=${storeId}` : "";
  const { data: groups = [], isLoading } = useQuery<Group[]>({ queryKey: [`/api/product-groups${qs}`] });
  const { data: suggestions = [] } = useQuery<Suggestion[]>({ queryKey: [`/api/product-groups/suggestions${qs}`] });
  const [pick, setPick] = useState<Suggestion | null>(null);
  const [pickName, setPickName] = useState("");
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [target, setTarget] = useState("new"); // "new" or an existing group id
  const [busy, setBusy] = useState(false);
  const { data: allGroups = [] } = useQuery<Group[]>({ queryKey: ["/api/product-groups"] });
  const { data: hiddenWords = [] } = useQuery<string[]>({ queryKey: ["/api/product-groups/suggestions/hidden"] });

  const createFrom = async () => {
    if ((target === "new" && !pickName.trim()) || picked.size < 1) { toast({ title: "묶음 이름과 상품을 골라 주세요", variant: "destructive" }); return; }
    setBusy(true);
    try {
      if (target === "new") {
        await apiRequest("POST", "/api/product-groups", { name: pickName.trim(), productIds: Array.from(picked) });
        toast({ title: "묶음을 만들었습니다", description: `${pickName.trim()} · 상품 ${picked.size}개` });
      } else {
        for (const id of Array.from(picked)) await apiRequest("PATCH", `/api/products/${id}`, { groupId: target });
        toast({ title: "기존 묶음에 넣었습니다", description: `${allGroups.find(g => g.id === target)?.name ?? ""} · 상품 ${picked.size}개` });
      }
      invalidateProducts(); setPick(null);
    } catch (e: any) { toast({ title: "묶지 못했습니다", description: e?.message, variant: "destructive" }); invalidateProducts(); }
    finally { setBusy(false); }
  };
  const setHidden = async (word: string, hidden: boolean) => {
    try { await apiRequest("POST", "/api/product-groups/suggestions/hidden", { word, hidden }); invalidateProducts(); if (hidden) setPick(null); }
    catch (e: any) { toast({ title: hidden ? "숨기지 못했습니다" : "되돌리지 못했습니다", description: e?.message, variant: "destructive" }); }
  };
  const rename = async (g: Group) => {
    const name = window.prompt("새 묶음 이름", g.name)?.trim();
    if (!name || name === g.name) return;
    try { await apiRequest("PATCH", `/api/product-groups/${g.id}`, { name }); invalidateProducts(); }
    catch (e: any) { toast({ title: "이름을 바꾸지 못했습니다", description: e?.message, variant: "destructive" }); }
  };
  const remove = async (g: Group) => {
    if (!window.confirm(`'${g.name}' 묶음을 지울까요? 상품은 그대로 남고 묶음에서만 빠집니다.`)) return;
    try { await apiRequest("DELETE", `/api/product-groups/${g.id}`); invalidateProducts(); }
    catch (e: any) { toast({ title: "지우지 못했습니다", description: e?.message, variant: "destructive" }); }
  };

  return (
    <div className="space-y-4">
      {suggestions.length > 0 && (
        <div className="rounded-md border border-blue-300/50 bg-blue-50 dark:bg-blue-950/20 p-3 space-y-2">
          <p className="text-xs text-blue-800 dark:text-blue-200"><strong>추천 묶음</strong> — 같은 단어가 들어간 상품이 여러 공급처에 있습니다. 눌러서 같은 품목끼리 묶으세요.</p>
          <div className="flex flex-wrap gap-1.5">
            {suggestions.slice(0, 30).map(sg => (
              <Button key={sg.word} size="sm" variant="outline" className="h-7 text-xs"
                onClick={() => { setPick(sg); setTarget("new"); setPickName(sg.word.charAt(0) + sg.word.slice(1).toLowerCase()); setPicked(new Set(sg.items.filter(i => !i.groupId).map(i => i.id))); }}
                data-testid={`button-suggest-${sg.word}`}>
                {sg.word} <span className="ml-1 text-muted-foreground">상품 {sg.items.filter(i => !i.groupId).length}</span>
              </Button>
            ))}
          </div>
        </div>
      )}
      {hiddenWords.length > 0 && (
        <details className="text-xs text-muted-foreground">
          <summary className="cursor-pointer">숨긴 추천 {hiddenWords.length}개</summary>
          <div className="flex flex-wrap gap-1.5 mt-1.5">
            {hiddenWords.map(w => <Button key={w} size="sm" variant="ghost" className="h-6 text-xs" onClick={() => setHidden(w, false)} title="다시 추천에 보이기">{w} ↺</Button>)}
          </div>
        </details>
      )}

      {isLoading ? <p className="text-sm text-muted-foreground">불러오는 중…</p>
        : groups.length === 0 ? <p className="text-sm text-muted-foreground">아직 묶음이 없습니다. 위의 추천 묶음을 누르거나, 상품 창에서 묶음을 정하세요.</p>
        : groups.map(g => {
          const priced = g.items.filter(i => i.perUnitPrice != null);
          const best = priced[0]?.perUnitPrice ?? null;
          const units = new Set(priced.map(i => i.pack?.unit));
          return (
            <div key={g.id} className="rounded-md border">
              <div className="flex items-center justify-between px-3 py-2 border-b bg-muted/30">
                <p className="text-sm font-medium">{g.name} <span className="text-muted-foreground">({g.items.length})</span></p>
                <div className="flex gap-1">
                  <Button size="sm" variant="ghost" className="h-7 px-2" onClick={() => rename(g)}>이름 바꾸기</Button>
                  <Button size="sm" variant="ghost" className="h-7 px-2" onClick={() => remove(g)}>묶음 지우기</Button>
                </div>
              </div>
              {units.size > 1 && <p className="px-3 pt-2 text-xs text-amber-700 dark:text-amber-300">단위가 섞여 있습니다(kg·L·개). 같은 단위끼리만 비교하세요 — 상품 창에서 포장 크기를 맞추면 됩니다.</p>}
              <table className="w-full text-sm">
                <thead className="text-xs text-muted-foreground">
                  <tr className="text-left"><th className="py-1.5 px-3">상품</th><th className="py-1.5 px-3">공급처</th><th className="py-1.5 px-3">포장</th><th className="py-1.5 px-3 text-right">최근 단가 <span className="font-normal">(GST 포함)</span></th><th className="py-1.5 px-3 text-right">100g·100ml·개당</th><th className="py-1.5 px-3">최근 구매</th></tr>
                </thead>
                <tbody>
                  {g.items.map(i => (
                    <tr key={i.id} className="border-t cursor-pointer hover:bg-muted/30" onClick={() => onOpen(i.id)}>
                      <td className="py-1.5 px-3">{i.nickname || i.name}{i.brand ? <span className="text-xs text-muted-foreground"> · {i.brand}</span> : null}</td>
                      <td className="py-1.5 px-3">{i.supplierName}</td>
                      <td className="py-1.5 px-3 whitespace-nowrap">{formatPack(i.pack)}{i.packAuto && <span className="ml-1 text-[10px] text-muted-foreground">자동</span>}</td>
                      <td className="py-1.5 px-3 text-right font-mono">{aud(i.lastPrice)}</td>
                      <td className="py-1.5 px-3 text-right font-mono whitespace-nowrap">
                        {perUnit(i)}{best != null && i.perUnitPrice === best && units.size === 1 && priced.length > 1 && <span className="ml-1.5 rounded px-1 text-[10px] font-sans bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-200">가장 쌈</span>}
                      </td>
                      <td className="py-1.5 px-3 whitespace-nowrap">{day(i.lastDate)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          );
        })}

      <Dialog open={pick !== null} onOpenChange={o => { if (!o && !busy) setPick(null); }}>
        <DialogContent className="max-w-lg max-h-[85vh] overflow-y-auto">
          <DialogHeader><DialogTitle>묶음 만들기</DialogTitle></DialogHeader>
          <div className="space-y-3">
            <div>
              <Label>어디에 묶을까요?</Label>
              <Select value={target} onValueChange={setTarget}>
                <SelectTrigger data-testid="select-group-target"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="new">+ 새 묶음 만들기</SelectItem>
                  {allGroups.map(g => <SelectItem key={g.id} value={g.id}>기존 묶음: {g.name} ({g.items.length})</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            {target === "new" && <div><Label>묶음 이름</Label><Input value={pickName} onChange={e => setPickName(e.target.value)} /></div>}
            <p className="text-xs text-muted-foreground">같은 품목만 남기고 나머지는 체크를 빼세요.</p>
            <div className="space-y-1.5">
              {pick?.items.map(i => (
                <label key={i.id} className={`flex items-start gap-2 text-sm ${i.groupId ? "opacity-50" : "cursor-pointer"}`}>
                  <Checkbox disabled={!!i.groupId} checked={picked.has(i.id)} onCheckedChange={v => setPicked(prev => { const n = new Set(prev); v ? n.add(i.id) : n.delete(i.id); return n; })} />
                  <span>{i.nickname || i.name} <span className="text-xs text-muted-foreground">· {i.supplierName} · {formatPack(i.pack)} · {perUnit(i)}</span>
                    {i.groupId && <span className="ml-1 text-xs">· 이미 '{i.groupName}' 묶음에 있음</span>}</span>
                </label>
              ))}
            </div>
          </div>
          <DialogFooter className="sm:justify-between gap-2">
            <Button variant="ghost" disabled={busy} onClick={() => pick && setHidden(pick.word, true)} data-testid="button-suggest-hide">이 추천 숨기기</Button>
            <div className="flex gap-2">
              <Button variant="outline" disabled={busy} onClick={() => setPick(null)}>취소</Button>
              <Button disabled={busy || picked.size === 0} onClick={createFrom} data-testid="button-group-create">{busy ? <Loader2 className="h-3.5 w-3.5 animate-spin mr-1.5" /> : null}{target === "new" ? "묶음 만들기" : "묶음에 넣기"} ({picked.size})</Button>
            </div>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
