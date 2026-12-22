// ============================================================
//  run-queries — Stage 3 of /api/analysis GET pipeline
//  --------------------------------------------------------
//  Extracted from the original 910-line god function (route.ts:417-547).
//
//  Responsibilities:
//    1. Fire the early-start promises (sqlFlags, healthRanking, variance,
//       growthDrivers) — post-process (stage 4) awaits the SAME promise
//       objects instead of re-running queries
//    2. Run ALL independent aggregate queries through a bounded pool
//    3. Map raw SQL rows into response-ready shapes
//
//  PERF (H-8 QUICK WIN 2 — full parallel): the old 4 SERIAL batches
//  were a workaround for Supabase free plan PgBouncer's ~10 practical
//  connection cap (DEEP-AUDIT-SERIAL). That constraint no longer applies:
//  src/lib/db.ts FORCES connection_limit=30 + pool_timeout=60 on the
//  Supabase transaction pooler (which allows ~200 concurrent).
//
//  FIX (P0 BACKEND LOAD — bounded concurrency): the previous shape fired
//  ALL ~19 statements in ONE Promise.all at t=0. That is fine for a
//  single request, but during period switching the OLD requests (before
//  this PR: never cancelled client-side) kept running while the new ones
//  started — 2-3 requests × ~19 statements = 40-60 in-flight statements
//  saturating the 30-connection pool → P2024/P2028 → "Server database
//  sedang sibuk". The wave now runs through mapWithConcurrency
//  (src/lib/queries/pool.ts, default limit 8, env ANALYSIS_QUERY_POOL_LIMIT):
//  peak statements per request ≤8, light queries stay parallel, and the
//  wall-clock is bounded by the slowest chain rather than the sum.
//  PER-INSTANCE caveat: the limit applies per serverless instance —
//  see pool.ts header for the cross-instance levers that remain in place
//  (in-flight dedup per cache key, AggregationCache hits, client-side
//  critical-path gate + cancellation).
// ============================================================
import { db } from '@/lib/db';
import { logger } from '@/lib/logger';
import {
  queryTrendAgg,
  queryExecSummary,
  queryDashboardKpis,
  kpisToBreakdown,
  kpisToLvs,
  kpisToCostImpact,
  queryTopItemsByNominal,
  queryTopItemsByDevBom,
  queryTopItemsByAllCategories,
  queryTopItemsByDeviasiRank,
  queryDeviationBreakdownDrivers,
  queryAreaAnalysis,
  queryItemConsistency,
  queryOutletHealthRanking,
  queryVarianceAnalysis,
  queryParetoByDevBom,
} from '@/lib/queries';
import { queryGrowthDrivers, queryTopGrowth } from '@/lib/queries/growth-drivers';
import { evaluateRulesSql, evaluateHistoricalRulesSql, evaluateWasteRulesSql, type SqlRuleFlag } from '@/lib/queries/rule-evaluation';
import { cachedSharedQuery } from '@/lib/queries/query-cache';
import { mapWithConcurrency, ANALYSIS_QUERY_POOL_LIMIT } from '@/lib/queries/pool';
import { DASHBOARD_LOOKBACK_MONTHS } from '@/lib/queries/window-config';
import { buildExecSummaryFromSql } from './exec-summary';
import type { FetchedRecords, FilterOpts } from './fetch-records';
import type { ResolvedParams } from './validate-and-resolve';

