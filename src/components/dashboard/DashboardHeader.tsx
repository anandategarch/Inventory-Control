'use client';

// ============================================================
//  DashboardHeader — sticky 2-tier header extracted from page.tsx
//  --------------------------------------------------------
//  Tier 1: logo + title + action buttons (Export / Cari Item /
//          Keyboard shortcuts tooltip) + status badges
//  Tier 1.5 (VH-1, spec §4 L0): global period label — one line
//          summarizing the active filter period, promoted from
//          the ExecutiveSummary badge so the period is visible
//          without scrolling into the analysis. Built ONLY from
//          the store's existing period strings (no new date
//          formatting).
//  Tier 2: FilterBar (bare, no Card wrapper) — only when hasData
// ============================================================

import { useEffect, useRef, useState } from 'react';
import { FilterBar } from '@/components/filters/FilterBar';
import { ActiveFilterChips } from '@/components/filters/FilterBar/ActiveFilterChips';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { useTheme } from 'next-themes';
import {
  Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle, SheetTrigger,
} from '@/components/ui/sheet';
import {
  Tooltip, TooltipContent, TooltipTrigger,
} from '@/components/ui/tooltip';
import {
  Activity, Boxes, Clock3, FileDown, Keyboard, Loader2, Moon, RefreshCw, SlidersHorizontal, Sun,
} from 'lucide-react';
import { useDashboard } from '@/hooks/useDashboard';
import { useShallow } from 'zustand/shallow';
import type { AnalysisData, StatusData } from '@/hooks/useAnalysis';

export interface DashboardHeaderProps {
  status: StatusData | undefined;
  hasData: boolean;
  isExporting: boolean;
  analysisFetching: boolean;
  analysisData: AnalysisData | undefined;
  /** VH-6 (Grafana/Metabase/Superset pattern): TanStack Query's
   *  dataUpdatedAt — epoch-ms of when the analysis payload last resolved.
   *  Drives the "Diperbarui HH.MM" freshness badge (Metabase-style
   *  "Updated X ago"). 0 = not fetched yet (badge hidden). */
  dataUpdatedAt: number;
  onExportClick: () => void;
  /** VH-6: true refresh (POST /api/refresh + invalidateAllData — the
   *  same flow as ⌘/Ctrl+R) — finally has a VISIBLE affordance like every
   *  BI tool's refresh control next to the time picker. */
  onRefreshClick: () => void;
}

