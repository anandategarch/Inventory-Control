// ============================================================
//  tests/queries/identitas-resto-batch.test.ts
//  --------------------------------------------------------
//  Identitas Resto BATCH (Multi-Outlet) — dua lapis (CONVENTIONS
//  §13, keluarga identitas-resto.test.ts):
//    1. QUERY LAYER — mapping bigint→number + outletCode grain
//       (B1 identitas banyak outlet, B2 item × bulan × outlet,
//       B3 outlet × bulan — bulan tanpa data tetap muncul).
//    2. ORCHESTRATOR — round-trip invariant (spec multi-outlet
//       catatan A: jumlah query TIDAK bertambah dengan jumlah
//       outlet), perhitungan TERPISAH per outlet (catatan B:
//       benchmark median area mengikuti area outlet MASING-
//       MASING), FOCUS-EXCLUDE per outlet, dedup+sort kode,
//       guard outlet tak dikenal, meta batch ( limitation ).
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
vi.mock('@/lib/settings', () => ({
  getRuntimeThresholds: async () => ({
    HISTORICAL_MIN_WEEKS: 4,
    HISTORICAL_ZSCORE_WARN: 1.5,
    HISTORICAL_ZSCORE_HIGH: 2.0,
  }),
}));

import {
  IDENTITAS_BATCH_MAX_OUTLETS,
} from '@/lib/queries/identitas-resto/shared';
import {
  queryOutletIdentities,
  queryOutletItemPeriodsBatch,
  queryOutletPeriodsBatch,
} from '@/lib/queries/identitas-resto';
import { queryIdentitasRestoBatch } from '@/lib/queries/identitas-resto';

// ------------------------------------------------------------
// Fixture — dua outlet (A1 area JKT, B2 area BDG) + peer C3 (JKT).
// Jendela: Juni + Juli 2026 (weekLabel WEEK 4).
// ------------------------------------------------------------

const WINDOW = [
  { monthKey: '2026-07', monthLabel: 'Juli 2026' },
  { monthKey: '2026-06', monthLabel: 'Juni 2026' },
];

const IDENTITIES = [
  { code: 'A1', name: 'Resto A', area: 'JKT', outletId: 101 },
  { code: 'B2', name: 'Resto B', area: 'BDG', outletId: 202 },
];

const B2_ROWS = [
  // A1 × Teh × dua bulan (freq 2 → kebiasaan)
  { outletCode: 'A1', itemId: 1, item: 'Teh', satuan: 'pcs', satuanSig: 'pcs', monthKey: '2026-06', monthLabel: 'Juni 2026', qtyDev: -5, nls: null, absQtyDev: 5, qtyBom: 100, wasteNom: 0, susutNom: 0, trialNom: 0, wasteQty: 0, susutQty: 0, trialQty: 0, rowCount: 1 },
  { outletCode: 'A1', itemId: 1, item: 'Teh', satuan: 'pcs', satuanSig: 'pcs', monthKey: '2026-07', monthLabel: 'Juli 2026', qtyDev: -5, nls: null, absQtyDev: 5, qtyBom: 100, wasteNom: 0, susutNom: 0, trialNom: 0, wasteQty: 0, susutQty: 0, trialQty: 0, rowCount: 1 },
  // B2 × Kopi × satu bulan (SEKALI)
  { outletCode: 'B2', itemId: 2, item: 'Kopi', satuan: 'gr', satuanSig: 'gr', monthKey: '2026-07', monthLabel: 'Juli 2026', qtyDev: 3, nls: null, absQtyDev: 3, qtyBom: 80, wasteNom: 0, susutNom: 0, trialNom: 0, wasteQty: 0, susutQty: 0, trialQty: 0, rowCount: 1 },
];