// Early-fired promise bundle — kept as a property on the result so post-process
// can `await` them just before consuming (PERF-FASE2-BE03 optimization).
// FIX (P0 BACKEND LOAD): the promises are now CREATED inside the bounded pool
// and re-exposed here as already-settled Promises — post-process still awaits
// the same values with zero re-run (pool completes before this function
// returns; cachedSharedQuery dedup would cover any later re-await anyway).
export interface EarlyPromises {
  sqlFlagsPromise: Promise<SqlRuleFlag[]>;
  // PERF (TAHAP-2 / P2-7): the 3 zScore rules now run as ONE SQL query with an
  // inline historical-baseline CTE (replaces the 35K-row currSlim fetch + JS
  // loop). Fired early like sqlFlags so post-process awaits the same promise.
  histFlagsSqlPromise: Promise<SqlRuleFlag[]>;
  // DEEP-WASTE-1: the WASTE_SPIKE_2SIGMA pass — same SQL push-down shape as
  // the zScore rules (waste-ratio baseline). Fired early + cached under
  // 'q-waste-rules' so the export pipeline shares the row.
  wasteFlagsSqlPromise: Promise<SqlRuleFlag[]>;
  healthRankingSqlPromise: ReturnType<typeof queryOutletHealthRanking>;
  varianceAnalysisPromise: ReturnType<typeof queryVarianceAnalysis>;
  growthDriversPromise: ReturnType<typeof queryGrowthDrivers>;
}

// Stage-3 output — everything needed by post-process + assemble-response.
export interface QueryResults {
  earlyPromises: EarlyPromises;
  execSummary: ReturnType<typeof buildExecSummaryFromSql>;
  topNominal: Awaited<ReturnType<typeof queryTopItemsByNominal>>;
  topDevBom: Awaited<ReturnType<typeof queryTopItemsByDevBom>>;
  topWaste: Array<{ itemName: string; outletCode: string; qtyWaste: unknown; nominalWaste: unknown }>;
  topSusut: Array<{ itemName: string; outletCode: string; qtySusut: unknown; nominalSusut: unknown }>;
  topTrial: Array<{ itemName: string; outletCode: string; qtyTrial: unknown; nominalTrial: unknown }>;
  topLossSurplus: Array<{ itemName: string; outletCode: string; qtyLossSurplus: unknown; nominalLossSurplus: unknown; direction: unknown }>;
  areaAnalysisRaw: Awaited<ReturnType<typeof queryAreaAnalysis>>;
  // H-11 (#4a): topOutletsRaw / topOutletsSalesRaw REMOVED — the Dashboard's
  // TopOutlets card was deleted (duplicate of the Pareto tab's byOutlet
  // quadrant card) and topOutletsBySales had no renderer at all, so both
  // per-outlet scans (2× per analysis run) were dead compute.
  // H-10: standalone KPI queries removed — shapes now derive from the
  // kpisTo* mappers (field-for-field identical to the old standalone queries).
  breakdown: ReturnType<typeof kpisToBreakdown>;
  paretoDevBom: Awaited<ReturnType<typeof queryParetoByDevBom>>;
  lvs: ReturnType<typeof kpisToLvs>;
  trendAggRows: Awaited<ReturnType<typeof queryTrendAgg>>;
  costImpactSql: ReturnType<typeof kpisToCostImpact>;
  consistencyItems: Awaited<ReturnType<typeof queryItemConsistency>>;
  // dqIssuesRaw: result of db.dQIssue.groupBy with { by: ['severity'], _count: { _all: true } }
  // — narrowed type so post-process can safely access d._count._all.
  dqIssuesRaw: Array<{ severity: string; _count: { _all: number } }>;
  topDeviasiRank: Awaited<ReturnType<typeof queryTopItemsByDeviasiRank>>;
  deviationDriverRows: Awaited<ReturnType<typeof queryDeviationBreakdownDrivers>>;
  healthRankingRows: Awaited<ReturnType<typeof queryOutletHealthRanking>>;
  varianceAnalysis: Awaited<ReturnType<typeof queryVarianceAnalysis>>;
  growthDrivers: Awaited<ReturnType<typeof queryGrowthDrivers>>;
  // Task H-2c (CHANGE 6): Top Growth — biggest SALES movers per resto &
  // per barang vs the compare period (same prev-period semantics as
  // growthDrivers above).
  topGrowth: Awaited<ReturnType<typeof queryTopGrowth>>;
}

