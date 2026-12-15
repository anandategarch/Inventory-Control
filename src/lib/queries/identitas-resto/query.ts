// ============================================================
//  Identitas Resto — SQL aggregation (query layer)
//  --------------------------------------------------------
//  LIMA query set-based (GROUP BY) — tanpa N+1, tanpa baris mentah
//  ke klien (spec PERF: agregasi di DB, bukan di JS):
//
//    Q1 windowMonths     — bulan same-week dalam jendela (≤ 12),
//                          monthKey <= bulan berjalan (idiom
//                          monthWindowBound waste/network — snapshot
//                          kumulatif MTD: weekLabel SAMA lintas bulan).
//    Q2 outletItemAggs   — (item × bulan) outlet fokus: Σ qtyDeviasi
//                          bertanda, Σ qtyLossSurplus bertanda (arah),
//                          Σ|qty| W/S/T, Σ|nominal| W/S/T, Σ|qtyBom|.
//    Q3 outletPeriodAggs  — (bulan) outlet fokus: loss/surplus nominal,
//                          W/S/T nominal, Σ|qtyDeviasi|, Σ|qtyBom|,
//                          Σ|nominalDeviasi|, item aktif + LEFT JOIN
//                          MODE sales (OutletPeriodSales — idiom
//                          network/query.ts sales CTE).
//    Q4 networkItemAggs  — (outlet × item) SELURUH scope untuk item
//                          top-deviasi outlet fokus (WHERE itemId IN
//                          (...) — set-based, SATU round-trip).
//    Q5 networkOutletAgg  — (outlet) seluruh scope: W/S/T nominal,
//                          Σ|qtyDeviasi|, Σ|qtyBom|, Σ sales MODE —
//                          konteks trial jaringan + median level.
//
//  Tanda konvensi Excel (schema line 105): qtyDeviasi/nominalLoss-
//  Surplus NEGATIF = LOSS; Waste/Susut/Trial tersimpan negatif dan
//  SELALU dibungkus ABS() saat diagregasi (idiom network/query.ts).
//  lossNominal = Σ|NLS| atas baris NLS<0 (idiom dashboard.ts:18).
//
//  OUTLET-FINGERPRINT-CORRECTION (P0):
//  - GRAIN-SYNC (Q4): peer diagregasi pada grain YANG SAMA dengan
//    outlet fokus — Σ qtyDeviasi BERTANDA per (outlet×item×bulan)
//    dulu, baru ABS per bulan, baru dijumlah lintas bulan. Baris
//    +10/-10 dalam SATU bulan = NET 0 (kebalikan dari lama yang
//    menjumlah |10|+|10| per baris mentah).
//  - UNIT-SYNC (Q2/Q4): signature satuan DISTINCT (terurut abjad,
//    join '|'; '' = semua NULL) — pembanding hanya sah bila
//    signature-nya IDENTIK dengan outlet fokus.
//  - COVERAGE-SPLIT (Q3/Q5): NULL ≠ nol (import toNum: sel kosong
//    → NULL) — flag covered per metrik W/S/T dipisah; bulan
//    tanpa nilai terbukti tidak dihitung frekuensi/tren.
// ============================================================

import { Prisma } from '@prisma/client';
import { buildSqlFilters, withStatementTimeout, type SqlFilterOpts } from '../shared';
import { IDENTITAS_WINDOW_MONTHS } from './shared';
import type { ItemPeriodAgg, NetworkItemAgg, NetworkOutletAgg, OutletPeriodAgg } from './shared';

/** bigint-tolerant coercion (Prisma raw aggregates arrive as bigint). */
function toNum(v: number | bigint | string | null | undefined): number {
  if (v == null) return 0;
  const n = typeof v === 'number' ? v : typeof v === 'bigint' ? Number(v) : Number(v);
  return Number.isFinite(n) ? n : 0;
}

// ------------------------------------------------------------
// Q1 — bulan same-week dalam jendela
// ------------------------------------------------------------

export interface WindowMonthRow {
  monthKey: string;
  monthLabel: string;
}

/**
 * Bulan dengan weekLabel terpinned, monthKey <= bulan berjalan,
 * terbaru dulu, LIMIT window (12). Hanya bulan yang BENAR punya
 * record pada week tsb (EXISTS via join InventoryRecord) — bulan
 * tanpa data week itu tidak masuk jendela.
 */
export async function queryWindowMonths(
  currentMonthKey: string,
  week: string,
  windowMonths: number = IDENTITAS_WINDOW_MONTHS,
  filters?: SqlFilterOpts,
): Promise<WindowMonthRow[]> {
  const f = filters ? buildSqlFilters(filters, 'ir') : Prisma.empty;
  const rows = await withStatementTimeout((tx) => tx.$queryRaw<WindowMonthRow[]>`
    SELECT sf."monthKey", MIN(sf."monthLabel") as "monthLabel"
    FROM "InventoryRecord" ir
    JOIN "SourceFile" sf ON ir."sourceFileId" = sf.id
    WHERE ir."weekLabel" = ${week}
      AND sf."monthKey" <= ${currentMonthKey}
      ${f}
    GROUP BY sf."monthKey"
    ORDER BY sf."monthKey" DESC
    LIMIT ${windowMonths}
  `);
  return rows.map((r) => ({ monthKey: r.monthKey, monthLabel: r.monthLabel }));
}

