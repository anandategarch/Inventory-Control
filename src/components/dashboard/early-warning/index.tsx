'use client';

// ============================================================
//  EarlyWarningSection — "Peringatan Dini" (Area tab, EW-1..4)
//  --------------------------------------------------------
//  Self-fetching national early-warning band under the Area
//  tab's two analysis cards. One request (/api/early-warning,
//  30-min server cache + 5-min client staleTime) feeds all four
//  lenses; every card is individually ErrorBoundary'd so one
//  broken lens never takes down the tab (WasteTab conventions).
//
//  States (Context & Feedback rules — real states, no fake
//  loading): skeleton grid while the first fetch streams; a
//  single inline error line + retry when the fetch fails (the
//  section is supplementary — it never blocks the tab's payload
//  cards above it); each list renders its own empty state.
// ============================================================
import { memo } from 'react';
import { Radar, RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { ErrorBoundary } from '@/components/ui/error-boundary';
import { SectionHeader } from '@/components/dashboard/shared';
import { useDashboard } from '@/hooks/useDashboard';
import { useShallow } from 'zustand/shallow';
import { useEarlyWarning } from '@/hooks/useEarlyWarning';
import { MoversCard } from './MoversCard';
import { TwinsCard } from './TwinsCard';
import { ElasticityCard } from './ElasticityCard';
import { MomentumCard } from './MomentumCard';

function EarlyWarningSkeleton() {
  return (
    <div className="grid grid-cols-1 xl:grid-cols-2 gap-4 min-w-0" aria-hidden="true">
      {[0, 1, 2, 3].map((i) => (
        <div
          key={i}
          className="h-96 rounded-lg border bg-muted/40 animate-pulse"
          role="presentation"
        />
      ))}
    </div>
  );
}

export const EarlyWarningSection = memo(function EarlyWarningSection() {
  const { monthLabel, currentWeek, area, kelompok, itemName, pic } = useDashboard(
    useShallow((s) => ({
      monthLabel: s.monthLabel,
      currentWeek: s.currentWeek,
      area: s.area,
      kelompok: s.kelompok,
      itemName: s.itemName,
      pic: s.pic,
    })),
  );

  const early = useEarlyWarning({
    month: monthLabel,
    week: currentWeek,
    area,
    kelompok,
    item: itemName,
    pic,
  });

  const data = early.data;
  const windowLabel =
    data && data.monthsWindow.length > 0
      ? `${data.monthsWindow[0].monthLabel} – ${data.monthsWindow[data.monthsWindow.length - 1].monthLabel}`
      : null;

  return (
    <section className="min-w-0 space-y-4" aria-label="Peringatan Dini">
      <SectionHeader
        icon={<Radar className="h-4 w-4 text-muted-foreground" />}
        title="Peringatan Dini"
        description={`Sinyal dini di atas tren: rank yang memburuk cepat (bukan yang sudah lama buruk), gap vs twin se-area, deviasi yang tumbuh > penjualan, dan laju deviasi antar-week${windowLabel ? ` — jendela ${windowLabel} (${currentWeek})` : ''}.`}
      />

      {early.isLoading && !data ? (
        <EarlyWarningSkeleton />
      ) : early.isError ? (
        <div className="flex flex-wrap items-center gap-3 rounded-lg border border-dashed border-border bg-muted/25 px-4 py-3">
          <p className="text-xs text-muted-foreground min-w-0 flex-1">
            Peringatan dini gagal dimuat
            {early.error instanceof Error && early.error.message ? ` — ${early.error.message}` : ''}.
            Kartu di atas tetap berfungsi normal.
          </p>
          <Button
            size="sm"
            variant="outline"
            className="h-7 gap-1.5 text-xs"
            onClick={() => void early.refetch()}
            aria-label="Muat ulang peringatan dini"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Coba lagi
          </Button>
        </div>
      ) : data ? (
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-4 min-w-0">
          <div className="min-w-0">
            <ErrorBoundary label="Early Warning — Movers">
              <MoversCard data={data.movers} />
            </ErrorBoundary>
          </div>
          <div className="min-w-0">
            <ErrorBoundary label="Early Warning — Twin Resto">
              <TwinsCard data={data.twins} />
            </ErrorBoundary>
          </div>
          <div className="min-w-0">
            <ErrorBoundary label="Early Warning — Elastisitas">
              <ElasticityCard outlets={data.elasticity.outlets} items={data.elasticity.items} />
            </ErrorBoundary>
          </div>
          <div className="min-w-0">
            <ErrorBoundary label="Early Warning — Momentum">
              <MomentumCard data={data.momentum} month={monthLabel ?? ''} />
            </ErrorBoundary>
          </div>
        </div>
      ) : null}
    </section>
  );
});
