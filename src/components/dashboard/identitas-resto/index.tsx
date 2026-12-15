'use client';

// ============================================================
//  IdentitasRestoSection — tab "Identitas" (Outlet Fingerprint)
//  --------------------------------------------------------
//  MULTI-OUTLET (spec Identitas Resto Multi-Outlet):
//    · Cakupan analisis = state TAB-LOKAL useIdentitasBatchStore
//      (catatan C — TIDAK memakai setArea()/setFocusOutlet global;
//      pilihan di sini tidak pernah mengubah kondisi tab Resto/
//      tab lain). Dua mode: Multi Resto (pilih manual) dan
//      Berdasarkan Area (seluruh resto dalam satu area).
//    · Periode = monthLabel + currentWeek (store global, READ-ONLY).
//    · area/kelompok/pic FilterBar global = scope populasi jaringan
//      benchmark (idem mode tunggal — konsisten tab Waste/Peer);
//      pada mode area, area scope = area terpilih lokal.
//    · Permintaan SATU kali via /api/identitas-resto/batch (bukan
//      loop endpoint tunggal — catatan teknis A), hook tanpa
//      keepPreviousData (catatan D).
//    · Deep-link ?tab=identitas&outlet=X: page.tsx mem-restore ke
//      focusOutlet; section membacanya SEKALI saat mount sebagai
//      seed seleksi (jika masih kosong) — tanpa kopling lanjutan.
//    · Tampilan = daftar ringkasan per outlet + expand/collapse
//      detail A-F (komponen kartu existing dipakai ulang — keenam
//      bagian + perhitungan tidak berubah).
//
//  BANDINGKAN ITEM (view 'compare' — permintaan lanjutan user:
//  "jangan hanya item prioritas… kalau aku request bisa masukan
//  item khusus jadi nanti bisa semacam compare gitu per area atau
//  per resto yang aku pilih"):
//    · View toggle 'resto' | 'compare' — state TAB-LOKAL store
//      compare (bertahan re-render, tidak saling menimpa state
//      seleksi batch; dua state sengaja TERPISAH — ganti mode
//      tidak membawa sisa seleksi lama).
//    · Item khusus = autocomplete nama persis data (ItemPicker,
//      cap 12) — item TIDAK harus item prioritas top-deviasi.
//    · Cakupan = resto pilihan / satu area (pola identik batch).
//    · Grid hasil per item / per resto + rollup area, sel =
//      kebiasaan bagian B + benchmark bagian D (mesin yang sama).
//
//  States: NoPeriod → NoSelection → Loading → Error (retry) →
//  ScopeBar + list/grid.
// ============================================================

import { memo, useEffect, useMemo, useRef } from 'react';
import { Fingerprint, GitCompareArrows, ListChecks, RefreshCw } from 'lucide-react';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { SectionHeader } from '@/components/dashboard/shared';
import { useDashboard } from '@/hooks/useDashboard';
import { useShallow } from 'zustand/shallow';
import { useStatus } from '@/hooks/useAnalysis';
import { useOutletPickerOptions, filterOutletsByScope } from '@/hooks/useOutletPickerOptions';
import { useIdentitasBatchStore, IDENTITAS_BATCH_UI_MAX } from '@/hooks/useIdentitasBatchStore';
import { useIdentitasRestoBatch } from '@/hooks/useIdentitasRestoBatch';
import {
  useIdentitasCompareStore,
  ITEM_COMPARE_UI_MAX,
  COMPARE_UI_OUTLET_MAX,
} from '@/hooks/useIdentitasCompareStore';
import { useIdentitasItemCompare } from '@/hooks/useIdentitasItemCompare';
import { IDENTITAS_WINDOW_MONTHS } from '@/lib/queries/identitas-resto/shared';
import { BatchScopeBar } from './BatchScopeBar';
import { IdentitasBatchList } from './IdentitasBatchList';
import { ItemCompareBar } from './ItemCompareBar';
import { ItemCompareGrid } from './ItemCompareGrid';

