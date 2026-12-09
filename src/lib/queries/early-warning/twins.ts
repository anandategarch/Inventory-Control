// ============================================================
//  EW-2 Twin Resto (pure — no DB)
//  --------------------------------------------------------
//  "tiap resto punya 'twin' tetap (penjualan terdekat se-area),
//  dan gap deviasinya dilacak bulan-demi-bulan. Resto yang
//  melebar dari twinnya = sinyal lebih tajam daripada ranking
//  statis."
//
//  Twin selection (TETAP — fixed over the window): the same-area
//  outlet whose MEDIAN sales over the window is closest to the
//  outlet's own median sales. Median (not latest) makes the twin
//  stable against one odd month; it is recomputed only when the
//  window itself changes (new month ingested) — within a window
//  the pair is fixed, so the tracked gap is comparable
//  month-over-month.
//
//  Tracked quantity per month (both present):
//    gap = |deviasi outlet| − |deviasi twin|   (Rp, signed)
//  Positive = the outlet is MORE deviant than its natural sales
//  benchmark. "Melebar" = current > previous. Alert additionally
//  requires current ≥ TWIN_ALERT_MIN_RP so tiny numbers don't
//  cry wolf.
//
//  Twin candidates are scoped by the dashboard filters the same
//  way movers are (area/kelompok/outlet/pic) — a filtered view
//  pairs within its own scope.
// ============================================================
import type { PeerBandScan, PeerBandScanRow } from '../outlets/peer-band-scan';
import { medianOf } from '../outlets/peer-band-scan';
import type { OutletInfoMap } from './shared';
import { TWINS_TOP_N, TWIN_ALERT_MIN_RP } from './shared';

/** One month of the outlet-vs-twin gap series. */
export interface TwinMonthPoint {
  monthKey: string;
  monthLabel: string;
  /** |Σ nominalDeviasi| of the outlet that month. */
  outletAbs: number;
  /** |Σ nominalDeviasi| of the twin that month. */
  twinAbs: number;
  /** outletAbs − twinAbs. Positive = outlet lebih menyimpang. */
  gap: number;
}

export interface TwinRow {
  outletCode: string;
  outletName: string;
  area: string;
  twinCode: string;
  twinName: string;
  /** Median sales over the window (the matching key). */
  salesMedian: number;
  twinSalesMedian: number;
  /** |median diff| / outlet median — 0..∞ (can exceed 1 when the twin is
   *  much smaller; the UI renders it as e.g. "103%" — AUDIT-002 doc fix,
   *  the old "0..1" comment was wrong). Null when median 0. */
  salesGapPct: number | null;
  series: TwinMonthPoint[];
  /** Latest month's gap (Rp). */
  currentGap: number;
  currentMonthLabel: string;
  /** Previous month's gap (null when only 1 month). */
  prevGap: number | null;
  /** currentGap > prevGap — the gap is widening. */
  widening: boolean;
  /** widening && currentGap ≥ TWIN_ALERT_MIN_RP. */
  alert: boolean;
}

export interface TwinsResult {
  /** Top pairs by currentGap desc (TWINS_TOP_N). */
  pairs: TwinRow[];
  pairsEvaluated: number;
  alertCount: number;
}

