'use client';

// ============================================================
//  Identitas Resto — shared UI atoms
//  --------------------------------------------------------
//  Kontrak warna §15 (CONVENTIONS): red = defisit/memburuk/kritis,
//  emerald = surplus/membaik, amber = brand/waste/tekanan,
//  zinc = netral/data kurang. TIDAK ada indigo/blue.
//  Semua angka pakai tabular-nums; null → '–' (en-dash), tidak
//  pernah 0 palsu.
// ============================================================

import { type ReactNode } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { FormulaInfo } from '@/components/dashboard/FormulaInfo';
import { fmtDecimal } from '@/lib/format';
import type { ArahDominan, HabitKategori, TrendTag, WstKey, WstDominant } from '@/lib/queries/identitas-resto/shared';

// ------------------------------------------------------------
// Format helpers lokal (pct di payload disimpan 0-100, fmtPct
// format.ts menerima fraksi — jadi pct 0-100 diformat di sini)
// ------------------------------------------------------------

export function pct1(v: number | null | undefined): string {
  return v == null || !Number.isFinite(v) ? '–' : `${fmtDecimal(v, 1)}%`;
}

export function pct0(v: number | null | undefined): string {
  return v == null || !Number.isFinite(v) ? '–' : `${fmtDecimal(v, 0)}%`;
}

// ------------------------------------------------------------
// CardShell — kepala kartu standar (tile ikon 7×7 + judul +
// FormulaInfo + sub-baris jumlah)
// ------------------------------------------------------------

export function CardShell({
  icon,
  iconCls,
  title,
  info,
  sub,
  children,
  contentCls = '',
}: {
  icon: ReactNode;
  iconCls: string;
  title: string;
  info: { formula: string; description: string; example?: string };
  sub?: ReactNode;
  children: ReactNode;
  contentCls?: string;
}) {
  return (
    <Card className="overflow-hidden shadow-md shadow-black/5 dark:shadow-black/20 min-w-0">
      <CardHeader className="pb-3">
        <div className="flex items-start gap-2.5 min-w-0">
          <span className={`flex h-7 w-7 items-center justify-center rounded-lg border shrink-0 mt-0.5 ${iconCls}`}>
            {icon}
          </span>
          <div className="min-w-0 flex-1">
            <CardTitle className="text-sm flex items-center gap-1.5">
              <span className="truncate">{title}</span>
              <FormulaInfo formula={info.formula} description={info.description} example={info.example} />
            </CardTitle>
            {sub != null && <div className="text-xs text-muted-foreground mt-0.5 tabular-nums min-w-0">{sub}</div>}
          </div>
        </div>
      </CardHeader>
      <CardContent className={`p-0 ${contentCls}`}>{children}</CardContent>
    </Card>
  );
}

// ------------------------------------------------------------
// Sub-block head — strip label sub-seksi (Waste/Susut/Trial)
// ------------------------------------------------------------

export function SubBlockHead({ label, right }: { label: string; right?: ReactNode }) {
  return (
    <div className="sticky top-0 z-[5] flex items-center justify-between gap-2 bg-background/95 dark:bg-zinc-900/95 backdrop-blur-sm px-3 py-1.5 border-b border-border/60">
      <span className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">{label}</span>
      {right != null && <span className="text-[11px] text-muted-foreground tabular-nums min-w-0 truncate">{right}</span>}
    </div>
  );
}

// ------------------------------------------------------------
// EmptyRow — baris "tidak ada data" di dalam tabel
// ------------------------------------------------------------

export function EmptyRow({ colSpan, children }: { colSpan: number; children: ReactNode }) {
  return (
    <tr>
      <td colSpan={colSpan} className="px-3 py-6 text-center text-xs text-muted-foreground">
        {children}
      </td>
    </tr>
  );
}

// ------------------------------------------------------------
// Badges — kategori/tren/arah/W-S-T dominan
// ------------------------------------------------------------

