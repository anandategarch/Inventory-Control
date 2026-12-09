// ============================================================
//  EW-3 Elastisitas Deviasi vs Penjualan
//  --------------------------------------------------------
//  "saat penjualan naik 10%, deviasi bergerak berapa? Item/resto
//  yang deviasinya tumbuh superlinear terhadap penjualan =
//  masalah portion control yang makin parah saat ramai."
//
//  Estimator: OLS slope on (ln sales, ln deviasi) — the standard
//  constant-elasticity form. Slope = 1 → deviasi proporsional
//  (10% sales → 10% deviasi); slope > 1 → SUPERLINEAR (10% sales
//  → >10% deviasi — portion control degrades under volume).
//
//  TWO levels:
//   • OUTLET — points = the outlet's own (sales, |Σ deviasi|) per
//     month from the shared band scan (same-week window). Pure
//     within-outlet time series by construction.
//   • ITEM — points = per (outlet × month): the item's Σ|deviasi|
//     at that outlet vs that outlet's sales that month (SQL below).
//     Because outlets differ in size, the pooled slope would
//     conflate "ramai" with "besar" — so the ITEM fit uses the
//     within-outlet (fixed-effects) form: per outlet, demean the
//     log points by that outlet's mean, then one pooled slope over
//     the demeaned pairs. This isolates the user's question: "SAAT
//     outlet ini lebih ramai dari biasanya, apakah deviasi item ini
//     naik lebih dari proporsional?"
//
//  Flag: slope ≥ 1.2 AND |r| ≥ 0.5 AND ≥3 points (constants in
//  ./shared) — a superlinear slope on scattered points is not
//  evidence.
// ============================================================
import { buildSqlFilters, withStatementTimeout, type SqlFilterOpts } from '../shared';
import { monthWindowBound } from '../waste/shared';
import type { PeerBandScan } from '../outlets/peer-band-scan';
import type { OutletInfoMap } from './shared';
import {
  EARLY_WARNING_WINDOW_MONTHS,
  ELASTICITY_ITEMS_TOP_N,
  ELASTICITY_MIN_POINTS,
  ELASTICITY_MIN_R,
  ELASTICITY_SUPERLINEAR_SLOPE,
} from './shared';

// ------------------------------------------------------------
// Pure math
// ------------------------------------------------------------

export interface FitResult {
  /** OLS slope on (ln x, ln y) — the elasticity. */
  slope: number;
  /** Pearson r over the log points. */
  r: number;
  n: number;
}

/** OLS + Pearson on ln-transformed points (n≥2, all x>0 && y>0). */
export function fitLogLog(points: Array<{ x: number; y: number }>): FitResult | null {
  const valid = points.filter((p) => p.x > 0 && p.y > 0 && Number.isFinite(p.x) && Number.isFinite(p.y));
  if (valid.length < 2) return null;
  const n = valid.length;
  const lnx = valid.map((p) => Math.log(p.x));
  const lny = valid.map((p) => Math.log(p.y));
  const mx = lnx.reduce((s, v) => s + v, 0) / n;
  const my = lny.reduce((s, v) => s + v, 0) / n;
  let sxx = 0;
  let syy = 0;
  let sxy = 0;
  for (let i = 0; i < n; i++) {
    const dx = lnx[i] - mx;
    const dy = lny[i] - my;
    sxx += dx * dx;
    syy += dy * dy;
    sxy += dx * dy;
  }
  if (sxx <= 0 || syy <= 0) return null;
  const slope = sxy / sxx;
  const r = sxy / Math.sqrt(sxx * syy);
  return { slope, r, n };
}

function flagged(fit: FitResult | null): boolean {
  return (
    fit != null &&
    fit.n >= ELASTICITY_MIN_POINTS &&
    fit.slope >= ELASTICITY_SUPERLINEAR_SLOPE &&
    Math.abs(fit.r) >= ELASTICITY_MIN_R
  );
}

// ------------------------------------------------------------
// Outlet-level elasticity (pure — from the shared band scan)
// ------------------------------------------------------------

export interface OutletElasticityRow {
  outletCode: string;
  outletName: string;
  area: string;
  /** Log-log slope — null when <2 usable points. */
  slope: number | null;
  r: number | null;
  nPoints: number;
  /** Latest month's sales / |deviasi| (context for the slope). */
  lastSales: number;
  lastAbsNominal: number;
  /** slope ≥ 1.2 && |r| ≥ 0.5 && n ≥ 3. */
  flagged: boolean;
}

export interface OutletElasticityResult {
  /** All scoped outlets with ≥1 usable point, flagged-first (slope
   *  desc), then unflagged (slope desc). Small (~≤19 rows). */
  outlets: OutletElasticityRow[];
  flaggedCount: number;
}

