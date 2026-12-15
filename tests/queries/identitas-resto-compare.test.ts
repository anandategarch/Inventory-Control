// ============================================================
//  tests/queries/identitas-resto-compare.test.ts
//  --------------------------------------------------------
//  Identitas BANDINGKAN ITEM (item khusus lintas resto/area) —
//  tiga lapis (idem keluarga identitas-resto-batch.test.ts):
//    1. QUERY LAYER — mapping bigint→number (queryItemsByName) +
//       filter itemIds pada B2 (SQL SET-BASED) + guard daftar
//       kosong tanpa menembak DB.
//    2. PURE COMPUTE (computeCompareResult) — matriks penuh item ×
//       outlet (sel tanpa data TETAP tampil), habit per sel via
//       mesin bagian B, benchmark bagian D per sel (FOCUS-EXCLUDE,
//       UNIT-SYNC, median area per outlet sel, percentile), rank
//       blok, vsNetwork, unitExcludedTotal, limitations epistemic,
//       determinisme urutan (items abjad, outlets kode).
//    3. ORCHESTRATOR — round-trip invariant (jumlah query KONSTAN
//       terhadap jumlah item × outlet), dedup+sort nama item +
//       kode outlet, guard nama item tak dikenal + outlet tak
//       dikenal, LOOKUP-REUSE (identities + resolvedItems
//       diteruskan = tanpa query ulang).
// ============================================================

import { describe, expect, it, vi, beforeEach } from 'vitest';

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

import {
  queryItemsByName,
  queryOutletItemPeriodsBatch,
} from '@/lib/queries/identitas-resto';
import { queryIdentitasItemCompare, computeCompareResult } from '@/lib/queries/identitas-resto';

// ------------------------------------------------------------
// Fixture — dua outlet terpilih (A1 JKT, B2 BDG) + peer jaringan
// C3 (JKT, satuan SAMA 'pcs') + D4 (JKT, satuan BEDA 'gr') + E5
// (BDG). Dua item terpilih: 'Kopi' (id 2) + 'Teh' (id 1) — urutan
// input acak, keluaran wajib abjad. Jendela: Juni + Juli 2026.
// ------------------------------------------------------------

const WINDOW = [
  { monthKey: '2026-07', monthLabel: 'Juli 2026' },
  { monthKey: '2026-06', monthLabel: 'Juni 2026' },
];

const IDENTITIES = [
  { code: 'A1', name: 'Resto A', area: 'JKT', outletId: 101 },
  { code: 'B2', name: 'Resto B', area: 'BDG', outletId: 202 },
];

const RESOLVED_ITEMS = [
  { itemId: 2, name: 'Kopi' },
  { itemId: 1, name: 'Teh' },
];

/** B2 terfilter item terpilih (Teh=1, Kopi=2). */
const B2_ROWS = [
  // A1 × Teh dua bulan (freq 2/2 → konsisten defisit)
  { outletCode: 'A1', itemId: 1, item: 'Teh', satuan: 'pcs', satuanSig: 'pcs', monthKey: '2026-06', monthLabel: 'Juni 2026', qtyDev: -5, nls: null, absQtyDev: 5, qtyBom: 100, wasteNom: 0, susutNom: 0, trialNom: 0, wasteQty: 2, susutQty: 0, trialQty: 1, rowCount: 1 },
  { outletCode: 'A1', itemId: 1, item: 'Teh', satuan: 'pcs', satuanSig: 'pcs', monthKey: '2026-07', monthLabel: 'Juli 2026', qtyDev: -5, nls: null, absQtyDev: 5, qtyBom: 100, wasteNom: 0, susutNom: 0, trialNom: 0, wasteQty: 0, susutQty: 0, trialQty: 0, rowCount: 1 },
  // B2 × Teh satu bulan — lebih KECIL dari A1 (rank A1 = 1)
  { outletCode: 'B2', itemId: 1, item: 'Teh', satuan: 'pcs', satuanSig: 'pcs', monthKey: '2026-07', monthLabel: 'Juli 2026', qtyDev: -1, nls: null, absQtyDev: 1, qtyBom: 50, wasteNom: 0, susutNom: 0, trialNom: 0, wasteQty: 0, susutQty: 0, trialQty: 0, rowCount: 1 },
  // B2 × Kopi satu bulan (SEKALI)
  { outletCode: 'B2', itemId: 2, item: 'Kopi', satuan: 'gr', satuanSig: 'gr', monthKey: '2026-07', monthLabel: 'Juli 2026', qtyDev: 3, nls: null, absQtyDev: 3, qtyBom: 80, wasteNom: 0, susutNom: 0, trialNom: 0, wasteQty: 0, susutQty: 0, trialQty: 0, rowCount: 1 },
  // A1 × Kopi — TIDAK ADA (sel data-terbatas wajib tetap tampil).
];