const KATEGORI_META: Record<HabitKategori, { cls: string; title: string }> = {
  KONSISTEN: {
    cls: 'border-red-300 text-red-700 dark:border-red-800 dark:text-red-400 bg-red-50/60 dark:bg-red-950/30',
    title: 'Deviasi berulang di hampir semua periode dengan data, satu arah dominan — kebiasaan kokoh',
  },
  BERULANG: {
    cls: 'border-amber-300 text-amber-700 dark:border-amber-800 dark:text-amber-400 bg-amber-50/60 dark:bg-amber-950/30',
    title: 'Deviasi muncul > 1 periode — berulang tapi belum mendominasi periode dengan data',
  },
  FLUKTUATIF: {
    cls: 'border-zinc-300 text-zinc-700 dark:border-zinc-700 dark:text-zinc-300 bg-zinc-50/60 dark:bg-zinc-900/30',
    title: 'Arah campur antara defisit dan surplus — bukan pola satu arah',
  },
  SEKALI: {
    cls: 'border-zinc-300 text-zinc-600 dark:border-zinc-700 dark:text-zinc-400 bg-zinc-50/50 dark:bg-zinc-900/20',
    title: 'Hanya menyimpang sekali — belum jadi kebiasaan',
  },
  BELUM_CUKUP_DATA: {
    cls: 'border-zinc-200 text-zinc-500 dark:border-zinc-800 dark:text-zinc-400 bg-zinc-50/40 dark:bg-zinc-900/20',
    title: 'Periode dengan data < 2 — pola belum bisa dinilai',
  },
};

export function KategoriBadge({ kategori }: { kategori: HabitKategori }) {
  const meta = KATEGORI_META[kategori];
  return (
    <span
      title={meta.title}
      className={`inline-flex items-center rounded-md border px-1.5 py-0.5 text-[10px] font-semibold tracking-wide whitespace-nowrap ${meta.cls}`}
    >
      {kategori}
    </span>
  );
}

const TREND_META: Record<TrendTag, { cls: string; label: string }> = {
  MENINGKAT: { cls: 'text-red-600 dark:text-red-400', label: '↗ Meningkat' },
  MEMBAIK: { cls: 'text-emerald-700 dark:text-emerald-400', label: '↘ Membaik' },
  STABIL: { cls: 'text-muted-foreground', label: '→ Stabil' },
  TIDAK_TERSEDIA: { cls: 'text-muted-foreground/60', label: '– Belum cukup titik' },
};

export function TrendTagView({ trend }: { trend: TrendTag }) {
  const meta = TREND_META[trend];
  return <span className={`text-[11px] font-medium tabular-nums whitespace-nowrap ${meta.cls}`}>{meta.label}</span>;
}

export function arahCls(arah: ArahDominan): string {
  if (arah === 'DEFISIT') return 'text-red-600 dark:text-red-400';
  if (arah === 'SURPLUS') return 'text-emerald-700 dark:text-emerald-400';
  if (arah === 'FLUKTUATIF') return 'text-zinc-600 dark:text-zinc-400';
  return 'text-muted-foreground';
}

export function arahLabel(arah: ArahDominan): string {
  if (arah === 'DEFISIT') return 'Defisit';
  if (arah === 'SURPLUS') return 'Surplus';
  if (arah === 'FLUKTUATIF') return 'Fluktuatif';
  return '–';
}

const WST_META: Record<WstKey, { label: string; chip: string; bar: string }> = {
  waste: { label: 'Waste', chip: 'text-amber-700 dark:text-amber-400', bar: 'bg-amber-500 dark:bg-amber-400' },
  susut: { label: 'Susut', chip: 'text-orange-700 dark:text-orange-400', bar: 'bg-orange-500 dark:bg-orange-400' },
  trial: { label: 'Trial', chip: 'text-teal-700 dark:text-teal-400', bar: 'bg-teal-500 dark:bg-teal-400' },
};

export function wstMeta(key: WstKey) {
  return WST_META[key];
}

export function wstDominantLabel(d: WstDominant): string | null {
  if (d === 'W-DOMINANT') return 'Waste';
  if (d === 'S-DOMINANT') return 'Susut';
  if (d === 'T-DOMINANT') return 'Trial';
  return null;
}

// ------------------------------------------------------------
// MiniBar — bar horizontal sebaran per-periode (non-dekoratif:
//  panjang bar = nominal bulan itu, relatif ke max bulan)
// ------------------------------------------------------------

export function MiniBar({ value, max, cls }: { value: number; max: number; cls: string }) {
  const w = max > 0 ? Math.max(2, Math.round((value / max) * 100)) : 0;
  return (
    <div className="h-1.5 w-full rounded-full bg-muted overflow-hidden" aria-hidden="true">
      <div className={`h-full rounded-full ${cls}`} style={{ width: `${w}%` }} />
    </div>
  );
}
