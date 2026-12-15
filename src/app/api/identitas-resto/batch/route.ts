// ============================================================
//  /api/identitas-resto/batch — Identitas Resto Multi-Outlet
//  --------------------------------------------------------
//  GET: ?month=&week=&outlets=CODE1,CODE2,...&area=&kelompok=&pic=
//
//  Sidik jari operasional BANYAK outlet (1..30) dalam SATU
//  permintaan (spec multi-outlet catatan teknis A):
//    · jendela periode (Q1) + statistik pembanding jaringan (Q5)
//      diambil SEKALI — bukan diulang per outlet;
//    · agregat per-outlet (B2/B3) satu round-trip untuk SEMUA
//      outlet terpilih (grain GROUP BY outlet);
//    · benchmark (Q4) SATU query untuk UNION item top-deviasi;
//    · perhitungan identitas SETIAP outlet tetap TERPISAH dengan
//      mesin komputasi single-mode yang sama (catatan teknis B —
//      benchmark median area mengikuti area outlet masing-masing,
//      FOCUS-EXCLUDE per outlet).
//  Payload = daftar IdentitasRestoResult LENGKAP (bagian A-F);
//  ringkasan daftar diderivasi klien (modul pure summary).
//
//  Guard chain (idem /api/identitas-resto — CONVENTIONS §1-4,
//  AUDIT-002-EW-4):
//    rate-limit → zod strict → month/week/outlets required →
//    month resolvable (400, bukan cache-kerangka-kosong) → week
//    valid untuk bulan itu → SEMUA kode outlet ada di Outlet table
//    (400, satu kode tak dikenal = seluruh permintaan ditolak —
//    batch tidak pernah diam-diam menganalisis sebagian) →
//    resolvePICOutletCodes → cache 30 menit (TTL keluarga waste)
//    dengan extra.w + extra.outlets (WINDOW-SYNC-1: dua jendela /
//    dua himpunan outlet tidak pernah berbagi baris).
//  Route id 'identitas-resto-batch' TERDAFTAR di aggregation-cache/
//  invalidate.ts (semua mutasi → invalidate; prefix TIDAK tertutup
//  oleh 'identitas-resto\x1f' karena char setelahnya '-', bukan \x1f).
// ============================================================
import { NextRequest, NextResponse } from 'next/server';
import { logger } from '@/lib/logger';
import { rateLimit, getClientIP, RATE_LIMITS } from '@/lib/rate-limit';
import { getMonthResolver, resolveMonthLabel } from '@/lib/month-resolver';
import { queryIdentitasRestoBatch, queryOutletIdentities } from '@/lib/queries/identitas-resto';
import { IDENTITAS_WINDOW_MONTHS, IDENTITAS_BATCH_MAX_OUTLETS } from '@/lib/queries/identitas-resto/shared';
import { validateQuery, identitasRestoBatchQuerySchema } from '@/lib/validation';
import { resolvePICOutletCodes } from '@/lib/pic-resolver';
import { db } from '@/lib/db';
import { CACHE_ANALYSIS } from '@/lib/cache-headers';
import { buildCacheKey, withCacheAndDedup } from '@/lib/aggregation-cache';
import { errorResponse } from '@/lib/error-response';
import type { IdentitasRestoBatchResult } from '@/lib/queries/identitas-resto/shared';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

// 30 menit — keluarga yang sama dengan /api/identitas-resto (scan
// multi-bulan berat). Mutasi meng-invalidate eksplisit via
// invalidateAnalysisCache (entri 'identitas-resto-batch').
const IDENTITAS_BATCH_CACHE_TTL = 30 * 60 * 1000;