// ------------------------------------------------------------
// Q2 — (item × bulan) outlet fokus
// ------------------------------------------------------------

interface ItemPeriodRawRow {
  itemId: number | bigint;
  item: string;
  satuan: string | null;
  satuanSig: string | null;
  monthKey: string;
  monthLabel: string;
  qtyDev: number | bigint | null;
  nls: number | bigint | null;
  absQtyDev: number | bigint | null;
  qtyBom: number | bigint | null;
  wasteNom: number | bigint | null;
  susutNom: number | bigint | null;
  trialNom: number | bigint | null;
  wasteQty: number | bigint | null;
  susutQty: number | bigint | null;
  trialQty: number | bigint | null;
  rowCount: number | bigint | null;
}

/**
 * Grain item × bulan untuk outlet fokus. rowCount > 0 = periode
 * punya data (periode TANPA DATA tidak pernah muncul — coverage
 * dihitung dari baris nyata, bukan dianggap deviasi nol).
 * satuanSig = signature satuan DISTINCT item×bulan ('' = semua
 * NULL; deterministik terurut abjad, join '|') — UNIT-SYNC.
 */
export async function queryOutletItemPeriods(
  outletCode: string,
  week: string,
  monthKeys: string[],
): Promise<ItemPeriodAgg[]> {
  if (monthKeys.length === 0) return [];
  const rows = await withStatementTimeout((tx) => tx.$queryRaw<ItemPeriodRawRow[]>`
    SELECT
      ir."itemId" as "itemId",
      i.name as "item",
      MAX(ir."satuan") as "satuan",
      COALESCE(string_agg(DISTINCT ir."satuan", '|' ORDER BY ir."satuan"), '') as "satuanSig",
      sf."monthKey" as "monthKey",
      MIN(sf."monthLabel") as "monthLabel",
      SUM(ir."qtyDeviasi") as "qtyDev",
      SUM(ir."qtyLossSurplus") as "nls",
      COALESCE(SUM(ABS(ir."qtyDeviasi")), 0) as "absQtyDev",
      COALESCE(SUM(ABS(ir."qtyBom")), 0) as "qtyBom",
      COALESCE(SUM(ABS(ir."nominalWaste")) FILTER (WHERE ir."nominalWaste" IS NOT NULL), 0) as "wasteNom",
      COALESCE(SUM(ABS(ir."nominalSusut")) FILTER (WHERE ir."nominalSusut" IS NOT NULL), 0) as "susutNom",
      COALESCE(SUM(ABS(ir."nominalTrial")) FILTER (WHERE ir."nominalTrial" IS NOT NULL), 0) as "trialNom",
      COALESCE(SUM(ABS(ir."qtyWaste")) FILTER (WHERE ir."qtyWaste" IS NOT NULL), 0) as "wasteQty",
      COALESCE(SUM(ABS(ir."qtySusut")) FILTER (WHERE ir."qtySusut" IS NOT NULL), 0) as "susutQty",
      COALESCE(SUM(ABS(ir."qtyTrial")) FILTER (WHERE ir."qtyTrial" IS NOT NULL), 0) as "trialQty",
      COUNT(*) as "rowCount"
    FROM "InventoryRecord" ir
    JOIN "SourceFile" sf ON ir."sourceFileId" = sf.id
    JOIN "Item" i ON ir."itemId" = i.id
    WHERE ir."weekLabel" = ${week}
      AND sf."monthKey" IN (${Prisma.join(monthKeys)})
      AND ir."outletId" IN (SELECT id FROM "Outlet" WHERE code = ${outletCode})
    GROUP BY ir."itemId", i.name, sf."monthKey"
    ORDER BY sf."monthKey" DESC
  `);
  return rows.map((r) => ({
    itemId: toNum(r.itemId),
    item: r.item,
    satuan: r.satuan,
    satuanSig: r.satuanSig ?? '',
    monthKey: r.monthKey,
    monthLabel: r.monthLabel,
    qtyDev: toNum(r.qtyDev),
    nls: r.nls == null ? null : toNum(r.nls),
    absQtyDev: toNum(r.absQtyDev),
    qtyBom: toNum(r.qtyBom),
    wasteNom: toNum(r.wasteNom),
    susutNom: toNum(r.susutNom),
    trialNom: toNum(r.trialNom),
    wasteQty: toNum(r.wasteQty),
    susutQty: toNum(r.susutQty),
    trialQty: toNum(r.trialQty),
    rowCount: toNum(r.rowCount),
  }));
}