export function DashboardHeader({
  status,
  hasData,
  isExporting,
  analysisFetching,
  analysisData,
  dataUpdatedAt,
  onExportClick,
  onRefreshClick,
}: DashboardHeaderProps) {
  // VH-1 (spec §4 L0): the global period label reads the period straight
  // from the store (same leaf-component subscription pattern as FilterBar
  // / RankingNasionalCard). page.tsx already subscribes to these fields
  // for useAnalysis — a local selector here keeps the header in sync even
  // during period transitions without extra prop threading.
  const { monthLabel, currentWeek, comparisonWeek, comparisonMonth } = useDashboard(useShallow((s) => ({
    monthLabel: s.monthLabel,
    currentWeek: s.currentWeek,
    comparisonWeek: s.comparisonWeek,
    comparisonMonth: s.comparisonMonth,
  })));

  // Anti-slop audit-001 #14: theme toggle (R-21) — resolvedTheme drives the
  // click direction only (icons themselves are CSS-driven, no mounted state).
  const { resolvedTheme, setTheme } = useTheme();

  // UX-P0-1: mobile filter sheet — controlled open state so the sheet's
  // "Selesai" footer button (and Escape/X, via onOpenChange) can close it.
  const [filterSheetOpen, setFilterSheetOpen] = useState(false);

  // Single line "{month} · {week} · vs {compareWeek} {compareMonth}" —
  // built from the store's existing strings AS-IS (spec forbids new date
  // formatting). Segments only render when their value exists, so the
  // pre-auto-select transient (nulls) never shows "· · vs". VH-4 fix: "vs W4"
  // alone is ambiguous when the compare is the same weekLabel in a DIFFERENT
  // month — append the compare month when it differs (mirrors the Deviasi KPI
  // caption + the Pembanding combobox "W4 — Juni 2026" label).
  const compareLabel = comparisonWeek
    ? (comparisonMonth && comparisonMonth !== monthLabel
        ? `${comparisonWeek} ${comparisonMonth}`
        : comparisonWeek)
    : comparisonMonth;
  const periodParts: string[] = [];
  if (monthLabel) periodParts.push(monthLabel);
  if (currentWeek) periodParts.push(currentWeek);
  if (compareLabel) periodParts.push(`vs ${compareLabel}`);
  // UX-P0-1 (Smart Filter Experience — analysis-context summary): the
  // Tier-1.5 line now carries the COMPLETE active analysis context in one
  // glance: period + pembanding as text, then every active org filter as a
  // REMOVABLE chip (ActiveFilterChips). Built ONLY from live store values
  // (no static text), so it reads like the spec's example:
  //   "Desember 2026 · WEEK 2 · vs November 2026 · [Area: BAKSO ×]"
  // The old aggregate "Filter (n)" badge in FilterBar was REMOVED so no
  // filter info is displayed twice. When no compare period could be
  // resolved (auto-compare found no same-week prior month), an honest
  // inline hint states that instead of silence.
  const showPeriodLabel = hasData && periodParts.length > 0;
  const compareMissing = hasData && !compareLabel && Boolean(monthLabel);

  // VH-4 (spec §4 L6 / §6.5 — layered sticky): publish the header's ACTUAL
  // height as a CSS variable so the L6 tab strip can dock exactly below it
  // (sticky top-[var(--dashboard-header-h)]). Measured with a ResizeObserver —
  // the header height varies with the period line + filter wrap + viewport,
  // so a hardcoded offset would misalign at some breakpoints. Set on
  // <html> so page.tsx's TabsList (a different subtree) can consume it.
  const headerRef = useRef<HTMLElement>(null);
  useEffect(() => {
    const el = headerRef.current;
    if (!el) return;
    const publish = () => {
      document.documentElement.style.setProperty('--dashboard-header-h', `${el.offsetHeight}px`);
    };
    publish();
    const ro = new ResizeObserver(publish);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  return (
    <header ref={headerRef} className="sticky top-0 z-40 border-b border-amber-500/60 bg-gradient-to-b from-background/95 to-background/80 backdrop-blur-xl supports-[backdrop-filter]:bg-background/60 shadow-sm shadow-black/[0.03] dark:shadow-black/20 min-w-0">
      {/* Tier 1: Brand + actions */}
      <div className="px-6 py-1.5 flex items-center justify-between gap-2 max-w-[1600px] mx-auto">
        <div className="flex items-center gap-2.5 min-w-0">
          {/* Logo — compact 28px (was 40px) */}
          <div className="relative flex h-7 w-7 items-center justify-center rounded-lg bg-gradient-to-br from-amber-600 to-orange-700 dark:from-amber-400 dark:to-orange-500 text-white shadow-sm shadow-amber-500/20 ring-1 ring-amber-500/20 shrink-0">
            <Boxes className="h-4 w-4" />
          </div>
          <div className="min-w-0 flex items-center gap-2">
            <h1 className="text-sm font-semibold tracking-tight leading-tight text-foreground whitespace-nowrap">
              Inventory Control
            </h1>
            {status?.stats && (
              <Badge variant="outline" className="text-[11px] h-6 inline-flex gap-1 px-1.5 tabular-nums text-muted-foreground shrink-0">
                {status.stats.totalOutlets} outlet
              </Badge>
            )}
          </div>
        </div>
        <div className="flex items-center gap-1.5 flex-wrap justify-end">
          {analysisFetching && analysisData && (
            <Badge variant="outline" role="status" className="text-[11px] h-6 gap-1.5 rounded-full px-2.5 border-amber-300/70 dark:border-amber-800/70 text-amber-700 dark:text-amber-400 bg-amber-50/60 dark:bg-amber-950/30">
              <Loader2 className="h-3 w-3 animate-spin" aria-hidden />
              <span className="inline">Memperbarui...</span>
            </Badge>
          )}
          {analysisData && dataUpdatedAt > 0 && (
            <Badge
              variant="outline"
              // VH-6 (Metabase "Updated X ago" / Grafana last-refresh):
              // data-freshness indicator — "as of when is what I'm looking?".
              // Full timestamp on hover via native title. Rendered only after
              // the client fetch resolves (dataUpdatedAt===0 during prerender
              // → no hydration mismatch possible).
              title={`Data analisis terakhir diperbarui: ${new Date(dataUpdatedAt).toLocaleString('id-ID')}`}
              className="text-[11px] h-6 inline-flex gap-1.5 rounded-full px-2.5 text-muted-foreground tabular-nums shrink-0"
            >
              <Clock3 className="h-3 w-3" />
              Diperbarui {new Date(dataUpdatedAt).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })}
            </Badge>
          )}
          {analysisData && (
            <Badge
              variant="outline"
              // QW-B (Phase C item 5): surface the SWR `stale` flag — backend
              // injects "stale":true when the response came from an EXPIRED
              // DB-cache entry while a background recompute runs.
              // Anti-slop audit-001 #19: desktop-only (mobile header stays
              // compact — audit found 3 stacked badge rows at 390px).
              title={analysisData.stale ? 'Data dari cache kedaluwarsa, versi terbaru sedang dihitung ulang di latar belakang' : undefined}
              className={`hidden md:inline-flex text-[11px] h-6 gap-1.5 rounded-full px-2.5 ${analysisData.stale
                ? 'border-amber-300/70 dark:border-amber-800/70 text-amber-700 dark:text-amber-400 bg-amber-50/60 dark:bg-amber-950/30'
                : 'text-muted-foreground'}`}
            >
              <Activity className="h-3 w-3" />
              <span className="tabular-nums">{analysisData.stale ? 'cache lama' : analysisData.cached ? 'cache' : 'langsung'}</span>
            </Badge>
          )}
          {analysisData && (
            <Button
              variant="default"
              size="sm"
              className="h-8 gap-1.5 text-xs font-medium shadow-sm hover:shadow-md bg-amber-700 hover:bg-amber-800 text-white press-scale"
              disabled={isExporting}
              onClick={onExportClick}
              aria-label="Export laporan PDF"
            >
              {isExporting ? (
                <><Loader2 className="h-3.5 w-3.5 animate-spin" /> <span className="inline">Exporting...</span></>
              ) : (
                <><FileDown className="h-3.5 w-3.5" /> <span className="inline">Export</span></>
              )}
            </Button>
          )}
          {/* VH-6 (Grafana/Metabase/Superset): visible TRUE-refresh control.
              Previously the only affordance was the hidden ⌘/Ctrl+R shortcut
              (FilterBar's "Refresh Data" is a server re-ingest, not a display
              refresh). Icon-button, same visual language as the keyboard-help
              button next to it — refresh is a frequent action but shouldn't
              compete with Export (the primary amber CTA). */}
          {analysisData && (
            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  onClick={onRefreshClick}
                  aria-label="Muat ulang data"
                  // FIX (BUG-HUNT C3/B3): busy state — the button used to stay
                  // enabled with a static icon during POST /api/refresh +
                  // invalidation (rapid double-clicks fired duplicate refreshes).
                  // Spin + disable while the analysis query refetches, matching
                  // the affordance the FilterBar's Sinkron button already has.
                  disabled={analysisFetching}
                  className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-border bg-background text-muted-foreground hover:bg-muted/60 hover:text-foreground transition-colors disabled:opacity-60"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${analysisFetching ? 'animate-spin' : ''}`} />
                </button>
              </TooltipTrigger>
              <TooltipContent side="bottom" align="end">Muat Ulang Data (⌘/Ctrl+R)</TooltipContent>
            </Tooltip>
          )}
          {/* UX-ENHANCE: Keyboard shortcuts help tooltip */}
          <Tooltip>
            <TooltipTrigger asChild>
              <button
                type="button"
                aria-label="Keyboard shortcuts"
                className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-border bg-background text-muted-foreground hover:bg-muted/60 hover:text-foreground transition-colors"
              >
                <Keyboard className="h-3.5 w-3.5" />
              </button>
            </TooltipTrigger>
            <TooltipContent side="bottom" align="end" className="max-w-xs p-3">
              <p className="text-xs font-semibold mb-1.5">Keyboard Shortcuts</p>
              <ul className="space-y-1 text-[11px]">
                <li className="flex items-center justify-between gap-3"><span>Export PDF</span><kbd className="font-mono">⌘/Ctrl + E</kbd></li>
                <li className="flex items-center justify-between gap-3"><span>Refresh data</span><kbd className="font-mono">⌘/Ctrl + R</kbd></li>
                {/* VH-2: 7 deep-analysis tabs after HEATMAP-REMOVE —
                    Waste moved to 7 (the heatmap tab was removed; its route
                    + queries were deleted with it).
                    FIX (UIUX-A T5): entry Tab Waste ditambahkan — shortcut-nya
                    sudah ada & berfungsi sejak BUGHUNT-R2, tapi help ini
                    belum mendokumentasikannya. */}
                <li className="flex items-center justify-between gap-3"><span>Tab Area</span><kbd className="font-mono">1</kbd></li>
                <li className="flex items-center justify-between gap-3"><span>Tab Resto</span><kbd className="font-mono">2</kbd></li>
                <li className="flex items-center justify-between gap-3"><span>Tab Item</span><kbd className="font-mono">3</kbd></li>
                <li className="flex items-center justify-between gap-3"><span>Tab Peer</span><kbd className="font-mono">4</kbd></li>
                <li className="flex items-center justify-between gap-3"><span>Tab Pareto</span><kbd className="font-mono">5</kbd></li>
                <li className="flex items-center justify-between gap-3"><span>Tab Historical</span><kbd className="font-mono">6</kbd></li>
                <li className="flex items-center justify-between gap-3"><span>Tab Waste</span><kbd className="font-mono">7</kbd></li>
                <li className="flex items-center justify-between gap-3"><span>Tab Identitas</span><kbd className="font-mono">8</kbd></li>
                <li className="flex items-center justify-between gap-3"><span>Tutup dialog</span><kbd className="font-mono">Esc</kbd></li>
              </ul>
            </TooltipContent>
          </Tooltip>
          {/* Anti-slop audit-001 #14: light/dark toggle — the hundreds of dark:
              variants in the codebase were dead weight without a user-reachable
              switch. Same 32px icon-button language as the refresh & keyboard
              buttons. Icons are CSS-driven (dark:hidden / hidden dark:block) —
              no mounted-state needed, hydration-safe: the correct icon appears
              as soon as next-themes sets the .dark class on <html>. */}
          <Tooltip>
            <TooltipTrigger asChild>
              <button
                type="button"
                onClick={() => setTheme(resolvedTheme === 'dark' ? 'light' : 'dark')}
                aria-label="Ganti mode terang/gelap"
                className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-border bg-background text-muted-foreground hover:bg-muted/60 hover:text-foreground transition-colors"
              >
                <Sun className="h-3.5 w-3.5 hidden dark:block" aria-hidden />
                <Moon className="h-3.5 w-3.5 dark:hidden" aria-hidden />
              </button>
            </TooltipTrigger>
            <TooltipContent side="bottom" align="end">Ganti mode terang/gelap</TooltipContent>
          </Tooltip>
        </div>
      </div>

      {/* Tier 1.5 (VH-1 + UX-P0-1): analysis-context row — period text
          ("text-xs font-medium text-muted-foreground tracking-wide
          tabular-nums") + per-filter removable chips inline. Wraps on
          narrow viewports (chips flow to a second line, never clipped). */}
      {showPeriodLabel && (
        <div className="px-6 max-w-[1600px] mx-auto flex flex-wrap items-center gap-x-3 gap-y-1 pb-0.5 min-w-0">
          <p className="text-xs font-medium text-muted-foreground tracking-wide tabular-nums">
            {periodParts.join(' · ')}
            {compareMissing && (
              <span
                title="Tidak ada periode pembanding yang tersedia untuk minggu ini"
                className="italic"
              >
                {' · Pembanding belum tersedia'}
              </span>
            )}
          </p>
          <ActiveFilterChips />
        </div>
      )}

      {/* Tier 2: FilterBar (bare, no Card wrapper) — only shown when data exists.
          VH-4: id="l1-filter" completes the §6.6 anchor set (l1-filter … l6-deep).
          FIX (UIUX-A T3): Tier-2 responsif — desktop (md+) FilterBar inline
          (layout & lebar IDENTIK dengan sebelumnya); mobile (<md) disembunyikan di
          balik satu tombol "Filter & Aksi" yang membuka bottom Sheet berisi
          FilterBar yang sama. Header sticky mobile turun ±377px → ±140px (56% →
          ~17% viewport 375×667); ResizeObserver --dashboard-header-h menyesuaikan
          otomatis (mekanisme itu tidak disentuh). Dua instansi FilterBar aman:
          keduanya store-driven (useFilterBarState baca store yang sama), status
          query ter-dedupe queryKey oleh TanStack, dialog management di dalamnya
          lazy-load dan hanya terbuka via klik pada instansi yang terlihat —
          CSS-only visibility (hidden md:block vs md:hidden), nol hydration branch.
          UX-P0-1 (sheet mode): instansi mobile kini layout="sheet" — stack
          vertikal full-width + trigger 44px + tombol "Selesai" besar (spec §3:
          mobile sheet nyaman dipakai, jangan filter kekecilan; Escape tetap
          menutup via handler native Radix Sheet). */}
      {hasData && (
        <div id="l1-filter">
          {/* Desktop (md+): FilterBar inline — layout & lebar identik dengan sebelumnya */}
          <div className="hidden md:block px-6 pb-1.5 max-w-[1600px] mx-auto">
            <FilterBar />
          </div>
          {/* Mobile (<md): satu tombol full-width membuka bottom Sheet (FIX UIUX-A T3) */}
          <div className="md:hidden px-6 pb-1.5 max-w-[1600px] mx-auto">
            <Sheet open={filterSheetOpen} onOpenChange={setFilterSheetOpen}>
              <SheetTrigger asChild>
                <Button variant="outline" size="sm" className="h-11 w-full gap-1.5 text-sm">
                  <SlidersHorizontal className="h-4 w-4" />
                  Filter & Aksi
                </Button>
              </SheetTrigger>
              <SheetContent side="bottom" className="h-auto max-h-[85dvh] overflow-y-auto px-4 pb-4">
                {/* FIX (BUG-PAD-8, LOW): SheetContent px-4 + SheetHeader p-4 (base)
                    = inset 32px untuk header vs 16px konten di bawahnya — tepi
                    kiri tidak sejajar. px-0 menormalkan ke padding sheet. */}
                <SheetHeader className="px-0 pb-2 border-b">
                  <SheetTitle className="text-sm">Filter & Aksi</SheetTitle>
                  <SheetDescription className="text-xs">
                    Filter periode & organisasi, upload/import file, dan pengaturan data.
                    Semua perubahan langsung diterapkan.
                  </SheetDescription>
                </SheetHeader>
                {/* UX-P0-1: layout="sheet" — vertical stack + 44px triggers */}
                <FilterBar layout="sheet" />
                <div className="sticky bottom-0 -mx-4 mt-3 border-t bg-background/95 backdrop-blur px-4 pt-3 pb-1">
                  <Button
                    onClick={() => setFilterSheetOpen(false)}
                    aria-label="Selesai menutup panel filter"
                    className="h-11 w-full text-sm font-medium bg-amber-700 hover:bg-amber-800 text-white press-scale"
                  >
                    Selesai
                  </Button>
                </div>
              </SheetContent>
            </Sheet>
          </div>
        </div>
      )}
    </header>
  );
}
