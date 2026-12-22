// ============================================================
//  analysis-cancellation.test.ts — P0 CANCELLATION (integrasi)
//  ------------------------------------------------------------
//  Regression test inti untuk perbaikan "ganti periode/bulan/minggu
//  memunculkan 'Server database sedang sibuk'":
//
//  Probe (dan test ini) membuktikan @tanstack/query-core v5:
//   1. Observer berganti queryKey → signal queryFn lama di-abort
//      → fetchAnalysis me-rethrow AbortError mentah → query lama
//      kembali 'pending' TANPA error state, TANPA retry (pembatalan
//      tidak pernah tampil sebagai kegagalan database).
//   2. Dua request bersamaan periode SAMA → satu fetch (dedup).
//   3. Dua request bersamaan periode BERBEDA → keduanya jalan;
//      cancelQueries hanya membatalkan key yang diminta.
//   4. Latest-period-wins: data observer selalu dari periode
//      terakhir yang dipilih — respons lama tidak pernah menimpa.
//   5. Hover-prefetch basi (tanpa observer) dibatalkan saat user
//      memilih periode via store (cancelStaleAnalysisOnPeriodChange).
//   6. Tidak ada query yang menggantung: semua fetch ditolak/di-
//      selesaikan, state akhir deterministik.
// ============================================================
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { QueryClient, QueryObserver, keepPreviousData } from '@tanstack/react-query';
import {
  buildAnalysisQueryKey,
  buildAnalysisSearchParams,
  prefetchAnalysis,
  cancelStaleAnalysisOnPeriodChange,
  scheduleHoverPrefetch,
  __resetHoverPrefetchSchedulerForTests,
  type AnalysisParams,
} from '@/hooks/useAnalysis/useAnalysis';
import { fetchAnalysis } from '@/hooks/useAnalysis/fetchAnalysis';
import { __resetCriticalPathGateForTests, isCriticalPathInFlight, criticalPathStart } from '@/lib/critical-path-gate';
import { useDashboard } from '@/hooks/useDashboard';

// ---- fetch mock: fetch yang menghormati AbortSignal seperti browser ----
interface DeferredFetch {
  url: string;
  signal: AbortSignal | undefined;
  resolve: (_body: unknown) => void;
  rejectAbort: () => void;
}
let pending: DeferredFetch[] = [];
let fetchLog: string[] = [];

function installFetchMock() {
  vi.stubGlobal('fetch', vi.fn((url: string, init?: RequestInit) => {
    fetchLog.push(url);
    const signal = init?.signal as AbortSignal | undefined;
    return new Promise<Response>((resolve, reject) => {
      const entry: DeferredFetch = {
        url,
        signal,
        resolve: (body) => resolve({
          ok: true,
          status: 200,
          headers: new Headers({ 'content-type': 'application/json' }),
          json: async () => body,
        } as unknown as Response),
        rejectAbort: () => {
          const e = new Error('The operation was aborted') as Error & { name: 'AbortError' };
          e.name = 'AbortError';
          reject(e);
        },
      };
      pending.push(entry);
      signal?.addEventListener('abort', () => {
        // Browser semantics: abort memutus fetch dengan AbortError.
        const idx = pending.indexOf(entry);
        if (idx >= 0) {
          entry.rejectAbort();
          pending.splice(idx, 1);
        }
      });
    });
  }));
}

function paramsOf(month: string, week: string): AnalysisParams {
  return { month, week, compareWeek: null, compareMonth: null, area: null, kelompok: null, item: null, pic: null };
}

// QueryObserver dengan queryFn SAMA PERSIS dengan useAnalysis
// (signal context → fetchAnalysis → fetch; gate di-arm/settle).
function observeAnalysis(qc: QueryClient, params: AnalysisParams) {
  const searchParams = buildAnalysisSearchParams(params);
  return new QueryObserver(qc, {
    queryKey: buildAnalysisQueryKey(params),
    queryFn: async ({ signal }: { signal: AbortSignal }) => {
      const settleGate = criticalPathStart(searchParams.toString());
      try {
        return await fetchAnalysis(searchParams, { signal });
      } finally {
        settleGate();
      }
    },
    enabled: true,
    placeholderData: keepPreviousData,
    staleTime: 120_000,
    gcTime: 600_000,
    refetchOnWindowFocus: false,
    retry: false, // retry dimatikan di test cancellation (diuji terpisah di fetchAnalysis/query-retry)
  });
}

beforeEach(() => {
  pending = [];
  fetchLog = [];
  installFetchMock();
  __resetCriticalPathGateForTests();
  __resetHoverPrefetchSchedulerForTests();
  useDashboard.getState().reset();
  useDashboard.setState({ monthLabel: null, currentWeek: null, comparisonWeek: null, comparisonMonth: null });
});

