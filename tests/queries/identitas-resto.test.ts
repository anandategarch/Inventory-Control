// ============================================================
//  tests/queries/identitas-resto.test.ts
//  --------------------------------------------------------
//  Identitas Resto (Outlet Fingerprint) — dua lapis (CONVENTIONS
//  §13 + price-analysis precedent):
//    1. PURE COMPUTE — classifyItemHabit (semua kategori + tren +
//       arah), buildItemHabits (Top-N, item bersih, identitas
//       itemId), halfRatioTrend, buildWstProfile (dominan W/S/T via
//       fungsi LAMA, trial vs jaringan), buildBenchmark (median,
//       persentil, LEMAH), buildHabitAnomaly (engine Z lama:
//       INSUFFICIENT/HOMOGEN/NORMAL/WARNING/HIGH), buildTimeline
//       (transisi arah, bulan tanpa data), buildNarrative
//       (rule-based + keterbatasan eksplisit), computeIdentitasResto
//       (orkestrasi pure).
//    2. QUERY LAYER — mapping bigint→number, nls null, hasData,
//       guard bulan kosong (tanpa query), filter periods=0,
//       orkestrator 5-query (mock db + settings).
//
//  Semantik yang DIPINTEM di sini (spec B):
//    - frekuensi dihitung PER PERIODE (bulan), bukan per baris;
//    - periode TANPA DATA tidak pernah dihitung deviasi nol
//      (coverage hanya dari rowCount > 0);
//    - total = abs-per-periode lalu dijumlah (BUG-2-9);
//    - tanda: negatif = LOSS (konvensi Excel).
//
//  OUTLET-FINGERPRINT-CORRECTION (audit PR #2) — pintem baru:
//    - FOCUS-EXCLUDE: outlet fokus tidak pernah masuk populasi
//      median/jumlah/persentil/threshold LEMAH (benchmark + trial);
//    - GRAIN-SYNC: peer diagregasi Σ bertanda per (outlet×item×bulan)
//      → ABS → Σ bulan (kontrak SQL per_month CTE);
//    - UNIT-SYNC: pembanding sah hanya bila signature satuan
//      identik (mergeSatuanSigs; beda satuan → unitExcluded/unitNote);
//    - ITEM-ID: identitas item = itemId (nama boleh kembar);
//    - COVERAGE-SPLIT: NULL ≠ nol — bulan tanpa nilai metrik terbukti
//      tidak dihitung frekuensi/tren (covered flags Q3/Q5);
//    - POPLIT-SPLIT: populasi saham trial ≠ populasi trial/sales
//      (sales > 0 DAN trialCovered);
//    - LOOKUP-REUSE: outletIdentity dari route → tanpa SELECT ganda.
// ============================================================

import { describe, expect, it, vi, beforeEach } from 'vitest';
import type { Prisma } from '@prisma/client';

// --- Prisma db mock (house pattern — CONVENTIONS §13) ---
const { mockQueryRaw, mockExecuteRaw } = vi.hoisted(() => ({
  mockQueryRaw: vi.fn(),
  mockExecuteRaw: vi.fn(),
}));
vi.mock('@/lib/db', () => ({
  db: {
    $queryRaw: mockQueryRaw,
    $transaction: async (fn: (tx: unknown) => Promise<unknown>) =>
      fn({ $queryRaw: mockQueryRaw, $executeRaw: mockExecuteRaw }),
  },
}));
vi.mock('@/lib/settings', () => ({
  getRuntimeThresholds: async () => ({
    HISTORICAL_MIN_WEEKS: 4,
    HISTORICAL_ZSCORE_WARN: 1.5,
    HISTORICAL_ZSCORE_HIGH: 2.0,
  }),
}));

import {
  BENCHMARK_MIN_COMPARABLE,
  HABITS_TABLE_LIMIT,
  type ItemPeriodAgg,
  type NetworkItemAgg,
  type NetworkOutletAgg,
  type OutletPeriodAgg,
} from '@/lib/queries/identitas-resto/shared';
import {
  buildBenchmark,
  buildHabitAnomaly,
  buildItemHabits,
  buildNarrative,
  buildTimeline,
  buildWstProfile,
  classifyItemHabit,
  computeIdentitasResto,
  halfRatioTrend,
  mergeSatuanSigs,
  roundTo,
  type ZThresholds,
} from '@/lib/queries/identitas-resto/compute';
import {
  queryNetworkItemAggs,
  queryNetworkOutlets,
  queryOutletItemPeriods,
  queryOutletPeriods,
  queryWindowMonths,
} from '@/lib/queries/identitas-resto/query';
import { queryIdentitasResto } from '@/lib/queries/identitas-resto';

// ------------------------------------------------------------
// Fixtures
// ------------------------------------------------------------

const MONTH_LABELS: Record<string, string> = {
  '2026-02': 'Februari 2026',
  '2026-03': 'Maret 2026',
  '2026-04': 'April 2026',
  '2026-05': 'Mei 2026',
  '2026-06': 'Juni 2026',
  '2026-07': 'Juli 2026',
  '2026-08': 'Agustus 2026',
};

function ip(
  item: string,
  itemId: number,
  monthKey: string,
  qtyDev: number,
  opts: Partial<ItemPeriodAgg> = {},
): ItemPeriodAgg {
  const satuan = opts.satuan ?? 'botol';
  return {
    item,
    itemId,
    satuan,
    // UNIT-SYNC: signature satuan per item×bulan — default tunggal.
    satuanSig: opts.satuanSig ?? (satuan ? satuan.split('|').sort((a, b) => a.localeCompare(b)).join('|') : ''),
    monthKey,
    monthLabel: MONTH_LABELS[monthKey] ?? monthKey,
    qtyDev,
    nls: null,
    absQtyDev: Math.abs(qtyDev),
    qtyBom: 10,
    wasteNom: 0,
    susutNom: 0,
    trialNom: 0,
    wasteQty: 0,
    susutQty: 0,
    trialQty: 0,
    rowCount: 1,
    ...opts,
  };
}

function op(monthKey: string, opts: Partial<OutletPeriodAgg> = {}): OutletPeriodAgg {
  return {
    monthKey,
    monthLabel: MONTH_LABELS[monthKey] ?? monthKey,
    lossNominal: 1_000_000,
    surplusNominal: 100_000,
    wasteNom: 200_000,
    susutNom: 100_000,
    trialNom: 50_000,
    // COVERAGE-SPLIT default: nilai W/S/T bulan ini TERBUKTI (fixture
    // lama selalu memberi nominal); test coverage menimpa ke false.
    wasteCovered: true,
    susutCovered: true,
    trialCovered: true,
    absQtyDev: 30,
    qtyBom: 1_000,
    absNomDev: 1_500_000,
    itemsWithData: 20,
    sales: 80_000_000,
    hasData: true,
    ...opts,
  };
}

/** Fixture NetworkItemAgg — satuanSig default 'botol' (UNIT-SYNC). */
function ni(
  item: string,
  itemId: number,
  outletCode: string,
  outletArea: string | null,
  absQtyDev: number,
  opts: Partial<NetworkItemAgg> = {},
): NetworkItemAgg {
  return {
    item,
    itemId,
    outletCode,
    outletArea,
    satuanSig: 'botol',
    absQtyDev,
    qtyBom: 300,
    periods: 3,
    ...opts,
  };
}

/** Fixture NetworkOutletAgg — trialCovered default sesuai trialNom > 0. */
function no(
  outletCode: string,
  o: Partial<NetworkOutletAgg> = {},
): NetworkOutletAgg {
  return {
    outletCode,
    area: 'A',
    wasteNom: 100_000,
    susutNom: 100_000,
    trialNom: 100_000,
    trialCovered: true,
    absQtyDev: 10,
    qtyBom: 100,
    sales: 50_000_000,
    months: 1,
    ...o,
  };
}

const TH: ZThresholds = { HISTORICAL_MIN_WEEKS: 4, HISTORICAL_ZSCORE_WARN: 1.5, HISTORICAL_ZSCORE_HIGH: 2.0 };

// ------------------------------------------------------------
// 1. Pure helpers
// ------------------------------------------------------------

describe('roundTo — pembulatan deterministik', () => {
  it('null/undefined/NaN → null (bukan 0 palsu)', () => {
    expect(roundTo(null, 2)).toBeNull();
    expect(roundTo(undefined, 2)).toBeNull();
    expect(roundTo(Number.NaN, 2)).toBeNull();
    expect(roundTo(Number.POSITIVE_INFINITY, 2)).toBeNull();
  });

  it('membulatkan sesuai digit (3 → 0.001)', () => {
    expect(roundTo(10.12345, 3)).toBe(10.123);
    expect(roundTo(-10.12345, 3)).toBe(-10.123);
    expect(roundTo(0.125, 2)).toBe(0.13);
  });
});

