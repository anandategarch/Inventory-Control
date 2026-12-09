'use client';

// ============================================================
//  Feature 3: Item-Level Peer Comparison
//  Top items at target outlet vs peer avg & peer best.
//  PEERTOP-R2 (user: "Ganti istilah target jadi nama resto target itu
//  sendiri ... Misal aku lagi filter kwggal berarti pakai nama kwggal
//  aja daripada Resto"): the "Target" column header (and the subtitle)
//  carries the outlet's own NAME instead of the generic word.
// ============================================================

import { memo } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Loader2, BarChart3, Package, RotateCcw } from 'lucide-react';
import { fmtIDR, fmtNum } from '@/lib/format';
import type { ItemComparisonResponse } from './types';

export const ItemLevelComparison = memo(function ItemLevelComparison({
  data,
  isLoading,
  error,
  targetName,
}: {
  data: ItemComparisonResponse | undefined;
  isLoading: boolean;
  error: Error | null;
  /** PEERTOP-R2: the target outlet's NAME (e.g. "KWGGAL" — from the
   *  main query's target row) — replaces the generic "Target" header;
   *  falls back to "Target" while the main query is still loading. */
  targetName?: string | null;
}) {
  // P23 D6 (LEFTOVER #5): retry affordance — parity with the 13 error states
  // that already offer "Coba Lagi". The items query lives in use-peer-queries
  // (no refetch prop threaded down), so retry = invalidate the
  // ['peer-comparison','items'] cache (same wiring QuickSettings uses for
  // the ['peer-comparison'] family).
  const queryClient = useQueryClient();
  const retry = () => {
    void queryClient.invalidateQueries({ queryKey: ['peer-comparison', 'items'] });
  };
  // PEERTOP-R2: headers/subtitle reference the outlet's own name.
  const tn = targetName || 'Target';
  return (
    <Card className="overflow-visible shadow-md shadow-black/5 dark:shadow-black/20">
      <CardHeader className="pb-2">
        <CardTitle className="text-sm flex items-center gap-2.5">
          <span className="flex h-7 w-7 items-center justify-center rounded-lg border bg-zinc-100 dark:bg-zinc-800/50 text-zinc-600 dark:text-zinc-300 shrink-0">
            <BarChart3 className="h-3.5 w-3.5" />
          </span>
          Item-Level Comparison
        </CardTitle>
        <p className="text-[11px] text-muted-foreground ml-9">
          Top 5 item di {tn}, dibandingkan dengan peer avg &amp; peer best.
        </p>
      </CardHeader>
      <CardContent>
        {isLoading ? (
          <div className="flex items-center justify-center py-8">
            <Loader2 className="h-5 w-5 animate-spin text-amber-600 dark:text-amber-400" />
          </div>
        ) : !data && !error ? (
          // FIX FE-2: When query is disabled (no outlet selected), show waiting state
          // instead of "Error: Unknown" (!data?.success = true when data=undefined)
          <p className="text-center text-xs text-muted-foreground py-6">
            Pilih outlet untuk melihat item-level comparison
          </p>
        ) : error || !data?.success ? (
          // P23 D5: "Error: … || 'Unknown'" → Indonesian headline + fallback.
          <div className="py-6 text-center space-y-2">
            <p className="text-xs text-red-600 dark:text-red-400">Gagal memuat item-level comparison: {error?.message || data?.error || 'Tidak diketahui'}</p>
            <Button onClick={retry} variant="outline" size="sm">
              <RotateCcw className="h-3.5 w-3.5" /> Coba Lagi
            </Button>
          </div>
        ) : !data.items || data.items.length === 0 ? (
          <p className="text-center text-xs text-muted-foreground py-6">
            Tidak ada item dengan deviasi signifikan pada periode ini.
          </p>
        ) : (
          <div className="space-y-3 max-h-[500px] overflow-y-auto pr-1">
            {data.items.map((item) => (
              <ItemComparisonBlock key={item.itemId} item={item} targetName={tn} />
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  );
});

const ItemComparisonBlock = memo(function ItemComparisonBlock({
  item,
  targetName,
}: {
  item: ItemComparisonResponse['items'][number];
  /** PEERTOP-R2: the target outlet's NAME — replaces the generic
   *  "Target" column header (user: "pakai nama kwggal aja"). */
  targetName: string;
}) {
  const fmtPctRatio = (v: number) => `${(v * 100).toFixed(1).replace('.', ',')}%`;
  const rows = [
    { label: 'QTY Deviasi', target: item.target.qtyDeviasi, avg: item.peerAvg.qtyDeviasi, best: item.peerBest.qtyDeviasi, gap: item.gap.qtyDeviasi, format: fmtNum },
    { label: 'Dev/BOM', target: item.target.devBom, avg: item.peerAvg.devBom, best: item.peerBest.devBom, gap: item.gap.devBom, format: fmtPctRatio },
    { label: 'Nominal', target: item.target.nominal, avg: item.peerAvg.nominal, best: item.peerBest.nominal, gap: item.gap.nominal, format: fmtIDR },
  ];

  return (
    <div className="rounded-lg border bg-muted/10 overflow-hidden">
      <div className="flex items-center justify-between px-3 py-2 border-b bg-muted/30 dark:bg-zinc-900/30">
        <h4 className="text-xs font-semibold flex items-center gap-1.5">
          <Package className="h-3.5 w-3.5 text-zinc-500 dark:text-zinc-400" aria-hidden />
          <span className="truncate" title={item.itemName}>{item.itemName}</span>
        </h4>
        <Badge variant="outline" className="text-[11px] h-4 tabular-nums font-medium">{item.peerCount} peer</Badge>
      </div>
      <Table>
        <TableHeader>
          <TableRow className="border-b hover:bg-transparent">
            <TableHead className="text-xs font-semibold uppercase tracking-wider h-7">Metrik</TableHead>
            <TableHead className="text-xs font-semibold uppercase tracking-wider h-7 text-right">{targetName}</TableHead>
            <TableHead className="text-xs font-semibold uppercase tracking-wider h-7 text-right">Rata-rata Peer</TableHead>
            <TableHead className="text-xs font-semibold uppercase tracking-wider h-7 text-right">Peer Terbaik</TableHead>
            <TableHead className="text-xs font-semibold uppercase tracking-wider h-7 text-right">Gap</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map(r => {
            // FIX FE-26: isWorse logic must account for signed values (qtyDeviasi, nominal can be negative=LOSS)
            // For signed metrics: "worse" = more negative (bigger loss). Compare ABS magnitudes.
            // For Dev/BOM (always positive ratio): higher = worse.
            const isSigned = r.label === 'QTY Deviasi' || r.label === 'Nominal';
            const isWorse = isSigned
              ? Math.abs(r.target) > Math.abs(r.best)  // bigger magnitude = worse
              : r.gap > 0;  // positive metric: gap > 0 = worse
            return (
              <TableRow key={r.label} className="hover:bg-muted/30 transition-colors">
                <TableCell className="text-xs py-1 font-medium">{r.label}</TableCell>
                <TableCell className="text-xs py-1 text-right font-mono font-semibold tabular-nums">{r.format(r.target)}</TableCell>
                <TableCell className="text-xs py-1 text-right font-mono text-muted-foreground tabular-nums">{r.format(r.avg)}</TableCell>
                <TableCell className="text-xs py-1 text-right font-mono text-emerald-700 dark:text-emerald-400 tabular-nums">{r.format(r.best)}</TableCell>
                <TableCell className={`text-xs py-1 text-right font-mono font-semibold tabular-nums ${isWorse ? 'text-red-600 dark:text-red-400' : 'text-emerald-700 dark:text-emerald-400'}`}>
                  {r.gap >= 0 ? '+' : ''}{r.format(r.gap)}
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </div>
  );
});
