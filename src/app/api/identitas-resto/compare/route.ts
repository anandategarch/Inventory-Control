// ============================================================
//  /api/identitas-resto/compare — Bandingkan Item (item khusus)
//  --------------------------------------------------------
//  GET: ?month=&week=&items=NAMA1|NAMA2&outlets=CODE1,CODE2&area=&kelompok=&pic=
//
//  Item KHUSUS terpilih user (bukan hanya item prioritas hasil
//  seleksi otomatis top-deviasi tab identitas) dibandingkan lintas
//  resto/area yang dipilih:
//    · jendela periode (Q1) SATU KALI untuk seluruh permintaan;
//    · agregat (outlet × item × bulan) SATU query untuk SEMUA
//      pasangan terpilih (difilter itemIds — set-based);
//    · populasi benchmark (Q4) SATU query untuk SEMUA item
//      terpilih (jumlah round-trip KONSTAN — tanpa N+1);
//    · perhitungan per sel (item × outlet) TETAP TERPISAH dengan
//      mesin classifyItemHabit bagian B + logika benchmark bagian D
//      yang sama dengan mode tunggal (dipakai ulang, bukan disalin);
//      benchmark median area mengikuti area outlet sel masing-masing.
//  Payload = IdentitasItemCompareResult (blok item × sel outlet).
//
//  Guard chain (idem /api/identitas-resto/batch — CONVENTIONS §1-4,
//  AUDIT-002-EW-4):
//    rate-limit → zod strict → month/week/items/outlets required →
//    month resolvable (400, bukan cache-kerangka-kosong) → week
//    valid untuk bulan itu → SEMUA kode outlet ada di Outlet table →
//    SEMUA nama item ada di Item table (400 — satu nama tak dikenal
//    = seluruh permintaan ditolak; compare tidak pernah diam-diam
//    menganalisis sebagian item) → resolvePICOutletCodes → cache
//    30 menit (TTL keluarga waste/identitas) dengan extra.w +
//    extra.outlets + extra.items (WINDOW-SYNC-1 + SET-SYNC: dua
//    jendela / dua himpunan outlet / dua himpunan item tidak pernah
//    berbagi baris).
//  Route id 'identitas-resto-compare' TERDAFTAR di aggregation-cache/
//  invalidate.ts (semua mutasi → invalidate; prefix TIDAK tertutup
//  oleh 'identitas-resto\x1f'/'identitas-resto-batch\x1f' karena
//  char setelahnya '-').
// ============================================================
import { NextRequest, NextResponse } from 'next/server';
import { logger } from '@/lib/logger';
import { rateLimit, getClientIP, RATE_LIMITS } from '@/lib/rate-limit';
import { getMonthResolver, resolveMonthLabel } from '@/lib/month-resolver';
import { queryItemsByName, queryOutletIdentities, queryIdentitasItemCompare } from '@/lib/queries/identitas-resto';
import { IDENTITAS_WINDOW_MONTHS, IDENTITAS_BATCH_MAX_OUTLETS, ITEM_COMPARE_MAX_ITEMS } from '@/lib/queries/identitas-resto/shared';
import { validateQuery, identitasItemCompareQuerySchema } from '@/lib/validation';
import { resolvePICOutletCodes } from '@/lib/pic-resolver';
import { db } from '@/lib/db';
import { CACHE_ANALYSIS } from '@/lib/cache-headers';
import { buildCacheKey, withCacheAndDedup } from '@/lib/aggregation-cache';
import { errorResponse } from '@/lib/error-response';
import type { IdentitasItemCompareResult } from '@/lib/queries/identitas-resto/shared';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

// 30 menit — keluarga yang sama dengan /api/identitas-resto/batch
// (scan multi-bulan berat). Mutasi meng-invalidate eksplisit via
// invalidateAnalysisCache (entri 'identitas-resto-compare').
const IDENTITAS_COMPARE_CACHE_TTL = 30 * 60 * 1000;

