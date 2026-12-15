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

import { memo, useCallback, useMemo } from 'react';
import { AlertTriangle, CheckCircle2, ChevronDown, ChevronRight, Download, Eye, MapPin, Minimize2 } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { ErrorBoundary } from '@/components/ui/error-boundary';
import { useShallow } from 'zustand/shallow';
import { useIdentitasBatchStore, type IdentitasSortMode } from '@/hooks/useIdentitasBatchStore';
import type { IdentitasRestoBatchData } from '@/hooks/useIdentitasRestoBatch';
import type { IdentitasRestoResult } from '@/lib/queries/identitas-resto/shared';
import {
  compareByAttention,
  deriveOutletSummary,
  needsAttention,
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
// Daftar + toolbar (P1: filter perlu perhatian, urutan, kelompok
// per area — spec multi-outlet §6) + expand/collapse
// ------------------------------------------------------------

export const IdentitasBatchList = memo(function IdentitasBatchList({
  data,
  exportUrl,
}: {
  data: IdentitasRestoBatchData;
  /** URL endpoint Excel (param sama dengan permintaan batch —
   *  endpoint membaca entri cache identik; null = tanpa export). */
  exportUrl: string | null;
}) {
  const {
    expandedOutlets, toggleExpanded, collapseAll,
    onlyAttention, setOnlyAttention,
    groupByArea, setGroupByArea,
    sortMode, setSortMode,
  } = useIdentitasBatchStore(
    useShallow((s) => ({
      expandedOutlets: s.expandedOutlets,
      toggleExpanded: s.toggleExpanded,
      collapseAll: s.collapseAll,
      onlyAttention: s.onlyAttention,
      setOnlyAttention: s.setOnlyAttention,
      groupByArea: s.groupByArea,
      setGroupByArea: s.setGroupByArea,
      sortMode: s.sortMode,
      setSortMode: s.setSortMode,
    })),
  );

  // Derivasi ringkas (pure) — level + indikator per outlet.
  const allSummaries = useMemo(() => data.outlets.map(deriveOutletSummary), [data.outlets]);
  const byCode = useMemo(
    () => new Map(data.outlets.map((r) => [r.outlet.code, r] as const)),
    [data.outlets],
  );

  // Filter "perlu perhatian" (P1) — hanya level urgen.
  const attentionCount = useMemo(
    () => allSummaries.filter(needsAttention).length,
    [allSummaries],
  );

  // Urutan (P1): anomali (default) | kode | area — deterministik
  // (tie-break kode di compareByAttention; mode code/area eksplisit).
  const sorters: Record<IdentitasSortMode, (a: OutletSummary, b: OutletSummary) => number> = useMemo(() => ({
    anomaly: compareByAttention,
    code: (a, b) => a.code.localeCompare(b.code),
    area: (a, b) => (a.area ?? '').localeCompare(b.area ?? '') || a.code.localeCompare(b.code),
  }), []);

  const visible = useMemo(() => {
    const base = onlyAttention ? allSummaries.filter(needsAttention) : allSummaries;
    return [...base].sort(sorters[sortMode]);
  }, [allSummaries, onlyAttention, sortMode, sorters]);

  // Kelompok per area (P1) — header area, urut nama area; dalam
  // kelompok tetap mengikuti sortMode terpilih.
  const groups = useMemo(() => {
    if (!groupByArea) return null;
    const map = new Map<string, OutletSummary[]>();
    for (const s of visible) {
      const key = s.area ?? 'Area tidak terdaftar';
      const list = map.get(key);
      if (list) list.push(s);
      else map.set(key, [s]);
    }
    return [...map.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  }, [visible, groupByArea]);

  const expandedSet = useMemo(() => new Set(expandedOutlets), [expandedOutlets]);

  // Download Excel via anchor sementara — Content-Disposition:
  // attachment TIDAK menavigasi SPA; browser menampilkan indikator
  // unduhannya sendiri (idem alur export-db).
  const downloadExcel = useCallback(() => {
    if (!exportUrl) return;
    const a = document.createElement('a');
    a.href = exportUrl;
    a.rel = 'noopener';
    document.body.appendChild(a);
    a.click();
    a.remove();
  }, [exportUrl]);

  const renderRow = (s: OutletSummary) => {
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
  };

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
      {/* Toolbar P1 — filter perlu perhatian, urutan, kelompok area
          (spec §6: hasil mudah dibaca manajemen; resto dengan
          peringatan historis tinggi tampil lebih dahulu). */}
      <div className="flex flex-wrap items-center gap-2 min-w-0">
        <p className="text-xs text-muted-foreground tabular-nums min-w-0">
          <span className="font-medium text-foreground">
            {onlyAttention ? `${visible.length} dari ${data.outlets.length}` : data.outlets.length} resto
          </span> ·{' '}
          {attentionCount} perlu perhatian ·{' '}
          periode {data.window.monthLabel}, {data.window.weekLabel} · jendela {data.window.months.length} bulan
        </p>

        <div className="ml-auto flex flex-wrap items-center gap-1.5 min-w-0">
          <Button
            type="button"
            variant="outline"
            size="sm"
            aria-pressed={onlyAttention}
            className={`h-6 px-2 text-[11px] gap-1 ${onlyAttention ? 'border-amber-300 bg-amber-50 text-amber-800 hover:bg-amber-100 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-300' : ''}`}
            onClick={() => setOnlyAttention(!onlyAttention)}
            aria-label="Filter hanya resto yang perlu perhatian"
          >
            <AlertTriangle className="h-3 w-3" /> Perlu perhatian
          </Button>

          <Select
            value={sortMode}
            onValueChange={(v) => setSortMode(v as IdentitasSortMode)}
          >
            <SelectTrigger aria-label="Urutan daftar" className="h-6 w-[130px] text-[11px] bg-background">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="anomaly" className="text-xs">Urut: anomali</SelectItem>
              <SelectItem value="code" className="text-xs">Urut: kode resto</SelectItem>
              <SelectItem value="area" className="text-xs">Urut: area</SelectItem>
            </SelectContent>
          </Select>

          <Button
            type="button"
            variant="outline"
            size="sm"
            aria-pressed={groupByArea}
            className={`h-6 px-2 text-[11px] gap-1 ${groupByArea ? 'border-border bg-muted' : ''}`}
            onClick={() => setGroupByArea(!groupByArea)}
            aria-label="Kelompokkan berdasarkan area"
          >
            <MapPin className="h-3 w-3" /> Per area
          </Button>

          {exportUrl && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-6 px-2 text-[11px] gap-1"
              onClick={downloadExcel}
              aria-label="Export daftar identitas multi-outlet ke Excel"
            >
              <Download className="h-3 w-3" /> Excel
            </Button>
          )}

          {expandedOutlets.length > 0 && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-6 px-2 text-[11px]"
              onClick={collapseAll}
            >
              <Minimize2 className="h-3 w-3 mr-1" /> Tutup semua ({expandedOutlets.length})
            </Button>
          )}
        </div>
      </div>

      {/* Daftar — kelompok area (P1) atau datar. */}
      {groups ? (
        <div className="space-y-4 min-w-0">
          {groups.map(([area, rows]) => (
            <section key={area} aria-label={`Area ${area}`} className="min-w-0">
              <div className="sticky top-0 z-10 -mx-1 mb-2 flex items-center gap-2 bg-background/95 px-1 py-1 backdrop-blur-sm">
                <MapPin className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
                <p className="text-xs font-semibold">{area}</p>
                <Badge variant="secondary" className="h-4 px-1.5 text-[10px] tabular-nums">
                  {rows.length} resto
                </Badge>
              </div>
              <ol className="space-y-3 min-w-0">
                {rows.map(renderRow)}
              </ol>
            </section>
          ))}
        </div>
      ) : (
        <ol className="space-y-3 min-w-0" aria-label="Daftar identitas resto">
          {visible.map(renderRow)}
        </ol>
      )}

      {/* Empty-state filter — positif (tidak ada yang perlu perhatian
          adalah KABAR BAIK, bukan error). */}
      {onlyAttention && visible.length === 0 && (
        <Card className="overflow-hidden border-emerald-200/70 dark:border-emerald-900/60">
          <CardContent className="py-10 text-center">
            <div className="flex flex-col items-center">
              <CheckCircle2 className="h-6 w-6 text-emerald-600 dark:text-emerald-400 mb-3" />
              <p className="text-sm font-medium text-emerald-700 dark:text-emerald-400">
                Tidak ada resto yang perlu perhatian pada cakupan ini
              </p>
              <p className="text-xs text-muted-foreground/60 mt-1">
                Seluruh {data.outlets.length} resto terpilih berada pada level Waspada atau lebih baik.
              </p>
            </div>
          </CardContent>
        </Card>
      )}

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
