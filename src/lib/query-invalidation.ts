// ============================================================
//  query-invalidation — single source of truth for the client-side
//  "all dashboard data" invalidation list.
//  --------------------------------------------------------
//  FIX (H-14 / UIUX-REVIEW T3): this list (BUG-3-b B1 added
//  ['change-analysis']) used to live ONLY
//  inside handleRefresh (useDashboardActions). The six other mutation
//  handlers (FileUploadDialog, DataManagementDialog, DriveImportDialog,
//  FilterBar ingest, SettingsDialog save/reset/migrate, PicManagementDialog)
//  each carried an older 5-6-key subset — every key they missed stayed
//  stale in the browser: keep-alive tabs (forceMount) keep TanStack
//  observers mounted, `refetchOnWindowFocus:false` is set globally, so
//  nothing ever re-asked the server. User-visible consequences:
//    - delete a non-current month → Trend tab still shows the deleted
//      period (item-trend / item-trend-rank / flip-* keys missed);
//    - delete + re-upload a corrected file → Dashboard tab refreshes
//      but Pareto / price-effect / drilldown keep showing
//      pre-correction numbers — two tabs, two truths.
//  The SERVER-side AggregationCache is properly cleared by every
//  mutation route — the browser just never refetched.
//
//  Dialog-local keys (['settings'], ['data-mgmt'], ['dq-issues']) are
//  NOT part of this list — they are invalidated by their owning dialog.
// ============================================================
import type { QueryClient } from '@tanstack/react-query';

