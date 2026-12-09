'use client';

// ============================================================
//  ElasticityCard — EW-3 Elastisitas Deviasi vs Penjualan
//  --------------------------------------------------------
//  "saat penjualan naik 10%, deviasi bergerak berapa? Item/resto
//  yang deviasinya tumbuh superlinear terhadap penjualan =
//  masalah portion control yang makin parah saat ramai."
//
//  Two levels: OUTLET (time-series slope from the outlet's own
//  months) and ITEM (within-outlet fixed-effects slope — "saat
//  outlet ini lebih ramai dari biasanya"). Only flagged slopes
//  (≥1.2×, |r| ≥ 0.5, ≥3 titik) render for items; outlets list
//  all with flagged first. Click → Resto deep-dive (outlet) /
//  Item Deep Dive (item) — the existing investigation bridges.
// ============================================================
import { memo } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Activity } from 'lucide-react';
import { FormulaInfo } from '@/components/dashboard/FormulaInfo';
import { useDashboard } from '@/hooks/useDashboard';
import { clickableRowProps } from '@/lib/a11y';
import { fmtIDR, fmtDecimal } from '@/lib/format';
import type { OutletElasticityResult, ItemElasticityResult } from '@/lib/queries/early-warning';
import { SubBlockHead, EmptyRow } from './parts';

function fmtSlope(v: number | null): string {
  if (v == null || !Number.isFinite(v)) return '–';
  return `${fmtDecimal(v, 2)}×`;
}

function fmtR(v: number | null): string {
  if (v == null || !Number.isFinite(v)) return '–';
  return fmtDecimal(v, 2);
}