afterEach(() => {
  vi.unstubAllGlobals();
  __resetCriticalPathGateForTests();
  __resetHoverPrefetchSchedulerForTests();
});

describe('P0 CANCELLATION — pergantian periode (ganti bulan/minggu cepat)', () => {
  it('observer pindah key → fetch periode lama di-abort; data observer = periode TERBARU', async () => {
    const qc = new QueryClient();
    // SATU observer — persis seperti useAnalysis saat user memilih periode baru
    // (hook yang sama re-render dengan queryKey baru → setOptions).
    const obs = observeAnalysis(qc, paramsOf('Agustus 2026', 'WEEK 4'));
    const unsub = obs.subscribe(() => {});
    await Promise.resolve(); // biarkan fetch A terbang
    expect(fetchLog).toHaveLength(1);
    const entryA = pending.find((e) => e.url.includes('Agustus'))!;

    // User memilih periode baru — observer pindah key (React re-render useAnalysis).
    const paramsB = paramsOf('September 2026', 'WEEK 4');
    obs.setOptions({
      queryKey: buildAnalysisQueryKey(paramsB),
      queryFn: async ({ signal }: { signal: AbortSignal }) => {
        const sp = buildAnalysisSearchParams(paramsB);
        const settleGate = criticalPathStart(sp.toString());
        try {
          return await fetchAnalysis(sp, { signal });
        } finally {
          settleGate();
        }
      },
      placeholderData: keepPreviousData,
      retry: false,
    });

    await Promise.resolve();
    expect(fetchLog).toHaveLength(2); // fetch B terbang
    // fetch A ter-abort oleh TanStack (signal dikonsumsi fetchAnalysis).
    expect(entryA.signal?.aborted).toBe(true);

    // fetch B selesai → data observer = September (latest-period-wins).
    const entryB = pending.find((e) => e.url.includes('September'))!;
    entryB.resolve({ success: true, period: 'September 2026 / WEEK 4' });
    await vi.waitFor(() => {
      const data = obs.getCurrentResult().data as { period: string } | undefined;
      expect(data?.period).toBe('September 2026 / WEEK 4');
    });
    // Query A tidak pernah menulis data (batal sebelum settle) — state pending, bukan error.
    const stateA = qc.getQueryState(buildAnalysisQueryKey(paramsOf('Agustus 2026', 'WEEK 4')));
    expect(stateA?.status).toBe('pending');
    expect(stateA?.fetchStatus).toBe('idle');
    expect(stateA?.error).toBeNull();
    unsub();
  });

  it('dua request bersamaan periode SAMA → satu fetch (dedup in-flight)', async () => {
    const qc = new QueryClient();
    const p = paramsOf('September 2026', 'WEEK 4');
    const obs1 = observeAnalysis(qc, p);
    const obs2 = observeAnalysis(qc, p);
    const u1 = obs1.subscribe(() => {});
    const u2 = obs2.subscribe(() => {});
    await Promise.resolve();
    await Promise.resolve();
    expect(fetchLog).toHaveLength(1);
    pending[0].resolve({ success: true });
    await vi.waitFor(() => expect(obs1.getCurrentResult().data).toBeDefined());
    await vi.waitFor(() => expect(obs2.getCurrentResult().data).toBeDefined());
    u1();
    u2();
  });

  it('dua request bersamaan periode BERBEDA → keduanya jalan; cancel hanya membatalkan key lama', async () => {
    const qc = new QueryClient();
    const obsA = observeAnalysis(qc, paramsOf('Agustus 2026', 'WEEK 4'));
    const obsB = observeAnalysis(qc, paramsOf('September 2026', 'WEEK 4'));
    const uA = obsA.subscribe(() => {});
    const uB = obsB.subscribe(() => {});
    await Promise.resolve();
    await Promise.resolve();
    expect(fetchLog).toHaveLength(2);
    const entryA = pending.find((e) => e.url.includes('Agustus'))!;
    const entryB = pending.find((e) => e.url.includes('September'))!;

    await qc.cancelQueries({ queryKey: buildAnalysisQueryKey(paramsOf('Agustus 2026', 'WEEK 4')) });
    expect(entryA.signal?.aborted).toBe(true);
    expect(entryB.signal?.aborted).toBe(false);
    entryB.resolve({ success: true });
    await vi.waitFor(() => expect(obsB.getCurrentResult().data).toBeDefined());
    uA();
    uB();
  });

  it('AbortError tidak menampilkan error state dan tidak memicu fetch ulang', async () => {
    const qc = new QueryClient();
    const p = paramsOf('Agustus 2026', 'WEEK 4');
    const obs = observeAnalysis(qc, p);
    let errorSeen: unknown = null;
    const u = obs.subscribe((r) => { if (r.error) errorSeen = r.error; });
    await Promise.resolve();
    await qc.cancelQueries({ queryKey: buildAnalysisQueryKey(p) });
    await Promise.resolve();
    await Promise.resolve();
    expect(fetchLog).toHaveLength(1); // tidak ada retry pasca-cancel
    expect(errorSeen).toBeNull();
    const st = qc.getQueryState(buildAnalysisQueryKey(p));
    expect(st?.status).toBe('pending');
    expect(st?.fetchStatus).toBe('idle');
    u();
  });
});

