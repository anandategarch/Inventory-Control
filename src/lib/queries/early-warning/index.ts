// ============================================================
//  Early Warning — orchestrator (EW-1..EW-4)
//  --------------------------------------------------------
//  queryEarlyWarning assembles the four lenses over ONE shared
//  same-week-across-months window:
//
//    • the shared q-peer-band-scan (cached, outlet-independent —
//      movers + twins + outlet elasticity fold it in JS), plus
//      the 19-row Outlet master for area/name;
//    • one SQL scan of the current month's per-week records
//      (momentum);
//    • one SQL scan of per-(item × outlet × month) points
//      (item elasticity, fixed effects).
//
//  All three heavy reads run in ONE Promise.all — the scan is
//  cached (q-peer-band-scan), the two SQL queries are bounded by
//  the same window/period every sibling query uses, and each is
//  wrapped in withStatementTimeout.
// ============================================================
import { db } from '@/lib/db';
import type { SqlFilterOpts } from '../shared';
import { getPeerBandScan, type PeerBandScan } from '../outlets/peer-band-scan';
import { buildOutletScope, type MonthAxisPoint, type OutletInfoMap } from './shared';
import { computeMovers, type MoversResult } from './movers';
import { computeTwins, type TwinsResult } from './twins';
import {
  computeOutletElasticity,
  computeItemElasticity,
  queryItemElasticityPoints,
  type OutletElasticityResult,
  type ItemElasticityResult,
} from './elasticity';
import { computeMomentum, queryMonthWeeklyDeviation, type MomentumResult } from './momentum';

export {
  // constants (re-exported for the barrel)
  EARLY_WARNING_WINDOW_MONTHS,
  MOVER_MIN_RANK_JUMP,
  CHRONIC_MIN_MONTHS,
  CHRONIC_TOP_QUARTILE,
  TWINS_TOP_N,
  TWIN_ALERT_MIN_RP,
  ELASTICITY_MIN_POINTS,
  ELASTICITY_SUPERLINEAR_SLOPE,
  ELASTICITY_MIN_R,
  ELASTICITY_ITEMS_TOP_N,
  MOMENTUM_TOP_N,
} from './shared';
export { computeMovers } from './movers';
export { computeTwins } from './twins';
export {
  computeOutletElasticity,
  computeItemElasticity,
  queryItemElasticityPoints,
  fitLogLog,
} from './elasticity';
export { computeMomentum, queryMonthWeeklyDeviation } from './momentum';
export type { MoverRow, MoverMonthPoint, MoversResult } from './movers';
export type { TwinRow, TwinMonthPoint, TwinsResult } from './twins';
export type {
  OutletElasticityRow,
  OutletElasticityResult,
  ItemElasticityRow,
  ItemElasticityResult,
} from './elasticity';
export type {
  ItemMomentumRow,
  OutletMomentumRow,
  MomentumResult,
  MomentumWeekPoint,
} from './momentum';
export type { MonthAxisPoint, OutletInfo, OutletInfoMap } from './shared';

export interface EarlyWarningResult {
  windowMonths: number;
  /** The chronological same-week month window (asc). */
  monthsWindow: MonthAxisPoint[];
  movers: MoversResult;
  twins: TwinsResult;
  elasticity: {
    outlets: OutletElasticityResult;
    items: ItemElasticityResult;
  };
  momentum: MomentumResult;
}

export async function queryEarlyWarning(opts: {
  month: string;
  week: string;
  currentMonthKey: string | null;
  filters: SqlFilterOpts;
}): Promise<EarlyWarningResult> {
  const { month, week, currentMonthKey, filters } = opts;

  const [scan, outletRows, momentumRows, elasticityPointRows] = await Promise.all([
    getPeerBandScan(week, currentMonthKey),
    db.outlet.findMany({ select: { code: true, name: true, area: true }, orderBy: { code: 'asc' } }),
    queryMonthWeeklyDeviation(month, filters),
    queryItemElasticityPoints(week, currentMonthKey, filters),
  ]);

  const outletInfo: OutletInfoMap = new Map(
    outletRows.map((o) => [o.code, { code: o.code, name: o.name, area: o.area }]),
  );

  // Month axis from the scan rows (asc, unique).
  const monthsWindow: MonthAxisPoint[] = buildMonthsAxis(scan);

  const scope = buildOutletScope(outletInfo, filters);

  const movers = computeMovers(scan, scope, outletInfo, monthsWindow);
  const twins = computeTwins(scan, scope, outletInfo);
  const outlets = computeOutletElasticity(scan, scope, outletInfo);
  const items = computeItemElasticity(elasticityPointRows);
  const momentum = computeMomentum(momentumRows);

  return {
    windowMonths: monthsWindow.length,
    monthsWindow,
    movers,
    twins,
    elasticity: { outlets, items },
    momentum,
  };
}

/** Unique scan months (asc by monthKey) with their labels. */
function buildMonthsAxis(scan: PeerBandScan): MonthAxisPoint[] {
  const seen = new Map<string, string>();
  for (const r of scan.rows) {
    if (!seen.has(r.monthKey)) seen.set(r.monthKey, r.monthLabel);
  }
  return [...seen.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([monthKey, monthLabel]) => ({ monthKey, monthLabel }));
}
