// ============================================================
//  Early Warning — shared constants, types + scope helpers
//  --------------------------------------------------------
//  EW-1..EW-4 (user request, 9 Des 2026 — "kerjakan itu semua"):
//  four supplementary national/outlet lenses on top of the SAME
//  same-week-across-months window every band-family query uses
//  (q-peer-band-scan, DASHBOARD_LOOKBACK_MONTHS):
//
//    EW-1  Movers / Delta Ranking — outlets whose deviation rank
//          deteriorates FAST month-over-month, separated from the
//          chronically bad (beda tindakan: intervensi darurat vs
//          program perbaikan).
//    EW-2  Twin Resto — every resto has a FIXED same-area twin
//          (closest sales); the deviation gap vs the twin is
//          tracked month-over-month. Resto yang melebar dari
//          twinnya = sinyal lebih tajam daripada ranking statis.
//    EW-3  Elastisitas deviasi vs penjualan — saat penjualan
//          naik 10%, deviasi bergerak berapa? Slope > 1
//          (superlinear) = portion control makin parah saat ramai.
//    EW-4  Momentum deviasi — WEEK adalah snapshot KUMULATIF
//          (W1 = hari 1-7, W2 = hari 1-14, W3 = hari 1-21,
//          W4 = hari 1-25), jadi selisih antar-week = tambahan
//          periode baru. Laju harian yang menaik tiap week =
//          early warning SEBELUM akhir bulan, bukan pas W4.
//
//  Scope note: the shared peer-band scan is deliberately
//  UNFILTERED (national, one cached row per week+monthKey).
//  Movers/twins/outlet-elasticity therefore apply the dashboard
//  filters (area/kelompok/outlet/pic) as a JS scope over the scan
//  rows — the same pattern peer-band-scan.ts's buildPeerBands
//  uses for kelompok (scan stays cacheable, per-filter shaping
//  is pure JS in microseconds). The momentum + item-elasticity
//  SQL queries instead use the standard buildSqlFilters (their
//  results are not shared across filters).
// ============================================================
import { extractKelompokFromCode } from '@/lib/kelompok-resolver';
import type { SqlFilterOpts } from '../shared';
import { PEER_BAND_SCAN_WINDOW_MONTHS } from '../outlets/peer-band-scan';

/** Months in the same-week window (matches the shared band scan — 5). */
export const EARLY_WARNING_WINDOW_MONTHS = PEER_BAND_SCAN_WINDOW_MONTHS;

// ------------------------------------------------------------
// EW-1 Movers thresholds
// ------------------------------------------------------------

/** A rank jump of ≥3 positions toward the worst in ONE month → MOVER
 *  (intervensi darurat). Rank 1 = |deviasi| terbesar = TERBURUK. */
export const MOVER_MIN_RANK_JUMP = 3;

/** Months tracked before an outlet can be called KRONIS. */
export const CHRONIC_MIN_MONTHS = 3;

/** Average rank within the worst quartile of the scoped set → KRONIS
 *  (program perbaikan). avgRank ≤ ceil(N × 0.25). */
export const CHRONIC_TOP_QUARTILE = 0.25;

// ------------------------------------------------------------
// EW-2 Twin thresholds
// ------------------------------------------------------------

/** Twin pairs returned (sorted by current gap desc). */
export const TWINS_TOP_N = 12;

/** Current gap vs twin ≥ Rp 5jt AND widening → alert (sinyal melebar).
 *  Below this a widening gap is statistical noise on small numbers. */
export const TWIN_ALERT_MIN_RP = 5_000_000;

// ------------------------------------------------------------
// EW-3 Elasticity thresholds
// ------------------------------------------------------------

/** Minimum (ln sales, ln deviasi) points before a slope is trusted. */
export const ELASTICITY_MIN_POINTS = 3;

/** Slope ≥ 1.2 → SUPERLINEAR (deviasi tumbuh > proporsional vs
 *  penjualan). 1.0 = proporsional; 1.2 leaves headroom above the
 *  pure-proportional noise band. */
export const ELASTICITY_SUPERLINEAR_SLOPE = 1.2;

/** |r| ≥ 0.5 — the log-log relationship must actually be consistent
 *  before "superlinear" is claimed (a strong slope on scattered
 *  points is not evidence). */
export const ELASTICITY_MIN_R = 0.5;

/** Flagged items returned (sorted by slope desc). */
export const ELASTICITY_ITEMS_TOP_N = 12;

// ------------------------------------------------------------
// EW-4 Momentum thresholds
// ------------------------------------------------------------

/** Flagged items/outlets returned (sorted by pace change desc). */
export const MOMENTUM_TOP_N = 12;

/**
 * Cumulative day boundaries per week number — the WEEK model's
 * documented convention (W1 = 1-7, W2 = 1-14, W3 = 1-21,
 * W4 = 1-25). Segment lengths therefore differ (7/7/7/4 days) —
 * daily pace divides each week-over-week increment by its TRUE
 * segment length so W4's 4-day increment is comparable to W1's
 * 7-day increment.
 */
export const WEEK_CUMULATIVE_DAYS: Record<number, number> = { 1: 7, 2: 14, 3: 21, 4: 25 };

/** Total days a month's data covers (W4 = day 1-25). */
export const MONTH_TOTAL_DAYS = 25;

// ------------------------------------------------------------
// Shared types
// ------------------------------------------------------------

/** One row of the shared month axis (chronological, asc). */
export interface MonthAxisPoint {
  monthKey: string;
  monthLabel: string;
}

/** Outlet master row (code/name/area — the 19-row Outlet table). */
export interface OutletInfo {
  code: string;
  name: string;
  area: string;
}

export type OutletInfoMap = Map<string, OutletInfo>;

// ------------------------------------------------------------
// Scope builder — JS twin of buildSqlFilters' outlet predicates,
// applied over the unfiltered band-scan rows (see module header).
// ------------------------------------------------------------

/**
 * Which outlets are in scope for the scan-based lenses (movers,
 * twins, outlet elasticity): area (Outlet master) + kelompok
 * (extractKelompokFromCode — same expression the SQL family uses)
 * + outletCode + picOutletCodes. An empty set (e.g. PIC
 * '__NO_MATCH__' sentinel, or a filter combination with no
 * outlet) legitimately produces empty results.
 */
export function buildOutletScope(
  outletInfo: OutletInfoMap,
  filters: SqlFilterOpts,
): Set<string> {
  const codes = new Set<string>();
  for (const [code, info] of outletInfo) {
    if (filters.area && info.area !== filters.area) continue;
    if (filters.kelompok && extractKelompokFromCode(code) !== filters.kelompok.toUpperCase()) continue;
    if (filters.outletCode && code !== filters.outletCode) continue;
    if (filters.picOutletCodes && !filters.picOutletCodes.includes(code)) continue;
    codes.add(code);
  }
  return codes;
}

/** Parse "WEEK 2" → 2 (0 when unparsable). */
export function parseWeekNo(weekLabel: string): number {
  return parseInt(weekLabel.replace(/\D/g, ''), 10) || 0;
}