export async function GET(req: NextRequest) {
  try {
    const ip = getClientIP(req);
    const rl = rateLimit(`identitas-resto-batch:${ip}`, RATE_LIMITS.analysis.maxRequests, RATE_LIMITS.analysis.windowMs);
    if (!rl.allowed) {
      return NextResponse.json({ success: false, error: 'Rate limit exceeded.' }, { status: 429 });
    }

    const url = new URL(req.url);

    // Zod strict — param tak dikenal 400 (keluarga analysis).
    const validation = validateQuery(identitasRestoBatchQuerySchema, url.searchParams);
    if (!validation.success) {
      return NextResponse.json({ success: false, error: validation.error }, { status: 400 });
    }

    let month = url.searchParams.get('month');
    const week = url.searchParams.get('week');
    const outletsParam = url.searchParams.get('outlets');
    if (!month || !week || !outletsParam) {
      return NextResponse.json(
        { success: false, error: 'month, week, dan outlets wajib diisi' },
        { status: 400 },
      );
    }

    // Parse + dedup + sort — urut abjad menaik (deterministik untuk
    // cache key dan payload; 'A,B' dan 'B,A' = SATU entri cache).
    const outletCodes = [...new Set(
      outletsParam.split(',').map((s) => s.trim()).filter(Boolean),
    )].sort((a, b) => a.localeCompare(b));
    if (outletCodes.length === 0) {
      return NextResponse.json(
        { success: false, error: 'outlets wajib berisi minimal satu kode outlet' },
        { status: 400 },
      );
    }
    if (outletCodes.length > IDENTITAS_BATCH_MAX_OUTLETS) {
      return NextResponse.json(
        { success: false, error: `Maksimal ${IDENTITAS_BATCH_MAX_OUTLETS} outlet per permintaan batch (diminta ${outletCodes.length})` },
        { status: 400 },
      );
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

    // Guard 3 — SEMUA outlet harus ADA (picker mengirim kode valid,
    // tapi upload-delete bisa menghapusnya; 400 > cache batch
    // setengah kosong. Satu kode tak dikenal = seluruh permintaan
    // ditolak — jangan pernah diam-diam menganalisis sebagian).
    const outletIdentities = await queryOutletIdentities(outletCodes);
    const knownCodes = new Set(outletIdentities.map((i) => i.code));
    const unknown = outletCodes.filter((c) => !knownCodes.has(c));
    if (unknown.length > 0) {
      return NextResponse.json(
        { success: false, error: `Outlet tidak ditemukan: ${unknown.join(', ')}` },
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
    // + DAFTAR outlet terurut (extra.outlets). WINDOW-SYNC-1: dua
    // jendela tidak berbagi baris; SET-SYNC: dua himpunan outlet
    // berbeda tidak berbagi baris meski sisanya identik.
    const cacheKey = buildCacheKey({
      route: 'identitas-resto-batch',
      month,
      week,
      area: areaParam,
      kelompok: kelompokParam,
      pic: picParam,
      extra: { w: IDENTITAS_WINDOW_MONTHS, outlets: outletCodes.join(',') },
    });

    const { data, cached, stale } = await withCacheAndDedup<IdentitasRestoBatchResult>(
      cacheKey,
      IDENTITAS_BATCH_CACHE_TTL,
      // LOOKUP-REUSE (P1 PERF): outletIdentities hasil Guard 3
      // diteruskan — orchestrator tidak SELECT Outlet kedua kali.
      async () => queryIdentitasRestoBatch({
        monthLabel: month!,
        weekLabel: week!,
        currentMonthKey: currentMonthKey!,
        outletCodes,
        filters,
        outletIdentities,
      }),
    );

    return NextResponse.json({
      success: true,
      month,
      week,
      outlets: outletCodes,
      count: data.outlets.length,
      result: data,
      ...(cached ? { cached: true } : {}),
      ...(stale ? { stale: true } : {}),
    }, { headers: CACHE_ANALYSIS });
  } catch (e: unknown) {
    logger.error('[identitas-resto-batch] error:', { error: e });
    return errorResponse(e, 'identitas-resto-batch');
  }
}
