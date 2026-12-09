// ============================================================
//  Price Analysis — SQL aggregation (query layer)
//  --------------------------------------------------------
//  ONE per-item aggregation over the CURRENT period
//  (monthLabel + weekLabel, dashboard filters via buildSqlFilters):
//
//    Σ|qtyDeviasi|, Σ|nominalDeviasi|, COUNT(DISTINCT outletId)
//    GROUP BY i.name
//
//  Same CTE-free shape as price-effect.ts's curr_agg (one scan,
//  ~154 GROUP BY rows instead of ~13.5K raw records). The
//  FILTER (WHERE ... IS NOT NULL) clauses keep each metric's row
//  scope independent — the exact semantics the growth-drivers and
//  price-effect families use (qtyDeviasi and nominalDeviasi are
//  parsed from two INDEPENDENT Excel columns).
// ============================================================
import { buildSqlFilters, withStatementTimeout, type SqlFilterOpts } from '../shared';
import type { PriceItemInput } from './shared';

/** Raw SQL row shape (bigint-tolerant — Prisma raw numeric
 *  aggregates arrive as bigint over PostgreSQL). */
export interface PriceAnalysisRawRow {
  name: string | null;
  satuan: string | null;
  q: number | bigint | null;
  n: number | bigint | null;
  outlets: number | bigint | null;
}

/**
 * Per-item deviation aggregates for one month+week scope.
 * Rows with qtyDev = 0 AND nomDev = 0 (items present in the
 * period with zero deviation) are dropped here — they carry no
 * price information and no deviation magnitude.
 */
export async function queryPriceAnalysisItems(
  month: string,
  week: string,
  filters: SqlFilterOpts,
): Promise<PriceItemInput[]> {
  const f = buildSqlFilters(filters);
  const rows = await withStatementTimeout((tx) => tx.$queryRaw<PriceAnalysisRawRow[]>`
    SELECT
      i.name as name,
      MAX(ir."satuan") as "satuan",
      COALESCE(SUM(ABS(ir."qtyDeviasi")) FILTER (WHERE ir."qtyDeviasi" IS NOT NULL), 0) as q,
      COALESCE(SUM(ABS(ir."nominalDeviasi")) FILTER (WHERE ir."nominalDeviasi" IS NOT NULL), 0) as n,
      COUNT(DISTINCT ir."outletId") as outlets
    FROM "InventoryRecord" ir
    JOIN "Item" i ON ir."itemId" = i.id
    WHERE ir."monthLabel" = ${month} AND ir."weekLabel" = ${week}
      ${f}
    GROUP BY i.name
  `);
  return rows
    .filter((r) => r.name != null)
    .map((r) => ({
      item: r.name as string,
      satuan: r.satuan ?? null,
      qtyDev: Number(r.q) || 0,
      nomDev: Number(r.n) || 0,
      outlets: Number(r.outlets) || 0,
    }))
    .filter((r) => r.qtyDev > 0 || r.nomDev > 0);
}
