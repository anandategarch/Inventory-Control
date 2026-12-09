'use client';

// ============================================================
//  FilterBar — the dashboard filter toolbar (3 period Selects +
//  3 org SearchableComboBoxes + action cluster + the hosted
//  Settings/Data/PIC management dialogs). Split from the former
//  617-line FilterBar.tsx (SPLIT-C pure code motion — zero
//  behavior change). Public surface unchanged: named export
//  `FilterBar` (no props) and the module path
//  `@/components/filters/FilterBar` now resolves to this folder's
//  index.tsx — the sole caller (DashboardHeader) imports exactly
//  as before.
//  Module map:
//    use-filter-bar-state.ts — store subscription + status query +
//                              stale-filter cleanup + derived options +
//                              atomic period handlers
//    use-ingest.ts           — "Sinkron File" action state
//    PeriodSelects.tsx       — 3 period dropdowns (hover-prefetch)
//    OrgSelects.tsx          — 3 org dropdowns (was 4 — Outlet removed
//                              by FILTERDROP-1; BUGHUNT-R2 comment sync)
//    FilterActions.tsx       — action buttons cluster
//    lazy-dialogs.tsx        — dynamic() management dialogs
//                              (PERF-FASE1-FE01)
// ============================================================

import { useState } from 'react';
import { RotateCcw, AlertTriangle, Loader2 } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Tooltip, TooltipTrigger, TooltipContent } from '@/components/ui/tooltip';
import { useFilterBarState } from './use-filter-bar-state';
import { useIngest } from './use-ingest';
import { PeriodSelects } from './PeriodSelects';
import { OrgSelects } from './OrgSelects';
import { FilterActions } from './FilterActions';
import { SavedViews } from './SavedViews';
import { SettingsDialog, DataManagementDialog, PicManagementDialog } from './lazy-dialogs';

/** UX-P0-1 (Smart Filter Experience): render mode for this bar.
 *  - 'inline' (default): the desktop toolbar row — period + org selects
 *    + actions in one wrapping row (layout IDENTICAL to before).
 *  - 'sheet': the mobile bottom-sheet body — vertical stack, full-width
 *    44px-touch triggers (spec §3: "mobile/tablet: layout vertikal").
 * Both bind to the SAME zustand store fields (no parallel state). */
export type FilterBarLayout = 'inline' | 'sheet';

