// ============================================================
//  EW-4 Momentum Deviasi (akselerasi W1→W2→W3)
//  --------------------------------------------------------
//  "karena week itu kumulatif, laju perubahan antar-week bisa
//  dideteksi: item yang deviasinya melaju tiap week = early
//  warning sebelum akhir bulan, bukan baru ketahuan pas W4."
//
//  WEEK = cumulative MTD snapshot (W1 = hari 1-7, W2 = 1-14,
//  W3 = 1-21, W4 = 1-25). The week-over-week INCREMENT therefore
//  isolates the period the newer week ADDS:
//    inc_k  = cum_k − cum_{k−1}   (cum_0 = 0)
//  Segment lengths differ (7/7/7/4 days — W4 adds only days
//  22-25), so increments are normalized to a DAILY pace:
//    pace_k = inc_k / (days_c(k) − days_c(k−1))
//  MOMENTUM = daily pace strictly increasing across ≥2 segments
//  ("deviasinya melaju tiap week").
//
//  Projection: jika laju harian terakhir berlanjut sampai hari-25
//    projectedTotal = cum_last + pace_last × (25 − days_c(last))
//  — an honest run-rate extrapolation, labeled as proyeksi (bukan
//  angka aktual).
//
//  One SQL scan over the CURRENT month's records (all of its
//  weeks) grouped per (week × item × outlet); item and outlet
//  trajectories are both folded from the same rows in JS.
//  Dashboard filters apply (area/kelompok/outlet/pic/itemName).
// ============================================================
import { buildSqlFilters, withStatementTimeout, type SqlFilterOpts } from '../shared';
import { parseWeekNo, WEEK_CUMULATIVE_DAYS, MONTH_TOTAL_DAYS, MOMENTUM_TOP_N } from './shared';

/** One week's cumulative |deviasi| for a trajectory (item or outlet).
 *  FIX (AUDIT-002-EW4-1): a week the KEY ITSELF did not report is
 *  "unknown" — NOT cumulative-zero. Such weeks render as null-pace
 *  points (dashes in the UI) and are excluded from the math; the
 *  next PRESENT week's increment spans back to the last present
 *  snapshot (segmentDays folds the whole span, e.g. W1→W3 = 14
 *  days), so its daily pace stays an honest average instead of an
 *  inflated 7-day figure. */
export interface MomentumWeekPoint {
  weekLabel: string;
  weekNo: number;
  /** Σ|nominalDeviasi| cumulated to this week (all outlets / items).
   *  Null when this key did not report the week. */
  cum: number | null;
  /** Increment since the previous PRESENT week (first week: the week itself). Null when unreported. */
  increment: number | null;
  /** Days the increment spans (7/7/7/4; folds multi-week gaps). Null when unreported. */
  segmentDays: number | null;
  /** increment / segmentDays — the comparable daily pace (Rp/hari). Null when unreported. */
  dailyPace: number | null;
}

interface MomentumBase {
  weeks: MomentumWeekPoint[];
  cumLast: number;
  /** Latest daily pace (Rp/hari). */
  lastDailyPace: number;
  /** lastDailyPace − previous dailyPace (null when <2 segments). */
  paceChange: number | null;
  /** Daily pace strictly increasing across ≥2 segments. */
  momentumFlag: boolean;
  /** cumLast + lastDailyPace × remaining days to day-25 (proyeksi). */
  projectedTotal: number;
}

export interface ItemMomentumRow extends MomentumBase {
  itemName: string;
  satuan: string | null;
}

export interface OutletMomentumRow extends MomentumBase {
  outletCode: string;
}

export interface MomentumResult {
  /** Week labels present in the month (asc weekNo). */
  weekLabels: string[];
  items: ItemMomentumRow[];
  outlets: OutletMomentumRow[];
  itemsEvaluated: number;
  outletsEvaluated: number;
}

// ------------------------------------------------------------
// SQL — per (weekLabel × item × outlet) Σ|nominalDeviasi| for ONE
// month (all its weeks)
// ------------------------------------------------------------

interface WeeklyDeviationRawRow {
  weekLabel: string;
  itemName: string;
  satuan: string | null;
  outletCode: string;
  absNominal: number | bigint;
}

