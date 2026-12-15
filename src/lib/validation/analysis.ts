// ============================================================
//  Route-specific schemas — analysis & explore family.
//  GODSPLIT-W1-A: moved verbatim from the monolithic
//  src/lib/validation.ts (483 LOC). One schema per consumer route:
//  /api/analysis, /api/drilldown, /api/outlet-items,
//  /api/item-history, /api/recommendations, /api/pareto,
//  /api/change-analysis (+/items), /api/item-trend.
//  HEATMAP-REMOVE: heatmapQuerySchema (/api/area-item-heatmap + /cell-detail)
//  was deleted together with both routes.
// ============================================================
import { z } from 'zod';
import {
  noControlChars,
  monthLabelSchema,
  multiMonthLabelSchema,
  weekLabelSchema,
  compareWeekSchema,
  areaSchema,
  kelompokSchema,
  outletCodeSchema,
  itemNameSchema,
  picSchema,
  limitSchema,
  cursorSchema,
} from './shared';
// IDENTITAS-BATCH: batas jumlah outlet — dari modul PURE shared
// (zero imports — aman untuk graph validasi; bukan value-import
// barrel queries yang menyeret rantai server).
import { IDENTITAS_BATCH_MAX_OUTLETS, ITEM_COMPARE_MAX_ITEMS } from '@/lib/queries/identitas-resto/shared';

// /api/analysis?month=&week=&compareWeek=&area=&kelompok=&outlet=&item=&pic=
export const analysisQuerySchema = z.object({
  month: monthLabelSchema,
  week: weekLabelSchema,
  compareWeek: compareWeekSchema,
  area: areaSchema,
  kelompok: kelompokSchema,
  outlet: outletCodeSchema,
  item: itemNameSchema,
  pic: picSchema,
});

// /api/drilldown?outletCode=&itemName=&weekLabel=&monthLabel=&area=&kelompok=&pic=&limit=&cursor=
// FIX (BUG-2-b / BUG-1-c #9): area/kelompok/pic were read raw from
// searchParams in the route (the schema here silently STRIPPED them as
// unknown keys — zod object default) → a 1000-char kelompok reached
// resolveKelompokOutletCodes' SQL unvalidated. Added with the same optional
// bounded shapes the other filter routes use (areaSchema ≤50 /
// kelompokSchema ≤50 / picSchema ≤100).
export const drilldownQuerySchema = z.object({
  outletCode: outletCodeSchema,
  itemName: itemNameSchema,
  weekLabel: weekLabelSchema,
  // FIX (WASTE-DRILL): single label OR comma-separated multi-month list —
  // the Waste tab's window drill passes the same-week window's months so
  // the drawer records match the window aggregates the cards display.
  // Route body splits + resolves + WHERE IN each element (P2-12); the
  // union here just lets the documented multi-period value through the gate.
  monthLabel: z.union([monthLabelSchema, multiMonthLabelSchema]),
  area: areaSchema,
  kelompok: kelompokSchema,
  pic: picSchema,
  limit: limitSchema,
  cursor: cursorSchema,
});

// /api/outlet-items?outletCode=&month=&week=&compareWeek=
export const outletItemsQuerySchema = z.object({
  outletCode: z.string().min(1).max(50), // required
  month: monthLabelSchema,
  week: weekLabelSchema,
  compareWeek: compareWeekSchema,
  compareMonth: monthLabelSchema,
});

// /api/item-history?outletCode=&itemName=&month=&week=
export const itemHistoryQuerySchema = z.object({
  outletCode: z.string().min(1).max(50), // required
  itemName: z.string().min(1).max(200), // required
  month: monthLabelSchema,
  week: weekLabelSchema,
});

// /api/recommendations?month=&week=&prevWeek=&prevMonth=&limit=&area=&kelompok=&outletCode=&pic=
export const recommendationsQuerySchema = z.object({
  month: monthLabelSchema,
  week: weekLabelSchema,
  prevWeek: weekLabelSchema,
  prevMonth: monthLabelSchema,
  limit: limitSchema,
  area: areaSchema,
  kelompok: kelompokSchema,
  outletCode: outletCodeSchema,
  pic: picSchema,
});