export function FilterBar({ layout = 'inline' }: { layout?: FilterBarLayout }) {
  const stacked = layout === 'sheet';
  const {
    monthLabel,
    currentWeek,
    area,
    kelompok,
    itemName,
    pic,
    setCompareWeek,
    setPic,
    setArea,
    setKelompok,
    reset,
    status,
    isLoading,
    months,
    weeks,
    pics,
    areas,
    kelompokOptions,
    allComparePeriods,
    compareValue,
    hasActiveFilter,
    handleMonthChange,
    handleWeekChange,
  } = useFilterBarState();

  const { ingesting, ingestMsg, handleIngest } = useIngest();

  // Settings dialog state
  const [settingsOpen, setSettingsOpen] = useState(false);

  // Data management & PIC management dialog state
  const [dataMgmtOpen, setDataMgmtOpen] = useState(false);
  const [picMgmtOpen, setPicMgmtOpen] = useState(false);

  return (
    <>
      {/* REDesign-HEADER: FilterBar now renders BARE content (no Card wrapper).
          The parent in page.tsx wraps this in a single sticky container with
          the header — saves ~100px vertical (no double padding, no labels, no stats row). */}
      {isLoading && (
        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          <Loader2 className="h-3 w-3 animate-spin text-amber-600 dark:text-amber-400" />
          <span>Memuat filter...</span>
        </div>
      )}
      {/* Filters — DESKTOP: single wrapping row. MOBILE SHEET (UX-P0-1):
          vertical stack with full-width controls.
          NOTE (UX-P0-1): the old "Filter (n)" aggregate count badge was
          REMOVED — the header's ActiveFilterChips now show each active
          filter individually (removable), so the count badge would be the
          same information twice (spec: "jangan menampilkan informasi yang
          sama dua kali"). */}
      <div className={stacked ? 'flex flex-col gap-2' : 'flex flex-row items-center gap-3'}>
        {/* Filter dropdowns (no labels; placeholder in dropdown is clear enough) */}
        <div className={stacked ? 'flex flex-col gap-2' : 'flex flex-wrap items-center gap-1.5 flex-1 min-w-0'}>
          {/* SPEC-1 (§16.1): fields rendered via the shared PeriodSelects /
              OrgSelects subcomponents (single desktop layout). */}
          <PeriodSelects
            stacked={stacked}
            isLoading={isLoading}
            status={status}
            months={months}
            weeks={weeks}
            monthLabel={monthLabel}
            currentWeek={currentWeek}
            compareValue={compareValue}
            allComparePeriods={allComparePeriods}
            area={area}
            kelompok={kelompok}
            itemName={itemName}
            pic={pic}
            handleMonthChange={handleMonthChange}
            handleWeekChange={handleWeekChange}
            setCompareWeek={setCompareWeek}
          />

          <OrgSelects
            stacked={stacked}
            pics={pics}
            areas={areas}
            kelompokOptions={kelompokOptions}
            pic={pic}
            area={area}
            kelompok={kelompok}
            setPic={setPic}
            setArea={setArea}
            setKelompok={setKelompok}
          />

          {hasActiveFilter && (
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  variant="ghost"
                  size="sm"
                  className={stacked ? 'h-11 w-full text-sm justify-start text-amber-700 dark:text-amber-400 hover:bg-amber-50 dark:hover:bg-amber-950/30 press-scale' : 'h-8 px-2 text-xs text-amber-700 dark:text-amber-400 hover:bg-amber-50 dark:hover:bg-amber-950/30 press-scale'}
                  onClick={reset}
                  aria-label="Reset filter aktif"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  <span className="ml-1 inline">Reset</span>
                </Button>
              </TooltipTrigger>
              <TooltipContent side="bottom">Reset filter aktif</TooltipContent>
            </Tooltip>
          )}

          {/* UX-P1-1 (Saved Analysis Views): save/apply/rename/delete the
              current filter+tab combination — display preferences only,
              localStorage-backed (see SavedViews.tsx contract notes). */}
          <SavedViews stacked={stacked} />
        </div>

        {/* Divider — vertical rule on desktop; section break in the sheet */}
        <div
          className={stacked ? 'h-px w-full bg-border/60' : 'w-px self-stretch bg-border/60 my-0.5'}
          aria-hidden
        />

        {/* Actions — secondary icon-only (with tooltips) + primary actions */}
        <FilterActions
          ingesting={ingesting}
          onIngest={handleIngest}
          onOpenSettings={() => setSettingsOpen(true)}
          onOpenDataMgmt={() => setDataMgmtOpen(true)}
          onOpenPicMgmt={() => setPicMgmtOpen(true)}
        />
      </div>

      {/* Ingest message (inline, no separate stats row — stats already in footer) */}
      {ingestMsg && (
        <div className="mt-1.5 flex flex-wrap items-center gap-2 text-xs">
          <Badge variant="outline" className="text-[11px] gap-1 border-amber-300 dark:border-amber-800 text-amber-700 dark:text-amber-400 bg-amber-50/60 dark:bg-amber-950/30 font-medium">
            <AlertTriangle className="h-3 w-3" />
            {ingestMsg}
          </Badge>
        </div>
      )}

      {/* Google Drive Import Dialog — with Folder/File/Sheets tabs */}
      {/* Drive Import Dialog — extracted to separate component */}
      <SettingsDialog open={settingsOpen} onOpenChange={setSettingsOpen} />

      {/* Data Management Dialog */}
      <DataManagementDialog open={dataMgmtOpen} onOpenChange={setDataMgmtOpen} />

      {/* PIC Management Dialog */}
      <PicManagementDialog open={picMgmtOpen} onOpenChange={setPicMgmtOpen} />

      {/* Local File Upload + Drive Import dialogs: hosted at PAGE level
          since H-14/T1 (see note in lazy-dialogs.tsx). */}
    </>
  );
}