const B3_ROWS = [
  { outletCode: 'A1', monthKey: '2026-06', monthLabel: 'Juni 2026', lossNominal: 100000, surplusNominal: 0, wasteNom: 25000, susutNom: 0, trialNom: 5000, wasteCovered: true, susutCovered: false, trialCovered: true, absQtyDev: 5, qtyBom: 500, absNomDev: 100000, itemsWithData: 10, sales: 1000 },
  { outletCode: 'A1', monthKey: '2026-07', monthLabel: 'Juli 2026', lossNominal: 100000, surplusNominal: 0, wasteNom: 25000, susutNom: 0, trialNom: 5000, wasteCovered: true, susutCovered: false, trialCovered: true, absQtyDev: 5, qtyBom: 500, absNomDev: 100000, itemsWithData: 10, sales: 1000 },
  { outletCode: 'B2', monthKey: '2026-06', monthLabel: 'Juni 2026', lossNominal: 0, surplusNominal: 0, wasteNom: 0, susutNom: 0, trialNom: 0, wasteCovered: false, susutCovered: false, trialCovered: false, absQtyDev: 0, qtyBom: 0, absNomDev: 0, itemsWithData: 0, sales: null },
  { outletCode: 'B2', monthKey: '2026-07', monthLabel: 'Juli 2026', lossNominal: 10000, surplusNominal: 0, wasteNom: 10000, susutNom: 0, trialNom: 2000, wasteCovered: true, susutCovered: false, trialCovered: true, absQtyDev: 3, qtyBom: 80, absNomDev: 10000, itemsWithData: 8, sales: 2000 },
];

const Q5_ROWS = [
  { outletCode: 'A1', area: 'JKT', wasteNom: 50000, susutNom: 0, trialNom: 10000, trialCovered: true, absQtyDev: 10, qtyBom: 1000, sales: 2000, months: 2 },
  { outletCode: 'B2', area: 'BDG', wasteNom: 10000, susutNom: 0, trialNom: 2000, trialCovered: true, absQtyDev: 3, qtyBom: 80, sales: 2000, months: 1 },
  { outletCode: 'C3', area: 'JKT', wasteNom: 30000, susutNom: 0, trialNom: 30000, trialCovered: true, absQtyDev: 2, qtyBom: 90, sales: 3000, months: 2 },
];

const Q4_ROWS = [
  { itemId: 1, item: 'Teh', outletCode: 'C3', outletArea: 'JKT', satuanSig: 'pcs', absQtyDev: 2, qtyBom: 90, periods: 2 },
  { itemId: 2, item: 'Kopi', outletCode: 'A1', outletArea: 'JKT', satuanSig: 'gr', absQtyDev: 1, qtyBom: 80, periods: 1 },
];

/** Mock urutan pemanggilan orchestrator (route mem-pass identities):
 *  Q1 window → B2 items → B3 periods → Q5 network → Q4 network items. */
function mockOrchestratorFlow() {
  mockQueryRaw
    .mockResolvedValueOnce(WINDOW) // Q1
    .mockResolvedValueOnce(B2_ROWS) // B2
    .mockResolvedValueOnce(B3_ROWS) // B3
    .mockResolvedValueOnce(Q5_ROWS) // Q5
    .mockResolvedValueOnce(Q4_ROWS); // Q4
}

const BATCH_PARAMS = {
  monthLabel: 'Juli 2026',
  weekLabel: 'WEEK 4',
  currentMonthKey: '2026-07',
  outletCodes: ['B2', 'A1'], // urutan acak — keluaran wajib terurut
  filters: {},
  outletIdentities: IDENTITIES,
};

// ------------------------------------------------------------
// 1. Query layer
// ------------------------------------------------------------

