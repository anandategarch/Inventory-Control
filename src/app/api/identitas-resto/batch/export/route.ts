// ============================================================
//  /api/identitas-resto/batch/export — Excel multi-outlet (P2)
//  --------------------------------------------------------
//  GET: ?month=&week=&outlets=CODE1,...&area=&kelompok=&pic=
//
//  Unduh .xlsx hasil Identitas Resto Multi-Outlet. Data = hasil
//  pipeline batch yang SAMA dengan /api/identitas-resto/batch —
//  diambil via withCacheAndDedup dengan cache key IDENTIK
//  (route 'identitas-resto-batch' + extra.w/outlets): bila UI
//  baru saja memuat daftar, export TIDAK menghitung ulang query
//  (hit cache 30 menit). Invalidasi otomatis ikut entri
//  'identitas-resto-batch' di invalidate.ts — TIDAK perlu entri
//  baru (tidak ada cache row dengan id lain yang ditulis).
//
//  Guard chain idem route batch (zod schema sama; semua kode outlet
//  wajib ada → 400). Rate limit: bucket EXPORT (10 req/min —
//  pembangunan workbook exceljs berat; idem /api/export-db).
//
//  Sheets:
//    RINGKASAN — satu baris per outlet (level perhatian, indikator
//                Z/kebiasaan, chip W/S/T, data N/12) urut anomali;
//    NARATIF   — kalimat karakteristik per outlet (rule-based);
//    KEBIASAAN — tabel kebiasaan deviasi per outlet;
//    BENCHMARK — tabel benchmark per outlet;
//    WST       — profil Waste/Susut/Trial per outlet × metrik;
//    INFO      — metadata export (hidden — idem export-db, aman
//                di-re-import: parser melewati sheet hidden).
//  Ringkasan diderivasi dengan modul pure summary.ts yang SAMA
//  dengan UI (satu sumber kebenaran badge — bukan duplikasi).
// ============================================================
import { NextRequest, NextResponse } from 'next/server';
import { logger } from '@/lib/logger';
import { rateLimit, getClientIP, RATE_LIMITS } from '@/lib/rate-limit';
import { getMonthResolver, resolveMonthLabel } from '@/lib/month-resolver';
import { queryIdentitasRestoBatch, queryOutletIdentities } from '@/lib/queries/identitas-resto';
import { IDENTITAS_WINDOW_MONTHS, IDENTITAS_BATCH_MAX_OUTLETS } from '@/lib/queries/identitas-resto/shared';
import { deriveBatchSummaries } from '@/lib/queries/identitas-resto/summary';
import { validateQuery, identitasRestoBatchQuerySchema } from '@/lib/validation';
import { resolvePICOutletCodes } from '@/lib/pic-resolver';
import { db } from '@/lib/db';
import { buildCacheKey, withCacheAndDedup } from '@/lib/aggregation-cache';
import { errorResponse } from '@/lib/error-response';
import { sanitizeFileName } from '@/lib/filename';
import type { IdentitasRestoBatchResult } from '@/lib/queries/identitas-resto/shared';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