// ------------------------------------------------------------
// Q3 — (bulan) outlet fokus
// ------------------------------------------------------------

interface OutletPeriodRawRow {
  monthKey: string;
  monthLabel: string;
  lossNominal: number | bigint | null;
  surplusNominal: number | bigint | null;
  wasteNom: number | bigint | null;
  susutNom: number | bigint | null;
  trialNom: number | bigint | null;
  wasteCovered: boolean | null;
  susutCovered: boolean | null;
  trialCovered: boolean | null;
  absQtyDev: number | bigint | null;
  qtyBom: number | bigint | null;
  absNomDev: number | bigint | null;
  itemsWithData: number | bigint | null;
  sales: number | bigint | null;
}

/**
 * Satu baris per bulan jendela untuk outlet fokus — bulan TANPA
 * record tetap muncul (hasData=false) via LEFT JOIN terhadap
 * daftar bulan, supaya timeline jujur menampilkan kekosongan.
 * covered* = ≥1 baris dengan nilai metrik non-NULL bulan itu
 * (COVERAGE-SPLIT: NULL ≠ nol — import toNum: sel kosong → NULL).
 */
export async function queryOutletPeriods(
  outletCode: string,
  week: string,
  months: WindowMonthRow[],
): Promise<OutletPeriodAgg[]> {
  if (months.length === 0) return [];
  const monthKeys = months.map((m) => m.monthKey);
  const monthLabels = months.map((m) => m.monthLabel);
  const rows = await withStatementTimeout((tx) => tx.$queryRaw<OutletPeriodRawRow[]>`
    WITH months AS (
      SELECT unnest(ARRAY[${Prisma.join(monthKeys)}]::text[]) as "monthKey",
             unnest(ARRAY[${Prisma.join(monthLabels)}]::text[]) as "monthLabel"
    ),
    agg AS (
      SELECT
        sf."monthKey" as "monthKey",
        MIN(sf."monthLabel") as "monthLabel",
        COALESCE(SUM(CASE WHEN ir."nominalLossSurplus" < 0 THEN ABS(ir."nominalLossSurplus") ELSE 0 END), 0) as "lossNominal",
        COALESCE(SUM(CASE WHEN ir."nominalLossSurplus" > 0 THEN ir."nominalLossSurplus" ELSE 0 END), 0) as "surplusNominal",
        COALESCE(SUM(ABS(ir."nominalWaste")) FILTER (WHERE ir."nominalWaste" IS NOT NULL), 0) as "wasteNom",
        COALESCE(SUM(ABS(ir."nominalSusut")) FILTER (WHERE ir."nominalSusut" IS NOT NULL), 0) as "susutNom",
        COALESCE(SUM(ABS(ir."nominalTrial")) FILTER (WHERE ir."nominalTrial" IS NOT NULL), 0) as "trialNom",
        COALESCE(BOOL_OR(ir."nominalWaste" IS NOT NULL), false) as "wasteCovered",
        COALESCE(BOOL_OR(ir."nominalSusut" IS NOT NULL), false) as "susutCovered",
        COALESCE(BOOL_OR(ir."nominalTrial" IS NOT NULL), false) as "trialCovered",
        COALESCE(SUM(ABS(ir."qtyDeviasi")), 0) as "absQtyDev",
        COALESCE(SUM(ABS(ir."qtyBom")), 0) as "qtyBom",
        COALESCE(SUM(ABS(ir."nominalDeviasi")), 0) as "absNomDev",
        COUNT(DISTINCT ir."itemId") as "itemsWithData",
        COUNT(ir.id) as "rowCount"
      FROM "InventoryRecord" ir
      JOIN "SourceFile" sf ON ir."sourceFileId" = sf.id
      WHERE ir."weekLabel" = ${week}
        AND sf."monthKey" IN (SELECT "monthKey" FROM months)
        AND ir."outletId" IN (SELECT id FROM "Outlet" WHERE code = ${outletCode})
      GROUP BY sf."monthKey"
    ),
    sales AS (
      SELECT o.code as "outletCode", ops."monthLabel" as "monthLabel", MAX(ops."salesMode") as sales
      FROM "OutletPeriodSales" ops
      JOIN "Outlet" o ON ops."outletId" = o.id
      WHERE ops."weekLabel" = ${week}
        AND o.code = ${outletCode}
      GROUP BY o.code, ops."monthLabel"
    )
    SELECT
      m."monthKey" as "monthKey",
      m."monthLabel" as "monthLabel",
      COALESCE(a."lossNominal", 0) as "lossNominal",
      COALESCE(a."surplusNominal", 0) as "surplusNominal",
      COALESCE(a."wasteNom", 0) as "wasteNom",
      COALESCE(a."susutNom", 0) as "susutNom",
      COALESCE(a."trialNom", 0) as "trialNom",
      COALESCE(a."wasteCovered", false) as "wasteCovered",
      COALESCE(a."susutCovered", false) as "susutCovered",
      COALESCE(a."trialCovered", false) as "trialCovered",
      COALESCE(a."absQtyDev", 0) as "absQtyDev",
      COALESCE(a."qtyBom", 0) as "qtyBom",
      COALESCE(a."absNomDev", 0) as "absNomDev",
      COALESCE(a."itemsWithData", 0) as "itemsWithData",
      s.sales as "sales"
    FROM months m
    LEFT JOIN agg a ON a."monthKey" = m."monthKey"
    LEFT JOIN sales s ON s."monthLabel" = m."monthLabel"
    ORDER BY m."monthKey" ASC
  `);
  return rows.map((r) => ({
    monthKey: r.monthKey,
    monthLabel: r.monthLabel,
    lossNominal: toNum(r.lossNominal),
    surplusNominal: toNum(r.surplusNominal),
    wasteNom: toNum(r.wasteNom),
    susutNom: toNum(r.susutNom),
    trialNom: toNum(r.trialNom),
    wasteCovered: r.wasteCovered === true,
    susutCovered: r.susutCovered === true,
    trialCovered: r.trialCovered === true,
    absQtyDev: toNum(r.absQtyDev),
    qtyBom: toNum(r.qtyBom),
    absNomDev: toNum(r.absNomDev),
    itemsWithData: toNum(r.itemsWithData),
    sales: r.sales == null ? null : toNum(r.sales),
    hasData: toNum(r.itemsWithData) > 0,
  }));
}

