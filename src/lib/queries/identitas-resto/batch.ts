// ============================================================
//  Identitas Resto Multi-Outlet — BATCH orchestrator
//  --------------------------------------------------------
//  queryIdentitasRestoBatch: sidik jari operasional N outlet
//  (1..IDENTITAS_BATCH_MAX_OUTLETS) dalam SATU pipeline:
//
//    Q1 windowMonths ──► [B2 itemPeriodsBatch ∥ B3 outletPeriods-
//                         Batch ∥ Q5 networkOutlets] ──► Q4 network-
//                         Items (itemId IN UNION top-deviasi SELURUH
//                         outlet) ──► computeIdentitasResto per outlet
//                         (mesin komputasi single-mode DIPAKAI ULANG,
//                         bukan disalin).
//
//  Jumlah round-trip TIDAK bertambah dengan jumlah outlet (spec
//  multi-outlet catatan teknis A — "jangan memanggil API lama
//  berulang kali"): B1+B2+B3 diagregasi pada grain outlet, Q4 satu
//  query untuk UNION item seluruh outlet, Q5 populasi scope filter
//  PENUH dijalankan SEKALI (statistik pembanding jaringan tidak
//  dihitung ulang per outlet).
//
//  Perhitungan SETIAP outlet tetap TERPISAH (spec catatan teknis B
//  — "jangan menggabungkan identitas beberapa resto menjadi satu
//  angka"): computeIdentitasResto dipanggil per outlet dengan slice
//  data outlet itu; benchmark median AREA mengikuti area outlet
//  masing-masing (Resto Jakarta dibandingkan populasi area Jakarta,
//  bukan populasi area Bandung — derive per outlet.area di compute,
//  yang sudah benar sejak single-mode); FOCUS-EXCLUDE tetap di
//  compute (populasi jaringan PENUH dikirim ke setiap pemanggilan;
//  compute membuang outlet fokusnya sendiri).
//
//  Catatan C (jangan mengubah FilterBar global) dan D (tanpa
//  keepPreviousData + cache key memuat daftar outlet) adalah
//  tanggung jawab KLIEN (store tab-lokal + hook) — lihat
//  useIdentitasRestoBatch + identitas-batch store.
//
//  ⚠️ BUNDLE-SAFE (aturan PRICE-1): komponen klien WAJIB
//  `import type` dari './shared' langsung — value-import file ini
//  menyeret rantai server (query → db → Prisma) ke graph klien.
// ============================================================

import { getRuntimeThresholds } from '@/lib/settings';
import type { SqlFilterOpts } from '../shared';
import { BENCHMARK_TOP_ITEMS, IDENTITAS_WINDOW_MONTHS } from './shared';
import type { IdentitasRestoBatchResult, IdentitasRestoResult } from './shared';
import { buildItemHabits, computeIdentitasResto } from './compute';
import {
  queryNetworkItemAggs,
  queryNetworkOutlets,
  queryOutletIdentities,
  queryOutletItemPeriodsBatch,
  queryOutletPeriodsBatch,
  queryWindowMonths,
} from './query';

export interface IdentitasRestoBatchParams {
  monthLabel: string;
  weekLabel: string;
  currentMonthKey: string;
  /** Kode outlet yang diminta (duplikat/tanda spasi dibersihkan
   *  di sini; urutan APA PUN diinput → keluaran terurut abjad kode
   *  — deterministik untuk cache key dan tampilan). */
  outletCodes: string[];
  filters: SqlFilterOpts;
  /** Identitas outlet hasil guard route (LOOKUP-REUSE — route
   *  sudah SELECT N outlet sebelum cache; lewatkan query ulang).
   *  Opsional: pemanggil internal tanpa guard tetap memakai jalur
   *  lookup otomatis (B1). */
  outletIdentities?: Array<{
    code: string; name: string | null; area: string | null; outletId: number;
  }>;
}

/**
 * Sidik jari operasional banyak outlet. SEMUA kode `outletCodes`
 * wajib valid (route memvalidasi keberadaan SEBELUM cache — guard
 * AUDIT-002-EW-4, 400 bukan hasil ter-cache setengah kosong);
 * lewatkan `outletIdentities` dari route supaya guard + orchestrator
 * memakai SATU lookup (P1 PERF: tanpa query identitas ganda).
 */
