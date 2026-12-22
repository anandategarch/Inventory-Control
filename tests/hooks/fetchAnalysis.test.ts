// ============================================================
//  fetchAnalysis.test.ts — P0 CANCELLATION + P1 RETRY (fetcher)
//  ------------------------------------------------------------
//  Kontrak yang dipin dari src/hooks/useAnalysis/fetchAnalysis.ts:
//   • `signal` eksternal (lifecycle TanStack) diteruskan ke fetch().
//   • Abort dari signal eksternal DIRETHROW MENTAH (name AbortError)
//     — TanStack menandainya cancellation (tanpa error state, tanpa
//     retry). TIDAK dipetakan ke "Server timeout (90s)".
//   • Timeout internal 90s (tanpa signal eksternal) tetap memakai
//     pesan ramah yang retryable — kelakuan lama dipertahankan.
//   • Flag retryable/errorClass + status + retryAfterMs dari body dan
//     header Retry-After dilekatkan ke Error untuk predicate retry.
//   • Pesan 404 filter-bertentangan + dbUnreachable tetap utuh.
// ============================================================
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { fetchAnalysis, type RetryableError } from '@/hooks/useAnalysis/fetchAnalysis';

function jsonResponse(body: unknown, init: { status: number; headers?: Record<string, string> } = { status: 200 }) {
  return {
    ok: init.status >= 200 && init.status < 300,
    status: init.status,
    headers: new Headers({ 'content-type': 'application/json', ...(init.headers ?? {}) }),
    json: async () => body,
    text: async () => JSON.stringify(body),
    url: 'http://localhost/api/analysis?month=September%202026',
  } as unknown as Response;
}

const TRANSIENT_BODY = {
  success: false,
  retryable: true,
  errorClass: 'pool-timeout',
  error: 'Server database sedang sibuk — permintaan bersamaan terlalu banyak atau koneksi sesaat terputus. Kondisi ini biasanya pulih dalam beberapa detik; sistem juga mencoba ulang otomatis. Tekan Coba Lagi bila masih gagal.',
};

describe('fetchAnalysis — P0 CANCELLATION (signal)', () => {
  let fetchMock: ReturnType<typeof vi.fn>;
  beforeEach(() => {
    fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('signal eksternal diteruskan ke fetch() ( gabungan dengan timeout internal)', async () => {
    fetchMock.mockResolvedValue(jsonResponse({ success: true }));
    await fetchAnalysis(new URLSearchParams('month=September 2026&week=WEEK 4'), { signal: new AbortController().signal });
    const init = fetchMock.mock.calls[0][1] as RequestInit;
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });

  it('abort eksternal → AbortError MENTAH (bukan "Server timeout", tanpa mapping)', async () => {
    const external = new AbortController();
    fetchMock.mockImplementation((_url: string, init: RequestInit) => {
      // Simulasi fetch nyata: reject AbortError saat signal abort.
      return new Promise((_resolve, reject) => {
        init.signal?.addEventListener('abort', () => {
          const e = new Error('The operation was aborted') as Error & { name: 'AbortError' };
          e.name = 'AbortError';
          reject(e);
        });
      });
    });
    const p = fetchAnalysis(new URLSearchParams('month=September 2026&week=WEEK 4'), { signal: external.signal });
    setTimeout(() => external.abort(), 5);
    await expect(p).rejects.toSatisfy((e: unknown) =>
      e instanceof Error && e.name === 'AbortError' && !e.message.includes('Server timeout'));
  });

  it('timeout internal 90s → pesan ramah lama dipertahankan (retryable via substring)', async () => {
    vi.useFakeTimers();
    try {
      // Mock menggantung namun MENOLAK saat signal abort — meniru fetch browser
      // (fetchAnalysis memanggil controller.abort() saat timeout 90s).
      fetchMock.mockImplementation((_url: string, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          const signal = init?.signal as AbortSignal | undefined;
          const abortNow = () => {
            const e = new Error('The operation was aborted') as Error & { name: 'AbortError' };
            e.name = 'AbortError';
            reject(e);
          };
          if (signal?.aborted) { abortNow(); return; }
          signal?.addEventListener('abort', abortNow, { once: true });
        }));
      const p = fetchAnalysis(new URLSearchParams('month=September 2026&week=WEEK 4'));
      const assertion = expect(p).rejects.toThrow('Server timeout (90s). Query terlalu berat, coba lagi atau persempit filter.');
      await vi.advanceTimersByTimeAsync(90_001);
      await assertion;
    } finally {
      vi.useRealTimers();
    }
  });

  it('signal yang SUDAH aborted saat dipanggil → fetch langsung ditolak tanpa menunggu', async () => {
    const external = new AbortController();
    external.abort();
    fetchMock.mockImplementation((_url: string, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        const signal = init?.signal as AbortSignal | undefined;
        const abortNow = () => {
          const e = new Error('aborted') as Error & { name: 'AbortError' };
          e.name = 'AbortError';
          reject(e);
        };
        if (signal?.aborted) { abortNow(); return; } // fetch nyata menolak SEGERA untuk signal sudah-aborted
        signal?.addEventListener('abort', abortNow, { once: true });
      }));
    await expect(fetchAnalysis(new URLSearchParams('month=x&week=y'), { signal: external.signal }))
      .rejects.toSatisfy((e: unknown) => e instanceof Error && e.name === 'AbortError');
  });
});

