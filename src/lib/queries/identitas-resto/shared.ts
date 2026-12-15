// ============================================================
//  Identitas Resto (Outlet Fingerprint) — shared constants + types
//  --------------------------------------------------------
//  "Identitas Operasional Restoran" — profil perilaku satu outlet
//  lintas periode: kebiasaan deviasi per item, komposisi
//  Waste/Susut/Trial, benchmark vs resto lain (item × unit sama),
//  habit vs anomaly (Z-Score historis — engine LAMA dipakai ulang),
//  dan evolusi karakteristik per periode.
//
//  PURE module (zero imports — client-safe, unit-testable):
//  components import types/constants from HERE directly, never
//  from the barrel (BUNDLE-SAFE PRICE-1 rule — a value import of
//  the barrel drags the server-only chain query-cache → swr →
//  background-scheduler 'after' into the client graph).
//
//  Disiplin periode (historical-baseline.ts): WEEK adalah snapshot
//  KUMULATIF MTD — satu-satunya perbandingan historis yang sah
//  adalah weekLabel yang SAMA lintas bulan. Satu "periode" di
//  modul ini = satu bulan pada weekLabel terpilih.
// ============================================================

// ------------------------------------------------------------
// Window + limits
// ------------------------------------------------------------

/**
 * Jendela bulan untuk sidik jari. 12 bulan (nilai yang sama dengan
 * DEEP_REPORT_WINDOW_MONTHS — jalur laporan dalam yang sudah ada),
 * BUKAN 5 bulan interaktif: identitas operasional butuh riwayat
 * panjang; 5 titik same-week tidak cukup membedakan "kebiasaan"
// *  dari "kejadian". Jangan diubah tanpa membump CACHE_KEY_SCHEMA_VERSION.
 */
export const IDENTITAS_WINDOW_MONTHS = 12;

/** Baris tabel kebiasaan yang dikirim ke klien (Top-N; sisanya
 *  diringkas — payload tetap kecil, tabel tetap terbaca). */
export const HABITS_TABLE_LIMIT = 15;

/** Item yang dibenchmarkkan (diambil dari top deviasi outlet). */
export const BENCHMARK_TOP_ITEMS = 8;

/**
 * Batas jumlah outlet per permintaan BATCH (Identitas Multi-Outlet).
 * 30 = kompromi: cukup untuk satu area penuh / lintas-area kecil,
 * sambil menjaga payload (30 × payload identitas ≈ ratusan KB) dan
 * durasi komputasi tetap dalam anggaran route (maxDuration 60s).
 * Query layer tetap set-based (jumlah round-trip TIDAK bertambah
 * dengan jumlah outlet — batch spec A: "jangan memanggil API lama
 * berulang kali"). Jangan diubah tanpa membump CACHE_KEY_SCHEMA_VERSION
 * (nilai ikut cache key via panjang daftar outlet — extra.outlets).
 */
export const IDENTITAS_BATCH_MAX_OUTLETS = 30;

/**
 * Batas jumlah item per permintaan Bandingkan Item (Identitas
 * Compare). 12 = kompromi: cukup untuk satu keluarga item penuh
 * (mis. semua varian minyak/bahan pokok yang dicurigai), sambil
 * menjaga payload tetap terbaca (grid N item × M outlet; 12 × 30
 * sel = 360 baris tabel) dan durasi komputasi dalam anggaran
 * route (Q4 network mengambil SEMUA item terpilih sekaligus —
 * set-based, jumlah round-trip tetap konstan). Jangan diubah
 * tanpa membump CACHE_KEY_SCHEMA_VERSION (nilai ikut cache key
 * via panjang daftar item — extra.items).
 */
export const ITEM_COMPARE_MAX_ITEMS = 12;

// ------------------------------------------------------------
// Thresholds — SEMUA berbasis aturan yang sudah ada (tidak ada
// ambang baru tanpa dasar; dasarnya dicantumkan per konstanta).
// ------------------------------------------------------------

