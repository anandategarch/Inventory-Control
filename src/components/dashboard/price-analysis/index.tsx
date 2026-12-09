'use client';

// ============================================================
//  PriceAnalysisSection — "Analisa Harga (Implisit)" (Item tab)
//  --------------------------------------------------------
//  Self-fetching section (EarlyWarningSection conventions): one
//  request (/api/price-analysis, 5-min server cache + 5-min
//  client staleTime) feeds the two cards; each card is
//  individually ErrorBoundary'd so one broken view never takes
//  down the tab (WasteTab conventions).
//
//  States (Context & Feedback rules — real states, no fake
//  loading): skeleton grid while the first fetch streams; a
//  single inline error line + retry when the fetch fails (the
//  section is supplementary — it never blocks the Item tab's
//  main payload cards above it); empty period handled by the
//  cards' own empty rows.
// ============================================================
import { memo } from 'react';
import { Coins, RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { ErrorBoundary } from '@/components/ui/error-boundary';
import { SectionHeader } from '@/components/dashboard/shared';
import { useDashboard } from '@/hooks/useDashboard';
import { useShallow } from 'zustand/shallow';
import { usePriceAnalysis } from '@/hooks/usePriceAnalysis';
import { PriceImpactCard } from './PriceImpactCard';
import { PriceLeagueCard } from './PriceLeagueCard';

function PriceAnalysisSkeleton() {
  return (
    <div className="grid grid-cols-1 xl:grid-cols-2 gap-4 min-w-0" aria-hidden="true">
      {[0, 1].map((i) => (
        <div
          key={i}
          className="h-96 rounded-lg border bg-muted/40 animate-pulse"
          role="presentation"
        />
      ))}
    </div>
  );
}

export const PriceAnalysisSection = memo(function PriceAnalysisSection() {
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

  const analysis = usePriceAnalysis({
    month: monthLabel,
    week: currentWeek,
    area,
    kelompok,
    item: itemName,
    pic,
  });

  const data = analysis.data;

  return (
    <section className="min-w-0 space-y-4" aria-label="Analisa Harga">
      <SectionHeader
        icon={<Coins className="h-4 w-4 text-muted-foreground" />}
        title="Analisa Harga (Implisit)"
        description="Harga implisit tiap item = Nominal Deviasi ÷ QTY Deviasi — seberapa besar harga menjumlah kuantitas deviasi, dan item mana yang deviasinya paling mahal per unit."
      />

      {analysis.isLoading && !data ? (
        <PriceAnalysisSkeleton />
      ) : analysis.isError ? (
        <div className="flex flex-wrap items-center gap-3 rounded-lg border border-dashed border-border bg-muted/25 px-4 py-3">
          <p className="text-xs text-muted-foreground min-w-0 flex-1">
            Analisa harga gagal dimuat
            {analysis.error instanceof Error && analysis.error.message ? ` — ${analysis.error.message}` : ''}.
            Kartu lain tetap berfungsi normal.
          </p>
          <Button
            size="sm"
            variant="outline"
            className="h-7 gap-1.5 text-xs"
            onClick={() => void analysis.refetch()}
            aria-label="Muat ulang analisa harga"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Coba lagi
          </Button>
        </div>
      ) : data ? (
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-4 min-w-0">
          <div className="min-w-0">
            <ErrorBoundary label="Analisa Harga — Dampak">
              <PriceImpactCard data={data} />
            </ErrorBoundary>
          </div>
          <div className="min-w-0">
            <ErrorBoundary label="Analisa Harga — Liga">
              <PriceLeagueCard data={data} />
            </ErrorBoundary>
          </div>
        </div>
      ) : null}
    </section>
  );
});