/**
 * PERF-FILTER3 ("3 BULAN", 22 Okt 2026): monthLabels for the trend window —
 * the DASHBOARD_LOOKBACK_MONTHS most recent distinct monthKeys that are ≤ the
 * SELECTED filter month's monthKey, mapped back to their DB monthLabels.
 * Returns null when the selected month is unknown (no SourceFile row) — the
 * trend query then falls back to its legacy UNBOUNDED scan (the 404 guard
 * will fail that request anyway, so the fallback is unreachable in practice).
 * PURE (derived from FetchedRecords' preloaded metadata) — exported for tests.
 */
export function lookbackMonthLabels(
  records: Pick<FetchedRecords, 'allPeriods' | 'monthKeyByLabel' | 'monthLabelByKey'>,
  month: string,
): string[] | null {
  const monthKey = records.monthKeyByLabel.get(month);
  if (!monthKey) return null;
  const keys = [...new Set(records.allPeriods.map((p) => p.monthKey))]
    .filter((k) => k <= monthKey)
    .sort();
  return keys
    .slice(-DASHBOARD_LOOKBACK_MONTHS)
    .map((k) => records.monthLabelByKey.get(k))
    .filter((l): l is string => Boolean(l));
}

/**
 * Stage 3 — run all SQL aggregate queries through a bounded pool + map rows.
 *
 * FIX (P0 BACKEND LOAD): the single ~19-statement Promise.all is now a
 * mapWithConcurrency wave (limit ANALYSIS_QUERY_POOL_LIMIT, default 8).
 * Semantics preserved:
 *   - ALL queries still run exactly once, results identical (order-stable).
 *   - Independent light queries remain parallel (limit ≫ 1).
 *   - Failure semantics unchanged from Promise.all: first error rejects the
 *     wave (safeParetoDevBom keeps its non-blocking .catch — the ONLY query
 *     designed to degrade).
 */