/**
 * Periode minimum DENGAN DATA sebelum sebuah item boleh
 * diklasifikasikan "punya kebiasaan". < 2 → BELUM CUKUP DATA
 * (satu titik bukan pola). Dasar: ambang minimum statistik
 * deskriptif (n ≥ 2) — sama dengan syarat minimum transisi
 * pertama di persistence.ts (matriks transisi baru dihitung
 * dari pasangan bulan pertama).
 */
export const HABIT_MIN_COVERAGE = 2;

/**
 * Batas saham arah untuk "dominan": arah (defisit/surplus) dianggap
 * dominan bila ≥ 75% dari periode berviasi menunjuk arah itu; di
 * bawahnya kedua arah muncul → FLUKTUATIF. 0.75 = konvensi
 * mayoritas kuat (3 dari 4) — satu angka yang sama juga
 * mendefinisikan KONSISTEN.
 */
export const DIRECTION_DOMINANT_SHARE = 0.75;

/**
 * KONSISTEN (bukan sekadar BERULANG): deviasi muncul pada ≥ 75%
 * periode dengan data DAN satu arah dominan. Sama dengan
 * DIRECTION_DOMINANT_SHARE supaya "dominan" dan "konsisten" tidak
 * pernah bertentangan.
 */
export const KONSISTEN_FREQ_SHARE = 0.75;

/** Rasio naik tren |deviasi| (paruh akhir ÷ paruh awal) — disalin
 *  dari trend DETERIORATING di metrics/historical.ts (> 1.1). */
export const TREND_MENINGKAT_RATIO = 1.1;

/** Rasio turun tren — disalin dari trend IMPROVING (< 0.9). */
export const TREND_MEMBAIK_RATIO = 0.9;

/**
 * Resto pembanding minimum sebelum kesimpulan benchmark diberi
 * label LEMAH. Dasar: WASTE_RATE_LEAGUE_MIN_OUTLETS (5) — di bawah
 * 5 populasi, median/MAD robust "aritmetika, bukan bukti"
 * (komentar asli rate-league.ts).
 */
export const BENCHMARK_MIN_COMPARABLE = 5;

/** Ambang trial-share di atas median jaringan → DI_ATAS_JARINGAN.
 *  1.5× = BENCHMARK_AREA_FACTOR yang sudah ada (kelipatan area). */
export const TRIAL_VS_NETWORK_FACTOR = 1.5;

// ------------------------------------------------------------
// Domain types — input (SQL) rows
// ------------------------------------------------------------

/** Satu agregat (item × bulan) milik outlet fokus — grain tabel kebiasaan. */
export interface ItemPeriodAgg {
  item: string;
  itemId: number;
  satuan: string | null;
  /** Signature satuan DISTINCT item×bulan ini ('' = baris satuan NULL,
   *  'A|B' = campuran) — basis comparability benchmark (UNIT-SYNC).
   *  Deterministik: bagian terurut abjad, dipisah '|'. */
  satuanSig: string;
  monthKey: string;
  monthLabel: string;
  /** Σ qtyDeviasi (BERTANDA — negatif = LOSS, konvensi Excel). */
  qtyDev: number;
  /** Σ qtyLossSurplus BERTANDA (NET) — null bila semua baris NULL
   *  (arah per periode: NET dulu, fallback GROSS — computeDirection). */
  nls: number | null;
  /** Σ |qtyDeviasi|. */
  absQtyDev: number;
  /** Σ |qtyBom| — basis pemakaian teoretis (rumus DEV_BOM lama). */
  qtyBom: number;
  wasteNom: number;
  susutNom: number;
  trialNom: number;
  wasteQty: number;
  susutQty: number;
  trialQty: number;
  /** Baris record pada periode itu — periode "punya data" bila > 0. */
  rowCount: number;
}