describe('fetchAnalysis — P1 RETRY (metadata error untuk predicate)', () => {
  let fetchMock: ReturnType<typeof vi.fn>;
  beforeEach(() => {
    fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('P2024 transient → flag retryable + errorClass + status + retryAfterMs terlekat', async () => {
    fetchMock.mockResolvedValue(jsonResponse(TRANSIENT_BODY, { status: 500, headers: { 'retry-after': '3' } }));
    await expect(fetchAnalysis(new URLSearchParams('month=x&week=y'))).rejects.toSatisfy((e: unknown) => {
      const err = e as RetryableError;
      return err.retryable === true &&
        err.errorClass === 'pool-timeout' &&
        err.status === 500 &&
        err.retryAfterMs === 3000 &&
        err.message.includes('Server database sedang sibuk');
    });
  });

  it('404 "No records found" tanpa filter → pesan upload lama tetap utuh', async () => {
    fetchMock.mockResolvedValue(jsonResponse({ success: false, message: 'No records found for September 2026 / WEEK 4 with given filters.' }, { status: 404 }));
    await expect(fetchAnalysis(new URLSearchParams('month=September 2026&week=WEEK 4')))
      .rejects.toThrow('Tidak ada data untuk periode ini. Upload file Excel untuk bulan/week yang dipilih.');
  });

  it('dbUnreachable → pesan panduan restore tetap utuh (bukan digenerik)', async () => {
    fetchMock.mockResolvedValue(jsonResponse({
      success: false,
      dbUnreachable: true,
      error: 'Database tidak dapat dijangkau. Buka dashboard Supabase → Restore project, lalu tekan Coba Lagi.',
    }, { status: 500 }));
    await expect(fetchAnalysis(new URLSearchParams('month=x&week=y')))
      .rejects.toThrow('Database tidak dapat dijangkau');
  });

  it('response non-JSON (server crash HTML) → pesan Server error lama dipertahankan', async () => {
    const html = {
      ok: false,
      status: 502,
      headers: new Headers({ 'content-type': 'text/html' }),
      json: async () => ({}),
    } as unknown as Response;
    fetchMock.mockResolvedValue(html);
    await expect(fetchAnalysis(new URLSearchParams('month=x&week=y')))
      .rejects.toThrow('Server error (HTTP 502). Server mungkin crash atau timeout. Coba refresh halaman.');
  });
});
