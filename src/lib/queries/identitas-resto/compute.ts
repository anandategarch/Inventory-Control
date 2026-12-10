// ============================================================
//  Identitas Resto — PURE compute builders (bagian A-F)
//  --------------------------------------------------------
//  Semua matematika/klasifikasi di sini TANPA DB, TANPA LLM —
//  narrative rule-based (template kalimat), Z-Score memakai
//  ENGINE LAMA metrics/historical.computeZScore (dipakai ulang,
//  bukan disalin), arah memakai computeDirection (sumber
//  kebenaran sign-convention), komposisi W/S/T memakai
//  classifyFingerprintClass (tie-break W>S>T yang sudah ada).
//
//  Konvensi tanda (schema line 105 + deviation.ts):
//    qtyDeviasi / qtyLossSurplus / nominalLossSurplus:
//      NEGATIF = LOSS (rugi), POSITIF = SURPLUS (untung).
//    Σ total deviasi per item = abs-each-then-sum (BUG-2-9):
//      Σ |Σ_periode qtyDeviasi| — BUKAN |Σ semua periode|.
//
//  OUTLET-FINGERPRINT-CORRECTION (audit PR #2):
//    FOCUS-EXCLUDE — outlet fokus tidak pernah masuk populasi
//      pembanding (median area/jaringan, jumlah peer, persentil,
//      threshold LEMAH, median trial jaringan).
//    GRAIN-SYNC — peer diagregasi pada grain (item×bulan) sama
//      dengan outlet fokus: Σ bertanda per bulan → ABS → Σ bulan.
//    UNIT-SYNC / ITEM-ID — identitas item = itemId (bukan nama);
//      pembanding sah hanya bila signature satuan identik.
//    COVERAGE-SPLIT — NULL ≠ nol (import toNum: sel kosong → NULL):
//      frekuensi/tren/vsPrev hanya atas bulan dengan nilai metrik
//      TERBUKTI (covered); bulan tidak-covered ditampilkan null.
//    POPLIT-SPLIT — populasi saham trial ≠ populasi trial/sales.
//
//  Grain "periode" = satu bulan pada weekLabel terpinned
//  (disiplin snapshot kumulatif MTD — historical-baseline.ts).
//  Periode TANPA DATA tidak pernah dihitung sebagai "deviasi nol":
//    coverage = periode dengan data; frequency ≤ coverage.
// ============================================================

import {
  BENCHMARK_MIN_COMPARABLE,
  BENCHMARK_TOP_ITEMS,
  DIRECTION_DOMINANT_SHARE,
  HABIT_MIN_COVERAGE,
  HABITS_TABLE_LIMIT,
  IDENTITAS_WINDOW_MONTHS,
  KONSISTEN_FREQ_SHARE,
  TREND_MEMBAIK_RATIO,
  TREND_MENINGKAT_RATIO,
  TRIAL_VS_NETWORK_FACTOR,
  type ArahDominan,
  type BenchmarkItemRow,
  type BenchmarkSection,
  type HabitAnomalySection,
  type HabitKategori,
  type IdentitasRestoResult,
  type ItemHabitRow,
  type ItemPeriodAgg,
  type ItemZRow,
  type NarrativeSection,
  type NetworkItemAgg,
  type NetworkOutletAgg,
  type OutletPeriodAgg,
  type TimelinePoint,
  type TimelineSection,
  type TrendTag,
  type WstKey,
  type WstMetricProfile,
  type WstProfile,
  type ZMetricRow,
} from './shared';
import { computeDirection } from '../../metrics/deviation';
import { computeZScore } from '../../metrics/historical';
import { classifyFingerprintClass, medianOf } from '../waste/waste-top-items/fingerprint';

// ------------------------------------------------------------
// UNIT-SYNC — signature satuan
// ------------------------------------------------------------

/**
 * Gabungkan signature satuan per-bulan menjadi SATU signature level
 * item (seluruh jendela) — union bagian, terurut abjad, join '|'.
 * '' (semua NULL) tetap '' — string kosong tidak dianggap satuan.
 * Deterministik: hasil sama untuk urutan input apa pun.
 */
export function mergeSatuanSigs(sigs: string[]): string {
  const parts = new Set<string>();
  for (const s of sigs) {
    for (const p of s.split('|')) {
      if (p) parts.add(p);
    }
  }
  return [...parts].sort((a, b) => a.localeCompare(b)).join('|');
}

/**
 * Label satuan TAMPILAN dari signature ('' → null, 'A' → 'A',
 * 'A|B' → 'A|B' — campuran dibiarkan terlihat, tidak disembunyikan).
 */
function satuanLabelFromSig(sig: string): string | null {
  return sig === '' ? null : sig;
}

// ------------------------------------------------------------
// Small helpers
// ------------------------------------------------------------

/** Pembulatan yang deterministik (Float.toFixed race di Postgres
 *  aggregate tidak ada — ini murni presentasi bilangan turunan). */
export function roundTo(value: number | null | undefined, digits: number): number | null {
  if (value == null || !Number.isFinite(value)) return null;
  const f = 10 ** digits;
  return Math.round(value * f) / f;
}

const idFmt = new Intl.NumberFormat('id-ID', { maximumFractionDigits: 2 });
const idFmt0 = new Intl.NumberFormat('id-ID', { maximumFractionDigits: 0 });

/** id-ID untuk naratif server-side (format.ts aman dipakai klien —
 *  modul ini sengaja tidak mengimpornya supaya tetap zero-dep). */
function fmtId(value: number | null | undefined, digits = 0): string {
  if (value == null || !Number.isFinite(value)) return '–';
  return (digits === 0 ? idFmt0 : idFmt).format(value);
}

/**
 * Tren paruh-awal vs paruh-akhir — rasio mean |deviasi| paruh akhir
 * ÷ paruh awal, dengan ambang yang sama dengan trend metrics/historical
 * (> 1.1 DETERIORATING/MENINGKAT, < 0.9 IMPROVING/MEMBAIK).
 * < 2 titik → TIDAK_TERSEDIA. Paruh awal 0 → tidak mungkin pada deret
 * periode berviasi (|deviasi| > 0); guard tetap dipasang.
 */