export function computeOutletElasticity(
  scan: PeerBandScan,
  scope: Set<string>,
  outletInfo: OutletInfoMap,
): OutletElasticityResult {
  const rowsByOutlet = new Map<string, typeof scan.rows>();
  for (const r of scan.rows) {
    if (!scope.has(r.outletCode)) continue;
    const list = rowsByOutlet.get(r.outletCode);
    if (list) list.push(r);
    else rowsByOutlet.set(r.outletCode, [r]);
  }

  const outlets: OutletElasticityRow[] = [];
  for (const [code, rows] of rowsByOutlet) {
    const points = rows
      .filter((r) => r.sales > 0 && Math.abs(r.nominalDeviasi) > 0)
      .map((r) => ({ x: r.sales, y: Math.abs(r.nominalDeviasi) }));
    const fit = fitLogLog(points);
    // Latest month row for context (chronological by monthKey).
    const sorted = [...rows].sort((a, b) => a.monthKey.localeCompare(b.monthKey));
    const last = sorted[sorted.length - 1];
    const info = outletInfo.get(code);
    outlets.push({
      outletCode: code,
      outletName: info?.name ?? code,
      area: info?.area ?? '',
      slope: fit ? fit.slope : null,
      r: fit ? fit.r : null,
      nPoints: points.length,
      lastSales: last ? last.sales : 0,
      lastAbsNominal: last ? Math.abs(last.nominalDeviasi) : 0,
      flagged: flagged(fit),
    });
  }

  outlets.sort(
    (a, b) =>
      Number(b.flagged) - Number(a.flagged) ||
      (b.slope ?? -Infinity) - (a.slope ?? -Infinity) ||
      a.outletCode.localeCompare(b.outletCode),
  );
  return {
    outlets,
    flaggedCount: outlets.filter((o) => o.flagged).length,
  };
}

// ------------------------------------------------------------
// Item-level elasticity — SQL points + fixed-effects fit
// ------------------------------------------------------------

/** One (item × outlet × month) point row (raw SQL shape). */
interface ItemElasticityRawRow {
  itemName: string;
  satuan: string | null;
  outletCode: string;
  monthKey: string;
  dev: number | bigint;
  sales: number | bigint | null;
}

export interface ItemElasticityPointRow {
  itemName: string;
  satuan: string | null;
  outletCode: string;
  monthKey: string;
  dev: number;
  sales: number;
}

/**
 * Per (item × outlet × month) Σ|nominalDeviasi| joined with the
 * outlet's sales (MODE) for that month — same-week window, same
 * CTE shape as the shared band scan so the month axis aligns.
 * Dashboard filters apply (area/kelompok/outlet/pic/itemName).
 */
export async function queryItemElasticityPoints(
  week: string,
  currentMonthKey: string | null,
  filters: SqlFilterOpts,
): Promise<ItemElasticityPointRow[]> {
  const f = buildSqlFilters(filters);
  const rows = await withStatementTimeout((tx) => tx.$queryRaw<ItemElasticityRawRow[]>`
    WITH months AS (
      SELECT sf."monthKey"
      FROM "InventoryRecord" ir
      JOIN "SourceFile" sf ON ir."sourceFileId" = sf.id
      WHERE ir."weekLabel" = ${week}
        ${monthWindowBound(currentMonthKey)}
      GROUP BY sf."monthKey"
      ORDER BY sf."monthKey" DESC
      LIMIT ${EARLY_WARNING_WINDOW_MONTHS}
    ),
    month_labels AS (
      SELECT sf."monthKey", MIN(sf."monthLabel") as "monthLabel"
      FROM "SourceFile" sf
      WHERE sf."monthKey" IN (SELECT "monthKey" FROM months)
      GROUP BY sf."monthKey"
    ),
    sales AS (
      SELECT
        o.code as "outletCode",
        ml."monthKey",
        MAX(ops."salesMode") as sales
      FROM "OutletPeriodSales" ops
      JOIN "Outlet" o ON ops."outletId" = o.id
      JOIN month_labels ml ON ml."monthLabel" = ops."monthLabel"
      WHERE ops."weekLabel" = ${week}
      GROUP BY o.code, ml."monthKey"
    )
    SELECT
      i.name as "itemName",
      MAX(ir."satuan") as "satuan",
      o.code as "outletCode",
      sf."monthKey",
      COALESCE(SUM(ABS(ir."nominalDeviasi")), 0) as "dev",
      -- MAX() because the LEFT-JOINed sales row is not functionally
      -- dependent on the GROUP BY keys per PostgreSQL's rules (only
      -- PK-based dependency is inferred). (outletCode, monthKey) is
      -- unique in the sales CTE, so MAX = the single value.
      COALESCE(MAX(s.sales), 0) as "sales"
    FROM "InventoryRecord" ir
    JOIN "Item" i ON ir."itemId" = i.id
    JOIN "Outlet" o ON ir."outletId" = o.id
    JOIN "SourceFile" sf ON ir."sourceFileId" = sf.id
    LEFT JOIN sales s
      ON s."outletCode" = o.code
      AND s."monthKey" = sf."monthKey"
    WHERE ir."weekLabel" = ${week}
      AND sf."monthKey" IN (SELECT "monthKey" FROM months)
      ${f}
    GROUP BY i.name, o.code, sf."monthKey"
  `);
  return rows.map((r) => ({
    itemName: r.itemName,
    satuan: r.satuan ?? null,
    outletCode: r.outletCode,
    monthKey: r.monthKey,
    dev: Number(r.dev) || 0,
    sales: Number(r.sales) || 0,
  }));
}

