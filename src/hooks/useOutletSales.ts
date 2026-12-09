'use client';

// ============================================================
//  useOutletSales — per-outlet sales (MODE) for ONE period
//  --------------------------------------------------------
//  VERSUS-REC (user request: "pada export laporan pdf mode versus
//  bisa gak waktu mau pilih resto pembandingnya muncul rekomendasi
//  resto pembandingnya dengan penjualan terdekat atau gap penjualan
//  terkecil tapi ini khusus untuk Area BAKSO. Misal aku pilih resto
//  MLGPAR kemdian waktu mau pilih resto pembanding muncul rekomendasi
//  untuk pilih resto BAKSO sebanding penjualan nya, aku bisa pakai
//  rekomendasi itu ataupun aku enggak pakai rekomendasi itu dan pilih
//  resto lain sendiri") — the versus comparator picker ranks candidate
//  restos by |sales gap| vs the focus outlet. Sales come from
//  OutletPeriodSales (MODE(nominalSales) per outlet × month × week —
//  the same numbers every band-family query uses), served by the
//  tiny /api/outlet-sales?month=&week= route.
//
//  Deliberately light: the query fires ONLY when the export dialog is
//  open in versus mode with a focus outlet (see ExportDialog's
//  `enabled`), is client-cached 5 min (period switch forks the key),
//  and failures are NON-blocking — the picker degrades to the plain
//  searchable list (a recommendation is an enhancement, never a gate).
// ============================================================
import { useQuery } from '@tanstack/react-query';

export interface OutletSalesRow {
  outletCode: string;
  outletName: string;
  area: string;
  /** MODE(nominalSales) for this outlet × period (0 when absent). */
  sales: number;
}

export interface OutletSalesResponse {
  success: boolean;
  month: string;
  week: string;
  outlets: OutletSalesRow[];
}

async function fetchOutletSales(month: string, week: string): Promise<OutletSalesResponse> {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 30_000);
  try {
    const params = new URLSearchParams({ month, week });
    const res = await fetch(`/api/outlet-sales?${params.toString()}`, {
      signal: controller.signal,
    });
    const contentType = res.headers.get('content-type') || '';
    if (!contentType.includes('application/json')) {
      throw new Error(`Server error (HTTP ${res.status})`);
    }
    if (!res.ok) {
      const e = (await res.json().catch(() => ({}))) as { error?: string; message?: string };
      throw new Error(e.error || e.message || `HTTP ${res.status}`);
    }
    return res.json();
  } catch (err: unknown) {
    if (err instanceof Error && err.name === 'AbortError') {
      throw new Error('Timeout memuat data penjualan outlet.');
    }
    throw err;
  } finally {
    clearTimeout(timeoutId);
  }
}

/**
 * Per-outlet sales for the given period. `enabled` gates the fetch —
 * ExportDialog only pays for it while the versus picker is actually
 * on screen. staleTime 5 min matches the app's cache-family cadence;
 * the key embeds (month, week) so a period change refetches.
 */
export function useOutletSales(
  month: string | null,
  week: string | null,
  enabled: boolean,
) {
  return useQuery({
    queryKey: ['outlet-sales', month ?? '', week ?? ''],
    queryFn: () => fetchOutletSales(month as string, week as string),
    enabled: enabled && Boolean(month) && Boolean(week),
    staleTime: 5 * 60 * 1000,
    retry: 1,
    // A failed recommendation fetch must never surface as an app error —
    // the picker treats `error` as "rekomendasi tidak tersedia".
    throwOnError: false,
    // VERSUS-REC: silence TanStack's default refetch-on-window-focus for
    // this supplementary payload (the dialog is short-lived; the main
    // analysis query keeps its own semantics).
    refetchOnWindowFocus: false,
  });
}