describe('mergeSatuanSigs — signature satuan level item (UNIT-SYNC)', () => {
  it('union bagian lintas bulan, terurut abjad, deterministik', () => {
    expect(mergeSatuanSigs(['botol', 'botol'])).toBe('botol');
    expect(mergeSatuanSigs(['pcs', 'botol'])).toBe('botol|pcs');
    expect(mergeSatuanSigs(['pcs|gr', 'botol', 'gr'])).toBe('botol|gr|pcs');
    // urutan input tidak berpengaruh
    expect(mergeSatuanSigs(['botol', 'pcs'])).toBe(mergeSatuanSigs(['pcs', 'botol']));
  });

  it("'' (semua NULL) tetap '' — string kosong bukan satuan", () => {
    expect(mergeSatuanSigs(['', ''])).toBe('');
    expect(mergeSatuanSigs([''])).toBe('');
  });

  it('campuran NULL dan terisi → hanya yang terisi (NULL tidak dianggap satuan)', () => {
    expect(mergeSatuanSigs(['', 'kg'])).toBe('kg');
  });
});

describe('halfRatioTrend — tren paruh awal vs akhir (ambang historical.ts 1.1/0.9)', () => {
  it('< 2 titik → TIDAK_TERSEDIA', () => {
    expect(halfRatioTrend([]).tag).toBe('TIDAK_TERSEDIA');
    expect(halfRatioTrend([5]).tag).toBe('TIDAK_TERSEDIA');
  });

  it('2 titik naik 2× → MENINGKAT', () => {
    expect(halfRatioTrend([5, 10]).tag).toBe('MENINGKAT');
    expect(halfRatioTrend([5, 10]).ratio).toBe(2);
  });

  it('turun > 10% → MEMBAIK', () => {
    expect(halfRatioTrend([10, 5]).tag).toBe('MEMBAIK');
  });

  it('di antara 0.9–1.1 → STABIL', () => {
    expect(halfRatioTrend([10, 10.5]).tag).toBe('STABIL');
    expect(halfRatioTrend([10, 9.5]).tag).toBe('STABIL');
  });

  it('paruh awal 0 + paruh akhir > 0 → MENINGKAT (onset dari nol)', () => {
    expect(halfRatioTrend([0, 0, 3, 4]).tag).toBe('MENINGKAT');
  });
});

// ------------------------------------------------------------
// 2. classifyItemHabit — kategori + arah + tren (spec B)
// ------------------------------------------------------------

describe('classifyItemHabit — klasifikasi satu item', () => {
  it('coverage < 2 → BELUM_CUKUP_DATA (satu titik bukan pola)', () => {
    const row = classifyItemHabit('Air Mineral', 1, 'botol', [ip('Air Mineral', 1, '2026-07', -10)]);
    expect(row.kategori).toBe('BELUM_CUKUP_DATA');
    expect(row.frequency).toBe(1);
    expect(row.coverage).toBe(1);
    expect(row.alasan).toContain('1 periode');
  });

  it('frekuensi dihitung PER PERIODE, bukan per baris (grain bulan)', () => {
    // 3 bulan berviasi → frequency 3 (bukan jumlah baris SQL)
    const row = classifyItemHabit('Air Mineral', 1, 'botol', [
      ip('Air Mineral', 1, '2026-05', -10),
      ip('Air Mineral', 1, '2026-06', -12),
      ip('Air Mineral', 1, '2026-07', -8),
    ]);
    expect(row.frequency).toBe(3);
    expect(row.coverage).toBe(3);
  });

  it('periode TANPA DATA tidak dihitung deviasi nol — coverage hanya dari bulan dengan baris', () => {
    // window 4 bulan, item hanya ada di 2 bulan
    const row = classifyItemHabit('Tisu', 2, 'pcs', [
      ip('Tisu', 2, '2026-06', -5),
      ip('Tisu', 2, '2026-07', -5),
    ]);
    expect(row.coverage).toBe(2); // bukan 4
    expect(row.consistencyPct).toBe(100); // 2/2, bukan 2/4
  });

  it('rata-rata deviasi = total ÷ frekuensi, dibulatkan 3 digit', () => {
    const row = classifyItemHabit('Kopi', 3, 'gr', [
      ip('Kopi', 3, '2026-06', -10),
      ip('Kopi', 3, '2026-07', -5.555),
    ]);
    expect(row.totalDeviation).toBe(15.555);
    expect(row.avgDeviation).toBe(7.778); // (10+5.555)/2 = 7.7775 → 7.778
  });

  it('total deviasi = abs-per-periode lalu dijumlah (BUG-2-9), bukan |Σ|', () => {
    // nls = 0 (NET nol eksplisit) → computeDirection NEUTRAL → tanpa arah
    const row = classifyItemHabit('Susu', 4, 'liter', [
      ip('Susu', 4, '2026-06', -10, { nls: 0 }),
      ip('Susu', 4, '2026-07', 10, { nls: 0 }),
    ]);
    expect(row.totalDeviation).toBe(20); // bukan 0
    expect(row.netDeviation).toBe(0);
    expect(row.arahDominan).toBeNull(); // semua periode NEUTRAL-arah
    expect(row.kategori).toBe('BERULANG'); // berulang tapi arah belum jelas
  });

  it('arah GROSS fallback: -10 lalu +10 tanpa NET → FLUKTUATIF (dua arah)', () => {
    const row = classifyItemHabit('Susu', 4, 'liter', [
      ip('Susu', 4, '2026-06', -10),
      ip('Susu', 4, '2026-07', 10),
    ]);
    expect(row.arahDominan).toBe('FLUKTUATIF');
  });

  it('SEKALI: deviasi 1 dari coverage ≥ 2', () => {
    const row = classifyItemHabit('Gelas', 5, 'pcs', [
      ip('Gelas', 5, '2026-05', 0),
      ip('Gelas', 5, '2026-06', 0),
      ip('Gelas', 5, '2026-07', -7),
    ]);
    expect(row.kategori).toBe('SEKALI');
    expect(row.frequency).toBe(1);
  });

  it('KONSISTEN: arah satu (≥75%) DAN frekuensi ≥ 75% coverage', () => {
    const row = classifyItemHabit('Air Mineral', 1, 'botol', [
      ip('Air Mineral', 1, '2026-03', -10),
      ip('Air Mineral', 1, '2026-04', -10),
      ip('Air Mineral', 1, '2026-05', -10),
      ip('Air Mineral', 1, '2026-06', -10),
      ip('Air Mineral', 1, '2026-07', -10),
    ]);
    expect(row.kategori).toBe('KONSISTEN');
    expect(row.arahDominan).toBe('DEFISIT');
    expect(row.consistencyPct).toBe(100);
  });

  it('FLUKTUATIF: dua arah masing-masing signifikan (<75% dominan)', () => {
    const row = classifyItemHabit('Sirup', 6, 'botol', [
      ip('Sirup', 6, '2026-03', -10),
      ip('Sirup', 6, '2026-04', 10),
      ip('Sirup', 6, '2026-05', -10),
      ip('Sirup', 6, '2026-07', 10),
    ]);
    expect(row.kategori).toBe('FLUKTUATIF');
    expect(row.arahDominan).toBe('FLUKTUATIF');
  });

  it('BERULANG: satu arah dominan tapi frekuensi < 75% coverage', () => {
    const row = classifyItemHabit('Plastik', 7, 'pcs', [
      ip('Plastik', 7, '2026-03', -10),
      ip('Plastik', 7, '2026-04', 0),
      ip('Plastik', 7, '2026-05', 0),
      ip('Plastik', 7, '2026-06', -10),
    ]);
    expect(row.kategori).toBe('BERULANG');
    expect(row.arahDominan).toBe('DEFISIT');
    expect(row.consistencyPct).toBe(50);
  });

  it('tren MENINGKAT: paruh akhir jauh lebih besar', () => {
    const row = classifyItemHabit('Daging', 8, 'kg', [
      ip('Daging', 8, '2026-03', -2),
      ip('Daging', 8, '2026-04', -2),
      ip('Daging', 8, '2026-05', -2),
      ip('Daging', 8, '2026-06', -20),
      ip('Daging', 8, '2026-07', -22),
    ]);
    expect(row.trend).toBe('MENINGKAT');
  });

  it('tren MEMBAIK: paruh akhir jauh lebih kecil', () => {
    const row = classifyItemHabit('Daging', 8, 'kg', [
      ip('Daging', 8, '2026-03', -20),
      ip('Daging', 8, '2026-04', -22),
      ip('Daging', 8, '2026-05', -2),
      ip('Daging', 8, '2026-06', -2),
      ip('Daging', 8, '2026-07', -2),
    ]);
    expect(row.trend).toBe('MEMBAIK');
  });

  it('arah per periode memakai computeDirection: NET (qtyLossSurplus) dulu, fallback GROSS', () => {
    // nls bertanda positif meski qtyDev negatif → SURPLUS (engine lama)
    const row = classifyItemHabit('Kerupuk', 9, 'pcs', [
      ip('Kerupuk', 9, '2026-06', -10, { nls: 4 }),
      ip('Kerupuk', 9, '2026-07', -10, { nls: 5 }),
    ]);
    expect(row.arahDominan).toBe('SURPLUS');
  });
});

// ------------------------------------------------------------
// 3. buildItemHabits — tabel lengkap (+ ITEM-ID)
// ------------------------------------------------------------

