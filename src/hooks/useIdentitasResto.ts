'use client';

// ============================================================
//  useIdentitasResto — /api/identitas-resto fetcher
//  --------------------------------------------------------
//  Self-fetch hook untuk tab Identitas (Outlet Fingerprint).
//  usePriceAnalysis/useEarlyWarning conventions + dua keputusan
//  khusus spec Identitas:
//
//  1. queryKey memuat SEMUA param filter (outlet/bulan/minggu/
//     area/kelompok/pic) — ganti filter = key baru = cache entry
//     baru; cache key server (buildCacheKey) memuat hal yang sama
//     + extra.w jendela (WINDOW-SYNC-1). Tidak ada permintaan
//     "sudah usang" yang bisa menimpa hasil baru.
//  2. TANPA placeholderData/keepPreviousData — DELIBERATE: saat
//     ganti outlet, layar kembali ke skeleton. Menampilkan
//     sidik jari outlet LAMA sementara outlet BARU dimuat adalah
//     persis "sisa data resto lama" yang dilarang spec — race
//     ganti-filter cepat tidak pernah menyisakan data silang.
//     AbortController 90s membatalkan fetch yang menggantung.
// ============================================================
import { useQuery } from '@tanstack/react-query';
import type { IdentitasRestoResult } from '@/lib/queries/identitas-resto/shared';

export type IdentitasRestoData = IdentitasRestoResult;

export interface IdentitasRestoParams {
  outlet: string | null;
  month: string | null;
  week: string | null;
  area?: string | null;
  kelompok?: string | null;
  pic?: string | null;
}

async function fetchIdentitasResto(params: IdentitasRestoParams): Promise<IdentitasRestoData> {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 90_000);
  try {
    const p = new URLSearchParams();
    if (params.outlet) p.set('outlet', params.outlet);
    if (params.month) p.set('month', params.month);
    if (params.week) p.set('week', params.week);
    if (params.area) p.set('area', params.area);
    if (params.kelompok) p.set('kelompok', params.kelompok);
    if (params.pic) p.set('pic', params.pic);
    const res = await fetch(`/api/identitas-resto?${p.toString()}`, {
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
    const payload = (await res.json()) as { success?: boolean; result?: IdentitasRestoData };
    if (!payload.result) {
      throw new Error('Payload identitas-resto kosong.');
    }
    return payload.result;
  } catch (err: unknown) {
    if (err instanceof Error && err.name === 'AbortError') {
      throw new Error('Server timeout (90s). Query terlalu berat, coba lagi atau persempit filter.');
    }
    throw err;
  } finally {
    clearTimeout(timeoutId);
  }
}

export function useIdentitasResto(params: IdentitasRestoParams) {
  return useQuery({
    queryKey: [
      'identitas-resto',
      params.outlet,
      params.month,
      params.week,
      params.area ?? null,
      params.kelompok ?? null,
      params.pic ?? null,
    ],
    queryFn: () => fetchIdentitasResto(params),
    enabled: Boolean(params.outlet && params.month && params.week),
    staleTime: 5 * 60 * 1000,
    gcTime: 10 * 60 * 1000,
    retry: 1,
    // Section-level degradation: error → kartu inline + Coba Lagi.
    throwOnError: false,
    refetchOnWindowFocus: false,
    // NO keepPreviousData — lihat header (2): ganti outlet = skeleton,
    // bukan data outlet lama.
  });
}