// /api/pareto?month=&week=&area=&kelompok=&pic=&parentDim=&childDim=
// FIX (AUDIT7-BE-4): was reading raw url.searchParams.get() with no Zod
// validation — inconsistent with /api/analysis + /api/recommendations.
// parentDim + childDim included for forward-compat with the multi-nesting
// feature (AUDIT7-BE-1 — backend not yet implemented). Strict enum prevents
// arbitrary strings from reaching downstream SQL/JS consumers.
export const paretoQuerySchema = z.object({
  month: monthLabelSchema,
  week: weekLabelSchema,
  area: areaSchema,
  kelompok: kelompokSchema,
  pic: picSchema,
  parentDim: z.enum(['item', 'outlet', 'area', 'kelompok', 'pic']).optional(),
  childDim: z.enum(['item', 'outlet', 'area', 'kelompok', 'pic']).optional(),
});

// /api/early-warning?month=&week=&area=&kelompok=&outlet=&item=&pic=
// (EW-1..EW-4 — Movers/Delta Ranking, Twin Resto, Elastisitas
// Deviasi, Momentum Deviasi). Same filter family as /api/analysis.
export const earlyWarningQuerySchema = z.object({
  month: monthLabelSchema,
  week: weekLabelSchema,
  area: areaSchema,
  kelompok: kelompokSchema,
  outlet: outletCodeSchema,
  item: itemNameSchema,
  pic: picSchema,
});

// /api/price-analysis?month=&week=&area=&kelompok=&outlet=&item=&pic=
// (PRICE-ANALYSIS — Analisa Harga Implisit × Dampak Kuantitas:
// harga implisit per item = Σ|nominalDeviasi| ÷ Σ|qtyDeviasi|,
// liga harga, tier tercile, elastisitas lintas item). Same filter
// family as /api/analysis + /api/early-warning.
export const priceAnalysisQuerySchema = z.object({
  month: monthLabelSchema,
  week: weekLabelSchema,
  area: areaSchema,
  kelompok: kelompokSchema,
  outlet: outletCodeSchema,
  item: itemNameSchema,
  pic: picSchema,
});

// /api/identitas-resto?month=&week=&outlet=&area=&kelompok=&pic=
// (IDENTITAS RESTO — Restaurant Operational Identity / Outlet
// Fingerprint: kebiasaan deviasi per item, profil W/S/T, benchmark
// item × unit sama, habit vs anomaly via Z-Score historis LAMA,
// evolusi karakteristik. `outlet` WAJIB — sidik jari per-outlet;
// filter lain = scope populasi jaringan, keluarga yang sama
// dengan /api/analysis. `item` TIDAK ada: outlet tidak discope
// per item — konsisten dengan tab Resto/Peer yang mengabaikannya.)
export const identitasRestoQuerySchema = z.object({
  month: monthLabelSchema,
  week: weekLabelSchema,
  outlet: outletCodeSchema,
  area: areaSchema,
  kelompok: kelompokSchema,
  pic: picSchema,
});

// /api/identitas-resto/batch?month=&week=&outlets=A,B,C&area=&kelompok=&pic=
// (IDENTITAS MULTI-OUTLET — sidik jari N outlet dalam SATU pipeline:
// window/jaringan diambil sekali, perhitungan per outlet tetap
// terpisah via mesin komputasi yang sama). `outlets` = daftar kode
// outlet dipisah koma — bentuk idem multiMonthLabelSchema (WASTE-
// DRILL): regex daftar + gate kontrol-char per elemen SEKALI di
// level string penuh (cache-key poisoning C4 dicegak noControlChars).
// Batas jumlah: 1..IDENTITAS_BATCH_MAX_OUTLETS (route memvalidasi
// eksistensi SEMUA kode — guard AUDIT-002-EW-4 → 400, bukan hasil
// kosong ter-cache). `item` TIDAK ada — idem route tunggal.
export const identitasRestoBatchQuerySchema = z.object({
  month: monthLabelSchema,
  week: weekLabelSchema,
  outlets: z.string()
    .min(1)
    .max(2000)
    .regex(
      /^[A-Za-z0-9.]+(\s*,\s*[A-Za-z0-9.]+)*$/,
      'outlets: daftar kode outlet dipisah koma (alfanumerik + titik)',
    )
    .refine(noControlChars)
    .refine(
      (v) => {
        const codes = v.split(',').map((s) => s.trim()).filter(Boolean);
        return codes.length >= 1 && codes.length <= IDENTITAS_BATCH_MAX_OUTLETS;
      },
      `outlets: 1-${IDENTITAS_BATCH_MAX_OUTLETS} kode outlet per permintaan`,
    )
    .optional(),
  area: areaSchema,
  kelompok: kelompokSchema,
  pic: picSchema,
});

