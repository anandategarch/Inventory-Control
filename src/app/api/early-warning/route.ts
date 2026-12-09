// ============================================================
//  /api/early-warning — Peringatan Dini (EW-1..EW-4)
//  --------------------------------------------------------
//  Four early-warning lenses over the shared same-week window:
//    EW-1 Movers/Delta Ranking — resto yang peringkatnya
//        memburuk paling cepat bulan-ke-bulan (intervensi
//        darurat), terpisah dari yang sudah buruk lama
//        (program perbaikan).
//    EW-2 Twin Resto — tiap resto punya twin tetap (penjualan
//        terdekat se-area); gap deviasi dilacak bulan-demi-bulan.
//        Melebar dari twin = sinyal.
//    EW-3 Elastisitas deviasi vs penjualan — slope log-log > 1
//        (superlinear) = portion control makin parah saat ramai.
//    EW-4 Momentum deviasi — laju harian W1→W2→W3 yang menaik =
//        early warning sebelum akhir bulan.
//  GET: ?month=&week=&area=&kelompok=&outlet=&item=&pic=
//
//  Cache: AggregationCache route row 'early-warning' (30-min TTL
//  — same as the peer-track-record family), invalidated by
//  invalidateAnalysisCache on every mutation. The heavy shared
//  band scan rides the existing 'q-peer-band-scan' row.
// ============================================================
import { logger } from '@/lib/logger';
import { NextRequest, NextResponse } from 'next/server';
import { rateLimit, getClientIP, RATE_LIMITS } from '@/lib/rate-limit';
import { getMonthResolver, resolveMonthLabel } from '@/lib/month-resolver';
import { queryEarlyWarning } from '@/lib/queries/early-warning';
import { validateQuery, earlyWarningQuerySchema } from '@/lib/validation';
import { resolvePICOutletCodes } from '@/lib/pic-resolver';
import { db } from '@/lib/db';
import { CACHE_ANALYSIS } from '@/lib/cache-headers';
import { buildCacheKey, withCacheAndDedup } from '@/lib/aggregation-cache';
import { errorResponse } from '@/lib/error-response';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

// PERF-FILTER1 (A) sibling TTL: mutations delete 'early-warning\x1f'
// rows via invalidateAnalysisCache, so the TTL only caps untouched-row
// survival; the heavy scan is shared via 'q-peer-band-scan'.
const EARLY_WARNING_CACHE_TTL = 30 * 60 * 1000; // 30 min

export async function GET(req: NextRequest) {
  try {
    const ip = getClientIP(req);
    const rl = rateLimit(`early-warning:${ip}`, RATE_LIMITS.analysis.maxRequests, RATE_LIMITS.analysis.windowMs);
    if (!rl.allowed) {
      return NextResponse.json({ success: false, error: 'Rate limit exceeded.' }, { status: 429 });
    }

    const url = new URL(req.url);

    // Zod input validation (analysis schema family).
    const validation = validateQuery(earlyWarningQuerySchema, url.searchParams);
    if (!validation.success) {
      return NextResponse.json({ success: false, error: validation.error }, { status: 400 });
    }

    let month = url.searchParams.get('month');
    const week = url.searchParams.get('week');
    if (!month || !week) {
      return NextResponse.json({ success: false, error: 'month and week required' }, { status: 400 });
    }

    // BUG-2-b / BUG-1-c pattern: normalize case-insensitive 'all'
    // filter values to null ONCE — for the cache key AND the query.
    const area = url.searchParams.get('area');
    const areaParam = area && area.toLowerCase() !== 'all' ? area : null;
    const kelompok = url.searchParams.get('kelompok');
    const kelompokParam = kelompok && kelompok.toLowerCase() !== 'all' ? kelompok : null;
    const outlet = url.searchParams.get('outlet');
    const outletParam = outlet && outlet.toLowerCase() !== 'all' ? outlet : null;
    const item = url.searchParams.get('item');
    const itemParam = item && item.toLowerCase() !== 'all' ? item : null;
    const pic = url.searchParams.get('pic');
    const picParam = pic && pic.toLowerCase() !== 'all' ? pic : null;

    const resolver = await getMonthResolver();
    month = resolveMonthLabel(month, resolver) || month;

    // Same currentMonthKey derivation as /api/peer-track-record:
    // an unresolvable month 400s instead of returning the FULL
    // history window as if valid.
    const currentSourceFile = await db.sourceFile.findFirst({
      where: { monthLabel: month },
      select: { monthKey: true },
    });
    const currentMonthKey = currentSourceFile?.monthKey ?? null;
    if (!currentMonthKey) {
      return NextResponse.json(
        { success: false, error: `Bulan "${month}" tidak ditemukan dalam data` },
        { status: 400 },
      );
    }

    // FIX (AUDIT-002-EW-4): a well-formed but non-canonical week
    // ("week 1" lowercase, "WEEK 9") previously matched zero rows
    // and the mostly-empty result was cached for 30 minutes — unlike
    // the month side, which 400s. Mirror the month guard: resolve
    // the week against the month's actual Week rows and 400 instead
    // of caching an empty shell.
    const monthWeeks = await db.week.findMany({
      where: { monthKey: currentMonthKey },
      select: { weekLabel: true },
    });
    if (!monthWeeks.some((w) => w.weekLabel === week)) {
      return NextResponse.json(
        { success: false, error: `Minggu "${week}" tidak ditemukan untuk bulan "${month}"` },
        { status: 400 },
      );
    }

    // PIC → outlet codes (sentinel '__NO_MATCH__' yields empty scope).
    const picOutletCodes = await resolvePICOutletCodes(picParam);

    const filters = {
      area: areaParam,
      kelompok: kelompokParam,
      outletCode: outletParam,
      itemName: itemParam,
      picOutletCodes,
    };

    // Cache key covers every response-affecting param.
    const cacheKey = buildCacheKey({
      route: 'early-warning',
      month,
      week,
      area: areaParam,
      kelompok: kelompokParam,
      outletCode: outletParam,
      itemName: itemParam,
      pic: picParam,
    });

    type EarlyWarningData = Awaited<ReturnType<typeof queryEarlyWarning>>;
    const { data, cached, stale } = await withCacheAndDedup<EarlyWarningData>(
      cacheKey,
      EARLY_WARNING_CACHE_TTL,
      async () => {
        return queryEarlyWarning({ month, week, currentMonthKey, filters });
      },
    );

    return NextResponse.json({
      success: true,
      month,
      week,
      windowMonths: data.windowMonths,
      monthsWindow: data.monthsWindow,
      movers: data.movers,
      twins: data.twins,
      elasticity: data.elasticity,
      momentum: data.momentum,
      ...(cached ? { cached: true } : {}),
      ...(stale ? { stale: true } : {}),
    }, { headers: CACHE_ANALYSIS });
  } catch (e: unknown) {
    logger.error('[early-warning] error:', { error: e });
    return errorResponse(e, 'early-warning');
  }
}
