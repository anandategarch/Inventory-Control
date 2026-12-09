'use client';

// ============================================================
//  MoversCard — EW-1 Movers / Delta Ranking
//  --------------------------------------------------------
//  "outlet yang peringkatnya memburuk paling cepat minggu-ke-
//  minggu, terpisah dari yang memang sudah buruk lama (beda
//  tindakan: intervensi darurat vs program perbaikan)."
//
//  Two separated lists in one card (the separation the request
//  asked for):
//    A. INTERVENSI DARURAT — rank jumped ≥3 positions toward the
//       worst in the last month (isMover).
//    B. PROGRAM PERBAIKAN — chronically in the worst quartile of
//       the scope across ≥3 months (isChronic).
//  Row click → setFocusOutlet (the existing Resto deep-dive
//  bridge, same as OutletHealthRanking rows).
// ============================================================
import { memo } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Badge } from '@/components/ui/badge';
import { Zap } from 'lucide-react';
import { FormulaInfo } from '@/components/dashboard/FormulaInfo';
import { useDashboard } from '@/hooks/useDashboard';
import { clickableRowProps } from '@/lib/a11y';
import type { MoversResult, MoverRow } from '@/lib/queries/early-warning';
import { SubBlockHead, EmptyRow } from './parts';

const MOVER_SUB_LINE = 'A · INTERVENSI DARURAT — peringkat melompat ≥3 posisi bulan ini';
const CHRONIC_SUB_LINE = 'B · PROGRAM PERBAIKAN — kuartil terburuk konsisten ≥3 bulan';

export const MoversCard = memo(function MoversCard({ data }: { data: MoversResult }) {
  const movers = data.outlets.filter((o) => o.isMover);
  const chronic = data.outlets.filter((o) => o.isChronic && !o.isMover);

  return (
    <Card className="overflow-hidden shadow-md shadow-black/5 dark:shadow-black/20 min-w-0">
      <CardHeader className="pb-3">
        <CardTitle className="text-sm flex items-center gap-2.5">
          <span className="flex h-7 w-7 items-center justify-center rounded-lg border bg-red-50 dark:bg-red-950/40 text-red-600 dark:text-red-400 shrink-0">
            <Zap className="h-3.5 w-3.5" />
          </span>
          Movers — Rank Memburuk Cepat
          <FormulaInfo
            formula="Rank per bulan = urutan |Σ deviasi| (1 = terburuk); Δrank = rank bln lalu − rank bln ini"
            description={'UNTUK APA: Memisahkan resto yang PERINGKATNYA memburuk cepat (butuh intervensi darurat) dari yang memang sudah buruk lama (butuh program perbaikan jangka panjang).\nCARA BACA: MOVER = lompatan ≥3 posisi ke arah rank 1 dalam satu bulan. KRONIS = rata-rata peringkat di kuartil terburuk selama ≥3 bulan. Klik baris untuk buka Resto Analysis resto tsb.\nCONTOH: JKTBKT rank 7 → 2 (Δ+5) = mover. BKTRWA rata-rata rank 2,3 selama 3 bulan = kronis.\nACTION: MOVER → cek apa yang berubah bulan ini (PIC, supplier, menu). KRONIS → program perbaikan terstruktur, bukan tindakan insidental.'}
            example="JKTBKT: November rank 7 → Desember rank 2 = Δ+5, intervensi darurat"
            side="bottom"
          />
        </CardTitle>
        <p className="text-xs text-muted-foreground ml-9">
          <span className="font-medium tabular-nums">{movers.length}</span> mover ·{' '}
          <span className="font-medium tabular-nums">{chronic.length}</span> kronis ·{' '}
          <span className="tabular-nums">{data.scopeSize}</span> resto dilacak
        </p>
      </CardHeader>
      <CardContent className="p-0">
        <ScrollArea className="h-80">
          <SubBlockHead tone="red">{MOVER_SUB_LINE}</SubBlockHead>
          <Table>
            <TableHeader className="sticky top-0 bg-background/95 dark:bg-zinc-900/95 backdrop-blur-sm shadow-sm z-10">
              <TableRow className="border-b hover:bg-transparent">
                <TableHead className="text-xs font-semibold uppercase tracking-wider w-8 h-8 px-3">#</TableHead>
                <TableHead className="text-xs font-semibold uppercase tracking-wider h-8 px-3">Resto</TableHead>
                <TableHead className="text-xs font-semibold uppercase tracking-wider h-8 px-3 text-right">Rank</TableHead>
                <TableHead className="text-xs font-semibold uppercase tracking-wider h-8 px-3 text-right">Δ</TableHead>
                <TableHead className="text-xs font-semibold uppercase tracking-wider h-8 px-3 text-right">Avg</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {movers.length === 0 ? (
                <EmptyRow colSpan={5}>
                  Tidak ada resto yang peringkatnya melompat ≥3 posisi bulan ini — tidak ada kandidat intervensi darurat.
                </EmptyRow>
              ) : (
                movers.map((o, i) => <MoverTableRow key={o.outletCode} row={o} idx={i} />)
              )}
            </TableBody>
          </Table>
          <SubBlockHead>{CHRONIC_SUB_LINE}</SubBlockHead>
          <Table>
            <TableHeader className="sticky top-0 bg-background/95 dark:bg-zinc-900/95 backdrop-blur-sm shadow-sm z-10">
              <TableRow className="border-b hover:bg-transparent">
                <TableHead className="text-xs font-semibold uppercase tracking-wider w-8 h-8 px-3">#</TableHead>
                <TableHead className="text-xs font-semibold uppercase tracking-wider h-8 px-3">Resto</TableHead>
                <TableHead className="text-xs font-semibold uppercase tracking-wider h-8 px-3 text-right">Rank bln ini</TableHead>
                <TableHead className="text-xs font-semibold uppercase tracking-wider h-8 px-3 text-right">Avg rank</TableHead>
                <TableHead className="text-xs font-semibold uppercase tracking-wider h-8 px-3 text-right">Bulan</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {chronic.length === 0 ? (
                <EmptyRow colSpan={5}>
                  Tidak ada resto yang konsisten di kuartil terburuk selama ≥3 bulan pada jendela ini.
                </EmptyRow>
              ) : (
                chronic.map((o, i) => <MoverTableRow key={o.outletCode} row={o} idx={i} chronic />)
              )}
            </TableBody>
          </Table>
        </ScrollArea>
      </CardContent>
    </Card>
  );
});

