// ============================================================
//  Price Analysis — Analisa Harga Implisit × Dampak Kuantitas
//  (shared constants + types)
//  --------------------------------------------------------
//  User request (10 Des 2026): "Buat kan analisa khusus untuk
//  harga, jadi harga per item kan beda beda dan impact nya
//  berapa sih terhadap kuantitas. Harga di dapat dari nominal
//  deviasi di bagi kuantiti deviasi."
//
//  The DEFINITION the user gave IS the implied price the
//  price-effect family already uses per item (price-effect.ts
//  header: "P = N / Q — implied national avg price"), but the
//  existing card only consumes it as an intermediate for the
//  Bennet Δ-decomposition vs a COMPARE period. This module is
//  the missing complementary lens — the CROSS-ITEM landscape
//  in the CURRENT period:
//
//    harga implisit  P(item) = Σ|nominalDeviasi| / Σ|qtyDeviasi|
//    dampak ke qty   elastisitas lintas-item: regresi (ln P →
//                    ln Σ|qtyDeviasi|) — "per 1% harga implisit
//                    lebih tinggi, kuantitas deviasi bergerak β%"
//    liga harga      item mana yang deviasinya paling mahal per
//                    unit (tiap unit hilang = Rp terbesar)
//    tier harga      sepertiga item termurah / menengah / mahal
//                    (jumlah item setara) → share kuantitas vs
//                    share nominal per tier = bentuk paling konkret
//                    dari jawaban "impact-nya berapa".
//
//  Pure-compute split mirrors early-warning/: SQL aggregation in
//  query.ts, math in compute.ts (no DB — unit-testable), types +
//  thresholds here. Elastisitas memakai fitLogLog yang SAMA dari
//  early-warning/elasticity (satu implementasi OLS-ln, bukan
//  duplikat) — slope-nya di situ vs penjualan, di sini vs harga
//  implisit lintas item.
// ============================================================

// ------------------------------------------------------------
// Thresholds
// ------------------------------------------------------------

/** Priced items below this → tercile tiers are meaningless
 *  (floor(n/3) would be 0-1 items per tier). */
export const MIN_TIER_ITEMS = 6;

/** Cross-item elasticity is a STATISTIC over items — below this
 *  count the slope says nothing about "harga per item beda-beda". */
export const ELASTICITY_MIN_ITEMS = 10;

/** |r| below this on the ln-P/ln-Q fit → NO_SIGNAL: a slope on
 *  scattered points is not evidence (same guard as EW-3). */
export const ELASTICITY_MIN_R = 0.5;

/** β ≥ 1.2 → SUPERLINEAR: tiap 1% harga implisit lebih tinggi
 *  datang dengan ≥1,2% kuantitas deviasi (di atas proporsional). */
export const ELASTICITY_SUPERLINEAR_SLOPE = 1.2;

/** β ≥ 0.4 (dengan |r| ≥ 0,5) → POSITIVE: dampak harga ke
 *  kuantitas teramati tapi di bawah proporsional. */
export const ELASTICITY_POSITIVE_MIN_SLOPE = 0.4;

/** β ≤ −0.4 → INVERSE: item mahal justru lebih terkontrol —
 *  deviasi volume menumpuk di item murah. */
export const ELASTICITY_INVERSE_MAX_SLOPE = -0.4;

/** League rows returned (sorted harga implisit desc). The real
 *  per-period item count is ~154 (price-effect precedent), well
 *  under this cap — the cap only bounds a pathological upload. */
export const ITEMS_CAP = 500;

// ------------------------------------------------------------
// Types
// ------------------------------------------------------------

/** One per-item aggregate row produced by query.ts (current
 *  month+week scope, dashboard filters applied). */
export interface PriceItemInput {
  item: string;
  satuan: string | null;
  /** Σ|qtyDeviasi| — 0 = harga implisit tidak teramati. */
  qtyDev: number;
  /** Σ|nominalDeviasi|. */
  nomDev: number;
  /** Distinct outlets contributing deviation rows. */
  outlets: number;
}