// Sama persis dengan route batch — entri cache DIKUNCI bersama.
const IDENTITAS_BATCH_CACHE_TTL = 30 * 60 * 1000;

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
    const rl = rateLimit(`identitas-batch-export:${ip}`, RATE_LIMITS.export.maxRequests, RATE_LIMITS.export.windowMs);
    if (!rl.allowed) {
      return NextResponse.json(
        { success: false, error: 'Rate limit exceeded. Tunggu beberapa saat sebelum export berikutnya.' },
        { status: 429 },
      );
    }

    const url = new URL(req.url);

    // Zod strict — schema SAMA dengan route batch.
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

    // Parse + dedup + sort — urutan identik route batch (cache key
    // yang sama: 'A,B' request export membaca entri 'A,B' batch).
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

    // Guard 3 — SEMUA outlet harus ada (idem route batch).
    const outletIdentities = await queryOutletIdentities(outletCodes);
    const knownCodes = new Set(outletIdentities.map((i) => i.code));
    const unknown = outletCodes.filter((c) => !knownCodes.has(c));
    if (unknown.length > 0) {
      return NextResponse.json(
        { success: false, error: `Outlet tidak ditemukan: ${unknown.join(', ')}` },
        { status: 400 },
      );
    }

    const picOutletCodes = await resolvePICOutletCodes(picParam);

    // Cache key IDENTIK route batch (route id + extra sama) — export
    // pasca-UI membaca entri hangat, tanpa rekomputasi 5-query.
    const cacheKey = buildCacheKey({
      route: 'identitas-resto-batch',
      month,
      week,
      area: areaParam,
      kelompok: kelompokParam,
      pic: picParam,
      extra: { w: IDENTITAS_WINDOW_MONTHS, outlets: outletCodes.join(',') },
    });

    const { data } = await withCacheAndDedup<IdentitasRestoBatchResult>(
      cacheKey,
      IDENTITAS_BATCH_CACHE_TTL,
      async () => queryIdentitasRestoBatch({
        monthLabel: month!,
        weekLabel: week!,
        currentMonthKey: currentMonthKey!,
        outletCodes,
        filters: { area: areaParam, kelompok: kelompokParam, picOutletCodes },
        outletIdentities,
      }),
    );

    // ---------- Build workbook (exceljs dinamis — konvensi
    // PERF-FASE4-INFRA12 / export-db) ----------
    const ExcelJS = (await import('exceljs')).default;
    const wb = new ExcelJS.Workbook();
    wb.creator = 'Inventory Control';
    wb.created = new Date();

    const summaries = deriveBatchSummaries(data.outlets); // urut anomali — urutan UI

    // --- Sheet RINGKASAN: satu baris per outlet ---
    const wsRingkasan = wb.addWorksheet('RINGKASAN');
    wsRingkasan.columns = [
      { header: 'Kode Resto', width: 16 },
      { header: 'Nama Resto', width: 26 },
      { header: 'Area', width: 18 },
      { header: 'Level', width: 18 },
      { header: 'Karakteristik (kalimat utama)', width: 60 },
      { header: 'Item Kebiasaan Teratas', width: 24 },
      { header: 'Kategori Kebiasaan', width: 16 },
      { header: 'Frekuensi/Coverage', width: 12 },
      { header: 'W/S/T Dominan', width: 14 },
      { header: 'Bulan Berdata', width: 12 },
      { header: 'Bulan Jendela', width: 12 },
      { header: 'Z Tinggi', width: 10 },
      { header: 'Z Waspada', width: 10 },
      { header: 'Item Konsisten', width: 12 },
      { header: 'Item Berulang', width: 12 },
      { header: 'Total Deviasi (Σ|qty|)', width: 16 },
    ];
    for (const s of summaries) {
      wsRingkasan.addRow([
        s.code,
        s.name ?? '',
        s.area ?? '',
        s.level,
        s.highlight,
        s.topHabit?.item ?? '',
        s.topHabit?.kategori ?? '',
        s.topHabit != null ? `${s.topHabit.frequency}/${s.topHabit.coverage}` : '',
        s.wstDominant ?? '',
        s.monthsWithData,
        s.windowMonths,
        s.zHighCount,
        s.zWarnCount,
        s.konsistenCount,
        s.berulangCount,
        s.totalDeviation,
      ]);
    }
    styleHeader(wsRingkasan, 16);

    // --- Sheet NARATIF: kalimat karakteristik per outlet ---
    const wsNaratif = wb.addWorksheet('NARATIF');
    wsNaratif.columns = [
      { header: 'Kode Resto', width: 16 },
      { header: 'Urutan', width: 9 },
      { header: 'Jenis', width: 14 },
      { header: 'Kalimat', width: 90 },
    ];
    for (const r of data.outlets) {
      r.narrative.sentences.forEach((s, i) => {
        wsNaratif.addRow([r.outlet.code, i + 1, s.kind, s.text]);
      });
    }
    styleHeader(wsNaratif, 4);

    // --- Sheet KEBIASAAN: tabel deviasi per outlet ---
    const wsHabit = wb.addWorksheet('KEBIASAAN');
    wsHabit.columns = [
      { header: 'Kode Resto', width: 16 },
      { header: 'Item', width: 26 },
      { header: 'Satuan', width: 10 },
      { header: 'Frekuensi', width: 10 },
      { header: 'Coverage', width: 10 },
      { header: 'Rata-rata Deviasi', width: 14 },
      { header: 'Total Deviasi', width: 12 },
      { header: 'Deviasi NET', width: 12 },
      { header: 'Arah Dominan', width: 13 },
      { header: 'Konsistensi %', width: 12 },
      { header: 'Tren', width: 14 },
      { header: 'Kategori', width: 16 },
      { header: 'Alasan', width: 60 },
    ];
    for (const r of data.outlets) {
      for (const h of r.itemHabits) {
        wsHabit.addRow([
          r.outlet.code, h.item, h.satuan ?? '', h.frequency, h.coverage,
          h.avgDeviation ?? '', h.totalDeviation, h.netDeviation,
          h.arahDominan ?? '', h.consistencyPct ?? '', h.trend, h.kategori, h.alasan,
        ]);
      }
    }
    styleHeader(wsHabit, 13);

    // --- Sheet BENCHMARK: posisi vs resto lain per item ---
    const wsBench = wb.addWorksheet('BENCHMARK');
    wsBench.columns = [
      { header: 'Kode Resto', width: 16 },
      { header: 'Item', width: 26 },
      { header: 'Satuan', width: 12 },
      { header: 'Rata2/Periode Outlet', width: 16 },
      { header: 'Periode Outlet', width: 12 },
      { header: 'Median Area/Periode', width: 16 },
      { header: 'Pembanding Area', width: 14 },
      { header: 'Median Jaringan/Periode', width: 18 },
      { header: 'Pembanding Jaringan', width: 16 },
      { header: 'Persentil %', width: 12 },
      { header: 'Dikeluarkan Satuan', width: 14 },
      { header: 'Catatan Satuan', width: 40 },
      { header: 'Label', width: 12 },
      { header: 'LEMAH', width: 9 },
    ];
    for (const r of data.outlets) {
      for (const b of r.benchmark.rows) {
        wsBench.addRow([
          r.outlet.code, b.item, b.satuan ?? '',
          b.outletAvgPerPeriod, b.outletPeriods,
          b.areaMedianPerPeriod ?? '', b.areaComparable,
          b.networkMedianPerPeriod ?? '', b.networkComparable,
          b.percentilePct ?? '', b.unitExcluded, b.unitNote ?? '',
          b.epistemicLabel, b.weak ? 'YA' : '',
        ]);
      }
    }
    styleHeader(wsBench, 14);

    // --- Sheet WST: profil Waste/Susut/Trial per outlet ---
    const wsWst = wb.addWorksheet('WST');
    wsWst.columns = [
      { header: 'Kode Resto', width: 16 },
      { header: 'Metrik', width: 12 },
      { header: 'Total Nominal (Rp)', width: 18 },
      { header: 'Frekuensi (bulan > 0)', width: 16 },
      { header: 'Bulan Berdata', width: 12 },
      { header: 'Bulan Terbukti', width: 12 },
      { header: 'Item Kontributor Teratas', width: 26 },
      { header: 'Tren', width: 14 },
      { header: 'Saham dari W+S+T (%)', width: 16 },
    ];
    for (const r of data.outlets) {
      const p = r.wstProfile;
      for (const m of [p.waste, p.susut, p.trial]) {
        wsWst.addRow([
          r.outlet.code, m.label, m.totalNominal, m.frequency,
          m.monthsWithData, m.monthsCovered,
          m.topContributor ? `${m.topContributor.item} (${m.topContributor.nominal})` : '',
          m.trend, m.shareOfExplainedPct ?? '',
        ]);
      }
    }
    styleHeader(wsWst, 9);

    // --- Sheet INFO: metadata (hidden — aman re-import, idem
    //     export-db BUG-INFO-REIMPORT-9) ---
    const info = wb.addWorksheet('INFO', { state: 'hidden' });
    info.columns = [
      { header: 'Properti', width: 26 },
      { header: 'Nilai', width: 72 },
    ];
    const titleCell = info.getCell('A1');
    titleCell.value = 'IDENTITAS MULTI-OUTLET EXPORT · INVENTORY CONTROL';
    titleCell.font = { bold: true, size: 13 };
    info.mergeCells(1, 1, 1, 2);
    const infoRows: [string, string][] = [
      ['Periode', `${month} · ${week} (snapshot kumulatif MTD)`],
      ['Jendela', `${data.window.months.length} bulan same-week · ${data.window.monthsWithData} bulan dengan data (≥1 outlet)`],
      ['Jumlah outlet', String(data.outlets.length)],
      ['Outlet', data.outlets.map((o) => o.outlet.code).join(', ')],
      ['Scope populasi jaringan', `area=${areaParam ?? 'SEMUA'} · kelompok=${kelompokParam ?? 'SEMUA'} · pic=${picParam ?? 'SEMUA'}`],
      ...data.meta.limitations.map((l) => ['Keterbatasan', l] as [string, string]),
      ['Metodologi', 'Level perhatian = aturan atas indikator existing (Z historis + kebiasaan item + keandalan data) — BUKAN skor komposit. Semua metrik weekLabel sama lintas bulan (historical-baseline).'],
      ['Digenerate', new Date().toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' })],
    ];
    infoRows.forEach(([k, v], i) => {
      const row = info.getRow(3 + i);
      row.getCell(1).value = k;
      row.getCell(2).value = v;
      row.getCell(1).font = { bold: true, size: 10 };
    });

    // ---------- Response ----------
    const fileName = sanitizeFileName(`IDENTITAS MULTI-OUTLET - ${month} - ${week} - ${data.outlets.length} resto.xlsx`)
      .replace(/\.(xlsx|csv)$/i, '') + '.xlsx';
    const buffer = await wb.xlsx.writeBuffer();
    const asciiName = fileName.replace(/[^\x20-\x7E]/g, '_');
    return new NextResponse(new Uint8Array(buffer) as BodyInit, {
      status: 200,
      headers: {
        'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'Content-Disposition': `attachment; filename="${asciiName}"; filename*=UTF-8''${encodeURIComponent(fileName)}`,
        'Cache-Control': 'public, s-maxage=300, stale-while-revalidate=600, must-revalidate',
        'X-Outlet-Count': String(data.outlets.length),
      },
    });
  } catch (e: unknown) {
    logger.error('[identitas-batch-export] error:', { error: e });
    return errorResponse(e, 'identitas-batch-export');
  }
}