// ------------------------------------------------------------
// Q4 — (outlet × item) jaringan untuk item top-deviasi outlet fokus
// ------------------------------------------------------------

interface NetworkItemRawRow {
  itemId: number | bigint;
  item: string;
  outletCode: string;
  outletArea: string | null;
  satuanSig: string | null;
  absQtyDev: number | bigint | null;
  qtyBom: number | bigint | null;
  periods: number | bigint | null;
}

/**
 * SATU round-trip untuk SEMUA item benchmark (itemId IN top list —
 * set-based; TIDAK per-item query → tanpa N+1). Scope = filter
 * global (area/kelompok/pic) — konsisten dengan populasi tab Waste.
 *
 * GRAIN-SYNC: grain = (outlet×item×bulan) dulu — Σ qtyDeviasi
 * BERTANDA per bulan, baru ABS per bulan, baru Σ lintas bulan —
 * SAMA dengan cara outlet fokus diagregasi (Q2 + buildBenchmark),
 * supaya baris +10/-10 dalam satu bulan tidak dihitung 20 pada
 * peer tapi 0 pada outlet fokus.
 * satuanSig = signature satuan DISTINCT (outlet×item, seluruh
 * jendela) — UNIT-SYNC: pembanding hanya sah bila identik dengan
 * signature outlet fokus untuk item yang sama.
 */
export async function queryNetworkItemAggs(
  filters: SqlFilterOpts,
  week: string,
  monthKeys: string[],
  itemIds: number[],
): Promise<NetworkItemAgg[]> {
  if (monthKeys.length === 0 || itemIds.length === 0) return [];
  const f = buildSqlFilters(filters);
  const rows = await withStatementTimeout((tx) => tx.$queryRaw<NetworkItemRawRow[]>`
    WITH scoped AS (
      SELECT
        ir."itemId" as "itemId",
        ir."outletId" as "outletId",
        ir."satuan" as "satuan",
        ir."qtyDeviasi" as "qtyDeviasi",
        ir."qtyBom" as "qtyBom",
        sf."monthKey" as "monthKey"
      FROM "InventoryRecord" ir
      JOIN "SourceFile" sf ON ir."sourceFileId" = sf.id
      WHERE ir."weekLabel" = ${week}
        AND sf."monthKey" IN (${Prisma.join(monthKeys)})
        AND ir."itemId" IN (${Prisma.join(itemIds)})
        ${f}
    ),
    per_month AS (
      SELECT "itemId", "outletId", "monthKey",
             SUM("qtyDeviasi") as "qtyDev",
             SUM(ABS("qtyBom")) as "qtyBom"
      FROM scoped
      GROUP BY "itemId", "outletId", "monthKey"
    ),
    sig AS (
      SELECT "itemId", "outletId",
             COALESCE(string_agg(DISTINCT "satuan", '|' ORDER BY "satuan"), '') as "satuanSig"
      FROM scoped
      GROUP BY "itemId", "outletId"
    ),
    poi AS (
      SELECT "itemId", "outletId",
             SUM(ABS("qtyDev")) as "absQtyDev",
             SUM("qtyBom") as "qtyBom",
             COUNT(*) as "periods"
      FROM per_month
      GROUP BY "itemId", "outletId"
    )
    SELECT
      poi."itemId" as "itemId",
      i.name as "item",
      o.code as "outletCode",
      o.area as "outletArea",
      sig."satuanSig" as "satuanSig",
      poi."absQtyDev" as "absQtyDev",
      poi."qtyBom" as "qtyBom",
      poi."periods" as "periods"
    FROM poi
    JOIN sig ON sig."itemId" = poi."itemId" AND sig."outletId" = poi."outletId"
    JOIN "Item" i ON poi."itemId" = i.id
    JOIN "Outlet" o ON poi."outletId" = o.id
  `);
  return rows
    .map((r) => ({
      itemId: toNum(r.itemId),
      item: r.item,
      outletCode: r.outletCode,
      outletArea: r.outletArea,
      satuanSig: r.satuanSig ?? '',
      absQtyDev: toNum(r.absQtyDev),
      qtyBom: toNum(r.qtyBom),
      periods: toNum(r.periods),
    }))
    .filter((r) => r.periods > 0);
}