/** League row (per item, current period). */
export interface PriceItemRow {
  item: string;
  satuan: string | null;
  qtyDev: number;
  nomDev: number;
  /** Harga implisit = nomDev / qtyDev — null when qtyDev = 0
   *  (deviasi nominal tanpa deviasi kuantitas: harga tak
   *  teramati, dihitung terpisah sebagai ghost). */
  price: number | null;
  outlets: number;
  /** Share of the period's TOTAL Σ|qtyDeviasi| (0-100). */
  qtySharePct: number;
  /** Share of the period's TOTAL Σ|nominalDeviasi| (0-100) —
   *  denominator INCLUDES ghost items' nominal. */
  nomSharePct: number;
  /** Harga tercile (1=MURAH, 2=MENENGAH, 3=MAHAL) — null when
   *  tiers weren't computed or the item has no price. */
  tier: 1 | 2 | 3 | null;
}

/** Tercile aggregate — "sepertiga item termurah/menengah/mahal"
 *  (equal COUNT per tier, bukan batas harga tetap). */
export interface PriceTierRow {
  tier: 1 | 2 | 3;
  label: 'MURAH' | 'MENENGAH' | 'MAHAL';
  itemCount: number;
  /** Harga implisit range inside the tier. */
  priceMin: number;
  priceMax: number;
  /** Tier's Σ|qtyDeviasi| + share of the period total. */
  qtyDev: number;
  qtySharePct: number;
  /** Tier's Σ|nominalDeviasi| + share of the period total
   *  (denominator includes ghost nominal — the three nom shares
   *  sum to ≤100%, sisanya = item tanpa harga teramati). */
  nomDev: number;
  nomSharePct: number;
  /** Rata-rata Σ|qtyDeviasi| per item dalam tier. */
  avgQtyPerItem: number;
  /** Harga implisit tertimbang tier = Σnom ÷ Σqty (konsisten
   *  dengan definisi harga implisit, bukan mean of prices). */
  weightedPrice: number;
}

export type PriceElasticityClass =
  | 'SUPERLINEAR'
  | 'POSITIVE'
  | 'WEAK'
  | 'INVERSE'
  | 'NO_SIGNAL'
  | 'INSUFFICIENT';

/** Lintas-item (ln harga implisit → ln Σ|qtyDeviasi|) fit. */
export interface PriceElasticityFit {
  /** OLS slope — %Δ kuantitas deviasi per %Δ harga implisit;
   *  null when <2 usable points. */
  slope: number | null;
  /** Pearson r over the ln points. */
  r: number | null;
  /** Items used by the fit (price > 0 AND qtyDev > 0). */
  nPoints: number;
  classification: PriceElasticityClass;
}

export interface PriceAnalysisSummary {
  /** Item rows with ANY deviation (qtyDev > 0 || nomDev > 0). */
  itemsTotal: number;
  /** Items with qtyDev > 0 (harga implisit teramati). */
  pricedItems: number;
  /** Ghost items: qtyDev = 0 but nomDev > 0 — deviation nominal
   *  without deviation qty (dua kolom Excel independen), harga
   *  implisit tidak bisa dihitung. */
  noPriceItems: number;
  noPriceNominal: number;
  totalQtyDev: number;
  /** Includes ghost nominal. */
  totalNomDev: number;
  /** ΣnomDev(priced) ÷ ΣqtyDev(priced) — null when ΣqtyDev = 0. */
  weightedAvgPrice: number | null;
}

export interface PriceAnalysisResult {
  summary: PriceAnalysisSummary;
  /** Sorted harga implisit desc (null-price ghosts excluded),
   *  capped at ITEMS_CAP. */
  items: PriceItemRow[];
  /** 3 tercile rows — [] when pricedItems < MIN_TIER_ITEMS. */
  tiers: PriceTierRow[];
  elasticity: PriceElasticityFit;
}
