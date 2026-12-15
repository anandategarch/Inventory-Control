'use client';

// ============================================================
//  HabitAnomalyCard — Bagian E: "Habit vs Anomaly"
//  --------------------------------------------------------
//  Z-Score HISTORIS via engine LAMA (computeZScore dipakai ulang
//  — TIDAK menyalin rule engine). Perbedaan epistemic ditampilkan
//  eksplisit (spec E):
//    · KEBIASAAN (deskriptif)  → bagian B/C di atas — "resto ini
//      biasanya begini".
//    · ANOMALI (statistik)     → z periode BERJALAN vs riwayat
//      sendiri — "bulan ini menyimpang dari kebiasaannya".
//  Baseline < ambang runtime → "Belum cukup data" per baris
//  (tidak pernah dipaksa jadi angka). Disclaimer: z = indikasi
//  statistik, BUKAN penilaian kepatuhan SOP.
// ============================================================

import { memo } from 'react';
import { Activity } from 'lucide-react';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { fmtIDR, fmtNumFixed } from '@/lib/format';
import type { HabitAnomalySection, ZMetricRow } from '@/lib/queries/identitas-resto/shared';
import { SectionShell, EmptyRow, ScrollableHint } from './parts';

const headCls = 'text-xs font-semibold uppercase tracking-wider h-9 px-3 whitespace-nowrap';

const FLAG_META: Record<ZMetricRow['flag'], { label: string; cls: string }> = {
  HISTORICAL_HIGH: { label: 'ANOMALI TINGGI', cls: 'border-red-300 text-red-700 bg-red-50/60 dark:border-red-800 dark:text-red-400 dark:bg-red-950/30' },
  HISTORICAL_WARNING: { label: 'PERINGATAN', cls: 'border-amber-300 text-amber-700 bg-amber-50/60 dark:border-amber-800 dark:text-amber-400 dark:bg-amber-950/30' },
  NORMAL: { label: 'NORMAL', cls: 'border-emerald-300 text-emerald-700 bg-emerald-50/60 dark:border-emerald-800 dark:text-emerald-400 dark:bg-emerald-950/30' },
  INSUFFICIENT: { label: 'BELUM CUKUP DATA', cls: 'border-zinc-200 text-zinc-500 bg-zinc-50/40 dark:border-zinc-800 dark:text-zinc-400 dark:bg-zinc-900/20' },
  HOMOGEN: { label: 'TERLALU HOMOGEN', cls: 'border-zinc-200 text-zinc-500 bg-zinc-50/40 dark:border-zinc-800 dark:text-zinc-400 dark:bg-zinc-900/20' },
  TANPA_NILAI: { label: 'TANPA NILAI', cls: 'border-zinc-200 text-zinc-500 bg-zinc-50/40 dark:border-zinc-800 dark:text-zinc-400 dark:bg-zinc-900/20' },
};

function flagView(flag: ZMetricRow['flag']) {
  const m = FLAG_META[flag];
  return (
    <span className={`inline-flex items-center rounded-md border px-1.5 py-0.5 text-[10px] font-semibold whitespace-nowrap ${m.cls}`}>
      {m.label}
    </span>
  );
}