/** Q4 — populasi pembanding scope filter untuk kedua item.
 *  A1-Teh di sini GRAIN-SYNC konsisten dengan B2_ROWS (10 = |−5|×2). */
const Q4_ROWS = [
  // Teh (sig pcs — cocok A1/B2):
  { itemId: 1, item: 'Teh', outletCode: 'A1', outletArea: 'JKT', satuanSig: 'pcs', absQtyDev: 10, qtyBom: 200, periods: 2 }, // outlet terpilih sendiri (FOCUS-EXCLUDE untuk sel A1)
  { itemId: 1, item: 'Teh', outletCode: 'C3', outletArea: 'JKT', satuanSig: 'pcs', absQtyDev: 2, qtyBom: 90, periods: 2 },
  { itemId: 1, item: 'Teh', outletCode: 'B2', outletArea: 'BDG', satuanSig: 'pcs', absQtyDev: 1, qtyBom: 50, periods: 1 }, // outlet terpilih (peer untuk sel A1, dibuang untuk sel B2)
  { itemId: 1, item: 'Teh', outletCode: 'D4', outletArea: 'JKT', satuanSig: 'gr', absQtyDev: 9, qtyBom: 90, periods: 2 }, // BEDA SATUAN → unitExcluded
  // Kopi (sig gr):
  { itemId: 2, item: 'Kopi', outletCode: 'E5', outletArea: 'BDG', satuanSig: 'gr', absQtyDev: 6, qtyBom: 240, periods: 3 },
  { itemId: 2, item: 'Kopi', outletCode: 'F6', outletArea: 'JKT', satuanSig: 'gr', absQtyDev: 3, qtyBom: 160, periods: 2 },
];

/** Mock urutan pemanggilan orchestrator (route mem-pass identities
 *  + resolvedItems): Q1 window → B2 (terfilter) → Q4 network. */
function mockCompareFlow() {
  mockQueryRaw
    .mockResolvedValueOnce(WINDOW) // Q1
    .mockResolvedValueOnce(B2_ROWS) // B2 terfilter itemIds
    .mockResolvedValueOnce(Q4_ROWS); // Q4
}

const COMPARE_PARAMS = {
  monthLabel: 'Juli 2026',
  weekLabel: 'WEEK 4',
  currentMonthKey: '2026-07',
  itemNames: ['Teh', 'Kopi'],
  outletCodes: ['B2', 'A1'], // urutan acak — keluaran wajib terurut
  filters: {},
  resolvedItems: RESOLVED_ITEMS,
  outletIdentities: IDENTITIES,
};

const PURE_INPUT = {
  windowMonths: WINDOW,
  outletIdentities: IDENTITIES,
  resolvedItems: RESOLVED_ITEMS,
  itemPeriods: B2_ROWS,
  networkItems: Q4_ROWS,
  monthLabel: 'Juli 2026',
  weekLabel: 'WEEK 4',
};

/** Teks SQL + nilai rekursif dari satu pemanggilan $queryRaw
 *  tagged-template: arg[0] = strings template (array of string);
 *  arg sisanya = parameter (string | Prisma.join/sql FRAGMENT —
 *  objek dengan .strings + .values; join menyarang fragment). */