export async function queryMonthWeeklyDeviation(
  month: string,
  filters: SqlFilterOpts,
): Promise<Array<{ weekLabel: string; weekNo: number; itemName: string; satuan: string | null; outletCode: string; absNominal: number }>> {
  const f = buildSqlFilters(filters);
  const rows = await withStatementTimeout((tx) => tx.$queryRaw<WeeklyDeviationRawRow[]>`
    SELECT
      ir."weekLabel",
      i.name as "itemName",
      MAX(ir."satuan") as "satuan",
      o.code as "outletCode",
      COALESCE(SUM(ABS(ir."nominalDeviasi")), 0) as "absNominal"
    FROM "InventoryRecord" ir
    JOIN "Item" i ON ir."itemId" = i.id
    JOIN "Outlet" o ON ir."outletId" = o.id
    WHERE ir."monthLabel" = ${month}
      ${f}
    GROUP BY ir."weekLabel", i.name, o.code
  `);
  return rows.map((r) => ({
    weekLabel: r.weekLabel,
    weekNo: parseWeekNo(r.weekLabel),
    itemName: r.itemName,
    satuan: r.satuan ?? null,
    outletCode: r.outletCode,
    absNominal: Number(r.absNominal) || 0,
  }));
}

// ------------------------------------------------------------
// Pure trajectory builder
// ------------------------------------------------------------

/** Fold rows into a per-key cumulative trajectory + pace stats.
 *  `weekly` maps weekNo → cumulative Σ|deviasi| for ONE key
 *  (one item, or one outlet).
 *  FIX (AUDIT-002-EW4-1): a weekNo missing from THIS key's map is
 *  unknown data — previously it was read as `?? 0`, which made the
 *  missing week's pace NEGATIVE (0 − prevCum) and the following
 *  week's pace ~2× INFLATED (cum − 0), silently killing the
 *  momentum flag exactly when a key had a gap week. Now: missing
 *  weeks emit null-pace points (column alignment preserved) and
 *  increments fold over the span between PRESENT snapshots. */
function buildTrajectory(
  weekly: Map<number, number>,
  weekNosAsc: number[],
  weekLabelByNo: Map<number, string>,
): MomentumBase | null {
  if (weekly.size === 0) return null;
  const weeks: MomentumWeekPoint[] = [];
  const present: MomentumWeekPoint[] = [];
  let prevCum = 0;
  let prevDays = 0;
  for (const weekNo of weekNosAsc) {
    const days = WEEK_CUMULATIVE_DAYS[weekNo];
    if (days == null) continue; // non-standard week label — skip
    const cum = weekly.get(weekNo);
    if (cum == null) {
      // Unknown week for THIS key — dash in the UI, no math impact.
      weeks.push({
        weekLabel: weekLabelByNo.get(weekNo) ?? `WEEK ${weekNo}`,
        weekNo,
        cum: null,
        increment: null,
        segmentDays: null,
        dailyPace: null,
      });
      continue;
    }
    const increment = cum - prevCum;
    const segmentDays = days - prevDays;
    const point: MomentumWeekPoint = {
      weekLabel: weekLabelByNo.get(weekNo) ?? `WEEK ${weekNo}`,
      weekNo,
      cum,
      increment,
      segmentDays,
      dailyPace: segmentDays > 0 ? increment / segmentDays : 0,
    };
    weeks.push(point);
    present.push(point);
    prevCum = cum;
    prevDays = days;
  }
  if (present.length === 0) return null;
  const cumLast = present[present.length - 1].cum as number;
  const lastDailyPace = present[present.length - 1].dailyPace as number;
  const prevPace = present.length >= 2 ? (present[present.length - 2].dailyPace as number) : null;
  const paceChange = prevPace != null ? lastDailyPace - prevPace : null;
  // MOMENTUM: strictly increasing daily pace across ALL PRESENT
  // segments (≥2), with the latest pace positive — "melaju tiap week".
  // Unknown (null) weeks can assert no comparison — they neither
  // break nor confirm the streak.
  let momentumFlag = present.length >= 2 && lastDailyPace > 0;
  for (let i = 1; i < present.length && momentumFlag; i++) {
    if (!((present[i].dailyPace as number) > (present[i - 1].dailyPace as number))) momentumFlag = false;
  }
  const lastDays = WEEK_CUMULATIVE_DAYS[present[present.length - 1].weekNo] ?? MONTH_TOTAL_DAYS;
  const remainingDays = Math.max(0, MONTH_TOTAL_DAYS - lastDays);
  return {
    weeks,
    cumLast,
    lastDailyPace,
    paceChange,
    momentumFlag,
    projectedTotal: cumLast + lastDailyPace * remainingDays,
  };
}

