'use client';

// ============================================================
//  TwinsCard — EW-2 Twin Resto
//  --------------------------------------------------------
//  "tiap resto punya 'twin' tetap (penjualan terdekat se-area),
//  dan gap deviasinya dilacak bulan-demi-bulan. Resto yang
//  melebar dari twinnya = sinyal lebih tajam daripada ranking
//  statis."
//
//  One row per outlet: its fixed twin (name + sales pair), the
//  current deviation gap vs the twin, the month-over-month
//  change, and a status chip (melebar / menyempit / stabil).
//  Row click → setFocusOutlet (Resto deep-dive bridge).
// ============================================================
import { memo } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Badge } from '@/components/ui/badge';
import { Users } from 'lucide-react';
import { FormulaInfo } from '@/components/dashboard/FormulaInfo';
import { useDashboard } from '@/hooks/useDashboard';
import { clickableRowProps } from '@/lib/a11y';
import { fmtIDR, fmtPctAbs } from '@/lib/format';
import type { TwinsResult, TwinRow } from '@/lib/queries/early-warning';
import { EmptyRow } from './parts';

export const TwinsCard = memo(function TwinsCard({ data }: { data: TwinsResult }) {
  const setFocusOutlet = useDashboard((s) => s.setFocusOutlet);
  const pairs = data.pairs;

  return (
    <Card className="overflow-hidden shadow-md shadow-black/5 dark:shadow-black/20 min-w-0">
      <CardHeader className="pb-3">
        <CardTitle className="text-sm flex items-center gap-2.5">
          <span className="flex h-7 w-7 items-center justify-center rounded-lg border bg-teal-50 dark:bg-teal-950/40 text-teal-600 dark:text-teal-400 shrink-0">
            <Users className="h-3.5 w-3.5" />
          </span>
          Twin Resto — Gap vs Pasangan Se-Area
          <FormulaInfo
            formula="Twin = resto se-area dengan median penjualan terdekat (tetap selama jendela); gap = |deviasi resto| − |deviasi twin|"
            description={'UNTUK APA: Twin = benchmark alami tiap resto (penjualan paling mirip se-area). Gap deviasi vs twin yang MELEBAR bulan-demi-bulan = sinyal lebih tajam daripada ranking statis, karena twin mengontrol ukuran penjualan.\nCARA BACA: Gap positif = resto lebih menyimpang dari twinnya. "Melebar" = gap bulan ini > bulan lalu. Alert (merah) = melebar DAN gap ≥ Rp 5jt. Klik baris untuk buka Resto Analysis resto tsb.\nCONTOH: SOLO01 twin SRGPAR (penjualan 83jt vs 98jt). Gap naik Rp 1,35jt → Rp 66,7jt = melebar tajam — cek SOLO01 bulan ini.\nACTION: Resto dengan gap melebar → investigasi sebelum jadi krisis; gap negatif/menyempit = lebih sehat dari twinnya.'}
            example="SOLO01 gap vs SRGPAR: Rp 1,3jt → Rp 66,7jt (melebar, alert)"
            side="bottom"
          />
        </CardTitle>
        <p className="text-xs text-muted-foreground ml-9">
          <span className="tabular-nums">{data.pairsEvaluated}</span> pasangan dilacak ·{' '}
          <span className="font-medium text-red-600 dark:text-red-400 tabular-nums">{data.alertCount}</span>{' '}
          melebar signifikan
        </p>
      </CardHeader>
      <CardContent className="p-0">
        <ScrollArea className="h-80">
          <Table>
            <TableHeader className="sticky top-0 bg-background/95 dark:bg-zinc-900/95 backdrop-blur-sm shadow-sm z-10">
              <TableRow className="border-b hover:bg-transparent">
                <TableHead className="text-xs font-semibold uppercase tracking-wider h-8 px-3">Resto · Twin</TableHead>
                <TableHead className="text-xs font-semibold uppercase tracking-wider h-8 px-3 text-right">Penjualan (med)</TableHead>
                <TableHead className="text-xs font-semibold uppercase tracking-wider h-8 px-3 text-right">Gap bln ini</TableHead>
                <TableHead className="text-xs font-semibold uppercase tracking-wider h-8 px-3 text-right">Δ vs bln lalu</TableHead>
                <TableHead className="text-xs font-semibold uppercase tracking-wider h-8 px-3 text-right">Status</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {pairs.length === 0 ? (
                <EmptyRow colSpan={5}>
                  Belum ada pasangan twin — dibutuhkan ≥2 resto se-area dengan data penjualan pada jendela ini.
                </EmptyRow>
              ) : (
                pairs.map((p, i) => (
                  <TableRow
                    key={`${p.outletCode}-${p.twinCode}`}
                    className={`cursor-pointer hover:bg-muted/40 transition-colors ${i % 2 === 1 ? 'bg-muted/20' : ''} ${p.alert ? 'bg-red-50/30 dark:bg-red-950/10' : ''}`}
                    {...clickableRowProps(() => setFocusOutlet(p.outletCode))}
                  >
                    <TableCell className="px-3 py-2">
                      <div className="text-xs font-medium leading-tight whitespace-normal" title={p.outletName}>
                        {p.outletName}
                      </div>
                      <div className="text-xs text-muted-foreground leading-tight">
                        twin: <span title={p.twinName}>{p.twinName}</span>
                        {p.salesGapPct != null && (
                          <span className="text-muted-foreground/80" title="Selisih median penjualan vs twin">
                            {' '}({fmtPctAbs(p.salesGapPct)})
                          </span>
                        )}
                      </div>
                      <div className="text-[10px] text-muted-foreground/70 leading-tight">{p.outletCode} · {p.area}</div>
                    </TableCell>
                    <TableCell className="text-xs px-3 py-2 text-right tabular-nums text-muted-foreground whitespace-nowrap">
                      <span title={`Twin: ${fmtIDR(p.twinSalesMedian, false)}`}>{fmtIDR(p.salesMedian)}</span>
                    </TableCell>
                    <TableCell className={`text-xs px-3 py-2 text-right tabular-nums font-semibold whitespace-nowrap ${p.currentGap > 0 ? '' : 'text-muted-foreground'}`}>
                      <span className={p.currentGap > 0 ? (p.alert ? 'text-red-600 dark:text-red-400' : '') : 'text-emerald-600 dark:text-emerald-400'}>
                        {fmtIDR(p.currentGap)}
                      </span>
                    </TableCell>
                    <TableCell className="text-xs px-3 py-2 text-right tabular-nums whitespace-nowrap">
                      {p.prevGap == null ? (
                        <span className="text-muted-foreground">–</span>
                      ) : (
                        <span
                          className={
                            p.currentGap > p.prevGap
                              ? 'text-red-600 dark:text-red-400'
                              : p.currentGap < p.prevGap
                                ? 'text-emerald-600 dark:text-emerald-400'
                                : 'text-muted-foreground'
                          }
                          title={`${fmtIDR(p.prevGap)} → ${fmtIDR(p.currentGap)}`}
                        >
                          {p.currentGap > p.prevGap ? '▲' : p.currentGap < p.prevGap ? '▼' : '='} {fmtIDR(p.currentGap - p.prevGap)}
                        </span>
                      )}
                    </TableCell>
                    <TableCell className="text-xs px-3 py-2 text-right">
                      {p.alert ? (
                        <Badge variant="outline" className="h-4 px-1.5 py-0 text-[10px] border-red-300/70 dark:border-red-800/70 text-red-700 dark:text-red-400 bg-red-50/60 dark:bg-red-950/30">
                          melebar
                        </Badge>
                      ) : p.widening ? (
                        <Badge variant="outline" className="h-4 px-1.5 py-0 text-[10px] border-amber-300/70 dark:border-amber-800/70 text-amber-700 dark:text-amber-400 bg-amber-50/60 dark:bg-amber-950/30">
                          melebar (kecil)
                        </Badge>
                      ) : p.prevGap != null ? (
                        <Badge variant="outline" className="h-4 px-1.5 py-0 text-[10px] text-muted-foreground">
                          {p.currentGap < p.prevGap ? 'menyempit' : 'stabil'}
                        </Badge>
                      ) : (
                        <Badge variant="outline" className="h-4 px-1.5 py-0 text-[10px] text-muted-foreground">
                          1 bulan
                        </Badge>
                      )}
                    </TableCell>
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

// Re-export for potential consumers (type-only).
export type { TwinRow };