export function computeTwins(
  scan: PeerBandScan,
  scope: Set<string>,
  outletInfo: OutletInfoMap,
): TwinsResult {
  // Scoped rows grouped per outlet (chronological by monthKey).
  const rowsByOutlet = new Map<string, PeerBandScanRow[]>();
  for (const r of scan.rows) {
    if (!scope.has(r.outletCode)) continue;
    const list = rowsByOutlet.get(r.outletCode);
    if (list) list.push(r);
    else rowsByOutlet.set(r.outletCode, [r]);
  }
  for (const list of rowsByOutlet.values()) {
    list.sort((a, b) => a.monthKey.localeCompare(b.monthKey));
  }

  // Median sales per scoped outlet (the twin matching key).
  // (AUDIT-002-DEADCODE: the unused rowsByMonth map that used to sit
  // here was removed — the gap series actually reads rowsByOutlet +
  // twinByMonthKey below.)
  const salesMedianByOutlet = new Map<string, number>();
  for (const [code, rows] of rowsByOutlet) {
    salesMedianByOutlet.set(code, medianOf(rows.map((r) => r.sales)));
  }

  const pairs: TwinRow[] = [];
  for (const [code, rows] of rowsByOutlet) {
    const info = outletInfo.get(code);
    const salesMedian = salesMedianByOutlet.get(code) ?? 0;
    // Twin matching needs positive sales on BOTH sides — an outlet
    // with no sales data cannot be matched by "penjualan terdekat".
    if (!(salesMedian > 0)) continue;

    // Fixed twin: same area, in scope, positive median sales, closest
    // median sales. Ties break on outletCode (deterministic).
    let twinCode: string | null = null;
    let twinDiff = Infinity;
    for (const [cand, candMedian] of salesMedianByOutlet) {
      if (cand === code) continue;
      const candInfo = outletInfo.get(cand);
      if (!candInfo || candInfo.area !== (info?.area ?? '')) continue;
      if (!(candMedian > 0)) continue;
      const diff = Math.abs(salesMedian - candMedian);
      if (diff < twinDiff || (diff === twinDiff && twinCode !== null && cand < twinCode)) {
        twinDiff = diff;
        twinCode = cand;
      }
    }
    if (twinCode === null) continue; // solo outlet in its area — no twin
    const twinInfo = outletInfo.get(twinCode);
    if (!twinInfo) continue;
    const twinMedian = salesMedianByOutlet.get(twinCode) ?? 0;

    // Gap series over months where BOTH have rows.
    const twinRows = rowsByOutlet.get(twinCode) ?? [];
    const twinByMonthKey = new Map(twinRows.map((r) => [r.monthKey, r]));
    const series: TwinMonthPoint[] = [];
    for (const r of rows) {
      const t = twinByMonthKey.get(r.monthKey);
      if (!t) continue;
      const outletAbs = Math.abs(r.nominalDeviasi);
      const twinAbs = Math.abs(t.nominalDeviasi);
      series.push({
        monthKey: r.monthKey,
        monthLabel: r.monthLabel,
        outletAbs,
        twinAbs,
        gap: outletAbs - twinAbs,
      });
    }
    if (series.length === 0) continue;

    const current = series[series.length - 1];
    const prev = series.length >= 2 ? series[series.length - 2] : null;
    const currentGap = current.gap;
    const prevGap = prev ? prev.gap : null;
    const widening = prevGap != null && currentGap > prevGap;
    const alert = widening && currentGap >= TWIN_ALERT_MIN_RP;

    pairs.push({
      outletCode: code,
      outletName: info?.name ?? code,
      area: info?.area ?? '',
      twinCode,
      twinName: twinInfo.name,
      salesMedian,
      twinSalesMedian: twinMedian,
      salesGapPct: salesMedian > 0 ? twinDiff / salesMedian : null,
      series,
      currentGap,
      currentMonthLabel: current.monthLabel,
      prevGap,
      widening,
      alert,
    });
  }

  // Early-warning ordering (FIX AUDIT-002-EW2-2): ALERTING pairs are
  // pinned first — previously the sort was pure currentGap-desc, so
  // an alerting pair (widening + ≥ Rp 5jt) could fall outside the
  // TWINS_TOP_N slice while the header still counted it, showing
  // "N melebar signifikan" with no alerting row rendered. Alerts first,
  // then biggest current gap desc (the outlet drifting furthest ABOVE
  // its twin leads; negative gaps = the outlet is BETTER than its
  // twin — still informative, but the list prioritizes widening
  // positives). Deterministic outletCode tie-breaks throughout.
  pairs.sort(
    (a, b) =>
      Number(b.alert) - Number(a.alert) ||
      b.currentGap - a.currentGap ||
      a.outletCode.localeCompare(b.outletCode),
  );
  // alertCount mirrors the SLICED list — the header count and the
  // rendered rows can no longer disagree.
  const sliced = pairs.slice(0, TWINS_TOP_N);
  return {
    pairs: sliced,
    pairsEvaluated: pairs.length,
    alertCount: sliced.filter((p) => p.alert).length,
  };
}