export const HabitAnomalyCard = memo(function HabitAnomalyCard({ section }: { section: HabitAnomalySection }) {
  return (
    <SectionShell
      icon={<Activity className="h-3.5 w-3.5" />}
      iconCls="bg-red-50 dark:bg-red-950/40 text-red-600 dark:text-red-400"
      title="Habit vs Anomaly (Z-Score Historis)"
      info={{
        formula: 'z = (|nilai bulan berjalan| − mean(|riwayat|)) ÷ stddev_samp(riwayat), N-1, exclude bulan berjalan',
        description:
          'UNTUK APA: Memisahkan KEBIASAAN (bagian B/C — "resto ini biasanya begini") dari ANOMALI ("bulan ini beda dari kebiasaannya"). Engine Z-Score historis yang SAMA dengan tab Historical dipakai ulang — bukan rule engine baru.\nCARA BACA: z > 2,0 = anomali tinggi (P1), z > 1,5 = peringatan. Baseline = bulan-bulan SEBELUM bulan berjalan pada weekLabel yang sama. Baris "Belum cukup data" = baseline < ambang runtime (default 4 bulan).\nACTION: Anomali tinggi di satu metrik → cari kejadian spesifik bulan itu (stok opname, event, pergantian PIC) — kebiasaan tidak berubah dalam satu bulan.',
      }}
      sub={`Periode berjalan vs ${section.minPeriods >= 0 ? `≥ ${section.minPeriods} bulan baseline` : 'riwayat'} · weekLabel sama lintas bulan`}
      contentCls="px-0"
    >
      {/* DESKTOP-UIUX: ScrollArea h-auto max-h-80 lama mengklip baris
          bawah tanpa scrollbar berfungsi (radix#1546) — idiom div
          overflow-auto rumah tangga. */}
      <ScrollableHint scrollCls="max-h-80">
        <Table>
          <TableHeader className="sticky top-0 bg-background/95 dark:bg-zinc-900/95 backdrop-blur-sm shadow-sm z-10">
            <TableRow className="hover:bg-transparent">
              <TableHead className={`${headCls} text-left`}>Metrik</TableHead>
              <TableHead className={`${headCls} text-right`}>Berjalan</TableHead>
              <TableHead className={`${headCls} text-right`} title="Mean |riwayat| (absolut, exclude bulan berjalan)">
                Mean Riwayat
              </TableHead>
              <TableHead className={`${headCls} text-right`} title="z = (|berjalan| − mean) ÷ stddev sampel (N-1)">
                z-Score
              </TableHead>
              <TableHead className={`${headCls} text-right`} title="Bulan baseline yang terpakai">
                n
              </TableHead>
              <TableHead className={`${headCls} text-left`}>Status</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {section.metrics.map((m, idx) => (
              <TableRow key={m.label} className={idx % 2 === 1 ? 'bg-muted/20 hover:bg-muted/30' : 'hover:bg-muted/30'}>
                <TableCell className="px-3 py-2 text-xs font-medium">{m.label}</TableCell>
                <TableCell className="px-3 py-2 text-xs text-right tabular-nums">
                  {/* DEEP-AUDIT-R2 (P1): `fmtDecimal(m.current ?? NaN, 2)`
                      merender literal "NaN" saat current == null dan
                      unit ≠ 'Rp' (tipe: "null bila bulan itu tanpa data"
                      — flag TANPA_NILAI ada persis untuk kasus ini).
                      Kontrak rumah: null → '–', tidak pernah "NaN"/0 palsu.
                      Nilai server tidak disentuh — hanya penampilan. */}
                  {/* IDENTITAS-FMT: qty bisa ≥ 1.000 — pemisah ribuan
                      id-ID; nilai & satuan tidak berubah. */}
                  {m.current == null ? '–' : m.unit === 'Rp' ? fmtIDR(m.current) : fmtNumFixed(m.current, 2)}
                </TableCell>
                {/* DESKTOP-UIUX: Mean Riwayat mengikuti SATUAN metrik —
                    dulu diformat fmtIDR untuk semua baris sehingga mean
                    metrik qty/rasio tampil sebagai "Rp" (salah satuan).
                    Nilai & rumus tidak berubah; hanya presentasi. */}
                <TableCell className="px-3 py-2 text-xs text-right tabular-nums text-muted-foreground">
                  {m.mean == null ? '–' : m.unit === 'Rp' ? fmtIDR(m.mean) : fmtNumFixed(m.mean, 2)}
                </TableCell>
                <TableCell
                  className={`px-3 py-2 text-xs text-right tabular-nums font-semibold ${
                    m.z == null
                      ? 'text-muted-foreground'
                      : m.z > 2
                        ? 'text-red-600 dark:text-red-400'
                        : m.z > 1.5
                          ? 'text-amber-700 dark:text-amber-400'
                          : 'text-emerald-700 dark:text-emerald-400'
                  }`}
                >
                  {m.z == null ? '–' : fmtNumFixed(m.z, 2)}
                </TableCell>
                <TableCell className="px-3 py-2 text-xs text-right tabular-nums text-muted-foreground">{m.n}</TableCell>
                <TableCell className="px-3 py-2 text-xs">{flagView(m.flag)}</TableCell>
              </TableRow>
            ))}
            {section.topItems.length > 0 && (
              <>
                <TableRow className="hover:bg-transparent">
                  <TableCell colSpan={6} className="px-3 pt-2 pb-1">
                    <span className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                      Z per item — 2 kebiasaan teratas
                    </span>
                  </TableCell>
                </TableRow>
                {section.topItems.map((it, idx) => (
                  <TableRow key={it.item} className={idx % 2 === 1 ? 'bg-muted/20 hover:bg-muted/30' : 'hover:bg-muted/30'}>
                    <TableCell className="px-3 py-2 text-xs font-medium max-w-56 whitespace-normal">
                      <span className="block line-clamp-2 min-w-0 [overflow-wrap:anywhere]" title={it.item}>{it.item}</span>
                      {it.satuan && <span className="block text-[10px] text-muted-foreground font-normal">{it.satuan}</span>}
                    </TableCell>
                    <TableCell className="px-3 py-2 text-xs text-right tabular-nums">
                      {it.currentQty == null ? '–' : fmtNumFixed(it.currentQty, 2)}
                    </TableCell>
                    <TableCell className="px-3 py-2 text-xs text-right text-muted-foreground">–</TableCell>
                    <TableCell
                      className={`px-3 py-2 text-xs text-right tabular-nums font-semibold ${
                        it.z == null
                          ? 'text-muted-foreground'
                          : it.z > 2
                            ? 'text-red-600 dark:text-red-400'
                            : it.z > 1.5
                              ? 'text-amber-700 dark:text-amber-400'
                              : 'text-emerald-700 dark:text-emerald-400'
                      }`}
                    >
                      {it.z == null ? '–' : fmtNumFixed(it.z, 2)}
                    </TableCell>
                    <TableCell className="px-3 py-2 text-xs text-right tabular-nums text-muted-foreground">{it.n}</TableCell>
                    <TableCell className="px-3 py-2 text-xs">{flagView(it.flag)}</TableCell>
                  </TableRow>
                ))}
              </>
            )}
            {section.metrics.length === 0 && (
              <EmptyRow colSpan={6}>Belum ada metrik — jendela data kosong.</EmptyRow>
            )}
          </TableBody>
        </Table>
      </ScrollableHint>
      <p className="border-t border-border/40 px-3 py-1.5 text-[11px] leading-relaxed text-muted-foreground">
        {section.disclaimer} Ambang: z &gt; 2,0 kritis · z &gt; 1,5 peringatan (runtime Settings, sama dengan tab
        Historical). Stddev 0 → &quot;terlalu homogen&quot;, bukan z = 0.
      </p>
    </SectionShell>
  );
});
