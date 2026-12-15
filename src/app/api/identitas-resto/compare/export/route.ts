// ============================================================
//  /api/identitas-resto/compare/export — Excel Bandingkan Item
//  --------------------------------------------------------
//  GET: ?month=&week=&items=NAMA1|NAMA2&outlets=CODE1,...&area=&kelompok=&pic=
//
//  Unduh .xlsx hasil Bandingkan Item (item khusus lintas resto/
//  area). Data = pipeline compare yang SAMA dengan /api/identitas-
//  resto/compare — diambil via withCacheAndDedup dengan cache key
//  IDENTIK (route 'identitas-resto-compare' + extra.w/outlets/
//  items): bila UI baru saja memuat grid, export TIDAK menghitung
//  ulang query (hit cache 30 menit). Invalidasi otomatis ikut
//  entri 'identitas-resto-compare' di invalidate.ts — TIDAK perlu
//  entri baru.
//
//  Guard chain idem route compare (zod schema sama; semua kode
//  outlet + nama item wajib ada → 400). Rate limit: bucket EXPORT
//  (10 req/min — pembangunan workbook exceljs berat; idem
//  /api/export-db).
//
//  Sheets:
//    PERBANDINGAN — satu baris per pasangan (item × resto) —
//                   kebiasaan + benchmark + W/S/T + vs jaringan;
//    PER ITEM     — pivot ringkas: satu baris per item dengan
//                   ringkasan per area (rollup — idem strip UI);
//    INFO         — metadata export (hidden — idem export-db,
//                   aman di-re-import: parser melewati sheet
//                   hidden).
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
import { buildCacheKey, withCacheAndDedup } from '@/lib/aggregation-cache';
import { errorResponse } from '@/lib/error-response';
import { sanitizeFileName } from '@/lib/filename';
import type { IdentitasItemCompareResult } from '@/lib/queries/identitas-resto/shared';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

// Sama persis dengan route compare — entri cache DIKUNCI bersama.
const IDENTITAS_COMPARE_CACHE_TTL = 30 * 60 * 1000;

/** Header style sheet (idem export-db — hijau tua tema unduhan). */
function styleHeader(ws: import('exceljs').Worksheet, colCount: number): void {
  ws.views = [{ state: 'frozen', ySplit: 1 }];
  ws.autoFilter = {
    from: { row: 1, column: 1 },
    to: { row: 1, column: colCount },
  };
  const headerRow = ws.getRow(1);
  headerRow.font = { bold: true, size: 10, color: { argb: 'FFFFFFFF' } };
  headerRow.fill = {
    type: 'pattern',
    pattern: 'solid',
    fgColor: { argb: 'FF166534' },
  };
  headerRow.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
  headerRow.height = 28;
}