export function halfRatioTrend(values: number[]): { tag: TrendTag; ratio: number | null } {
  const pts = values.filter((v) => Number.isFinite(v));
  if (pts.length < 2) return { tag: 'TIDAK_TERSEDIA', ratio: null };
  const mid = Math.floor(pts.length / 2);
  const first = pts.slice(0, mid);
  const second = pts.slice(mid);
  const mean = (arr: number[]) => arr.reduce((a, b) => a + b, 0) / arr.length;
  const firstMean = mean(first);
  const secondMean = mean(second);
  if (firstMean === 0) {
    return { tag: secondMean > 0 ? 'MENINGKAT' : 'STABIL', ratio: null };
  }
  const ratio = secondMean / firstMean;
  if (ratio > TREND_MENINGKAT_RATIO) return { tag: 'MENINGKAT', ratio: roundTo(ratio, 3) };
  if (ratio < TREND_MEMBAIK_RATIO) return { tag: 'MEMBAIK', ratio: roundTo(ratio, 3) };
  return { tag: 'STABIL', ratio: roundTo(ratio, 3) };
}

/** Urut bulan menaik berdasarkan monthKey ('2026-03' < '2026-07'). */
function byMonthKeyAsc<T extends { monthKey: string }>(rows: T[]): T[] {
  return [...rows].sort((a, b) => (a.monthKey < b.monthKey ? -1 : a.monthKey > b.monthKey ? 1 : 0));
}

// ------------------------------------------------------------
// Bagian B — Kebiasaan Deviasi per Item
// ------------------------------------------------------------

interface DirectionTally {
  loss: number;
  surplus: number;
  neutral: number;
}

/**
 * Klasifikasi SATU item dari agregat (item × bulan) miliknya.
 *
 * Definisi terpasang (dokumentasi + tests):
 *  - coverage      : periode dengan data (rowCount > 0).
 *  - frequency     : periode dengan |Σ qtyDeviasi| > 0 (per periode,
 *                    bukan per baris — grain SQL sudah item × bulan).
 *  - arah per periode: computeDirection(Σ qtyLossSurplus, Σ qtyDeviasi)
 *                    — engine LAMA, NET dulu, fallback GROSS.
 *  - arahDominan   : share arah terbesar ≥ 0.75 dari periode beryarah;
 *                    dua arah sama kuat → FLUKTUATIF; tanpa periode
 *                    beryarah → null.
 *  - kategori      : coverage < 2 → BELUM_CUKUP_DATA; frequency 0 →
 *                    (item bersih — TIDAK jadi baris tabel); 1 → SEKALI;
 *                    arah campur (share < 0.75) → FLUKTUATIF; satu arah
 *                    dominan DAN frequency/coverage ≥ 0.75 → KONSISTEN;
 *                    sisanya → BERULANG.
 *  - trend         : rasio paruh (ambang 1.1/0.9 dari historical.ts)
 *                    atas |deviasi| periode berviasi.
 */
export function classifyItemHabit(item: string, itemId: number, satuan: string | null, rows: ItemPeriodAgg[]): ItemHabitRow {
  const periods = byMonthKeyAsc(rows);
  const coverage = periods.filter((p) => p.rowCount > 0).length;
  const deviated = periods.filter((p) => p.rowCount > 0 && Math.abs(p.qtyDev) > 0);
  const frequency = deviated.length;

  // Σ |Σ qtyDeviasi| — abs-each-then-sum (konvensi BUG-2-9).
  const totalDeviation = roundTo(
    deviated.reduce((s, p) => s + Math.abs(p.qtyDev), 0),
    3,
  ) ?? 0;
  const netDeviation = roundTo(
    periods.reduce((s, p) => s + p.qtyDev, 0),
    3,
  ) ?? 0;
  const avgDeviation = frequency > 0 ? roundTo(totalDeviation / frequency, 3) : null;

  // Arah per periode berviasi — engine arah lama.
  const tally: DirectionTally = { loss: 0, surplus: 0, neutral: 0 };
  for (const p of deviated) {
    const dir = computeDirection(p.nls, p.qtyDev);
    if (dir === 'LOSS') tally.loss += 1;
    else if (dir === 'SURPLUS') tally.surplus += 1;
    else tally.neutral += 1;
  }
  const directioned = tally.loss + tally.surplus;
  let arahDominan: ArahDominan = null;
  if (directioned > 0) {
    const share = Math.max(tally.loss, tally.surplus) / directioned;
    if (share >= DIRECTION_DOMINANT_SHARE) {
      arahDominan = tally.loss >= tally.surplus ? 'DEFISIT' : 'SURPLUS';
    } else {
      arahDominan = 'FLUKTUATIF';
    }
  }

  const consistencyPct = coverage > 0 ? roundTo((frequency / coverage) * 100, 1) : null;
  const { tag: trend } = halfRatioTrend(deviated.map((p) => Math.abs(p.qtyDev)));

  let kategori: HabitKategori;
  let alasan: string;
  if (coverage < HABIT_MIN_COVERAGE) {
    kategori = 'BELUM_CUKUP_DATA';
    alasan = `Baru ${coverage} periode dengan data (butuh ≥ ${HABIT_MIN_COVERAGE}) — pola belum bisa dinilai.`;
  } else if (frequency === 1) {
    kategori = 'SEKALI';
    alasan = `Menyimpang 1 dari ${coverage} periode dengan data — belum berulang.`;
  } else if (arahDominan === 'FLUKTUATIF') {
    kategori = 'FLUKTUATIF';
    alasan = `Arah campur: ${tally.loss}× defisit vs ${tally.surplus}× surplus (saham dominan < ${Math.round(DIRECTION_DOMINANT_SHARE * 100)}%).`;
  } else if (
    arahDominan != null &&
    consistencyPct != null &&
    consistencyPct >= KONSISTEN_FREQ_SHARE * 100
  ) {
    kategori = 'KONSISTEN';
    alasan = `Menyimpang ${frequency} dari ${coverage} periode, arah ${arahDominan} konsisten.`;
  } else {
    kategori = 'BERULANG';
    alasan =
      arahDominan == null
        ? `Menyimpang ${frequency} dari ${coverage} periode, arah belum jelas (net 0 / netral).`
        : `Menyimpang ${frequency} dari ${coverage} periode (saham < ${Math.round(KONSISTEN_FREQ_SHARE * 100)}%), arah ${arahDominan}.`;
  }

  return {
    item,
    itemId,
    satuan,
    frequency,
    coverage,
    avgDeviation,
    totalDeviation,
    netDeviation,
    arahDominan,
    consistencyPct,
    trend,
    kategori,
    alasan,
  };
}

