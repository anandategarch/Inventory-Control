// ============================================================
//  Price Analysis — orchestrator + barrel
//  --------------------------------------------------------
//  queryPriceAnalysis: ONE SQL aggregation (query.ts) → pure
//  compute (compute.ts). The split mirrors early-warning/:
//  SQL stays thin, all math is DB-free and unit-testable.
//
//  Consumed by /api/price-analysis (route caches the result 5
//  min via withCacheAndDedup; the route row IS registered in
//  invalidateAnalysisCache — see aggregation-cache/invalidate.ts).
//
//  ⚠️ CLIENT COMPONENTS: this barrel is SERVER-ONLY for VALUE
//  imports — compute.ts chains into early-warning/elasticity →
//  shared → peer-band-scan → query-cache → swr → background-
//  scheduler (`after`), which 500s the page when pulled into the
//  client graph. Cards must `import type` from here and take
//  constants from './shared' (zero-import module) — see
//  PriceImpactCard (BUNDLE-SAFE PRICE-1).
// ============================================================
import type { SqlFilterOpts } from '../shared';
import { computePriceAnalysis } from './compute';
import { queryPriceAnalysisItems } from './query';

export {
  // thresholds
  MIN_TIER_ITEMS,
  ELASTICITY_MIN_ITEMS,
  ELASTICITY_MIN_R,
  ELASTICITY_SUPERLINEAR_SLOPE,
  ELASTICITY_POSITIVE_MIN_SLOPE,
  ELASTICITY_INVERSE_MAX_SLOPE,
  ITEMS_CAP,
} from './shared';
export { computePriceAnalysis, classifyPriceElasticity, buildPriceTiers } from './compute';
export { queryPriceAnalysisItems } from './query';
export type {
  PriceItemInput,
  PriceItemRow,
  PriceTierRow,
  PriceElasticityClass,
  PriceElasticityFit,
  PriceAnalysisSummary,
  PriceAnalysisResult,
} from './shared';
export type { PriceAnalysisRawRow } from './query';

export async function queryPriceAnalysis(opts: {
  month: string;
  week: string;
  filters: SqlFilterOpts;
}) {
  const { month, week, filters } = opts;
  const rows = await queryPriceAnalysisItems(month, week, filters);
  return computePriceAnalysis(rows);
}
