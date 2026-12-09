// ============================================================
//  /api/outlet-sales — per-outlet sales (MODE) for ONE period
//  --------------------------------------------------------
//  VERSUS-REC: the export dialog's versus comparator picker ranks
//  candidate restos by |sales gap| vs the focus outlet (user request:
//  recommendations with "penjualan terdekat / gap penjualan terkecil",
//  same-area — e.g. Area BAKSO). This route serves the sales numbers
//  for EVERY outlet of the selected period in ONE tiny response:
//
//    GET ?month=Juli 2026&week=WEEK 2
//    → { success, month, week, outlets: [{ outletCode, outletName,
//        area, sales }] }
//
//  Source: OutletPeriodSales (MODE(nominalSales) per outlet ×
//  monthLabel × weekLabel — the pre-computed table every band-family
//  query reads, DB-06). No aggregation cache: the query is a single
//  indexed scan over ≤ ~342 rows (sub-ms); the CLIENT (TanStack,
//  5-min staleTime + period-scoped key) is the cache. NO_STORE keeps
//  the CDN from serving stale sales after an upload (same convention
//  as /api/status).
// ============================================================
import { logger } from '@/lib/logger';
import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { validateQuery, outletSalesQuerySchema } from '@/lib/validation';
import { NO_STORE } from '@/lib/cache-headers';
import { rateLimit, getClientIP, RATE_LIMITS } from '@/lib/rate-limit';
import { getMonthResolver, resolveMonthLabel } from '@/lib/month-resolver';
import { errorResponse } from '@/lib/error-response';

export const dynamic = 'force-dynamic';
export const maxDuration = 30;

export async function GET(req: NextRequest) {
  try {
    const ip = getClientIP(req);
    const rl = rateLimit(`outlet-sales:${ip}`, RATE_LIMITS.status.maxRequests, RATE_LIMITS.status.windowMs);
    if (!rl.allowed) {
      return NextResponse.json(
        { success: false, error: 'Rate limit exceeded. Coba lagi dalam beberapa detik.' },
        { status: 429, headers: NO_STORE },
      );
    }

    const url = new URL(req.url);
    const validation = validateQuery(outletSalesQuerySchema, url.searchParams);
    if (!validation.success) {
      return NextResponse.json({ success: false, error: validation.error }, { status: 400, headers: NO_STORE });
    }

    let month = url.searchParams.get('month') ?? '';
    const week = url.searchParams.get('week') ?? '';

    // Same case-insensitive month label resolution as the series family
    // (a hand-typed "juli 2026" still matches the stored "Juli 2026").
    const resolver = await getMonthResolver();
    month = resolveMonthLabel(month, resolver) || month;

    // ONE indexed join — OutletPeriodSales(monthLabel, weekLabel) × Outlet.
    // salesMode is stored per (outlet, month, week) triple (@@unique), so
    // no GROUP BY is needed; outlets without a sales row for the period
    // simply don't appear (the client treats missing as "no sales data").
    const rows = await db.$queryRaw<Array<{
      outletCode: string;
      outletName: string;
      area: string;
      sales: number | bigint | null;
    }>>`
      SELECT
        o.code as "outletCode",
        o.name as "outletName",
        o.area as "area",
        ops."salesMode" as "sales"
      FROM "OutletPeriodSales" ops
      JOIN "Outlet" o ON ops."outletId" = o.id
      WHERE ops."monthLabel" = ${month} AND ops."weekLabel" = ${week}
      ORDER BY o.code ASC
    `;

    const outlets = rows.map((r) => ({
      outletCode: r.outletCode,
      outletName: r.outletName,
      area: r.area,
      sales: Number(r.sales ?? 0),
    }));

    return NextResponse.json(
      { success: true, month, week, outlets },
      { headers: NO_STORE },
    );
  } catch (e: unknown) {
    const errMsg = e instanceof Error ? e.message : String(e);
    // Missing tables on a fresh DB → empty (not 500) — same resilience
    // contract as /api/status: the picker degrades to the plain list.
    if (errMsg.includes('does not exist') || errMsg.includes('relation') || errMsg.includes('table') || errMsg.includes('no such table')) {
      return NextResponse.json(
        { success: true, month: '', week: '', outlets: [] },
        { headers: NO_STORE },
      );
    }
    logger.error('[/api/outlet-sales] error:', { error: errMsg });
    return errorResponse(e, 'outlet-sales');
  }
}