/** Satu agregat (outlet × bulan). */
export interface OutletPeriodAgg {
  monthKey: string;
  monthLabel: string;
  /** Σ|NLS| atas baris NLS<0 — idiom lossNominal dashboard.ts. */
  lossNominal: number;
  /** Σ NLS atas baris NLS>0. */
  surplusNominal: number;
  wasteNom: number;
  susutNom: number;
  trialNom: number;
  /** Bulan ini punya ≥1 baris dengan nominalWaste IS NOT NULL —
   *  NULL ≠ nol (pipeline import toNum: sel kosong → NULL):
   *  covered=false berarti nilai waste bulan ini TIDAK TERBUKTI,
   *  bukan nol. Coverage per metrik INDEPENDEN (COVERAGE-SPLIT). */
  wasteCovered: boolean;
  susutCovered: boolean;
  trialCovered: boolean;
  absQtyDev: number;
  qtyBom: number;
  /** Σ|nominalDeviasi| (GROSS). */
  absNomDev: number;
  itemsWithData: number;
  /** MODE sales dari OutletPeriodSales — null bila tidak ada/sales 0. */
  sales: number | null;
  hasData: boolean;
}

/** Satu agregat (outlet × item) jaringan untuk benchmark.
 *  absQtyDev = Σ|Σ qtyDeviasi per bulan| (GRAIN-SYNC): peer
 *  diagregasi pada grain yang SAMA dengan outlet fokus — jumlah
 *  BERTANDA per (outlet×item×bulan) dulu, baru ABS, baru dijumlah
 *  lintas bulan (bukan SUM(ABS) per baris mentah). */
export interface NetworkItemAgg {
  item: string;
  itemId: number;
  outletCode: string;
  outletArea: string | null;
  /** Signature satuan DISTINCT (outlet×item, seluruh jendela) —
   *  identik dengan satuanSig outlet fokus → unit-comparable. */
  satuanSig: string;
  absQtyDev: number;
  qtyBom: number;
  /** Bulan dengan data untuk pasangan outlet×item ini. */
  periods: number;
}

/** Satu agregat outlet jaringan (konteks trial + median level outlet). */
export interface NetworkOutletAgg {
  outletCode: string;
  area: string | null;
  wasteNom: number;
  susutNom: number;
  trialNom: number;
  /** ≥1 baris nominalTrial non-NULL dalam jendela — syarat populasi
   *  Trial-to-Sales (outlet punya DATA trial, bukan sekadar sales). */
  trialCovered: boolean;
  absQtyDev: number;
  qtyBom: number;
  /** Σ MODE sales bulanan dalam jendela (null bila tidak ada). */
  sales: number | null;
  months: number;
}

// ------------------------------------------------------------
// Domain types — hasil (bagian A-F)
// ------------------------------------------------------------

export type HabitKategori =
  | 'KONSISTEN'
  | 'BERULANG'
  | 'FLUKTUATIF'
  | 'SEKALI'
  | 'BELUM_CUKUP_DATA';

export type TrendTag = 'MENINGKAT' | 'MEMBAIK' | 'STABIL' | 'TIDAK_TERSEDIA';

/** Arah deviasi dominan — istilah bisnis (defisit/surplus/fluktuatif). */
export type ArahDominan = 'DEFISIT' | 'SURPLUS' | 'FLUKTUATIF' | null;

/** Bagian B — satu baris kebiasaan item. */
export interface ItemHabitRow {
  item: string;
  /** PK Item — dipakai orchestrator untuk benchmark (bukan UI). */
  itemId: number;
  satuan: string | null;
  /** Jumlah periode (bulan same-week) DENGAN deviasi. */
  frequency: number;
  /** Jumlah periode dengan data untuk item ini. */
  coverage: number;
  /** Rata-rata |Σ qtyDeviasi| per periode DEVIASI (null bila freq 0). */
  avgDeviation: number | null;
  /** Σ |Σ qtyDeviasi| lintas jendela. */
  totalDeviation: number;
  /** Σ qtyDeviasi BERTANDA (bukti arah; negatif = LOSS). */
  netDeviation: number;
  arahDominan: ArahDominan;
  /** frequency ÷ coverage × 100 (null bila coverage 0). */
  consistencyPct: number | null;
  trend: TrendTag;
  kategori: HabitKategori;
  /** Alasan klasifikasi (bahasa manusia, aturan-based). */
  alasan: string;
}

