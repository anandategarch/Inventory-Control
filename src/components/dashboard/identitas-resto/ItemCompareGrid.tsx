'use client';

// ============================================================
//  ItemCompareGrid — grid hasil Bandingkan Item
//  --------------------------------------------------------
//  Dua mode kelompok (permintaan user: "compare per area atau
//  per resto yang aku pilih"):
//    · PER ITEM (default) — satu blok per item terpilih; baris =
//      outlet terpilih. Jawab "item ini perilakunya bagaimana di
//      tiap resto yang kupilih?" + ROLLUP AREA (median per area,
//      jumlah resto di atas jaringan — tampil bila baris mencakup
//      ≥ 2 area).
//    · PER RESTO — satu blok per outlet terpilih; baris = item
//      terpilih. Jawab "resto ini perilakunya bagaimana pada
//      item-item yang kucurigai?"
//  Setiap sel = kebiasaan item×outlet (mesin bagian B) + benchmark
//  (median area/jaringan, persentil, UNIT-SYNC/FOCUS-EXCLUDE) —
//  SEMUA terpisah per pasangan, tanpa skor komposit (spec D).
//  Sel tanpa data outlet → "Data terbatas" (kekosongan adalah
//  informasi — bukan baris hilang diam-diam).
// ============================================================

import { memo, useCallback, useMemo } from 'react';
import { AlertTriangle, Download, GitCompareArrows, MinusCircle, Store, Package } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { useShallow } from 'zustand/shallow';
import {
  useIdentitasCompareStore,
  type CompareSortMode,
} from '@/hooks/useIdentitasCompareStore';
import type {
  CompareCell,
  CompareItemBlock,
  CompareVsNetwork,
  IdentitasItemCompareResult,
} from '@/lib/queries/identitas-resto/shared';
import { fmtNumFixed } from '@/lib/format';
import { SectionShell, EmptyRow, KategoriBadge, ScrollableHint, TrendTagView, arahCls, arahLabel, pct1 } from './parts';

const headCls = 'text-xs font-semibold uppercase tracking-wider h-9 px-3 whitespace-nowrap';

// ------------------------------------------------------------
// View helpers (pure, local — tanpa import modul server)
// ------------------------------------------------------------

/** Median lokal (rollup area) — float aman; jumlah genap = rata
 *  dua tengah (definisi sama dengan medianOf server). */
