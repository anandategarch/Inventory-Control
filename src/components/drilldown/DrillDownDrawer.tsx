'use client';

// ============================================================
//  DrillDownDrawer — right-side Sheet showing a finding's source
//  records.
//  UX-P0-2 (Investigation Workspace): the drawer now composes the
//  full investigation context per spec §3 —
//    1. Identitas outlet & item        → breadcrumb description line
//    2. Periode analisis & pembanding  → breadcrumb + Konteks Temuan
//    3. Nilai deviasi & nominal        → Konteks Temuan aggregates
//    4. Rule yang terpicu              → honest tolerance/direction facts
//    5. Alasan temuan muncul           → plain-language reason (derived
//                                        from the loaded records' own
//                                        fields — no invented rules)
//    6. Perbandingan historis          → Perbandingan Historis strip
//                                        (/api/item-history, existing
//                                        contract, single-period drills)
//    7. Source records                 → virtualized table + Load More +
//                                        Sumber Lengkap (unchanged)
//    8. Navigasi tindakan berikutnya   → Tindakan Berikutnya row (store
//                                        bridges only — no new mechanism)
//  All existing behavior preserved: cursor pagination + race guard,
//  multi-month window scope, filters passthrough, sticky thead.
// ============================================================

import { logger } from '@/lib/logger';
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetDescription } from '@/components/ui/sheet';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { useDashboard } from '@/hooks/useDashboard';
import { useShallow } from 'zustand/shallow';
import { useDrilldown, useStatus } from '@/hooks/useAnalysis';
import type { DrilldownRecord } from '@/hooks/useAnalysis';
// P23 B10: numberColorNeg (neg-only) on the record-table VALUE cells — strict
// PDF negColor parity (positive neutral); volume/magnitude columns (QTY BOM /
// COM / Waste / Susut / Trial) are non-negative so they render neutral, matching
// the uncolored Nom Sales column treatment (no more spurious emerald).
import { fmtIDR, fmtNum, fmtPctAbs, directionColor, numberColorNeg } from '@/lib/format';
import { ExternalLink, Loader2, History as HistoryIcon, ChevronRight, Store as StoreIcon, Users, TrendingUp, Search } from 'lucide-react';
import { useRef, useState, useEffect, useCallback, useMemo } from 'react';
import { useQuery, keepPreviousData } from '@tanstack/react-query';
import { useVirtualizer } from '@tanstack/react-virtual';

// ============================================================
//  HistoryTimelinePoint — subset of /api/item-history's timeline
//  rows consumed by the Perbandingan Historis strip (fields read
//  from the existing contract, nothing added server-side).
// ============================================================
interface HistoryTimelinePoint {
  monthLabel: string;
  weekLabel: string;
  nominalDeviasi: number | null;
  direction: string;
  devBom: number | null;
  isCurrent: boolean;
}