/**
 * Susun seluruh tabel kebiasaan: klasifikasi per item (identitas
 * = itemId — ITEM-ID; dua Item boleh bersama nama, satu Item
 * tidak boleh dipecah) → urut (frekuensi desc, total desc) →
 * Top-N. Item dengan data tapi NOL deviasi TIDAK jadi baris
 * (dikembalikan sebagai ringkasan bersih).
 */
export function buildItemHabits(itemPeriods: ItemPeriodAgg[]): {
  rows: ItemHabitRow[];
  habitsTotal: number;
  cleanItemsCount: number;
} {
  const byItem = new Map<number, { item: string; satuan: string | null; rows: ItemPeriodAgg[] }>();
  for (const r of itemPeriods) {
    const entry = byItem.get(r.itemId);
    if (entry) entry.rows.push(r);
    else byItem.set(r.itemId, { item: r.item, satuan: r.satuan, rows: [r] });
  }

  const habits: ItemHabitRow[] = [];
  let cleanItemsCount = 0;
  for (const [itemId, { item, satuan, rows }] of byItem) {
    const coverage = rows.filter((p) => p.rowCount > 0).length;
    const hasDeviation = rows.some((p) => p.rowCount > 0 && Math.abs(p.qtyDev) > 0);
    if (coverage > 0 && !hasDeviation) {
      cleanItemsCount += 1;
      continue;
    }
    if (hasDeviation) habits.push(classifyItemHabit(item, itemId, satuan, rows));
  }

  habits.sort((a, b) =>
    b.frequency - a.frequency ||
    b.totalDeviation - a.totalDeviation ||
    a.item.localeCompare(b.item),
  );

  return {
    rows: habits.slice(0, HABITS_TABLE_LIMIT),
    habitsTotal: habits.length,
    cleanItemsCount,
  };
}

// ------------------------------------------------------------
// Bagian C — Profil Waste / Susut / Trial
// ------------------------------------------------------------

const WST_LABELS: Record<WstKey, string> = { waste: 'Waste', susut: 'Susut', trial: 'Trial' };

function buildWstMetric(
  key: WstKey,
  outletPeriods: OutletPeriodAgg[],
  itemPeriods: ItemPeriodAgg[],
): WstMetricProfile {
  const nom = (p: OutletPeriodAgg) =>
    key === 'waste' ? p.wasteNom : key === 'susut' ? p.susutNom : p.trialNom;
  const covered = (p: OutletPeriodAgg) =>
    key === 'waste' ? p.wasteCovered : key === 'susut' ? p.susutCovered : p.trialCovered;
  const itemNom = (r: ItemPeriodAgg) =>
    key === 'waste' ? r.wasteNom : key === 'susut' ? r.susutNom : r.trialNom;
  const itemQty = (r: ItemPeriodAgg) =>
    key === 'waste' ? r.wasteQty : key === 'susut' ? r.susutQty : r.trialQty;

  // COVERAGE-SPLIT: bulan dengan data inventori ≠ bulan dengan nilai
  // metrik TERBUKTI. NULL ≠ nol (import toNum: sel kosong → NULL) —
  // total/frekuensi/tren hanya atas bulan covered; bulan data-tapi-
  // tidak-covered ditampilkan null (bukan 0 palsu).
  const dataPeriods = outletPeriods.filter((p) => p.hasData);
  const perPeriod = byMonthKeyAsc(dataPeriods).map((p) => ({
    monthLabel: p.monthLabel,
    nominal: covered(p) ? (roundTo(nom(p), 2) ?? 0) : null,
    covered: covered(p),
  }));
  const coveredPeriods = byMonthKeyAsc(dataPeriods).filter(covered);
  const totalNominal = roundTo(coveredPeriods.reduce((s, p) => s + nom(p), 0), 2) ?? 0;
  const frequency = coveredPeriods.filter((p) => nom(p) > 0).length;
  const monthsWithData = dataPeriods.length;
  const monthsCovered = coveredPeriods.length;

  // Kontributor terbesar — per item, Σ|nominal| jendela (unit Rp; qty
  // satuan item itu — tidak pernah dijumlah lintas satuan). SQL sudah
  // memfilter NULL → item tanpa nilai metrik tidak menyumbang.
  let topContributor: WstMetricProfile['topContributor'] = null;
  const byItem = new Map<string, { satuan: string | null; nominal: number; qty: number }>();
  for (const r of itemPeriods) {
    const e = byItem.get(r.item);
    if (e) {
      e.nominal += itemNom(r);
      e.qty += itemQty(r);
    } else {
      byItem.set(r.item, { satuan: r.satuan, nominal: itemNom(r), qty: itemQty(r) });
    }
  }
  for (const [item, e] of byItem) {
    if (e.nominal <= 0) continue;
    if (!topContributor || e.nominal > topContributor.nominal) {
      topContributor = { item, satuan: e.satuan, nominal: roundTo(e.nominal, 2) ?? 0, qty: roundTo(e.qty, 3) ?? 0 };
    }
  }

  // Tren hanya atas bulan COVERED — bulan tidak-covered bukan "nol".
  const { tag: trend, ratio } = halfRatioTrend(coveredPeriods.map((p) => nom(p)));

  // Bulan covered terakhir vs bulan covered sebelumnya (null bila < 2).
  let vsPrevPct: number | null = null;
  if (coveredPeriods.length >= 2) {
    const prev = nom(coveredPeriods[coveredPeriods.length - 2]);
    const last = nom(coveredPeriods[coveredPeriods.length - 1]);
    if (prev > 0) vsPrevPct = roundTo(((last - prev) / prev) * 100, 1);
    else vsPrevPct = last > 0 ? 100 : 0;
  }

  return {
    key,
    label: WST_LABELS[key],
    totalNominal,
    frequency,
    monthsWithData,
    monthsCovered,
    topContributor,
    trend,
    trendRatio: ratio,
    perPeriod,
    vsPrevPct,
    shareOfExplainedPct: null, // diisi buildWstProfile (butuh Σ w+s+t)
  };
}

/**
 * Profil W/S/T lengkap + komposisi (klasifikasi max-saham memakai
 * classifyFingerprintClass LAMA — tie-break W>S>T) + posisi trial
 * relatif jaringan.
 *
 * POPLIT-SPLIT + FOCUS-EXCLUDE (OUTLET-FINGERPRINT-CORRECTION):
 * Dua pertanyaan berbeda → dua POPULASI berbeda (tidak pernah
 * dicampur), dan outlet FOKUS TIDAK PERNAH masuk median jaringan
 * (membandingkan diri sendiri = self-fulfilling):
 *   1. Trial SHARE  — "berapa persen explained loss yang berupa
 *      trial?" → populasi = outlet PEMBANDING dengan explained
 *      (w+s+t) > 0 (rate-league precedent: populasi sah = ada
 *      data, bukan semua outlet).
 *   2. Trial/SALES  — "berapa persen penjualan yang dipakai
 *      trial?" → populasi = outlet PEMBANDING dengan sales > 0
 *      DAN trialCovered (punya DATA trial — NULL ≠ nol: outlet
 *      yang tidak mengisi kolom trial tidak ikut median, kalau
 *      tidak mediannya didorong turun oleh 0 palsu).
 */
