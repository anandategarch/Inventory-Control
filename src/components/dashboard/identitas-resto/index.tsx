'use client';

// ============================================================
//  IdentitasRestoSection — tab "Identitas" (Outlet Fingerprint)
//  --------------------------------------------------------
//  FILTER — SATU SUMBER STATE DENGAN TAB RESTO (spec Filter):
//    · outlet  = focusOutlet (store) — single-select string|null,
//      default null, sinkron ?outlet= URL (page.tsx sudah
//      menangani deep-link + re-apply tab — SavedViews pattern)
//    · periode = monthLabel + currentWeek (store, atomic setPeriod)
//    · area/kelompok/pic = FilterBar global (store) — scope
//      populasi jaringan benchmark, konsisten tab Waste/Peer
//    · TIDAK ada state filter kedua; picker di sini menulis ke
//      store yang SAMA. setFocusOutlet(code) memaksa activeTab
//      'resto' (desain lama) → langsung setActiveTab('identitas')
//      setelahnya (pattern SavedViews.tsx:210-219) supaya user
//      tidak "ditarik" pindah tab saat memilih outlet di sini.
//
//  States: NoOutlet (picker tersemat) → NoPeriod → Loading →
//  Error (retry) → 6 kartu (A-F), masing-masing ErrorBoundary
//  terpisah (WasteTab conventions — satu kartu rusak ≠ tab mati).
// ============================================================

import { memo } from 'react';
import { Fingerprint, RefreshCw } from 'lucide-react';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { ErrorBoundary } from '@/components/ui/error-boundary';
import { SectionHeader } from '@/components/dashboard/shared';
import { SearchableComboBox } from '@/components/filters/SearchableComboBox';
import { useDashboard } from '@/hooks/useDashboard';
import { useShallow } from 'zustand/shallow';
import { useOutletPickerOptions } from '@/hooks/useOutletPickerOptions';
import { useIdentitasResto } from '@/hooks/useIdentitasResto';
import type { IdentitasRestoData } from '@/hooks/useIdentitasResto';
import { IDENTITAS_WINDOW_MONTHS } from '@/lib/queries/identitas-resto/shared';
import { NarrativeCard } from './NarrativeCard';
import { DeviationHabitsCard } from './DeviationHabitsCard';
import { WstProfileCard } from './WstProfileCard';
import { BenchmarkCard } from './BenchmarkCard';
import { HabitAnomalyCard } from './HabitAnomalyCard';
import { CharacteristicsTimelineCard } from './CharacteristicsTimelineCard';

// ------------------------------------------------------------
// Early-return states (NoOutletCard/NoPeriodCard idiom —
// RestoAnalysis/state-cards.tsx)
// ------------------------------------------------------------

