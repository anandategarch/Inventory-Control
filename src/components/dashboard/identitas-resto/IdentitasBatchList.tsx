'use client';

// ============================================================
//  IdentitasBatchList — daftar ringkasan identitas multi-outlet
//  --------------------------------------------------------
//  Spec multi-outlet §3-§4: JANGAN enam kartu besar per resto
//  sekaligus (30 resto = halaman sangat panjang) — tampilkan
//  DAFTAR RINGKASAN (badge perhatian, karakteristik, chip
//  kebiasaan/W-S-T, keandalan data) + expand/collapse detail per
//  resto. Detail terbuka merender keenam bagian A-F PERSIS dengan
//  komponen + perhitungan yang sekarang (NarrativeCard …
//  CharacteristicsTimelineCard — dipakai ulang, bukan disalin;
//  ErrorBoundary per-seksi tetap: satu seksi rusak ≠ daftar mati).
//
//  Ringkasan diderivasi PURE dari payload lengkap (summary.ts —
//  tanpa skor komposit; penyebab terbaca dari indikatornya).
//  Urutan default: anomali lebih dulu (compareByAttention).
// ============================================================

import { memo, useMemo } from 'react';
import { AlertTriangle, ChevronDown, ChevronRight, Eye, Minimize2 } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { ErrorBoundary } from '@/components/ui/error-boundary';
import { useShallow } from 'zustand/shallow';
import { useIdentitasBatchStore } from '@/hooks/useIdentitasBatchStore';
import type { IdentitasRestoBatchData } from '@/hooks/useIdentitasRestoBatch';
import type { IdentitasRestoResult } from '@/lib/queries/identitas-resto/shared';
import {
  deriveBatchSummaries,
  type AttentionLevel,
  type OutletSummary,
} from '@/lib/queries/identitas-resto/summary';
import { NarrativeCard } from './NarrativeCard';
import { DeviationHabitsCard } from './DeviationHabitsCard';
import { WstProfileCard } from './WstProfileCard';
import { BenchmarkCard } from './BenchmarkCard';
import { HabitAnomalyCard } from './HabitAnomalyCard';
import { CharacteristicsTimelineCard } from './CharacteristicsTimelineCard';

// ------------------------------------------------------------
// Level meta (kontrak warna §15: red = urgen, amber = tekanan,
// emerald = surplus/baik, zinc = netral/data kurang)
// ------------------------------------------------------------

const LEVEL_META: Record<AttentionLevel, { label: string; badge: string }> = {
  PERLU_PERHATIAN: {
    label: 'Perlu perhatian',
    badge: 'bg-red-50 text-red-800 border-red-200 dark:bg-red-950/40 dark:text-red-300 dark:border-red-900',
  },
  WASPADA: {
    label: 'Waspada',
    badge: 'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-900',
  },
  TIDAK_ADA_ANOMALI: {
    label: 'Tidak ada anomali',
    badge: 'bg-emerald-50 text-emerald-800 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-900',
  },
  DATA_TERBATAS: {
    label: 'Data terbatas',
    badge: 'bg-zinc-100 text-zinc-700 border-zinc-300 dark:bg-zinc-900/50 dark:text-zinc-300 dark:border-zinc-700',
  },
};

const WST_LABEL: Record<string, string> = {
  'W-DOMINANT': 'Waste',
  'S-DOMINANT': 'Susut',
  'T-DOMINANT': 'Trial',
};

function habitKategoriLabel(k: string): string {
  switch (k) {
    case 'KONSISTEN': return 'Konsisten';
    case 'BERULANG': return 'Berulang';
    case 'FLUKTUATIF': return 'Fluktuatif';
    case 'SEKALI': return 'Sekali';
    default: return 'Belum cukup data';
  }
}

// ------------------------------------------------------------
// Baris ringkasan + detail expand
// ------------------------------------------------------------

interface OutletRowProps {
  result: IdentitasRestoResult;
  summary: OutletSummary;
  expanded: boolean;
  onToggle: (code: string) => void;
}

