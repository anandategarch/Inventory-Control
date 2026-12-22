'use client';

// ============================================================
//  fetchAnalysis — HTTP fetcher for /api/analysis
//  --------------------------------------------------------
//  Source: extracted from src/hooks/useAnalysis.ts (split by
//  Task ID 3-a). Used by useAnalysis (live query) and
//  prefetchAnalysis (warm cache before user click).
//
//  FIX (P0 CANCELLATION): fetcher kini menerima `signal` dari queryFn
//  context TanStack Query dan meneruskannya ke fetch(). Digabungkan
//  dengan internal 90s timeout via AbortSignal.any (fallback manual
//  listener untuk browser tanpa AbortSignal.any). Saat user mengganti
//  periode, TanStack membatalkan query lama (observer pindah key /
//  cancelQueries / unmount) → signal abort → browser memutus HTTP
//  request lama → server tidak lagi menerima beban request basi.
//  PEMBEDAAN PENTING: abort dari TanStack (pembatalan) DIRETHROW mentah
//  agar TanStack menandainya sebagai cancellation (state kembali pending,
//  TANPA error state, TANPA retry) — sedangkan timeout internal 90s
//  tetap memakai pesan ramah yang retryable. Sebelumnya SEMUA AbortError
//  dipetakan ke "Server timeout (90s)" → pembatalan tampil sebagai
//  kegagalan database + memicu retry (match substring 'timeout').
// ============================================================
import type { AnalysisData } from './types';

// FIX (RETRYABLE-1): Error yang dibungkus flag `retryable` dari
// errorResponse produksi (pool-timeout P2024 / statement-timeout /
// connection-terminated). useAnalysis membaca properti ini untuk
// memutuskan auto-retry — di produksi teks mentah error disembunyikan
// ("Gagal memproses permintaan"), jadi substring matching lama tidak
// pernah aktif di sana.
export interface RetryableError extends Error {
  retryable?: boolean;
  errorClass?: string;
  /** P1 RETRY: HTTP status pembawa error — predicate retry membacanya
   * (4xx selain 429 tidak boleh di-retry). */
  status?: number;
  /** P1 RETRY: Retry-After (ms) dari response header — delay retry
   * menghormatinya (429 rate-limit sudah mengirim; transient error juga). */
  retryAfterMs?: number;
}

/** Parse header Retry-After (detik relative atau HTTP-date) ke ms. */
function parseRetryAfterMs(res: Response): number | undefined {
  const raw = res.headers.get('retry-after');
  if (!raw) return undefined;
  const asSeconds = Number(raw);
  if (Number.isFinite(asSeconds) && asSeconds >= 0) return Math.round(asSeconds * 1000);
  const asDate = Date.parse(raw); // HTTP-date format (jarang dipakai route ini)
  if (Number.isFinite(asDate)) return Math.max(0, asDate - Date.now());
  return undefined;
}

export interface FetchAnalysisOptions {
  /**
   * P0 CANCELLATION: signal eksternal milik lifecycle TanStack Query.
   * Abort signal ini = pembatalan request (bukan error DB) — dibedakan
   * dari timeout internal 90 detik.
   */
  signal?: AbortSignal;
}

/** Timeout internal: server mesti merespons dalam 90s (belum termasuk body). */
const FETCH_ANALYSIS_TIMEOUT_MS = 90_000;

/** Gabungkan timeout internal + signal eksternal jadi satu controller. */
function combineSignals(external: AbortSignal | undefined): {
  controller: AbortController;
  detach: () => void;
} {
  const controller = new AbortController();
  if (!external) return { controller, detach: () => {} };
  const onAbort = () => controller.abort();
  if (external.aborted) {
    controller.abort();
    return { controller, detach: () => {} };
  }
  external.addEventListener('abort', onAbort);
  return {
    controller,
    detach: () => external.removeEventListener('abort', onAbort),
  };
}