export async function runQueries(params: ResolvedParams, records: FetchedRecords): Promise<QueryResults> {
  const { week, month, prevWeek, prevMonth } = params;
  const { filterOpts, thresholds, historicalPeriods } = records;

  // ============================================================
  //  RULE EVALUATION + SQL AGGREGATES — cachedSharedQuery-wrapped set
  //  --------------------------------------------------------
  //  Old: 35K-record JS loop calling evaluateRules() per record
  //  New: SQL flags (16 rules) + SQL hist flags (3 zScore rules)
  //       + queryOutletHealthRanking + queryVarianceAnalysis +
  //       queryGrowthDrivers — plus the existing 15 SQL aggregates, all
  //       through the bounded pool below.
  //
  //  PERF (TAHAP-2 / P2-9): the 6 heaviest queries shared with the
  //  /api/export-report pipeline (rule flags, hist-rule flags, variance,
  //  merged KPIs, category tops, trend) are wrapped in cachedSharedQuery —
  //  a per-query AggregationCache row keyed by period+filters. Export uses
  //  the SAME queryIds, so "view dashboard → export report" skips recomputing
  //  them (~4-6s of the export cold path). TTL 30 min + mutation-triggered
  //  invalidation via invalidateAnalysisCache (see aggregation-cache.ts).
  // ============================================================

  const topNItems = thresholds.TOP_N_ITEMS || 10;

  // FIX (BUG6-1+BUG6-POOL): paretoDevBom wrapped in .catch() so a failure
  // degrades to an empty Pareto instead of failing the whole analysis.
  // (Unchanged — the only deliberately non-blocking query in the wave.)
  const safeParetoDevBom = () => queryParetoByDevBom(week, month, filterOpts, 20, 0.50).catch((e: unknown) => {
    logger.error('[analysis] queryParetoByDevBom failed (non-blocking)', { error: e instanceof Error ? e.message : String(e) });
    return { drivers: [], remainderCount: 0, remainderPct: 0, totalAbsNominal: 0, totalCount: 0, thresholdPct: 0.50 };
  });

  // ============================================================
  //  FIX (P0 BACKEND LOAD): ONE bounded pool for ALL independent queries.
  //  Tasks fire in array order as pool slots free — peak ≤ limit(8)
  //  statements per request (was ~19 at t=0). cachedSharedQuery tasks that
  //  hit their AggregationCache row settle ~instantly without SQL, so the
  //  effective SQL concurrency is even lower on warm requests.
  //  (Explicit `Promise<unknown>` element typing — the heterogeneous tuple
  //  is re-typed at the destructure below; contextual inference through a
  //  mixed array would otherwise mangle the Prisma groupBy typing.)
  // ============================================================
  const waveTasks: ReadonlyArray<() => Promise<unknown>> = [
    // --- early-fired family (post-process re-awaits via earlyPromises) ---
    () => cachedSharedQuery(
      'q-rules',
      { month, week, compareWeek: prevWeek, compareMonth: prevMonth, filters: filterOpts },
      () => evaluateRulesSql(week, month, prevWeek, prevMonth, filterOpts, thresholds),
    ),
    () => cachedSharedQuery(
      'q-hist-rules',
      // PERF-FILTER3 ("3 BULAN"): `lb` forks a fresh namespace for the capped
      // historical baseline (2 prior months) — the compute now derives from a
      // shorter historicalPeriods list, so pre-change rows (full-history
      // baseline) must never be served under the same key.
      { month, week, filters: filterOpts, extra: { lb: DASHBOARD_LOOKBACK_MONTHS } },
      () => evaluateHistoricalRulesSql(week, month, historicalPeriods, filterOpts, thresholds),
    ),
    // DEEP-WASTE-1: WASTE_SPIKE_2SIGMA — waste z-score vs own history, same
    // historicalPeriods + filterOpts as the zScore pass above. Cached under
    // its own q-* row (invalidated by every mutation via 'q-waste-rules' in
    // aggregation-cache/invalidate.ts).
    () => cachedSharedQuery(
      'q-waste-rules',
      // PERF-FILTER3 ("3 BULAN"): same `lb` namespace fork as q-hist-rules.
      { month, week, filters: filterOpts, extra: { lb: DASHBOARD_LOOKBACK_MONTHS } },
      () => evaluateWasteRulesSql(week, month, historicalPeriods, filterOpts, thresholds),
    ),
    // --- merged KPI scan (curr) + standalone prev exec summary ---
    // PERF (PAKET B / F2 — scan merge, kept): the current exec summary,
    // deviation breakdown, loss-vs-surplus and cost-impact queries all
    // scanned the SAME filtered period separately (4 scans + 4 transactions).
    // queryDashboardKpis computes all of them in ONE scan; breakdown/lvs/
    // costImpact are derived from the merged KPI row below. Only the
    // PREVIOUS-period exec summary still runs standalone (different period).
    () => cachedSharedQuery(
      'q-kpis',
      { month, week, filters: filterOpts },
      () => queryDashboardKpis(week, month, filterOpts),
    ),
    // prevWeek && prevMonth narrowing — if no compare period, return null
    // so buildExecSummaryFromSql skips the prev summary entirely.
    // PERF (H-11 / #3): q-exec-summary — the prev-period scan is wrapped in
    // the shared per-query cache with the SAME queryId + key as the export
    // pipeline's prev summary, so "view dashboard → export report" no longer
    // recomputes it (~0.3-0.8s of the export cold path).
    () => (prevWeek && prevMonth
      ? cachedSharedQuery(
        'q-exec-summary',
        { month: prevMonth, week: prevWeek, filters: filterOpts },
        () => queryExecSummary(prevWeek, prevMonth, filterOpts),
      )
      : Promise.resolve(null)),
    // --- top items by nominal + devBom + merged category scan ---
    // PERF (H-11 / #3): q-top-nominal / q-top-devbom — same queryIds as the
    // export pipeline (limit in the key so a TOP_N_ITEMS change can't share
    // a stale row).
    () => cachedSharedQuery(
      'q-top-nominal',
      { month, week, filters: filterOpts, extra: { limit: topNItems } },
      () => queryTopItemsByNominal(week, month, filterOpts, topNItems),
    ),
    () => cachedSharedQuery(
      'q-top-devbom',
      { month, week, filters: filterOpts, extra: { limit: topNItems } },
      () => queryTopItemsByDevBom(week, month, filterOpts, topNItems),
    ),
    () => cachedSharedQuery(
      'q-topcat',
      { month, week, filters: filterOpts, extra: { limit: topNItems } },
      () => queryTopItemsByAllCategories(week, month, filterOpts, topNItems),
    ),
    // --- area analysis + Pareto DevBom ---
    // PERF (H-11 / #3): q-area — shared with the export pipeline's
    // areaAnalysis fetch (identical period + filters → one scan for both).
    () => cachedSharedQuery(
      'q-area',
      { month, week, filters: filterOpts },
      () => queryAreaAnalysis(week, month, filterOpts),
    ),
    safeParetoDevBom,
    // --- trend + consistency + DQ issues ---
    () => cachedSharedQuery(
      'q-trend',
      // PERF-FILTER3 ("3 BULAN"): `lb` BOTH forks the namespace away from the
      // export pipeline's full-history q-trend row (identical other key parts —
      // without `lb` a 3-month compute and an all-periods compute would poison
      // each other) AND documents the window in the key.
      { month, week, filters: filterOpts, extra: { weekLabel: week || 'ALL', lb: DASHBOARD_LOOKBACK_MONTHS } },
      () => queryTrendAgg({
        ...filterOpts,
        weekLabel: week,
        monthLabels: lookbackMonthLabels(records, month),
      }),
    ),
    () => queryItemConsistency(week, month, filterOpts),
    () => db.dQIssue.groupBy({
      by: ['severity'],
      where: { sourceFile: { monthLabel: month } },
      _count: { _all: true },
    }),
    // --- deviasi rank + deviation drivers ---
    () => queryTopItemsByDeviasiRank(week, month, filterOpts, 50),
    () => queryDeviationBreakdownDrivers(week, month, filterOpts),
    // --- health ranking / variance / growth drivers (early family) ---
    // H-10 (G1 scan-share): health ranking now goes through the shared
    // q-outlet-agg scan (superset also consumed by /api/recommendations) —
    // one cached period scan feeds both the analysis payload and the Resto
    // tab's recommendations. Threshold passed explicitly so the cache key
    // matches the one the recommendations route builds.
    () => queryOutletHealthRanking(week, month, filterOpts, thresholds.HIGH_LOSS_NOMINAL_THRESHOLD),
    () => cachedSharedQuery(
      'q-variance',
      // REFINE-2: sv forks a fresh cache namespace — the row shape gained
      // `satuan` (export tables 4.1/4.2 "Satuan" column). Bumped HERE TOO so
      // the analysis pipeline + export route share ONE cache namespace.
      // VAR10: sv 2 → 3 — top-10 + top-10 rows now (was 5+5); keep in sync
      // with record-guard.ts in /api/export-report.
      { month, week, compareWeek: prevWeek, compareMonth: prevMonth, filters: filterOpts, extra: { sv: 3 } },
      () => queryVarianceAnalysis(week, month, prevWeek, prevMonth, filterOpts),
    ),
    () => queryGrowthDrivers(week, month, prevWeek, prevMonth, filterOpts),
    // Task H-2c (CHANGE 6): Top Growth (per resto & per barang)
    () => queryTopGrowth(week, month, prevWeek, prevMonth, filterOpts),
  ];

  const wave = await mapWithConcurrency(waveTasks, ANALYSIS_QUERY_POOL_LIMIT);
  const [
    sqlFlags, histFlagsSql, wasteFlagsSql,
    kpis, prevSummary,
    topNominal, topDevBom, topCategories,
    areaAnalysisRaw, paretoDevBom,
    trendAggRows, consistencyItems, dqIssuesRaw,
    topDeviasiRank, deviationDriverRows,
    healthRankingRows, varianceAnalysis, growthDrivers,
    topGrowth,
  ] = wave as [
    SqlRuleFlag[], SqlRuleFlag[], SqlRuleFlag[],
    Awaited<ReturnType<typeof queryDashboardKpis>>,
    Awaited<ReturnType<typeof queryExecSummary>> | null,
    Awaited<ReturnType<typeof queryTopItemsByNominal>>,
    Awaited<ReturnType<typeof queryTopItemsByDevBom>>,
    Awaited<ReturnType<typeof queryTopItemsByAllCategories>>,
    Awaited<ReturnType<typeof queryAreaAnalysis>>,
    Awaited<ReturnType<typeof queryParetoByDevBom>>,
    Awaited<ReturnType<typeof queryTrendAgg>>,
    Awaited<ReturnType<typeof queryItemConsistency>>,
    Array<{ severity: string; _count: { _all: number } }>,
    Awaited<ReturnType<typeof queryTopItemsByDeviasiRank>>,
    Awaited<ReturnType<typeof queryDeviationBreakdownDrivers>>,
    Awaited<ReturnType<typeof queryOutletHealthRanking>>,
    Awaited<ReturnType<typeof queryVarianceAnalysis>>,
    Awaited<ReturnType<typeof queryGrowthDrivers>>,
    Awaited<ReturnType<typeof queryTopGrowth>>,
  ];

  const execSummary = buildExecSummaryFromSql(kpis, prevSummary, month, week, prevWeek);
  // Single-scan derivations (field-for-field identical to the standalone queries):
  const breakdown = kpisToBreakdown(kpis);
  const lvs = kpisToLvs(kpis);
  const costImpactSql = kpisToCostImpact(kpis, execSummary.sales.current);

  const topWasteRows = topCategories.waste;
  const topSusutRows = topCategories.susut;
  const topTrialRows = topCategories.trial;
  const topLossSurplusRows = topCategories.lossSurplus;

  // Map results (same as before, just from pool results)
  const topWaste = topWasteRows.map(r => ({ itemName: r.itemName, outletCode: r.outletCode, qtyWaste: r.qty, nominalWaste: r.nominal }));
  const topSusut = topSusutRows.map(r => ({ itemName: r.itemName, outletCode: r.outletCode, qtySusut: r.qty, nominalSusut: r.nominal }));
  const topTrial = topTrialRows.map(r => ({ itemName: r.itemName, outletCode: r.outletCode, qtyTrial: r.qty, nominalTrial: r.nominal }));
  const topLossSurplus = topLossSurplusRows.map(r => ({ itemName: r.itemName, outletCode: r.outletCode, qtyLossSurplus: r.qty, nominalLossSurplus: r.nominal, direction: r.direction }));

  // OPTIMIZE-ANALYSIS: deviationBreakdown response is just the SQL aggregate
  // row (waste/susut/trial/residual/total). The `explained`/`explainedPct`/
  // `netPct` enrichment used to live here but no frontend component reads those
  // fields (Charts.tsx DeviationBreakdownChart + InsightsPanel.tsx #3 only use
  // waste/susut/trial/residual/total). export-report computes its own
  // enrichment inline if needed.

  return {
    // FIX (P0 BACKEND LOAD): early-promises re-exposed as settled Promises —
    // post-process (stage 4) awaits the same VALUES, zero re-run (the pool
    // above completed; types stay Promise<T> so its await sites are unchanged).
    earlyPromises: {
      sqlFlagsPromise: Promise.resolve(sqlFlags),
      histFlagsSqlPromise: Promise.resolve(histFlagsSql),
      wasteFlagsSqlPromise: Promise.resolve(wasteFlagsSql),
      healthRankingSqlPromise: Promise.resolve(healthRankingRows),
      varianceAnalysisPromise: Promise.resolve(varianceAnalysis),
      growthDriversPromise: Promise.resolve(growthDrivers),
    },
    execSummary,
    topNominal,
    topDevBom,
    topWaste,
    topSusut,
    topTrial,
    topLossSurplus,
    areaAnalysisRaw,
    breakdown,
    paretoDevBom,
    lvs,
    trendAggRows,
    costImpactSql,
    consistencyItems,
    dqIssuesRaw,
    topDeviasiRank,
    deviationDriverRows,
    healthRankingRows,
    varianceAnalysis,
    growthDrivers,
    topGrowth,
  };
}

// Re-export FilterOpts so route.ts can still import it from this barrel if needed.
export type { FilterOpts };