describe('query layer batch — mapping + guard', () => {
  beforeEach(() => {
    mockQueryRaw.mockReset();
    mockExecuteRaw.mockReset();
  });

  it('queryOutletIdentities: satu round-trip, bigint id → number', async () => {
    mockQueryRaw.mockResolvedValueOnce([
      { id: BigInt(101), code: 'A1', name: 'Resto A', area: 'JKT' },
    ]);
    const rows = await queryOutletIdentities(['A1', 'ZZ']);
    expect(rows).toEqual([{ code: 'A1', name: 'Resto A', area: 'JKT', outletId: 101 }]);
    expect(mockQueryRaw).toHaveBeenCalledTimes(1);
  });

  it('queryOutletItemPeriodsBatch: outletCode grain termap + bigint→number + nls null', async () => {
    mockQueryRaw.mockResolvedValueOnce([
      { outletCode: 'A1', itemId: BigInt(1), item: 'Teh', satuan: 'pcs', satuanSig: 'pcs', monthKey: '2026-07', monthLabel: 'Juli 2026', qtyDev: BigInt(-5), nls: null, absQtyDev: BigInt(5), qtyBom: null, wasteNom: null, susutNom: null, trialNom: null, wasteQty: null, susutQty: null, trialQty: null, rowCount: BigInt(1) },
    ]);
    const rows = await queryOutletItemPeriodsBatch(['A1'], 'WEEK 4', ['2026-07']);
    expect(rows[0].outletCode).toBe('A1');
    expect(rows[0].itemId).toBe(1);
    expect(rows[0].qtyDev).toBe(-5);
    expect(rows[0].nls).toBeNull();
    expect(rows[0].qtyBom).toBe(0);
    expect(rows[0].rowCount).toBe(1);
  });

  it('queryOutletPeriodsBatch: bulan tanpa data → hasData false + sales null (bulannya TETAP muncul)', async () => {
    mockQueryRaw.mockResolvedValueOnce([
      { outletCode: 'B2', monthKey: '2026-06', monthLabel: 'Juni 2026', lossNominal: 0, surplusNominal: 0, wasteNom: 0, susutNom: 0, trialNom: 0, wasteCovered: false, susutCovered: false, trialCovered: false, absQtyDev: 0, qtyBom: 0, absNomDev: 0, itemsWithData: 0, sales: null },
    ]);
    const rows = await queryOutletPeriodsBatch(['B2'], 'WEEK 4', WINDOW);
    expect(rows[0].outletCode).toBe('B2');
    expect(rows[0].hasData).toBe(false);
    expect(rows[0].sales).toBeNull();
    expect(rows[0].itemsWithData).toBe(0);
  });

  it('guard: daftar kosong / bulan kosong → [] TANPA menembak DB', async () => {
    await expect(queryOutletIdentities([])).resolves.toEqual([]);
    await expect(queryOutletItemPeriodsBatch([], 'WEEK 4', ['2026-07'])).resolves.toEqual([]);
    await expect(queryOutletItemPeriodsBatch(['A1'], 'WEEK 4', [])).resolves.toEqual([]);
    await expect(queryOutletPeriodsBatch([], 'WEEK 4', WINDOW)).resolves.toEqual([]);
    await expect(queryOutletPeriodsBatch(['A1'], 'WEEK 4', [])).resolves.toEqual([]);
    expect(mockQueryRaw).not.toHaveBeenCalled();
  });
});

// ------------------------------------------------------------
// 2. Orchestrator
// ------------------------------------------------------------