const OutletRow = memo(function OutletRow({ result, summary, expanded, onToggle }: OutletRowProps) {
  const outletLabel = summary.name ? `${summary.code} · ${summary.name}` : summary.code;
  const level = LEVEL_META[summary.level];

  return (
    <li className="min-w-0">
      <Card className="overflow-hidden shadow-sm shadow-black/5 dark:shadow-black/20">
        <CardContent className="p-3 sm:p-4 min-w-0">
          {/* Baris kepala: badge + identitas + area + expand */}
          <div className="flex items-start gap-2 min-w-0">
            <span className={`inline-flex shrink-0 items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium ${level.badge}`}>
              {summary.level === 'PERLU_PERHATIAN' && <AlertTriangle className="h-3 w-3" />}
              {level.label}
            </span>
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-semibold">{outletLabel}</p>
              <p className="truncate text-[11px] text-muted-foreground">{summary.area ?? 'Area tidak terdaftar'}</p>
            </div>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-7 shrink-0 px-2 text-[11px]"
              aria-expanded={expanded}
              aria-controls={`identitas-detail-${summary.code}`}
              onClick={() => onToggle(summary.code)}
            >
              {expanded
                ? <ChevronDown className="h-3.5 w-3.5" />
                : <ChevronRight className="h-3.5 w-3.5" />}
              <span className="hidden sm:inline">{expanded ? 'Tutup detail' : 'Detail identitas A–F'}</span>
              <span className="sm:hidden">A–F</span>
            </Button>
          </div>

          {/* Karakteristik — kalimat utama naratif (rule-based) */}
          <p className="mt-2 text-xs leading-relaxed text-muted-foreground min-w-0">
            <span className="font-medium text-foreground/80">Karakteristik: </span>
            {summary.highlight}
          </p>

          {/* Chip indikator — masing-masing terpisah (bukan skor komposit) */}
          <div className="mt-2 flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] font-medium text-muted-foreground shrink-0">Kebiasaan</span>
            {summary.topHabit ? (
              <Badge variant="outline" className="h-5 max-w-[220px] truncate text-[10px] font-medium gap-1">
                <span className="truncate">{summary.topHabit.item}</span>
                <span className="text-muted-foreground">· {habitKategoriLabel(summary.topHabit.kategori)}</span>
                <span className="text-muted-foreground tabular-nums">{summary.topHabit.frequency}/{summary.topHabit.coverage}</span>
              </Badge>
            ) : (
              <Badge variant="outline" className="h-5 text-[10px] text-muted-foreground">Belum ada</Badge>
            )}
            <span className="text-[11px] font-medium text-muted-foreground shrink-0">W/S/T dominan</span>
            <Badge variant="outline" className="h-5 text-[10px]">
              {summary.wstDominant ? WST_LABEL[summary.wstDominant] ?? '–' : '–'}
            </Badge>
            <span className="text-[11px] font-medium text-muted-foreground shrink-0">Data</span>
            <Badge variant="outline" className="h-5 text-[10px] tabular-nums">
              {summary.monthsWithData}/{summary.windowMonths}
            </Badge>
            {/* Indikator penyusun level (transparan — kecil, opsional) */}
            {(summary.zHighCount > 0 || summary.zWarnCount > 0) && (
              <Badge variant="outline" className="h-5 text-[10px] tabular-nums">
                Z {summary.zHighCount > 0 ? `tinggi ${summary.zHighCount}` : `waspada ${summary.zWarnCount}`}
              </Badge>
            )}
          </div>

          {/* Detail A-F — komponen existing, perhitungan tidak berubah */}
          {expanded && (
            <div id={`identitas-detail-${summary.code}`} className="mt-4 space-y-6 border-t pt-4 min-w-0">
              <ErrorBoundary label={`Identitas ${summary.code} — Ringkasan Karakteristik`}>
                <NarrativeCard narrative={result.narrative} outletLabel={outletLabel} />
              </ErrorBoundary>
              <ErrorBoundary label={`Identitas ${summary.code} — Kebiasaan Deviasi`}>
                <DeviationHabitsCard
                  habits={result.itemHabits}
                  habitsTotal={result.itemHabitsTotal}
                  cleanItemsCount={result.cleanItemsCount}
                  limit={result.habitsLimit}
                  monthsWithData={result.window.monthsWithData}
                />
              </ErrorBoundary>
              <ErrorBoundary label={`Identitas ${summary.code} — Profil W/S/T`}>
                <WstProfileCard profile={result.wstProfile} />
              </ErrorBoundary>
              <ErrorBoundary label={`Identitas ${summary.code} — Benchmark per Item`}>
                <BenchmarkCard benchmark={result.benchmark} />
              </ErrorBoundary>
              <ErrorBoundary label={`Identitas ${summary.code} — Habit vs Anomaly`}>
                <HabitAnomalyCard section={result.habitAnomaly} />
              </ErrorBoundary>
              <ErrorBoundary label={`Identitas ${summary.code} — Perubahan Karakteristik`}>
                <CharacteristicsTimelineCard timeline={result.timeline} />
              </ErrorBoundary>
              {result.meta.limitations.length > 0 && (
                <div className="rounded-lg border border-dashed border-border bg-muted/20 px-3 py-2">
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground mb-1">
                    Keterbatasan data
                  </p>
                  <ul className="space-y-0.5">
                    {result.meta.limitations.map((l, i) => (
                      <li key={i} className="text-xs leading-relaxed text-muted-foreground">· {l}</li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}
        </CardContent>
      </Card>
    </li>
  );
});

// ------------------------------------------------------------
// Daftar + toolbar ringkas
// ------------------------------------------------------------

export const IdentitasBatchList = memo(function IdentitasBatchList({ data }: { data: IdentitasRestoBatchData }) {
  const { expandedOutlets, toggleExpanded, collapseAll } = useIdentitasBatchStore(
    useShallow((s) => ({
      expandedOutlets: s.expandedOutlets,
      toggleExpanded: s.toggleExpanded,
      collapseAll: s.collapseAll,
    })),
  );

  // Derivasi ringkas (pure) — urut anomali default; sortMode/filter/
  // group (P1) ditangani di layer presentasi berikutnya.
  const summaries = useMemo(() => deriveBatchSummaries(data.outlets), [data.outlets]);
  const byCode = useMemo(
    () => new Map(data.outlets.map((r) => [r.outlet.code, r] as const)),
    [data.outlets],
  );

  const expandedSet = useMemo(() => new Set(expandedOutlets), [expandedOutlets]);

  if (data.outlets.length === 0) {
    return (
      <Card className="overflow-hidden shadow-md shadow-black/5 dark:shadow-black/20">
        <CardContent className="py-12 text-center">
          <div className="flex flex-col items-center">
            <Eye className="h-6 w-6 text-muted-foreground/50 mb-3" />
            <p className="text-sm font-medium text-muted-foreground">Tidak ada outlet pada cakupan ini</p>
            <p className="text-xs text-muted-foreground/60 mt-1">Ubah pilihan resto atau area untuk melihat identitas.</p>
          </div>
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="space-y-3 min-w-0">
      {/* Baris konteks daftar */}
      <div className="flex flex-wrap items-center gap-2 min-w-0">
        <p className="text-xs text-muted-foreground tabular-nums">
          <span className="font-medium text-foreground">{data.outlets.length} resto</span> ·{' '}
          periode {data.window.monthLabel}, {data.window.weekLabel} · jendela {data.window.months.length} bulan
        </p>
        {expandedOutlets.length > 0 && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-6 px-2 text-[11px]"
            onClick={collapseAll}
          >
            <Minimize2 className="h-3 w-3 mr-1" /> Tutup semua detail ({expandedOutlets.length})
          </Button>
        )}
      </div>

      <ol className="space-y-3 min-w-0" aria-label="Daftar identitas resto">
        {summaries.map((s) => {
          const result = byCode.get(s.code);
          if (!result) return null;
          return (
            <OutletRow
              key={s.code}
              result={result}
              summary={s}
              expanded={expandedSet.has(s.code)}
              onToggle={toggleExpanded}
            />
          );
        })}
      </ol>

      {/* Keterbatasan batch-level */}
      {data.meta.limitations.length > 0 && (
        <div className="rounded-lg border border-dashed border-border bg-muted/20 px-3 py-2">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground mb-1">
            Keterbatasan cakupan
          </p>
          <ul className="space-y-0.5">
            {data.meta.limitations.map((l, i) => (
              <li key={i} className="text-xs leading-relaxed text-muted-foreground">· {l}</li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
});