// ------------------------------------------------------------
// Q5 — (outlet) jaringan — konteks trial + median level outlet
// ------------------------------------------------------------

interface NetworkOutletRawRow {
  outletCode: string;
  area: string | null;
  wasteNom: number | bigint | null;
  susutNom: number | bigint | null;
  trialNom: number | bigint | null;
  trialCovered: boolean | null;
  absQtyDev: number | bigint | null;
  qtyBom: number | bigint | null;
  months: number | bigint | null;
  sales: number | bigint | null;
}

/**
 * Satu baris per outlet dalam scope filter. Sales = Σ MODE bulanan
 * (join OutletPeriodSales — idiom network/query.ts; bulan tanpa
 * baris sales tidak menyumbang). trialCovered = outlet punya ≥1
 * baris nominalTrial non-NULL dalam jendela — syarat populasi
 * Trial-to-Sales (COVERAGE-SPLIT: NULL ≠ nol — outlet tanpa
 * data trial TIDAK ikut median trial/sales walaupun sales-nya ada).
 */
export async function queryNetworkOutlets(
  filters: SqlFilterOpts,
  week: string,
  months: WindowMonthRow[],
): Promise<NetworkOutletAgg[]> {
  if (months.length === 0) return [];
  const monthKeys = months.map((m) => m.monthKey);
  const monthLabels = months.map((m) => m.monthLabel);
  const f = buildSqlFilters(filters);
  const rows = await withStatementTimeout((tx) => tx.$queryRaw<NetworkOutletRawRow[]>`
    WITH months AS (
      SELECT unnest(ARRAY[${Prisma.join(monthKeys)}]::text[]) as "monthKey",
             unnest(ARRAY[${Prisma.join(monthLabels)}]::text[]) as "monthLabel"
    ),
    agg AS (
      SELECT
        o.code as "outletCode",
        o.area as "area",
        COALESCE(SUM(ABS(ir."nominalWaste")) FILTER (WHERE ir."nominalWaste" IS NOT NULL), 0) as "wasteNom",
        COALESCE(SUM(ABS(ir."nominalSusut")) FILTER (WHERE ir."nominalSusut" IS NOT NULL), 0) as "susutNom",
        COALESCE(SUM(ABS(ir."nominalTrial")) FILTER (WHERE ir."nominalTrial" IS NOT NULL), 0) as "trialNom",
        COALESCE(BOOL_OR(ir."nominalTrial" IS NOT NULL), false) as "trialCovered",
        COALESCE(SUM(ABS(ir."qtyDeviasi")), 0) as "absQtyDev",
        COALESCE(SUM(ABS(ir."qtyBom")), 0) as "qtyBom",
        COUNT(DISTINCT sf."monthKey") as "months"
      FROM "InventoryRecord" ir
      JOIN "SourceFile" sf ON ir."sourceFileId" = sf.id
      JOIN "Outlet" o ON ir."outletId" = o.id
      WHERE ir."weekLabel" = ${week}
        AND sf."monthKey" IN (SELECT "monthKey" FROM months)
        ${f}
      GROUP BY o.code, o.area
    ),
    sales AS (
      SELECT o.code as "outletCode", SUM(ops."salesMode") as sales
      FROM "OutletPeriodSales" ops
      JOIN "Outlet" o ON ops."outletId" = o.id
      JOIN months m2 ON m2."monthLabel" = ops."monthLabel"
      WHERE ops."weekLabel" = ${week}
      GROUP BY o.code
    )
    SELECT
      a."outletCode", a.area,
      a."wasteNom", a."susutNom", a."trialNom",
      COALESCE(a."trialCovered", false) as "trialCovered",
      a."absQtyDev", a."qtyBom", a."months",
      s.sales as "sales"
    FROM agg a
    LEFT JOIN sales s ON s."outletCode" = a."outletCode"
  `);
  return rows.map((r) => ({
    outletCode: r.outletCode,
    area: r.area,
    wasteNom: toNum(r.wasteNom),
    susutNom: toNum(r.susutNom),
    trialNom: toNum(r.trialNom),
    trialCovered: r.trialCovered === true,
    absQtyDev: toNum(r.absQtyDev),
    qtyBom: toNum(r.qtyBom),
    sales: r.sales == null ? null : toNum(r.sales),
    months: toNum(r.months),
  }));
}