export function computeMomentum(
  rows: Array<{ weekLabel: string; weekNo: number; itemName: string; satuan: string | null; outletCode: string; absNominal: number }>,
): MomentumResult {
  // Week axis (asc, unique) over the rows actually present —
  // restricted to weekNos the WEEK model defines (W1..W4, 25-day
  // months). FIX (AUDIT-002-EW4-3): a stray WEEK 5+ row previously
  // entered the axis but not the per-key rows (days==null → skip),
  // leaving header columns the rows never filled (misalignment).
  const weekNosSet = new Set<number>();
  const weekLabelByNo = new Map<number, string>();
  for (const r of rows) {
    if (r.weekNo > 0 && WEEK_CUMULATIVE_DAYS[r.weekNo] != null) {
      weekNosSet.add(r.weekNo);
      if (!weekLabelByNo.has(r.weekNo)) weekLabelByNo.set(r.weekNo, r.weekLabel);
    }
  }
  const weekNosAsc = [...weekNosSet].sort((a, b) => a - b);
  const weekLabels = weekNosAsc.map((w) => weekLabelByNo.get(w) ?? `WEEK ${w}`);

  // Item trajectories: per item → weekNo → Σ absNominal (across outlets).
  const itemTraj = new Map<string, Map<number, number>>();
  const outletTraj = new Map<string, Map<number, number>>();
  const satuanByItem = new Map<string, string | null>();
  for (const r of rows) {
    if (r.weekNo <= 0) continue;
    let im = itemTraj.get(r.itemName);
    if (!im) {
      im = new Map();
      itemTraj.set(r.itemName, im);
    }
    im.set(r.weekNo, (im.get(r.weekNo) ?? 0) + r.absNominal);
    let om = outletTraj.get(r.outletCode);
    if (!om) {
      om = new Map();
      outletTraj.set(r.outletCode, om);
    }
    om.set(r.weekNo, (om.get(r.weekNo) ?? 0) + r.absNominal);
    if (r.satuan && !satuanByItem.has(r.itemName)) satuanByItem.set(r.itemName, r.satuan);
  }

  const items: ItemMomentumRow[] = [];
  for (const [itemName, weekly] of itemTraj) {
    const base = buildTrajectory(weekly, weekNosAsc, weekLabelByNo);
    if (!base) continue;
    items.push({ itemName, satuan: satuanByItem.get(itemName) ?? null, ...base });
  }
  const outlets: OutletMomentumRow[] = [];
  for (const [outletCode, weekly] of outletTraj) {
    const base = buildTrajectory(weekly, weekNosAsc, weekLabelByNo);
    if (!base) continue;
    outlets.push({ outletCode, ...base });
  }

  // Flagged first (biggest pace change desc — the fastest
  // accelerations lead), deterministic name tie-breaks.
  const flaggedItems = items
    .filter((i) => i.momentumFlag)
    .sort((a, b) => (b.paceChange ?? 0) - (a.paceChange ?? 0) || a.itemName.localeCompare(b.itemName))
    .slice(0, MOMENTUM_TOP_N);
  const flaggedOutlets = outlets
    .filter((o) => o.momentumFlag)
    .sort((a, b) => (b.paceChange ?? 0) - (a.paceChange ?? 0) || a.outletCode.localeCompare(b.outletCode))
    .slice(0, MOMENTUM_TOP_N);

  return {
    weekLabels,
    items: flaggedItems,
    outlets: flaggedOutlets,
    itemsEvaluated: items.length,
    outletsEvaluated: outlets.length,
  };
}