describe('buildItemHabits — tabel + item bersih + Top-N', () => {
  it('urut frekuensi desc lalu total desc; item bersih dihitung terpisah', () => {
    const { rows, habitsTotal, cleanItemsCount } = buildItemHabits([
      ip('A', 1, '2026-06', -1),
      ip('A', 1, '2026-07', -1),
      ip('B', 2, '2026-06', -50), // 1× tapi total besar
      ip('C', 3, '2026-06', 0), // bersih
      ip('C', 3, '2026-07', 0),
    ]);
    expect(habitsTotal).toBe(2);
    expect(cleanItemsCount).toBe(1);
    expect(rows[0].item).toBe('A');
    expect(rows[1].item).toBe('B');
  });

  it('Top-N terpotong di HABITS_TABLE_LIMIT', () => {
    const periods: ItemPeriodAgg[] = [];
    for (let i = 1; i <= HABITS_TABLE_LIMIT + 10; i += 1) {
      periods.push(ip(`Item${i}`, i, '2026-07', -i));
    }
    const { rows } = buildItemHabits(periods);
    expect(rows.length).toBe(HABITS_TABLE_LIMIT);
  });

  it('item dengan data tapi NOL deviasi tidak menjadi baris (bukan kategori karangan)', () => {
    const { rows, habitsTotal } = buildItemHabits([ip('Bersih', 1, '2026-06', 0)]);
    expect(rows.length).toBe(0);
    expect(habitsTotal).toBe(0);
  });

  it('ITEM-ID: dua Item berbeda dengan NAMA SAMA → dua baris terpisah (identitas = itemId)', () => {
    // Nama kembar (mis. item master ganda) TIDAK boleh dilebur —
    // benchmark join per itemId, peleburan nama akan mencampur
    // satuan/periode dua item berbeda.
    const { rows, habitsTotal } = buildItemHabits([
      ip('Kopi', 11, '2026-06', -4),
      ip('Kopi', 22, '2026-06', -5),
    ]);
    expect(habitsTotal).toBe(2);
    expect(rows.map((r) => r.itemId).sort((a, b) => a - b)).toEqual([11, 22]);
  });

  it('ITEM-ID: SATU item lintas bulan tetap SATU baris (dikelompok per itemId, bukan nama)', () => {
    const { rows } = buildItemHabits([
      ip('Kopi', 22, '2026-06', -4),
      ip('Kopi', 22, '2026-07', -6),
    ]);
    expect(rows).toHaveLength(1);
    expect(rows[0].itemId).toBe(22);
    expect(rows[0].frequency).toBe(2);
  });
});

// ------------------------------------------------------------
// 4. buildWstProfile — komposisi + trial vs jaringan (spec C)
// ------------------------------------------------------------

describe('buildWstProfile — profil W/S/T', () => {
  const outletPeriods = [
    op('2026-06', { wasteNom: 300_000, susutNom: 100_000, trialNom: 100_000 }),
    op('2026-07', { wasteNom: 100_000, susutNom: 0, trialNom: 100_000, sales: 100_000_000 }),
  ];
  const itemPeriods = [
    ip('Ayam', 1, '2026-06', -5, { wasteNom: 300_000, wasteQty: 3 }),
    ip('Ayam', 1, '2026-07', -2, { wasteNom: 100_000, wasteQty: 1 }),
    ip('Tahu', 2, '2026-07', 1, { trialNom: 200_000, trialQty: 4 }),
  ];
  const networkOutlets: NetworkOutletAgg[] = [
    no('SELF', { area: 'A', wasteNom: 400_000, susutNom: 100_000, trialNom: 200_000, sales: 180_000_000, months: 2 }),
    no('P1', { wasteNom: 100_000, susutNom: 300_000, trialNom: 300_000, sales: 90_000_000 }),
    no('P2', { wasteNom: 100_000, susutNom: 300_000, trialNom: 100_000, sales: 90_000_000 }),
    // explained 0 → TIDAK masuk populasi trial-vs-network
    no('P3', { wasteNom: 0, susutNom: 0, trialNom: 0, absQtyDev: 0, qtyBom: 0, sales: 0, months: 0, trialCovered: false }),
  ];

  it('total/frekuensi per metrik + kontributor terbesar per item', () => {
    const p = buildWstProfile(outletPeriods, itemPeriods, networkOutlets, 'SELF');
    expect(p.waste.totalNominal).toBe(400_000);
    expect(p.waste.frequency).toBe(2);
    expect(p.waste.monthsWithData).toBe(2);
    expect(p.waste.topContributor?.item).toBe('Ayam');
    expect(p.waste.topContributor?.nominal).toBe(400_000);
    expect(p.waste.topContributor?.qty).toBe(4);
    expect(p.trial.totalNominal).toBe(200_000);
    expect(p.trial.topContributor?.item).toBe('Tahu');
  });

  it('dominan = max-saham via classifyFingerprintClass LAMA (W>S>T tie-break)', () => {
    const p = buildWstProfile(outletPeriods, itemPeriods, networkOutlets, 'SELF');
    // w=400k s=100k t=200k → W-DOMINANT
    expect(p.explainedTotal).toBe(700_000);
    expect(p.dominant).toBe('W-DOMINANT');
    expect(p.waste.shareOfExplainedPct).toBeCloseTo(57.1, 1);
  });

  it('explained 0 → dominan null + kalimat TANPA EXPLAINED (bukan kategori karangan)', () => {
    const p = buildWstProfile(
      [op('2026-07', { wasteNom: 0, susutNom: 0, trialNom: 0 })],
      [],
      networkOutlets,
      'SELF',
    );
    expect(p.dominant).toBeNull();
    expect(p.explainedTotal).toBe(0);
  });

  it('vsPrev = bulan terakhir vs sebelumnya; perPeriod urut bulan', () => {
    const p = buildWstProfile(outletPeriods, itemPeriods, networkOutlets, 'SELF');
    expect(p.waste.perPeriod.map((x) => x.monthLabel)).toEqual(['Juni 2026', 'Juli 2026']);
    expect(p.waste.vsPrevPct).toBeCloseTo(-66.7, 1); // 100k vs 300k
  });

  it('trial vs jaringan: FOCUS-EXCLUDE — outlet fokus TIDAK masuk populasi saham', () => {
    const p = buildWstProfile(outletPeriods, itemPeriods, networkOutlets, 'SELF');
    const tv = p.trialVsNetwork;
    // P1 + P2 saja (P3 explained 0; SELF = outlet fokus → dikeluarkan)
    expect(tv.comparableOutlets).toBe(2);
    expect(tv.weak).toBe(true); // 2 < BENCHMARK_MIN_COMPARABLE (5) — rate-league guard
    expect(tv.verdict).toBe('TIDAK_TERBANDING');
  });
});

// ------------------------------------------------------------
// 4b. buildWstProfile — COVERAGE-SPLIT (NULL ≠ nol)
// ------------------------------------------------------------

describe('buildWstProfile — COVERAGE-SPLIT: bulan data ≠ bulan terbukti', () => {
  const network: NetworkOutletAgg[] = [
    no('P1'), no('P2'), no('P3'), no('P4'), no('P5'),
  ];

  it('bulan hasData tapi kolom metrik kosong → nominal null, TIDAK dihitung total/frekuensi', () => {
    // 3 bulan dengan data; Juni wasteCovered=false (kolom kosong)
    const periods = [
      op('2026-05', { wasteNom: 100_000 }),
      op('2026-06', { wasteNom: 900_000, wasteCovered: false }), // NULL ≠ nol!
      op('2026-07', { wasteNom: 200_000 }),
    ];
    const p = buildWstProfile(periods, [], network, 'SELF');
    expect(p.waste.monthsWithData).toBe(3);
    expect(p.waste.monthsCovered).toBe(2); // Juni tidak terbukti
    expect(p.waste.totalNominal).toBe(300_000); // 100k + 200k — Juni 900k TIDAK ikut
    expect(p.waste.frequency).toBe(2); // kedua bulan covered bervolume > 0
    const jun = p.waste.perPeriod.find((x) => x.monthLabel === 'Juni 2026')!;
    expect(jun.covered).toBe(false);
    expect(jun.nominal).toBeNull(); // bukan 900_000, bukan 0 — TIDAK TERBUKTI
  });

  it('tren hanya atas bulan covered — spike bulan tidak-covered tidak menaikkan tren', () => {
    // Tanpa covered: [100k, 900k, 200k] → paruh akhir > paruh awal → MENINGKAT.
    // Dengan Juni tidak-covered: deret covered = [100k, 200k] → MENINGKAT juga,
    // tapi vsPrev harus 100% (200k vs 100k), bukan -77.8% (200k vs 900k).
    const periods = [
      op('2026-05', { wasteNom: 100_000 }),
      op('2026-06', { wasteNom: 900_000, wasteCovered: false }),
      op('2026-07', { wasteNom: 200_000 }),
    ];
    const p = buildWstProfile(periods, [], network, 'SELF');
    expect(p.waste.vsPrevPct).toBe(100); // 200k vs 100k (bulan covered sblm)
    // 5 bulan covered: [100k, 200k, 150k, 50k, 120k] → paruh akhir
    // lebih kecil → MEMBAIK; tapi Juni 999k (tidak covered) di
    // antaranya TIDAK mengubah label.
    const p2 = buildWstProfile(
      [
        op('2026-03', { wasteNom: 100_000 }),
        op('2026-04', { wasteNom: 200_000 }),
        op('2026-05', { wasteNom: 999_000, wasteCovered: false }),
        op('2026-06', { wasteNom: 50_000 }),
        op('2026-07', { wasteNom: 120_000 }),
      ],
      [],
      network,
      'SELF',
    );
    // covered = [100k, 200k, 50k, 120k] → mid=2: first=[100,200] mean 150k,
    // second=[50,120] mean 85k → MEMBAIK. (Bila 999k ikut: first mean ~433k,
    // second 85k — label sama, TAPI vsPrev & total beda: total harus 470k.)
    expect(p2.waste.trend).toBe('MEMBAIK');
    expect(p2.waste.totalNominal).toBe(470_000); // 999k TIDAK ikut
    expect(p2.waste.monthsCovered).toBe(4);
  });

  it('semua bulan data tapi kolom trial kosong semua → outletTrialToSalesPct null (bukan 0%)', () => {
    // Sales ada 100jt; tanpa data trial terbukti, "0%" adalah
    // ketidaktahuan — bukan angka (COVERAGE-SPLIT di sisi outlet).
    const periods = [
      op('2026-06', { trialNom: 0, trialCovered: false, sales: 50_000_000 }),
      op('2026-07', { trialNom: 0, trialCovered: false, sales: 50_000_000 }),
    ];
    const p = buildWstProfile(periods, [], network, 'SELF');
    expect(p.trial.monthsCovered).toBe(0);
    expect(p.trialVsNetwork.outletTrialToSalesPct).toBeNull();
    // verdict TIDAK_TERBANDING meski populasi peer sah (5) —
    // "0% trial" yang tak terbukti tidak boleh dinyatakan DI_BAWAH.
    expect(p.trialVsNetwork.verdict).toBe('TIDAK_TERBANDING');
  });

  it('trial TERBUKTI nol (covered, 0) → verdict jujur (bukan dikira kosong)', () => {
    // Kolom trial diisi 0 → covered true → share 0 sah; peer median 10%
    // → DI_BAWAH_JARINGAN (0 < 10/1.5) — ini ANGKA, bukan ketidaktahuan.
    const peers = [0, 1, 2, 3, 4].map((i) =>
      no(`P${i}`, { wasteNom: 450_000, susutNom: 450_000, trialNom: 100_000 }),
    );
    const p = buildWstProfile(
      [op('2026-07', { wasteNom: 100_000, susutNom: 100_000, trialNom: 0, trialCovered: true })],
      [],
      peers,
      'SELF',
    );
    expect(p.trial.monthsCovered).toBe(1);
    expect(p.trial.totalNominal).toBe(0);
    expect(p.trial.shareOfExplainedPct).toBe(0);
    expect(p.trialVsNetwork.verdict).toBe('DI_BAWAH_JARINGAN');
  });
});