function MoverTableRow({
  row,
  idx,
  chronic = false,
}: {
  row: MoverRow;
  idx: number;
  chronic?: boolean;
}) {
  const setFocusOutlet = useDashboard((s) => s.setFocusOutlet);
  const delta = row.deltaRank;
  return (
    <TableRow
      className={`cursor-pointer hover:bg-muted/40 transition-colors ${idx % 2 === 1 ? 'bg-muted/20' : ''}`}
      {...clickableRowProps(() => setFocusOutlet(row.outletCode))}
    >
      <TableCell className="text-xs text-muted-foreground px-3 py-2 tabular-nums">{idx + 1}</TableCell>
      <TableCell className="px-3 py-2">
        <div className="text-xs font-medium leading-tight whitespace-normal" title={row.outletName}>
          {row.outletName}
          {row.isMover && row.isChronic ? (
            <Badge variant="outline" className="ml-1.5 h-4 px-1 py-0 text-[10px] border-red-300/70 dark:border-red-800/70 text-red-700 dark:text-red-400 bg-red-50/60 dark:bg-red-950/30">
              kronis+melompat
            </Badge>
          ) : null}
        </div>
        <div className="text-xs text-muted-foreground">{row.outletCode} · {row.area}</div>
      </TableCell>
      <TableCell className="text-xs px-3 py-2 text-right tabular-nums font-medium whitespace-nowrap">
        {chronic ? (
          row.currentRank
        ) : (
          <>
            <span className="text-muted-foreground">{row.prevRank}</span>
            <span className="text-muted-foreground mx-0.5">→</span>
            <span className="font-semibold">{row.currentRank}</span>
          </>
        )}
      </TableCell>
      <TableCell className="text-xs px-3 py-2 text-right tabular-nums whitespace-nowrap">
        {chronic ? (
          <span className="text-muted-foreground">{row.monthsTracked} bln</span>
        ) : (
          <span
            className={
              delta != null && delta > 0
                ? 'font-semibold text-red-600 dark:text-red-400'
                : delta != null && delta < 0
                  ? 'font-semibold text-emerald-600 dark:text-emerald-400'
                  : 'text-muted-foreground'
            }
          >
            {delta != null ? `${delta > 0 ? '+' : ''}${delta} posisi` : '–'}
          </span>
        )}
      </TableCell>
      <TableCell className="text-xs px-3 py-2 text-right tabular-nums">
        {chronic ? (
          <span className="text-muted-foreground">{row.avgRank.toFixed(1)}</span>
        ) : (
          <span className="text-muted-foreground">{row.monthsTracked} bln</span>
        )}
      </TableCell>
    </TableRow>
  );
}