export type WstKey = 'waste' | 'susut' | 'trial';

/** Bagian C — profil satu metrik W/S/T. */
export interface WstMetricProfile {
  key: WstKey;
  label: string;
  /** Σ|nominal| jendela (Rp) — hanya dari bulan covered. */
  totalNominal: number;
  /** Bulan covered dengan nominal > 0. */
  frequency: number;
  /** Bulan dengan data inventori apa pun (denominator konteks). */
  monthsWithData: number;
  /** Bulan dengan nilai metrik ini TERBUKTI (≥1 baris non-NULL) —
   *  denominator frekuensi/tren/vsPrev (COVERAGE-SPLIT). */
  monthsCovered: number;
  topContributor: { item: string; satuan: string | null; nominal: number; qty: number } | null;
  trend: TrendTag;
  /** Paruh akhir ÷ paruh awal (null bila paruh awal 0 / < 2 bulan covered). */
  trendRatio: number | null;
  perPeriod: { monthLabel: string; nominal: number | null; covered: boolean }[];
  /** Bulan covered terakhir vs bulan covered sebelumnya (null bila < 2). */
  vsPrevPct: number | null;
  /** Saham dari Σ(w+s+t) jendela (null bila explained 0). */
  shareOfExplainedPct: number | null;
}

export type WstDominant = 'W-DOMINANT' | 'S-DOMINANT' | 'T-DOMINANT' | null;

export interface TrialVsNetwork {
  outletTrialSharePct: number | null;
  networkMedianTrialSharePct: number | null;
  outletTrialToSalesPct: number | null;
  networkMedianTrialToSalesPct: number | null;
  /** Outlet PEMBANDING (≠ outlet fokus — FOCUS-EXCLUDE) dengan
   *  explained (w+s+t) > 0 — populasi sah median saham trial. */
  comparableOutlets: number;
  /** Outlet PEMBANDING dengan sales > 0 DAN data trial — populasi
   *  Trial-to-Sales (denominator ≠ populasi saham — POPLIT-SPLIT). */
  salesComparable: number;
  verdict: 'DI_ATAS_JARINGAN' | 'SESUAI_JARINGAN' | 'DI_BAWAH_JARINGAN' | 'TIDAK_TERBANDING';
  /** comparableOutlets < BENCHMARK_MIN_COMPARABLE → LEMAH. */
  weak: boolean;
}

/** Bagian C — profil W/S/T lengkap. */
export interface WstProfile {
  monthsWithData: number;
  waste: WstMetricProfile;
  susut: WstMetricProfile;
  trial: WstMetricProfile;
  /** Klasifikasi max-saham dengan tie-break W>S>T — fungsi LAMA
   *  classifyFingerprintClass dipakai ulang (bukan salinan). */
  dominant: WstDominant;
  /** Σ w+s+t nominal jendela. */
  explainedTotal: number;
  trialVsNetwork: TrialVsNetwork;
}

