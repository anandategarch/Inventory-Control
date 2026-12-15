'use client';

// ============================================================
//  CharacteristicsTimelineCard — Bagian F: "Perubahan
//  Karakteristik"
//  --------------------------------------------------------
//  Timeline per bulan (weekLabel terpinned): arah dominan bulan
//  itu, loss/surplus, item deviator terbesar (evidence), dan
//  evolusi Waste/Susut/Trial (bar tri-warna proporsional — bukan
//  dekorasi: panjang = nominal bulan). Ringkasan perubahan:
//  jumlah transisi arah + item yang paling sering jadi penyimpang
//  utama + tren W/S/T. Bulan tanpa data ditandai TIDAK ADA —
//  tidak pernah "diluruskan" jadi nol.
//
//  DESKTOP-UIUX (audit tab Identitas, 6 temuan P0):
//  1. Label bulan TIDAK lagi di-truncate (kolom auto + nowrap).
//  2. Nama penyimpang utama TIDAK lagi truncate senyap — wrap 2
//     baris + tooltip penuh (nama + qty + satuan).
//  3. Loss/Surplus/Penjualan TIDAK lagi dipaksa satu baris —
//     kolom angka terpisah, sejajar, tabular-nums.
//  4. Lebar kolom proporsional isi (tabel min-w + scroll), bukan
//     grid fixed 7.5rem yang menyisakan ruang mati.
//  5. Baris bawah TIDAK lagi terpotong — pola ScrollArea
//     h-auto max-h-* (mengklip tanpa scrollbar, radix#1546)
//     diganti idiom div overflow-auto rumah tangga (WasteTab),
//     sticky thead ikut bekerja.
//  6. Label W/S/T bukan lagi text-[9px] inline — nilai berada di
//     bawah header kolom text-xs; hanya nominal yang tampil.
//  Istilah: "Top deviator" → "Penyimpang utama", "Sales" →
//  "Penjualan" (P2 — bahasa konsin dengan sisa tab).
// ============================================================

import { memo, useMemo } from 'react';
import { GitBranch } from 'lucide-react';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { fmtIDR, fmtNumFixed } from '@/lib/format';
import type { TimelinePoint, TimelineSection, WstKey } from '@/lib/queries/identitas-resto/shared';
import { SectionShell, EmptyRow, MiniBar, ScrollableHint, TrendTagView, wstMeta } from './parts';

const ARAH_META: Record<TimelinePoint['arah'], { label: string; cls: string }> = {
  LOSS: { label: 'Defisit', cls: 'text-red-600 dark:text-red-400' },
  SURPLUS: { label: 'Surplus', cls: 'text-emerald-700 dark:text-emerald-400' },
  NEUTRAL: { label: 'Seimbang', cls: 'text-muted-foreground' },
  TIDAK_ADA: { label: 'Tidak ada data', cls: 'text-muted-foreground/50' },
};

const headCls = 'text-xs font-semibold uppercase tracking-wider h-9 px-3 whitespace-nowrap';

/** W/S/T: kolom metrik tri-warna — bar proporsional + nominal. */
const WST_COLS: WstKey[] = ['waste', 'susut', 'trial'];

const wstVal = (key: WstKey, point: TimelinePoint): number =>
  key === 'waste' ? point.wasteNom : key === 'susut' ? point.susutNom : point.trialNom;

const wstCov = (key: WstKey, point: TimelinePoint): boolean =>
  key === 'waste' ? point.wasteCovered : key === 'susut' ? point.susutCovered : point.trialCovered;