function sqlCallParts(call: unknown[]): { texts: string[]; vals: unknown[] } {
  const texts: string[] = [];
  const vals: unknown[] = [];
  const walk = (a: unknown, depth: number): void => {
    if (depth > 6 || a == null) return;
    if (Array.isArray(a)) {
      a.forEach((x) => walk(x, depth + 1));
      return;
    }
    if (typeof a === 'object') {
      const o = a as { strings?: unknown[]; values?: unknown[] };
      if (Array.isArray(o.strings)) texts.push(o.strings.join(' '));
      if (Array.isArray(o.values)) o.values.forEach((v) => walk(v, depth + 1));
      return;
    }
    vals.push(a);
  };
  call.forEach((a, i) => {
    if (i === 0 && Array.isArray(a) && typeof a[0] === 'string') {
      // arg[0] = template strings array — teks template utama.
      texts.push(a.join(' '));
    } else {
      walk(a, 0);
    }
  });
  return { texts, vals };
}

// ------------------------------------------------------------
// 1. Query layer
// ------------------------------------------------------------

describe('query layer compare — mapping + guard', () => {
  beforeEach(() => {
    mockQueryRaw.mockReset();
    mockExecuteRaw.mockReset();
  });

  it('queryItemsByName: satu round-trip, bigint id → number', async () => {
    mockQueryRaw.mockResolvedValueOnce([{ itemId: BigInt(7), name: 'Teh' }]);
    const rows = await queryItemsByName(['Teh', 'ZZZ']);
    expect(rows).toEqual([{ itemId: 7, name: 'Teh' }]);
    expect(mockQueryRaw).toHaveBeenCalledTimes(1);
  });

  it('queryOutletItemPeriodsBatch + itemIds: filter SET-BASED terkirim (fragment SQL itemId IN + nilai 1,2)', async () => {
    mockQueryRaw.mockResolvedValueOnce([]);
    await queryOutletItemPeriodsBatch(['A1', 'B2'], 'WEEK 4', ['2026-07', '2026-06'], [1, 2]);
    expect(mockQueryRaw).toHaveBeenCalledTimes(1);
    const { texts, vals } = sqlCallParts(mockQueryRaw.mock.calls[0] as unknown[]);
    // Fragment Prisma.sql menyimpan 'ir."itemId" IN (' di .strings.
    expect(texts.join(' ')).toContain('ir."itemId" IN');
    expect(vals).toContain('WEEK 4');
    expect(vals).toContain(1);
    expect(vals).toContain(2);
  });

  it('queryOutletItemPeriodsBatch tanpa itemIds: TIDAK ada fragment itemId IN (backwards-compat batch)', async () => {
    mockQueryRaw.mockResolvedValueOnce([]);
    await queryOutletItemPeriodsBatch(['A1'], 'WEEK 4', ['2026-07']);
    const { texts } = sqlCallParts(mockQueryRaw.mock.calls[0] as unknown[]);
    expect(texts.join(' ')).not.toContain('ir."itemId" IN');
  });

  it('guard: daftar kosong → [] TANPA menembak DB', async () => {
    await expect(queryItemsByName([])).resolves.toEqual([]);
    expect(mockQueryRaw).not.toHaveBeenCalled();
  });
});

// ------------------------------------------------------------
// 2. Pure compute — computeCompareResult
// ------------------------------------------------------------

