// ============================================================
//  Price Analysis — pure compute (no DB — unit-testable)
//  --------------------------------------------------------
//  computePriceAnalysis turns per-item aggregates (PriceItemInput,
//  see query.ts) into the full result:
//
//    1. harga implisit per item        P = nomDev / qtyDev
//    2. liga harga (sorted P desc)     + share kuantitas/nominal
//    3. tier tercile (MURAH/MENENGAH/  equal-COUNT sepertiga by
//       MAHAL)                          harga, + share per tier
//    4. elastisitas lintas item         fitLogLog(P → qtyDev)
//                                       → klasifikasi dampak
//                                       harga terhadap kuantitas
//
//  Semua pembagian dijaga: qtyDev = 0 → price null (ghost item,
//  dihitung di summary, di luar tier/elastisitas); share denominators
//  0 → 0. Ghost nominal tetap masuk totalNomDev supaya share nominal
//  tier jujur (Σ nom share tier ≤ 100%, sisanya = ghost).
// ============================================================
import { fitLogLog } from '@/lib/queries/early-warning/elasticity';
import {
  ITEMS_CAP,
  MIN_TIER_ITEMS,
  ELASTICITY_MIN_ITEMS,
  ELASTICITY_MIN_R,
  ELASTICITY_SUPERLINEAR_SLOPE,
  ELASTICITY_POSITIVE_MIN_SLOPE,
  ELASTICITY_INVERSE_MAX_SLOPE,
  type PriceItemInput,
  type PriceItemRow,
  type PriceTierRow,
  type PriceElasticityClass,
  type PriceElasticityFit,
  type PriceAnalysisSummary,
  type PriceAnalysisResult,
} from './shared';

const TIER_LABEL: Record<1 | 2 | 3, PriceTierRow['label']> = {
  1: 'MURAH',
  2: 'MENENGAH',
  3: 'MAHAL',
};

function pct(part: number, total: number): number {
  return total > 0 ? Number(((part / total) * 100).toFixed(1)) : 0;
}

/**
 * Classify the cross-item fit per the documented thresholds.
 * Order matters: sample-size gate FIRST (a slope over <10 items
 * is not a statistic), then noise gate (|r|), then slope buckets.
 */
export function classifyPriceElasticity(
  pricedItems: number,
  slope: number | null,
  r: number | null,
): PriceElasticityClass {
  if (pricedItems < ELASTICITY_MIN_ITEMS || slope == null || r == null) {
    return 'INSUFFICIENT';
  }
  if (Math.abs(r) < ELASTICITY_MIN_R) return 'NO_SIGNAL';
  if (slope >= ELASTICITY_SUPERLINEAR_SLOPE) return 'SUPERLINEAR';
  if (slope >= ELASTICITY_POSITIVE_MIN_SLOPE) return 'POSITIVE';
  if (slope > ELASTICITY_INVERSE_MAX_SLOPE) return 'WEAK';
  return 'INVERSE';
}

/**
 * A priced league row pre-tier-assignment — the input type of
 * buildPriceTiers (price is always observable, tier not yet set).
 */
export type PricedTierInput = Omit<PriceItemRow, 'tier' | 'price'> & {
  price: number;
  tier: null;
};

/**
 * Equal-count terciles over the price-sorted priced items:
 * T1 MURAH = sepertiga harga termurah, T3 MAHAL = sepertiga
 * termahal. itemCount per tier boleh beda ±1 (floor pembagian);
 * label-nya tentang PERINGKAT harga, bukan batas Rp tetap —
 * tier dibangun ulang tiap periode.
 */
export function buildPriceTiers(
  priced: PricedTierInput[],
): { tiers: PriceTierRow[]; tierOf: Map<string, 1 | 2 | 3> } {
  const tiers: PriceTierRow[] = [];
  const tierOf = new Map<string, 1 | 2 | 3>();
  if (priced.length < MIN_TIER_ITEMS) return { tiers, tierOf };

  const sorted = [...priced].sort((a, b) => a.price - b.price);
  const n = sorted.length;
  const t1Count = Math.floor(n / 3);
  const t2Count = Math.floor((n - t1Count) / 2);
  const groups: Array<{ tier: 1 | 2 | 3; rows: PricedTierInput[] }> = [
    { tier: 1, rows: sorted.slice(0, t1Count) },
    { tier: 2, rows: sorted.slice(t1Count, t1Count + t2Count) },
    { tier: 3, rows: sorted.slice(t1Count + t2Count) },
  ];
  for (const g of groups) {
    if (g.rows.length === 0) continue;
    for (const row of g.rows) tierOf.set(row.item, g.tier);
    const qtyDev = g.rows.reduce((s, r) => s + r.qtyDev, 0);
    const nomDev = g.rows.reduce((s, r) => s + r.nomDev, 0);
    tiers.push({
      tier: g.tier,
      label: TIER_LABEL[g.tier],
      itemCount: g.rows.length,
      priceMin: g.rows[0].price,
      priceMax: g.rows[g.rows.length - 1].price,
      qtyDev,
      // Shares are computed by the caller (needs the PERIOD totals,
      // which include items outside this tier set — ghosts).
      qtySharePct: 0,
      nomDev,
      nomSharePct: 0,
      avgQtyPerItem: qtyDev / g.rows.length,
      weightedPrice: qtyDev > 0 ? nomDev / qtyDev : 0,
    });
  }
  return { tiers, tierOf };
}