export function buildWstProfile(
  outletPeriods: OutletPeriodAgg[],
  itemPeriods: ItemPeriodAgg[],
  networkOutlets: NetworkOutletAgg[],
  outletCode: string,
): WstProfile {
  const waste = buildWstMetric('waste', outletPeriods, itemPeriods);
  const susut = buildWstMetric('susut', outletPeriods, itemPeriods);
  const trial = buildWstMetric('trial', outletPeriods, itemPeriods);

  const explainedTotal = roundTo(waste.totalNominal + susut.totalNominal + trial.totalNominal, 2) ?? 0;
  const share = (t: number) => (explainedTotal > 0 ? roundTo((t / explainedTotal) * 100, 1) : null);
  waste.shareOfExplainedPct = share(waste.totalNominal);
  susut.shareOfExplainedPct = share(susut.totalNominal);
  trial.shareOfExplainedPct = share(trial.totalNominal);

  // Klasifikasi dominan — fungsi LAMA (fraksi, bukan persen).
  const dominant =
    explainedTotal > 0
      ? classifyFingerprintClass(
        waste.totalNominal / explainedTotal,
        susut.totalNominal / explainedTotal,
        trial.totalNominal / explainedTotal,
      )
      : null;

  // FOCUS-EXCLUDE: outlet fokus tidak pernah jadi pembanding dirinya.
  const peers = networkOutlets.filter((o) => o.outletCode !== outletCode);

  // Populasi 1 — saham trial: peer dengan explained (w+s+t) > 0.
  const population = peers.filter((o) => o.wasteNom + o.susutNom + o.trialNom > 0);
  const comparableOutlets = population.length;
  const outletTrialSharePct = trial.shareOfExplainedPct;
  const networkMedianTrialSharePct =
    population.length > 0
      ? roundTo(
        (medianOf(population.map((o) => {
          const e = o.wasteNom + o.susutNom + o.trialNom;
          return e > 0 ? (o.trialNom / e) * 100 : null;
        }).filter((v): v is number => v != null)) ?? null),
        1,
      )
      : null;

  // Populasi 2 — trial/sales: peer dengan sales > 0 DAN data trial
  // (trialCovered — COVERAGE-SPLIT; NULL ≠ nol).
  const outletSales = outletPeriods.reduce((s, p) => s + (p.sales ?? 0), 0);
  const outletTrialToSalesPct =
    trial.monthsCovered > 0 && outletSales > 0
      ? roundTo((trial.totalNominal / outletSales) * 100, 3)
      : null;
  const salesPop = peers.filter((o) => (o.sales ?? 0) > 0 && o.trialCovered);
  const salesComparable = salesPop.length;
  const networkMedianTrialToSalesPct =
    salesPop.length > 0
      ? roundTo(
        (medianOf(salesPop.map((o) => ((o.trialNom / (o.sales ?? 0)) * 100))) ?? null),
        3,
      )
      : null;

  // Verdict — syarat: populasi sah (≥ ambang) DAN trial outlet fokus
  // TERBUKTI (monthsCovered > 0 — tanpa data trial, "0%" adalah
  // ketidaktahuan, bukan angka; TIDAK_TERBANDING, bukan DI_BAWAH).
  let verdict: TrialVerdict = 'TIDAK_TERBANDING';
  if (
    comparableOutlets >= BENCHMARK_MIN_COMPARABLE &&
    trial.monthsCovered > 0 &&
    outletTrialSharePct != null &&
    networkMedianTrialSharePct != null
  ) {
    if (outletTrialSharePct > networkMedianTrialSharePct * TRIAL_VS_NETWORK_FACTOR) {
      verdict = 'DI_ATAS_JARINGAN';
    } else if (outletTrialSharePct < networkMedianTrialSharePct / TRIAL_VS_NETWORK_FACTOR) {
      verdict = 'DI_BAWAH_JARINGAN';
    } else {
      verdict = 'SESUAI_JARINGAN';
    }
  }

  const monthsWithData = outletPeriods.filter((p) => p.hasData).length;

  return {
    monthsWithData,
    waste,
    susut,
    trial,
    dominant,
    explainedTotal,
    trialVsNetwork: {
      outletTrialSharePct,
      networkMedianTrialSharePct,
      outletTrialToSalesPct,
      networkMedianTrialToSalesPct,
      comparableOutlets,
      salesComparable,
      verdict,
      weak: comparableOutlets < BENCHMARK_MIN_COMPARABLE,
    },
  };
}

type TrialVerdict = WstProfile['trialVsNetwork']['verdict'];

// ------------------------------------------------------------
// Bagian D — Benchmark (item sama, unit sama, median bukan mean)
// ------------------------------------------------------------

/**
 * Benchmark top deviasi outlet vs resto LAIN untuk ITEM YANG SAMA
 * (identitas = itemId, bukan nama — dua item boleh bersama nama,
 * satu item tidak boleh dipecah jadi dua entri benchmark).
 *
 * FOCUS-EXCLUDE (P0-A): outlet fokus TIDAK PERNAH masuk populasi
 * median area/jaringan, jumlah pembanding, persentil, maupun
 * threshold LEMAH — membandingkan diri dengan diri = membuang
 * bias ke median. Semua angka "jaringan" = resto PEMBANDING.
 *
 * UNIT-SYNC (P0-D): pembanding hanya sah bila signature satuan
 * (satuanSig — DISTINCT, terurut abjad) IDENTIK dengan signature
 * outlet fokus untuk item itu. Pembanding beda satuan tidak
 * digabung diam-diam: dihitung di unitExcluded + dijelaskan di
 * unitNote.
 *
 * GRAIN-SYNC (P0-C): outlet fokus dan peer diagregasi pada grain
 * yang sama — Σ qtyDeviasi BERTANDA per (item×bulan), ABS per
 * bulan, baru dijumlah (outlet fokus: ItemPeriodAgg.qtyDev yang
 * sudah Σ per bulan; peer: Q4 absQtyDev yang sudah grain-sync).
 *
 * Metrik per outlet×item:
 *   avgPerPeriod = Σ|Σ qtyDeviasi/bulan| ÷ bulan dengan data.
 *   devBom       = Σ|Σ qtyDeviasi/bulan| ÷ Σ|qtyBom| (rumus
 *                  DEV_BOM lama, null bila BOM 0 — "orphan"
 *                  rate-league).
 * Median dipakai (bukan mean) — anti-outlier. TIDAK ada skor
 * komposit: angka mentah + median + persentil saja.
 */
