'use client';

// ============================================================
//  DeviationHabitsCard — Bagian B: "Kebiasaan Deviasi per Item"
//  --------------------------------------------------------
//  Tabel kolom (spec B, semua terpenuhi):
//    Item · Satuan · Frekuensi (periode deviasi) · Cakupan data
//    (periode dengan data) · Rata-rata deviasi · Total deviasi ·
//    Arah dominan · Konsistensi · Tren · Kategori
//
//  Frekuensi dihitung PER PERIODE (bulan same-week), bukan per
//  baris record; periode tanpa data tidak pernah dihitung deviasi
//  nol (coverage hanya menghitung bulan dengan data). Judul
//  kolom (aria-sort) + sticky thead + zebra + tabular-nums.
// ============================================================

import { memo, useMemo, useState } from 'react';
import { ClipboardList } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { fmtNumFixed } from '@/lib/format';
import type { ItemHabitRow } from '@/lib/queries/identitas-resto/shared';
import { SectionShell, EmptyRow, KategoriBadge, ScrollableHint, TrendTagView, arahCls, arahLabel, pct1 } from './parts';

const headCls = 'text-xs font-semibold uppercase tracking-wider h-9 px-3 whitespace-nowrap';

export const DeviationHabitsCard = memo(function DeviationHabitsCard({
  habits,
  habitsTotal,
  cleanItemsCount,
  limit,
  monthsWithData,
}: {
  habits: ItemHabitRow[];
  habitsTotal: number;
  cleanItemsCount: number;
  limit: number;
  monthsWithData: number;
}) {
  const [expanded, setExpanded] = useState(false);

  const visible = useMemo(
    () => (expanded ? habits : habits.slice(0, limit)),
    [habits, limit, expanded],
  );

  return (
    <SectionShell
      icon={<ClipboardList className="h-3.5 w-3.5" />}
      iconCls="bg-red-50 dark:bg-red-950/40 text-red-600 dark:text-red-400"
      title="Kebiasaan Deviasi per Item"
      info={{
        formula: 'Frekuensi = jumlah bulan (weekLabel sama) dengan |Σ qtyDeviasi| > 0; Cakupan = bulan dengan data',
        description:
          'UNTUK APA: Menjawab "item mana yang jadi kebiasaan problematis outlet ini" — bukan sekadar item terbesar bulan ini.\nCARA BACA: Frekuensi dihitung per BULAN, bukan per baris. Bulan tanpa data tidak dihitung sebagai "deviasi nol" — Cakupan menunjukkan berapa bulan yang benar-benar punya data.\nCONTOH: Frekuensi 5 dari Cakupan 6 = item ini menyimpang hampir setiap bulan yang datanya ada.\nACTION: Item KONSISTEN defisit → periksa BOM/resep & pencatatan; FLUKTUATIF → periksa proses penerimaan barang.',
      }}
      sub={
        <>
          {habitsTotal} item dengan deviasi · {cleanItemsCount} item bersih tanpa deviasi
          {habitsTotal > habits.length && (
            <span className="text-muted-foreground/70"> · menampilkan {habits.length} teratas</span>
          )}
        </>
      }
      contentCls="px-0"
    >
      {/* DESKTOP-UIUX: ScrollArea h-auto max-h-96 lama mengklip baris
          bawah tanpa scrollbar berfungsi + thead sticky tidak menempel
          (radix#1546) — idiom div overflow-auto rumah tangga (WasteTab). */}
      <ScrollableHint scrollCls="max-h-96">
        <Table>
          <TableHeader className="sticky top-0 bg-background/95 dark:bg-zinc-900/95 backdrop-blur-sm shadow-sm z-10">
            <TableRow className="hover:bg-transparent">
              <TableHead className={`${headCls} text-left`}>Item</TableHead>
              <TableHead className={`${headCls} text-right`} aria-sort="descending" title="Tabel diurut frekuensi menurun, lalu total deviasi">
                Frekuensi
              </TableHead>
              <TableHead className={`${headCls} text-right`} title="Jumlah periode (bulan same-week) dengan data untuk item ini">
                Cakupan Data
              </TableHead>
              <TableHead className={`${headCls} text-right`} title="Rata-rata |Σ qtyDeviasi| per periode yang menyimpang">
                Rata-rata Dev.
              </TableHead>
              <TableHead className={`${headCls} text-right`} title="Σ |Σ qtyDeviasi| lintas jendela (abs per periode, lalu dijumlah)">
                Total Dev.
              </TableHead>
              <TableHead className={`${headCls} text-left`}>Arah Dominan</TableHead>
              <TableHead className={`${headCls} text-right`} title="Frekuensi ÷ Cakupan × 100%">
                Konsistensi
              </TableHead>
              <TableHead className={`${headCls} text-left`}>Tren</TableHead>
              <TableHead className={`${headCls} text-left`}>Kategori</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {visible.length === 0 ? (
              <EmptyRow colSpan={9}>
                {monthsWithData === 0
                  ? 'Belum ada data pada jendela periode ini.'
                  : 'Tidak ada item dengan deviasi pada jendela ini — semua item bersih.'}
              </EmptyRow>
            ) : (
              visible.map((r, idx) => (
                <TableRow
                  key={`${r.item}-${r.itemId}`}
                  className={idx % 2 === 1 ? 'bg-muted/20 hover:bg-muted/30' : 'hover:bg-muted/30'}
                >
                  {/* DESKTOP-UIUX: nama item wrap 2 baris (bukan truncate
                      satu baris) — identitas kebiasaan adalah nama itemnya;
                      satuan tetap sebagai subteks. */}
                  <TableCell className="px-3 py-2 text-xs font-medium max-w-64 whitespace-normal">
                    <span
                      className="block line-clamp-2 min-w-0 [overflow-wrap:anywhere]"
                      title={`${r.item}${r.satuan ? ` (${r.satuan})` : ''}`}
                    >
                      {r.item}
                    </span>
                    {r.satuan && <span className="block text-[10px] text-muted-foreground font-normal">{r.satuan}</span>}
                  </TableCell>
                  <TableCell className="px-3 py-2 text-xs text-right tabular-nums font-semibold">
                    {r.frequency}/{r.coverage}
                  </TableCell>
                  <TableCell className="px-3 py-2 text-xs text-right tabular-nums text-muted-foreground">
                    {r.coverage}
                  </TableCell>
                  <TableCell className="px-3 py-2 text-xs text-right tabular-nums">
                    {/* IDENTITAS-FMT: qty bisa ≥ 1.000 — pemisah ribuan
                        id-ID ("12.345,67"), bukan "12345,67" polos. */}
                    {r.avgDeviation == null ? '–' : fmtNumFixed(r.avgDeviation, 2)}
                  </TableCell>
                  <TableCell className="px-3 py-2 text-xs text-right tabular-nums">
                    {fmtNumFixed(r.totalDeviation, 2)}
                  </TableCell>
                  <TableCell className={`px-3 py-2 text-xs font-medium ${arahCls(r.arahDominan)}`}>
                    {arahLabel(r.arahDominan)}
                  </TableCell>
                  <TableCell className="px-3 py-2 text-xs text-right tabular-nums">
                    {r.consistencyPct == null ? '–' : pct1(r.consistencyPct)}
                  </TableCell>
                  <TableCell className="px-3 py-2 text-xs">
                    <TrendTagView trend={r.trend} />
                  </TableCell>
                  <TableCell className="px-3 py-2 text-xs">
                    <span title={r.alasan} className="block max-w-64">
                      <KategoriBadge kategori={r.kategori} />
                    </span>
                  </TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      </ScrollableHint>
      {habits.length > limit && (
        <div className="flex items-center justify-between gap-2 border-t border-border/60 px-3 py-2">
          {/* DEEP-AUDIT-R2 (P2): "berviasi" → "berdeviasi" — salah arti
              (variasi ≠ deviasi); kalimat sub kartu sudah bilang "item
              dengan deviasi". */}
          <p className="text-[11px] text-muted-foreground tabular-nums">
            Top {habits.length} dari {habitsTotal} item berdeviasi · urut frekuensi lalu total
          </p>
          <Button
            size="sm"
            variant="outline"
            className="h-7 px-2.5 text-[11px]"
            onClick={() => setExpanded((v) => !v)}
            aria-expanded={expanded}
          >
            {expanded ? 'Tampilkan lebih sedikit' : `Tampilkan semua ${habits.length}`}
          </Button>
        </div>
      )}
      <p className="border-t border-border/40 px-3 py-1.5 text-[11px] leading-relaxed text-muted-foreground">
        Total deviasi = Σ|deviasi| per bulan lalu dijumlah (abs-per-periode, konvensi BUG-2-9). Satuan tidak pernah
        dijumlah lintas item; hover badge kategori untuk alasan klasifikasi rule-based.
      </p>
    </SectionShell>
  );
});
