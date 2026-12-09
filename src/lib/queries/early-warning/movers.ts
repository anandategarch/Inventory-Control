// ============================================================
//  EW-1 Movers / Delta Ranking (pure — no DB)
//  --------------------------------------------------------
//  "outlet yang peringkatnya memburuk paling cepat minggu-ke-
//  minggu, terpisah dari yang memang sudah buruk lama (beda
//  tindakan: intervensi darurat vs program perbaikan)."
//
//  Ranking basis: |Σ nominalDeviasi| per outlet per month (the
//  same severity order OutletHealthRanking sorts by — rank 1 =
//  TERBURUK). Ranks are computed over the SCOPED outlet set for
//  every month of the window, so a filtered view (area/kelompok/
//  pic) ranks within its own scope — same convention as
//  peer-track-record's kelompok-scoped bands.
//
//  Classification:
//    MOVER  — deltaRank = prevRank − currentRank ≥ 3 (jumped ≥3
//             positions toward rank 1 in the last month) →
//             intervensi darurat.
//    KRONIS — tracked ≥3 months AND avgRank within the worst
//             quartile of the scoped set → program perbaikan
//             (jangka panjang, bukan darurat).
//  An outlet can be both (kronis DAN sedang memburuk lagi) —
//  both flags surface independently.
// ============================================================
import type { PeerBandScan, PeerBandScanRow } from '../outlets/peer-band-scan';
import type { OutletInfoMap, MonthAxisPoint } from './shared';
import { MOVER_MIN_RANK_JUMP, CHRONIC_MIN_MONTHS, CHRONIC_TOP_QUARTILE } from './shared';

/** One month of an outlet's rank trajectory. */
export interface MoverMonthPoint {
  monthKey: string;
  monthLabel: string;
  /** 1 = |deviasi| terbesar = TERBURUK (ties share a rank). */
  rank: number;
  /** |Σ nominalDeviasi| that month. */
  absNominal: number;
}

export interface MoverRow {
  outletCode: string;
  outletName: string;
  area: string;
  /** Rank in the LATEST month the outlet appears in. */
  currentRank: number;
  currentMonthLabel: string;
  /** Rank in the outlet's previous tracked month (null when only 1 month). */
  prevRank: number | null;
  /** prevRank − currentRank. Positive = memburuk (naik ke arah rank 1). */
  deltaRank: number | null;
  avgRank: number;
  monthsTracked: number;
  /** EW-1 MOVER — intervensi darurat. */
  isMover: boolean;
  /** EW-1 KRONIS — program perbaikan. */
  isChronic: boolean;
  series: MoverMonthPoint[];
}

export interface MoversResult {
  /** ALL scoped outlets with ≥1 tracked month, sorted movers-first
   *  (deltaRank desc), then chronic (avgRank asc), then the rest
   *  (currentRank asc). Small payload (~≤19 rows). */
  outlets: MoverRow[];
  /** Scoped outlets ranked in the LATEST window month. */
  scopeSize: number;
  moversCount: number;
  chronicCount: number;
}

/**
 * Rank the month's scoped rows by |Σ nominalDeviasi| desc with
 * SQL RANK() tie semantics (ties share a rank). Returns
 * outletCode → rank (1 = TERBURUK).
 */
function rankMonth(rows: PeerBandScanRow[]): Map<string, number> {
  const sorted = [...rows].sort(
    (a, b) => Math.abs(b.nominalDeviasi) - Math.abs(a.nominalDeviasi) || a.outletCode.localeCompare(b.outletCode),
  );
  const ranks = new Map<string, number>();
  let prevAbs: number | null = null;
  let prevRank = 0;
  sorted.forEach((r, idx) => {
    const abs = Math.abs(r.nominalDeviasi);
    const rank = prevAbs !== null && abs === prevAbs ? prevRank : idx + 1;
    ranks.set(r.outletCode, rank);
    prevAbs = abs;
    prevRank = rank;
  });
  return ranks;
}

/**
 * Compute movers + chronic classification from the shared band
 * scan (pure). `monthAxis` is the chronological window (asc) —
 * used to iterate months in order; the per-outlet series carries
 * only months the outlet actually appears in.
 */
