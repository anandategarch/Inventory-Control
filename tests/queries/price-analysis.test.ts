// ============================================================
//  Tests: src/lib/queries/price-analysis — Analisa Harga
//  Implisit × Dampak Kuantitas (PRICE-ANALYSIS, 10 Des 2026).
//  --------------------------------------------------------
//  Two layers (price-effect.test.ts pattern):
//    1. computePriceAnalysis — PURE (no DB):
//       (a) harga implisit = nomDev ÷ qtyDev + league order,
//       (b) ghost items (nominal tanpa qty — dua kolom Excel
//           independen): dihitung di summary, di luar
//           tier/elastisitas, nominal tetap di share,
//       (c) tier tercile: equal-count sepertiga, share, harga
//           tertimbang Σnom/Σqty, gate < MIN_TIER_ITEMS,
//       (d) elastisitas lintas item: klasifikasi SUPERLINEAR /
//           POSITIVE / WEAK / INVERSE / NO_SIGNAL / INSUFFICIENT
//           + zero-price exclusion dari titik fit,
//       (e) empty input + ITEMS_CAP.
//    2. queryPriceAnalysisItems — mocked DB: raw-row mapping
//       (bigint → number, null name dropped, zero rows dropped).
// ============================================================
import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  computePriceAnalysis,
  classifyPriceElasticity,
  ITEMS_CAP,
  type PriceItemInput,
} from '@/lib/queries/price-analysis';

const { mockQueryRaw, mockExecuteRaw } = vi.hoisted(() => ({
  mockQueryRaw: vi.fn(),
  mockExecuteRaw: vi.fn(),
}));

vi.mock('@/lib/db', () => ({
  db: {
    $queryRaw: mockQueryRaw,
    $transaction: async (fn: (tx: unknown) => Promise<unknown>) => fn({
      $queryRaw: mockQueryRaw,
      $executeRaw: mockExecuteRaw,
    }),
  },
}));

// ------------------------------------------------------------
// Fixture builders
// ------------------------------------------------------------

/** One priced item: harga implisit EXACTLY `price` (nom = price × qty). */
function pricedItem(item: string, price: number, qty: number, outlets = 3): PriceItemInput {
  return { item, satuan: 'KG', qtyDev: qty, nomDev: price * qty, outlets };
}

/** Elastisitas fixtures: qty = price^k over 10 geometric prices →
 *  log-log slope is EXACTLY k, r = 1 (or −1 for negative k). */
function powerLawItems(k: number, count = 10): PriceItemInput[] {
  return Array.from({ length: count }, (_, i) => {
    const price = Math.pow(10, i + 1); // 10, 100, ..., 10^count
    const qty = Math.pow(price, k);
    return pricedItem(`P${i + 1}`, price, qty);
  });
}

// ------------------------------------------------------------
// 1. computePriceAnalysis — harga implisit + league
// ------------------------------------------------------------

