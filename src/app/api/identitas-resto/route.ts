// ============================================================
//  /api/identitas-resto — Identitas Resto (Outlet Fingerprint)
//  --------------------------------------------------------
//  GET: ?month=&week=&outlet=&area=&kelompok=&pic=
//
//  Sidik jari operasional SATU outlet lintas ≤ 12 bulan pada
//  weekLabel terpinned (snapshot kumulatif MTD — disiplin
//  historical-baseline):
//    A. Ringkasan karakteristik (narrative rule-based — TANPA LLM)
//    B. Kebiasaan deviasi per item (frekuensi/coverage/arah/tren,
//       kategori KONSISTEN|BERULANG|FLUKTUATIF|SEKALI|BELUM_CUKUP_DATA)
//    C. Profil Waste/Susut/Trial (+ trial vs median jaringan)
//    D. Benchmark item × unit sama (median, bukan mean; jumlah
//       resto pembanding selalu ditampilkan; < 5 → LEMAH)
//    E. Habit vs Anomaly — Z-Score via engine historis LAMA
//       (computeZScore dipanggil ulang, bukan disalin)
//    F. Perubahan karakteristik per periode (timeline)
//
//  Guard chain (CONVENTIONS §1-4, AUDIT-002-EW-4):
//    rate-limit → zod strict → month/week required → month
//    resolvable (400, bukan cache-kerangka-kosong) → week valid
//    untuk bulan itu → OUTLET ada di Outlet table (400) →
//    resolvePICOutletCodes → cache 30 menit (TTL keluarga waste —
//    scan multi-bulan berat) dengan extra.w (WINDOW-SYNC-1).
//  Route id 'identitas-resto' TERDAFTAR di
//  aggregation-cache/invalidate.ts (semua mutasi → invalidate).
// ============================================================
import { NextRequest, NextResponse } from 'next/server';
import { logger } from '@/lib/logger';
import { rateLimit, getClientIP, RATE_LIMITS } from '@/lib/rate-limit';
import { getMonthResolver, resolveMonthLabel } from '@/lib/month-resolver';
import { queryIdentitasResto, queryOutletIdentity } from '@/lib/queries/identitas-resto';
import { IDENTITAS_WINDOW_MONTHS } from '@/lib/queries/identitas-resto/shared';
import { validateQuery, identitasRestoQuerySchema } from '@/lib/validation';
import { resolvePICOutletCodes } from '@/lib/pic-resolver';
import { db } from '@/lib/db';
import { CACHE_ANALYSIS } from '@/lib/cache-headers';
import { buildCacheKey, withCacheAndDedup } from '@/lib/aggregation-cache';
import { errorResponse } from '@/lib/error-response';
import type { IdentitasRestoResult } from '@/lib/queries/identitas-resto/shared';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

// 30 menit — keluarga scan multi-bulan berat (waste-series,
// waste-rate-league). Mutasi (upload/delete/ingest/settings)
// meng-invalidate eksplisit via invalidateAnalysisCache.
const IDENTITAS_CACHE_TTL = 30 * 60 * 1000;

export async function GET(req: NextRequest) {
  try {
    const ip = getClientIP(req);
    const rl = rateLimit(`identitas-resto:${ip}`, RATE_LIMITS.analysis.maxRequests, RATE_LIMITS.analysis.windowMs);
    if (!rl.allowed) {
      return NextResponse.json({ success: false, error: 'Rate limit exceeded.' }, { status: 429 });
    }

    const url = new URL(req.url);

    // Zod strict — param tak dikenal 400 (keluarga analysis).
    const validation = validateQuery(identitasRestoQuerySchema, url.searchParams);
    if (!validation.success) {
      return NextResponse.json({ success: false, error: validation.error }, { status: 400 });
    }

    let month = url.searchParams.get('month');
    const week = url.searchParams.get('week');
    const outlet = url.searchParams.get('outlet');
    if (!month || !week || !outlet) {
      return NextResponse.json({ success: false, error: 'month, week, dan outlet wajib diisi' }, { status: 400 });
    }

    // Normalisasi 'all' case-insensitive → null (SEKALI — untuk
    // cache key DAN query; idiom BUG-2-b/BUG-1-c).
    const area = url.searchParams.get('area');
    const areaParam = area && area.toLowerCase() !== 'all' ? area : null;
    const kelompok = url.searchParams.get('kelompok');
    const kelompokParam = kelompok && kelompok.toLowerCase() !== 'all' ? kelompok : null;
    const pic = url.searchParams.get('pic');
    const picParam = pic && pic.toLowerCase() !== 'all' ? pic : null;

    const resolver = await getMonthResolver();
    month = resolveMonthLabel(month, resolver) || month;

    // Guard 1 — bulan harus resolvable (400, bukan hasil kosong
    // yang ter-cache penuh TTL).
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

    // Guard 2 — week harus ada untuk bulan itu (AUDIT-002-EW-4).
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

    // Guard 3 — outlet harus ADA (picker mengirim kode valid, tapi
    // upload-delete bisa menghapusnya; 400 > cache kerangka kosong).
    const outletIdentity = await queryOutletIdentity(outlet);
    if (!outletIdentity) {
      return NextResponse.json(
        { success: false, error: `Outlet "${outlet}" tidak ditemukan` },
        { status: 400 },
      );
    }

    // PIC → outlet codes ('__NO_MATCH__' → scope kosong → populasi
    // jaringan kosong = hasil jujur, bukan error).
    const picOutletCodes = await resolvePICOutletCodes(picParam);

    const filters = {
      area: areaParam,
      kelompok: kelompokParam,
      picOutletCodes,
    };

    // Cache key: SEMUA param yang memengaruhi hasil + versi jendela
    // (extra.w — WINDOW-SYNC-1: dua jendela tidak pernah berbagi baris).
    const cacheKey = buildCacheKey({
      route: 'identitas-resto',
      month,
      week,
      area: areaParam,
      kelompok: kelompokParam,
      outletCode: outlet,
      pic: picParam,
      extra: { w: IDENTITAS_WINDOW_MONTHS },
    });

    const { data, cached, stale } = await withCacheAndDedup<IdentitasRestoResult>(
      cacheKey,
      IDENTITAS_CACHE_TTL,
      // LOOKUP-REUSE (P1 PERF): outletIdentity hasil Guard 3
      // diteruskan — orchestrator tidak SELECT Outlet kedua kali.
      async () => queryIdentitasResto({
        monthLabel: month!,
        weekLabel: week!,
        currentMonthKey: currentMonthKey!,
        outletCode: outlet!,
        filters,
        outletIdentity,
      }),
    );

    return NextResponse.json({
      success: true,
      month,
      week,
      outlet,
      result: data,
      ...(cached ? { cached: true } : {}),
      ...(stale ? { stale: true } : {}),
    }, { headers: CACHE_ANALYSIS });
  } catch (e: unknown) {
    logger.error('[identitas-resto] error:', { error: e });
    return errorResponse(e, 'identitas-resto');
  }
}