function medianLocal(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

const VS_NETWORK_META: Record<CompareVsNetwork, { label: string; badge: string }> = {
  DI_ATAS: {
    label: 'Di atas jaringan',
    badge: 'bg-red-50 text-red-800 border-red-200 dark:bg-red-950/40 dark:text-red-300 dark:border-red-900',
  },
  SESUAI: {
    label: 'Sesuai jaringan',
    badge: 'bg-zinc-100 text-zinc-700 border-zinc-300 dark:bg-zinc-900/50 dark:text-zinc-300 dark:border-zinc-700',
  },
  DI_BAWAH: {
    label: 'Di bawah jaringan',
    badge: 'bg-emerald-50 text-emerald-800 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-900',
  },
  TIDAK_TERBANDING: {
    label: 'Tidak terbanding',
    badge: 'bg-zinc-50 text-zinc-500 border-zinc-200 dark:bg-zinc-900/30 dark:text-zinc-400 dark:border-zinc-800',
  },
};

function VsNetworkBadge({ v }: { v: CompareVsNetwork }) {
  const m = VS_NETWORK_META[v];
  return (
    <span className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] font-medium whitespace-nowrap ${m.badge}`}>
      {v === 'DI_ATAS' && <AlertTriangle className="h-2.5 w-2.5 mr-0.5" />}
      {m.label}
    </span>
  );
}

function DataTerbatasBadge() {
  return (
    <span className="inline-flex items-center gap-1 rounded-full border border-zinc-200 bg-zinc-50 px-2 py-0.5 text-[10px] font-medium text-zinc-500 dark:border-zinc-800 dark:bg-zinc-900/30 dark:text-zinc-400 whitespace-nowrap">
      <MinusCircle className="h-2.5 w-2.5" /> Data terbatas
    </span>
  );
}

/** W/S/T qty ringkas (satuan item — tidak pernah dijumlah lintas
 *  item; 0 disembunyikan supaya kolom tidak riuh). */
function WstQtyView({ cell }: { cell: CompareCell }) {
  const parts: Array<{ k: string; v: number }> = [
    { k: 'W', v: cell.wasteQty },
    { k: 'S', v: cell.susutQty },
    { k: 'T', v: cell.trialQty },
  ];
  const shown = parts.filter((p) => p.v > 0);
  if (shown.length === 0) return <span className="text-muted-foreground">–</span>;
  return (
    <span className="tabular-nums" title="Σ qty Waste/Susut/Trial item ini di outlet ini (jendela)">
      {/* IDENTITAS-FMT: qty bisa ≥ 1.000 — pemisah ribuan id-ID. */}
      {shown.map((p) => (
        <span key={p.k} className="mr-1.5">
          <span className="text-muted-foreground">{p.k}</span> {fmtNumFixed(p.v, 1)}
        </span>
      ))}
    </span>
  );
}

/** Kolom numerik null-safe. */
function NumCell({ value, digits = 2 }: { value: number | null; digits?: number }) {
  return (
    <span className="tabular-nums">
      {value == null ? <span className="text-muted-foreground">–</span> : fmtNumFixed(value, digits)}
    </span>
  );
}

// ------------------------------------------------------------
// Sort cells (pure)
// ------------------------------------------------------------

function sortCells(cells: CompareCell[], mode: CompareSortMode): CompareCell[] {
  const arr = [...cells];
  switch (mode) {
    case 'freq':
      return arr.sort(
        (a, b) =>
          (b.habit?.frequency ?? -1) - (a.habit?.frequency ?? -1) ||
          (b.habit?.totalDeviation ?? -1) - (a.habit?.totalDeviation ?? -1) ||
          a.outletCode.localeCompare(b.outletCode),
      );
    case 'outlet':
      return arr.sort((a, b) => a.outletCode.localeCompare(b.outletCode));
    case 'total':
    default:
      // Server sudah mengurut rank (total desc, tie kode) — pakai
      // rank bila ada, fallback total deviasi.
      return arr.sort(
        (a, b) =>
          (b.habit?.totalDeviation ?? -1) - (a.habit?.totalDeviation ?? -1) ||
          a.outletCode.localeCompare(b.outletCode),
      );
  }
}

// ------------------------------------------------------------
// Rollup area (mode per item, ≥ 2 area)
// ------------------------------------------------------------

interface AreaRollup {
  area: string;
  outletCount: number;
  withData: number;
  medianTotal: number | null;
  diAtasCount: number;
}

function rollupByArea(cells: CompareCell[]): AreaRollup[] {
  const map = new Map<string, CompareCell[]>();
  for (const c of cells) {
    const key = c.outletArea ?? 'Area tidak terdaftar';
    const list = map.get(key);
    if (list) list.push(c);
    else map.set(key, [c]);
  }
  return [...map.entries()]
    .map(([area, rows]) => ({
      area,
      outletCount: rows.length,
      withData: rows.filter((c) => c.habit != null).length,
      medianTotal: medianLocal(rows.map((c) => c.habit?.totalDeviation ?? 0).filter((v) => v > 0)),
      diAtasCount: rows.filter((c) => c.vsNetwork === 'DI_ATAS').length,
    }))
    .sort((a, b) => a.area.localeCompare(b.area));
}

function AreaRollupStrip({ cells }: { cells: CompareCell[] }) {
  const rollup = useMemo(() => rollupByArea(cells), [cells]);
  if (rollup.length < 2) return null;
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-border/60 px-3 py-1.5 min-w-0">
      <span className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground shrink-0">
        Ringkas per area
      </span>
      {rollup.map((r) => (
        <span key={r.area} className="text-[11px] text-muted-foreground tabular-nums min-w-0">
          <span className="font-medium text-foreground/80">{r.area}</span>
          {' '}· {r.withData}/{r.outletCount} resto berdata
          {r.medianTotal != null && <> · median Σdev {fmtNumFixed(r.medianTotal, 1)}</>}
          {r.diAtasCount > 0 && (
            <span className="text-red-700 dark:text-red-400"> · {r.diAtasCount} di atas jaringan</span>
          )}
        </span>
      ))}
    </div>
  );
}

// ------------------------------------------------------------
// Baris tabel per sel (dipakai kedua mode kelompok)
// ------------------------------------------------------------

interface CellRowProps {
  cell: CompareCell;
  /** Label kolom pertama: mode perItem = outlet; perResto = item. */
  firstLabel: React.ReactNode;
  firstSub?: React.ReactNode;
}

function CellRow({ cell, firstLabel, firstSub }: CellRowProps) {
  const h = cell.habit;
  return (
    <TableRow className={h ? 'hover:bg-muted/30' : 'bg-muted/10 hover:bg-muted/20'}>
      <TableCell className="px-3 py-2 text-xs font-medium max-w-56 min-w-40 whitespace-normal">
        <span className="block line-clamp-2 min-w-0 [overflow-wrap:anywhere]">{firstLabel}</span>
        {firstSub != null && <span className="block text-[10px] text-muted-foreground font-normal">{firstSub}</span>}
        {cell.rank != null && cell.rank <= 3 && (
          <Badge variant="secondary" className="mt-0.5 h-4 px-1.5 text-[9px] tabular-nums">
            #{cell.rank} tertinggi
          </Badge>
        )}
      </TableCell>
      <TableCell className="px-3 py-2 text-xs text-right tabular-nums">
        {h ? (
          <span className="font-semibold">{h.frequency}/{h.coverage}</span>
        ) : (
          <DataTerbatasBadge />
        )}
      </TableCell>
      <TableCell className="px-3 py-2 text-xs text-right">
        {h ? <NumCell value={h.avgDeviation} /> : <span className="text-muted-foreground">–</span>}
      </TableCell>
      <TableCell className="px-3 py-2 text-xs text-right">
        {h ? <NumCell value={h.totalDeviation} /> : <span className="text-muted-foreground">–</span>}
      </TableCell>
      <TableCell className={`px-3 py-2 text-xs font-medium ${h ? arahCls(h.arahDominan) : 'text-muted-foreground'}`}>
        {h ? arahLabel(h.arahDominan) : '–'}
      </TableCell>
      <TableCell className="px-3 py-2 text-xs">
        {h ? <KategoriBadge kategori={h.kategori} /> : <span className="text-muted-foreground">–</span>}
      </TableCell>
      <TableCell className="px-3 py-2 text-xs">
        {h ? <TrendTagView trend={h.trend} /> : <span className="text-muted-foreground">–</span>}
      </TableCell>
      <TableCell className="px-3 py-2 text-xs text-right">
        <WstQtyView cell={cell} />
      </TableCell>
      <TableCell className="px-3 py-2 text-xs text-right" title="Median resto PEMBANDING lain di area outlet ini (satuan sama)">
        {cell.benchmark ? <NumCell value={cell.benchmark.areaMedianPerPeriod} digits={2} /> : <span className="text-muted-foreground">–</span>}
      </TableCell>
      <TableCell
        className="px-3 py-2 text-xs text-right"
        title={`Median seluruh pembanding scope filter (satuan sama)${cell.benchmark ? ` · ${cell.benchmark.networkComparable} pembanding` : ''}`}
      >
        {cell.benchmark ? <NumCell value={cell.benchmark.networkMedianPerPeriod} digits={2} /> : <span className="text-muted-foreground">–</span>}
      </TableCell>
      <TableCell className="px-3 py-2 text-xs text-right" title="% pembanding lebih rendah dari outlet ini">
        {cell.benchmark?.percentilePct != null ? pct1(cell.benchmark.percentilePct) : <span className="text-muted-foreground">–</span>}
      </TableCell>
      <TableCell className="px-3 py-2 text-xs">
        <VsNetworkBadge v={cell.vsNetwork} />
      </TableCell>
    </TableRow>
  );
}

// ------------------------------------------------------------
// Tabel sel — header dipakai kedua mode
// ------------------------------------------------------------

function CellTableHeader({ firstCol, firstColTitle }: { firstCol: string; firstColTitle: string }) {
  return (
    <TableHeader className="sticky top-0 bg-background/95 dark:bg-zinc-900/95 backdrop-blur-sm shadow-sm z-10">
      <TableRow className="hover:bg-transparent">
        <TableHead className={`${headCls} text-left`} title={firstColTitle}>{firstCol}</TableHead>
        <TableHead className={`${headCls} text-right`} title="Bulan (weekLabel sama) dengan |Σ qtyDeviasi| > 0 ÷ bulan dengan data">Frek/Cakupan</TableHead>
        <TableHead className={`${headCls} text-right`} title="Rata-rata |Σ qtyDeviasi| per bulan yang menyimpang">Rata-rata</TableHead>
        <TableHead className={`${headCls} text-right`} title="Σ |Σ qtyDeviasi| lintas jendela (abs per bulan)">Total Dev.</TableHead>
        <TableHead className={`${headCls} text-left`}>Arah</TableHead>
        <TableHead className={`${headCls} text-left`}>Kategori</TableHead>
        <TableHead className={`${headCls} text-left`}>Tren</TableHead>
        <TableHead className={`${headCls} text-right`} title="Σ qty Waste/Susut/Trial item ini di outlet ini">W/S/T</TableHead>
        <TableHead className={`${headCls} text-right`} title="Median resto pembanding LAIN di AREA outlet baris ini (satuan sama, ≠ outlet ini)">Med. Area</TableHead>
        <TableHead className={`${headCls} text-right`} title="Median seluruh pembanding scope filter (satuan sama)">Med. Jaringan</TableHead>
        <TableHead className={`${headCls} text-right`} title="% pembanding lebih rendah">Persentil</TableHead>
        <TableHead className={`${headCls} text-left`} title="Rata-rata outlet vs median jaringan">vs Jaringan</TableHead>
      </TableRow>
    </TableHeader>
  );
}

// ------------------------------------------------------------
// Blok per item
// ------------------------------------------------------------

const ItemBlock = memo(function ItemBlock({
  block,
  sortMode,
  monthsWithData,
}: {
  block: CompareItemBlock;
  sortMode: CompareSortMode;
  monthsWithData: number;
}) {
  const cells = useMemo(() => sortCells(block.cells, sortMode), [block.cells, sortMode]);
  const withData = block.cells.filter((c) => c.habit != null).length;

  return (
    <SectionShell
      icon={<Package className="h-3.5 w-3.5" />}
      iconCls="bg-orange-50 dark:bg-orange-950/40 text-orange-700 dark:text-orange-400"
      title={`Bandingkan: ${block.item}`}
      info={{
        formula: 'Setiap baris = kebiasaan outlet untuk item ini (mesin Kebiasaan Deviasi bagian B) + benchmark bagian D (median pembanding satuan sama, ≠ outlet baris)',
        description:
          'UNTUK APA: Item khusus pilihan Anda dibandingkan lintas resto/area — item TIDAK harus item prioritas top-deviasi; bahan apa pun bisa diminta.\nCARA BACA: Frek/Cakupan dihitung per bulan same-week. Med. Area = median resto LAIN di area baris itu (benchmark mengikuti area MASING-MASING baris). "Di atas jaringan" = rata-rata deviasi outlet > median jaringan. Sel "Data terbatas" = outlet tidak mencatat item ini pada jendela (bukan deviasi nol).\nACTION: Baris merah konsisten (KONSISTEN + Di atas jaringan) → prioritas audit SOP item itu di resto tsb.',
      }}
      sub={
        <>
          {block.satuan ? `${block.satuan} · ` : ''}
          {withData}/{block.cells.length} resto berdata
          {block.unitExcludedTotal > 0 && (
            <span className="text-muted-foreground/70"> · {block.unitExcludedTotal} pembanding beda satuan dikecualikan</span>
          )}
        </>
      }
      contentCls="px-0"
    >
      {block.weakNote && (
        <p className="mx-3 mt-3 rounded-md border border-amber-200 bg-amber-50/60 px-2.5 py-1.5 text-[11px] text-amber-800 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-300">
          {block.weakNote}
        </p>
      )}
      <AreaRollupStrip cells={block.cells} />
      <ScrollableHint scrollCls="max-h-[28rem]">
        <Table>
          <CellTableHeader firstCol="Resto" firstColTitle="Outlet terpilih (area menyertai sebagai subteks)" />
          <TableBody>
            {cells.length === 0 ? (
              <EmptyRow colSpan={12}>Tidak ada outlet terpilih.</EmptyRow>
            ) : (
              cells.map((c) => (
                <CellRow
                  key={c.outletCode}
                  cell={c}
                  firstLabel={c.outletName ? `${c.outletCode} · ${c.outletName}` : c.outletCode}
                  firstSub={c.outletArea ?? 'Area tidak terdaftar'}
                />
              ))
            )}
          </TableBody>
        </Table>
      </ScrollableHint>
      {monthsWithData === 0 && (
        <p className="border-t border-border/40 px-3 py-1.5 text-[11px] text-muted-foreground">
          Belum ada data pada jendela periode ini.
        </p>
      )}
    </SectionShell>
  );
});

// ------------------------------------------------------------
// Blok per resto
// ------------------------------------------------------------

const OutletBlock = memo(function OutletBlock({
  outlet,
  blocks,
  sortMode,
}: {
  outlet: { code: string; name: string | null; area: string | null };
  blocks: CompareItemBlock[];
  sortMode: CompareSortMode;
}) {
  // Pasangan (blok item, sel outlet ini) — urut abjad nama blok,
  // lalu sort mode mengatur urutan baris.
  const rows = useMemo(() => {
    const pairs = blocks
      .map((block) => ({ block, cell: block.cells.find((c) => c.outletCode === outlet.code) }))
      .filter((p): p is { block: CompareItemBlock; cell: CompareCell } => p.cell != null);
    return pairs.sort((a, b) => {
      switch (sortMode) {
        case 'freq':
          return (
            (b.cell.habit?.frequency ?? -1) - (a.cell.habit?.frequency ?? -1) ||
            (b.cell.habit?.totalDeviation ?? -1) - (a.cell.habit?.totalDeviation ?? -1) ||
            a.block.item.localeCompare(b.block.item)
          );
        case 'outlet':
          return a.block.item.localeCompare(b.block.item);
        case 'total':
        default:
          return (
            (b.cell.habit?.totalDeviation ?? -1) - (a.cell.habit?.totalDeviation ?? -1) ||
            a.block.item.localeCompare(b.block.item)
          );
      }
    });
  }, [blocks, outlet.code, sortMode]);

  const withData = rows.filter((r) => r.cell.habit != null).length;
  const outletLabel = outlet.name ? `${outlet.code} · ${outlet.name}` : outlet.code;

  return (
    <SectionShell
      icon={<Store className="h-3.5 w-3.5" />}
      iconCls="bg-violet-50 dark:bg-violet-950/40 text-violet-700 dark:text-violet-400"
      title={`Bandingkan: ${outletLabel}`}
      info={{
        formula: 'Setiap baris = item terpilih pada outlet ini (mesin Kebiasaan Deviasi bagian B) + benchmark bagian D (median pembanding satuan sama, ≠ outlet ini)',
        description:
          'UNTUK APA: Melihat seluruh item khusus yang Anda curigai pada SATU resto — kebalikan mode per-item.\nCARA BACA: identik dengan mode per item; benchmark area mengikuti area outlet ini untuk SEMUA baris.\nACTION: Deretan baris merah pada satu resto → masalahnya resto-nya, bukan item-nya; deretan merah lintas resto pada satu item → masalahnya item/BOM-nya.',
      }}
      sub={
        <>
          {outlet.area ?? 'Area tidak terdaftar'} · {withData}/{rows.length} item berdata
        </>
      }
      contentCls="px-0"
    >
      <ScrollableHint scrollCls="max-h-[28rem]">
        <Table>
          <CellTableHeader firstCol="Item" firstColTitle="Item terpilih (satuan sebagai subteks)" />
          <TableBody>
            {rows.length === 0 ? (
              <EmptyRow colSpan={12}>Outlet ini tidak ada pada hasil.</EmptyRow>
            ) : (
              rows.map(({ block, cell }) => (
                <CellRow
                  key={`${outlet.code}-${block.itemId}`}
                  cell={cell}
                  firstLabel={block.item}
                  firstSub={block.satuan}
                />
              ))
            )}
          </TableBody>
        </Table>
      </ScrollableHint>
    </SectionShell>
  );
});

// ------------------------------------------------------------
// Grid utama + toolbar
// ------------------------------------------------------------

export const ItemCompareGrid = memo(function ItemCompareGrid({
  data,
  exportUrl,
}: {
  data: IdentitasItemCompareResult;
  /** URL endpoint Excel (param sama dengan permintaan compare);
   *  null = tanpa export. */
  exportUrl: string | null;
}) {
  const {
    compareGroupMode,
    setCompareGroupMode,
    compareSortMode,
    setCompareSortMode,
  } = useIdentitasCompareStore(
    useShallow((s) => ({
      compareGroupMode: s.compareGroupMode,
      setCompareGroupMode: s.setCompareGroupMode,
      compareSortMode: s.compareSortMode,
      setCompareSortMode: s.setCompareSortMode,
    })),
  );

  const downloadExcel = useCallback(() => {
    if (!exportUrl) return;
    const a = document.createElement('a');
    a.href = exportUrl;
    a.rel = 'noopener';
    document.body.appendChild(a);
    a.click();
    a.remove();
  }, [exportUrl]);

  if (data.items.length === 0 || data.outlets.length === 0) {
    return (
      <Card className="overflow-hidden shadow-md shadow-black/5 dark:shadow-black/20">
        <CardContent className="py-12 text-center">
          <div className="flex flex-col items-center">
            <GitCompareArrows className="h-6 w-6 text-muted-foreground/50 mb-3" />
            <p className="text-sm font-medium text-muted-foreground">Tidak ada hasil perbandingan</p>
            <p className="text-xs text-muted-foreground/60 mt-1">Ubah pilihan item atau resto/area untuk melihat perbandingan.</p>
          </div>
        </CardContent>
      </Card>
    );
  }

  const cellCount = data.items.length * data.outlets.length;
  const withDataCount = data.items.reduce(
    (s, b) => s + b.cells.filter((c) => c.habit != null).length,
    0,
  );

  return (
    <div className="space-y-3 min-w-0">
      {/* Toolbar — kelompok, urutan, export. */}
      <div className="flex flex-wrap items-center gap-2 min-w-0">
        <p className="text-xs text-muted-foreground tabular-nums min-w-0">
          <span className="font-medium text-foreground">
            {data.items.length} item × {data.outlets.length} resto
          </span>{' '}
          · {withDataCount}/{cellCount} sel berdata · periode {data.window.monthLabel}, {data.window.weekLabel} · jendela {data.window.months.length} bulan
        </p>

        <div className="ml-auto flex flex-wrap items-center gap-1.5 min-w-0">
          <div className="inline-flex rounded-md border bg-background p-0.5 shrink-0" role="group" aria-label="Mode kelompok perbandingan">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              aria-pressed={compareGroupMode === 'perItem'}
              className={`h-6 rounded-[5px] px-2.5 text-[11px] gap-1 ${compareGroupMode === 'perItem' ? 'bg-muted font-medium' : 'text-muted-foreground'}`}
              onClick={() => setCompareGroupMode('perItem')}
            >
              <Package className="h-3 w-3" /> Per item
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              aria-pressed={compareGroupMode === 'perResto'}
              className={`h-6 rounded-[5px] px-2.5 text-[11px] gap-1 ${compareGroupMode === 'perResto' ? 'bg-muted font-medium' : 'text-muted-foreground'}`}
              onClick={() => setCompareGroupMode('perResto')}
            >
              <Store className="h-3 w-3" /> Per resto
            </Button>
          </div>

          <Select
            value={compareSortMode}
            onValueChange={(v) => setCompareSortMode(v as CompareSortMode)}
          >
            <SelectTrigger aria-label="Urutan baris dalam blok" className="h-6 w-[150px] text-[11px] bg-background">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="total" className="text-xs">Urut: total deviasi</SelectItem>
              <SelectItem value="freq" className="text-xs">Urut: frekuensi</SelectItem>
              <SelectItem value="outlet" className="text-xs">Urut: kode resto</SelectItem>
            </SelectContent>
          </Select>

          {exportUrl && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-6 px-2 text-[11px] gap-1"
              onClick={downloadExcel}
              aria-label="Export perbandingan item ke Excel"
            >
              <Download className="h-3 w-3" /> Excel
            </Button>
          )}
        </div>
      </div>

      {/* Blok sesuai mode kelompok. */}
      {compareGroupMode === 'perItem' ? (
        data.items.map((b) => (
          <ItemBlock
            key={`${b.itemId}-${b.item}`}
            block={b}
            sortMode={compareSortMode}
            monthsWithData={data.window.monthsWithData}
          />
        ))
      ) : (
        data.outlets.map((o) => (
          <OutletBlock key={o.code} outlet={o} blocks={data.items} sortMode={compareSortMode} />
        ))
      )}

      {/* Keterbatasan level hasil. */}
      {data.meta.limitations.length > 0 && (
        <div className="rounded-lg border border-dashed border-border bg-muted/20 px-3 py-2">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground mb-1">
            Keterbatasan perbandingan
          </p>
          <ul className="space-y-0.5">
            {data.meta.limitations.map((l, i) => (
              <li key={i} className="text-xs leading-relaxed text-muted-foreground">· {l}</li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
});