describe('computePriceAnalysis — harga implisit & liga', () => {
  it('harga implisit = nomDev ÷ qtyDev per item; liga sorted desc by price', () => {
    const r = computePriceAnalysis([
      pricedItem('A', 10_000, 2), // nom 20.000
      pricedItem('B', 2_500, 8),  // nom 20.000
      pricedItem('C', 50_000, 1), // nom 50.000
    ]);
    const byName = (n: string) => r.items.find((i) => i.item === n);
    expect(byName('A')?.price).toBe(10_000);
    expect(byName('B')?.price).toBe(2_500);
    expect(byName('C')?.price).toBe(50_000);
    // League order: price desc
    expect(r.items.map((i) => i.item)).toEqual(['C', 'A', 'B']);
    // Summary math
    expect(r.summary.pricedItems).toBe(3);
    expect(r.summary.totalQtyDev).toBe(11);
    expect(r.summary.totalNomDev).toBe(90_000);
    expect(r.summary.weightedAvgPrice).toBeCloseTo(90_000 / 11, 6);
  });

  it('share nominal & kuantitas: qtyShare sum ≈ 100, ghost dihitung di summary', () => {
    const r = computePriceAnalysis([
      pricedItem('A', 10, 10), // nom 100
      pricedItem('B', 20, 10), // nom 200
      // Ghost: deviasi nominal TANPA deviasi kuantitas
      { item: 'GHOST', satuan: 'PCS', qtyDev: 0, nomDev: 700, outlets: 1 },
    ]);
    const qtyShareSum = r.items.reduce((s, i) => s + i.qtySharePct, 0);
    expect(qtyShareSum).toBeCloseTo(100, 1);
    expect(r.summary.itemsTotal).toBe(3);
    expect(r.summary.noPriceItems).toBe(1);
    expect(r.summary.noPriceNominal).toBe(700);
    expect(r.summary.totalNomDev).toBe(1_000);
    // Ghost nominal masuk share: A=10%, B=20%, GHOST=70%
    const a = r.items.find((i) => i.item === 'A');
    const g = r.items.find((i) => i.item === 'GHOST');
    expect(a?.nomSharePct).toBe(10);
    expect(a?.qtySharePct).toBe(50);
    expect(g?.price).toBeNull();
    expect(g?.qtySharePct).toBe(0);
    expect(g?.nomSharePct).toBe(70);
    expect(g?.tier).toBeNull();
  });

  it('rows tanpa deviasi (qty=0, nom=0) tidak dihitung sebagai item', () => {
    const r = computePriceAnalysis([
      pricedItem('A', 10, 5),
      { item: 'ZERO', satuan: null, qtyDev: 0, nomDev: 0, outlets: 0 },
    ]);
    expect(r.summary.itemsTotal).toBe(1);
    expect(r.items).toHaveLength(1);
  });

  it('ITEMS_CAP membatasi liga (501 item → 500)', () => {
    const rows: PriceItemInput[] = [];
    for (let i = 0; i < ITEMS_CAP + 1; i++) {
      rows.push(pricedItem(`I${i}`, 1 + i, 1));
    }
    const r = computePriceAnalysis(rows);
    expect(r.items).toHaveLength(ITEMS_CAP);
    expect(r.summary.pricedItems).toBe(ITEMS_CAP + 1); // summary NOT capped
  });
});

// ------------------------------------------------------------
// 2. Tier tercile
// ------------------------------------------------------------

describe('computePriceAnalysis — tier tercile', () => {
  /** 9 priced items, harga implisit 1..9, qty 1 each → tier [1..3],[4..6],[7..9]. */
  const NINE = Array.from({ length: 9 }, (_, i) => pricedItem(`T${i + 1}`, i + 1, 1));

  it('equal-count sepertiga: 3/3/3, label, rentang, share, harga tertimbang', () => {
    const r = computePriceAnalysis(NINE);
    expect(r.tiers).toHaveLength(3);
    const [t1, t2, t3] = r.tiers;
    expect(t1.tier).toBe(1);
    expect(t1.label).toBe('MURAH');
    expect(t1.itemCount).toBe(3);
    expect(t1.priceMin).toBe(1);
    expect(t1.priceMax).toBe(3);
    expect(t2.label).toBe('MENENGAH');
    expect(t2.priceMin).toBe(4);
    expect(t2.priceMax).toBe(6);
    expect(t3.label).toBe('MAHAL');
    expect(t3.priceMin).toBe(7);
    expect(t3.priceMax).toBe(9);
    // qty 1/item → Σqty 3 per tier; totalQty 9 → 33.3% each
    expect(t1.qtyDev).toBe(3);
    expect(t1.qtySharePct).toBe(33.3);
    // Σnom T1 = 1+2+3 = 6; totalNom = 45 → 13.3%
    expect(t1.nomSharePct).toBe(13.3);
    // weightedPrice = Σnom/Σqty = 6/3 = 2
    expect(t1.weightedPrice).toBe(2);
    expect(t3.weightedPrice).toBe(8);
    // Tier assignment on league rows
    const row1 = r.items.find((i) => i.item === 'T1');
    const row9 = r.items.find((i) => i.item === 'T9');
    expect(row1?.tier).toBe(1);
    expect(row9?.tier).toBe(3);
  });

  it('share nominal tier jujur terhadap ghost (Σ < 100%, sisanya ghost)', () => {
    const r = computePriceAnalysis([
      ...NINE,
      { item: 'GHOST', satuan: null, qtyDev: 0, nomDev: 55, outlets: 1 }, // 55/100 total
    ]);
    const tierNomShareSum = r.tiers.reduce((s, t) => s + t.nomSharePct, 0);
    // Total nominal = 45 (priced) + 55 (ghost) = 100 → tier shares sum
    // to 45%, sisanya 55% = ghost share (nominalnya di luar tier).
    expect(tierNomShareSum).toBeCloseTo(45, 1);
    expect(r.summary.noPriceNominal).toBe(55);
  });

  it('gate: pricedItems < MIN_TIER_ITEMS → tiers kosong, tier row null', () => {
    const r = computePriceAnalysis(NINE.slice(0, 5)); // 5 < 6
    expect(r.tiers).toHaveLength(0);
    expect(r.items.every((i) => i.tier == null)).toBe(true);
  });
});

