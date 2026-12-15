'use client';

// ============================================================
//  BenchmarkCard — Bagian D: "Benchmark per Item"
//  --------------------------------------------------------
//  Bandingkan outlet vs resto PEMBANDING (≠ outlet ini) untuk
//  item yang sama (identitas = itemId), satuan yang SAMA
//  (signature satuan identik — perbandingan qty lintas satuan
//  TIDAK pernah dilakukan):
//    · rata-rata |Σ qtyDeviasi/bulan| per bulan dengan data
//      (GRAIN-SYNC — peer diagregasi pada grain yang sama)
//    · Dev/BOM = Σ|Σ qtyDeviasi/bulan| ÷ Σ|qtyBom| (ternormalisasi
//      — metrik kedua bila tingkat pemakaian beda)
//  Median area & jaringan (BUKAN mean — anti-outlier), jumlah
//  resto pembanding SELALU ditampilkan, persentil posisi outlet,
//  bendera LEMAH bila pembanding < 5, dan jumlah pembanding yang
//  DIELUARKAN karena beda satuan (unitExcluded — eksplisit,
//  tidak digabung paksa). TIDAK ada skor komposit (spec D:
//  hanya metrik mentah + median + persentil).
// ============================================================

import { memo } from 'react';
import { Scale } from 'lucide-react';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { fmtNumFixed } from '@/lib/format';
import { BENCHMARK_MIN_COMPARABLE } from '@/lib/queries/identitas-resto/shared';
import type { BenchmarkSection } from '@/lib/queries/identitas-resto/shared';
import { SectionShell, EmptyRow, ScrollableHint, pct1 } from './parts';

const headCls = 'text-xs font-semibold uppercase tracking-wider h-9 px-3 whitespace-nowrap';

