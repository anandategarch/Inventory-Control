// ============================================================
//  Identitas Resto — orchestrator (barrel)
//  --------------------------------------------------------
//  queryIdentitasResto: 5 query set-based → compute pure →
//  IdentitasRestoResult. Rantai DB:
//    Q1 windowMonths ──► [Q2 itemPeriods ∥ Q3 outletPeriods ∥
//                         Q5 networkOutlets] ──► Q4 networkItems
//                         (itemId IN top-deviasi outlet) ──► compute.
//  Tiga round-trip paralel + satu lanjutan — TANPA N+1.
//
//  Z-Score thresholds: getRuntimeThresholds() — settings runtime
//  yang SAMA dengan tab Historical (dipakai ulang, bukan salinan).
//
//  ⚠️ BUNDLE-SAFE (aturan PRICE-1): komponen klien WAJIB
//  `import type` dari barrel ini + konstanta dari './shared'
//  langsung — value-import barrel menyeret rantai server
//  (query-cache → swr → background-scheduler 'after') ke graph
//  klien dan mem-500 halaman.
// ============================================================

import { getRuntimeThresholds } from '@/lib/settings';
import type { SqlFilterOpts } from '../shared';
import { BENCHMARK_TOP_ITEMS } from './shared';
import type { IdentitasRestoResult } from './shared';
import { computeIdentitasResto } from './compute';
import { buildItemHabits } from './compute';
import {
  queryNetworkItemAggs,
  queryNetworkOutlets,
  queryOutletIdentity,
  queryOutletItemPeriods,
  queryOutletPeriods,
  queryWindowMonths,
} from './query';

export { IDENTITAS_WINDOW_MONTHS, HABITS_TABLE_LIMIT, BENCHMARK_TOP_ITEMS, IDENTITAS_BATCH_MAX_OUTLETS } from './shared';
export {
  classifyItemHabit,
  buildItemHabits,
  buildWstProfile,
  buildBenchmark,
  buildHabitAnomaly,
  buildTimeline,
  buildNarrative,
  halfRatioTrend,
  mergeSatuanSigs,
  roundTo,
} from './compute';
export {
  queryWindowMonths,
  queryOutletItemPeriods,
  queryOutletPeriods,
  queryNetworkItemAggs,
  queryNetworkOutlets,
  queryOutletIdentity,
  queryOutletIdentities,
  queryOutletItemPeriodsBatch,
  queryOutletPeriodsBatch,
  queryItemsByName,
} from './query';
export type {
  IdentitasRestoResult,
  IdentitasRestoBatchResult,
  IdentitasItemCompareResult,
  ItemHabitRow,
  WstProfile,
  WstMetricProfile,
  BenchmarkSection,
  BenchmarkItemRow,
  HabitAnomalySection,
  ZMetricRow,
  ItemZRow,
  TimelineSection,
  TimelinePoint,
  NarrativeSection,
  NarrativeSentence,
  CompareCell,
  CompareItemBlock,
  CompareBenchmarkCell,
  CompareVsNetwork,
} from './shared';
// BATCH (multi-outlet) — orchestrator + params type. Route-level
// export; komponen klien tetap `import type` dari './shared'
// (BUNDLE-SAFE PRICE-1).
export { queryIdentitasRestoBatch } from './batch';
export type { IdentitasRestoBatchParams } from './batch';
// COMPARE (bandingkan item khusus) — orchestrator + pure compute.
// Route-level export; komponen klien tetap `import type` dari
// './shared' (BUNDLE-SAFE PRICE-1).
export { queryIdentitasItemCompare, computeCompareResult } from './compare';
export type { IdentitasItemCompareParams, ComputeCompareInput } from './compare';

export interface IdentitasRestoParams {
  monthLabel: string;
  weekLabel: string;
  currentMonthKey: string;
  outletCode: string;
  filters: SqlFilterOpts;
  /** Identitas outlet hasil guard route (LOOKUP-REUSE — route
   *  sudah SELECT outlet sebelum cache; lewatkan query ulang).
   *  Opsional: pemanggil internal tanpa guard tetap dapat memakai
   *  jalur lookup otomatis. */
  outletIdentity?: {
    code: string; name: string | null; area: string | null; outletId: number;
  } | null;
}

/**
 * Sidik jari operasional satu outlet. `outletCode` wajib valid
 * (divalidasi route sebelum cache — guard AUDIT-002-EW-4);
 * lewatkan `outletIdentity` dari route supaya guard + orchestrator
 * memakai SATU lookup (P1 PERF: tanpa query identitas ganda).
 */
export async function queryIdentitasResto(params: IdentitasRestoParams): Promise<IdentitasRestoResult> {
  const { monthLabel, weekLabel, currentMonthKey, outletCode, filters, outletIdentity } = params;

  const outlet = outletIdentity ?? (await queryOutletIdentity(outletCode));
  if (!outlet) {
    // Caller (route) memvalidasi keberadaan outlet SEBELUM cache —
    // titik ini hanya jaring pengaman untuk pemanggil internal.
    throw new Error(`Outlet "${outletCode}" tidak ditemukan`);
  }

  // Thresholds runtime — sama dengan tab Historical (reuse).
  const th = await getRuntimeThresholds();
  const zThresholds = {
    HISTORICAL_MIN_WEEKS: th.HISTORICAL_MIN_WEEKS,
    HISTORICAL_ZSCORE_WARN: th.HISTORICAL_ZSCORE_WARN,
    HISTORICAL_ZSCORE_HIGH: th.HISTORICAL_ZSCORE_HIGH,
  };

  // Q1 — bulan same-week jendela (idiom monthWindowBound network).
  const windowMonths = await queryWindowMonths(currentMonthKey, weekLabel);
  const monthKeys = windowMonths.map((m) => m.monthKey);

  // Q2 ∥ Q3 ∥ Q5 — tiga agregat set-based, jalur paralel.
  const [itemPeriods, outletPeriods, networkOutlets] = await Promise.all([
    queryOutletItemPeriods(outletCode, weekLabel, monthKeys),
    queryOutletPeriods(outletCode, weekLabel, windowMonths),
    queryNetworkOutlets(filters, weekLabel, windowMonths),
  ]);

  // Q4 — populasi benchmark untuk item top-deviasi outlet (urutan
  // tabel kebiasaan — SATU sumber urutan, bukan duplikat).
  const { rows: topHabits } = buildItemHabits(itemPeriods);
  const benchmarkItemIds = [...new Set(
    topHabits.slice(0, BENCHMARK_TOP_ITEMS).map((r) => r.itemId),
  )].filter((id) => id > 0);
  const networkItems = await queryNetworkItemAggs(filters, weekLabel, monthKeys, benchmarkItemIds);

  return computeIdentitasResto({
    outlet: { code: outlet.code, name: outlet.name, area: outlet.area },
    windowMonths,
    itemPeriods,
    outletPeriods,
    networkItems,
    networkOutlets,
    currentMonthKey,
    monthLabel,
    weekLabel,
    zThresholds,
  });
}