export async function fetchAnalysis(
  params: URLSearchParams,
  options: FetchAnalysisOptions = {},
): Promise<AnalysisData> {
  // FIX (LOADING-TIMEOUT): AbortController — if server doesn't respond in 90s,
  // abort the fetch so TanStack Query can retry (instead of infinite loading).
  // FIX (P0 CANCELLATION): the controller is now COMBINED with the external
  // TanStack signal — whichever fires first aborts the fetch.
  const { controller, detach } = combineSignals(options.signal);
  const timeoutId = setTimeout(() => controller.abort(), FETCH_ANALYSIS_TIMEOUT_MS);
  try {
    const res = await fetch(`/api/analysis?${params.toString()}`, {
      signal: controller.signal,
    });
    // FIX: Check content-type — server crash returns HTML, not JSON
    const contentType = res.headers.get('content-type') || '';
    if (!contentType.includes('application/json')) {
      throw new Error(`Server error (HTTP ${res.status}). Server mungkin crash atau timeout. Coba refresh halaman.`);
    }
    if (!res.ok) {
      const e = (await res.json().catch(() => ({ message: 'Request failed' }))) as { message?: string; error?: string; success?: boolean; dbUnreachable?: boolean; retryable?: boolean; errorClass?: string };
      // FIX (DBDOWN-1): DB tidak bisa dijangkau (mis. project Supabase paused —
      // insiden 21 Okt 2026) — backend mengirim flag dbUnreachable + pesan
      // panduan restore di field `error`. Pastikan pesan itu yang sampai ke
      // ErrorState (bukan teks mentah/HTTP n) agar cabang tampilan khusus
      // aktif.
      if (e.dbUnreachable) {
        throw new Error(e.error || 'Database tidak dapat dijangkau. Buka dashboard Supabase → Restore project, lalu tekan Coba Lagi.');
      }
      // FIX: 404 with "No records found" is NOT always a missing-data issue.
      // It can also mean the user selected contradictory filters (e.g.,
      // kelompok=BDG + outlet=JKT, or kelompok=BDG + area=JAWA TIMUR 1 where
      // no BDG outlets exist in that area). The old message ("Upload file Excel")
      // was misleading — it hinted at missing data when the real cause was
      // filter conflict. Now we check if any filter is active and tailor the
      // message accordingly.
      // FIX (BUG-FE-6 / BUG-EDGE-11): improved error message for contradictory filters.
      if (res.status === 404 && e.message?.includes('No records found')) {
        const url = new URL(res.url);
        const hasFilter = url.searchParams.get('area') || url.searchParams.get('kelompok')
          || url.searchParams.get('outlet') || url.searchParams.get('pic') || url.searchParams.get('item');
        if (hasFilter) {
          throw new Error(`Tidak ada data untuk kombinasi filter ini. Periksa apakah filter Area, Kelompok, Outlet, atau PIC saling bertentangan (mis: kelompok=BDG + outlet di luar BDG). Coba reset filter atau ubah kombinasi.`);
        }
        throw new Error(`Tidak ada data untuk periode ini. Upload file Excel untuk bulan/week yang dipilih.`);
      }
      // FIX (RETRYABLE-1): bawa flag retryable/errorClass dari body ke
      // objek Error — useAnalysis membacanya untuk auto-retry kondisi
      // transient (insiden "Gagal Memuat Analisis" saat filter resto).
      const err: RetryableError = new Error(e.message || e.error || `HTTP ${res.status}`);
      if (e.retryable === true) {
        err.retryable = true;
        if (e.errorClass) err.errorClass = e.errorClass;
      }
      // P1 RETRY: status + Retry-After — dibaca predicate retry bersama
      // (4xx non-429 tidak di-retry; delay retry menghormati Retry-After).
      err.status = res.status;
      const raMs = parseRetryAfterMs(res);
      if (raMs !== undefined) err.retryAfterMs = raMs;
      throw err;
    }
    return res.json();
  } catch (err: unknown) {
    // P0 CANCELLATION: abort dari signal EKSTERNAL (TanStack) = pembatalan
    // request — rethrow MENTAH. TanStack Query melihat signal-nya sendiri
    // sudah aborted → menandai query sebagai cancelled (state pending, tanpa
    // error state, tanpa retry). JANGAN dipetakan ke pesan apa pun di sini.
    if (options.signal?.aborted && err instanceof Error && err.name === 'AbortError') {
      throw err;
    }
    // Timeout internal 90s (controller sendiri yang abort, signal eksternal
    // masih hidup) — tetap pesan ramah + retryable via substring 'timeout'
    // (kelakuan lama dipertahankan).
    if (err instanceof Error && err.name === 'AbortError') {
      throw new Error('Server timeout (90s). Query terlalu berat, coba lagi atau persempit filter.');
    }
    throw err;
  } finally {
    clearTimeout(timeoutId);
    detach();
  }
}