// ------------------------------------------------------------
// Outlet identity (route guard + payload)
// ------------------------------------------------------------

export async function queryOutletIdentity(outletCode: string): Promise<{
  code: string; name: string | null; area: string | null; outletId: number;
} | null> {
  const rows = await withStatementTimeout((tx) => tx.$queryRaw<{
    id: number | bigint; code: string; name: string | null; area: string | null;
  }[]>`
    SELECT id, code, name, area FROM "Outlet" WHERE code = ${outletCode} LIMIT 1
  `);
  if (rows.length === 0) return null;
  return {
    code: rows[0].code,
    name: rows[0].name,
    area: rows[0].area,
    outletId: toNum(rows[0].id),
  };
}

// ============================================================
//  BATCH — Identitas Resto Multi-Outlet (query layer)
//  --------------------------------------------------------
//  Optimasi inti spec multi-outlet (catatan teknis A): SATU
//  permintaan untuk N outlet TIDAK boleh menjalankan pipeline
//  tunggal N kali — kelima kelompok query diagregasi ulang pada
//  grain yang menyertakan outlet supaya jumlah round-trip TIDAK
//  bertambah:
//
//    B1 outletIdentities — identitas N outlet SATU round-trip
//                          (guard route: kode tak dikenal → 400).
//    B2 itemPeriodsBatch — (outlet × item × bulan) SEMUA outlet
//                          terpilih SATU query — Q2 diperluas
//                          GROUP BY outlet (kolom + ekspresi
//                          AGREGAT identik Q2, tanpa duplikasi
//                          semantik).
//    B3 outletPeriods    — (outlet × bulan) SEMUA outlet terpilih
//       (batch)            SATU query — Q3 diperluas: months CROSS
//                          JOIN outlets terpilih, LEFT JOIN agg +
//                          sales per outlet (bulan tanpa data tetap
//                          muncul per outlet — timeline jujur).
//    Q4 networkItemAggs  — TETAP SATU query untuk UNION item top-
//                          deviasi seluruh outlet terpilih
//                          (itemId IN (...) — set-based), scope
//                          filter global tidak berubah.
//    Q5 networkOutlets   — TETAP SATU query, populasi scope filter
//                          PENUH (bukan hanya outlet terpilih) —
//                          pembanding jaringan tidak menyusut karena
//                          user memilih beberapa resto (median
//                          jaringan/area tetap populasi asli).
//
//  Semua invariant single-mode dipertahankan verbatim: GRAIN-SYNC
//  (Σ bertanda per (outlet×item×bulan) → ABS → Σ bulan), UNIT-SYNC
//  (satuanSig per outlet×item×bulan), COVERAGE-SPLIT (NULL ≠ nol),
//  tanda konvensi Excel (negatif = LOSS), FOCUS-EXCLUDE diterapkan
//  DI COMPUTE per outlet (population jaringan penuh dikirim ke
//  setiap compute; compute membuang outlet fokusnya sendiri).
// ============================================================

/** Identitas banyak outlet SATU round-trip (guard route batch). */
export async function queryOutletIdentities(
  outletCodes: string[],
): Promise<Array<{ code: string; name: string | null; area: string | null; outletId: number }>> {
  if (outletCodes.length === 0) return [];
  const rows = await withStatementTimeout((tx) => tx.$queryRaw<{
    id: number | bigint; code: string; name: string | null; area: string | null;
  }[]>`
    SELECT id, code, name, area FROM "Outlet"
    WHERE code IN (${Prisma.join(outletCodes)})
  `);
  return rows.map((r) => ({
    code: r.code,
    name: r.name,
    area: r.area,
    outletId: toNum(r.id),
  }));
}

// ------------------------------------------------------------
// COMPARE — resolusi nama item (guard route Bandingkan Item)
// ------------------------------------------------------------

/**
 * Identitas item berdasarkan NAMA — guard /api/identitas-resto/
 * compare: nama tak dikenal → 400 di route (bukan hasil ter-cache
 * dengan item diam-diam hilang — idem guard outlet batch). Nama
 * dipakai sebagai kunci mode compare karena autocomplete klien
 * bekerja pada nama (item-search tidak mengirim id); idem
 * item-trend (itemName param). Case-insensitive tidak dilakukan:
 * nama dari autocomplete = nama persis di tabel.
 */
export async function queryItemsByName(
  itemNames: string[],
): Promise<Array<{ itemId: number; name: string }>> {
  if (itemNames.length === 0) return [];
  const rows = await withStatementTimeout((tx) => tx.$queryRaw<{
    itemId: number | bigint; name: string;
  }[]>`
    SELECT id as "itemId", name FROM "Item"
    WHERE name IN (${Prisma.join(itemNames)})
  `);
  return rows.map((r) => ({ itemId: toNum(r.itemId), name: r.name }));
}