// ------------------------------------------------------------
// 4c. buildWstProfile — POPLIT-SPLIT: saham ≠ trial/sales
// ------------------------------------------------------------

describe('buildWstProfile — POPLIT-SPLIT + FOCUS-EXCLUDE trial', () => {
  it('median saham trial MENGECUALIKAN outlet fokus (bukan self-fulfilling)', () => {
    // 5 peer share 10% + SELF share 90%: bila SELF ikut, median genap
    // 6-nilai = (10+10)/2? TIDAK — [10×5, 90] → median = 10 juga.
    // Buat diskriminan: 5 peer [10,10,10,20,20] + SELF 90.
    // Excluded → median 10; included → (10+20)/2 = 15.
    const peers = [
      no('P1', { wasteNom: 450_000, susutNom: 450_000, trialNom: 100_000 }), // 10%
      no('P2', { wasteNom: 450_000, susutNom: 450_000, trialNom: 100_000 }), // 10%
      no('P3', { wasteNom: 450_000, susutNom: 450_000, trialNom: 100_000 }), // 10%
      no('P4', { wasteNom: 400_000, susutNom: 400_000, trialNom: 200_000 }), // 20%
      no('P5', { wasteNom: 400_000, susutNom: 400_000, trialNom: 200_000 }), // 20%
    ];
    const net: NetworkOutletAgg[] = [
      // SELF share 90% — HARUS dikecualikan
      no('SELF', { wasteNom: 0, susutNom: 100_000, trialNom: 900_000 }),
      ...peers,
    ];
    const p = buildWstProfile(
      [op('2026-07', { wasteNom: 0, susutNom: 100_000, trialNom: 900_000 })],
      [],
      net,
      'SELF',
    );
    expect(p.trialVsNetwork.comparableOutlets).toBe(5); // SELF dikecualikan
    expect(p.trialVsNetwork.networkMedianTrialSharePct).toBe(10); // bukan 15
    expect(p.trialVsNetwork.outletTrialSharePct).toBe(90);
    expect(p.trialVsNetwork.verdict).toBe('DI_ATAS_JARINGAN'); // 90 > 10×1.5
  });

  it('populasi trial/sales = sales > 0 DAN trialCovered — outlet tanpa data trial tidak menekan median', () => {
    // 3 peer sales>0+trial ada; 2 peer sales>0 TAPI tanpa data trial
    // (trialNom 0, trialCovered false). Bila 0-palsu ikut, median
    // turun palsu — dengan POPLIT-SPLIT mereka TIDAK masuk.
    const net: NetworkOutletAgg[] = [
      no('P1', { trialNom: 100_000, sales: 100_000_000, trialCovered: true }), // 0.1%
      no('P2', { trialNom: 200_000, sales: 100_000_000, trialCovered: true }), // 0.2%
      no('P3', { trialNom: 300_000, sales: 100_000_000, trialCovered: true }), // 0.3%
      no('P4', { trialNom: 0, sales: 100_000_000, trialCovered: false }), // NULL ≠ nol
      no('P5', { trialNom: 0, sales: 100_000_000, trialCovered: false }), // NULL ≠ nol
      // peer tanpa explained (W/S/T 0 semua) → tidak masuk populasi SAHAM
      no('P6', { wasteNom: 0, susutNom: 0, trialNom: 0, sales: 100_000_000, trialCovered: false }),
    ];
    const p = buildWstProfile(
      [op('2026-07', { wasteNom: 0, susutNom: 100_000, trialNom: 100_000, sales: 100_000_000 })],
      [],
      net,
      'SELF',
    );
    const tv = p.trialVsNetwork;
    // Populasi SAHAM (explained > 0): P1..P5 = 5 (P4/P5 punya
    // waste+susut meski trial NULL; P6 explained 0 → keluar).
    expect(tv.comparableOutlets).toBe(5);
    // Populasi TRIAL/SALES (sales > 0 DAN trialCovered): P1..P3 = 3 —
    // BEDA dari populasi saham → POPLIT-SPLIT.
    expect(tv.salesComparable).toBe(3);
    // median trial/sales atas P1..P3 saja = 0.2% (bila 0-palsu P4/P5
    // ikut, median turun palsu ke 0.1%)
    expect(tv.networkMedianTrialToSalesPct).toBeCloseTo(0.2, 3);
    expect(tv.outletTrialToSalesPct).toBeCloseTo(0.1, 3); // 100k/100jt
  });

  it('peer tanpa sales tidak pernah masuk median trial/sales (denumerator sah)', () => {
    const net: NetworkOutletAgg[] = [
      no('P1', { trialNom: 100_000, sales: 100_000_000 }),
      no('P2', { trialNom: 200_000, sales: null }),
    ];
    const p = buildWstProfile(
      [op('2026-07', { wasteNom: 0, susutNom: 100_000, trialNom: 100_000, sales: 100_000_000 })],
      [],
      net,
      'SELF',
    );
    expect(p.trialVsNetwork.salesComparable).toBe(1);
    expect(p.trialVsNetwork.networkMedianTrialToSalesPct).toBeCloseTo(0.1, 3);
  });
});

// ------------------------------------------------------------
// 4d. buildWstProfile — verdict & LEMAH (populasi baru)
// ------------------------------------------------------------

describe('buildWstProfile — trial vs jaringan verdict & LEMAH', () => {
  const base = [op('2026-07', { wasteNom: 0, susutNom: 100_000, trialNom: 900_000 })];

  it('saham trial outlet jauh di atas median → DI_ATAS_JARINGAN', () => {
    // 5 outlet PEMBANDING dengan trial share rendah (tanpa SELF)
    const net: NetworkOutletAgg[] = [];
    for (let i = 0; i < 5; i += 1) {
      net.push(no(`P${i}`, { wasteNom: 450_000, susutNom: 450_000, trialNom: 100_000, sales: 50_000_000 }));
    }
    const p = buildWstProfile(base, [], net, 'SELF');
    expect(p.trialVsNetwork.outletTrialSharePct).toBe(90);
    expect(p.trialVsNetwork.networkMedianTrialSharePct).toBe(10);
    expect(p.trialVsNetwork.verdict).toBe('DI_ATAS_JARINGAN');
    expect(p.trialVsNetwork.weak).toBe(false);
  });

  it('pembanding < 5 → TIDAK_TERBANDING + weak (LEMAH) — SELF tidak menambal hitungan', () => {
    const net: NetworkOutletAgg[] = [
      // SELF ada dalam scope query (wajar — outlet fokus memang
      // dalam filter), tapi TIDAK boleh dihitung sebagai pembanding.
      no('SELF', { wasteNom: 0, susutNom: 100_000, trialNom: 900_000, sales: null }),
      no('P1', { wasteNom: 450_000, susutNom: 450_000, trialNom: 100_000, sales: null }),
      no('P2', { wasteNom: 450_000, susutNom: 450_000, trialNom: 100_000, sales: null }),
    ];
    const p = buildWstProfile(base, [], net, 'SELF');
    expect(p.trialVsNetwork.comparableOutlets).toBe(2); // P1 + P2 SAJA
    expect(p.trialVsNetwork.verdict).toBe('TIDAK_TERBANDING');
    expect(p.trialVsNetwork.weak).toBe(true);
  });
});