export interface ItemElasticityRow {
  itemName: string;
  satuan: string | null;
  /** Within-outlet (fixed-effects) log-log slope — null when no
   *  outlet contributes ≥2 usable points. */
  slope: number | null;
  r: number | null;
  /** Points used in the demeaned fit (single-point outlets can't
   *  be demeaned and contribute nothing). */
  nPoints: number;
  /** Outlets contributing ≥2 points to the fit. */
  nOutlets: number;
  /** The item's Σ|deviasi| in the LATEST month (context). */
  lastDev: number;
  flagged: boolean;
}

export interface ItemElasticityResult {
  /** Flagged items only, slope desc — the superlinear watchlist. */
  items: ItemElasticityRow[];
  itemsEvaluated: number;
  flaggedCount: number;
}

/**
 * Fixed-effects elasticity per item: per outlet with ≥2 (sales>0,
 * dev>0) points, demean ln(sales)/ln(dev) by that outlet's means,
 * then one pooled OLS slope + Pearson r over the demeaned pairs.
 */
export function computeItemElasticity(rows: ItemElasticityPointRow[]): ItemElasticityResult {
  // Group usable points by item, then by outlet.
  const byItem = new Map<string, { satuan: string | null; outlets: Map<string, Array<{ x: number; y: number }>>; lastDev: number }>();
  // Latest-month Σ|dev| per item for context: track max monthKey row.
  const lastDevByItem = new Map<string, number>();
  const satuanByItem = new Map<string, string | null>();
  const latestMonth = rows.reduce((m, r) => (r.monthKey > m ? r.monthKey : m), '');
  for (const r of rows) {
    if (!(r.sales > 0) || !(r.dev > 0)) continue;
    let entry = byItem.get(r.itemName);
    if (!entry) {
      entry = { satuan: r.satuan, outlets: new Map(), lastDev: 0 };
      byItem.set(r.itemName, entry);
    }
    let pts = entry.outlets.get(r.outletCode);
    if (!pts) {
      pts = [];
      entry.outlets.set(r.outletCode, pts);
    }
    pts.push({ x: r.sales, y: r.dev });
    if (r.monthKey === latestMonth) {
      lastDevByItem.set(r.itemName, (lastDevByItem.get(r.itemName) ?? 0) + r.dev);
    }
  }
  // satuan: prefer any non-null MAX — collect during raw pass (the
  // usable-points filter may drop the row carrying satuan; do a
  // dedicated pass over ALL rows).
  for (const r of rows) {
    if (r.satuan && !satuanByItem.has(r.itemName)) satuanByItem.set(r.itemName, r.satuan);
  }

  const items: ItemElasticityRow[] = [];
  for (const [itemName, entry] of byItem) {
    // Demeaned pairs (within outlet).
    const dxs: number[] = [];
    const dys: number[] = [];
    let nOutlets = 0;
    for (const pts of entry.outlets.values()) {
      if (pts.length < 2) continue;
      nOutlets++;
      const mx = pts.reduce((s, p) => s + Math.log(p.x), 0) / pts.length;
      const my = pts.reduce((s, p) => s + Math.log(p.y), 0) / pts.length;
      for (const p of pts) {
        dxs.push(Math.log(p.x) - mx);
        dys.push(Math.log(p.y) - my);
      }
    }
    const n = dxs.length;
    let slope: number | null = null;
    let r: number | null = null;
    if (n >= 2) {
      const sxx = dxs.reduce((s, v) => s + v * v, 0);
      const syy = dys.reduce((s, v) => s + v * v, 0);
      const sxy = dxs.reduce((s, v, i) => s + v * dys[i], 0);
      if (sxx > 0 && syy > 0) {
        slope = sxy / sxx;
        r = sxy / Math.sqrt(sxx * syy);
      }
    }
    const fit: FitResult | null = slope != null && r != null ? { slope, r, n } : null;
    items.push({
      itemName,
      satuan: satuanByItem.get(itemName) ?? entry.satuan,
      slope,
      r,
      nPoints: n,
      nOutlets,
      lastDev: lastDevByItem.get(itemName) ?? 0,
      flagged: flagged(fit),
    });
  }

  const flaggedItems = items
    .filter((i) => i.flagged)
    .sort((a, b) => (b.slope ?? 0) - (a.slope ?? 0) || a.itemName.localeCompare(b.itemName))
    .slice(0, ELASTICITY_ITEMS_TOP_N);
  return {
    items: flaggedItems,
    itemsEvaluated: items.length,
    flaggedCount: items.filter((i) => i.flagged).length,
  };
}
