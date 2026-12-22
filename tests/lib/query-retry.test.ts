// ============================================================
//  query-retry.test.ts — P1 RETRY + P0 CANCELLATION (predicate)
//  ------------------------------------------------------------
//  Kontrak yang dipin dari src/lib/query-retry.ts:
//   • AbortError (pembatalan request) TIDAK pernah di-retry —
//     pembatalan ≠ kegagalan database.
//   • 4xx non-429 (validasi 400, 404 no-data) tidak di-retry —
//     deterministik, memicu ulang hanya membakar kuota.
//   • 429 + 5xx + flag retryable produksi (P2024/P2028/P2034/
//     ECONNRESET dari errorResponse) → retry sampai maxRetries.
//   • retryDelayMs: exponential backoff + jitter ±20%, menghormati
//     Retry-After (dibatasi cap 30s), floor 250ms.
// ============================================================
import { describe, it, expect, vi } from 'vitest';
import {
  shouldRetryQuery,
  retryDelayMs,
  isAbortError,
  errorStatus,
  errorRetryAfterMs,
  type RetryableQueryError,
} from '@/lib/query-retry';

function abortErr(): Error & { name: 'AbortError' } {
  const e = new Error('The operation was aborted') as Error & { name: 'AbortError' };
  e.name = 'AbortError';
  return e;
}

function httpErr(message: string, status: number, extra: Partial<RetryableQueryError> = {}): RetryableQueryError {
  const err = new Error(message) as RetryableQueryError;
  err.status = status;
  Object.assign(err, extra);
  return err;
}

describe('query-retry — shouldRetryQuery (P0 CANCELLATION + P1 RETRY)', () => {
  it('AbortError tidak pernah di-retry (pembatalan ≠ kegagalan DB)', () => {
    expect(shouldRetryQuery(0, abortErr(), 3)).toBe(false);
    expect(shouldRetryQuery(2, abortErr(), 3)).toBe(false);
    expect(isAbortError(abortErr())).toBe(true);
    expect(isAbortError(new Error('Server timeout (90s)'))).toBe(false);
  });

  it('4xx non-429 tidak di-retry — 404 no-data & 400 validasi deterministik', () => {
    expect(shouldRetryQuery(0, httpErr('Tidak ada data untuk periode ini…', 404), 3)).toBe(false);
    expect(shouldRetryQuery(0, httpErr('Invalid compareWeek format', 400), 3)).toBe(false);
    expect(shouldRetryQuery(0, httpErr('Rate limit exceeded', 429), 3)).toBe(true);
  });

  it('5xx dan flag retryable produksi → retry sampai maxRetries lalu berhenti', () => {
    const transient = httpErr('Server database sedang sibuk…', 500, { retryable: true, errorClass: 'pool-timeout' });
    expect(shouldRetryQuery(0, transient, 3)).toBe(true);
    expect(shouldRetryQuery(1, transient, 3)).toBe(true);
    expect(shouldRetryQuery(2, transient, 3)).toBe(true);
    expect(shouldRetryQuery(3, transient, 3)).toBe(false); // max 3 percobaan ulang
    expect(shouldRetryQuery(0, httpErr('HTTP 504', 504), 3)).toBe(true);
  });

  it('flag retryable tanpa status tetap di-retry (chain produksi errorResponse)', () => {
    const e = new Error('Server database sedang sibuk — permintaan bersamaan terlalu banyak…') as RetryableQueryError;
    e.retryable = true;
    e.errorClass = 'statement-timeout';
    expect(shouldRetryQuery(0, e, 3)).toBe(true);
  });

  it('substring dev-mode lama tetap aktif (pesan mentah hanya di development)', () => {
    expect(shouldRetryQuery(0, new Error('Server timeout (90s). Query terlalu berat…'), 3)).toBe(true);
    expect(shouldRetryQuery(0, new Error('fetch failed due to connection reset'), 3)).toBe(true);
    expect(shouldRetryQuery(0, new Error('Tidak ada data untuk periode ini. Upload file Excel…'), 3)).toBe(false);
  });

  it('error biasa tanpa metadata → tidak di-retry (jangan retry buta)', () => {
    expect(shouldRetryQuery(0, new Error('plain error'), 1)).toBe(false);
  });
});

describe('query-retry — retryDelayMs (backoff + jitter + Retry-After)', () => {
  it('exponential backoff dengan jitter ±20% dan cap', () => {
    const randoms = [0, 0.2, 0.4, 0.6, 0.8, 1.0]; // deterministik: u*0.4 → 0..0.4 → jitter 0.8..1.2
    let i = 0;
    const spy = vi.spyOn(Math, 'random').mockImplementation(() => randoms[i++ % randoms.length]);
    // attempt 0: base 1000 → 800..1200
    const d0a = retryDelayMs(0, new Error('x'));
    const d0b = retryDelayMs(0, new Error('x'));
    expect(d0a).toBeGreaterThanOrEqual(800);
    expect(d0b).toBeLessThanOrEqual(1200);
    // attempt 2: base 4000 → 3200..4800 (masih di bawah cap 30s)
    const d2 = retryDelayMs(2, new Error('x'));
    expect(d2).toBeGreaterThanOrEqual(3200);
    expect(d2).toBeLessThanOrEqual(4800);
    // attempt 6: base 64000 → di-cap 30s
    const d6 = retryDelayMs(6, new Error('x'));
    expect(d6).toBe(30_000);
    spy.mockRestore();
  });

  it('Retry-After dari server menang atas backoff (dibatasi cap)', () => {
    const e = httpErr('Server database sedang sibuk…', 500, { retryable: true, retryAfterMs: 3000 });
    expect(errorRetryAfterMs(e)).toBe(3000);
    expect(retryDelayMs(0, e)).toBe(3000);
    // Header gila (mis. 10 jam) dibatasi cap 30s — dashboard tidak membeku.
    const crazy = httpErr('x', 503, { retryAfterMs: 36_000_000 });
    expect(retryDelayMs(0, crazy)).toBe(30_000);
  });

  it('errorStatus membaca properti status dari fetchAnalysis', () => {
    expect(errorStatus(httpErr('x', 504))).toBe(504);
    expect(errorStatus(new Error('no status'))).toBeUndefined();
  });
});