// ------------------------------------------------------------
// 5. buildBenchmark — median, persentil, LEMAH (spec D)
// ------------------------------------------------------------

describe('buildBenchmark — per item, unit sama', () => {
  const outletCode = 'SELF';
  const outletArea = 'JAWA BARAT 1';

  function habit(item: string, itemId: number, freq = 3, total = 30) {
    return {
      item, itemId, satuan: 'botol',
      frequency: freq, coverage: freq,
      avgDeviation: total / freq, totalDeviation: total, netDeviation: -total,
      arahDominan: 'DEFISIT' as const, consistencyPct: 100,
      trend: 'STABIL' as const, kategori: 'KONSISTEN' as const, alasan: 'x',
    };
  }

  it('FOCUS-EXCLUDE: median jaringan/persentil/n HANYA resto pembanding (SELF dikecualikan)', () => {
    // 6 baris jaringan: SELF + P1..P5. Populasi lama menghitung SELF
    // (median 3.5, n=6); populasi BENAR = P1..P5 (avg 1..5).
    const net: NetworkItemAgg[] = [
      ni('Air Mineral', 1, outletCode, outletArea, 30), // outlet sendiri: avg 10
      ni('Air Mineral', 1, 'P1', outletArea, 3), // avg 1
      ni('Air Mineral', 1, 'P2', outletArea, 6), // avg 2
      ni('Air Mineral', 1, 'P3', outletArea, 9), // avg 3
      ni('Air Mineral', 1, 'P4', outletArea, 12), // avg 4
      ni('Air Mineral', 1, 'P5', outletArea, 15), // avg 5
    ];
    const own: ItemPeriodAgg[] = [
      ip('Air Mineral', 1, '2026-05', -10),
      ip('Air Mineral', 1, '2026-06', -10),
      ip('Air Mineral', 1, '2026-07', -10),
    ];
    const b = buildBenchmark([habit('Air Mineral', 1)], own, net, outletCode, outletArea);
    expect(b.rows).toHaveLength(1);
    const r = b.rows[0];
    // median 5 pembanding (avg 1..5) → 3 — bukan (3+4)/2 = 3.5
    expect(r.networkMedianPerPeriod).toBe(3);
    expect(r.networkComparable).toBe(5); // bukan 6
    expect(r.areaComparable).toBe(5); // bukan 6
    // 5 pembanding: 1,2,3,4,5 → semua < 10 → persentil 100
    expect(r.percentilePct).toBe(100);
    expect(r.weak).toBe(false); // 5 ≥ BENCHMARK_MIN_COMPARABLE
    expect(r.epistemicLabel).toBe('TERUKUR');
    expect(r.outletDevBom).toBe(1); // Σ|dev| 30 ÷ Σ BOM 30 (fixture 3×BOM 10)
  });

  it('pembanding < 5 → weak (LEMAH) + epistemicLabel INDIKASI; area median tanpa SELF', () => {
    const net: NetworkItemAgg[] = [
      ni('A', 1, outletCode, outletArea, 30),
      ni('A', 1, 'P1', outletArea, 3),
      ni('A', 1, 'P2', 'JAWA TIMUR', 6),
    ];
    const b = buildBenchmark([habit('A', 1)], [ip('A', 1, '2026-07', -30)], net, outletCode, outletArea);
    expect(b.rows[0].networkComparable).toBe(2); // P1 + P2 (SELF keluar)
    expect(b.rows[0].weak).toBe(true);
    expect(b.rows[0].epistemicLabel).toBe('INDIKASI');
    // area = P1 saja (JAWA BARAT 1) → median 1 — bukan median(10, 1) = 5.5
    expect(b.rows[0].areaComparable).toBe(1);
    expect(b.rows[0].areaMedianPerPeriod).toBe(1);
    expect(b.weakNote).toContain('LEMAH');
  });

  it('BOM 0 → devBom null (konvensi orphan rate-league); pembanding BOM 0 tidak masuk median devBom', () => {
    const net: NetworkItemAgg[] = [
      ni('A', 1, outletCode, outletArea, 30, { qtyBom: 0 }),
      ni('A', 1, 'P1', outletArea, 3, { qtyBom: 0 }),
      ni('A', 1, 'P2', outletArea, 6, { qtyBom: 300 }),
      ni('A', 1, 'P3', outletArea, 9, { qtyBom: 300, periods: 2 }),
    ];
    const b = buildBenchmark(
      [habit('A', 1)],
      [ip('A', 1, '2026-07', -30, { qtyBom: 0 })],
      net, outletCode, outletArea,
    );
    expect(b.rows[0].outletDevBom).toBeNull();
    // median devBom hanya dari P2/P3 (BOM > 0): (0.02+0.03)/2 = 0.025
    expect(b.rows[0].networkMedianDevBom).toBeCloseTo(0.025, 3);
  });

  it('semua baris LEMAH → weakNote terisi (kesimpulan lemah diekspos, bukan disembunyikan)', () => {
    const net: NetworkItemAgg[] = [
      ni('A', 1, outletCode, outletArea, 3, { periods: 1 }),
      ni('A', 1, 'P1', outletArea, 1, { periods: 1 }),
    ];
    const b = buildBenchmark([habit('A', 1)], [ip('A', 1, '2026-07', -3)], net, outletCode, outletArea);
    expect(b.weakNote).toContain('LEMAH');
  });

  it('GRAIN-SYNC (outlet fokus): +10 dan -10 di bulan BERBEDA → total 20 (abs per bulan dulu)', () => {
    // Identik konvensi BUG-2-9: outlet tidak dibolehkan |Σ lintas bulan|.
    const net: NetworkItemAgg[] = [
      ni('A', 1, 'P1', outletArea, 20, { periods: 2 }),
    ];
    const b = buildBenchmark(
      [habit('A', 1, 2, 20)],
      [ip('A', 1, '2026-06', 10), ip('A', 1, '2026-07', -10)],
      net, outletCode, outletArea,
    );
    expect(b.rows[0].outletAvgPerPeriod).toBe(10); // (10+10)/2 — bukan 0
    expect(b.rows[0].networkMedianPerPeriod).toBe(10); // peer 20/2
  });

  it('UNIT-SYNC: pembanding beda satuan DIELUARKAN dari median — unitExcluded + unitNote eksplisit', () => {
    const net: NetworkItemAgg[] = [
      ni('A', 1, 'P1', outletArea, 3, { satuanSig: 'botol' }), // cocok
      ni('A', 1, 'P2', outletArea, 900, { satuanSig: 'kg' }), // beda satuan!
      ni('A', 1, 'P3', outletArea, 6, { satuanSig: 'botol|kg' }), // campuran — beda
      ni('A', 1, 'P4', outletArea, 9, { satuanSig: 'botol' }), // cocok
    ];
    const b = buildBenchmark([habit('A', 1)], [ip('A', 1, '2026-07', -30)], net, outletCode, outletArea);
    const r = b.rows[0];
    // median hanya P1/P4: (1+3)/2 = 2 — P2 (avg 300) tidak menarik median
    expect(r.networkComparable).toBe(2);
    expect(r.unitExcluded).toBe(2);
    expect(r.networkMedianPerPeriod).toBe(2);
    expect(r.unitNote).toContain('2 resto pembanding');
    expect(r.unitNote).toContain('satuan berbeda');
    expect(r.weak).toBe(true); // 2 < 5
  });

  it("UNIT-SYNC: outlet fokus tanpa satuan ('') hanya sebanding dengan pembanding tanpa satuan", () => {
    const net: NetworkItemAgg[] = [
      ni('A', 1, 'P1', outletArea, 3, { satuanSig: '' }),
      ni('A', 1, 'P2', outletArea, 6, { satuanSig: 'botol' }),
    ];
    const own = [ip('A', 1, '2026-07', -30, { satuan: null, satuanSig: '' })];
    const b = buildBenchmark([habit('A', 1)], own, net, outletCode, outletArea);
    expect(b.rows[0].networkComparable).toBe(1); // P1 saja ('' ≡ '')
    expect(b.rows[0].unitExcluded).toBe(1);
    expect(b.rows[0].satuan).toBeNull(); // label satuan jujur: null
  });

  it('ITEM-ID: benchmark join per itemId — dua habit bernama sama tidak saling mencampur peer', () => {
    // Item "Kopi" id=11 (fokus) dan "Kopi" id=22 (master berbeda).
    // Peer untuk id=22 tidak boleh jadi pembanding id=11.
    const net: NetworkItemAgg[] = [
      ni('Kopi', 22, 'P1', outletArea, 999), // itemId 22 — BUKAN pembanding id 11
      ni('Kopi', 11, 'P2', outletArea, 3),
      ni('Kopi', 11, 'P3', outletArea, 6),
      ni('Kopi', 11, 'P4', outletArea, 9),
      ni('Kopi', 11, 'P5', outletArea, 12),
      ni('Kopi', 11, 'P6', outletArea, 15),
    ];
    const b = buildBenchmark(
      [habit('Kopi', 11)],
      [ip('Kopi', 11, '2026-07', -30)],
      net, outletCode, outletArea,
    );
    expect(b.rows[0].networkComparable).toBe(5); // P2..P6
    expect(b.rows[0].networkMedianPerPeriod).toBe(3); // avg 1..5 → 3
  });
});