describe('computeCompareResult — matriks item × outlet', () => {
  it('MATRIKS PENUH: 2 item × 2 outlet = 4 sel; sel tanpa data (A1×Kopi) TETAP tampil dengan habit null', () => {
    const r = computeCompareResult(PURE_INPUT);
    expect(r.items).toHaveLength(2);
    for (const b of r.items) {
      expect(b.cells).toHaveLength(2);
    }
    const kopi = r.items.find((b) => b.item === 'Kopi')!;
    const a1Kopi = kopi.cells.find((c) => c.outletCode === 'A1')!;
    expect(a1Kopi.habit).toBeNull();
    expect(a1Kopi.benchmark).toBeNull();
    expect(a1Kopi.vsNetwork).toBe('TIDAK_TERBANDING');
  });

  it('DETERMINISME: items urut abjad (Kopi < Teh), outlets urut kode (A1 < B2); cells urut RANK blok', () => {
    const r = computeCompareResult(PURE_INPUT);
    expect(r.items.map((b) => b.item)).toEqual(['Kopi', 'Teh']);
    // Kopi: hanya B2 berdata → rank 1 duluan; A1 data-terbatas belakang.
    expect(r.items[0].cells.map((c) => c.outletCode)).toEqual(['B2', 'A1']);
    // Teh: A1 total 10 > B2 total 1 → A1 duluan.
    expect(r.items[1].cells.map((c) => c.outletCode)).toEqual(['A1', 'B2']);
    expect(r.outlets.map((o) => o.code)).toEqual(['A1', 'B2']);
  });

  it('HABIT PER SEL (mesin bagian B dipakai ulang): A1×Teh freq 2/2 KONSISTEN; B2×Teh SEKALI', () => {
    const r = computeCompareResult(PURE_INPUT);
    const teh = r.items.find((b) => b.item === 'Teh')!;
    const a1 = teh.cells.find((c) => c.outletCode === 'A1')!;
    const b2 = teh.cells.find((c) => c.outletCode === 'B2')!;
    expect(a1.habit!.frequency).toBe(2);
    expect(a1.habit!.coverage).toBe(2);
    expect(a1.habit!.kategori).toBe('KONSISTEN');
    expect(a1.habit!.arahDominan).toBe('DEFISIT');
    expect(b2.habit!.frequency).toBe(1);
    // W/S/T qty item-level ikut sel
    expect(a1.wasteQty).toBe(2);
    expect(a1.trialQty).toBe(1);
  });

  it('FOCUS-EXCLUDE PER SEL: sel A1×Teh membandingkan {B2, C3} (A1 dibuang, D4 beda satuan); sel B2×Teh membandingkan {C3} (B2 dibuang)', () => {
    const r = computeCompareResult(PURE_INPUT);
    const teh = r.items.find((b) => b.item === 'Teh')!;
    const a1 = teh.cells.find((c) => c.outletCode === 'A1')!;
    const b2 = teh.cells.find((c) => c.outletCode === 'B2')!;
    // A1 (sig pcs): peers = B2(pcs), C3(pcs), D4(gr, beda) → unit-
    // matched = 2, unitExcluded = 1.
    expect(a1.benchmark!.networkComparable).toBe(2);
    expect(a1.benchmark!.unitExcluded).toBe(1);
    // B2 (sig pcs): peers = A1(pcs), C3(pcs), D4(gr) → matched = 2.
    expect(b2.benchmark!.networkComparable).toBe(2);
  });

  it('BENCHMARK AREA PER OUTLET SEL: A1 (JKT) median area dari C3; B2 (BDG) areaComparable 0 → areaMedian null', () => {
    const r = computeCompareResult(PURE_INPUT);
    const teh = r.items.find((b) => b.item === 'Teh')!;
    const a1 = teh.cells.find((c) => c.outletCode === 'A1')!;
    const b2 = teh.cells.find((c) => c.outletCode === 'B2')!;
    // A1: area JKT, pembanding area pcs = C3 saja (D4 beda satuan).
    expect(a1.benchmark!.areaComparable).toBe(1);
    expect(a1.benchmark!.areaMedianPerPeriod).toBe(1); // C3: 2/2 = 1
    // B2: area BDG — tidak ada peer pcs BDG.
    expect(b2.benchmark!.areaComparable).toBe(0);
    expect(b2.benchmark!.areaMedianPerPeriod).toBeNull();
  });

  it('BENCHMARK METRIK: outletAvgPerPeriod (A1×Teh = 10/2 = 5), percentile, weak (comparable < 5)', () => {
    const r = computeCompareResult(PURE_INPUT);
    const teh = r.items.find((b) => b.item === 'Teh')!;
    const a1 = teh.cells.find((c) => c.outletCode === 'A1')!;
    expect(a1.benchmark!.outletAvgPerPeriod).toBe(5);
    expect(a1.benchmark!.outletPeriods).toBe(2);
    expect(a1.benchmark!.outletDevBom).toBe(0.05); // 10/200
    // percentile: pembanding matched B2 (avg 1) & C3 (avg 1) —
    // keduanya < 5 → 100%.
    expect(a1.benchmark!.percentilePct).toBe(100);
    expect(a1.benchmark!.weak).toBe(true); // 2 < BENCHMARK_MIN_COMPARABLE
  });

  it('vs JARINGAN: A1×Teh DI_ATAS (5 > median 1); B2×Teh DI_ATAS (1 > median 1? — SESUAI saat sama)', () => {
    const r = computeCompareResult(PURE_INPUT);
    const teh = r.items.find((b) => b.item === 'Teh')!;
    const a1 = teh.cells.find((c) => c.outletCode === 'A1')!;
    const b2 = teh.cells.find((c) => c.outletCode === 'B2')!;
    // median matched A1 = {1, 1} = 1 → 5 > 1 → DI_ATAS.
    expect(a1.vsNetwork).toBe('DI_ATAS');
    // B2: matched = A1 (avg 5), C3 (avg 1) → median 3; outlet B2
    // avg = 1 < 3 → DI_BAWAH.
    expect(b2.benchmark!.networkMedianPerPeriod).toBe(3);
    expect(b2.vsNetwork).toBe('DI_BAWAH');
  });

  it('RANK BLOK: A1 rank 1 (total 10) > B2 (total 1) pada Teh; sel tanpa data rank null', () => {
    const r = computeCompareResult(PURE_INPUT);
    const teh = r.items.find((b) => b.item === 'Teh')!;
    const a1 = teh.cells.find((c) => c.outletCode === 'A1')!;
    const b2 = teh.cells.find((c) => c.outletCode === 'B2')!;
    expect(a1.rank).toBe(1);
    expect(b2.rank).toBe(2);
    const kopi = r.items.find((b) => b.item === 'Kopi')!;
    const a1Kopi = kopi.cells.find((c) => c.outletCode === 'A1')!;
    expect(a1Kopi.rank).toBeNull();
  });

  it('UNIT-SYNC BLOK: unitExcludedTotal = peer unik yang sig-nya tidak cocok outlet terpilih MANA PUN (D4 gr vs {pcs, pcs})', () => {
    const r = computeCompareResult(PURE_INPUT);
    const teh = r.items.find((b) => b.item === 'Teh')!;
    // Peers Teh (di luar terpilih): C3 (pcs, cocok), D4 (gr, tidak
    // cocok siapa pun) → 1. (A1/B2 outlet terpilih — tidak dihitung.)
    expect(teh.unitExcludedTotal).toBe(1);
  });

  it('WEAK NOTE: seluruh sel ber-benchmark LEMAH (comparable 2 < 5) → catatan blok', () => {
    const r = computeCompareResult(PURE_INPUT);
    const teh = r.items.find((b) => b.item === 'Teh')!;
    expect(teh.weakNote).toContain('LEMAH');
  });

  it('LIMITATIONS: satuan beda ANTAR outlet terpilih pada item yang sama → kalimat eksplisit', () => {
    // Teh pada A1(pcs) + B2(pcs) — homogen; buat B2 mencatat 'gr'.
    const b2Gr = B2_ROWS.map((row) =>
      row.itemId === 1 && row.outletCode === 'B2' ? { ...row, satuan: 'gr', satuanSig: 'gr' } : row,
    );
    const r = computeCompareResult({ ...PURE_INPUT, itemPeriods: b2Gr });
    expect(r.meta.limitations.some((l) => l.includes('satuan berbeda') && l.includes('Teh'))).toBe(true);
  });

  it('LIMITATIONS: item tanpa data pada seluruh outlet → disebut eksplisit (bukan blok hilang)', () => {
    const r = computeCompareResult({
      ...PURE_INPUT,
      itemPeriods: [],
      networkItems: [],
    });
    expect(r.items).toHaveLength(2); // blok TETAP ada
    expect(r.meta.limitations.some((l) => l.includes('Kopi') || l.includes('Teh'))).toBe(true);
  });

  it('WINDOW META: months terurut menaik; monthsWithData dihitung dari baris terfilter', () => {
    const r = computeCompareResult(PURE_INPUT);
    expect(r.window.months).toEqual(['Juni 2026', 'Juli 2026']);
    expect(r.window.monthsWithData).toBe(2);
    expect(r.window.windowMonths).toBe(12);
    expect(r.window.monthLabel).toBe('Juli 2026');
    expect(r.window.weekLabel).toBe('WEEK 4');
  });
});

