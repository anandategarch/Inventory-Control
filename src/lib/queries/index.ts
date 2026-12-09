// ============================================================
//  Barrel export — re-export everything from the domain modules.
//  Allows `import { queryTrendAgg, buildSqlFilters, ... } from '@/lib/queries'`
//  to keep working after the split.
// ============================================================
export * from './shared';
export * from './dashboard';
export * from './items/top-items';
export * from './items/global-search';
// EXPORT-PDF: per-(month × item) ABS nominal matrix for the export
// report's Trend Item section (same-week-across-months convention).
export * from './items/item-trend-matrix';
// H-11 (#4a): './outlets/top-outlets' REMOVED — queryTopOutlets +
// queryTopOutletsBySales were deleted with the Dashboard's TopOutlets card
// (duplicate of the Pareto tab's byOutlet quadrant card) and the never-rendered
// topOutletsBySales payload section.
export * from './outlets/peer-comparison';
// MERGE-1-a (audit A1): item-level peer comparison pipeline moved out of
// /api/peer-comparison/items/route.ts (SQL colocation convention).
export * from './outlets/peer-comparison-items';
// PEERTOP-1: "top item di tiap peer" — per-outlet top-N items + cross-peer
// union (shared vs local problems, blind spots) for the Peer tab + PDF 8.3/8.4.
export * from './outlets/peer-top-items';
// CUSTOM-COMPARE: per-item breakdown of ONE focus outlet vs a USER-PICKED
// comparator set (PDF export section 13.3 — /api/export-report).
export * from './outlets/custom-compare-items';
export * from './outlets/resto-recommendations';
// ANA-1-D: outlet recurrence/persistence history (additive `history` field
// for /api/recommendations — no interaction with the existing queries).
export * from './outlets/outlet-recurrence';
// DEEP-RESTO-1: multi-month same-week series + dynamic peer-band rank
// track-record for ONE outlet (Resto tab "Riwayat Multi-Bulan" section —
// /api/outlet-monthly-series + /api/peer-track-record).
export * from './outlets/outlet-monthly-series';
// DEEP-WASTE-1/2: multi-month same-week waste network view (per-outlet
// monthly aggregates + the 4 network detectors) + per-outlet waste/sales
// z-score vs its dynamic ±10% sales band (Waste tab + Resto tab
// "Profil Waste" card — /api/waste-series + /api/waste-peer-zscore).
export * from './waste/waste-series';
// DEEP-WASTE-1: item Pareto by ΣABS nominalWaste over the same window +
// sistematik columns + per-outlet breakdown (/api/waste-top-items).
export * from './waste/waste-top-items';
export * from './areas';
export * from './historical';
// SQL-OPTIMIZE: pushed computeOutletHealthRanking + computeVarianceAnalysis +
// computeGrowthDrivers + computeHistoricalAnalysis to SQL — eliminates 35K
// record load to RAM. See health-ranking.ts + growth-drivers.ts.
// (growth-drivers.ts not re-exported here to avoid GrowthDriverMetric name
// collision with src/app/api/analysis/services/growth-drivers.ts — callers
// import directly from '@/lib/queries/growth-drivers' instead.)
export * from './health-ranking';
// EW-1..EW-4 (9 Des 2026): Peringatan Dini — Movers/Delta Ranking,
// Twin Resto, Elastisitas Deviasi vs Penjualan, Momentum Deviasi
// (/api/early-warning). Pure compute over the shared q-peer-band-scan
// + two bounded SQL scans.
export * from './early-warning';
// HEATMAP-REMOVE: './heatmap' (queryAreaItemHeatmap + queryHeatmapCellDetail)
// was deleted together with the Heatmap tab + both /api/area-item-heatmap routes.