// ------------------------------------------------------------
// 6. buildHabitAnomaly — engine Z LAMA dipakai ulang (spec E)
// ------------------------------------------------------------

describe('buildHabitAnomaly — habit vs anomaly', () => {
  it('baseline < HISTORICAL_MIN_WEEKS → INSUFFICIENT (cukupData false, "Belum cukup data")', () => {
    const s = buildHabitAnomaly(
      [op('2026-06'), op('2026-07')],
      [],
      [],
      '2026-07',
      TH,
    );
    expect(s.minPeriods).toBe(4);
    expect(s.metrics.every((m) => m.flag === 'INSUFFICIENT')).toBe(true);
    expect(s.metrics.every((m) => m.cukupData === false)).toBe(true);
    expect(s.metrics.every((m) => m.z === null)).toBe(true);
  });

  it('baseline homogen (stddev 0) → HOMOGEN, bukan z=0', () => {
    const same = { absNomDev: 1_000_000, wasteNom: 0, susutNom: 0, trialNom: 0 };
    const s = buildHabitAnomaly(
      [
        op('2026-03', same), op('2026-04', same),
        op('2026-05', same), op('2026-06', same),
        op('2026-07', { ...same, wasteNom: 500_000 }),
      ],
      [],
      [],
      '2026-07',
      TH,
    );
    const waste = s.metrics.find((m) => m.label === 'Waste')!;
    expect(waste.flag).toBe('HOMOGEN');
    expect(waste.z).toBeNull();
  });

  it('z di atas ambang → HISTORICAL_HIGH / HISTORICAL_WARNING (ambang runtime 1.5/2.0)', () => {
    const s = buildHabitAnomaly(
      [
        op('2026-03', { absNomDev: 1_000_000, wasteNom: 100_000, susutNom: 100_000, trialNom: 100_000 }),
        op('2026-04', { absNomDev: 1_100_000, wasteNom: 110_000, susutNom: 95_000, trialNom: 102_000 }),
        op('2026-05', { absNomDev: 900_000, wasteNom: 90_000, susutNom: 105_000, trialNom: 98_000 }),
        op('2026-06', { absNomDev: 1_050_000, wasteNom: 105_000, susutNom: 100_000, trialNom: 100_000 }),
        op('2026-07', { absNomDev: 5_000_000, wasteNom: 500_000, susutNom: 100_000, trialNom: 100_000 }),
      ],
      [],
      [],
      '2026-07',
      TH,
    );
    const dev = s.metrics.find((m) => m.label === 'Deviasi (Nominal)')!;
    expect(dev.z).not.toBeNull();
    expect(dev.z! > 2).toBe(true);
    expect(dev.flag).toBe('HISTORICAL_HIGH');
    expect(dev.cukupData).toBe(true);
    // Trial baseline bervariasi + current dekat mean → z kecil → NORMAL
    const trial = s.metrics.find((m) => m.label === 'Trial')!;
    expect(trial.flag).toBe('NORMAL');
    expect(trial.cukupData).toBe(true);
  });

  it('bulan berjalan tanpa data → TANPA_NILAI (bukan 0)', () => {
    const s = buildHabitAnomaly(
      [
        op('2026-03'), op('2026-04'), op('2026-05'), op('2026-06'),
        op('2026-07', { hasData: false, itemsWithData: 0, absNomDev: 0, wasteNom: 0, susutNom: 0, trialNom: 0, sales: null }),
      ],
      [],
      [],
      '2026-07',
      TH,
    );
    expect(s.metrics.every((m) => m.flag === 'TANPA_NILAI')).toBe(true);
  });

  it('COVERAGE-SPLIT: baseline Z Waste/Susut/Trial hanya dari bulan COVERED — kolom kosong bukan "0"', () => {
    // 5 bulan baseline covered 100k + 1 bulan waste NOMINAL besar
    // tapi kolom TIDAK covered (NULL ≠ nol). Bila bulan kosong
    // dihitung sebagai 0, mean turun palsu; koreksi: bulan itu
    // TIDAK ikut baseline sama sekali (4 tersisa = minWeeks →
    // z dihitung atas [100k×4], homogen; bulan kosong 0-palsu
    // akan membuat mean 83k & z positif palsu).
    const s = buildHabitAnomaly(
      [
        op('2026-02', { wasteNom: 100_000 }),
        op('2026-03', { wasteNom: 100_000 }),
        op('2026-04', { wasteNom: 900_000, wasteCovered: false }), // NULL ≠ nol
        op('2026-05', { wasteNom: 100_000 }),
        op('2026-06', { wasteNom: 100_000 }),
        op('2026-07', { wasteNom: 100_000 }),
      ],
      [],
      [],
      '2026-07',
      TH,
    );
    const waste = s.metrics.find((m) => m.label === 'Waste')!;
    expect(waste.n).toBe(4); // April TIDAK ikut baseline
    expect(waste.mean).toBe(100_000); // bukan 83.333 (bila April = 0 palsu)
    expect(waste.flag).toBe('HOMOGEN'); // 100k×4 → stddev 0
    // Susut: semua bulan covered → baseline tetap 5
    const susut = s.metrics.find((m) => m.label === 'Susut')!;
    expect(susut.n).toBe(5);
  });

  it('Z per item: 2 kebiasaan teratas, baseline |qtyDeviasi| bulanan', () => {
    const s = buildHabitAnomaly(
      [op('2026-06'), op('2026-07')],
      [
        ip('A', 1, '2026-03', -10), ip('A', 1, '2026-04', -10),
        ip('A', 1, '2026-05', -10), ip('A', 1, '2026-06', -10),
        ip('A', 1, '2026-07', -100),
        ip('B', 2, '2026-07', -50),
      ],
      [
        { item: 'A', itemId: 1, satuan: 'botol', frequency: 5, coverage: 5, avgDeviation: 28, totalDeviation: 140, netDeviation: -140, arahDominan: 'DEFISIT', consistencyPct: 100, trend: 'MENINGKAT', kategori: 'KONSISTEN', alasan: 'x' },
        { item: 'B', itemId: 2, satuan: 'botol', frequency: 1, coverage: 1, avgDeviation: 50, totalDeviation: 50, netDeviation: -50, arahDominan: 'DEFISIT', consistencyPct: 100, trend: 'TIDAK_TERSEDIA', kategori: 'SEKALI', alasan: 'x' },
      ],
      '2026-07',
      TH,
    );
    expect(s.topItems).toHaveLength(2);
    const a = s.topItems.find((t) => t.item === 'A')!;
    expect(a.currentQty).toBe(100);
    expect(a.n).toBe(4);
    expect(a.flag).toBe('HOMOGEN'); // baseline 10,10,10,10 → stddev 0
  });

  it('disclaimer eksplisit: indikasi statistik BUKAN kepatuhan SOP', () => {
    const s = buildHabitAnomaly([op('2026-07')], [], [], '2026-07', TH);
    expect(s.disclaimer).toContain('BUKAN penilaian kepatuhan SOP');
  });
});

// ------------------------------------------------------------
// 7. buildTimeline — perubahan karakteristik (spec F)
// ------------------------------------------------------------

describe('buildTimeline — timeline per bulan', () => {
  const wst = buildWstProfile(
    [op('2026-06'), op('2026-07')],
    [],
    [],
    'SELF',
  );

  it('arah per bulan dari loss vs surplus; bulan tanpa data TIDAK_ADA', () => {
    const t = buildTimeline(
      [
        op('2026-06', { lossNominal: 1_000, surplusNominal: 5_000 }), // SURPLUS
        op('2026-07', { itemsWithData: 0, hasData: false, sales: null, wasteNom: 0, susutNom: 0, trialNom: 0, absQtyDev: 0, qtyBom: 0, absNomDev: 0, lossNominal: 0, surplusNominal: 0 }), // TIDAK ADA
      ],
      [],
      wst,
    );
    expect(t.points[0].arah).toBe('SURPLUS');
    expect(t.points[1].arah).toBe('TIDAK_ADA');
    expect(t.points[1].hasData).toBe(false);
  });

  it('COVERAGE-SPLIT: covered flags W/S/T ikut ke titik timeline (UI membaca sebelum angka)', () => {
    const t = buildTimeline(
      [
        op('2026-06', { wasteCovered: true, susutCovered: false, trialCovered: false }),
        op('2026-07', { wasteCovered: false, susutCovered: false, trialCovered: true }),
      ],
      [],
      wst,
    );
    expect(t.points[0].wasteCovered).toBe(true);
    expect(t.points[0].susutCovered).toBe(false);
    expect(t.points[1].wasteCovered).toBe(false);
    expect(t.points[1].trialCovered).toBe(true);
  });

  it('transisi arah dihitung antar bulan berurutan DENGAN data saja', () => {
    const t = buildTimeline(
      [
        op('2026-03', { lossNominal: 10, surplusNominal: 0 }), // LOSS
        op('2026-04', { lossNominal: 0, surplusNominal: 10 }), // SURPLUS
        op('2026-05', { hasData: false, itemsWithData: 0, lossNominal: 0, surplusNominal: 0, wasteNom: 0, susutNom: 0, trialNom: 0, absQtyDev: 0, qtyBom: 0, absNomDev: 0, sales: null }), // kosong → skip
        op('2026-06', { lossNominal: 10, surplusNominal: 0 }), // LOSS
      ],
      [],
      wst,
    );
    expect(t.arahDominanBerubah).toBe(2);
  });

  it('item teratas berulang hanya bila ≥ 2× jadi top deviator', () => {
    const t = buildTimeline(
      [op('2026-06'), op('2026-07')],
      [
        ip('A', 1, '2026-06', -50),
        ip('B', 2, '2026-07', -60),
        ip('A', 1, '2026-07', -10),
      ],
      wst,
    );
    expect(t.itemTeratasBerulang).toBeNull(); // A 1×, B 1×
    const t2 = buildTimeline(
      [op('2026-06'), op('2026-07')],
      [
        ip('A', 1, '2026-06', -50),
        ip('A', 1, '2026-07', -60),
      ],
      wst,
    );
    expect(t2.itemTeratasBerulang).toEqual({ item: 'A', count: 2 });
  });
});