export function buildBenchmark(
  topHabits: ItemHabitRow[],
  outletItemPeriods: ItemPeriodAgg[],
  networkItems: NetworkItemAgg[],
  outletCode: string,
  outletArea: string | null,
): BenchmarkSection {
  // Agregat outlet fokus per ITEM (key = itemId — identitas, bukan
  // nama). satuanSig digabung lintas bulan (mergeSatuanSigs).
  const ownByItem = new Map<number, {
    absQtyDev: number; qtyBom: number; periods: number;
    satuanSig: string; satuan: string | null; item: string;
  }>();
  for (const r of outletItemPeriods) {
    if (r.rowCount <= 0) continue;
    const e = ownByItem.get(r.itemId);
    if (e) {
      e.absQtyDev += Math.abs(r.qtyDev);
      e.qtyBom += r.qtyBom;
      e.periods += 1;
      e.satuanSig = mergeSatuanSigs([e.satuanSig, r.satuanSig]);
      e.satuan = e.satuan ?? r.satuan;
    } else {
      ownByItem.set(r.itemId, {
        absQtyDev: Math.abs(r.qtyDev),
        qtyBom: r.qtyBom,
        periods: 1,
        satuanSig: r.satuanSig,
        satuan: r.satuan,
        item: r.item,
      });
    }
  }

  // Populasi jaringan per item (key = itemId) — FOCUS-EXCLUDE.
  const netByItem = new Map<number, NetworkItemAgg[]>();
  for (const r of networkItems) {
    if (r.periods <= 0) continue;
    if (r.outletCode === outletCode) continue; // FOCUS-EXCLUDE
    const arr = netByItem.get(r.itemId);
    if (arr) arr.push(r);
    else netByItem.set(r.itemId, [r]);
  }

  const rows: BenchmarkItemRow[] = [];
  for (const habit of topHabits.slice(0, BENCHMARK_TOP_ITEMS)) {
    const own = ownByItem.get(habit.itemId);
    const net = netByItem.get(habit.itemId) ?? [];
    if (!own || net.length === 0) continue;

    const outletAvgPerPeriod = roundTo(own.absQtyDev / own.periods, 3) ?? 0;
    const outletDevBom = own.qtyBom > 0 ? roundTo(own.absQtyDev / own.qtyBom, 4) : null;
    const avgOf = (r: NetworkItemAgg) => r.absQtyDev / r.periods;
    const devBomOf = (r: NetworkItemAgg) => (r.qtyBom > 0 ? r.absQtyDev / r.qtyBom : null);

    // UNIT-SYNC: pembanding sah = satuanSig identik dengan outlet
    // fokus ('' ≡ '' — dua-duanya tanpa satuan tercatat, tetap
    // sebanding). Beda satuan → unitExcluded (eksplisit, bukan
    // digabung diam-diam).
    const unitMatched = net.filter((r) => r.satuanSig === own.satuanSig);
    const unitExcluded = net.length - unitMatched.length;

    const areaRows = unitMatched.filter((r) => (r.outletArea ?? null) === outletArea);
    const areaAvgs = areaRows.map(avgOf).filter((v) => Number.isFinite(v));
    const netAvgDevBoms = unitMatched.map(devBomOf).filter((v): v is number => v != null);
    const areaAvgDevBoms = areaRows.map(devBomOf).filter((v): v is number => v != null);

    const othersBelow = unitMatched.filter((r) => avgOf(r) < outletAvgPerPeriod).length;
    const percentilePct = unitMatched.length > 0 ? roundTo((othersBelow / unitMatched.length) * 100, 1) : null;

    const weak = unitMatched.length < BENCHMARK_MIN_COMPARABLE;

    const satuanLabel = satuanLabelFromSig(own.satuanSig) ?? own.satuan;
    const unitNote =
      unitExcluded > 0
        ? `${unitExcluded} resto pembanding dikeluarkan karena satuan berbeda dari outlet ini (signature "${own.satuanSig === '' ? 'tanpa satuan' : own.satuanSig}") — tidak digabung paksa.`
        : null;

    rows.push({
      item: habit.item,
      satuan: satuanLabel,
      outletAvgPerPeriod,
      outletPeriods: own.periods,
      outletDevBom,
      areaMedianPerPeriod: areaAvgs.length > 0 ? roundTo(medianOf(areaAvgs) ?? null, 3) : null,
      areaMedianDevBom: areaAvgDevBoms.length > 0 ? roundTo(medianOf(areaAvgDevBoms) ?? null, 4) : null,
      areaComparable: areaRows.length,
      networkMedianPerPeriod: unitMatched.length > 0 ? roundTo(medianOf(unitMatched.map(avgOf)) ?? null, 3) : null,
      networkMedianDevBom: netAvgDevBoms.length > 0 ? roundTo(medianOf(netAvgDevBoms) ?? null, 4) : null,
      networkComparable: unitMatched.length,
      percentilePct,
      unitExcluded,
      unitNote,
      weak,
      epistemicLabel: weak ? 'INDIKASI' : 'TERUKUR',
    });
  }

  const allWeak = rows.length > 0 && rows.every((r) => r.weak);
  return {
    rows,
    scopeArea: outletArea,
    weakNote: allWeak
      ? `Kesimpulan benchmark LEMAH: resto pembanding (satuan sama, ≠ outlet ini) < ${BENCHMARK_MIN_COMPARABLE} untuk semua item.`
      : null,
  };
}

// ------------------------------------------------------------
// Bagian E — Habit vs Anomaly (Z-Score historis — ENGINE LAMA)
// ------------------------------------------------------------

export interface ZThresholds {
  HISTORICAL_MIN_WEEKS: number;
  HISTORICAL_ZSCORE_WARN: number;
  HISTORICAL_ZSCORE_HIGH: number;
}

