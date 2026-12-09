// ============================================================
//  /api/price-analysis — Analisa Harga Implisit × Dampak Kuantitas
//  --------------------------------------------------------
//  GET: ?month=&week=&area=&kelompok=&outlet=&item=&pic=
//
//  User request (10 Des 2026): "analisa khusus untuk harga …
//  harga per item beda-beda, impact-nya berapa terhadap
//  kuantitas. Harga didapat dari nominal deviasi dibagi
//  kuantitas deviasi."
//
//  Per item over the CURRENT period (dashboard filters apply):
//    harga implisit P = Σ|nominalDeviasi| ÷ Σ|qtyDeviasi|
//    liga harga        — items ranked by P (deviasi termahal per
//                        unit = prioritas stock opname)
//    tier tercile      — sepertiga MURAH/MENENGAH/MAHAL with
//                        qty share vs nominal share per tier
//    elastisitas       — lintas-item (ln P → ln Σ|qtyDeviasi|)
//                        slope: per 1% harga implisit lebih
//                        tinggi → β% kuantitas deviasi
//
//  Pattern (per CONVENTIONS.md — early-warning/price-effect
//  precedents):
//    - force-dynamic + maxDuration=60 (one GROUP BY aggregation)
//    - Rate limiting (analysis family limits, per-IP namespace)
//    - Zod validation (priceAnalysisQuerySchema, strict)
//    - Month resolve + sourceFile guard + week guard (the
//      AUDIT-002-EW-4 pattern: a well-formed but non-canonical
//      month/week 400s instead of caching an empty shell)
//    - DB cache via withCacheAndDedup (5-min TTL — mutations
//      explicitly invalidate via invalidateAnalysisCache, where
//      the 'price-analysis' route row IS registered)
// ============================================================
import { NextRequest, NextResponse } from 'next/server';
import { logger } from '@/lib/logger';
import { rateLimit, getClientIP, RATE_LIMITS } from '@/lib/rate-limit';
import { getMonthResolver, resolveMonthLabel } from '@/lib/month-resolver';
import { queryPriceAnalysis, type PriceAnalysisResult } from '@/lib/queries/price-analysis';
import { validateQuery, priceAnalysisQuerySchema } from '@/lib/validation';
import { resolvePICOutletCodes } from '@/lib/pic-resolver';
import { db } from '@/lib/db';
import { CACHE_ANALYSIS } from '@/lib/cache-headers';
import { buildCacheKey, withCacheAndDedup } from '@/lib/aggregation-cache';
import { errorResponse } from '@/lib/error-response';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const PRICE_ANALYSIS_CACHE_TTL = 5 * 60 * 1000; // 5 min — analysis family

export async function GET(req: NextRequest) {
  try {
    const ip = getClientIP(req);
    const rl = rateLimit(`price-analysis:${ip}`, RATE_LIMITS.analysis.maxRequests, RATE_LIMITS.analysis.windowMs);
    if (!rl.allowed) {
      return NextResponse.json({ success: false, error: 'Rate limit exceeded.' }, { status: 429 });
    }

    const url = new URL(req.url);

    // Zod input validation (analysis schema family — strict rejects unknown params).
    const validation = validateQuery(priceAnalysisQuerySchema, url.searchParams);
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

    // Same guard family as /api/early-warning: an unresolvable
    // month 400s instead of returning an empty-but-cached result.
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

    // AUDIT-002-EW-4 pattern: a well-formed but non-canonical week
    // ("week 1", "WEEK 9") must 400 instead of caching a mostly-empty
    // result for the full TTL.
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

    // PIC → outlet codes (sentinel '__NO_MATCH__' yields an empty
    // scope → the aggregation matches zero outlets → empty result
    // is honest, not an error).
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
      route: 'price-analysis',
      month,
      week,
      area: areaParam,
      kelompok: kelompokParam,
      outletCode: outletParam,
      itemName: itemParam,
      pic: picParam,
    });

    const { data, cached, stale } = await withCacheAndDedup<PriceAnalysisResult>(
      cacheKey,
      PRICE_ANALYSIS_CACHE_TTL,
      async () => queryPriceAnalysis({ month, week, filters }),
    );

    return NextResponse.json({
      success: true,
      month,
      week,
      summary: data.summary,
      items: data.items,
      tiers: data.tiers,
      elasticity: data.elasticity,
      ...(cached ? { cached: true } : {}),
      ...(stale ? { stale: true } : {}),
    }, { headers: CACHE_ANALYSIS });
  } catch (e: unknown) {
    logger.error('[price-analysis] error:', { error: e });
    return errorResponse(e, 'price-analysis');
  }
}