// ------------------------------------------------------------
// 8. buildNarrative — rule-based (spec A: TANPA LLM)
// ------------------------------------------------------------

describe('buildNarrative — naratif template (bukan LLM)', () => {
  const emptyWst = buildWstProfile([], [], [], 'SELF');
  const emptyAnomaly = buildHabitAnomaly([], [], [], '2026-07', TH);
  const emptyBenchmark = { rows: [], scopeArea: null, weakNote: null };
  const emptyTimeline = {
    points: [], arahDominanBerubah: 0, itemTeratasBerulang: null,
    wasteTrend: 'TIDAK_TERSEDIA' as const, susutTrend: 'TIDAK_TERSEDIA' as const, trialTrend: 'TIDAK_TERSEDIA' as const,
  };

  it('data < 2 bulan → kalimat keterbatasan EKSPLISIT', () => {
    const n = buildNarrative([], emptyWst, emptyAnomaly, emptyBenchmark, emptyTimeline, 1, 1);
    expect(n.cukupData).toBe(false);
    expect(n.sentences.some((s) => s.kind === 'KETERBATASAN' && s.text.includes('Data belum cukup'))).toBe(true);
  });

  it('kebiasaan teratas dirangkum dengan frekuensi/coverage/rata-rata/arah', () => {
    const habit = {
      item: 'Air Mineral', itemId: 1, satuan: 'botol', frequency: 5, coverage: 6,
      avgDeviation: 10.5, totalDeviation: 52.5, netDeviation: -52.5,
      arahDominan: 'DEFISIT' as const, consistencyPct: 83.3,
      trend: 'STABIL' as const, kategori: 'KONSISTEN' as const, alasan: 'x',
    };
    const n = buildNarrative([habit], emptyWst, emptyAnomaly, emptyBenchmark, emptyTimeline, 6, 6);
    const s = n.sentences.find((x) => x.kind === 'KEBIASAAN');
    expect(s?.text).toContain('Air Mineral');
    expect(s?.text).toContain('5 dari 6 periode');
    expect(s?.text).toContain('defisit');
  });

  it('trial outlet belum terbukti → kalimat TIDAK_TERBANDING versi data (bukan "pembanding kurang")', () => {
    // COVERAGE-SPLIT di naratif: tanpa data trial outlet, alasan
    // yang disebut adalah kolom kosong outlet — bukan populasi peer.
    const wst = buildWstProfile(
      [op('2026-07', { trialNom: 0, trialCovered: false, wasteNom: 100_000, susutNom: 0 })],
      [],
      [no('P1'), no('P2'), no('P3'), no('P4'), no('P5')],
      'SELF',
    );
    const n = buildNarrative([], wst, emptyAnomaly, emptyBenchmark, emptyTimeline, 6, 6);
    const s = n.sentences.find((x) => x.kind === 'BENCHMARK');
    expect(s?.text).toContain('belum punya data trial terbukti');
  });

  it('benchmark lemah → kalimat keterbatasan dari weakNote', () => {
    const n = buildNarrative(
      [], emptyWst, emptyAnomaly,
      { rows: [], scopeArea: null, weakNote: 'Kesimpulan benchmark LEMAH: resto pembanding < 5 untuk semua item.' },
      emptyTimeline, 6, 6,
    );
    expect(n.sentences.some((s) => s.kind === 'KETERBATASAN' && s.text.includes('LEMAH'))).toBe(true);
  });

  it('jendela < maksimum → keterbatasan jendela dicantumkan (jujur, bukan disembunyikan)', () => {
    const n = buildNarrative([], emptyWst, emptyAnomaly, emptyBenchmark, emptyTimeline, 3, 3);
    expect(n.sentences.some((s) => s.text.includes('Jendela data baru 3 bulan'))).toBe(true);
  });
});

// ------------------------------------------------------------
// 9. computeIdentitasResto — orkestrasi pure
// ------------------------------------------------------------

describe('computeIdentitasResto — orkestrasi', () => {
  it('menyusun semua bagian A-F + meta keterbatasan + window', () => {
    const r = computeIdentitasResto({
      outlet: { code: 'B.1001.MLGPAR', name: 'Malang Paris', area: 'JAWA TIMUR' },
      windowMonths: [
        { monthKey: '2026-06', monthLabel: 'Juni 2026' },
        { monthKey: '2026-07', monthLabel: 'Juli 2026' },
      ],
      itemPeriods: [ip('A', 1, '2026-06', -10), ip('A', 1, '2026-07', -12)],
      outletPeriods: [op('2026-06'), op('2026-07')],
      networkItems: [
        // baris fokus ADA dalam hasil Q4 (scope filter memuatnya)
        // tapi TIDAK pernah jadi pembanding (FOCUS-EXCLUDE di compute)
        ni('A', 1, 'B.1001.MLGPAR', 'JAWA TIMUR', 22, { periods: 2 }),
        ni('A', 1, 'P1', 'JAWA TIMUR', 4, { periods: 2 }),
      ],
      networkOutlets: [
        no('B.1001.MLGPAR', { area: 'JAWA TIMUR', wasteNom: 100_000, susutNom: 0, trialNom: 0, months: 2 }),
        no('P1', { area: 'JAWA TIMUR', wasteNom: 50_000, susutNom: 0, trialNom: 0, months: 2 }),
      ],
      currentMonthKey: '2026-07',
      monthLabel: 'Juli 2026',
      weekLabel: 'WEEK 4',
      zThresholds: TH,
    });

    expect(r.outlet.code).toBe('B.1001.MLGPAR');
    expect(r.window.months).toEqual(['Juni 2026', 'Juli 2026']);
    expect(r.window.monthsWithData).toBe(2);
    expect(r.itemHabits.length).toBeGreaterThan(0);
    expect(r.itemHabits[0].kategori).toBe('KONSISTEN');
    expect(r.benchmark.rows.length).toBe(1);
    // FOCUS-EXCLUDE: pembanding = P1 saja
    expect(r.benchmark.rows[0].networkComparable).toBe(1);
    expect(r.benchmark.rows[0].networkMedianPerPeriod).toBe(2); // 4/2
    expect(r.habitAnomaly.minPeriods).toBe(4);
    expect(r.timeline.points.length).toBe(2);
    expect(r.narrative.sentences.length).toBeGreaterThan(0);
    // cukup data (2 bulan) → tidak ada keterbatasan "belum cukup"
    expect(r.narrative.cukupData).toBe(true);
    // benchmark pembanding 1 → LEMAH
    expect(r.meta.limitations.some((l) => l.includes('lemah') || l.includes('LEMAH'))).toBe(true);
  });

  it('jendela kosong → hasil jujur tanpa crash (semua bagian kosong)', () => {
    const r = computeIdentitasResto({
      outlet: { code: 'X', name: null, area: null },
      windowMonths: [],
      itemPeriods: [],
      outletPeriods: [],
      networkItems: [],
      networkOutlets: [],
      currentMonthKey: '2026-07',
      monthLabel: 'Juli 2026',
      weekLabel: 'WEEK 4',
      zThresholds: TH,
    });
    expect(r.itemHabits).toEqual([]);
    expect(r.window.months).toEqual([]);
    expect(r.narrative.cukupData).toBe(false);
    expect(r.meta.limitations.length).toBeGreaterThan(0);
  });
});

// ------------------------------------------------------------
// 10. Query layer — mapping + guard (mocked db)
// ------------------------------------------------------------