const ALL_DATA_QUERY_KEYS: readonly (readonly unknown[])[] = [
  // Core dashboard payload + setup queries
  ['analysis'],
  ['status'],
  ['outlet-items'],
  ['item-history'],
  ['peer-comparison'],
  ['recommendations'],
  // HEATMAP-REMOVE: ['area-item-heatmap'] + ['heatmap-cell-detail'] deleted
  // with the Heatmap tab + both routes.
  // Trend tab
  ['item-trend'],
  ['item-trend-rank'],
  // FIX (BUGHUNT-COMPARE DEEPDIVE-KEY-1 — the 3rd instance of the
  // DOCSYNC-1-B / AUDIT-E E1 class, found auditing b154bb6's fallout):
  // the Trend tab's Item Deep-Dive card (ItemDeepDive.tsx) self-fetches
  // /api/item-trend-deepdive under the ['item-trend-deepdive', itemName,
  // monthLabel, trendOutlet, area, kelompok, pic] key. TanStack v5 prefix
  // matching is ELEMENT-WISE — ['item-trend'] does NOT cover
  // ['item-trend-deepdive'] (different first element) — so after ANY
  // mutation (upload/delete/reset/drive/ingest/settings/PIC/refresh) the
  // keep-alive Trend tab kept serving the pre-mutation deep-dive table
  // for up to its staleTime, exactly like the DOCSYNC-1-B monthly-series
  // cards and the AUDIT-E E1 rate-league card before it.
  ['item-trend-deepdive'],
  ['item-search'],
  ['item-peer-comparison'],
  ['flip-ranking'],
  ['flip-drilldown'],
  // Pareto + shared widgets
  ['pareto'],
  ['drilldown'],
  ['price-effect'],
  ['item-anomali-outlets'],
  // NOTE: no ['resto-bahan-matrix'] — the orphaned route was deleted in H-10.
  // FIX (BUG-3-b B1): CHANGE-1's "lensa Perubahan" (Prioritas Outlet +
  // ChangeItemTable) queries /api/change-analysis and /api/change-analysis/items
  // under the ['change-analysis'] / ['change-analysis','items',...] keys. They
  // were missing here, so EVERY mutation (upload/delete/reset/drive/ingest/
  // settings/PIC/refresh) left the change lens stale for up to its 5-min
  // staleTime — the exact H-14/T3 class fixed for the 18 keys above. TanStack
  // prefix-matching invalidates both keys from this single entry (the server
  // side already lists 'change-analysis' in aggregation-cache/invalidate.ts).
  ['change-analysis'],
  // DOCSYNC-1-B (same H-14/T3 class, found during the post-DEEPRESTO-1 doc
  // sync): DEEPRESTO-1's "Riwayat Multi-Bulan" cards (tab Resto) self-fetch
  // /api/outlet-monthly-series + /api/peer-track-record under the
  // ['outlet-monthly-series', outlet, month, week] /
  // ['peer-track-record', outlet, month, week, kelompok] keys. The SERVER
  // side already listed both prefixes in aggregation-cache/invalidate.ts at
  // DEEPRESTO-1 birth, but these client-side roots were missed — after any
  // mutation the keep-alive Resto tab kept serving pre-mutation monthly
  // series / track-record ranks for up to the 5-min staleTime.
  ['outlet-monthly-series'],
  ['peer-track-record'],
  // DEEP-WASTE-1/2: the Waste tab's network series + Pareto and the Resto
  // tab's Profil Waste card self-fetch /api/waste-series /
  // /api/waste-top-items / /api/waste-peer-zscore under the
  // ['waste-series', month, week, ...] / ['waste-top-items', ...] /
  // ['waste-peer-zscore', outlet, month, week, kelompok] keys. Listed from
  // birth (the DOCSYNC-1-B lesson: a missing client-side root left the
  // DEEPRESTO-1 cards stale for up to the 5-min staleTime after mutations
  // even though the server-side cache was correctly invalidated).
  ['waste-series'],
  ['waste-top-items'],
  // FIX (AUDIT-E E1): the W1 Liga Waste-Rate card (rate-league-card.tsx,
  // the Waste tab's 9th card) self-fetches /api/waste-rate-league under
  // the ['waste-rate-league', month, week, area, kelompok, pic] root —
  // this CLIENT-side root was missing from the list, so after ANY
  // mutation (upload/delete/reset/drive/ingest/settings/PIC/refresh) the
  // keep-alive Waste tab kept serving pre-mutation league/rank/z for the
  // Liga card alone (the other 8 waste cards refreshed; refetchOnWindowFocus
  // is off and TanStack v5 does not auto-refetch a merely-stale active
  // query) — stale beyond the 5-min server TTL until a reload/filter
  // change. The exact H-14/T3 + DOCSYNC-1-B pattern: the SERVER-side
  // aggregation-cache/invalidate.ts has listed 'waste-rate-league' since
  // the W1 wiring — only this client root was the hole.
  ['waste-rate-league'],
  ['waste-peer-zscore'],
  // VERSUS-REC: the export dialog's versus picker recommendations read
  // /api/outlet-sales under ['outlet-sales', month, week]. Same H-14/T3
  // class as the entries above: a re-upload that changes OutletPeriodSales
  // must refresh the recommendation gaps, not keep them for the 5-min
  // staleTime (no server AggregationCache row exists — the CLIENT key is
  // the only cache, so this root is the whole fix).
  ['outlet-sales'],
  // IDENTITAS-RESTO: the Identitas tab self-fetches /api/identitas-resto
  // under the ['identitas-resto', outlet, month, week, area, kelompok,
  // pic] key. Listed from birth (DOCSYNC-1-B lesson): after ANY mutation
  // (upload/delete/reset/drive/ingest/settings/PIC/refresh) the keep-alive
  // Identitas tab must drop its 12-month fingerprint for the 5-min
  // client staleTime — the server side already lists 'identitas-resto'
  // in aggregation-cache/invalidate.ts.
  ['identitas-resto'],
];

/**
 * Invalidate every dashboard data query after ANY mutation that changes
 * server-side data or analysis-affecting settings (upload / delete / reset /
 * ingest / drive import / settings save / direction migration / PIC change).
 * Fire-and-forget by design — mirrors the previous inline calls exactly.
 */
export function invalidateAllData(queryClient: QueryClient): void {
  for (const queryKey of ALL_DATA_QUERY_KEYS) {
    queryClient.invalidateQueries({ queryKey: [...queryKey] });
  }
}