export const BenchmarkCard = memo(function BenchmarkCard({ benchmark }: { benchmark: BenchmarkSection }) {
  return (
    <SectionShell
      icon={<Scale className="h-3.5 w-3.5" />}
      iconCls="bg-teal-50 dark:bg-teal-950/40 text-teal-700 dark:text-teal-400"
      title="Benchmark per Item (Unit Sama)"
      info={{
        formula: 'Outlet = Σ|Σ qtyDeviasi/bulan| ÷ bulan dengan data; pembanding = MEDIAN resto LAIN dengan satuan sama',
        description:
          'UNTUK APA: Menempatkan kebiasaan outlet dalam konteks — "Air mineral 10 botol/bulan itu besar atau normal?" dijawab dengan median resto PEMBANDING (≠ outlet ini) untuk item & satuan yang sama.\nCARA BACA: n pembanding = resto ≠ outlet ini dengan data item itu DAN signature satuan identik, pada scope filter. Dev/BOM menormalkan terhadap pemakaian teoretis (Σ|qtyBom|) untuk perbandingan adil. LEMAH = pembanding < 5 resto (median jadi aritmetika, bukan bukti).\nCONTOH: Persentil 85 = 85% resto pembanding lebih rendah dari outlet ini untuk item tersebut.',
      }}
      sub={
        benchmark.scopeArea ? (
          <>
            Area outlet: <span className="font-medium">{benchmark.scopeArea}</span> ·{' '}
            {benchmark.rows.length} item top deviasi dibandingkan
          </>
        ) : (
          <>{benchmark.rows.length} item top deviasi dibandingkan</>
        )
      }
      contentCls="px-0"
    >
      {benchmark.weakNote && (
        <p className="mx-3 mt-3 rounded-md border border-amber-200 bg-amber-50/60 px-2.5 py-1.5 text-[11px] text-amber-800 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-300">
          {benchmark.weakNote}
        </p>
      )}
      {/* FULL-WIDTH-SECTIONS: tanpa min-w — 7 kolom numerik memuat
          lebar penuh seksi TANPA scroll horizontal. ScrollableHint
          (max-h-96 vertikal + thead sticky) tetap; hint 'geser' hanya
          muncul bila jendela lebih sempit dari tabel. */}
      <ScrollableHint scrollCls="max-h-96">
        <Table>
          <TableHeader className="sticky top-0 bg-background/95 dark:bg-zinc-900/95 backdrop-blur-sm shadow-sm z-10">
            <TableRow className="hover:bg-transparent">
              <TableHead className={`${headCls} text-left`}>Item</TableHead>
              <TableHead className={`${headCls} text-right`} title="Rata-rata |Σ qtyDeviasi per bulan| (bertanda per bulan dulu — grain sama dengan pembanding), satuan item">
                Outlet/Bulan
              </TableHead>
              <TableHead className={`${headCls} text-right`}>Dev/BOM</TableHead>
              <TableHead className={`${headCls} text-right`} title="Median area — resto PEMBANDING (≠ outlet ini) dengan data item ini, satuan sama">
                Median Area
              </TableHead>
              <TableHead className={`${headCls} text-right`} title="Median seluruh scope filter (jaringan) — resto pembanding ≠ outlet ini, satuan sama">
                Median Jaringan
              </TableHead>
              <TableHead className={`${headCls} text-right`} title="% resto pembanding (satuan sama, ≠ outlet ini) yang lebih rendah dari outlet ini">
                Persentil
              </TableHead>
              <TableHead className={`${headCls} text-right`} title="Resto PEMBANDING ≠ outlet ini dengan data item ini + satuan sama (area / scope)">
                n Pembanding
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {benchmark.rows.length === 0 ? (
              <EmptyRow colSpan={7}>
                Belum ada item yang bisa dibandingkan — butuh item deviasi outlet dengan data pembanding.
              </EmptyRow>
            ) : (
              benchmark.rows.map((r, idx) => {
                const aboveNet = r.networkMedianPerPeriod != null && r.outletAvgPerPeriod > r.networkMedianPerPeriod;
                return (
                  <TableRow
                    key={`${r.item}-${idx}`}
                    className={idx % 2 === 1 ? 'bg-muted/20 hover:bg-muted/30' : 'hover:bg-muted/30'}
                  >
                    {/* DESKTOP-UIUX: nama item wrap 2 baris (bukan truncate
                        satu baris); catatan satuan eksklusi boleh wrap. */}
                    <TableCell className="px-3 py-2 text-xs font-medium max-w-56 whitespace-normal">
                      <span
                        className="block line-clamp-2 min-w-0 [overflow-wrap:anywhere]"
                        title={`${r.item}${r.satuan ? ` (${r.satuan})` : ''}`}
                      >
                        {r.item}
                      </span>
                      {r.satuan && <span className="block text-[10px] text-muted-foreground font-normal">{r.satuan}</span>}
                      {r.unitExcluded > 0 && (
                        <span
                          className="mt-0.5 block text-[10px] text-amber-700 dark:text-amber-400"
                          title={r.unitNote ?? undefined}
                        >
                          ⚠ {r.unitExcluded} pembanding beda satuan — dikecualikan
                        </span>
                      )}
                    </TableCell>
                    <TableCell className="px-3 py-2 text-xs text-right tabular-nums font-semibold">
                      {/* IDENTITAS-FMT: qty bisa ≥ 1.000 — pemisah ribuan id-ID. */}
                      {fmtNumFixed(r.outletAvgPerPeriod, 2)}
                      <span className="block text-[10px] font-normal text-muted-foreground">
                        {r.outletPeriods} bulan data
                      </span>
                    </TableCell>
                    <TableCell className="px-3 py-2 text-xs text-right tabular-nums text-muted-foreground">
                      {r.outletDevBom == null ? '–' : pct1(r.outletDevBom * 100)}
                    </TableCell>
                    <TableCell className="px-3 py-2 text-xs text-right tabular-nums">
                      {r.areaMedianPerPeriod == null ? (
                        '–'
                      ) : (
                        <>
                          {fmtNumFixed(r.areaMedianPerPeriod, 2)}
                          <span className="block text-[10px] text-muted-foreground">n={r.areaComparable}</span>
                        </>
                      )}
                    </TableCell>
                    <TableCell className={`px-3 py-2 text-xs text-right tabular-nums ${aboveNet ? 'text-red-600 dark:text-red-400 font-semibold' : 'text-emerald-700 dark:text-emerald-400'}`}>
                      {r.networkMedianPerPeriod == null ? (
                        '–'
                      ) : (
                        <>
                          {fmtNumFixed(r.networkMedianPerPeriod, 2)}
                          <span className="block text-[10px] text-muted-foreground">n={r.networkComparable}</span>
                        </>
                      )}
                    </TableCell>
                    <TableCell className="px-3 py-2 text-xs text-right tabular-nums">
                      {r.percentilePct == null ? '–' : pct1(r.percentilePct)}
                    </TableCell>
                    <TableCell className="px-3 py-2 text-xs text-right tabular-nums text-muted-foreground">
                      {r.areaComparable}/{r.networkComparable}
                      {r.weak && (
                        <span
                          className="ml-1 rounded border border-amber-300 bg-amber-50/60 px-1 text-[10px] font-semibold text-amber-700 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-400"
                          title={`Pembanding < ${BENCHMARK_MIN_COMPARABLE} — kesimpulan lemah`}
                        >
                          LEMAH
                        </span>
                      )}
                    </TableCell>
                  </TableRow>
                );
              })
            )}
          </TableBody>
        </Table>
      </ScrollableHint>
      <p className="border-t border-border/40 px-3 py-1.5 text-[11px] leading-relaxed text-muted-foreground">
        Pembanding = resto LAIN (outlet ini tidak pernah masuk median/persentil) dengan data item itu pada scope filter dan
        signature satuan IDENTIK (mix satuan ditandai ⚠ dan tidak digabung). Persentil dihitung atas pembanding yang sah.
        Dev/BOM null bila Σ|qtyBom| = 0.
      </p>
    </SectionShell>
  );
});