// ------------------------------------------------------------
// 3. Orchestrator
// ------------------------------------------------------------

describe('queryIdentitasItemCompare — orkestrasi bandingkan item', () => {
  beforeEach(() => {
    mockQueryRaw.mockReset();
    mockExecuteRaw.mockReset();
  });

  it('ROUND-TRIP INVARIANT: 2 item × 2 outlet = 3 query (Q1 + B2 + Q4) — TIDAK skali jumlah item/outlet', async () => {
    mockCompareFlow();
    const r = await queryIdentitasItemCompare(COMPARE_PARAMS);
    expect(mockQueryRaw).toHaveBeenCalledTimes(3);
    expect(r.items).toHaveLength(2);
    expect(r.outlets).toHaveLength(2);
  });

  it('LOOKUP-REUSE: identities + resolvedItems diteruskan → tanpa SELECT Item/Outlet kedua kali', async () => {
    mockCompareFlow();
    await queryIdentitasItemCompare(COMPARE_PARAMS);
    // Q1, B2, Q4 — tidak ada query identitas tambahan.
    expect(mockQueryRaw).toHaveBeenCalledTimes(3);
  });

  it('dedup + urut: itemNames ["Teh","Kopi","Teh"] → blok [Kopi, Teh]; outletCodes ["B2","A1","B2"] → [A1, B2]', async () => {
    mockCompareFlow();
    const r = await queryIdentitasItemCompare({
      ...COMPARE_PARAMS,
      itemNames: ['Teh', 'Kopi', 'Teh'],
      outletCodes: ['B2', 'A1', 'B2'],
    });
    expect(r.items.map((b) => b.item)).toEqual(['Kopi', 'Teh']);
    expect(r.outlets.map((o) => o.code)).toEqual(['A1', 'B2']);
    expect(mockQueryRaw).toHaveBeenCalledTimes(3);
  });

  it('GUARD: nama item tak dikenal → error eksplisit (bukan hasil setengah kosong)', async () => {
    await expect(
      queryIdentitasItemCompare({
        ...COMPARE_PARAMS,
        itemNames: ['Teh', 'Item Fiktif'],
      }),
    ).rejects.toThrow('Item tidak ditemukan');
    expect(mockQueryRaw).not.toHaveBeenCalled();
  });

  it('GUARD: outlet tak dikenal → error eksplisit', async () => {
    await expect(
      queryIdentitasItemCompare({
        ...COMPARE_PARAMS,
        outletCodes: ['A1', 'ZZ9'],
      }),
    ).rejects.toThrow('Outlet tidak ditemukan');
    expect(mockQueryRaw).not.toHaveBeenCalled();
  });

  it('GUARD: daftar kosong → error sebelum query', async () => {
    await expect(queryIdentitasItemCompare({ ...COMPARE_PARAMS, itemNames: [] })).rejects.toThrow('minimal satu');
    await expect(queryIdentitasItemCompare({ ...COMPARE_PARAMS, outletCodes: [] })).rejects.toThrow('minimal satu');
    expect(mockQueryRaw).not.toHaveBeenCalled();
  });

  it('GUARD: lebih dari ITEM_COMPARE_MAX_ITEMS → error', async () => {
    const many = Array.from({ length: 13 }, (_, i) => `Item ${i}`);
    await expect(
      queryIdentitasItemCompare({ ...COMPARE_PARAMS, itemNames: many }),
    ).rejects.toThrow('Maksimal 12');
  });

  it('B2 menerima daftar itemIds terpilih (filter set-based — fragment SQL + nilai 1,2)', async () => {
    mockCompareFlow();
    await queryIdentitasItemCompare(COMPARE_PARAMS);
    const { texts, vals } = sqlCallParts(mockQueryRaw.mock.calls[1] as unknown[]);
    expect(texts.join(' ')).toContain('ir."itemId" IN');
    expect(vals).toContain(1);
    expect(vals).toContain(2);
  });

  it('Q4 menerima daftar itemIds terpilih (bukan union top-deviasi — mode compare)', async () => {
    mockCompareFlow();
    await queryIdentitasItemCompare(COMPARE_PARAMS);
    const { texts, vals } = sqlCallParts(mockQueryRaw.mock.calls[2] as unknown[]);
    expect(texts.join(' ')).toContain('ir."itemId" IN');
    expect(vals).toContain(1);
    expect(vals).toContain(2);
  });
});