/** Bagian D — benchmark satu item (unit sama, median bukan mean). */
export interface BenchmarkItemRow {
  item: string;
  satuan: string | null;
  /** Rata-rata |qtyDeviasi| per periode outlet ini. */
  outletAvgPerPeriod: number;
  outletPeriods: number;
  /** Σ|qtyDeviasi| ÷ Σ|qtyBom| outlet ini (null bila BOM 0). */
  outletDevBom: number | null;
  areaMedianPerPeriod: number | null;
  areaMedianDevBom: number | null;
  /** Resto PEMBANDING dalam AREA outlet (≠ outlet ini, satuan sama,
   *  dengan data item) — FOCUS-EXCLUDE + UNIT-SYNC. */
  areaComparable: number;
  networkMedianPerPeriod: number | null;
  networkMedianDevBom: number | null;
  /** Resto PEMBANDING dalam scope filter (≠ outlet ini, satuan sama,
   *  dengan data item). */
  networkComparable: number;
  /** % resto pembanding (populasi sama dengan median) yang lebih
   *  RENDAH dari outlet ini. */
  percentilePct: number | null;
  /** Pembanding dikeluarkan karena signature satuan ≠ outlet fokus
   *  (tidak pernah digabung diam-diam — UNIT-SYNC). */
  unitExcluded: number;
  /** Keterbatasan satuan (eksplisit, bahasa manusia) bila ada. */
  unitNote: string | null;
  weak: boolean;
  epistemicLabel: 'TERUKUR' | 'INDIKASI';
}

export interface BenchmarkSection {
  rows: BenchmarkItemRow[];
  /** Area outlet fokus (context — bukan filter global). */
  scopeArea: string | null;
  weakNote: string | null;
}

/** Bagian E — satu baris Z-Score (engine historis LAMA dipakai ulang). */
export interface ZMetricRow {
  label: string;
  unit: string;
  /** Nilai periode BERJALAN (null bila bulan itu tanpa data). */
  current: number | null;
  mean: number | null;
  stdDev: number | null;
  z: number | null;
  /** Periode baseline historis yang terpakai. */
  n: number;
  flag: 'HISTORICAL_HIGH' | 'HISTORICAL_WARNING' | 'NORMAL' | 'INSUFFICIENT' | 'HOMOGEN' | 'TANPA_NILAI';
  cukupData: boolean;
}

export interface ItemZRow {
  item: string;
  satuan: string | null;
  currentQty: number | null;
  z: number | null;
  n: number;
  flag: ZMetricRow['flag'];
}

export interface HabitAnomalySection {
  metrics: ZMetricRow[];
  topItems: ItemZRow[];
  /** Ambang runtime HISTORICAL_MIN_WEEKS yang terpakai (dipakai ulang
   *  dari settings — sama dengan tab Historical, bukan salinan). */
  minPeriods: number;
  disclaimer: string;
}

/** Bagian F — satu titik waktu. */
export interface TimelinePoint {
  monthKey: string;
  monthLabel: string;
  hasData: boolean;
  arah: 'LOSS' | 'SURPLUS' | 'NEUTRAL' | 'TIDAK_ADA';
  lossNominal: number;
  surplusNominal: number;
  /** Nol bila bulan itu TIDAK covered metrik tsb — cek covered*
   *  sebelum membaca (NULL ≠ nol, COVERAGE-SPLIT). */
  wasteNom: number;
  susutNom: number;
  trialNom: number;
  wasteCovered: boolean;
  susutCovered: boolean;
  trialCovered: boolean;
  sales: number | null;
  /** Item deviasi terbesar bulan itu (|Σ qtyDeviasi|, qty). */
  topDevItem: string | null;
  topDevQty: number | null;
  topDevSatuan: string | null;
}

export interface TimelineSection {
  points: TimelinePoint[];
  /** Jumlah perubahan arah dominan antar bulan berurutan. */
  arahDominanBerubah: number;
  itemTeratasBerulang: { item: string; count: number } | null;
  wasteTrend: TrendTag;
  susutTrend: TrendTag;
  trialTrend: TrendTag;
}

export type NarrativeKind = 'KEBIASAAN' | 'WST' | 'BENCHMARK' | 'ANOMALI' | 'KETERBATASAN';

/** Bagian A — satu kalimat naratif (template rule-based, TANPA LLM). */
export interface NarrativeSentence {
  text: string;
  kind: NarrativeKind;
}

export interface NarrativeSection {
  sentences: NarrativeSentence[];
  /** Total bulan same-week dalam jendela. */
  periodCount: number;
  /** Bulan yang benar-benar punya record outlet. */
  monthsWithData: number;
  cukupData: boolean;
}