export async function GET(req: NextRequest) {
  try {
    const ip = getClientIP(req);
    // Bucket export — pembangunan workbook berat (exceljs), idem
    // /api/export-db. Bukan bucket analysis: export bukan polling.
    const rl = rateLimit(`identitas-compare-export:${ip}`, RATE_LIMITS.export.maxRequests, RATE_LIMITS.export.windowMs);
    if (!rl.allowed) {
      return NextResponse.json(
        { success: false, error: 'Rate limit exceeded. Tunggu beberapa saat sebelum export berikutnya.' },
        { status: 429 },
      );
    }

    const url = new URL(req.url);

    // Zod strict — schema SAMA dengan route compare.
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

    // Parse + dedup + sort — urutan identik route compare (cache
    // key yang sama).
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

    const area = url.searchParams.get('area');
    const areaParam = area && area.toLowerCase() !== 'all' ? area : null;
    const kelompok = url.searchParams.get('kelompok');
    const kelompokParam = kelompok && kelompok.toLowerCase() !== 'all' ? kelompok : null;
    const pic = url.searchParams.get('pic');
    const picParam = pic && pic.toLowerCase() !== 'all' ? pic : null;

    const resolver = await getMonthResolver();
    month = resolveMonthLabel(month, resolver) || month;

    // Guard 1 — bulan resolvable.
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

    // Guard 2 — week valid untuk bulan itu.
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

    // Guard 3 — SEMUA outlet harus ada (idem route compare).
    const outletIdentities = await queryOutletIdentities(outletCodes);
    const knownCodes = new Set(outletIdentities.map((i) => i.code));
    const unknown = outletCodes.filter((c) => !knownCodes.has(c));
    if (unknown.length > 0) {
      return NextResponse.json(
        { success: false, error: `Outlet tidak ditemukan: ${unknown.join(', ')}` },
        { status: 400 },
      );
    }

    // Guard 4 — SEMUA nama item harus ada (idem route compare).
    const resolvedItems = await queryItemsByName(itemNames);
    const knownItems = new Set(resolvedItems.map((i) => i.name));
    const unknownItems = itemNames.filter((n) => !knownItems.has(n));
    if (unknownItems.length > 0) {
      return NextResponse.json(
        { success: false, error: `Item tidak ditemukan (periksa ejaan — harus sama persis dengan nama di data): ${unknownItems.join(' | ')}` },
        { status: 400 },
      );
    }

    const picOutletCodes = await resolvePICOutletCodes(picParam);

    // Cache key IDENTIK route compare (route id + extra sama) —
    // export pasca-UI membaca entri hangat, tanpa rekomputasi.
    const cacheKey = buildCacheKey({
      route: 'identitas-resto-compare',
      month,
      week,
      area: areaParam,
      kelompok: kelompokParam,
      pic: picParam,
      extra: { w: IDENTITAS_WINDOW_MONTHS, outlets: outletCodes.join(','), items: itemNames.join('|') },
    });

    const { data } = await withCacheAndDedup<IdentitasItemCompareResult>(
      cacheKey,
      IDENTITAS_COMPARE_CACHE_TTL,
      async () => queryIdentitasItemCompare({
        monthLabel: month!,
        weekLabel: week!,
        currentMonthKey: currentMonthKey!,
        itemNames,
        outletCodes,
        filters: { area: areaParam, kelompok: kelompokParam, picOutletCodes },
        resolvedItems,
        outletIdentities,
      }),
    );

    // ---------- Build workbook (exceljs dinamis — konvensi
    // PERF-FASE4-INFRA12 / export-db) ----------
    const ExcelJS = (await import('exceljs')).default;
    const wb = new ExcelJS.Workbook();
    wb.creator = 'Inventory Control';
    wb.created = new Date();

    // --- Sheet PERBANDINGAN: satu baris per pasangan (item × resto)
    //     — urutan blok item (server) + urutan rank dalam blok. ---
    const wsCompare = wb.addWorksheet('PERBANDINGAN');
    wsCompare.columns = [
      { header: 'Item', width: 26 },
      { header: 'Kode Resto', width: 16 },
      { header: 'Nama Resto', width: 26 },
      { header: 'Area', width: 18 },
      { header: 'Rank Blok', width: 10 },
      { header: 'Status Data', width: 14 },
      { header: 'Frekuensi', width: 10 },
      { header: 'Cakupan Data', width: 12 },
      { header: 'Rata-rata Deviasi', width: 14 },
      { header: 'Total Deviasi', width: 12 },
      { header: 'Deviasi NET', width: 12 },
      { header: 'Arah Dominan', width: 13 },
      { header: 'Konsistensi %', width: 12 },
      { header: 'Tren', width: 14 },
      { header: 'Kategori', width: 16 },
      { header: 'Waste Qty', width: 11 },
      { header: 'Susut Qty', width: 11 },
      { header: 'Trial Qty', width: 11 },
      { header: 'Rata2/Periode Outlet', width: 16 },
      { header: 'Dev/BOM Outlet', width: 13 },
      { header: 'Median Area/Periode', width: 16 },
      { header: 'Pembanding Area', width: 14 },
      { header: 'Median Jaringan/Periode', width: 18 },
      { header: 'Pembanding Jaringan', width: 16 },
      { header: 'Persentil %', width: 12 },
      { header: 'Dikeluarkan Satuan', width: 14 },
      { header: 'vs Jaringan', width: 16 },
      { header: 'LEMAH', width: 9 },
    ];
    for (const b of data.items) {
      for (const c of b.cells) {
        const h = c.habit;
        const bench = c.benchmark;
        wsCompare.addRow([
          b.item,
          c.outletCode,
          c.outletName ?? '',
          c.outletArea ?? '',
          c.rank ?? '',
          h ? 'BERDATA' : 'DATA TERBATAS',
          h ? h.frequency : '',
          h ? h.coverage : '',
          h ? (h.avgDeviation ?? '') : '',
          h ? h.totalDeviation : '',
          h ? h.netDeviation : '',
          h ? (h.arahDominan ?? '') : '',
          h ? (h.consistencyPct ?? '') : '',
          h ? h.trend : '',
          h ? h.kategori : '',
          c.wasteQty,
          c.susutQty,
          c.trialQty,
          bench ? bench.outletAvgPerPeriod : '',
          bench ? (bench.outletDevBom ?? '') : '',
          bench ? (bench.areaMedianPerPeriod ?? '') : '',
          bench ? bench.areaComparable : '',
          bench ? (bench.networkMedianPerPeriod ?? '') : '',
          bench ? bench.networkComparable : '',
          bench ? (bench.percentilePct ?? '') : '',
          bench ? bench.unitExcluded : '',
          c.vsNetwork,
          bench && bench.weak ? 'YA' : '',
        ]);
      }
    }
    styleHeader(wsCompare, 29);

    // --- Sheet PER ITEM: rollup per area per item (idem strip
    //     rollup UI — median lokal + jumlah di atas jaringan). ---
    const wsPerItem = wb.addWorksheet('PER ITEM');
    wsPerItem.columns = [
      { header: 'Item', width: 26 },
      { header: 'Satuan', width: 10 },
      { header: 'Area', width: 18 },
      { header: 'Resto Terpilih', width: 13 },
      { header: 'Resto Berdata', width: 13 },
      { header: 'Median Total Deviasi', width: 18 },
      { header: 'Di Atas Jaringan', width: 16 },
      { header: 'Unit Mismatch (blok)', width: 16 },
      { header: 'Catatan', width: 40 },
    ];
    for (const b of data.items) {
      const byArea = new Map<string, typeof b.cells>();
      for (const c of b.cells) {
        const key = c.outletArea ?? 'Area tidak terdaftar';
        const list = byArea.get(key);
        if (list) list.push(c);
        else byArea.set(key, [c]);
      }
      for (const [areaLabel, cells] of [...byArea.entries()].sort((a, z) => a[0].localeCompare(z[0]))) {
        const totals = cells
          .map((c) => c.habit?.totalDeviation ?? 0)
          .filter((v) => v > 0)
          .sort((a, z) => a - z);
        const median = totals.length > 0
          ? (totals.length % 2 === 1 ? totals[(totals.length - 1) / 2] : (totals[totals.length / 2 - 1] + totals[totals.length / 2]) / 2)
          : null;
        wsPerItem.addRow([
          b.item,
          b.satuan ?? '',
          areaLabel,
          cells.length,
          cells.filter((c) => c.habit != null).length,
          median ?? '',
          cells.filter((c) => c.vsNetwork === 'DI_ATAS').length,
          b.unitExcludedTotal,
          b.weakNote ?? '',
        ]);
      }
    }
    styleHeader(wsPerItem, 9);

    // --- Sheet INFO: metadata (hidden — aman re-import, idem
    //     export-db BUG-INFO-REIMPORT-9) ---
    const info = wb.addWorksheet('INFO', { state: 'hidden' });
    info.columns = [
      { header: 'Properti', width: 26 },
      { header: 'Nilai', width: 72 },
    ];
    const titleCell = info.getCell('A1');
    titleCell.value = 'IDENTITAS BANDINGKAN ITEM EXPORT · INVENTORY CONTROL';
    titleCell.font = { bold: true, size: 13 };
    info.mergeCells(1, 1, 1, 2);
    const infoRows: [string, string][] = [
      ['Periode', `${month} · ${week} (snapshot kumulatif MTD)`],
      ['Jendela', `${data.window.months.length} bulan same-week · ${data.window.monthsWithData} bulan dengan data`],
      ['Item terpilih', itemNames.join(' | ')],
      ['Jumlah outlet', String(data.outlets.length)],
      ['Outlet', data.outlets.map((o) => o.code).join(', ')],
      ['Scope populasi jaringan', `area=${areaParam ?? 'SEMUA'} · kelompok=${kelompokParam ?? 'SEMUA'} · pic=${picParam ?? 'SEMUA'}`],
      ...data.meta.limitations.map((l) => ['Keterbatasan', l] as [string, string]),
      ['Metodologi', 'Per sel (item × resto) dihitung TERPISAH dengan mesin Kebiasaan Deviasi bagian B + benchmark bagian D (median pembanding satuan sama, ≠ outlet baris, FOCUS-EXCLUDE + UNIT-SYNC). Item = pilihan user, bukan seleksi otomatis top-deviasi. "DATA TERBATAS" = outlet tidak mencatat item itu (bukan deviasi nol).'],
      ['Digenerate', new Date().toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' })],
    ];
    infoRows.forEach(([k, v], i) => {
      const row = info.getRow(3 + i);
      row.getCell(1).value = k;
      row.getCell(2).value = v;
      row.getCell(1).font = { bold: true, size: 10 };
    });

    // ---------- Response ----------
    const fileName = sanitizeFileName(`BANDINGKAN ITEM - ${month} - ${week} - ${itemNames.length} item x ${data.outlets.length} resto.xlsx`)
      .replace(/\.(xlsx|csv)$/i, '') + '.xlsx';
    const buffer = await wb.xlsx.writeBuffer();
    const asciiName = fileName.replace(/[^\x20-\x7E]/g, '_');
    return new NextResponse(new Uint8Array(buffer) as BodyInit, {
      status: 200,
      headers: {
        'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'Content-Disposition': `attachment; filename="${asciiName}"; filename*=UTF-8''${encodeURIComponent(fileName)}`,
        'Cache-Control': 'public, s-maxage=300, stale-while-revalidate=600, must-revalidate',
        'X-Item-Count': String(itemNames.length),
      },
    });
  } catch (e: unknown) {
    logger.error('[identitas-compare-export] error:', { error: e });
    return errorResponse(e, 'identitas-compare-export');
  }
}
