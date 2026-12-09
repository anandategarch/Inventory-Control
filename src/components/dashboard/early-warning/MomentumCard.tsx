'use client';

// ============================================================
//  MomentumCard — EW-4 Momentum Deviasi (akselerasi W1→W2→W3)
//  --------------------------------------------------------
//  "karena week itu kumulatif, laju perubahan antar-week bisa
//  dideteksi: item yang deviasinya melaju tiap week = early
//  warning sebelum akhir bulan, bukan baru ketahuan pas W4."
//
//  WEEK = snapshot kumulatif → selisih antar-week = tambahan
//  periode baru; dibagi panjang segmen aslinya (7/7/7/4 hari)
//  jadi LAJU HARIAN yang dapat dibandingkan. Momentum = laju
//  harian menaik tiap week. Proyeksi = cum sekarang + laju
//  terakhir × sisa hari sampai hari-25 (proyeksi, bukan aktual).
//  Click item → Item Deep Dive; click resto → Resto Analysis.
// ============================================================
import { memo } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Timer } from 'lucide-react';
import { FormulaInfo } from '@/components/dashboard/FormulaInfo';
import { useDashboard } from '@/hooks/useDashboard';
import { clickableRowProps } from '@/lib/a11y';
import { fmtIDR } from '@/lib/format';
import type { MomentumResult } from '@/lib/queries/early-warning';
import { SubBlockHead, EmptyRow } from './parts';

function weekShort(weekLabel: string): string {
  const n = weekLabel.replace(/\D/g, '');
  return n ? `W${n}` : weekLabel;
}