export function computeMovers(
  scan: PeerBandScan,
  scope: Set<string>,
  outletInfo: OutletInfoMap,
  monthAxis: MonthAxisPoint[],
): MoversResult {
  // Scoped rows grouped by monthKey (asc via monthAxis order).
  const rowsByMonth = new Map<string, PeerBandScanRow[]>();
  for (const r of scan.rows) {
    if (!scope.has(r.outletCode)) continue;
    const list = rowsByMonth.get(r.monthKey);
    if (list) list.push(r);
    else rowsByMonth.set(r.monthKey, [r]);
  }

  // Per-month rank maps (chronological order).
  const rankByMonth = new Map<string, Map<string, number>>();
  for (const m of monthAxis) {
    const rows = rowsByMonth.get(m.monthKey);
    if (rows && rows.length > 0) rankByMonth.set(m.monthKey, rankMonth(rows));
  }
  const trackedMonths = monthAxis.filter((m) => rankByMonth.has(m.monthKey));
  const lastMonthKey = trackedMonths.length > 0 ? trackedMonths[trackedMonths.length - 1].monthKey : null;
  const lastRankMap = lastMonthKey ? rankByMonth.get(lastMonthKey) : null;
  const scopeSize = lastRankMap ? lastRankMap.size : 0;
  // Worst-quartile bound for the KRONIS test (≥1 so a 2-outlet scope
  // still has a quartile).
  const chronicRankBound = Math.max(1, Math.ceil(scopeSize * CHRONIC_TOP_QUARTILE));

  // Per-outlet rank series over tracked months.
  const seriesByOutlet = new Map<string, MoverMonthPoint[]>();
  for (const m of trackedMonths) {
    const ranks = rankByMonth.get(m.monthKey);
    const monthRows = rowsByMonth.get(m.monthKey);
    if (!ranks || !monthRows) continue;
    // |Σ deviasi| per code for this month (lookup for the series).
    const absByCode = new Map(monthRows.map((r) => [r.outletCode, Math.abs(r.nominalDeviasi)]));
    const label = m.monthLabel;
    for (const [code, rank] of ranks) {
      const abs = absByCode.get(code) ?? 0;
      const point: MoverMonthPoint = { monthKey: m.monthKey, monthLabel: label, rank, absNominal: abs };
      const list = seriesByOutlet.get(code);
      if (list) list.push(point);
      else seriesByOutlet.set(code, [point]);
    }
  }

  const outlets: MoverRow[] = [];
  for (const [code, series] of seriesByOutlet) {
    const info = outletInfo.get(code);
    const current = series[series.length - 1];
    const prev = series.length >= 2 ? series[series.length - 2] : null;
    const deltaRank = prev ? prev.rank - current.rank : null;
    const avgRank = series.reduce((s, p) => s + p.rank, 0) / series.length;
    const isMover = deltaRank != null && deltaRank >= MOVER_MIN_RANK_JUMP;
    const isChronic =
      series.length >= CHRONIC_MIN_MONTHS && scopeSize > 0 && avgRank <= chronicRankBound;
    outlets.push({
      outletCode: code,
      outletName: info?.name ?? code,
      area: info?.area ?? '',
      currentRank: current.rank,
      currentMonthLabel: current.monthLabel,
      prevRank: prev ? prev.rank : null,
      deltaRank,
      avgRank,
      monthsTracked: series.length,
      isMover,
      isChronic,
      series,
    });
  }

  // Sort: movers first (deltaRank desc), then chronic (avgRank asc),
  // then the rest by currentRank asc (worst first). Deterministic
  // outletCode tie-break (AUDIT-PERF-4 convention).
  outlets.sort((a, b) => {
    if (a.isMover !== b.isMover) return a.isMover ? -1 : 1;
    if (a.isMover && b.isMover) return (b.deltaRank ?? 0) - (a.deltaRank ?? 0) || a.outletCode.localeCompare(b.outletCode);
    if (a.isChronic !== b.isChronic) return a.isChronic ? -1 : 1;
    if (a.isChronic && b.isChronic) return a.avgRank - b.avgRank || a.outletCode.localeCompare(b.outletCode);
    return a.currentRank - b.currentRank || a.outletCode.localeCompare(b.outletCode);
  });

  return {
    outlets,
    scopeSize,
    moversCount: outlets.filter((o) => o.isMover).length,
    chronicCount: outlets.filter((o) => o.isChronic).length,
  };
}
