'use client';

// ============================================================
//  usePriceAnalysis — /api/price-analysis fetcher
//  --------------------------------------------------------
//  Self-fetch hook for the Item tab's "Analisa Harga" section
//  (harga implisit per item + dampak harga terhadap kuantitas).
//
//  useEarlyWarning conventions: fires only when the Item tab
//  content is mounted with a resolved period, client-cached
//  5 min (key forks on every filter), one retry, failures
//  NON-blocking (the section degrades to an inline error line +
//  retry, never an app-level error boundary).
// ============================================================
import { useQuery } from '@tanstack/react-query';
import type {
  PriceAnalysisResult,
  PriceAnalysisSummary,
  PriceTierRow,
  PriceItemRow,
  PriceElasticityFit,
} from '@/lib/queries/price-analysis';

export type PriceAnalysisData = PriceAnalysisResult;

export interface PriceAnalysisParams {
  month: string | null;
  week: string | null;
  area?: string | null;
  kelompok?: string | null;
  item?: string | null;
  pic?: string | null;
}

async function fetchPriceAnalysis(params: PriceAnalysisParams): Promise<PriceAnalysisData> {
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
    const res = await fetch(`/api/price-analysis?${p.toString()}`, {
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
    // Route envelope: { success, month, week, summary, items, tiers,
    // elasticity, cached?, stale? } — the analysis fields ARE the
    // PriceAnalysisResult, so the spread below keeps the typed shape.
    const payload = (await res.json()) as PriceAnalysisData & { success?: boolean };
    return {
      summary: payload.summary,
      items: payload.items,
      tiers: payload.tiers,
      elasticity: payload.elasticity,
    };
  } catch (err: unknown) {
    if (err instanceof Error && err.name === 'AbortError') {
      throw new Error('Server timeout (90s). Query terlalu berat, coba lagi atau persempit filter.');
    }
    throw err;
  } finally {
    clearTimeout(timeoutId);
  }
}

export function usePriceAnalysis(params: PriceAnalysisParams) {
  return useQuery({
    queryKey: ['price-analysis', params],
    queryFn: () => fetchPriceAnalysis(params),
    enabled: Boolean(params.month && params.week),
    staleTime: 5 * 60 * 1000,
    gcTime: 10 * 60 * 1000,
    retry: 1,
    // Failures degrade to the section's inline error line.
    throwOnError: false,
    // Supplementary payload — the main analysis query keeps its
    // own refetch semantics (useOutletSales / useEarlyWarning precedent).
    refetchOnWindowFocus: false,
  });
}

// Re-export the payload types for the card components.
export type { PriceAnalysisSummary, PriceTierRow, PriceItemRow, PriceElasticityFit };