export const MomentumCard = memo(function MomentumCard({
  data,
  month,
}: {
  data: MomentumResult;
  month: string;
}) {
  const setFocusOutlet = useDashboard((s) => s.setFocusOutlet);
  const setDeepDiveItem = useDashboard((s) => s.setDeepDiveItem);
  const weeks = data.weekLabels;
  const measurable = weeks.length >= 2;

  return (
    <Card className="overflow-hidden shadow-md shadow-black/5 dark:shadow-black/20 min-w-0">
      <CardHeader className="pb-3">
        <CardTitle className="text-sm flex items-center gap-2.5">
          <span className="flex h-7 w-7 items-center justify-center rounded-lg border bg-yellow-50 dark:bg-yellow-950/40 text-yellow-600 dark:text-yellow-400 shrink-0">
            <Timer className="h-3.5 w-3.5" />
          </span>
          Momentum Deviasi — Akselerasi Antar-Week
          <FormulaInfo
            formula="Laju Wk = (Σ|dev| Wk − Σ|dev| W(k−1)) / hari segmen (7/7/7/4); momentum = laju harian menaik tiap week"
            description={'UNTUK APA: WEEK di data ini adalah snapshot KUMULATIF (W1 = hari 1-7, W2 = 1-14, W3 = 1-21, W4 = 1-25) — selisih antar-week = tambahan periode baru, jadi laju perubahan TERDETEKSI sebelum akhir bulan. Item yang lajunya menaik tiap week = early warning, bukan baru ketahuan pas W4.\nCARA BACA: Kolom "Laju Wk" = tambahan Σ|deviasi| per hari pada segmen tsb. Momentum (baris ditandai) = laju harian menaik STIKT di semua week. Proyeksi = Σ sekarang + laju terakhir × sisa hari (s.d. hari-25) — angka proyeksi, bukan aktual.\nCONTOH: laju W1 Rp 500rb/hari → W2 Rp 800rb/hari = melaju; proyeksi akhir bulan naik sesuai lajur terakhir.\nACTION: Item dengan momentum → cek sekarang (portion/pembulatan/susut di jam ramai) — jangan tunggu W4. Baris item dapat diklik untuk buka Item Deep Dive.'}
            example="AYAM POTONG: laju W1 Rp 300rb/hari → W2 Rp 700rb/hari — melaju, proyeksi 3,5× W1"
            side="bottom"
          />
        </CardTitle>
        <p className="text-xs text-muted-foreground ml-9">
          {weeks.length > 0 ? (
            <>
              <span className="font-medium">{weeks.map(weekShort).join(' → ')}</span> tercatat di {month} ·{' '}
              <span className="tabular-nums">{data.items.length}</span> item melaju ·{' '}
              <span className="tabular-nums">{data.outlets.length}</span> resto melaju
            </>
          ) : (
            <>Belum ada data week pada {month}.</>
          )}
        </p>
      </CardHeader>
      <CardContent className="p-0">
        <ScrollArea className="h-80">
          <SubBlockHead tone="yellow">ITEM — deviasi yang melaju tiap week</SubBlockHead>
          <Table>
            <TableHeader className="sticky top-0 bg-background/95 dark:bg-zinc-900/95 backdrop-blur-sm shadow-sm z-10">
              <TableRow className="border-b hover:bg-transparent">
                <TableHead className="text-xs font-semibold uppercase tracking-wider h-8 px-3">Item</TableHead>
                {weeks.map((w) => (
                  <TableHead key={w} className="text-xs font-semibold uppercase tracking-wider h-8 px-3 text-right">
                    Laju {weekShort(w)}
                  </TableHead>
                ))}
                <TableHead className="text-xs font-semibold uppercase tracking-wider h-8 px-3 text-right">Δ laju/hari</TableHead>
                <TableHead className="text-xs font-semibold uppercase tracking-wider h-8 px-3 text-right">Proyeksi s.d. hr-25</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {!measurable ? (
                <EmptyRow colSpan={3 + weeks.length}>
                  {weeks.length <= 1
                    ? `Momentum belum terukur — ${weeks.length <= 0 ? 'belum ada week' : `baru ${weeks.map(weekShort).join(', ')}`} yang tercatat di ${month}. Butuh ≥2 week.`
                    : 'Momentum belum terukur.'}
                </EmptyRow>
              ) : data.items.length === 0 ? (
                <EmptyRow colSpan={3 + weeks.length}>
                  Tidak ada item yang laju deviasinya menaik tiap week pada {month} — tambahan deviasi per week stabil atau menurun.
                </EmptyRow>
              ) : (
                data.items.map((it, i) => (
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
                        <div className="text-[10px] text-muted-foreground leading-tight">Σ|dev| {fmtIDR(it.cumLast)} · {it.satuan}</div>
                      ) : (
                        <div className="text-[10px] text-muted-foreground leading-tight">Σ|dev| {fmtIDR(it.cumLast)}</div>
                      )}
                    </TableCell>
                    {it.weeks.map((w) => (
                      <TableCell key={`${it.itemName}-${w.weekLabel}`} className="text-xs px-3 py-2 text-right tabular-nums text-muted-foreground whitespace-nowrap">
                        {/* AUDIT-002-FMT: fmtIDR — money rates carry the app-wide Rp
                            prefix; fmtNum left "114,7Rb"/"521" bare next to Rp-prefixed
                            neighbors. Null pace (unreported week) renders a dash. */}
                        {fmtIDR(w.dailyPace)}
                      </TableCell>
                    ))}
                    <TableCell className="text-xs px-3 py-2 text-right tabular-nums font-semibold text-red-600 dark:text-red-400 whitespace-nowrap">
                      {it.paceChange != null ? `+${fmtIDR(it.paceChange)}/hr` : '–'}
                    </TableCell>
                    <TableCell className="text-xs px-3 py-2 text-right tabular-nums whitespace-nowrap">
                      {fmtIDR(it.projectedTotal)}
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
          <SubBlockHead>RESTO — akselerasi level outlet</SubBlockHead>
          <Table>
            <TableHeader className="sticky top-0 bg-background/95 dark:bg-zinc-900/95 backdrop-blur-sm shadow-sm z-10">
              <TableRow className="border-b hover:bg-transparent">
                <TableHead className="text-xs font-semibold uppercase tracking-wider h-8 px-3">Resto</TableHead>
                {weeks.map((w) => (
                  <TableHead key={w} className="text-xs font-semibold uppercase tracking-wider h-8 px-3 text-right">
                    Laju {weekShort(w)}
                  </TableHead>
                ))}
                <TableHead className="text-xs font-semibold uppercase tracking-wider h-8 px-3 text-right">Δ laju/hari</TableHead>
                <TableHead className="text-xs font-semibold uppercase tracking-wider h-8 px-3 text-right">Proyeksi s.d. hr-25</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {!measurable || data.outlets.length === 0 ? (
                <EmptyRow colSpan={3 + weeks.length}>
                  {weeks.length <= 1
                    ? 'Butuh ≥2 week tercatat untuk mengukur laju antar-week.'
                    : `Tidak ada resto yang laju deviasinya menaik tiap week pada ${month}.`}
                </EmptyRow>
              ) : (
                data.outlets.map((o, i) => (
                  <TableRow
                    key={o.outletCode}
                    className={`cursor-pointer hover:bg-muted/40 transition-colors ${i % 2 === 1 ? 'bg-muted/20' : ''}`}
                    {...clickableRowProps(() => setFocusOutlet(o.outletCode))}
                  >
                    <TableCell className="px-3 py-2">
                      <div className="text-xs font-medium leading-tight whitespace-normal">{o.outletCode}</div>
                      <div className="text-[10px] text-muted-foreground leading-tight">Σ|dev| {fmtIDR(o.cumLast)}</div>
                    </TableCell>
                    {o.weeks.map((w) => (
                      <TableCell key={`${o.outletCode}-${w.weekLabel}`} className="text-xs px-3 py-2 text-right tabular-nums text-muted-foreground whitespace-nowrap">
                        {/* AUDIT-002-FMT: fmtIDR — see item table note. */}
                        {fmtIDR(w.dailyPace)}
                      </TableCell>
                    ))}
                    <TableCell className="text-xs px-3 py-2 text-right tabular-nums font-semibold text-red-600 dark:text-red-400 whitespace-nowrap">
                      {o.paceChange != null ? `+${fmtIDR(o.paceChange)}/hr` : '–'}
                    </TableCell>
                    <TableCell className="text-xs px-3 py-2 text-right tabular-nums whitespace-nowrap">
                      {fmtIDR(o.projectedTotal)}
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