// ------------------------------------------------------------
// 3. Elastisitas lintas item — klasifikasi
// ------------------------------------------------------------

describe('computePriceAnalysis — elastisitas lintas item', () => {
  it('power law k=2 → SUPERLINEAR (slope 2, r 1, 10 titik)', () => {
    const r = computePriceAnalysis(powerLawItems(2));
    expect(r.elasticity.slope).toBeCloseTo(2, 6);
    expect(r.elasticity.r).toBeCloseTo(1, 6);
    expect(r.elasticity.nPoints).toBe(10);
    expect(r.elasticity.classification).toBe('SUPERLINEAR');
  });

  it('power law k=0,6 → POSITIVE', () => {
    const r = computePriceAnalysis(powerLawItems(0.6));
    expect(r.elasticity.slope).toBeCloseTo(0.6, 6);
    expect(r.elasticity.classification).toBe('POSITIVE');
  });

  it('power law k=0,2 → WEAK (|r| kuat tapi slope hampir datar)', () => {
    const r = computePriceAnalysis(powerLawItems(0.2));
    expect(r.elasticity.slope).toBeCloseTo(0.2, 6);
    expect(r.elasticity.classification).toBe('WEAK');
  });

  it('power law k=−1 → INVERSE (item mahal justru qty dev kecil)', () => {
    const r = computePriceAnalysis(powerLawItems(-1));
    expect(r.elasticity.slope).toBeCloseTo(-1, 6);
    expect(r.elasticity.classification).toBe('INVERSE');
  });

  it('alternating tanpa tren → NO_SIGNAL (|r| < 0,5)', () => {
    // Harga naik geometris; qty bergantian tinggi/rendah — slope ada
    // tapi sebarannya noise. r terukur ±0,17 → bukan bukti.
    const rows: PriceItemInput[] = Array.from({ length: 10 }, (_, i) => {
      const price = Math.pow(10, i + 1);
      const qty = Math.pow(10, i % 2 === 0 ? 4 : 1);
      return pricedItem(`N${i}`, price, qty);
    });
    const r = computePriceAnalysis(rows);
    expect(r.elasticity.r).not.toBeNull();
    expect(Math.abs(r.elasticity.r as number)).toBeLessThan(0.5);
    expect(r.elasticity.classification).toBe('NO_SIGNAL');
  });

  it('INSUFFICIENT: 9 item berdeviasi kuat pun < ELASTICITY_MIN_ITEMS', () => {
    const r = computePriceAnalysis(powerLawItems(2, 9));
    expect(r.elasticity.slope).toBeCloseTo(2, 6); // fit computed…
    expect(r.elasticity.classification).toBe('INSUFFICIENT'); // …but gated
  });

  it('item harga implisit 0 (nom 0) masuk liga+tier tapi keluar dari titik fit', () => {
    const rows = [
      ...powerLawItems(2),
      pricedItem('FREE', 0, 500), // qty dev besar, nominal 0
    ];
    const r = computePriceAnalysis(rows);
    expect(r.summary.pricedItems).toBe(11);
    expect(r.items.some((i) => i.item === 'FREE' && i.price === 0)).toBe(true);
    // ln(0) undefined → fit only sees the 10 power-law points
    expect(r.elasticity.nPoints).toBe(10);
    // FREE has the LOWEST price → MURAH tier (T1)
    const free = r.items.find((i) => i.item === 'FREE');
    expect(free?.tier).toBe(1);
  });
});