// /api/identitas-resto/compare?month=&week=&items=A|B|C&outlets=X,Y&area=&kelompok=&pic=
// (IDENTITAS BANDINGKAN ITEM — item KHUSUS terpilih user dibandingkan
// lintas resto/area terpilih; kebiasaan per sel via mesin bagian B,
// benchmark per sel via logika bagian D — dipakai ulang). `items`
// = daftar NAMA ITEM dipisah PIPE '|' — bukan koma: nama item bisa
// mengandung koma ("TEH BOTOL, 250ML"); pipe tidak muncul pada nama
// item (string_agg satuanSig memakainya sebagai delimiter internal
// dan sudah dibersihkan dari input user). Gate kontrol-char pada
// string penuh (cache-key poisoning C4). Batas jumlah:
// 1..ITEM_COMPARE_MAX_ITEMS (route memvalidasi eksistensi SEMUA
// nama via Item table — guard → 400, bukan hasil ter-cache dengan
// item diam-diam hilang).
export const identitasItemCompareQuerySchema = z.object({
  month: monthLabelSchema,
  week: weekLabelSchema,
  items: z.string()
    .min(1)
    .max(4000)
    .refine(noControlChars)
    .refine(
      (v) => {
        const names = v.split('|').map((s) => s.trim()).filter(Boolean);
        return names.length >= 1 && names.length <= ITEM_COMPARE_MAX_ITEMS;
      },
      `items: 1-${ITEM_COMPARE_MAX_ITEMS} nama item per permintaan (dipisah |)`,
    )
    .refine(
      (v) => v.split('|').every((s) => s.trim().length >= 1 && s.trim().length <= 200),
      'items: setiap nama item 1-200 karakter',
    ),
  outlets: z.string()
    .min(1)
    .max(2000)
    .regex(
      /^[A-Za-z0-9.]+(\s*,\s*[A-Za-z0-9.]+)*$/,
      'outlets: daftar kode outlet dipisah koma (alfanumerik + titik)',
    )
    .refine(noControlChars)
    .refine(
      (v) => {
        const codes = v.split(',').map((s) => s.trim()).filter(Boolean);
        return codes.length >= 1 && codes.length <= IDENTITAS_BATCH_MAX_OUTLETS;
      },
      `outlets: 1-${IDENTITAS_BATCH_MAX_OUTLETS} kode outlet per permintaan`,
    ),
  area: areaSchema,
  kelompok: kelompokSchema,
  pic: picSchema,
});

// /api/change-analysis?month=&week=&kelompok=  (CHANGE-1 — lens "Perubahan")
export const changeAnalysisQuerySchema = z.object({
  month: monthLabelSchema,
  week: weekLabelSchema,
  kelompok: kelompokSchema,
});

// /api/change-analysis/items?month=&week=&kelompok=&outletCode=
export const changeAnalysisItemsQuerySchema = changeAnalysisQuerySchema.extend({
  outletCode: outletCodeSchema,
});

// /api/item-trend GET query params (TREND-BACKEND — per-item QTY fluctuation
// timeline across ALL periods). `month` + `week` are optional and used only
// for the cache key (the query itself returns ALL periods for the item).
// `metric` selects which QTY to Z-Score on (default: qtyDeviasi).
export const itemTrendQuerySchema = z.object({
  // FIX (BUGHUNT-A2): month + itemName lacked the control-char gate — a
  // control char in either would collide with the real value's cache key
  // after sanitizeKeyPart (see noControlChars export note).
  month: z.string().min(3).max(50).refine(noControlChars).optional(),
  week: weekLabelSchema,
  itemName: z.string().min(1).max(200).refine(noControlChars),
  metric: z.enum(['qtyDeviasi', 'qtyWaste', 'qtySusut', 'qtyTrial']).optional(),
  area: areaSchema,
  kelompok: kelompokSchema,
  outlet: outletCodeSchema,
  pic: picSchema,
}).strict();