export interface IdentitasWindowMeta {
  monthLabel: string;
  weekLabel: string;
  /** Bulan same-week jendela (label, urut menaik). */
  months: string[];
  monthsWithData: number;
  windowMonths: number;
}

/** Payload /api/identitas-resto. */
export interface IdentitasRestoResult {
  outlet: { code: string; name: string | null; area: string | null };
  window: IdentitasWindowMeta;
  narrative: NarrativeSection;
  /** Top HABITS_TABLE_LIMIT baris (urut frekuensi, lalu total). */
  itemHabits: ItemHabitRow[];
  /** Semua item dengan ≥ 1 deviasi (sebelum Top-N). */
  itemHabitsTotal: number;
  /** Item dengan data tapi NOL deviasi (diringkas, bukan baris tabel). */
  cleanItemsCount: number;
  habitsLimit: number;
  wstProfile: WstProfile;
  benchmark: BenchmarkSection;
  habitAnomaly: HabitAnomalySection;
  timeline: TimelineSection;
  meta: {
    generatedAt: string;
    /** Catatan keterbatasan data (epistemic — bukan penilaian SOP). */
    limitations: string[];
  };
}

// ------------------------------------------------------------
// BATCH — Identitas Resto Multi-Outlet
// ------------------------------------------------------------

/**
 * Payload /api/identitas-resto/batch.
 *
 * Satu permintaan = sidik jari LENGKAP (bagian A-F, mesin komputasi
 * yang sama dengan mode tunggal — dipakai ulang, bukan disalin) untuk
 * 1..IDENTITAS_BATCH_MAX_OUTLETS outlet. Ringkasan per-outlet untuk
 * daftar (badge "perlu perhatian", item kebiasaan teratas, dominan
 * W/S/T, keandalan data) DIDERIVASI KLIEN dari hasil lengkap via
 * modul pure summary.ts — server tidak mengirim bentuk ketiga
 * (satu sumber kebenaran, tanpa duplikasi logika badge).
 */
export interface IdentitasRestoBatchResult {
  window: IdentitasWindowMeta;
  /** Urut kode outlet menaik (deterministik — sama untuk input
   *  urutan apa pun; batch cache key memakai daftar terurut sama). */
  outlets: IdentitasRestoResult[];
  meta: {
    generatedAt: string;
    /** Keterbatasan batch-level (epistemic) — keterbatasan per outlet
     *  tetap di masing-masing result.meta.limitations. */
    limitations: string[];
  };
}

// ------------------------------------------------------------
// COMPARE — Bandingkan Item (item khusus lintas resto/area)
// ------------------------------------------------------------

/**
 * Benchmark SATU sel (item × outlet) mode Bandingkan Item.
 *
 * Semantik IDENTIK dengan BenchmarkItemRow bagian D (median bukan
 * mean, FOCUS-EXCLUDE, UNIT-SYNC, GRAIN-SYNC) — dipisah sebagai
 * tipe sendiri karena dua perbedaan bentuk, bukan makna:
 *  1. nullable SATU TINGKAT (cell tanpa data outlet sendiri /
 *     tanpa pembanding → null, bukan baris yang hilang diam-diam —
 *     mode compare menampilkan SEMUA pasangan terpilih, sel kosong
 *     adalah informasi);
 *  2. tanpa unitNote/epistemicLabel (catatan satuan + LEMAH
 *     dinaikkan ke level blok item — satu kalimat untuk seluruh
 *     item, bukan diulang 30 kali per sel).
 */