/**
 * The whole analysis — pure over query.ts's aggregate rows.
 * Re-exported through index.ts; unit-tested in
 * tests/queries/price-analysis.test.ts.
 */
export function computePriceAnalysis(rows: PriceItemInput[]): PriceAnalysisResult {
  // Meaningful rows only: an item with qtyDev = 0 AND nomDev = 0 has
  // no deviation in this period (GROUP BY emits it with zero sums).
  const meaningful = rows.filter((r) => r.item && (r.qtyDev > 0 || r.nomDev > 0));
  const totalQtyDev = meaningful.reduce((s, r) => s + r.qtyDev, 0);
  const totalNomDev = meaningful.reduce((s, r) => s + r.nomDev, 0);

  // Split: priced (qtyDev > 0 → harga implisit teramati) vs ghost
  // (qtyDev = 0, nomDev > 0 → harga tak teramati, nominal tetap
  // dihitung supaya share nominal jujur).
  const pricedRows: Array<Omit<PriceItemRow, 'tier' | 'price'> & { price: number }> = [];
  let noPriceItems = 0;
  let noPriceNominal = 0;
  const ghosts: PriceItemRow[] = [];
  for (const r of meaningful) {
    if (r.qtyDev > 0) {
      pricedRows.push({
        item: r.item,
        satuan: r.satuan,
        qtyDev: r.qtyDev,
        nomDev: r.nomDev,
        price: r.nomDev / r.qtyDev,
        outlets: r.outlets,
        qtySharePct: pct(r.qtyDev, totalQtyDev),
        nomSharePct: pct(r.nomDev, totalNomDev),
      });
    } else {
      noPriceItems++;
      noPriceNominal += r.nomDev;
      ghosts.push({
        item: r.item,
        satuan: r.satuan,
        qtyDev: r.qtyDev,
        nomDev: r.nomDev,
        price: null,
        outlets: r.outlets,
        qtySharePct: 0, // qtyDev = 0 → zero share by construction
        nomSharePct: pct(r.nomDev, totalNomDev),
        tier: null,
      });
    }
  }

  // Tiers over the priced items (shares vs period totals incl. ghosts).
  const { tiers, tierOf } = buildPriceTiers(
    pricedRows.map((r) => ({ ...r, tier: null })),
  );
  for (const t of tiers) {
    t.qtySharePct = pct(t.qtyDev, totalQtyDev);
    t.nomSharePct = pct(t.nomDev, totalNomDev);
  }

  // League: harga implisit desc, priced items only, capped.
  const items: PriceItemRow[] = [
    ...pricedRows
      .map((r) => ({ ...r, tier: tierOf.get(r.item) ?? null }))
      .sort((a, b) => (b.price ?? 0) - (a.price ?? 0))
      .slice(0, ITEMS_CAP),
    ...ghosts,
  ];

  // Elastisitas lintas item: (ln harga implisit, ln Σ|qtyDeviasi|).
  // fitLogLog (early-warning/elasticity) memfilter x>0 && y>0 —
  // item dengan harga implisit 0 (nomDev 0) otomatis keluar dari
  // fit tapi tetap ada di liga/tier.
  const points = pricedRows
    .filter((r) => r.price > 0 && r.qtyDev > 0)
    .map((r) => ({ x: r.price, y: r.qtyDev }));
  const fit = fitLogLog(points);
  const classification = classifyPriceElasticity(
    pricedRows.length,
    fit ? fit.slope : null,
    fit ? fit.r : null,
  );
  const elasticity: PriceElasticityFit = {
    slope: fit ? fit.slope : null,
    r: fit ? fit.r : null,
    nPoints: points.length,
    classification,
  };

  const pricedNom = pricedRows.reduce((s, r) => s + r.nomDev, 0);
  const pricedQty = pricedRows.reduce((s, r) => s + r.qtyDev, 0);
  const summary: PriceAnalysisSummary = {
    itemsTotal: meaningful.length,
    pricedItems: pricedRows.length,
    noPriceItems,
    noPriceNominal,
    totalQtyDev,
    totalNomDev,
    weightedAvgPrice: pricedQty > 0 ? pricedNom / pricedQty : null,
  };

  return { summary, items, tiers, elasticity };
}