function zFlagFrom(result: ReturnType<typeof computeZScore>, current: number | null, th: ZThresholds): ZMetricRow['flag'] {
  if (result.zScore != null) {
    if (result.warningLevel === 'ABNORMAL') return 'HISTORICAL_HIGH';
    if (result.warningLevel === 'WARNING') return 'HISTORICAL_WARNING';
    return 'NORMAL';
  }
  if (current == null) return 'TANPA_NILAI';
  if (result.sampleSize < th.HISTORICAL_MIN_WEEKS) return 'INSUFFICIENT';
  if (result.stdDev === 0) return 'HOMOGEN';
  return 'INSUFFICIENT';
}

/**
 * Z-Score per metrik outlet: current = bulan BERJALAN, baseline =
 * bulan-bulan SEBELUM bulan berjalan pada weekLabel terpinned.
 * computeZScore LAMA dipanggil langsung (abs magnitude, sample
 * stdDev N-1, exclude current — semua perilaku engine tidak disalin).
 */
export function buildHabitAnomaly(
  outletPeriods: OutletPeriodAgg[],
  itemPeriods: ItemPeriodAgg[],
  topItems: ItemHabitRow[],
  currentMonthKey: string,
  thresholds: ZThresholds,
): HabitAnomalySection {
  const periods = byMonthKeyAsc(outletPeriods);
  const hist = periods.filter((p) => p.monthKey < currentMonthKey && p.hasData);
  const cur = periods.find((p) => p.monthKey === currentMonthKey);

  // COVERAGE-SPLIT: baseline Z Waste/Susut/Trial hanya dari bulan
  // yang nilai metriknya TERBUKTI (covered) — bulan berdata tapi
  // kolom metrik kosong (NULL ≠ nol) bukan "0" dan tidak boleh
  // menyeret mean/stddev turun palsu. Deviasi (Nominal) selalu ada
  // bila bulan berdata (kolom deviasi wajib), tanpa flag khusus.
  const metricDefs: { label: string; unit: string; pick: (_p: OutletPeriodAgg) => number | null }[] = [
    { label: 'Deviasi (Nominal)', unit: 'Rp', pick: (p) => (p.hasData ? p.absNomDev : null) },
    { label: 'Waste', unit: 'Rp', pick: (p) => (p.hasData && p.wasteCovered ? p.wasteNom : null) },
    { label: 'Susut', unit: 'Rp', pick: (p) => (p.hasData && p.susutCovered ? p.susutNom : null) },
    { label: 'Trial', unit: 'Rp', pick: (p) => (p.hasData && p.trialCovered ? p.trialNom : null) },
  ];

  const metrics: ZMetricRow[] = metricDefs.map((def) => {
    const current = cur ? def.pick(cur) : null;
    const historicalValues = hist.map((p) => def.pick(p)).filter((v): v is number => v != null);
    const res = computeZScore({
      currentValue: current,
      historicalValues,
      thresholds: {
        HISTORICAL_MIN_WEEKS: thresholds.HISTORICAL_MIN_WEEKS,
        HISTORICAL_ZSCORE_WARN: thresholds.HISTORICAL_ZSCORE_WARN,
        HISTORICAL_ZSCORE_HIGH: thresholds.HISTORICAL_ZSCORE_HIGH,
      },
    });
    const flag = zFlagFrom(res, current, thresholds);
    return {
      label: def.label,
      unit: def.unit,
      current: current != null ? roundTo(current, 2) : null,
      mean: res.sampleSize > 0 ? roundTo(res.mean, 2) : null,
      stdDev: res.sampleSize > 0 ? roundTo(res.stdDev, 3) : null,
      z: roundTo(res.zScore, 3),
      n: res.sampleSize,
      flag,
      cukupData: res.zScore != null,
    };
  });

  // Z per-item untuk 2 kebiasaan teratas — basis |Σ qtyDeviasi| bulanan.
  const topItemsZ: ItemZRow[] = [];
  for (const habit of topItems.slice(0, 2)) {
    const rows = byMonthKeyAsc(itemPeriods.filter((r) => r.item === habit.item));
    const histVals = rows
      .filter((r) => r.monthKey < currentMonthKey && r.rowCount > 0)
      .map((r) => Math.abs(r.qtyDev));
    const curRow = rows.find((r) => r.monthKey === currentMonthKey);
    const current = curRow && curRow.rowCount > 0 ? Math.abs(curRow.qtyDev) : null;
    const res = computeZScore({
      currentValue: current,
      historicalValues: histVals,
      thresholds: {
        HISTORICAL_MIN_WEEKS: thresholds.HISTORICAL_MIN_WEEKS,
        HISTORICAL_ZSCORE_WARN: thresholds.HISTORICAL_ZSCORE_WARN,
        HISTORICAL_ZSCORE_HIGH: thresholds.HISTORICAL_ZSCORE_HIGH,
      },
    });
    topItemsZ.push({
      item: habit.item,
      satuan: habit.satuan,
      currentQty: current != null ? roundTo(current, 3) : null,
      z: roundTo(res.zScore, 3),
      n: res.sampleSize,
      flag: zFlagFrom(res, current, thresholds),
    });
  }

  return {
    metrics,
    topItems: topItemsZ,
    minPeriods: thresholds.HISTORICAL_MIN_WEEKS,
    disclaimer:
      'Z-Score membandingkan periode berjalan vs riwayat outlet sendiri (weekLabel sama lintas bulan) — indikasi statistik, BUKAN penilaian kepatuhan SOP.',
  };
}

// ------------------------------------------------------------
// Bagian F — Perubahan Karakteristik (timeline)
// ------------------------------------------------------------