/** Q2-batch — grain (outlet × item × bulan), agregat identik Q2.
 *  `itemIds` (opsional) mempersempit ke item terpilih mode
 *  Bandingkan Item — filter SET-BASED pada query yang sama (tanpa
 *  round-trip tambahan); omit = seluruh item outlet (batch mode). */
export async function queryOutletItemPeriodsBatch(
  outletCodes: string[],
  week: string,
  monthKeys: string[],
  itemIds?: number[],
): Promise<Array<ItemPeriodAgg & { outletCode: string }>> {
  if (outletCodes.length === 0 || monthKeys.length === 0) return [];
  const itemFilter = itemIds && itemIds.length > 0
    ? Prisma.sql`AND ir."itemId" IN (${Prisma.join(itemIds)})`
    : Prisma.empty;
  const rows = await withStatementTimeout((tx) => tx.$queryRaw<(ItemPeriodRawRow & { outletCode: string })[]>`
    SELECT
      o.code as "outletCode",
      ir."itemId" as "itemId",
      i.name as "item",
      MAX(ir."satuan") as "satuan",
      COALESCE(string_agg(DISTINCT ir."satuan", '|' ORDER BY ir."satuan"), '') as "satuanSig",
      sf."monthKey" as "monthKey",
      MIN(sf."monthLabel") as "monthLabel",
      SUM(ir."qtyDeviasi") as "qtyDev",
      SUM(ir."qtyLossSurplus") as "nls",
      COALESCE(SUM(ABS(ir."qtyDeviasi")), 0) as "absQtyDev",
      COALESCE(SUM(ABS(ir."qtyBom")), 0) as "qtyBom",
      COALESCE(SUM(ABS(ir."nominalWaste")) FILTER (WHERE ir."nominalWaste" IS NOT NULL), 0) as "wasteNom",
      COALESCE(SUM(ABS(ir."nominalSusut")) FILTER (WHERE ir."nominalSusut" IS NOT NULL), 0) as "susutNom",
      COALESCE(SUM(ABS(ir."nominalTrial")) FILTER (WHERE ir."nominalTrial" IS NOT NULL), 0) as "trialNom",
      COALESCE(SUM(ABS(ir."qtyWaste")) FILTER (WHERE ir."qtyWaste" IS NOT NULL), 0) as "wasteQty",
      COALESCE(SUM(ABS(ir."qtySusut")) FILTER (WHERE ir."qtySusut" IS NOT NULL), 0) as "susutQty",
      COALESCE(SUM(ABS(ir."qtyTrial")) FILTER (WHERE ir."qtyTrial" IS NOT NULL), 0) as "trialQty",
      COUNT(*) as "rowCount"
    FROM "InventoryRecord" ir
    JOIN "SourceFile" sf ON ir."sourceFileId" = sf.id
    JOIN "Item" i ON ir."itemId" = i.id
    JOIN "Outlet" o ON ir."outletId" = o.id
    WHERE ir."weekLabel" = ${week}
      AND sf."monthKey" IN (${Prisma.join(monthKeys)})
      AND o.code IN (${Prisma.join(outletCodes)})
      ${itemFilter}
    GROUP BY o.code, ir."itemId", i.name, sf."monthKey"
    ORDER BY o.code ASC, sf."monthKey" DESC
  `);
  return rows.map((r) => ({
    outletCode: r.outletCode,
    itemId: toNum(r.itemId),
    item: r.item,
    satuan: r.satuan,
    satuanSig: r.satuanSig ?? '',
    monthKey: r.monthKey,
    monthLabel: r.monthLabel,
    qtyDev: toNum(r.qtyDev),
    nls: r.nls == null ? null : toNum(r.nls),
    absQtyDev: toNum(r.absQtyDev),
    qtyBom: toNum(r.qtyBom),
    wasteNom: toNum(r.wasteNom),
    susutNom: toNum(r.susutNom),
    trialNom: toNum(r.trialNom),
    wasteQty: toNum(r.wasteQty),
    susutQty: toNum(r.susutQty),
    trialQty: toNum(r.trialQty),
    rowCount: toNum(r.rowCount),
  }));
}

/** Q3-batch — grain (outlet × bulan); bulan tanpa data TETAP muncul
 *  per outlet (months CROSS JOIN outlets → LEFT JOIN agg/sales). */