describe('P0 CANCELLATION — hover prefetch & store (klik selalu diutamakan)', () => {
  it('hover-prefetch basi (tanpa observer) dibatalkan saat user memilih periode berbeda', async () => {
    const qc = new QueryClient();
    const unsub = cancelStaleAnalysisOnPeriodChange(qc);
    // Hover memicu prefetch untuk Agustus (masih in-flight).
    prefetchAnalysis(qc, paramsOf('Agustus 2026', 'WEEK 4'));
    await Promise.resolve();
    await Promise.resolve();
    expect(fetchLog).toHaveLength(1);
    const entryA = pending.find((e) => e.url.includes('Agustus'))!;

    // User memilih September — subscription membatalkan query Agustus.
    useDashboard.getState().setPeriod('September 2026', 'WEEK 4', null, null);
    await Promise.resolve();
    expect(entryA.signal?.aborted).toBe(true);

    // Key yang COCOK periode baru tidak tersentuh (warming mount tetap hidup).
    const warm = observeAnalysis(qc, paramsOf('September 2026', 'WEEK 4'));
    const uw = warm.subscribe(() => {});
    await Promise.resolve();
    await Promise.resolve();
    const entrySep = pending.find((e) => e.url.includes('September'))!;
    expect(entrySep).toBeDefined();
    expect(entrySep.signal?.aborted).toBe(false);
    entrySep.resolve({ success: true });
    await vi.waitFor(() => expect(warm.getCurrentResult().data).toBeDefined());
    unsub();
    uw();
  });

  it('scheduler hover: sapuan cepat 12 opsi hanya menembak SATU prefetch setelah debounce', async () => {
    vi.useFakeTimers();
    try {
      const qc = new QueryClient();
      // Sapuan mouse: 12 onMouseEnter berturut-turut tanpa jeda > 300ms.
      for (let m = 1; m <= 12; m += 1) {
        scheduleHoverPrefetch(qc, paramsOf(`Bulan ${m}`, 'WEEK 4'));
        await vi.advanceTimersByTimeAsync(50); // antar-opsi < debounce
      }
      await vi.advanceTimersByTimeAsync(100);
      expect(fetchLog).toHaveLength(0); // belum ada yang menembak (masih debounce)
      await vi.advanceTimersByTimeAsync(300); // mouse berhenti di opsi terakhir
      expect(fetchLog).toHaveLength(1); // hanya kandidat TERAKHIR
      expect(fetchLog[0]).toContain('Bulan+12');
    } finally {
      vi.useRealTimers();
    }
  });

  it('scheduler hover: ledger membatasi jumlah periode yang boleh diprefetch (cap 6)', async () => {
    vi.useFakeTimers();
    try {
      const qc = new QueryClient();
      // 12 hover BERJEDA (tiap opsi benar-benar di-pause) — melewati
      // debounce + throttle. Prefetch resolve instan supaya gate tidak
      // menghalangi hover berikutnya (isCriticalPathInFlight).
      for (let m = 1; m <= 12; m += 1) {
        scheduleHoverPrefetch(qc, paramsOf(`Bulan ${m}`, 'WEEK 4'));
        await vi.advanceTimersByTimeAsync(800); // > debounce + min-gap
        const entry = pending.pop();
        entry?.resolve({ success: true });
        await vi.advanceTimersByTimeAsync(0);
      }
      expect(fetchLog).toHaveLength(6); // cap = 6 key per konteks filter
    } finally {
      vi.useRealTimers();
    }
  });

  it('scheduler hover: skip saat compute analysis dingin sedang berjalan (klik diutamakan)', async () => {
    vi.useFakeTimers();
    try {
      const qc = new QueryClient();
      const obs = observeAnalysis(qc, paramsOf('September 2026', 'WEEK 4'));
      const u = obs.subscribe(() => {});
      await Promise.resolve();
      expect(isCriticalPathInFlight()).toBe(true); // live analysis dingin berjalan
      scheduleHoverPrefetch(qc, paramsOf('Agustus 2026', 'WEEK 4'));
      await vi.advanceTimersByTimeAsync(1000);
      expect(fetchLog).toHaveLength(1); // hanya live query — hover skip
      u();
    } finally {
      vi.useRealTimers();
    }
  });
});