// ------------------------------------------------------------
// Early-return states (NoOutletCard/NoPeriodCard idiom —
// RestoAnalysis/state-cards.tsx)
// ------------------------------------------------------------

function NoSelectionCard() {
  return (
    <Card className="overflow-hidden shadow-md shadow-black/5 dark:shadow-black/20">
      <CardContent className="py-16 text-center">
        <div className="flex flex-col items-center">
          <div className="mb-4 flex h-14 w-14 items-center justify-center rounded-2xl border bg-muted/40 text-muted-foreground/50">
            <ListChecks className="h-7 w-7" />
          </div>
          <p className="text-sm font-medium text-muted-foreground">Pilih resto atau area untuk melihat Identitas Resto</p>
          <p className="text-xs text-muted-foreground/60 mt-1 max-w-md">
            Analisis bersama: pilih beberapa resto manual, atau seluruh resto dalam satu area — hasilnya daftar identitas
            (maks {IDENTITAS_BATCH_UI_MAX} resto per analisis) dengan detail per resto.
          </p>
        </div>
      </CardContent>
    </Card>
  );
}

function NoCompareSelectionCard() {
  return (
    <Card className="overflow-hidden shadow-md shadow-black/5 dark:shadow-black/20">
      <CardContent className="py-16 text-center">
        <div className="flex flex-col items-center">
          <div className="mb-4 flex h-14 w-14 items-center justify-center rounded-2xl border bg-muted/40 text-muted-foreground/50">
            <GitCompareArrows className="h-7 w-7" />
          </div>
          <p className="text-sm font-medium text-muted-foreground">Pilih item khusus + resto/area untuk membandingkan</p>
          <p className="text-xs text-muted-foreground/60 mt-1 max-w-md">
            Masukkan item apa pun (maks {ITEM_COMPARE_UI_MAX} — tidak harus item prioritas), lalu pilih resto manual atau
            satu area ({COMPARE_UI_OUTLET_MAX} resto maks) — hasilnya perbandingan kebiasaan &amp; benchmark item
            tersebut di tiap resto.
          </p>
        </div>
      </CardContent>
    </Card>
  );
}

function NoPeriodCard() {
  return (
    <Card className="overflow-hidden shadow-md shadow-black/5 dark:shadow-black/20">
      <CardContent className="py-16 text-center">
        <div className="flex flex-col items-center">
          <div className="mb-4 flex h-14 w-14 items-center justify-center rounded-2xl border bg-muted/40 text-muted-foreground/50">
            <Fingerprint className="h-7 w-7" />
          </div>
          <p className="text-sm font-medium text-muted-foreground">Pilih bulan dan minggu untuk melihat Identitas Resto</p>
          <p className="text-xs text-muted-foreground/60 mt-1">Jendela = bulan-bulan pada minggu yang sama, maks {IDENTITAS_WINDOW_MONTHS} bulan.</p>
        </div>
      </CardContent>
    </Card>
  );
}

function IdentitasBatchSkeleton() {
  return (
    <div className="space-y-3 min-w-0" aria-hidden="true">
      <div className="h-14 rounded-lg border bg-muted/40 animate-pulse" role="presentation" />
      {Array.from({ length: 4 }).map((_, i) => (
        <div key={i} className="h-28 rounded-lg border bg-muted/40 animate-pulse" role="presentation" />
      ))}
    </div>
  );
}

// ------------------------------------------------------------
// Main section
// ------------------------------------------------------------