export const CharacteristicsTimelineCard = memo(function CharacteristicsTimelineCard({
  timeline,
}: {
  timeline: TimelineSection;
}) {
  const maxWst = useMemo(
    () => Math.max(...timeline.points.map((p) => Math.max(p.wasteNom, p.susutNom, p.trialNom)), 0),
    [timeline.points],
  );

  return (
    <SectionShell
      icon={<GitBranch className="h-3.5 w-3.5" />}
      iconCls="bg-zinc-50 dark:bg-zinc-900/60 text-zinc-600 dark:text-zinc-400 border-zinc-200 dark:border-zinc-700"
      title="Perubahan Karakteristik per Periode"
      info={{
        formula: 'Satu baris per bulan pada weekLabel terpinned; bar W/S/T proporsional nominal bulan itu',
        description:
          'UNTUK APA: Melihat apakah "identitas" outlet stabil, membaik, atau bergeser — dominasi arah, penyimpang utama, dan evolusi Waste/Susut/Trial berdampingan per bulan.\nCARA BACA: Transisi arah = berapa kali arah dominan berubah antar bulan berurutan yang ada datanya. "Tidak ada data" jujur ditandai kosong — bulan tanpa upload tidak dihitung nol.\nACTION: Arah berubah > 2× + tren W/S/T meningkat = identitas sedang bergeser — cari penyebab (PIC baru, menu baru, volume naik).',
      }}
      sub={
        <>
          {timeline.arahDominanBerubah}× transisi arah
          {timeline.itemTeratasBerulang && (
            <>
              {' · '}
              <span className="font-medium">{timeline.itemTeratasBerulang.item}</span>{' '}
              penyimpang utama {timeline.itemTeratasBerulang.count}×
            </>
          )}
        </>
      }
    >
      <ScrollableHint scrollCls="max-h-[440px]">
        {/* FULL-WIDTH-SECTIONS: tanpa min-w — 9 kolom memuat lebar
            penuh seksi (±1232px @1280) TANPA scroll horizontal;
            urutan kolom tetap cerita-dulu (periode + arah +
            penyimpang). ScrollableHint tinggal jaring pengaman di
            jendela lebih sempit (fade + chip 'geser' hanya muncul
            bila benar-benar overflow). */}
        <Table>
          <TableHeader className="sticky top-0 bg-background/95 dark:bg-zinc-900/95 backdrop-blur-sm shadow-sm z-10">
            <TableRow className="hover:bg-transparent">
              <TableHead className={`${headCls} text-left`} aria-sort="ascending">
                Periode
              </TableHead>
              <TableHead className={`${headCls} text-left`}>Arah</TableHead>
              <TableHead className={`${headCls} text-left`}>Penyimpang utama</TableHead>
              <TableHead className={`${headCls} text-right text-red-600 dark:text-red-400`}>Loss</TableHead>
              <TableHead className={`${headCls} text-right text-emerald-700 dark:text-emerald-400`}>Surplus</TableHead>
              <TableHead className={`${headCls} text-right`}>Penjualan</TableHead>
              {WST_COLS.map((key) => {
                const meta = wstMeta(key);
                return (
                  <TableHead key={key} className={`${headCls} text-right ${meta.chip}`}>
                    {meta.label}
                  </TableHead>
                );
              })}
            </TableRow>
          </TableHeader>
          <TableBody>
            {timeline.points.length === 0 ? (
              <EmptyRow colSpan={9}>Jendela data kosong.</EmptyRow>
            ) : (
              timeline.points.map((p, idx) => {
                const arah = ARAH_META[p.arah];
                return p.hasData ? (
                  <TableRow
                    key={p.monthKey}
                    className={idx % 2 === 1 ? 'bg-muted/20 hover:bg-muted/30' : 'hover:bg-muted/30'}
                  >
                    {/* 1 — bulan penuh, tidak pernah truncate */}
                    <TableCell className="px-3 py-2 text-xs font-medium whitespace-nowrap">
                      {p.monthLabel}
                    </TableCell>
                    {/* 2 — arah dominan bulan itu */}
                    <TableCell className={`px-3 py-2 text-xs font-semibold whitespace-nowrap ${arah.cls}`}>
                      {arah.label}
                    </TableCell>
                    {/* 3 — penyimpang utama: wrap 2 baris + tooltip penuh,
                          tidak truncate senyap; ditempatkan SETELAH arah
                          agar cerita bulan itu utuh di paint pertama */}
                    <TableCell className="px-3 py-2 text-xs max-w-64 whitespace-normal">
                      {p.topDevItem ? (
                        <p
                          className="line-clamp-2 min-w-0 [overflow-wrap:anywhere]"
                          title={`${p.topDevItem}${p.topDevQty != null ? ` (±${fmtNumFixed(p.topDevQty, 2)} ${p.topDevSatuan ?? 'unit'})` : ''}`}
                        >
                          <span className="font-medium">{p.topDevItem}</span>
                          {p.topDevQty != null && (
                            <span className="text-muted-foreground">
                              {/* IDENTITAS-FMT: qty bisa ≥ 1.000 — pemisah ribuan id-ID. */}
                              {' '}(±{fmtNumFixed(p.topDevQty, 2)} {p.topDevSatuan ?? 'unit'})
                            </span>
                          )}
                        </p>
                      ) : (
                        <span className="text-muted-foreground/60 italic">Tidak ada deviasi tercatat</span>
                      )}
                    </TableCell>
                    {/* 4 — loss/surplus/penjualan: kolom terpisah, sejajar */}
                    <TableCell className="px-3 py-2 text-right text-xs tabular-nums font-semibold text-red-600 dark:text-red-400">
                      {fmtIDR(p.lossNominal)}
                    </TableCell>
                    <TableCell className="px-3 py-2 text-right text-xs tabular-nums font-semibold text-emerald-700 dark:text-emerald-400">
                      {fmtIDR(p.surplusNominal)}
                    </TableCell>
                    <TableCell
                      className="px-3 py-2 text-right text-xs tabular-nums text-muted-foreground"
                      title={p.sales == null ? 'Penjualan bulan ini tidak tersedia (MODE sales outlet bulan itu)' : undefined}
                    >
                      {p.sales == null ? '–' : fmtIDR(p.sales)}
                    </TableCell>
                    {/* 5 — W/S/T: bar + nominal di bawah header kolom
                          (bukan label 9px inline); NULL ≠ nol tetap '–' */}
                    {WST_COLS.map((key) => {
                      const meta = wstMeta(key);
                      const covered = wstCov(key, p);
                      const v = wstVal(key, p);
                      return (
                        <TableCell key={key} className="px-3 py-2 text-right align-top">
                          <div className="inline-block min-w-16 text-right">
                            <MiniBar value={covered ? v : 0} max={maxWst} cls={covered ? meta.bar : 'bg-muted-foreground/20'} />
                            <p
                              className={`mt-0.5 text-[10px] tabular-nums ${covered ? meta.chip : 'text-muted-foreground/50 italic'}`}
                              title={
                                covered
                                  ? undefined
                                  : 'Kolom kosong bulan ini — nilai belum terbukti (NULL ≠ nol)'
                              }
                            >
                              {covered ? fmtIDR(v) : '–'}
                            </p>
                          </div>
                        </TableCell>
                      );
                    })}
                  </TableRow>
                ) : (
                  <TableRow key={p.monthKey} className="bg-muted/10">
                    <TableCell className="px-3 py-2 text-xs font-medium whitespace-nowrap text-muted-foreground/70">
                      {p.monthLabel}
                    </TableCell>
                    <TableCell colSpan={8} className="px-3 py-2 text-xs text-muted-foreground/60 italic whitespace-normal">
                      Bulan tanpa data pada weekLabel ini — tidak dihitung sebagai nol.
                    </TableCell>
                  </TableRow>
                );
              })
            )}
          </TableBody>
        </Table>
      </ScrollableHint>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-border/60 px-3 py-2 text-[11px] text-muted-foreground">
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2 w-2 rounded-full bg-amber-500" aria-hidden="true" /> Waste
          <TrendTagView trend={timeline.wasteTrend} />
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2 w-2 rounded-full bg-orange-500" aria-hidden="true" /> Susut
          <TrendTagView trend={timeline.susutTrend} />
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2 w-2 rounded-full bg-teal-500" aria-hidden="true" /> Trial
          <TrendTagView trend={timeline.trialTrend} />
        </span>
      </div>
    </SectionShell>
  );
});