function NoOutletCard({ children }: { children: React.ReactNode }) {
  return (
    <Card className="overflow-hidden shadow-md shadow-black/5 dark:shadow-black/20">
      <CardContent className="py-16 text-center">
        <div className="flex flex-col items-center">
          <div className="mb-4 flex h-14 w-14 items-center justify-center rounded-2xl border bg-muted/40 text-muted-foreground/50">
            <Fingerprint className="h-7 w-7" />
          </div>
          <p className="text-sm font-medium text-muted-foreground">Pilih outlet untuk melihat Identitas Resto</p>
          <p className="text-xs text-muted-foreground/60 mt-1">
            Sidik jari operasional: kebiasaan deviasi, profil W/S/T, benchmark peer, dan evolusi per bulan.
          </p>
          <div className="mt-4 w-full max-w-sm">{children}</div>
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

function IdentitasSkeleton() {
  return (
    <div className="space-y-4 min-w-0" aria-hidden="true">
      <div className="h-40 rounded-lg border bg-muted/40 animate-pulse" role="presentation" />
      <div className="h-96 rounded-lg border bg-muted/40 animate-pulse" role="presentation" />
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-4 min-w-0">
        <div className="h-96 rounded-lg border bg-muted/40 animate-pulse" role="presentation" />
        <div className="h-96 rounded-lg border bg-muted/40 animate-pulse" role="presentation" />
      </div>
    </div>
  );
}

// ------------------------------------------------------------
// Main section
// ------------------------------------------------------------

export const IdentitasRestoSection = memo(function IdentitasRestoSection() {
  const { focusOutlet, monthLabel, currentWeek, area, kelompok, pic, setFocusOutlet, setActiveTab } = useDashboard(
    useShallow((s) => ({
      focusOutlet: s.focusOutlet,
      monthLabel: s.monthLabel,
      currentWeek: s.currentWeek,
      area: s.area,
      kelompok: s.kelompok,
      pic: s.pic,
      setFocusOutlet: s.setFocusOutlet,
      setActiveTab: s.setActiveTab,
    })),
  );
  const activeOutlet = focusOutlet;

  // Opsi outlet — SHARED hook dengan tab Resto (useOutletPickerOptions:
  // cache useStatus yang sama, tanpa request tambahan) + konsistensi
  // area/pic/kelompok (BUG-FE-2 — dropdown tidak menawarkan outlet
  // yang disembunyikan filter aktif; ekstraksi kelompok identik
  // backend via kelompok-code.ts — P1 filter, tanpa duplikasi).
  const outletOptions = useOutletPickerOptions();

  const outletPicker = (className: string) => (
    <SearchableComboBox
      options={outletOptions.map((o) => ({ value: o.code, label: `${o.code} · ${o.name}`, description: o.area }))}
      value={activeOutlet}
      onValueChange={(code) => {
        // SATU state source: setFocusOutlet (store). Tab-restore
        // langsung setelahnya = pattern SavedViews — setFocusOutlet
        // memaksa activeTab 'resto' (desain lama untuk semua
        // fokus outlet); kita kembalikan user ke tab ini.
        setFocusOutlet(code);
        if (code) setActiveTab('identitas');
      }}
      placeholder="Pilih resto..."
      searchPlaceholder="Cari resto (kode/nama)..."
      emptyText="Resto tidak ditemukan."
      allOptionLabel={`Semua / Reset pilihan (${outletOptions.length})`}
      buttonClassName={className}
      ariaLabel="Filter resto identitas"
    />
  );

  const analysis = useIdentitasResto({
    outlet: activeOutlet,
    month: monthLabel,
    week: currentWeek,
    area,
    kelompok,
    pic,
  });

  const data: IdentitasRestoData | undefined = analysis.data;
  const outletLabel =
    data?.outlet?.code != null
      ? `${data.outlet.code}${data.outlet.name ? ` · ${data.outlet.name}` : ''}`
      : (activeOutlet ?? '');

  return (
    <section className="min-w-0 space-y-4" aria-label="Identitas Resto">
      <SectionHeader
        icon={<Fingerprint className="h-4 w-4 text-muted-foreground" />}
        title="Identitas Resto (Outlet Fingerprint)"
        description="Profil perilaku satu outlet lintas periode — kebiasaan deviasi per item, karakter Waste/Susut/Trial, posisi vs resto lain, dan evolusinya. Filter outlet & periode sama dengan tab Resto (satu sumber state)."
      />

      {!activeOutlet ? (
        <NoOutletCard>{outletPicker('w-full max-w-sm mx-auto')}</NoOutletCard>
      ) : !monthLabel || !currentWeek ? (
        <NoPeriodCard />
      ) : analysis.isLoading && !data ? (
        <IdentitasSkeleton />
      ) : analysis.isError ? (
        <Card className="overflow-hidden border-red-200/70 dark:border-red-900/60">
          <CardContent className="py-12 text-center">
            <div className="flex flex-col items-center">
              <p className="text-sm text-red-700 dark:text-red-400 font-medium">Gagal Memuat Identitas Resto</p>
              <p className="text-xs text-muted-foreground mt-1 max-w-md">
                {analysis.error instanceof Error && analysis.error.message
                  ? analysis.error.message
                  : 'Terjadi kesalahan tak dikenal.'}
              </p>
              <Button onClick={() => void analysis.refetch()} variant="outline" size="sm" className="mt-3">
                <RefreshCw className="h-3.5 w-3.5" /> Coba Lagi
              </Button>
            </div>
          </CardContent>
        </Card>
      ) : data ? (
        <div className="space-y-6 min-w-0">
          {/* FULL-WIDTH-SECTIONS (permintaan pengguna): keenam bagian
              A–F ditumpuk VERTIKAL sebagai seksi penuh-lebar — tidak
              lagi grid xl:grid-cols-2 kartu setengah-lebar, tidak lagi
              kartu berbingkai. Tabel 7–9 kolom (timeline/benchmark/
              kebiasaan) kini memuat lebar penuh (±1232px @1280)
              TANPA scroll horizontal. space-y-6 memberi ritme dokumen
              antar-seksi; ErrorBoundary per-seksi tetap (satu seksi
              rusak ≠ tab mati). */}
          {/* Baris konteks: picker (state sama dengan tab Resto) + jendela */}
          <div className="flex flex-wrap items-center gap-2 rounded-lg border border-border/60 bg-muted/25 px-3 py-2 min-w-0">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground shrink-0">
              Outlet
            </span>
            <div className="w-full max-w-72 min-w-0">{outletPicker('w-full')}</div>
            {/* DESKTOP-UIUX: konteks jendela boleh wrap — truncate membuat
                syarat interpretasi (berapa bulan benar-benar berdata)
                terpotong di layar sempit tanpa cara melihatnya. */}
            <p className="min-w-0 flex-1 text-[11px] text-muted-foreground tabular-nums">
              Jendela: {data.window.months.length} bulan ({data.window.monthLabel}, {data.window.weekLabel}) ·{' '}
              {data.window.monthsWithData} bulan dengan data · maks {data.window.windowMonths}
            </p>
            {analysis.isFetching && (
              <span className="ml-auto text-[11px] text-muted-foreground animate-pulse shrink-0">memperbarui…</span>
            )}
          </div>

          {/* A — naratif rule-based (bukan LLM) */}
          <ErrorBoundary label="Identitas — Ringkasan Karakteristik">
            <NarrativeCard narrative={data.narrative} outletLabel={outletLabel} />
          </ErrorBoundary>

          {/* B — tabel kebiasaan deviasi (seksi penuh-lebar) */}
          <ErrorBoundary label="Identitas — Kebiasaan Deviasi">
            <DeviationHabitsCard
              habits={data.itemHabits}
              habitsTotal={data.itemHabitsTotal}
              cleanItemsCount={data.cleanItemsCount}
              limit={data.habitsLimit}
              monthsWithData={data.window.monthsWithData}
            />
          </ErrorBoundary>

          {/* C — profil W/S/T (seksi penuh-lebar) */}
          <ErrorBoundary label="Identitas — Profil W/S/T">
            <WstProfileCard profile={data.wstProfile} />
          </ErrorBoundary>

          {/* D — benchmark per item (seksi penuh-lebar — 7 kolom
              numerik + n pembanding kini terlihat penuh tanpa geser) */}
          <ErrorBoundary label="Identitas — Benchmark per Item">
            <BenchmarkCard benchmark={data.benchmark} />
          </ErrorBoundary>

          {/* E — habit vs anomaly (seksi penuh-lebar) */}
          <ErrorBoundary label="Identitas — Habit vs Anomaly">
            <HabitAnomalyCard section={data.habitAnomaly} />
          </ErrorBoundary>

          {/* F — perubahan karakteristik (seksi penuh-lebar — 9
              kolom timeline kini terlihat utuh tanpa scroll kanan) */}
          <ErrorBoundary label="Identitas — Perubahan Karakteristik">
            <CharacteristicsTimelineCard timeline={data.timeline} />
          </ErrorBoundary>

          {/* Keterbatasan data — epistemic footer (DESKTOP-UIUX: ukuran
              teks dinaikkan 10/11px → 11px/text-xs — catatan keterbatasan
              adalah teks yang WAJIB terbaca, bukan mikro-label). */}
          {data.meta.limitations.length > 0 && (
            <div className="rounded-lg border border-dashed border-border bg-muted/20 px-3 py-2">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground mb-1">
                Keterbatasan data
              </p>
              <ul className="space-y-0.5">
                {data.meta.limitations.map((l, i) => (
                  <li key={i} className="text-xs leading-relaxed text-muted-foreground">
                    · {l}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      ) : null}
    </section>
  );
});