export function buildTimeline(
  outletPeriods: OutletPeriodAgg[],
  itemPeriods: ItemPeriodAgg[],
  wstProfile: WstProfile,
): TimelineSection {
  const periods = byMonthKeyAsc(outletPeriods);

  // Item deviasi terbesar per bulan (|Σ qtyDeviasi| — qty, satuan item).
  const topByMonth = new Map<string, { item: string; qty: number; satuan: string | null }>();
  for (const r of itemPeriods) {
    if (r.rowCount <= 0) continue;
    const mag = Math.abs(r.qtyDev);
    if (mag <= 0) continue;
    const cur = topByMonth.get(r.monthKey);
    if (!cur || mag > cur.qty) {
      topByMonth.set(r.monthKey, { item: r.item, qty: mag, satuan: r.satuan });
    }
  }

  const points: TimelinePoint[] = periods.map((p) => {
    const top = topByMonth.get(p.monthKey) ?? null;
    let arah: TimelinePoint['arah'];
    if (!p.hasData) arah = 'TIDAK_ADA';
    else if (p.lossNominal > p.surplusNominal) arah = 'LOSS';
    else if (p.surplusNominal > p.lossNominal) arah = 'SURPLUS';
    else arah = 'NEUTRAL';
    return {
      monthKey: p.monthKey,
      monthLabel: p.monthLabel,
      hasData: p.hasData,
      arah,
      lossNominal: roundTo(p.lossNominal, 2) ?? 0,
      surplusNominal: roundTo(p.surplusNominal, 2) ?? 0,
      wasteNom: roundTo(p.wasteNom, 2) ?? 0,
      susutNom: roundTo(p.susutNom, 2) ?? 0,
      trialNom: roundTo(p.trialNom, 2) ?? 0,
      wasteCovered: p.wasteCovered,
      susutCovered: p.susutCovered,
      trialCovered: p.trialCovered,
      sales: p.sales != null ? roundTo(p.sales, 2) : null,
      topDevItem: top?.item ?? null,
      topDevQty: top != null ? roundTo(top.qty, 3) : null,
      topDevSatuan: top?.satuan ?? null,
    };
  });

  // Transisi arah antar bulan berurutan YANG PUNYA DATA.
  const dataPoints = points.filter((p) => p.hasData);
  let arahDominanBerubah = 0;
  for (let i = 1; i < dataPoints.length; i += 1) {
    if (dataPoints[i].arah !== dataPoints[i - 1].arah) arahDominanBerubah += 1;
  }

  // Item yang paling sering jadi deviator terbesar.
  const counts = new Map<string, number>();
  for (const p of dataPoints) {
    if (p.topDevItem) counts.set(p.topDevItem, (counts.get(p.topDevItem) ?? 0) + 1);
  }
  let itemTeratasBerulang: TimelineSection['itemTeratasBerulang'] = null;
  for (const [item, count] of [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))) {
    if (count >= 2) {
      itemTeratasBerulang = { item, count };
      break;
    }
  }

  return {
    points,
    arahDominanBerubah,
    itemTeratasBerulang,
    wasteTrend: wstProfile.waste.trend,
    susutTrend: wstProfile.susut.trend,
    trialTrend: wstProfile.trial.trend,
  };
}

// ------------------------------------------------------------
// Bagian A — Ringkasan Karakteristik (narrative rule-based)
// ------------------------------------------------------------

/**
 * Naratif template — TANPA LLM/API eksternal (garis merah spec):
 * setiap kalimat adalah fungsi murni dari angka yang sudah
 * terverifikasi di atas. Data kurang → kalimat keterbatasan
 * EKSPLISIT (tidak pernah dikarang).
 */
export function buildNarrative(
  itemHabits: ItemHabitRow[],
  wstProfile: WstProfile,
  habitAnomaly: HabitAnomalySection,
  benchmark: BenchmarkSection,
  timeline: TimelineSection,
  periodCount: number,
  monthsWithData: number,
): NarrativeSection {
  const sentences: NarrativeSection['sentences'] = [];
  const cukupData = monthsWithData >= HABIT_MIN_COVERAGE;

  // 1. Kebiasaan teratas.
  const top = itemHabits[0];
  if (top && top.frequency > 0) {
    const arahTxt = top.arahDominan ? top.arahDominan.toLowerCase() : 'arah netral';
    sentences.push({
      kind: 'KEBIASAAN',
      text:
        `${top.item} menyimpang pada ${top.frequency} dari ${top.coverage} periode dengan data` +
        (top.avgDeviation != null
          ? ` — rata-rata ${fmtId(top.avgDeviation, 2)} ${top.satuan ?? 'unit'} per periode deviasi (arah ${arahTxt}).`
          : '.'),
    });
  } else if (cukupData) {
    sentences.push({
      kind: 'KEBIASAAN',
      text: 'Tidak ada item dengan deviasi berulang pada jendela data — tidak ada kebiasaan problematis yang teramati.',
    });
  }

  // 2. Arah dominan outlet.
  const dataPoints = timeline.points.filter((p) => p.hasData);
  if (dataPoints.length > 0) {
    const lossMonths = dataPoints.filter((p) => p.arah === 'LOSS').length;
    const surplusMonths = dataPoints.filter((p) => p.arah === 'SURPLUS').length;
    const netLabel =
      lossMonths > surplusMonths * 2 ? 'DEFISIT' : surplusMonths > lossMonths * 2 ? 'SURPLUS' : lossMonths === 0 && surplusMonths === 0 ? 'SEIMBANG' : 'CAMPURAN';
    sentences.push({
      kind: 'KEBIASAAN',
      text: `Arah deviasi dominan outlet: ${netLabel} — ${lossMonths} bulan defisit vs ${surplusMonths} bulan surplus dari ${dataPoints.length} bulan dengan data.`,
    });
  }

  // 3. Komposisi W/S/T.
  if (wstProfile.explainedTotal > 0 && wstProfile.dominant) {
    const label = wstProfile.dominant === 'W-DOMINANT' ? 'Waste' : wstProfile.dominant === 'S-DOMINANT' ? 'Susut' : 'Trial';
    const sharePct =
      label === 'Waste' ? wstProfile.waste.shareOfExplainedPct
        : label === 'Susut' ? wstProfile.susut.shareOfExplainedPct
          : wstProfile.trial.shareOfExplainedPct;
    sentences.push({
      kind: 'WST',
      text: `Karakter explained loss didominasi ${label} (${fmtId(sharePct, 1)}% dari Σ waste+susut+trial) — pola, bukan akar masalah.`,
    });
  } else {
    sentences.push({
      kind: 'WST',
      text: 'Tidak ada explained loss (waste+susut+trial = 0) dalam jendela — loss yang ada (jika ada) bersifat residual.',
    });
  }

  // 4. Trial vs jaringan (POPLIT-SPLIT: populasi saham ≠ populasi
  //  trial/sales — angka pembanding di kartu W/S/T; naratif hanya
  //  bilang populasi yang relevan dengan kesimpulan saham).
  const tv = wstProfile.trialVsNetwork;
  if (tv.verdict !== 'TIDAK_TERBANDING' && tv.outletTrialSharePct != null && tv.networkMedianTrialSharePct != null) {
    const verdictTxt =
      tv.verdict === 'DI_ATAS_JARINGAN'
        ? `DI ATAS level jaringan (saham trial ${fmtId(tv.outletTrialSharePct, 1)}% vs median jaringan ${fmtId(tv.networkMedianTrialSharePct, 1)}%, ${tv.comparableOutlets} resto pembanding)`
        : tv.verdict === 'DI_BAWAH_JARINGAN'
          ? `di bawah level jaringan (saham trial ${fmtId(tv.outletTrialSharePct, 1)}% vs median ${fmtId(tv.networkMedianTrialSharePct, 1)}%, ${tv.comparableOutlets} resto pembanding)`
          : `SESUAI level jaringan (saham trial ${fmtId(tv.outletTrialSharePct, 1)}% vs median ${fmtId(tv.networkMedianTrialSharePct, 1)}%, ${tv.comparableOutlets} resto pembanding)`;
    sentences.push({ kind: 'BENCHMARK', text: `Pemakaian trial ${verdictTxt}.` });
  } else {
    sentences.push({
      kind: 'BENCHMARK',
      text:
        wstProfile.trial.monthsCovered === 0
          ? 'Posisi trial vs jaringan belum dapat dinilai — outlet belum punya data trial terbukti pada jendela ini (kolom kosong ≠ nol).'
          : `Posisi trial vs jaringan belum dapat dinilai — resto pembanding dengan data W/S/T < ${BENCHMARK_MIN_COMPARABLE} (${tv.comparableOutlets} tersedia).`,
    });
  }

  // 5. Anomali Z teratas.
  const flagged = habitAnomaly.metrics.find((m) => m.z != null && (m.flag === 'HISTORICAL_HIGH' || m.flag === 'HISTORICAL_WARNING'));
  if (flagged) {
    sentences.push({
      kind: 'ANOMALI',
      text: `Anomali statistik periode berjalan: ${flagged.label} z=${fmtId(flagged.z, 2)} (${flagged.flag === 'HISTORICAL_HIGH' ? 'di atas ambang kritis' : 'peringatan'} vs riwayat sendiri).`,
    });
  } else if (habitAnomaly.metrics.length > 0 && habitAnomaly.metrics.every((m) => m.flag === 'INSUFFICIENT' || m.flag === 'TANPA_NILAI')) {
    sentences.push({
      kind: 'ANOMALI',
      text: `Belum cukup data historis untuk Z-Score (butuh ≥ ${habitAnomaly.minPeriods} bulan baseline; tersedia ${habitAnomaly.metrics[0]?.n ?? 0}).`,
    });
  } else {
    sentences.push({ kind: 'ANOMALI', text: 'Tidak ada anomali statistik vs riwayat sendiri pada periode berjalan.' });
  }

  // 6. Keterbatasan EKSPLISIT.
  if (!cukupData) {
    sentences.push({
      kind: 'KETERBATASAN',
      text: `Data belum cukup untuk menggambarkan karakteristik stabil — baru ${monthsWithData} bulan dengan data (jendela maks ${IDENTITAS_WINDOW_MONTHS} bulan, weekLabel sama).`,
    });
  } else if (periodCount < IDENTITAS_WINDOW_MONTHS) {
    sentences.push({
      kind: 'KETERBATASAN',
      text: `Jendela data baru ${periodCount} bulan (maks ${IDENTITAS_WINDOW_MONTHS}) — klasifikasi kebiasaan bisa berubah seiring data bertambah.`,
    });
  }
  if (benchmark.weakNote) {
    sentences.push({ kind: 'KETERBATASAN', text: benchmark.weakNote });
  }

  return { sentences, periodCount, monthsWithData, cukupData };
}