export function DrillDownDrawer() {
  // FILTERDROP-1 (opsi A): outletCode (aliased `filterOutlet`) removed from
  // the subscription — it was destructured but NEVER used in this file
  // (pre-existing dead code found during the removal audit).
  // UX-P0-2: + comparisonWeek/comparisonMonth (pembanding context) and the
  // navigation-bridge setters (setDeepDiveItem/setTrendSelectedItem/
  // setFocusOutlet/setActiveTab) for the Tindakan Berikutnya row.
  const {
    drilldown, setDrilldown, monthLabel, currentWeek, comparisonWeek, comparisonMonth,
    setSourceModal, area, kelompok, pic,
    setDeepDiveItem, setTrendSelectedItem, setFocusOutlet, setActiveTab,
  } = useDashboard(useShallow((s) => ({
    drilldown: s.drilldown,
    setDrilldown: s.setDrilldown,
    monthLabel: s.monthLabel,
    currentWeek: s.currentWeek,
    comparisonWeek: s.comparisonWeek,
    comparisonMonth: s.comparisonMonth,
    setSourceModal: s.setSourceModal,
    area: s.area,
    kelompok: s.kelompok,
    pic: s.pic,
    setDeepDiveItem: s.setDeepDiveItem,
    setTrendSelectedItem: s.setTrendSelectedItem,
    setFocusOutlet: s.setFocusOutlet,
    setActiveTab: s.setActiveTab,
  })));
  const open = Boolean(drilldown.outletCode || drilldown.itemName);

  // Outlet display name for the breadcrumb — the drill records carry it;
  // fall back to the /api/status outlet list (already cached by TanStack).
  const { data: status } = useStatus();
  const outletDisplayName = useMemo(() => {
    if (drilldown.outletCode) {
      const fromStatus = status?.outlets?.find((o) => o.code === drilldown.outletCode);
      if (fromStatus?.name) return fromStatus.name;
    }
    return null;
  }, [drilldown.outletCode, status]);

  // FIX (WASTE-DRILL): the Waste tab's cards aggregate over a multi-month
  // same-week window, so their drill passes the window's monthLabels
  // (drilldown.months). The drawer then requests the comma-joined
  // monthLabel — /api/drilldown's documented multi-period path (each label
  // resolved to DB case + WHERE IN server-side). Legacy drill callers (Item
  // tab TopItems, Historical cards) leave months unset →
  // drillMonthParam === the store's monthLabel, byte-identical scope to the
  // pre-WASTE-DRILL behavior.
  const drillMonths = drilldown.months && drilldown.months.length > 0 ? drilldown.months : null;
  const drillMonthParam = drillMonths ? drillMonths.join(',') : monthLabel;

  // FIX M1 (AUDIT-6): Track all loaded records across pages (cursor pagination).
  const [allRecords, setAllRecords] = useState<DrilldownRecord[]>([]);
  const [nextCursor, setNextCursor] = useState<number | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  // FIX (UIUX-B S5): Load-More failures were swallowed silently (catch only
  // logged) — this flag drives the inline red hint under the button.
  const [loadMoreError, setLoadMoreError] = useState(false);

  // First page fetch — pass dashboard filters so drill-down respects active filter
  const drill = useDrilldown({
    outletCode: drilldown.outletCode,
    itemName: drilldown.itemName,
    weekLabel: currentWeek,
    monthLabel: drillMonthParam,
    limit: 50,
    area: area && area !== 'all' ? area : undefined,
    kelompok: kelompok && kelompok !== 'all' ? kelompok : undefined,
    pic: pic && pic !== 'all' ? pic : undefined,
  });

  // FIX M1: When first page loads, populate allRecords + nextCursor.
  // FIX (BUGHUNT-R10 / TEMUAN-C2): `open` ikut menjadi dependency. Efek lama
  // hanya menembak saat IDENTITAS drill.data berganti — tutup drawer membersihkan
  // allRecords/nextCursor (efek !open di bawah), lalu membuka ulang drill yang
  // SAMA dalam staleTime 30s memakai objek data cache yang SAMA (TanStack tidak
  // menembak ulang — data masih fresh, referensi identik) → efek tidak menyala →
  // drawer menyajikan "Tidak ada data sumber…" + badge 0 record untuk data yang
  // ada. Dengan `open` di deps, transisi tertutup→terbuka selalu mengisi ulang
  // halaman pertama dari cache.
  useEffect(() => {
    if (open && drill.data) {
      setAllRecords(drill.data.records);
      setNextCursor(drill.data.nextCursor);
      // FIX (UIUX-B S5): fresh first page (drawer reopened / drill target
      // switched / "Coba Lagi" refetch) → clear any stale Load-More error.
      setLoadMoreError(false);
    }
  }, [open, drill.data]);

  // Reset when drawer closes or filter changes
  useEffect(() => {
    if (!open) {
      setAllRecords([]);
      setNextCursor(null);
    }
  }, [open]);

  // FIX (BUG-3-b B2): the old FE-06 race guard compared `filterSig` against
  // `currentSig` built from the SAME render's closure — both were identical by
  // construction, so the guard NEVER fired and records from two filter sets
  // could mix into one table when filters changed mid-fetch. This ref holds
  // the LIVE signature: a dedicated effect re-syncs it after every filter
  // change (synchronously post-commit, well before any network response can
  // arrive), so an in-flight load-more comparing its captured signature
  // against it actually detects the change.
  const filterSigRef = useRef('');
  useEffect(() => {
    filterSigRef.current = `${drilldown.outletCode}|${drilldown.itemName}|${currentWeek}|${drillMonthParam}|${area}|${kelompok}|${pic}`;
  }, [drilldown.outletCode, drilldown.itemName, currentWeek, drillMonthParam, area, kelompok, pic]);

  // FIX M1: Load More — fetch next page using cursor, append to allRecords.
  // FIX FE-06 → FIX (BUG-3-b B2): race-guard now compares against the LIVE
  // signature in filterSigRef (see above) instead of a closure snapshot.
  const handleLoadMore = useCallback(async () => {
    if (!nextCursor || loadingMore) return;
    // Capture the live filter signature at fetch start
    const filterSig = filterSigRef.current;
    setLoadingMore(true);
    // FIX (UIUX-B S5): reset at attempt start so a retry clears the hint.
    setLoadMoreError(false);
    try {
      const params = new URLSearchParams();
      if (drilldown.outletCode) params.set('outletCode', drilldown.outletCode);
      if (drilldown.itemName) params.set('itemName', drilldown.itemName);
      if (currentWeek) params.set('weekLabel', currentWeek);
      if (drillMonthParam) params.set('monthLabel', drillMonthParam);
      params.set('limit', '50');
      params.set('cursor', String(nextCursor));
      // Pass dashboard filters so pagination respects active filter
      if (area && area !== 'all') params.set('area', area);
      if (kelompok && kelompok !== 'all') params.set('kelompok', kelompok);
      if (pic && pic !== 'all') params.set('pic', pic);

      const res = await fetch(`/api/drilldown?${params.toString()}`);
      const data = await res.json();
      if (data.success) {
        // BUG-3-b B2: verify the filter hasn't changed DURING the fetch by
        // comparing the captured signature against the LIVE ref — a mismatch
        // means the user changed filters while this page was in flight; the
        // records belong to the old filter set, so discard them (the new
        // first-page query + effect above repopulates allRecords).
        if (filterSigRef.current !== filterSig) {
          logger.debug('[drilldown] Load More discarded: filter changed mid-fetch', {
            filterSig,
            currentSig: filterSigRef.current,
          });
          return;
        }
        setAllRecords(prev => [...prev, ...data.records]);
        setNextCursor(data.nextCursor);
      } else {
        // FIX (UIUX-B S5): !data.success was silent too — surface it like
        // the catch branch below.
        setLoadMoreError(true);
      }
    } catch (e) {
      logger.error("[drilldown] Load More failed:", { error: e });
      // FIX (UIUX-B S5): surfaced inline instead of swallowed.
      setLoadMoreError(true);
    } finally {
      setLoadingMore(false);
    }
  }, [nextCursor, loadingMore, drilldown, currentWeek, drillMonthParam, area, kelompok, pic]);

  // ============================================================
  //  UX-P0-2: Perbandingan Historis — /api/item-history (EXISTING
  //  contract, read-only consumption). Only for single-period drills
  //  with BOTH outlet + item (the API requires all four params);
  //  multi-month window drills and outlet-only/item-only drills skip
  //  the section. keepPreviousData + refetchOnWindowFocus off per
  //  CONVENTIONS §8.4 (user-initiated drill).
  // ============================================================
  const historyEnabled = open
    && Boolean(drilldown.outletCode && drilldown.itemName && monthLabel && currentWeek && !drillMonths);
  const history = useQuery({
    queryKey: ['item-history', drilldown.outletCode, drilldown.itemName, monthLabel, currentWeek],
    queryFn: async () => {
      const p = new URLSearchParams({
        outletCode: String(drilldown.outletCode),
        itemName: String(drilldown.itemName),
        month: String(monthLabel),
        week: String(currentWeek),
      });
      const res = await fetch(`/api/item-history?${p.toString()}`);
      const data = await res.json();
      if (!data.success) throw new Error(data.error || 'Gagal memuat riwayat.');
      return data as {
        timeline: HistoryTimelinePoint[];
        benchmark?: { areaAvgDevBom?: number | null; networkAvgDevBom?: number | null };
      };
    },
    enabled: historyEnabled,
    staleTime: 5 * 60 * 1000,
    gcTime: 10 * 60 * 1000,
    placeholderData: keepPreviousData,
    refetchOnWindowFocus: false,
    retry: false,
  });
  const historyTimeline = useMemo(() => {
    if (!history.data?.timeline) return [];
    return history.data.timeline.slice(-8);
  }, [history.data]);

  // ============================================================
  //  UX-P0-2: Tindakan Berikutnya — cross-analysis bridges via the
  //  EXISTING store setters (no new mechanism, spec §3 P0-3
  //  "tingkatkan yang sudah tersedia"). Each closes the drawer so the
  //  destination analysis gets the full viewport.
  // ============================================================
  const closeDrawer = useCallback(() => {
    setDrilldown({ outletCode: null, itemName: null });
  }, [setDrilldown]);
  const goDeepDive = useCallback(() => {
    if (!drilldown.itemName) return;
    const item = drilldown.itemName;
    const outlet = drilldown.outletCode;
    closeDrawer();
    setDeepDiveItem({ itemName: item, outletCode: outlet });
  }, [drilldown.itemName, drilldown.outletCode, closeDrawer, setDeepDiveItem]);
  const goTrend = useCallback(() => {
    if (!drilldown.itemName) return;
    const item = drilldown.itemName;
    closeDrawer();
    setTrendSelectedItem(item);
    setActiveTab('item');
  }, [drilldown.itemName, closeDrawer, setTrendSelectedItem, setActiveTab]);
  const goResto = useCallback(() => {
    if (!drilldown.outletCode) return;
    const outlet = drilldown.outletCode;
    closeDrawer();
    setFocusOutlet(outlet);
  }, [drilldown.outletCode, closeDrawer, setFocusOutlet]);
  const goPeer = useCallback(() => {
    if (!drilldown.outletCode) return;
    const outlet = drilldown.outletCode;
    closeDrawer();
    setFocusOutlet(outlet);
    setActiveTab('peer');
  }, [drilldown.outletCode, closeDrawer, setFocusOutlet, setActiveTab]);

  function handleClose(open: boolean) {
    if (!open) setDrilldown({ outletCode: null, itemName: null });
  }

  // ============================================================
  //  UX-P0-2: Konteks Temuan aggregates — computed ONLY from the loaded
  //  records (honest scope: states "dari N record termuat" when more
  //  pages remain). No invented rule names — the "why" is derived from
  //  direction + residual + tolerance fields the records already carry.
  // ============================================================
  const findingAgg = useMemo(() => {
    if (allRecords.length === 0) return null;
    let lossCount = 0, surplusCount = 0;
    let absNominalDev = 0, absQtyDev = 0, residualQtySum = 0, bomQty = 0;
    for (const r of allRecords) {
      const dir = r.derived?.direction ?? 'NEUTRAL';
      if (dir === 'LOSS') lossCount++;
      else if (dir === 'SURPLUS') surplusCount++;
      absNominalDev += Math.abs(r.nominal?.deviasi ?? 0);
      absQtyDev += Math.abs(r.qty?.deviasi ?? 0);
      residualQtySum += Math.abs(r.derived?.residualQty ?? 0);
      bomQty += Math.abs(r.qty?.bom ?? 0);
    }
    const devBomRatio = bomQty > 0 ? absQtyDev / bomQty : null;
    const tolerance = allRecords[0].derived?.tolerancePct ?? null;
    const dominant: 'LOSS' | 'SURPLUS' | 'CAMPUR' =
      lossCount > 0 && surplusCount > 0 ? 'CAMPUR' : lossCount > 0 ? 'LOSS' : surplusCount > 0 ? 'SURPLUS' : 'CAMPUR';
    const exceedsTolerance = tolerance != null && devBomRatio != null && devBomRatio > tolerance;
    return {
      lossCount, surplusCount, absNominalDev, absQtyDev, residualQtySum,
      devBomRatio, tolerance, dominant, exceedsTolerance,
    };
  }, [allRecords]);

  const compareParts: string[] = [];
  if (comparisonWeek) compareParts.push(comparisonWeek);
  if (comparisonMonth && comparisonMonth !== monthLabel) compareParts.push(comparisonMonth);

  return (
    <Sheet open={open} onOpenChange={handleClose}>
      <SheetContent side="right" className="w-full max-w-2xl p-0 flex flex-col">
        {/* Header stays visible while the body scrolls (shrink-0 above the
            overflow container). UX-P0-2: the description is now a breadcrumb
            of the analysis position — outlet name+code › item › period with
            pembanding — so the user always knows WHERE they are looking. */}
        <SheetHeader className="p-4 border-b shrink-0">
          <div className="flex items-center justify-between">
            <div className="min-w-0">
              <SheetTitle className="text-base">Drill-down: Data Sumber</SheetTitle>
              {/* Breadcrumb: Dashboard › {outlet} › {item} · {period} (vs {compare}) */}
              <SheetDescription className="text-xs mt-0.5">
                <span className="inline-flex flex-wrap items-center gap-x-1 gap-y-0.5">
                  <span>Dashboard</span>
                  <ChevronRight className="h-3 w-3 shrink-0" aria-hidden />
                  <span className="font-medium text-foreground">
                    {drilldown.outletCode
                      ? (outletDisplayName ? `${outletDisplayName} (${drilldown.outletCode})` : drilldown.outletCode)
                      : 'Semua outlet'}
                  </span>
                  {drilldown.itemName && (
                    <>
                      <ChevronRight className="h-3 w-3 shrink-0" aria-hidden />
                      <span className="font-medium text-foreground max-w-[220px] truncate" title={drilldown.itemName}>
                        {drilldown.itemName}
                      </span>
                    </>
                  )}
                </span>
                <span className="mt-1 block text-muted-foreground">
                  {currentWeek || ''}
                  {' '}
                  {/* FIX (WASTE-DRILL): window-scoped drills state their REAL
                      scope — "window N bulan" + the full month list on hover —
                      so the drawer never implies a single-month record set for
                      a multi-month aggregate. */}
                  {drillMonths
                    ? (drillMonths.length > 1
                      ? <span title={drillMonths.join(', ')}>window {drillMonths.length} bulan</span>
                      : drillMonths[0])
                    : (monthLabel || '')}
                  {compareParts.length > 0 && ` (vs ${compareParts.join(' ')})`}
                </span>
              </SheetDescription>
            </div>
          </div>
        </SheetHeader>

        {/* FIX AUDIT-6 #5: removed nested ScrollArea — the virtualized table
            has its own scroll container. No more double-scroll confusion. */}
        {/* FIX (BUG-SCROLL-3): overflow-hidden membuat tombol "Muat Lebih
            Banyak" + kartu Metrik Turunan terpotong di viewport <840px
            (tabel adalah pulau scroll fixed 400px, body tak bisa scroll).
            Body jadi scroll container; tabel tetap scroll internal. */}
        <div className="flex-1 overflow-y-auto overscroll-contain p-4 space-y-3">
          {drill.isLoading && <p className="text-sm text-muted-foreground">Memuat data sumber...</p>}
          {drill.error && (
            <div className="flex items-center gap-3 p-3 rounded-lg bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900">
              {/* P23 B10: EN fallback prefix translated (VH-7/i18n sweep). */}
              <p className="text-sm text-red-600 dark:text-red-400 flex-1">Gagal memuat: {drill.error.message}</p>
              <Button variant="outline" size="sm" className="h-9 text-xs shrink-0" onClick={() => drill.refetch()}>
                Coba Lagi
              </Button>
            </div>
          )}
          {drill.data && (
            <>
              {/* ===== UX-P0-2: Konteks Temuan — deviation value, direction,
                  tolerance facts and a plain-language reason composed from the
                  loaded records' own fields (elements 3–5 of the spec's
                  composition). ===== */}
              {findingAgg && (
                <div className="rounded-lg border p-3 space-y-2">
                  <p className="text-xs font-semibold text-muted-foreground uppercase">Konteks Temuan</p>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                    <div>
                      <span className="text-muted-foreground block">Deviasi nominal</span>
                      <span className="font-semibold tabular-nums">{fmtIDR(findingAgg.absNominalDev)}</span>
                    </div>
                    <div>
                      <span className="text-muted-foreground block">QTY deviasi</span>
                      <span className="font-semibold tabular-nums">{fmtNum(findingAgg.absQtyDev)}</span>
                    </div>
                    <div>
                      <span className="text-muted-foreground block">Arah</span>
                      <span className="font-semibold">
                        {findingAgg.dominant === 'LOSS' && (
                          <span className="text-red-600 dark:text-red-400">LOSS ({findingAgg.lossCount} record)</span>
                        )}
                        {findingAgg.dominant === 'SURPLUS' && (
                          <span className="text-emerald-700 dark:text-emerald-400">SURPLUS ({findingAgg.surplusCount} record)</span>
                        )}
                        {findingAgg.dominant === 'CAMPUR' && (
                          <span className="text-muted-foreground">{findingAgg.lossCount} LOSS / {findingAgg.surplusCount} SURPLUS</span>
                        )}
                      </span>
                    </div>
                    <div>
                      <span className="text-muted-foreground block">Dev/BOM vs toleransi</span>
                      <span className="font-semibold tabular-nums">
                        {fmtPctAbs(findingAgg.devBomRatio)}
                        {' / '}
                        {findingAgg.tolerance != null ? fmtPctAbs(findingAgg.tolerance) : 'belum disetel'}
                      </span>
                      {findingAgg.exceedsTolerance && (
                        <span className="ml-1 text-red-600 dark:text-red-400" title="Rasio deviasi terhadap BOM melebihi toleransi yang disetel">
                          melebihi
                        </span>
                      )}
                    </div>
                  </div>
                  {/* Alasan (plain language, data-derived — no invented causes) */}
                  <p className="text-xs text-muted-foreground leading-relaxed border-t pt-2">
                    Temuan muncul karena deviasi {findingAgg.dominant === 'SURPLUS' ? 'bersih ke arah surplus' : findingAgg.dominant === 'LOSS' ? 'bersih ke arah loss' : 'bercampur loss/surplus'} dengan residual {fmtNum(findingAgg.residualQtySum)}{' '}
                    {findingAgg.residualQtySum > 0
                      ? 'yang belum terjelaskan oleh komponen Waste, Susut, dan Trial'
                      : '— seluruh deviasi terjelaskan oleh Waste, Susut, dan Trial'}
                    {findingAgg.exceedsTolerance
                      ? `; rasio Dev/BOM melebihi toleransi ${fmtPctAbs(findingAgg.tolerance)}.`
                      : '.'}
                    {nextCursor != null && ' Dihitung dari record yang termuat (muat lebih banyak untuk memperbarui).'}
                  </p>
                </div>
              )}

              {/* ===== UX-P0-2: Perbandingan Historis — timeline of this
                  outlet+item's nominal deviation per period, from the
                  existing /api/item-history endpoint (single-period drills
                  only). Renders nothing when the API has no history. ===== */}
              {historyEnabled && (
                <div className="rounded-lg border p-3 space-y-2">
                  <p className="text-xs font-semibold text-muted-foreground uppercase flex items-center gap-1.5">
                    <HistoryIcon className="h-3.5 w-3.5" aria-hidden /> Perbandingan Historis
                  </p>
                  {history.isLoading && <p className="text-xs text-muted-foreground">Memuat riwayat...</p>}
                  {history.isError && (
                    <p className="text-xs text-muted-foreground">Riwayat tidak tersedia untuk kombinasi outlet dan item ini.</p>
                  )}
                  {history.data && historyTimeline.length === 0 && (
                    <p className="text-xs text-muted-foreground">Belum ada riwayat perioda sebelumnya untuk pasangan ini.</p>
                  )}
                  {historyTimeline.length > 0 && (
                    <div className="flex gap-1.5 overflow-x-auto pb-1 -mx-1 px-1" aria-label="Riwayat deviasi nominal per periode">
                      {historyTimeline.map((t) => (
                        <div
                          key={`${t.monthLabel}|${t.weekLabel}`}
                          title={`${t.weekLabel} ${t.monthLabel} · ${t.direction} · Dev/BOM ${fmtPctAbs(t.devBom)}`}
                          className={`shrink-0 rounded-md border px-2 py-1.5 text-center min-w-[92px] ${t.isCurrent ? 'border-amber-400 dark:border-amber-700 bg-amber-50/50 dark:bg-amber-950/20' : 'border-border'}`}
                        >
                          <p className="text-[10px] text-muted-foreground whitespace-nowrap">{t.weekLabel.replace('WEEK ', 'W')} · {t.monthLabel}</p>
                          <p className={`text-xs font-semibold tabular-nums ${directionColor(t.direction)}`}>
                            {fmtIDR(t.nominalDeviasi)}
                          </p>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              <div className="flex items-center gap-2 flex-wrap">
                <Badge variant="outline" className="text-xs">{allRecords.length} record</Badge>
                {nextCursor && (
                  <Badge variant="secondary" className="text-[11px]">
                    {allRecords.length} dimuat · masih ada lagi
                  </Badge>
                )}
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => setSourceModal(true)}
                >
                  <ExternalLink className="h-3 w-3 mr-1" /> Sumber Lengkap
                </Button>
              </div>

              {/* FIX (UIUX-B S4): empty state paritas SourceDataModal — tanpa ini,
                  filter 0-record hanya menampilkan badge "0 record" + tabel kosong
                  (header saja). UX-P0-2: empty state kini menjelaskan apa yang
                  terjadi + penyebab yang diketahui + tindakan yang bisa diambil
                  (spec §3 P1 "Context & Feedback"). */}
              {allRecords.length === 0 && (
                <p className="text-sm text-muted-foreground text-center py-6">
                  Tidak ada data sumber untuk kombinasi filter dan periode ini.
                  Coba ubah filter aktif atau periode, lalu buka drill-down lagi.
                </p>
              )}

              {/* FIX M2 (AUDIT-6): Use raw <table> instead of shadcn <Table> wrapper.
                  The wrapper's overflow-x-auto div breaks position:sticky on thead.
                  FIX M8 (AUDIT-6): Enable measureElement for dynamic row heights. */}
              {allRecords.length > 0 && <VirtualizedDrawerTable records={allRecords} />}

              {/* FIX M1 (AUDIT-6): Load More button — consumes cursor pagination. */}
              {nextCursor && (
                <div className="flex flex-col items-center gap-1 pt-2">
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={handleLoadMore}
                    disabled={loadingMore}
                  >
                    {loadingMore ? (
                      <>
                        <Loader2 className="h-3 w-3 mr-1 animate-spin" />
                        Memuat...
                      </>
                    ) : (
                      'Muat Lebih Banyak'
                    )}
                  </Button>
                  {/* FIX (UIUX-B S5): silent-failure feedback — small inline red
                      message near the button (pattern: drill.error block above). */}
                  {loadMoreError && (
                    <p className="text-xs text-red-600 dark:text-red-400">
                      Gagal memuat lebih banyak record. Coba lagi.
                    </p>
                  )}
                </div>
              )}

              {/* ===== UX-P0-2 + P0-3: Tindakan Berikutnya — cross-analysis
                  navigation bridges (store setters only, context carried:
                  outlet/item preserved, period & filters untouched). ===== */}
              <div className="rounded-lg border p-3 space-y-2">
                <p className="text-xs font-semibold text-muted-foreground uppercase">Tindakan Berikutnya</p>
                <div className="flex flex-wrap gap-2">
                  {drilldown.itemName && (
                    <Button variant="outline" size="sm" className="h-9 gap-1.5 text-xs" onClick={goDeepDive}>
                      <Search className="h-3.5 w-3.5" /> Item Deep Dive
                    </Button>
                  )}
                  {drilldown.itemName && (
                    <Button variant="outline" size="sm" className="h-9 gap-1.5 text-xs" onClick={goTrend}>
                      <TrendingUp className="h-3.5 w-3.5" /> Trend Item
                    </Button>
                  )}
                  {drilldown.outletCode && (
                    <Button variant="outline" size="sm" className="h-9 gap-1.5 text-xs" onClick={goResto}>
                      <StoreIcon className="h-3.5 w-3.5" /> Profil Resto
                    </Button>
                  )}
                  {drilldown.outletCode && (
                    <Button variant="outline" size="sm" className="h-9 gap-1.5 text-xs" onClick={goPeer}>
                      <Users className="h-3.5 w-3.5" /> Peer Resto
                    </Button>
                  )}
                </div>
                <p className="text-[11px] text-muted-foreground">
                  Membawa konteks outlet, item, periode, dan filter aktif ke analisis tujuan.
                </p>
              </div>

              {allRecords.length > 0 && (
                <div className="rounded-lg border p-3 space-y-2">
                  <p className="text-xs font-semibold text-muted-foreground uppercase">Metrik Turunan (record teratas)</p>
                  {(() => {
                    const r = allRecords[0];
                    return (
                      <div className="grid grid-cols-2 gap-2 text-xs">
                        <div><span className="text-muted-foreground">Direction:</span> <span className={`font-semibold ${directionColor(r.derived?.direction ?? null)}`}>{r.derived?.direction ?? '–'}</span></div>
                        <div><span className="text-muted-foreground">Residual Qty:</span> <span className="font-medium">{fmtNum(r.derived?.residualQty ?? null)}</span></div>
                        <div><span className="text-muted-foreground">Residual Ratio:</span> <span className="font-medium">{fmtPctAbs(r.derived?.residualRatio ?? null)}</span></div>
                        <div><span className="text-muted-foreground">Avg Price:</span> <span className="font-medium">{fmtIDR(r.derived?.avgPrice ?? null)}</span></div>
                        <div><span className="text-muted-foreground">Tolerance:</span> <span className="font-medium">{r.derived?.tolerancePct != null ? fmtPctAbs(r.derived.tolerancePct) : 'Tidak disetel'}</span></div>
                        <div><span className="text-muted-foreground">Abs Nominal:</span> <span className="font-medium">{fmtIDR(r.derived?.absNominalDeviasi ?? null)}</span></div>
                        <div className="col-span-2"><span className="text-muted-foreground">Source File:</span> <span className="font-medium">{r.source?.fileName ?? '–'}</span></div>
                      </div>
                    );
                  })()}
                </div>
              )}
            </>
          )}
        </div>
      </SheetContent>
    </Sheet>
  );
}

// ============================================================
//  VirtualizedDrawerTable — virtualized table with sticky header.
//  FIX M2: Uses raw <table> element (bypasses shadcn <Table> wrapper
//          which breaks position:sticky via overflow-x-auto div).
//  FIX M8: Enables measureElement for dynamic row heights (handles
//          2-line outlet name+code cells correctly).
// ============================================================
function VirtualizedDrawerTable({ records }: { records: DrilldownRecord[] }) {
  const parentRef = useRef<HTMLDivElement>(null);
  const rowVirtualizer = useVirtualizer({
    count: records.length,
    getScrollElement: () => parentRef.current,
    estimateSize: () => 40,
    overscan: 8,
    // FIX M8: measure actual row height on scroll — handles multi-line cells.
    measureElement: (element) => element.getBoundingClientRect().height,
  });

  const items = rowVirtualizer.getVirtualItems();
  const totalHeight = rowVirtualizer.getTotalSize();

  return (
    <div ref={parentRef} className="overflow-auto overscroll-contain border rounded-md" style={{ maxHeight: '400px' }}>
      {/* FIX M2: Raw <table> — no wrapper div that breaks sticky header. */}
      <table className="w-full text-xs">
        <thead className="sticky top-0 bg-background z-10 shadow-sm">
          <tr className="border-b">
            <th className="text-left p-2 font-medium">Outlet</th>
            <th className="text-left p-2 font-medium">Item</th>
            <th className="text-right p-2 font-medium">QTY BOM</th>
            <th className="text-right p-2 font-medium">QTY Dev</th>
            <th className="text-right p-2 font-medium">Nom Dev</th>
            <th className="text-right p-2 font-medium">Dev/BOM</th>
            <th className="text-center p-2 font-medium">Dir</th>
          </tr>
        </thead>
        <tbody>
          {items.length > 0 && (
            <tr style={{ height: `${items[0].start}px` }} />
          )}
          {items.map((virtualRow) => {
            const r = records[virtualRow.index];
            return (
              <tr key={r.id} ref={rowVirtualizer.measureElement} data-index={virtualRow.index}
                  className="border-b hover:bg-muted/40">
                <td className="p-2">
                  <div className="font-medium">{r.outlet?.name ?? '–'}</div>
                  <div className="text-[11px] text-muted-foreground">{r.outlet?.code ?? '–'}</div>
                </td>
                <td className="p-2 font-medium">{r.item?.name ?? '–'}</td>
                {/* P23 B10: QTY BOM = non-negative volume → neutral; QTY Dev / Nom Dev =
                    signed → minus-red only (PDF negColor). */}
                <td className={`p-2 text-right ${numberColorNeg(r.qty?.bom ?? null)}`}>{fmtNum(r.qty?.bom ?? null)}</td>
                <td className={`p-2 text-right ${numberColorNeg(r.qty?.deviasi ?? null)}`}>{fmtNum(r.qty?.deviasi ?? null)}</td>
                <td className={`p-2 text-right font-semibold ${numberColorNeg(r.nominal?.deviasi ?? null)}`}>{fmtIDR(r.nominal?.deviasi ?? null)}</td>
                <td className="p-2 text-right">{fmtPctAbs(r.derived?.pctQtyDeviasiToBom ?? null)}</td>
                <td className={`p-2 text-center font-semibold ${directionColor(r.derived?.direction ?? null)}`}>{r.derived?.direction?.[0] ?? '–'}</td>
              </tr>
            );
          })}
          {items.length > 0 && (
            <tr style={{ height: `${totalHeight - items[items.length - 1].end}px` }} />
          )}
        </tbody>
      </table>
    </div>
  );
}