describe('classifyPriceElasticity — boundary thresholds', () => {
  it('slope tepat di batas', () => {
    expect(classifyPriceElasticity(10, 1.2, 0.5)).toBe('SUPERLINEAR');
    expect(classifyPriceElasticity(10, 0.4, 0.5)).toBe('POSITIVE');
    expect(classifyPriceElasticity(10, -0.4, 0.6)).toBe('INVERSE');
    expect(classifyPriceElasticity(10, 0.0, 0.9)).toBe('WEAK');
  });
  it('r di bawah ambang → NO_SIGNAL walau slope besar', () => {
    expect(classifyPriceElasticity(10, 5, 0.49)).toBe('NO_SIGNAL');
  });
  it('null fit / item kurang → INSUFFICIENT', () => {
    expect(classifyPriceElasticity(10, null, null)).toBe('INSUFFICIENT');
    expect(classifyPriceElasticity(9, 2, 1)).toBe('INSUFFICIENT');
  });
});

// ------------------------------------------------------------
// 4. Empty input
// ------------------------------------------------------------

describe('computePriceAnalysis — empty input', () => {
  it('rows kosong → summary nol, tiers [], INSUFFICIENT, items []', () => {
    const r = computePriceAnalysis([]);
    expect(r.summary.itemsTotal).toBe(0);
    expect(r.summary.pricedItems).toBe(0);
    expect(r.summary.totalNomDev).toBe(0);
    expect(r.summary.weightedAvgPrice).toBeNull();
    expect(r.tiers).toHaveLength(0);
    expect(r.items).toHaveLength(0);
    expect(r.elasticity.classification).toBe('INSUFFICIENT');
  });
});

// ------------------------------------------------------------
// 5. queryPriceAnalysisItems — mocked DB mapping
// ------------------------------------------------------------

describe('queryPriceAnalysisItems — raw-row mapping', () => {
  beforeEach(() => {
    mockQueryRaw.mockReset();
  });

  it('bigint → number coercion, null-name & zero rows dropped', async () => {
    const { queryPriceAnalysisItems } = await import('@/lib/queries/price-analysis/query');
    mockQueryRaw.mockResolvedValueOnce([
      // bigint aggregates (Prisma raw numeric over PostgreSQL) — BigInt()
      // form because tsconfig target is ES2017 (no bigint literals).
      { name: 'A', satuan: 'KG', q: BigInt(10), n: BigInt(250_000), outlets: BigInt(5) },
      { name: 'B', satuan: null, q: 4, n: 1_000, outlets: 2 },
      // null name (FULL JOIN artifact family) → dropped
      { name: null, satuan: null, q: 1, n: 1, outlets: 1 },
      // zero deviation row → dropped (no price information)
      { name: 'C', satuan: 'LTR', q: 0, n: 0, outlets: 3 },
    ]);
    const rows = await queryPriceAnalysisItems('Juli 2026', 'WEEK 1', {});
    expect(rows).toEqual([
      { item: 'A', satuan: 'KG', qtyDev: 10, nomDev: 250_000, outlets: 5 },
      { item: 'B', satuan: null, qtyDev: 4, nomDev: 1_000, outlets: 2 },
    ]);
  });
});