export const IdentitasRestoSection = memo(function IdentitasRestoSection() {
  // READ-ONLY global: periode + scope populasi + focusOutlet (seed
  // deep-link). Tidak ada penulis global dari tab ini (catatan C).
  const { focusOutlet, monthLabel, currentWeek, area, kelompok, pic } = useDashboard(
    useShallow((s) => ({
      focusOutlet: s.focusOutlet,
      monthLabel: s.monthLabel,
      currentWeek: s.currentWeek,
      area: s.area,
      kelompok: s.kelompok,
      pic: s.pic,
    })),
  );

  const { scopeMode, selectedOutlets, selectedArea, setSelectedOutlets } = useIdentitasBatchStore(
    useShallow((s) => ({
      scopeMode: s.scopeMode,
      selectedOutlets: s.selectedOutlets,
      selectedArea: s.selectedArea,
      setSelectedOutlets: s.setSelectedOutlets,
    })),
  );

  const { identitasView, setIdentitasView } = useIdentitasCompareStore(
    useShallow((s) => ({
      identitasView: s.identitasView,
      setIdentitasView: s.setIdentitasView,
    })),
  );
  const compareStore = useIdentitasCompareStore(
    useShallow((s) => ({
      selectedItems: s.selectedItems,
      compareScopeMode: s.compareScopeMode,
      compareSelectedOutlets: s.compareSelectedOutlets,
      compareSelectedArea: s.compareSelectedArea,
    })),
  );

  // Opsi mode multi — outlet yang lolos filter GLOBAL (konsistensi
  // picker tab Resto, BUG-FE-2). Mode area memakai SEMUA
  // outlet dari /api/status (cache react-query yang sama).
  const outletOptions = useOutletPickerOptions();
  const { data: status } = useStatus();
  const allOutlets = useMemo(() => status?.outlets ?? [], [status?.outlets]);

  // Deep-link seed: ?tab=identitas&outlet=X → focusOutlet (restore
  // page.tsx) di-seed SEKALI saat mount jika seleksi masih kosong.
  const seeded = useRef(false);
  useEffect(() => {
    if (!seeded.current && focusOutlet && selectedOutlets.length === 0) {
      seeded.current = true;
      setSelectedOutlets([focusOutlet]);
    }
  }, [focusOutlet, selectedOutlets.length, setSelectedOutlets]);

  // Outlet efektif per mode (mode resto-list):
  //  · multi  — pilihan manual eksplisit;
  //  · area   — resolusi LIVE area terpilih × kelompok/PIC global
  //    (cap 30, urut abjad kode — deterministik).
  const effectiveOutlets = useMemo(() => {
    if (scopeMode === 'area') {
      if (!selectedArea) return [];
      return filterOutletsByScope(allOutlets, selectedArea, pic, kelompok)
        .map((o) => o.code)
        .sort((a, b) => a.localeCompare(b))
        .slice(0, IDENTITAS_BATCH_UI_MAX);
    }
    const known = new Set(allOutlets.map((o) => o.code));
    return selectedOutlets.filter((c) => known.has(c));
  }, [scopeMode, selectedArea, selectedOutlets, allOutlets, pic, kelompok]);

  // Outlet efektif mode compare (pola identik, state TERPISAH).
  const effectiveCompareOutlets = useMemo(() => {
    if (compareStore.compareScopeMode === 'area') {
      if (!compareStore.compareSelectedArea) return [];
      return filterOutletsByScope(allOutlets, compareStore.compareSelectedArea, pic, kelompok)
        .map((o) => o.code)
        .sort((a, b) => a.localeCompare(b))
        .slice(0, COMPARE_UI_OUTLET_MAX);
    }
    const known = new Set(allOutlets.map((o) => o.code));
    return compareStore.compareSelectedOutlets.filter((c) => known.has(c));
  }, [compareStore.compareScopeMode, compareStore.compareSelectedArea, compareStore.compareSelectedOutlets, allOutlets, pic, kelompok]);

  // Scope populasi jaringan (idem semantics route tunggal): mode
  // area → area lokal terpilih; mode multi → area FilterBar global.
  const areaScope = scopeMode === 'area' ? selectedArea : area;
  const compareAreaScope =
    compareStore.compareScopeMode === 'area' ? compareStore.compareSelectedArea : area;

  const batch = useIdentitasRestoBatch({
    outlets: effectiveOutlets,
    month: monthLabel,
    week: currentWeek,
    area: areaScope,
    kelompok,
    pic,
  });

  const compare = useIdentitasItemCompare({
    items: compareStore.selectedItems,
    outlets: effectiveCompareOutlets,
    month: monthLabel,
    week: currentWeek,
    area: compareAreaScope,
    kelompok,
    pic,
  });

  const data = batch.data;
  const hasSelection = effectiveOutlets.length > 0;
  const hasCompareSelection =
    compareStore.selectedItems.length > 0 && effectiveCompareOutlets.length > 0;

  // URL export Excel (batch) — param SAMA dengan permintaan batch.
  const exportUrl = useMemo(() => {
    if (!monthLabel || !currentWeek || effectiveOutlets.length === 0) return null;
    const p = new URLSearchParams();
    p.set('outlets', [...effectiveOutlets].sort((a, b) => a.localeCompare(b)).join(','));
    p.set('month', monthLabel);
    p.set('week', currentWeek);
    if (areaScope) p.set('area', areaScope);
    if (kelompok) p.set('kelompok', kelompok);
    if (pic) p.set('pic', pic);
    return `/api/identitas-resto/batch/export?${p.toString()}`;
  }, [monthLabel, currentWeek, effectiveOutlets, areaScope, kelompok, pic]);

  // URL export Excel (compare) — param SAMA dengan permintaan
  // compare (items PIPE — nama item bisa mengandung koma).
  const compareExportUrl = useMemo(() => {
    if (!monthLabel || !currentWeek || !hasCompareSelection) return null;
    const p = new URLSearchParams();
    p.set('items', [...compareStore.selectedItems].sort((a, b) => a.localeCompare(b)).join('|'));
    p.set('outlets', [...effectiveCompareOutlets].sort((a, b) => a.localeCompare(b)).join(','));
    p.set('month', monthLabel);
    p.set('week', currentWeek);
    if (compareAreaScope) p.set('area', compareAreaScope);
    if (kelompok) p.set('kelompok', kelompok);
    if (pic) p.set('pic', pic);
    return `/api/identitas-resto/compare/export?${p.toString()}`;
  }, [monthLabel, currentWeek, hasCompareSelection, compareStore.selectedItems, effectiveCompareOutlets, compareAreaScope, kelompok, pic]);

  // Baris konteks jendela — idem mode tunggal.
  const windowInfo = data ? (
    <p className="min-w-0 flex-1 text-[11px] text-muted-foreground tabular-nums">
      Jendela: {data.window.months.length} bulan ({data.window.monthLabel}, {data.window.weekLabel}) ·{' '}
      {data.window.monthsWithData} bulan dengan data · maks {data.window.windowMonths}
    </p>
  ) : undefined;

  const compareWindowInfo = compare.data ? (
    <p className="min-w-0 flex-1 text-[11px] text-muted-foreground tabular-nums">
      Jendela: {compare.data.window.months.length} bulan ({compare.data.window.monthLabel}, {compare.data.window.weekLabel}) ·{' '}
      {compare.data.window.monthsWithData} bulan dengan data
    </p>
  ) : undefined;

  return (
    <section className="min-w-0 space-y-4" aria-label="Identitas Resto">
      <SectionHeader
        icon={<Fingerprint className="h-4 w-4 text-muted-foreground" />}
        title="Identitas Resto (Outlet Fingerprint)"
        description="Profil perilaku resto lintas periode — kebiasaan deviasi per item, karakter Waste/Susut/Trial, posisi vs resto lain, dan evolusinya. Analisis satu resto atau banyak resto sekaligus (pilih manual / per area); atau bandingkan item khusus pilihan Anda lintas resto/area. Periode mengikuti FilterBar."
      />

      {/* View toggle — Identitas Resto (daftar per resto) vs
          Bandingkan Item (grid per item khusus). State tab-lokal. */}
      <div className="flex flex-wrap items-center gap-2 min-w-0">
        <div className="inline-flex rounded-md border bg-background p-0.5 shrink-0" role="group" aria-label="Mode tampilan tab identitas">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            aria-pressed={identitasView === 'resto'}
            className={`h-7 rounded-[5px] px-3 text-xs gap-1.5 ${identitasView === 'resto' ? 'bg-muted font-medium' : 'text-muted-foreground'}`}
            onClick={() => setIdentitasView('resto')}
          >
            <Fingerprint className="h-3.5 w-3.5" /> Identitas Resto
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            aria-pressed={identitasView === 'compare'}
            className={`h-7 rounded-[5px] px-3 text-xs gap-1.5 ${identitasView === 'compare' ? 'bg-muted font-medium' : 'text-muted-foreground'}`}
            onClick={() => setIdentitasView('compare')}
          >
            <GitCompareArrows className="h-3.5 w-3.5" /> Bandingkan Item
          </Button>
        </div>
      </div>

      {!monthLabel || !currentWeek ? (
        <NoPeriodCard />
      ) : identitasView === 'resto' ? (
        <>
          <BatchScopeBar
            outletOptions={outletOptions}
            allOutlets={allOutlets}
            kelompok={kelompok}
            pic={pic}
            windowInfo={windowInfo}
            isFetching={batch.isFetching && hasSelection}
          />

          {!hasSelection ? (
            <NoSelectionCard />
          ) : batch.isLoading && !data ? (
            <IdentitasBatchSkeleton />
          ) : batch.isError ? (
            <Card className="overflow-hidden border-red-200/70 dark:border-red-900/60">
              <CardContent className="py-12 text-center">
                <div className="flex flex-col items-center">
                  <p className="text-sm text-red-700 dark:text-red-400 font-medium">Gagal Memuat Identitas Resto</p>
                  <p className="text-xs text-muted-foreground mt-1 max-w-md">
                    {batch.error instanceof Error && batch.error.message
                      ? batch.error.message
                      : 'Terjadi kesalahan tak dikenal.'}
                  </p>
                  <Button onClick={() => void batch.refetch()} variant="outline" size="sm" className="mt-3">
                    <RefreshCw className="h-3.5 w-3.5" /> Coba Lagi
                  </Button>
                </div>
              </CardContent>
            </Card>
          ) : data ? (
            <IdentitasBatchList data={data} exportUrl={exportUrl} />
          ) : null}
        </>
      ) : (
        <>
          <ItemCompareBar
            outletOptions={outletOptions}
            allOutlets={allOutlets}
            kelompok={kelompok}
            pic={pic}
            monthLabel={monthLabel}
            currentWeek={currentWeek}
            windowInfo={compareWindowInfo}
            isFetching={compare.isFetching && hasCompareSelection}
          />

          {!hasCompareSelection ? (
            <NoCompareSelectionCard />
          ) : compare.isLoading && !compare.data ? (
            <IdentitasBatchSkeleton />
          ) : compare.isError ? (
            <Card className="overflow-hidden border-red-200/70 dark:border-red-900/60">
              <CardContent className="py-12 text-center">
                <div className="flex flex-col items-center">
                  <p className="text-sm text-red-700 dark:text-red-400 font-medium">Gagal Memuat Perbandingan Item</p>
                  <p className="text-xs text-muted-foreground mt-1 max-w-md">
                    {compare.error instanceof Error && compare.error.message
                      ? compare.error.message
                      : 'Terjadi kesalahan tak dikenal.'}
                  </p>
                  <Button onClick={() => void compare.refetch()} variant="outline" size="sm" className="mt-3">
                    <RefreshCw className="h-3.5 w-3.5" /> Coba Lagi
                  </Button>
                </div>
              </CardContent>
            </Card>
          ) : compare.data ? (
            <ItemCompareGrid data={compare.data} exportUrl={compareExportUrl} />
          ) : null}
        </>
      )}
    </section>
  );
});