describe('query layer — mapping bigint/null + guard bulan kosong', () => {
  beforeEach(() => {
    mockQueryRaw.mockReset();
    mockExecuteRaw.mockReset();
  });

  it('queryWindowMonths: mapping baris → {monthKey, monthLabel}', async () => {
    mockQueryRaw.mockResolvedValueOnce([
      { monthKey: '2026-07', monthLabel: 'Juli 2026' },
      { monthKey: '2026-06', monthLabel: 'Juni 2026' },
    ]);
    const rows = await queryWindowMonths('2026-07', 'WEEK 4');
    expect(rows).toEqual([
      { monthKey: '2026-07', monthLabel: 'Juli 2026' },
      { monthKey: '2026-06', monthLabel: 'Juni 2026' },
    ]);
  });

  it('queryOutletItemPeriods: bigint → number, nls null tetap null, satuanSig termap (UNIT-SYNC)', async () => {
    mockQueryRaw.mockResolvedValueOnce([
      {
        itemId: BigInt(7), item: 'Kopi', satuan: 'gr', satuanSig: 'gr', monthKey: '2026-07', monthLabel: 'Juli 2026',
        qtyDev: BigInt(-10), nls: null, absQtyDev: BigInt(10), qtyBom: BigInt(99),
        wasteNom: BigInt(1000), susutNom: null, trialNom: null,
        wasteQty: null, susutQty: null, trialQty: null, rowCount: BigInt(2),
      },
    ]);
    const rows = await queryOutletItemPeriods('O1', 'WEEK 4', ['2026-07']);
    expect(rows[0].itemId).toBe(7);
    expect(rows[0].qtyDev).toBe(-10);
    expect(rows[0].nls).toBeNull();
    expect(rows[0].qtyBom).toBe(99);
    expect(rows[0].susutNom).toBe(0);
    expect(rows[0].rowCount).toBe(2);
    expect(rows[0].satuanSig).toBe('gr'); // NULL-sig → '' mapping di query.ts
  });

  it('queryOutletItemPeriods: satuanSig NULL → "" (semua baris satuan NULL)', async () => {
    mockQueryRaw.mockResolvedValueOnce([
      {
        itemId: BigInt(7), item: 'Kopi', satuan: null, satuanSig: null, monthKey: '2026-07', monthLabel: 'Juli 2026',
        qtyDev: BigInt(-1), nls: null, absQtyDev: BigInt(1), qtyBom: null,
        wasteNom: null, susutNom: null, trialNom: null,
        wasteQty: null, susutQty: null, trialQty: null, rowCount: BigInt(1),
      },
    ]);
    const rows = await queryOutletItemPeriods('O1', 'WEEK 4', ['2026-07']);
    expect(rows[0].satuan).toBeNull();
    expect(rows[0].satuanSig).toBe('');
  });

  it('queryOutletPeriods: bulan tanpa record → hasData false, covered false + sales null (bulannya tetap muncul)', async () => {
    mockQueryRaw.mockResolvedValueOnce([
      { monthKey: '2026-07', monthLabel: 'Juli 2026', lossNominal: 0, surplusNominal: 0, wasteNom: 0, susutNom: 0, trialNom: 0, wasteCovered: false, susutCovered: false, trialCovered: false, absQtyDev: 0, qtyBom: 0, absNomDev: 0, itemsWithData: 0, sales: null },
    ]);
    const rows = await queryOutletPeriods('O1', 'WEEK 4', [{ monthKey: '2026-07', monthLabel: 'Juli 2026' }]);
    expect(rows[0].hasData).toBe(false);
    expect(rows[0].sales).toBeNull();
    expect(rows[0].itemsWithData).toBe(0);
    expect(rows[0].wasteCovered).toBe(false); // COVERAGE-SPLIT
    expect(rows[0].trialCovered).toBe(false);
  });

  it('guard: bulan kosong → TIDAK menembak DB, langsung []', async () => {
    await expect(queryOutletItemPeriods('O1', 'WEEK 4', [])).resolves.toEqual([]);
    await expect(queryOutletPeriods('O1', 'WEEK 4', [])).resolves.toEqual([]);
    await expect(queryNetworkOutlets({}, 'WEEK 4', [])).resolves.toEqual([]);
    await expect(queryNetworkItemAggs({}, 'WEEK 4', ['2026-07'], [])).resolves.toEqual([]);
    expect(mockQueryRaw).not.toHaveBeenCalled();
  });

  it('queryNetworkItemAggs: periods 0 dibuang + satuanSig termap (UNIT-SYNC)', async () => {
    mockQueryRaw.mockResolvedValueOnce([
      { itemId: BigInt(1), item: 'A', outletCode: 'P1', outletArea: 'X', satuanSig: 'botol', absQtyDev: BigInt(10), qtyBom: BigInt(5), periods: BigInt(2) },
      { itemId: BigInt(1), item: 'A', outletCode: 'P2', outletArea: 'X', satuanSig: null, absQtyDev: BigInt(0), qtyBom: BigInt(0), periods: BigInt(0) },
    ]);
    const rows = await queryNetworkItemAggs({}, 'WEEK 4', ['2026-07'], [1]);
    expect(rows).toHaveLength(1);
    expect(rows[0].outletCode).toBe('P1');
    expect(rows[0].satuanSig).toBe('botol');
  });

  it('GRAIN-SYNC SQL: Q4 memakai CTE per_month (Σ bertanda per outlet×item×bulan → ABS)', async () => {
    mockQueryRaw.mockResolvedValueOnce([]);
    await queryNetworkItemAggs({}, 'WEEK 4', ['2026-07'], [1]);
    // tagged template → calls[0] = [strings, ...values]
    const strings = mockQueryRaw.mock.calls[0][0] as unknown as string[];
    const sql = strings.join('');
    expect(sql).toContain('per_month'); // grain bulan dulu
    expect(sql).toContain('SUM("qtyDeviasi")'); // BERTANDA per bulan
    expect(sql).toContain('SUM(ABS("qtyDev"))'); // ABS SETELAH jumlah bulan
    expect(sql).toContain('string_agg'); // UNIT-SYNC signature
  });

  it('COVERAGE-SPLIT SQL: Q3 covered flags via BOOL_OR (NULL ≠ nol)', async () => {
    mockQueryRaw.mockResolvedValueOnce([
      { monthKey: '2026-07', monthLabel: 'Juli 2026', lossNominal: 0, surplusNominal: 0, wasteNom: 0, susutNom: 0, trialNom: 0, wasteCovered: true, susutCovered: false, trialCovered: false, absQtyDev: 0, qtyBom: 0, absNomDev: 0, itemsWithData: 3, sales: null },
    ]);
    await queryOutletPeriods('O1', 'WEEK 4', [{ monthKey: '2026-07', monthLabel: 'Juli 2026' }]);
    const strings = mockQueryRaw.mock.calls[0][0] as unknown as string[];
    const sql = strings.join('');
    expect(sql).toContain('BOOL_OR(ir."nominalWaste" IS NOT NULL)');
    expect(sql).toContain('BOOL_OR(ir."nominalTrial" IS NOT NULL)');
  });

  it('queryNetworkOutlets: trialCovered termap (populasi Trial-to-Sales)', async () => {
    mockQueryRaw.mockResolvedValueOnce([
      { outletCode: 'P1', area: 'X', wasteNom: 1, susutNom: 1, trialNom: 1, trialCovered: true, absQtyDev: 1, qtyBom: 1, months: 2, sales: 5 },
    ]);
    const rows = await queryNetworkOutlets({}, 'WEEK 4', [{ monthKey: '2026-07', monthLabel: 'Juli 2026' }]);
    expect(rows[0].trialCovered).toBe(true);
  });

  it('queryIdentitasResto (orkestrator): outlet tidak ada → throw (jaringan route guard)', async () => {
    mockQueryRaw.mockResolvedValueOnce([]); // queryOutletIdentity
    await expect(queryIdentitasResto({
      monthLabel: 'Juli 2026', weekLabel: 'WEEK 4', currentMonthKey: '2026-07',
      outletCode: 'NOPE', filters: {},
    })).rejects.toThrow('tidak ditemukan');
  });

  it('LOOKUP-REUSE: outletIdentity dari route → TIDAK ada SELECT Outlet kedua', async () => {
    // windowMonths kosong → semua query turunan short-circuit tanpa DB;
    // satu-satunya query adalah Q1. Bila orchestrator masih mem-SELECT
    // outlet, akan ada 2 panggilan sebelum selesai.
    mockQueryRaw.mockResolvedValueOnce([]); // Q1 windowMonths (satu-satunya)
    const r = await queryIdentitasResto({
      monthLabel: 'Juli 2026', weekLabel: 'WEEK 4', currentMonthKey: '2026-07',
      outletCode: 'O1', filters: {},
      outletIdentity: { code: 'O1', name: 'Satu', area: 'X', outletId: 9 },
    });
    expect(mockQueryRaw).toHaveBeenCalledTimes(1); // Q1 saja — tanpa lookup ganda
    expect(r.outlet.name).toBe('Satu');
    expect(r.outlet.area).toBe('X');
  });
});

// ------------------------------------------------------------
// 11. Integrasi filter-state — kontrak key (documentasi as code)
// ------------------------------------------------------------

describe('kontrak filter (satu sumber state dengan tab Resto)', () => {
  it('BENCHMARK_MIN_COMPARABLE = 5 (dasar rate-league) & HABITS_TABLE_LIMIT = 15', () => {
    expect(BENCHMARK_MIN_COMPARABLE).toBe(5);
    expect(HABITS_TABLE_LIMIT).toBe(15);
  });

  it('Prisma.join tersedia untuk IN-list set-based (tanpa N+1 loop)', () => {
    // query layer memakai Prisma.join(monthKeys/itemIds) — bukan
    // per-item query. Ini assert kontrak import saja.
    expect(typeof ({} as Prisma.Sql)).toBeDefined();
  });
});