export interface CompareBenchmarkCell {
  /** Rata-rata |Σ qtyDeviasi| per periode outlet ini (null bila
   *  outlet tidak punya baris item ini sama sekali). */
  outletAvgPerPeriod: number | null;
  outletPeriods: number;
  /** Σ|qtyDeviasi| ÷ Σ|qtyBom| outlet ini (null bila BOM 0). */
  outletDevBom: number | null;
  areaMedianPerPeriod: number | null;
  areaMedianDevBom: number | null;
  areaComparable: number;
  networkMedianPerPeriod: number | null;
  networkMedianDevBom: number | null;
  /** Resto PEMBANDING (≠ outlet ini, satuan sama, dengan data
   *  item) dalam scope filter — FOCUS-EXCLUDE + UNIT-SYNC. */
  networkComparable: number;
  /** % pembanding yang lebih RENDAH dari outlet ini. */
  percentilePct: number | null;
  /** Pembanding dikeluarkan karena satuan ≠ outlet ini. */
  unitExcluded: number;
  /** comparable < BENCHMARK_MIN_COMPARABLE → LEMAH. */
  weak: boolean;
}

/** Posisi outlet vs median jaringan (penjumlahan sederhana untuk
 *  pembacaan cepat manajemen — bukan verdict baru, derivasi murni
 *  dari outletAvgPerPeriod vs networkMedianPerPeriod). */
export type CompareVsNetwork = 'DI_ATAS' | 'SESUAI' | 'DI_BAWAH' | 'TIDAK_TERBANDING';

/** SATU sel perbandingan (item × outlet). */
export interface CompareCell {
  outletCode: string;
  outletName: string | null;
  outletArea: string | null;
  /** Kebiasaan outlet untuk item INI (mesin classifyItemHabit yang
   *  sama dengan bagian B — dipakai ulang, bukan disalin). Semua
   *  null/0 bila outlet tidak punya baris item ini (data terbatas —
   *  sel tetap tampil, bukan baris hilang). */
  habit: ItemHabitRow | null;
  /** Σ qty Waste/Susut/Trial item ini di outlet ini (jendela,
   *  satuan item — tidak pernah dijumlah lintas item). */
  wasteQty: number;
  susutQty: number;
  trialQty: number;
  benchmark: CompareBenchmarkCell | null;
  /** Derivasi outletAvg vs networkMedian (null-safe). */
  vsNetwork: CompareVsNetwork;
  /** Urutan dalam blok item (1 = |deviasi| terbesar; null bila
   *  outlet tanpa data item). */
  rank: number | null;
}

/** SATU blok perbandingan = satu item terpilih × seluruh outlet. */
export interface CompareItemBlock {
  itemId: number;
  item: string;
  /** Satuan tampilan (dari baris outlet mana pun yang punya data;
   *  null bila tidak ada baris sama sekali). */
  satuan: string | null;
  /** Urut |deviasi| total menurun (deterministik, tie-break kode). */
  cells: CompareCell[];
  /** Outlet pembanding berbeda satuan pada item ini — PEERS unik
   *  yang signature satuanannya tidak cocok dengan signature outlet
   *  terpilih MANA PUN (tidak pernah jadi pembanding sah untuk
   *  sel manapun; unitExcluded per sel di benchmark masing-masing). */
  unitExcludedTotal: number;
  /** Catatan LEMAH per item (satu kalimat untuk seluruh blok). */
  weakNote: string | null;
}

/**
 * Payload /api/identitas-resto/compare.
 *
 * User memasukkan item KHUSUS (bukan hanya item prioritas hasil
 * seleksi otomatis top-deviasi) → dibandingkan lintas resto/area
 * yang dipilih. Perhitungan per outlet TIDAK digabung (idem spec
 * multi-outlet catatan B): setiap sel dihitung dengan mesin
 * kebiasaan + benchmark yang sama dengan mode tunggal.
 */
export interface IdentitasItemCompareResult {
  window: IdentitasWindowMeta;
  /** Item terpilih urut abjad nama (deterministik — cache key
   *  memakai daftar terurut sama). */
  items: CompareItemBlock[];
  /** Outlet terpilih urut kode menaik. */
  outlets: Array<{ code: string; name: string | null; area: string | null }>;
  meta: {
    generatedAt: string;
    limitations: string[];
  };
}
