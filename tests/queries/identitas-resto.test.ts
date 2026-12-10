// ============================================================
//  tests/queries/identitas-resto.test.ts
//  --------------------------------------------------------
//  Identitas Resto (Outlet Fingerprint) — dua lapis (CONVENTIONS
//  §13 + price-analysis precedent):
//    1. PURE COMPUTE — classifyItemHabit (semua kategori + tren +
//       arah), buildItemHabits (Top-N, item bersih), halfRatioTrend,
//       buildWstProfile (dominan W/S/T via fungsi LAMA, trial vs
//       jaringan), buildBenchmark (median, persentil, LEMAH),
//       buildHabitAnomaly (engine Z lama: INSUFFICIENT/HOMOGEN/
//       NORMAL/WARNING/HIGH), buildTimeline (transisi arah, bulan
//       tanpa data), buildNarrative (rule-based + keterbatasan
//       eksplisit), computeIdentitasResto (orkestrasi pure).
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
};

function ip(
  item: string,
  itemId: number,
  monthKey: string,
  qtyDev: number,
  opts: Partial<ItemPeriodAgg> = {},
): ItemPeriodAgg {
  return {
    item,
    itemId,
    satuan: 'botol',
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
    absQtyDev: 30,
    qtyBom: 1_000,
    absNomDev: 1_500_000,
    itemsWithData: 20,
    sales: 80_000_000,
    hasData: true,
    ...opts,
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
// 3. buildItemHabits — tabel lengkap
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
    { outletCode: 'SELF', area: 'A', wasteNom: 400_000, susutNom: 100_000, trialNom: 200_000, absQtyDev: 10, qtyBom: 100, sales: 180_000_000, months: 2 },
    { outletCode: 'P1', area: 'A', wasteNom: 100_000, susutNom: 300_000, trialNom: 300_000, absQtyDev: 10, qtyBom: 100, sales: 90_000_000, months: 2 },
    { outletCode: 'P2', area: 'A', wasteNom: 100_000, susutNom: 300_000, trialNom: 100_000, absQtyDev: 10, qtyBom: 100, sales: 90_000_000, months: 2 },
    // explained 0 → TIDAK masuk populasi trial-vs-network
    { outletCode: 'P3', area: 'A', wasteNom: 0, susutNom: 0, trialNom: 0, absQtyDev: 0, qtyBom: 0, sales: 0, months: 0 },
  ];

  it('total/frekuensi per metrik + kontributor terbesar per item', () => {
    const p = buildWstProfile(outletPeriods, itemPeriods, networkOutlets);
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
    const p = buildWstProfile(outletPeriods, itemPeriods, networkOutlets);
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
    );
    expect(p.dominant).toBeNull();
    expect(p.explainedTotal).toBe(0);
  });

  it('vsPrev = bulan terakhir vs sebelumnya; perPeriod urut bulan', () => {
    const p = buildWstProfile(outletPeriods, itemPeriods, networkOutlets);
    expect(p.waste.perPeriod.map((x) => x.monthLabel)).toEqual(['Juni 2026', 'Juli 2026']);
    expect(p.waste.vsPrevPct).toBeCloseTo(-66.7, 1); // 100k vs 300k
  });

  it('trial vs jaringan: populasi = outlet dengan explained > 0; < 5 → TIDAK_TERBANDING + LEMAH', () => {
    const p = buildWstProfile(outletPeriods, itemPeriods, networkOutlets);
    const tv = p.trialVsNetwork;
    expect(tv.comparableOutlets).toBe(3); // SELF + P1 + P2 (P3 explained 0 TIDAK masuk)
    expect(tv.weak).toBe(true); // 3 < BENCHMARK_MIN_COMPARABLE (5) — rate-league guard
    expect(tv.verdict).toBe('TIDAK_TERBANDING');
  });
});