export async function queryIdentitasRestoBatch(params: IdentitasRestoBatchParams): Promise<IdentitasRestoBatchResult> {
  const { monthLabel, weekLabel, currentMonthKey, filters, outletIdentities } = params;

  // Dedup + urut abjad (deterministik: cache key + urutan payload).
  const codes = [...new Set(params.outletCodes.map((c) => c.trim()).filter(Boolean))].sort((a, b) =>
    a.localeCompare(b),
  );
  if (codes.length === 0) {
    throw new Error('Batch identitas memerlukan minimal satu kode outlet');
  }

  // Guard jaring pengaman internal — route sudah memvalidasi semua
  // kode; pemanggil internal tanpa guard mendapat error eksplisit,
  // bukan hasil diam-diam tanpa outlet itu.
  const identities = outletIdentities ?? (await queryOutletIdentities(codes));
  const identityByCode = new Map(identities.map((i) => [i.code, i]));
  const missing = codes.filter((c) => !identityByCode.has(c));
  if (missing.length > 0) {
    throw new Error(`Outlet tidak ditemukan: ${missing.join(', ')}`);
  }

  // Thresholds runtime — SATU pembacaan untuk seluruh batch (mesin
  // Z-Score yang sama dengan tab Historical, dipakai ulang).
  const th = await getRuntimeThresholds();
  const zThresholds = {
    HISTORICAL_MIN_WEEKS: th.HISTORICAL_MIN_WEEKS,
    HISTORICAL_ZSCORE_WARN: th.HISTORICAL_ZSCORE_WARN,
    HISTORICAL_ZSCORE_HIGH: th.HISTORICAL_ZSCORE_HIGH,
  };

  // Q1 — jendela same-week SATU KALI untuk seluruh batch (spec
  // catatan teknis A: "mengambil periode satu kali").
  const windowMonths = await queryWindowMonths(currentMonthKey, weekLabel);
  const monthKeys = windowMonths.map((m) => m.monthKey);

  // B2 ∥ B3 ∥ Q5 — tiga agregat set-based paralel; Q5 populasi
  // scope filter PENUH sekali (statistik jaringan SATU KALI).
  const [itemPeriodsBatch, outletPeriodsBatch, networkOutlets] = await Promise.all([
    queryOutletItemPeriodsBatch(codes, weekLabel, monthKeys),
    queryOutletPeriodsBatch(codes, weekLabel, windowMonths),
    queryNetworkOutlets(filters, weekLabel, windowMonths),
  ]);

  // Slice per outlet (grain baris sudah memuat outletCode).
  const itemsByOutlet = new Map<string, typeof itemPeriodsBatch>();
  const periodsByOutlet = new Map<string, typeof outletPeriodsBatch>();
  for (const row of itemPeriodsBatch) {
    const list = itemsByOutlet.get(row.outletCode);
    if (list) list.push(row);
    else itemsByOutlet.set(row.outletCode, [row]);
  }
  for (const row of outletPeriodsBatch) {
    const list = periodsByOutlet.get(row.outletCode);
    if (list) list.push(row);
    else periodsByOutlet.set(row.outletCode, [row]);
  }

  // Q4 — SATU query untuk UNION item top-deviasi seluruh outlet
  // (set-based; idem single-mode: benchmark ids = top BENCHMARK_TOP_
  // ITEMS dari urutan tabel kebiasaan outlet tsb).
  const benchmarkIdsByOutlet = new Map<string, number[]>();
  const unionItemIds = new Set<number>();
  for (const code of codes) {
    const items = (itemsByOutlet.get(code) ?? []).map(({ outletCode: _oc, ...rest }) => rest);
    const { rows: topHabits } = buildItemHabits(items);
    const ids = [...new Set(topHabits.slice(0, BENCHMARK_TOP_ITEMS).map((r) => r.itemId))]
      .filter((id) => id > 0);
    benchmarkIdsByOutlet.set(code, ids);
    for (const id of ids) unionItemIds.add(id);
  }
  const networkItems = unionItemIds.size > 0
    ? await queryNetworkItemAggs(filters, weekLabel, monthKeys, [...unionItemIds])
    : [];
  const networkItemsByItem = new Map<number, typeof networkItems>();
  for (const row of networkItems) {
    const list = networkItemsByItem.get(row.itemId);
    if (list) list.push(row);
    else networkItemsByItem.set(row.itemId, [row]);
  }

  // Compute per outlet — TERPISAH (spec B). Slice networkItems =
  // HANYA item benchmark outlet itu (idem single-mode kontrak
  // compute: baris peer untuk item yang di-benchmark outlet fokus).
  const outlets: IdentitasRestoResult[] = codes.map((code) => {
    const identity = identityByCode.get(code)!;
    const items = (itemsByOutlet.get(code) ?? []).map(({ outletCode: _oc, ...rest }) => rest);
    const periods = (periodsByOutlet.get(code) ?? []).map(({ outletCode: _oc, ...rest }) => rest);
    const benchmarkIds = new Set(benchmarkIdsByOutlet.get(code) ?? []);
    const outletNetworkItems = benchmarkIds.size === 0
      ? []
      : networkItems.filter((r) => benchmarkIds.has(r.itemId));
    return computeIdentitasResto({
      outlet: { code: identity.code, name: identity.name, area: identity.area },
      windowMonths,
      itemPeriods: items,
      outletPeriods: periods,
      networkItems: outletNetworkItems,
      networkOutlets,
      currentMonthKey,
      monthLabel,
      weekLabel,
      zThresholds,
    });
  });

  // Batch-level meta: bulan jendela dengan data dari ≥ 1 outlet
  // terpilih (per-outlet monthsWithData tetap di masing-masing
  // result.window.monthsWithData — angka BERBEDA per outlet).
  const monthsWithData = periodsByOutlet.size === 0
    ? 0
    : windowMonths.filter((m) =>
        [...periodsByOutlet.values()].some((rows) =>
          rows.some((r) => r.monthKey === m.monthKey && r.hasData),
        ),
      ).length;

  const limitations: string[] = [];
  if (windowMonths.length === 0) {
    limitations.push('Tidak ada bulan same-week dalam jendela — data belum mencakup minggu ini.');
  }
  const outletsTanpaData = outlets.filter((o) => o.window.monthsWithData === 0).length;
  if (outletsTanpaData > 0) {
    limitations.push(
      `${outletsTanpaData} dari ${outlets.length} outlet terpilih tidak punya data pada minggu ini — identitasnya menampilkan kerangka kosong (bukan deviasi nol).`,
    );
  }

  return {
    window: {
      monthLabel,
      weekLabel,
      months: [...windowMonths].sort((a, b) => (a.monthKey < b.monthKey ? -1 : 1)).map((m) => m.monthLabel),
      monthsWithData,
      windowMonths: IDENTITAS_WINDOW_MONTHS,
    },
    outlets,
    meta: {
      generatedAt: new Date().toISOString(),
      limitations,
    },
  };
}