export async function GET(req: NextRequest) {
  try {
    const ip = getClientIP(req);
    const rl = rateLimit(`identitas-resto-compare:${ip}`, RATE_LIMITS.analysis.maxRequests, RATE_LIMITS.analysis.windowMs);
    if (!rl.allowed) {
      return NextResponse.json({ success: false, error: 'Rate limit exceeded.' }, { status: 429 });
    }

    const url = new URL(req.url);

    // Zod strict — param tak dikenal 400 (keluarga analysis).
    const validation = validateQuery(identitasItemCompareQuerySchema, url.searchParams);
    if (!validation.success) {
      return NextResponse.json({ success: false, error: validation.error }, { status: 400 });
    }

    let month = url.searchParams.get('month');
    const week = url.searchParams.get('week');
    const itemsParam = url.searchParams.get('items');
    const outletsParam = url.searchParams.get('outlets');
    if (!month || !week || !itemsParam || !outletsParam) {
      return NextResponse.json(
        { success: false, error: 'month, week, items, dan outlets wajib diisi' },
        { status: 400 },
      );
    }

    // Parse + dedup + sort — urut deterministik (cache key + payload;
    // 'X|Y' == 'Y|X' = SATU entri cache, idem outlets batch).
    const itemNames = [...new Set(
      itemsParam.split('|').map((s) => s.trim()).filter(Boolean),
    )].sort((a, b) => a.localeCompare(b));
    if (itemNames.length === 0) {
      return NextResponse.json(
        { success: false, error: 'items wajib berisi minimal satu nama item' },
        { status: 400 },
      );
    }
    if (itemNames.length > ITEM_COMPARE_MAX_ITEMS) {
      return NextResponse.json(
        { success: false, error: `Maksimal ${ITEM_COMPARE_MAX_ITEMS} item per permintaan bandingkan (diminta ${itemNames.length})` },
        { status: 400 },
      );
    }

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
        { success: false, error: `Maksimal ${IDENTITAS_BATCH_MAX_OUTLETS} outlet per permintaan bandingkan (diminta ${outletCodes.length})` },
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

    // Guard 3 — SEMUA outlet harus ADA (idem batch: satu kode tak
    // dikenal = seluruh permintaan ditolak).
    const outletIdentities = await queryOutletIdentities(outletCodes);
    const knownCodes = new Set(outletIdentities.map((i) => i.code));
    const unknownOutlets = outletCodes.filter((c) => !knownCodes.has(c));
    if (unknownOutlets.length > 0) {
      return NextResponse.json(
        { success: false, error: `Outlet tidak ditemukan: ${unknownOutlets.join(', ')}` },
        { status: 400 },
      );
    }

    // Guard 4 — SEMUA nama item harus ADA di Item table (nama dari
    // autocomplete = nama persis; nama terhapus/typo → 400, bukan
    // hasil ter-cache dengan item diam-diam hilang).
    const resolvedItems = await queryItemsByName(itemNames);
    const knownItems = new Set(resolvedItems.map((i) => i.name));
    const unknownItems = itemNames.filter((n) => !knownItems.has(n));
    if (unknownItems.length > 0) {
      return NextResponse.json(
        { success: false, error: `Item tidak ditemukan (periksa ejaan — harus sama persis dengan nama di data): ${unknownItems.join(' | ')}` },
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
    // + DAFTAR outlet TERURUT + DAFTAR item TERURUT (extra).
    // WINDOW-SYNC-1 + SET-SYNC dua dimensi.
    const cacheKey = buildCacheKey({
      route: 'identitas-resto-compare',
      month,
      week,
      area: areaParam,
      kelompok: kelompokParam,
      pic: picParam,
      extra: { w: IDENTITAS_WINDOW_MONTHS, outlets: outletCodes.join(','), items: itemNames.join('|') },
    });

    const { data, cached, stale } = await withCacheAndDedup<IdentitasItemCompareResult>(
      cacheKey,
      IDENTITAS_COMPARE_CACHE_TTL,
      // LOOKUP-REUSE (P1 PERF): hasil guard diteruskan — tidak ada
      // SELECT Outlet/Item kedua kali.
      async () => queryIdentitasItemCompare({
        monthLabel: month!,
        weekLabel: week!,
        currentMonthKey: currentMonthKey!,
        itemNames,
        outletCodes,
        filters,
        resolvedItems,
        outletIdentities,
      }),
    );

    return NextResponse.json({
      success: true,
      month,
      week,
      items: itemNames,
      outlets: outletCodes,
      count: data.items.length,
      result: data,
      ...(cached ? { cached: true } : {}),
      ...(stale ? { stale: true } : {}),
    }, { headers: CACHE_ANALYSIS });
  } catch (e: unknown) {
    logger.error('[identitas-resto-compare] error:', { error: e });
    return errorResponse(e, 'identitas-resto-compare');
  }
}