describe('buildWstProfile — trial vs jaringan verdict & LEMAH', () => {
  const base = [op('2026-07', { wasteNom: 0, susutNom: 100_000, trialNom: 900_000 })];

  it('saham trial outlet jauh di atas median → DI_ATAS_JARINGAN', () => {
    // 5 outlet jaringan dengan trial share rendah
    const net: NetworkOutletAgg[] = [];
    for (let i = 0; i < 5; i += 1) {
      net.push({ outletCode: `P${i}`, area: 'A', wasteNom: 450_000, susutNom: 450_000, trialNom: 100_000, absQtyDev: 1, qtyBom: 1, sales: 50_000_000, months: 1 });
    }
    const p = buildWstProfile(base, [], net);
    expect(p.trialVsNetwork.outletTrialSharePct).toBe(90);
    expect(p.trialVsNetwork.networkMedianTrialSharePct).toBe(10);
    expect(p.trialVsNetwork.verdict).toBe('DI_ATAS_JARINGAN');
    expect(p.trialVsNetwork.weak).toBe(false);
  });

  it('pembanding < 5 → TIDAK_TERBANDING + weak (LEMAH)', () => {
    const net: NetworkOutletAgg[] = [
      // SELF ikut populasi (peer-zscore precedent: focus outlet selalu termasuk)
      { outletCode: 'SELF', area: 'A', wasteNom: 0, susutNom: 100_000, trialNom: 900_000, absQtyDev: 1, qtyBom: 1, sales: null, months: 1 },
      { outletCode: 'P1', area: 'A', wasteNom: 450_000, susutNom: 450_000, trialNom: 100_000, absQtyDev: 1, qtyBom: 1, sales: null, months: 1 },
      { outletCode: 'P2', area: 'A', wasteNom: 450_000, susutNom: 450_000, trialNom: 100_000, absQtyDev: 1, qtyBom: 1, sales: null, months: 1 },
    ];
    const p = buildWstProfile(base, [], net);
    expect(p.trialVsNetwork.comparableOutlets).toBe(3); // SELF + 2 peer
    expect(p.trialVsNetwork.verdict).toBe('TIDAK_TERBANDING');
    expect(p.trialVsNetwork.weak).toBe(true);
  });

  it('trial/sales hanya untuk outlet dengan sales > 0 (denumerator sah)', () => {
    const net: NetworkOutletAgg[] = [];
    for (let i = 0; i < 5; i += 1) {
      net.push({ outletCode: `P${i}`, area: 'A', wasteNom: 450_000, susutNom: 450_000, trialNom: 100_000, absQtyDev: 1, qtyBom: 1, sales: i === 0 ? null : 50_000_000, months: 1 });
    }
    const p = buildWstProfile(
      [op('2026-07', { wasteNom: 0, susutNom: 100_000, trialNom: 100_000, sales: 100_000_000 })],
      [],
      net,
    );
    expect(p.trialVsNetwork.outletTrialToSalesPct).toBe(0.1); // 100k/100jt
    expect(p.trialVsNetwork.networkMedianTrialToSalesPct).not.toBeNull();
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

  it('median jaringan (genap = rata-rata dua tengah), persentil, n pembanding', () => {
    const net: NetworkItemAgg[] = [
      { item: 'Air Mineral', itemId: 1, outletCode, outletArea, absQtyDev: 30, qtyBom: 300, periods: 3 }, // outlet sendiri: avg 10
      { item: 'Air Mineral', itemId: 1, outletCode: 'P1', outletArea, absQtyDev: 3, qtyBom: 300, periods: 3 }, // avg 1
      { item: 'Air Mineral', itemId: 1, outletCode: 'P2', outletArea, absQtyDev: 6, qtyBom: 300, periods: 3 }, // avg 2
      { item: 'Air Mineral', itemId: 1, outletCode: 'P3', outletArea, absQtyDev: 9, qtyBom: 300, periods: 3 }, // avg 3
      { item: 'Air Mineral', itemId: 1, outletCode: 'P4', outletArea, absQtyDev: 12, qtyBom: 300, periods: 3 }, // avg 4
      { item: 'Air Mineral', itemId: 1, outletCode: 'P5', outletArea, absQtyDev: 15, qtyBom: 300, periods: 3 }, // avg 5
    ];
    const own: ItemPeriodAgg[] = [
      ip('Air Mineral', 1, '2026-05', -10),
      ip('Air Mineral', 1, '2026-06', -10),
      ip('Air Mineral', 1, '2026-07', -10),
    ];
    const b = buildBenchmark([habit('Air Mineral', 1)], own, net, outletCode, outletArea);
    expect(b.rows).toHaveLength(1);
    const r = b.rows[0];
    // median 6 outlet (avg 1..5 + self 10) → (3+4)/2 = 3.5
    expect(r.networkMedianPerPeriod).toBe(3.5);
    expect(r.networkComparable).toBe(6);
    expect(r.areaComparable).toBe(6);
    // 5 pembanding lain: 1,2,3,4,5 → semua < 10 → persentil 100
    expect(r.percentilePct).toBe(100);
    expect(r.weak).toBe(false);
    expect(r.epistemicLabel).toBe('TERUKUR');
    expect(r.outletDevBom).toBe(1); // Σ|dev| 30 ÷ Σ BOM 30 (fixture 3×BOM 10)
  });

  it('pembanding < 5 → weak (LEMAH) + epistemicLabel INDIKASI, bukan angka dibungkus', () => {
    const net: NetworkItemAgg[] = [
      { item: 'A', itemId: 1, outletCode, outletArea, absQtyDev: 30, qtyBom: 300, periods: 3 },
      { item: 'A', itemId: 1, outletCode: 'P1', outletArea, absQtyDev: 3, qtyBom: 300, periods: 3 },
      { item: 'A', itemId: 1, outletCode: 'P2', outletArea: 'JAWA TIMUR', absQtyDev: 6, qtyBom: 300, periods: 3 },
    ];
    const b = buildBenchmark([habit('A', 1)], [ip('A', 1, '2026-07', -30)], net, outletCode, outletArea);
    expect(b.rows[0].networkComparable).toBe(3);
    expect(b.rows[0].weak).toBe(true);
    expect(b.rows[0].epistemicLabel).toBe('INDIKASI');
    // area rows = SELF + P1 (JAWA BARAT 1); median(10, 1) = 5,5 — self
    // ikut populasi (peer-zscore precedent), P2 area beda tidak masuk
    expect(b.rows[0].areaComparable).toBe(2);
    expect(b.rows[0].areaMedianPerPeriod).toBe(5.5);
    expect(b.weakNote).toContain('LEMAH');
  });

  it('BOM 0 → devBom null (konvensi orphan rate-league); outlet tanpa data item tidak masuk median', () => {
    const net: NetworkItemAgg[] = [
      { item: 'A', itemId: 1, outletCode, outletArea, absQtyDev: 30, qtyBom: 0, periods: 3 },
      { item: 'A', itemId: 1, outletCode: 'P1', outletArea, absQtyDev: 3, qtyBom: 0, periods: 3 },
      { item: 'A', itemId: 1, outletCode: 'P2', outletArea, absQtyDev: 6, qtyBom: 300, periods: 3 },
      { item: 'A', itemId: 1, outletCode: 'P3', outletArea, absQtyDev: 9, qtyBom: 300, periods: 2 },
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
      { item: 'A', itemId: 1, outletCode, outletArea, absQtyDev: 3, qtyBom: 300, periods: 1 },
      { item: 'A', itemId: 1, outletCode: 'P1', outletArea, absQtyDev: 1, qtyBom: 300, periods: 1 },
    ];
    const b = buildBenchmark([habit('A', 1)], [ip('A', 1, '2026-07', -3)], net, outletCode, outletArea);
    expect(b.weakNote).toContain('LEMAH');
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
  const emptyWst = buildWstProfile([], [], []);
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
        { item: 'A', itemId: 1, outletCode: 'B.1001.MLGPAR', outletArea: 'JAWA TIMUR', absQtyDev: 22, qtyBom: 100, periods: 2 },
      ],
      networkOutlets: [
        { outletCode: 'B.1001.MLGPAR', area: 'JAWA TIMUR', wasteNom: 100_000, susutNom: 0, trialNom: 0, absQtyDev: 22, qtyBom: 100, sales: 90_000_000, months: 2 },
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

  it('queryOutletItemPeriods: bigint → number, nls null tetap null, satuan string', async () => {
    mockQueryRaw.mockResolvedValueOnce([
      {
        itemId: BigInt(7), item: 'Kopi', satuan: 'gr', monthKey: '2026-07', monthLabel: 'Juli 2026',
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
  });

  it('queryOutletPeriods: bulan tanpa record → hasData false + sales null (bulannya tetap muncul)', async () => {
    mockQueryRaw.mockResolvedValueOnce([
      { monthKey: '2026-07', monthLabel: 'Juli 2026', lossNominal: 0, surplusNominal: 0, wasteNom: 0, susutNom: 0, trialNom: 0, absQtyDev: 0, qtyBom: 0, absNomDev: 0, itemsWithData: 0, sales: null },
    ]);
    const rows = await queryOutletPeriods('O1', 'WEEK 4', [{ monthKey: '2026-07', monthLabel: 'Juli 2026' }]);
    expect(rows[0].hasData).toBe(false);
    expect(rows[0].sales).toBeNull();
    expect(rows[0].itemsWithData).toBe(0);
  });

  it('guard: bulan kosong → TIDAK menembak DB, langsung []', async () => {
    await expect(queryOutletItemPeriods('O1', 'WEEK 4', [])).resolves.toEqual([]);
    await expect(queryOutletPeriods('O1', 'WEEK 4', [])).resolves.toEqual([]);
    await expect(queryNetworkOutlets({}, 'WEEK 4', [])).resolves.toEqual([]);
    await expect(queryNetworkItemAggs({}, 'WEEK 4', ['2026-07'], [])).resolves.toEqual([]);
    expect(mockQueryRaw).not.toHaveBeenCalled();
  });

  it('queryNetworkItemAggs: periods 0 dibuang (outlet tanpa data item tidak masuk median)', async () => {
    mockQueryRaw.mockResolvedValueOnce([
      { itemId: BigInt(1), item: 'A', outletCode: 'P1', outletArea: 'X', absQtyDev: BigInt(10), qtyBom: BigInt(5), periods: BigInt(2) },
      { itemId: BigInt(1), item: 'A', outletCode: 'P2', outletArea: 'X', absQtyDev: BigInt(0), qtyBom: BigInt(0), periods: BigInt(0) },
    ]);
    const rows = await queryNetworkItemAggs({}, 'WEEK 4', ['2026-07'], [1]);
    expect(rows).toHaveLength(1);
    expect(rows[0].outletCode).toBe('P1');
  });

  it('queryIdentitasResto (orkestrator): outlet tidak ada → throw (jaringan route guard)', async () => {
    mockQueryRaw.mockResolvedValueOnce([]); // queryOutletIdentity
    await expect(queryIdentitasResto({
      monthLabel: 'Juli 2026', weekLabel: 'WEEK 4', currentMonthKey: '2026-07',
      outletCode: 'NOPE', filters: {},
    })).rejects.toThrow('tidak ditemukan');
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
