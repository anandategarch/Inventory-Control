'use client';

// ============================================================
//  useIdentitasRestoBatch — /api/identitas-resto/batch fetcher
//  --------------------------------------------------------
//  Self-fetch hook untuk daftar identitas multi-outlet (tab
//  Identitas mode Multi Resto / Berdasarkan Area). Konvensi
//  useIdentitasResto + dua keputusan spec multi-outlet:
//
//  1. queryKey memuat DAFTAR kode outlet TERURUT + seluruh param
//     filter (bulan/minggu/area/kelompok/pic) — ganti himpunan
//     outlet/periode/filter = key baru = cache entry baru (idem
//     key server: extra.outlets terurut — 'A,B' == 'B,A').
//  2. TANPA placeholderData/keepPreviousData — DELIBERATE (catatan
//     teknis D): ganti seleksi → skeleton, bukan sisa daftar resto
//     lama; race ganti-seleksi cepat tidak pernah menyisakan data
//     silang. AbortController 90s membatalkan fetch yang menggantung.
//  3. Seleksi berasal dari store TAB-LOKAL useIdentitasBatchStore
//     (catatan C) — hook ini menerima nilai, tidak membaca store
//     (testable; komponen pemanggil yang menyusun scope).
// ============================================================

import { useQuery } from '@tanstack/react-query';
import type { IdentitasRestoBatchResult } from '@/lib/queries/identitas-resto/shared';

export type IdentitasRestoBatchData = IdentitasRestoBatchResult;

export interface IdentitasRestoBatchParams {
  outlets: string[];
  month: string | null;
  week: string | null;
  /** Scope populasi jaringan (mode area = area terpilih; mode multi
   *  = area FilterBar global — konsisten semantics route tunggal). */
  area?: string | null;
  kelompok?: string | null;
  pic?: string | null;
}

async function fetchIdentitasRestoBatch(params: IdentitasRestoBatchParams): Promise<IdentitasRestoBatchData> {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 90_000);
  try {
    const p = new URLSearchParams();
    // Terurut + dedup — key server deterministik ('A,B' == 'B,A').
    const codes = [...new Set(params.outlets)].sort((a, b) => a.localeCompare(b));
    if (codes.length > 0) p.set('outlets', codes.join(','));
    if (params.month) p.set('month', params.month);
    if (params.week) p.set('week', params.week);
    if (params.area) p.set('area', params.area);
    if (params.kelompok) p.set('kelompok', params.kelompok);
    if (params.pic) p.set('pic', params.pic);
    const res = await fetch(`/api/identitas-resto/batch?${p.toString()}`, {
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
    const payload = (await res.json()) as { success?: boolean; result?: IdentitasRestoBatchData };
    if (!payload.result) {
      throw new Error('Payload identitas-resto-batch kosong.');
    }
    return payload.result;
  } catch (err: unknown) {
    if (err instanceof Error && err.name === 'AbortError') {
      throw new Error('Server timeout (90s). Query terlalu berat, coba lagi atau kurangi jumlah resto.');
    }
    throw err;
  } finally {
    clearTimeout(timeoutId);
  }
}

export function useIdentitasRestoBatch(params: IdentitasRestoBatchParams) {
  // Key memuat daftar TERURUT — identik untuk input urutan beda
  // (mirror key server extra.outlets).
  const sortedOutlets = [...new Set(params.outlets)].sort((a, b) => a.localeCompare(b));
  return useQuery({
    queryKey: [
      'identitas-resto-batch',
      sortedOutlets,
      params.month,
      params.week,
      params.area ?? null,
      params.kelompok ?? null,
      params.pic ?? null,
    ],
    queryFn: () => fetchIdentitasRestoBatch(params),
    enabled: Boolean(params.outlets.length > 0 && params.month && params.week),
    staleTime: 5 * 60 * 1000,
    gcTime: 10 * 60 * 1000,
    retry: 1,
    // Section-level degradation: error → kartu inline + Coba Lagi.
    throwOnError: false,
    refetchOnWindowFocus: false,
    // NO keepPreviousData — lihat header (2): ganti seleksi =
    // skeleton, bukan daftar resto lama (catatan teknis D).
  });
}
