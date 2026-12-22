// ============================================================
//  query-retry — shared TanStack Query retry policy (P1 RETRY)
//  ------------------------------------------------------------
//  Perbaiki insiden "Server database sedang sibuk" saat ganti periode:
//  retry yang benar harus:
//    1. HANYA untuk error yang memang recoverable (retryable flag dari
//       errorResponse produksi, 429/5xx, timeout kelas dev-mode).
//    2. TIDAK untuk AbortError (pembatalan request ≠ kegagalan DB) —
//       TanStack sendiri menandai pembatalan via signal, tapi predicate
//       ini menjaga agar jalur manual/legacy tidak memicu retry.
//    3. TIDAK untuk 4xx selain 429 (validasi Zod 400 / 404 no-data /
//       400 compareWeek salah format — memicu ulang hanya membakar kuota).
//    4. Exponential backoff + jitter — semua query yang retry pada saat
//       bersamaan TIDAK bangun serentak (jitter mencegah thundering herd
//       yang justru menjenuhkan pooler lagi).
//    5. Menghormati Retry-After dari server bila ada (429 rate-limit
//       sudah mengirimnya; errorResponse transient kini ikut mengirim).
//
//  Dipakai oleh: providers.tsx (default global), useAnalysis (query
//  utama dashboard). Error yang dibaca: properti `status` +
//  `retryAfterMs` + `retryable`/`errorClass` yang dilekatkan fetchAnalysis.
// ============================================================

/** Error dengan metadata yang dilekatkan fetchAnalysis (client-side). */
export interface RetryableQueryError extends Error {
  retryable?: boolean;
  errorClass?: string;
  /** HTTP status dari response yang menghasilkan error ini. */
  status?: number;
  /** Retry-After (ms) dari header response, bila server mengirim. */
  retryAfterMs?: number;
}

/** Apakah error ini adalah pembatalan request (bukan kegagalan DB)? */
export function isAbortError(error: unknown): boolean {
  return error instanceof Error && error.name === 'AbortError';
}

/** HTTP status yang dilekatkan fetchAnalysis, bila ada. */
export function errorStatus(error: unknown): number | undefined {
  const status = (error as RetryableQueryError | undefined)?.status;
  return typeof status === 'number' && Number.isFinite(status) && status > 0 ? status : undefined;
}

/** Retry-After (ms) yang dilekatkan fetchAnalysis, bila ada. */
export function errorRetryAfterMs(error: unknown): number | undefined {
  const ra = (error as RetryableQueryError | undefined)?.retryAfterMs;
  return typeof ra === 'number' && Number.isFinite(ra) && ra > 0 ? ra : undefined;
}

/**
 * Predicate retry bersama. `maxRetries` = jumlah PERCOBAAN ULANG maksimum
 * (bukan jumlah attempt total).
 *
 * Urutan keputusan:
 *   1. AbortError → tidak (pembatalan bukan kegagalan).
 *   2. status tersedia → hanya 429 dan 5xx yang recoverable; 4xx lain tidak.
 *   3. flag `retryable: true` (P2024/P2028/P2034/ECONNRESET/… dari
 *      transient-db-error.ts via errorResponse) → ya.
 *   4. fallback substring dev-mode (pesan mentah hanya muncul saat
 *      NODE_ENV=development) → ya (kelakuan lama dipertahankan).
 */
export function shouldRetryQuery(failureCount: number, error: unknown, maxRetries: number): boolean {
  if (failureCount >= maxRetries) return false;
  if (isAbortError(error)) return false;
  const status = errorStatus(error);
  if (status !== undefined) {
    // 429 (rate limit) dan 5xx (gateway/DB overload) pulih dengan retry.
    if (status === 429 || status >= 500) return true;
    return false; // 400/401/403/404/… — deterministik, jangan ulangi
  }
  if ((error as RetryableQueryError | undefined)?.retryable === true) return true;
  // Legacy dev-mode substring match (pesan produksi digenerik — jalur ini
  // praktis hanya aktif di development). Sama dengan daftar lama.
  const msg = error instanceof Error ? error.message : '';
  return msg.includes('504') || msg.includes('502') || msg.includes('503') ||
    msg.includes('timeout') || msg.includes('Server error') ||
    msg.includes('ECHECKOUTRETRIES') || msg.includes('connection');
}

/**
 * Delay retry dengan exponential backoff + jitter, menghormati Retry-After.
 *
 *   - attemptIndex 0-based: delay dasar = baseMs × 2^attemptIndex.
 *   - jitter ±20% (0.8–1.2×) supaya query yang retry bersamaan tidak
 *     bangun serentak (anti thundering-herd ke pooler Supabase).
 *   - Retry-After (ms) dari server menang atas backoff, dibatasi capMs
 *     (server salah konfigurasi tidak boleh membekukan dashboard).
 */
export function retryDelayMs(
  attemptIndex: number,
  error: unknown,
  opts: { baseMs?: number; capMs?: number } = {},
): number {
  const baseMs = opts.baseMs ?? 1_000;
  const capMs = opts.capMs ?? 30_000;
  const retryAfter = errorRetryAfterMs(error);
  if (retryAfter !== undefined) return Math.min(Math.round(retryAfter), capMs);
  const exp = baseMs * 2 ** attemptIndex;
  const jittered = exp * (0.8 + Math.random() * 0.4);
  return Math.min(Math.max(Math.round(jittered), 250), capMs);
}