export async function queryOutletPeriodsBatch(
  outletCodes: string[],
  week: string,
  months: WindowMonthRow[],
): Promise<Array<OutletPeriodAgg & { outletCode: string }>> {
  if (outletCodes.length === 0 || months.length === 0) return [];
  const monthKeys = months.map((m) => m.monthKey);
  const monthLabels = months.map((m) => m.monthLabel);
  const rows = await withStatementTimeout((tx) => tx.$queryRaw<(OutletPeriodRawRow & { outletCode: string })[]>`
    WITH months AS (
      SELECT unnest(ARRAY[${Prisma.join(monthKeys)}]::text[]) as "monthKey",
             unnest(ARRAY[${Prisma.join(monthLabels)}]::text[]) as "monthLabel"
    ),
    sel AS (
      SELECT code FROM "Outlet" WHERE code IN (${Prisma.join(outletCodes)})
    ),
    agg AS (
      SELECT
        o.code as "outletCode",
        sf."monthKey" as "monthKey",
        MIN(sf."monthLabel") as "monthLabel",
        COALESCE(SUM(CASE WHEN ir."nominalLossSurplus" < 0 THEN ABS(ir."nominalLossSurplus") ELSE 0 END), 0) as "lossNominal",
        COALESCE(SUM(CASE WHEN ir."nominalLossSurplus" > 0 THEN ir."nominalLossSurplus" ELSE 0 END), 0) as "surplusNominal",
        COALESCE(SUM(ABS(ir."nominalWaste")) FILTER (WHERE ir."nominalWaste" IS NOT NULL), 0) as "wasteNom",
        COALESCE(SUM(ABS(ir."nominalSusut")) FILTER (WHERE ir."nominalSusut" IS NOT NULL), 0) as "susutNom",
        COALESCE(SUM(ABS(ir."nominalTrial")) FILTER (WHERE ir."nominalTrial" IS NOT NULL), 0) as "trialNom",
        COALESCE(BOOL_OR(ir."nominalWaste" IS NOT NULL), false) as "wasteCovered",
        COALESCE(BOOL_OR(ir."nominalSusut" IS NOT NULL), false) as "susutCovered",
        COALESCE(BOOL_OR(ir."nominalTrial" IS NOT NULL), false) as "trialCovered",
        COALESCE(SUM(ABS(ir."qtyDeviasi")), 0) as "absQtyDev",
        COALESCE(SUM(ABS(ir."qtyBom")), 0) as "qtyBom",
        COALESCE(SUM(ABS(ir."nominalDeviasi")), 0) as "absNomDev",
        COUNT(DISTINCT ir."itemId") as "itemsWithData",
        COUNT(ir.id) as "rowCount"
      FROM "InventoryRecord" ir
      JOIN "SourceFile" sf ON ir."sourceFileId" = sf.id
      JOIN "Outlet" o ON ir."outletId" = o.id
      WHERE ir."weekLabel" = ${week}
        AND sf."monthKey" IN (SELECT "monthKey" FROM months)
        AND o.code IN (SELECT code FROM sel)
      GROUP BY o.code, sf."monthKey"
    ),
    sales AS (
      SELECT o.code as "outletCode", ops."monthLabel" as "monthLabel", MAX(ops."salesMode") as sales
      FROM "OutletPeriodSales" ops
      JOIN "Outlet" o ON ops."outletId" = o.id
      WHERE ops."weekLabel" = ${week}
        AND o.code IN (SELECT code FROM sel)
      GROUP BY o.code, ops."monthLabel"
    )
    SELECT
      sel.code as "outletCode",
      m."monthKey" as "monthKey",
      m."monthLabel" as "monthLabel",
      COALESCE(a."lossNominal", 0) as "lossNominal",
      COALESCE(a."surplusNominal", 0) as "surplusNominal",
      COALESCE(a."wasteNom", 0) as "wasteNom",
      COALESCE(a."susutNom", 0) as "susutNom",
      COALESCE(a."trialNom", 0) as "trialNom",
      COALESCE(a."wasteCovered", false) as "wasteCovered",
      COALESCE(a."susutCovered", false) as "susutCovered",
      COALESCE(a."trialCovered", false) as "trialCovered",
      COALESCE(a."absQtyDev", 0) as "absQtyDev",
      COALESCE(a."qtyBom", 0) as "qtyBom",
      COALESCE(a."absNomDev", 0) as "absNomDev",
      COALESCE(a."itemsWithData", 0) as "itemsWithData",
      s.sales as "sales"
    FROM months m
    CROSS JOIN sel
    LEFT JOIN agg a ON a."outletCode" = sel.code AND a."monthKey" = m."monthKey"
    LEFT JOIN sales s ON s."outletCode" = sel.code AND s."monthLabel" = m."monthLabel"
    ORDER BY sel.code ASC, m."monthKey" ASC
  `);
  return rows.map((r) => ({
    outletCode: r.outletCode,
    monthKey: r.monthKey,
    monthLabel: r.monthLabel,
    lossNominal: toNum(r.lossNominal),
    surplusNominal: toNum(r.surplusNominal),
    wasteNom: toNum(r.wasteNom),
    susutNom: toNum(r.susutNom),
    trialNom: toNum(r.trialNom),
    wasteCovered: r.wasteCovered === true,
    susutCovered: r.susutCovered === true,
    trialCovered: r.trialCovered === true,
    absQtyDev: toNum(r.absQtyDev),
    qtyBom: toNum(r.qtyBom),
    absNomDev: toNum(r.absNomDev),
    itemsWithData: toNum(r.itemsWithData),
    sales: r.sales == null ? null : toNum(r.sales),
    hasData: toNum(r.itemsWithData) > 0,
  }));
}