describe('queryIdentitasRestoBatch — orkestrasi multi-outlet', () => {
  beforeEach(() => {
    mockQueryRaw.mockReset();
    mockExecuteRaw.mockReset();
  });

  it('ROUND-TRIP INVARIANT: 2 outlet = 5 query (Q1 + B2 + B3 + Q5 + Q4) — TIDAK skali jumlah outlet', async () => {
    mockOrchestratorFlow();
    const r = await queryIdentitasRestoBatch(BATCH_PARAMS);
    expect(mockQueryRaw).toHaveBeenCalledTimes(5);
    expect(r.outlets).toHaveLength(2);
  });

  it('dedup + urut abjad kode: ["B2","A1","B2"] → hasil [A1, B2], deterministik', async () => {
    mockOrchestratorFlow();
    const r = await queryIdentitasRestoBatch({ ...BATCH_PARAMS, outletCodes: ['B2', 'A1', 'B2'] });
    expect(r.outlets.map((o) => o.outlet.code)).toEqual(['A1', 'B2']);
    expect(mockQueryRaw).toHaveBeenCalledTimes(5);
  });

  it('perhitungan TERPISAH: kebiasaan A1 (Teh freq 2) ≠ B2 (Kopi SEKALI); outlet meta benar', async () => {
    mockOrchestratorFlow();
    const r = await queryIdentitasRestoBatch(BATCH_PARAMS);
    const a1 = r.outlets.find((o) => o.outlet.code === 'A1')!;
    const b2 = r.outlets.find((o) => o.outlet.code === 'B2')!;
    expect(a1.outlet.name).toBe('Resto A');
    expect(a1.outlet.area).toBe('JKT');
    expect(a1.itemHabits[0].item).toBe('Teh');
    expect(a1.itemHabits[0].frequency).toBe(2);
    expect(b2.itemHabits[0].item).toBe('Kopi');
    expect(b2.itemHabits[0].frequency).toBe(1);
    // monthsWithData PER OUTLET (bukan satu angka gabungan)
    expect(a1.window.monthsWithData).toBe(2);
    expect(b2.window.monthsWithData).toBe(1);
  });

  it('BENCHMARK AREA PER OUTLET (spec B): A1 (JKT) punya pembanding area C3; B2 (BDG) areaMedian null (tidak ada peer BDG) + pembanding jaringan = A1', async () => {
    mockOrchestratorFlow();
    const r = await queryIdentitasRestoBatch(BATCH_PARAMS);
    const a1 = r.outlets.find((o) => o.outlet.code === 'A1')!;
    const b2 = r.outlets.find((o) => o.outlet.code === 'B2')!;

    const a1Teh = a1.benchmark.rows.find((row) => row.item === 'Teh')!;
    expect(a1Teh).toBeDefined();
    expect(a1Teh.areaComparable).toBe(1); // C3 saja (JKT, ≠ A1 — FOCUS-EXCLUDE)
    expect(a1Teh.networkComparable).toBe(1);

    const b2Kopi = b2.benchmark.rows.find((row) => row.item === 'Kopi')!;
    expect(b2Kopi).toBeDefined();
    // B2 area BDG → pembanding area = outlet area BDG ≠ B2 → TIDAK ADA
    expect(b2Kopi.areaComparable).toBe(0);
    expect(b2Kopi.areaMedianPerPeriod).toBeNull();
    // pembanding jaringan = A1 (outlet terpilih lain, satuan sama)
    expect(b2Kopi.networkComparable).toBe(1);
  });

  it('FOCUS-EXCLUDE per outlet: trialVsNetwork A1 membandingkan B2+C3 (A1 sendiri dibuang), B2 membandingkan A1+C3', async () => {
    mockOrchestratorFlow();
    const r = await queryIdentitasRestoBatch(BATCH_PARAMS);
    const a1 = r.outlets.find((o) => o.outlet.code === 'A1')!;
    const b2 = r.outlets.find((o) => o.outlet.code === 'B2')!;
    expect(a1.wstProfile.trialVsNetwork.comparableOutlets).toBe(2); // B2 + C3
    expect(b2.wstProfile.trialVsNetwork.comparableOutlets).toBe(2); // A1 + C3
  });

  it('Q4 menerima UNION item top-deviasi seluruh outlet (Teh ∪ Kopi)', async () => {
    mockOrchestratorFlow();
    await queryIdentitasRestoBatch(BATCH_PARAMS);
    // $queryRaw dipanggil tag-template: (strings, ...values) — call[0]
    // = array strings, sisanya parameter (week string + objek
    // Prisma.join {strings, values} untuk monthKeys & itemIds).
    const call = mockQueryRaw.mock.calls[4] as unknown[];
    const sqlText = (call[0] as string[]).join(' ');
    expect(sqlText).toContain('ir."itemId" IN');
    expect(call).toContain('WEEK 4');
    const joinValues = call
      .filter((a): a is { values: unknown[] } =>
        Boolean(a) && typeof a === 'object' && 'values' in (a as Record<string, unknown>))
      .flatMap((a) => a.values as unknown[]);
    // Union ids 1 (Teh, dari A1) + 2 (Kopi, dari B2) keduanya dikirim
    expect(joinValues).toContain(1);
    expect(joinValues).toContain(2);
  });

  it('meta batch: window.months terurut menaik, monthsWithData = bulan dengan data dari ≥1 outlet, limitation outlet kosong', async () => {
    // B2 tanpa data sama sekali (B3 itemsWithData 0 dua bulan, B2 items kosong)
    mockQueryRaw
      .mockResolvedValueOnce(WINDOW)
      .mockResolvedValueOnce(B2_ROWS.filter((row) => row.outletCode === 'A1'))
      .mockResolvedValueOnce(B3_ROWS.filter((row) => row.outletCode === 'A1'))
      .mockResolvedValueOnce(Q5_ROWS)
      .mockResolvedValueOnce(Q4_ROWS);
    const r = await queryIdentitasRestoBatch(BATCH_PARAMS);
    expect(r.window.months).toEqual(['Juni 2026', 'Juli 2026']);
    expect(r.window.monthsWithData).toBe(2);
    expect(r.outlets.find((o) => o.outlet.code === 'B2')!.window.monthsWithData).toBe(0);
    expect(r.meta.limitations.some((l) => l.includes('1 dari 2 outlet'))).toBe(true);
  });

  it('guard internal: outlet tidak dikenal (tanpa outletIdentities dari route) → throw eksplisit + lookup B1', async () => {
    mockQueryRaw.mockResolvedValueOnce([IDENTITIES[0]]); // B1: hanya A1
    await expect(
      queryIdentitasRestoBatch({ ...BATCH_PARAMS, outletIdentities: undefined }),
    ).rejects.toThrow(/Outlet tidak ditemukan: B2/);
    expect(mockQueryRaw).toHaveBeenCalledTimes(1);
  });

  it('guard: daftar kode kosong → throw tanpa query', async () => {
    await expect(
      queryIdentitasRestoBatch({ ...BATCH_PARAMS, outletCodes: [] }),
    ).rejects.toThrow(/minimal satu kode outlet/);
    expect(mockQueryRaw).not.toHaveBeenCalled();
  });

  it('jendela kosong → limitation + hasil tetap terbangun (kerangka, bukan throw)', async () => {
    mockQueryRaw
      .mockResolvedValueOnce([]) // Q1 kosong
      .mockResolvedValueOnce([]) // B2
      .mockResolvedValueOnce([]) // B3
      .mockResolvedValueOnce([]) // Q5
      .mockResolvedValueOnce([]); // Q4
    const r = await queryIdentitasRestoBatch(BATCH_PARAMS);
    expect(r.window.months).toEqual([]);
    expect(r.window.monthsWithData).toBe(0);
    expect(r.meta.limitations.some((l) => l.includes('Tidak ada bulan same-week'))).toBe(true);
    expect(r.outlets).toHaveLength(2); // kerangka per outlet tetap ada
  });
});

// ------------------------------------------------------------
// 3. Konstanta kontrak
// ------------------------------------------------------------

describe('IDENTITAS_BATCH_MAX_OUTLETS — kontrak', () => {
  it('nilai stabil (cache key membawa daftar outlet — jangan diubah diam-diam)', () => {
    expect(IDENTITAS_BATCH_MAX_OUTLETS).toBe(30);
  });
});
