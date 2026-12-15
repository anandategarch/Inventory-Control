'use client';

// ============================================================
//  useIdentitasItemCompare — /api/identitas-resto/compare fetcher
//  --------------------------------------------------------
//  Konvensi idem useIdentitasRestoBatch:
//    1. queryKey memuat daftar nama item TERURUT + daftar kode
//       outlet TERURUT + seluruh param filter — ganti himpunan
//       item/outlet/periode/filter = key baru (mirror key server
//       extra.items/extra.outlets; 'A|B' == 'B|A').
//    2. TANPA placeholderData/keepPreviousData — DELIBERATE (catatan
//       teknis D): ganti seleksi → skeleton, bukan sisa grid lama.
//       AbortController 90s.
//    3. Seleksi berasal dari store TAB-LOKAL useIdentitasCompareStore
//       (catatan C) — hook menerima nilai, tidak membaca store.
// ============================================================

import { useQuery } from '@tanstack/react-query';
import type { IdentitasItemCompareResult } from '@/lib/queries/identitas-resto/shared';

export type IdentitasItemCompareData = IdentitasItemCompareResult;

export interface IdentitasItemCompareParams {
  items: string[];
  outlets: string[];
  month: string | null;
  week: string | null;
  area?: string | null;
  kelompok?: string | null;
  pic?: string | null;
}

async function fetchIdentitasItemCompare(params: IdentitasItemCompareParams): Promise<IdentitasItemCompareData> {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 90_000);
  try {
    const p = new URLSearchParams();
    // Terurut + dedup — key server deterministik.
    const items = [...new Set(params.items)].sort((a, b) => a.localeCompare(b));
    const codes = [...new Set(params.outlets)].sort((a, b) => a.localeCompare(b));
    if (items.length > 0) p.set('items', items.join('|'));
    if (codes.length > 0) p.set('outlets', codes.join(','));
    if (params.month) p.set('month', params.month);
    if (params.week) p.set('week', params.week);
    if (params.area) p.set('area', params.area);
    if (params.kelompok) p.set('kelompok', params.kelompok);
    if (params.pic) p.set('pic', params.pic);
    const res = await fetch(`/api/identitas-resto/compare?${p.toString()}`, {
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
    const payload = (await res.json()) as { success?: boolean; result?: IdentitasItemCompareData };
    if (!payload.result) {
      throw new Error('Payload identitas-resto-compare kosong.');
    }
    return payload.result;
  } catch (err: unknown) {
    if (err instanceof Error && err.name === 'AbortError') {
      throw new Error('Server timeout (90s). Query terlalu berat, coba lagi atau kurangi jumlah item/resto.');
    }
    throw err;
  } finally {
    clearTimeout(timeoutId);
  }
}

export function useIdentitasItemCompare(params: IdentitasItemCompareParams) {
  // Key memuat kedua daftar TERURUT — identik untuk input urutan beda
  // (mirror key server extra.items/extra.outlets).
  const sortedItems = [...new Set(params.items)].sort((a, b) => a.localeCompare(b));
  const sortedOutlets = [...new Set(params.outlets)].sort((a, b) => a.localeCompare(b));
  return useQuery({
    queryKey: [
      'identitas-resto-compare',
      sortedItems,
      sortedOutlets,
      params.month,
      params.week,
      params.area ?? null,
      params.kelompok ?? null,
      params.pic ?? null,
    ],
    queryFn: () => fetchIdentitasItemCompare(params),
    enabled: Boolean(params.items.length > 0 && params.outlets.length > 0 && params.month && params.week),
    staleTime: 5 * 60 * 1000,
    gcTime: 10 * 60 * 1000,
    retry: 1,
    // Section-level degradation: error → kartu inline + Coba Lagi.
    throwOnError: false,
    refetchOnWindowFocus: false,
    // NO keepPreviousData — idem batch hook (catatan D).
  });
}
