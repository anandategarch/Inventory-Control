// ============================================================
//  Kelompok resolver — shared utilities for kelompok filter.
//
//  FIX (BUG-PERF-4 / BUG-PERF-5 / BUG-BE-2): The kelompokOutletCodes
//  resolution logic (DB fetch + JS filter) was duplicated verbatim in
//  analysis/route.ts + export-report/route.ts (11 lines each). The JS
//  kelompok extraction pattern was duplicated in 3 places. This module
//  centralizes both into reusable functions.
//
//  Also fixes BUG-BE-2 (performance): replaces the old "fetch ALL outlets
//  then filter in JS" pattern with a single SQL query that filters at
//  the DB level using the same LEFT(SUBSTRING(...)) expression as
//  buildSqlFilters.
// ============================================================
import { db } from '@/lib/db';
import { logger } from '@/lib/logger';

/**
 * Extract kelompok (3-char prefix) from an outlet code.
 *
 * P1 filter (OUTLET-FINGERPRINT-CORRECTION): the implementation
 * MOVED to kelompok-code.ts (pure, zero-import, client-safe —
 * this module imports `db` so client components could not use
 * it and the logic was duplicated inline in two components).
 * Re-exported here so the public API is unchanged for the
 * server-side callers (early-warning/shared, peer-band-scan,
 * status route, tests).
 */
export { extractKelompokFromCode } from './kelompok-code';

/**
 * Resolve kelompok → list of outlet codes matching that kelompok.
 *
 * Uses DB-level SQL filter (same LEFT(SUBSTRING(...)) expression as
 * buildSqlFilters) for performance — avoids fetching ALL outlets then
 * filtering in JS.
 *
 * FIX (BUG-BE-1): UPPER(${kelompok}) normalizes input to uppercase,
 * making the filter case-insensitive (consistent with buildSqlFilters).
 *
 * @param kelompok The kelompok prefix (e.g. "BDG", "mlg", "Mlg").
 *                 Null, empty, or 'all' → returns empty array (no filter).
 * @returns Array of outlet codes matching the kelompok. Empty if no match.
 */
export async function resolveKelompokOutletCodes(
  kelompok: string | null | undefined,
): Promise<string[]> {
  if (!kelompok || kelompok === 'all') return [];
  try {
    // PERF-API-02: removed withStatementTimeout — Outlet table is 342 rows,
    // query is sub-millisecond. Wrapper added 3 round-trips (BEGIN+SET+COMMIT).
    const rows = await db.$queryRaw<Array<{ code: string }>>`
      SELECT code FROM "Outlet"
      WHERE LEFT(SUBSTRING(code FROM '[^.]+$'), 3) = UPPER(${kelompok})
    `;
    const codes = rows.map((r) => r.code);
    // FIX API-05: return __NO_MATCH__ sentinel when no outlets found (consistent with PIC resolver)
    // so routes can early-return empty instead of querying all outlets.
    return codes.length > 0 ? codes : ['__NO_MATCH__'];
  } catch (e) {
    logger.error('[kelompok-resolver] resolveKelompokOutletCodes failed', {
      error: e instanceof Error ? e.message : String(e),
    });
    // FIX (BUG-3-c R-3): the error path used to return [] — every caller
    // treats an empty array as "no kelompok filter" (resolveOutletCodeFilters
    // normalizes [] → null, drilldown skips the filter entirely), so a
    // TRANSIENT DB error silently widened the query to ALL outlets (wrong
    // data served as if correct). Return the __NO_MATCH__ sentinel instead:
    // callers surface an empty/"no data" result — a visible failure rather
    // than a silent one — and the filter is never dropped. Verified callers:
    //   - resolveOutletCodeFilters: length-1 sentinel → noMatch:true → empty
    //     result (6 routes)
    //   - drilldown: sentinel → emptyResult early-return
    //   - buildInventoryWhere (analysis + export-report): sentinel flows as a
    //     non-matching outlet code list → 0 rows (same as the pre-existing
    //     []-sentinel path — no behavior change there)
    return ['__NO_MATCH__'];
  }
}