// ------------------------------------------------------------
// Orkestrasi pure (dipanggil index.ts setelah query layer)
// ------------------------------------------------------------

export function computeIdentitasResto(input: {
  outlet: { code: string; name: string | null; area: string | null };
  windowMonths: { monthKey: string; monthLabel: string }[];
  itemPeriods: ItemPeriodAgg[];
  outletPeriods: OutletPeriodAgg[];
  networkItems: NetworkItemAgg[];
  networkOutlets: NetworkOutletAgg[];
  currentMonthKey: string;
  monthLabel: string;
  weekLabel: string;
  zThresholds: ZThresholds;
}): IdentitasRestoResult {
  const {
    outlet, windowMonths, itemPeriods, outletPeriods, networkItems, networkOutlets,
    currentMonthKey, monthLabel, weekLabel, zThresholds,
  } = input;

  const periodCount = windowMonths.length;
  const monthsWithData = outletPeriods.filter((p) => p.hasData).length;

  // B — kebiasaan per item.
  const { rows: itemHabits, habitsTotal, cleanItemsCount } = buildItemHabits(itemPeriods);

  // C — profil W/S/T (outletCode: FOCUS-EXCLUDE median jaringan).
  const wstProfile = buildWstProfile(outletPeriods, itemPeriods, networkOutlets, outlet.code);

  // D — benchmark item atas.
  const benchmark = buildBenchmark(itemHabits, itemPeriods, networkItems, outlet.code, outlet.area);

  // E — habit vs anomaly (engine Z lama).
  const habitAnomaly = buildHabitAnomaly(outletPeriods, itemPeriods, itemHabits, currentMonthKey, zThresholds);

  // F — timeline.
  const timeline = buildTimeline(outletPeriods, itemPeriods, wstProfile);

  // A — naratif rule-based.
  const narrative = buildNarrative(
    itemHabits, wstProfile, habitAnomaly, benchmark, timeline, periodCount, monthsWithData,
  );

  const limitations: string[] = [];
  if (!narrative.cukupData) {
    limitations.push(`Hanya ${monthsWithData} bulan dengan data — klasifikasi kebiasaan belum stabil.`);
  }
  if (benchmark.weakNote) limitations.push(benchmark.weakNote);
  if (wstProfile.trialVsNetwork.weak) {
    limitations.push('Perbandingan trial vs jaringan lemah — populasi pembanding kecil.');
  }
  limitations.push('Semua metrik memakai snapshot kumulatif MTD pada weekLabel yang sama lintas bulan.');

  return {
    outlet,
    window: {
      monthLabel,
      weekLabel,
      months: byMonthKeyAsc(windowMonths).map((m) => m.monthLabel),
      monthsWithData,
      windowMonths: IDENTITAS_WINDOW_MONTHS,
    },
    narrative,
    itemHabits,
    itemHabitsTotal: habitsTotal,
    cleanItemsCount,
    habitsLimit: HABITS_TABLE_LIMIT,
    wstProfile,
    benchmark,
    habitAnomaly,
    timeline,
    meta: {
      generatedAt: new Date().toISOString(),
      limitations,
    },
  };
}
