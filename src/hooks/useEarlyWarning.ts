'use client';

// ============================================================
//  useEarlyWarning — /api/early-warning (EW-1..EW-4) fetcher
//  --------------------------------------------------------
//  Self-fetch hook for the Area tab's "Peringatan Dini" section:
//    EW-1 Movers/Delta Ranking · EW-2 Twin Resto · EW-3
//    Elastisitas Deviasi · EW-4 Momentum Deviasi.
//
//  Deliberately light (useOutletSales conventions): fires only
//  when the Area tab content is mounted with a resolved period,
//  client-cached 5 min (key forks on every filter), one retry,
//  failures NON-blocking (the section degrades to an inline
//  error line + retry, never an app-level error boundary).
// ============================================================
import { useQuery } from '@tanstack/react-query';
import type {
  EarlyWarningResult,
  MoversResult,
  TwinsResult,
  OutletElasticityResult,
  ItemElasticityResult,
  MomentumResult,
  MonthAxisPoint,
} from '@/lib/queries/early-warning';

export type EarlyWarningData = EarlyWarningResult;

export interface EarlyWarningParams {
  month: string | null;
  week: string | null;
  area?: string | null;
  kelompok?: string | null;
  item?: string | null;
  pic?: string | null;
}

async function fetchEarlyWarning(params: EarlyWarningParams): Promise<EarlyWarningData> {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 90_000);
  try {
    const p = new URLSearchParams();
    if (params.month) p.set('month', params.month);
    if (params.week) p.set('week', params.week);
    if (params.area) p.set('area', params.area);
    if (params.kelompok) p.set('kelompok', params.kelompok);
    if (params.item) p.set('item', params.item);
    if (params.pic) p.set('pic', params.pic);
    const res = await fetch(`/api/early-warning?${p.toString()}`, {
      signal: controller.signal,
    });
    const contentType = res.headers.get('content-type') || '';
    if (!contentType.includes('application/json')) {
      throw new Error(`Server error (HTTP ${res.status}). Coba refresh halaman.`);
    }
    if (!res.ok) {
      const e = (await res.json().catch(() => ({}))) as { error?: string; message?: string };
      throw new Error(e.error || e.message || `HTTP ${res.status}`);
    }
    return (await res.json()) as EarlyWarningData;
  } catch (err: unknown) {
    if (err instanceof Error && err.name === 'AbortError') {
      throw new Error('Server timeout (90s). Query terlalu berat, coba lagi atau persempit filter.');
    }
    throw err;
  } finally {
    clearTimeout(timeoutId);
  }
}

export function useEarlyWarning(params: EarlyWarningParams) {
  return useQuery({
    queryKey: ['early-warning', params],
    queryFn: () => fetchEarlyWarning(params),
    enabled: Boolean(params.month && params.week),
    staleTime: 5 * 60 * 1000,
    gcTime: 10 * 60 * 1000,
    retry: 1,
    // Failures degrade to the section's inline error line.
    throwOnError: false,
    // Same rationale as useOutletSales: supplementary payload — the
    // main analysis query keeps its own refetch semantics.
    refetchOnWindowFocus: false,
  });
}

// Re-export the payload types for the card components.
export type {
  MoversResult,
  TwinsResult,
  OutletElasticityResult,
  ItemElasticityResult,
  MomentumResult,
  MonthAxisPoint,
};