export const ElasticityCard = memo(function ElasticityCard({
  outlets,
  items,
}: {
  outlets: OutletElasticityResult;
  items: ItemElasticityResult;
}) {
  const setFocusOutlet = useDashboard((s) => s.setFocusOutlet);
  const setDeepDiveItem = useDashboard((s) => s.setDeepDiveItem);
  const flaggedOutlets = outlets.outlets.filter((o) => o.flagged);

  return (
    <Card className="overflow-hidden shadow-md shadow-black/5 dark:shadow-black/20 min-w-0">
      <CardHeader className="pb-3">
        <CardTitle className="text-sm flex items-center gap-2.5">
          <span className="flex h-7 w-7 items-center justify-center rounded-lg border bg-amber-50 dark:bg-amber-950/40 text-amber-600 dark:text-amber-400 shrink-0">
            <Activity className="h-3.5 w-3.5" />
          </span>
          Elastisitas Deviasi vs Penjualan
          <FormulaInfo
            formula="Elastisitas = slope regresi (ln penjualan → ln deviasi); item = within-outlet (fixed effects)"
            description={'UNTUK APA: Menjawab "saat penjualan naik 10%, deviasi bergerak berapa?". Slope > 1 (superlinear) = deviasi tumbuh lebih cepat dari penjualan — indikasi portion control yang makin parah saat ramai (bukan sekali bumbu sekali pakai: volume tinggi justru melaraskan deviasi).\nCARA BACA: 1,0× = proporsional (10% penjualan → 10% deviasi). ≥1,2× + korelasi kuat (r ≥ 0,5) + ≥3 titik = FLAG (baris merah). Untuk item, slope dihitung within-outlet — "saat outlet INI lebih ramai dari biasanya", bukan membandingkan outlet besar vs kecil.\nCONTOH: KEJU MOZARELLA slope 23,4× (r 0,8, 36 titik di 12 resto) — saat resto makin ramai, deviasinya meledak jauh lebih dari proporsional.\nACTION: Item/resto superlinear → audit portion control & penimbangan di jam sibuk; bandingkan dengan item sejenis yang slope ≤1.'}
            example="KEJU MOZARELLA: 23,4× — deviasi naik 23% per 1% kenaikan penjualan (36 titik, 12 resto)"
            side="bottom"
          />
        </CardTitle>
        <p className="text-xs text-muted-foreground ml-9">
          <span className="font-medium tabular-nums">{outlets.flaggedCount}</span> resto superlinear ·{' '}
          <span className="font-medium tabular-nums">{items.flaggedCount}</span> item (dari{' '}
          <span className="tabular-nums">{items.itemsEvaluated}</span> item berdeviasi)
        </p>
      </CardHeader>
      <CardContent className="p-0">
        <ScrollArea className="h-80">
          <SubBlockHead tone="amber">RESTO — slope deret waktu (bulan vs bulan)</SubBlockHead>
          <Table>
            <TableHeader className="sticky top-0 bg-background/95 dark:bg-zinc-900/95 backdrop-blur-sm shadow-sm z-10">
              <TableRow className="border-b hover:bg-transparent">
                <TableHead className="text-xs font-semibold uppercase tracking-wider h-8 px-3">Resto</TableHead>
                <TableHead className="text-xs font-semibold uppercase tracking-wider h-8 px-3 text-right">Elastisitas</TableHead>
                <TableHead className="text-xs font-semibold uppercase tracking-wider h-8 px-3 text-right">r</TableHead>
                <TableHead className="text-xs font-semibold uppercase tracking-wider h-8 px-3 text-right">Titik</TableHead>
                <TableHead className="text-xs font-semibold uppercase tracking-wider h-8 px-3 text-right">|Dev| bln ini</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {flaggedOutlets.length === 0 ? (
                <EmptyRow colSpan={5}>
                  Tidak ada resto dengan slope superlinear (≥1,2×) pada jendela ini — deviasi vs penjualan proporsional atau sublinear.
                </EmptyRow>
              ) : (
                flaggedOutlets.map((o, i) => (
                  <TableRow
                    key={o.outletCode}
                    className={`cursor-pointer hover:bg-muted/40 transition-colors ${i % 2 === 1 ? 'bg-muted/20' : ''}`}
                    {...clickableRowProps(() => setFocusOutlet(o.outletCode))}
                  >
                    <TableCell className="px-3 py-2">
                      <div className="text-xs font-medium leading-tight whitespace-normal" title={o.outletName}>
                        {o.outletName}
                      </div>
                      <div className="text-xs text-muted-foreground">{o.outletCode} · {o.area}</div>
                    </TableCell>
                    <TableCell className="text-xs px-3 py-2 text-right tabular-nums font-semibold text-red-600 dark:text-red-400 whitespace-nowrap">
                      {fmtSlope(o.slope)}
                    </TableCell>
                    <TableCell className="text-xs px-3 py-2 text-right tabular-nums text-muted-foreground">{fmtR(o.r)}</TableCell>
                    <TableCell className="text-xs px-3 py-2 text-right tabular-nums text-muted-foreground">{o.nPoints} bln</TableCell>
                    <TableCell className="text-xs px-3 py-2 text-right tabular-nums whitespace-nowrap" title={`Penjualan bln ini ${fmtIDR(o.lastSales, false)}`}>
                      {fmtIDR(o.lastAbsNominal)}
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
          <SubBlockHead>ITEM — slope within-outlet (fixed effects)</SubBlockHead>
          <Table>
            <TableHeader className="sticky top-0 bg-background/95 dark:bg-zinc-900/95 backdrop-blur-sm shadow-sm z-10">
              <TableRow className="border-b hover:bg-transparent">
                <TableHead className="text-xs font-semibold uppercase tracking-wider h-8 px-3">Item</TableHead>
                <TableHead className="text-xs font-semibold uppercase tracking-wider h-8 px-3 text-right">Elastisitas</TableHead>
                <TableHead className="text-xs font-semibold uppercase tracking-wider h-8 px-3 text-right">r</TableHead>
                <TableHead className="text-xs font-semibold uppercase tracking-wider h-8 px-3 text-right">Titik</TableHead>
                <TableHead className="text-xs font-semibold uppercase tracking-wider h-8 px-3 text-right">Σ|Dev| bln ini</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {items.items.length === 0 ? (
                <EmptyRow colSpan={5}>
                  Tidak ada item dengan slope superlinear (≥1,2×, r ≥ 0,5) — portion control belum terindikasi memburuk saat ramai.
                </EmptyRow>
              ) : (
                items.items.map((it, i) => (
                  <TableRow
                    key={it.itemName}
                    className={`cursor-pointer hover:bg-muted/40 transition-colors ${i % 2 === 1 ? 'bg-muted/20' : ''}`}
                    {...clickableRowProps(() => setDeepDiveItem({ itemName: it.itemName, outletCode: null }))}
                  >
                    <TableCell className="px-3 py-2">
                      <div className="text-xs font-medium leading-tight whitespace-normal" title={it.itemName}>
                        {it.itemName}
                      </div>
                      {it.satuan ? (
                        <div className="text-[10px] text-muted-foreground leading-tight">{it.satuan} · {it.nOutlets} resto</div>
                      ) : (
                        <div className="text-[10px] text-muted-foreground leading-tight">{it.nOutlets} resto</div>
                      )}
                    </TableCell>
                    <TableCell className="text-xs px-3 py-2 text-right tabular-nums font-semibold text-red-600 dark:text-red-400 whitespace-nowrap">
                      {fmtSlope(it.slope)}
                    </TableCell>
                    <TableCell className="text-xs px-3 py-2 text-right tabular-nums text-muted-foreground">{fmtR(it.r)}</TableCell>
                    <TableCell className="text-xs px-3 py-2 text-right tabular-nums text-muted-foreground">{it.nPoints} pts</TableCell>
                    <TableCell className="text-xs px-3 py-2 text-right tabular-nums whitespace-nowrap">{fmtIDR(it.lastDev)}</TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </ScrollArea>
      </CardContent>
    </Card>
  );
});
