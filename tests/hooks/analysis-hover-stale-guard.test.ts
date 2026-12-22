// ============================================================
//  analysis-hover-stale-guard.test.ts — FIX PR#8 / TEMUAN-2
//  ------------------------------------------------------------
//  Regression test untuk celah hover-prefetch pada useAnalysis.ts:
//  timer debounce hover yang sudah dijadwalkan TIDAK ikut dibatalkan
//  saat user memilih bulan/minggu/perbandingan/filter baru → kandidat
//  lama tetap menembak request basi setelah pergantian.
//
//  Dua lapis perbaikan yang dipin di sini:
//   1. Langganan store (cancelStaleAnalysisOnPeriodChange) kini
//      membatalkan timer debounce yang masih menunggu + membersihkan
//      status single-flight basi + tetap membatalkan query in-flight
//      yang tidak cocok dengan periode terbaru (query terbaru tidak
//      tersentuh).
//   2. Validasi saat timer DIEKSEKUSI: kandidat hanya boleh menembak
//      bila state periode+filter Zustand tidak berubah sejak kandidat
//      dijadwalkan DAN porsi filter kandidat masih sama dengan state
//      terbaru — pertahanan untuk jendela tanpa langganan.
//
//  Skenario wajib (spesifikasi): hover Agustus → timer berjalan →
//  user memilih September sebelum debounce selesai → jalankan timer →
//  Agustus TIDAK diprefetch → query September tidak dibatalkan →
//  hover baru pada konteks terbaru tetap berfungsi. Ditambah varian
//  pergantian minggu + perubahan filter + perubahan periode
//  perbandingan. Fake timers supaya deterministik.
// ============================================================
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { QueryClient } from '@tanstack/react-query';
import {
  prefetchAnalysis,
  cancelStaleAnalysisOnPeriodChange,
  scheduleHoverPrefetch,
  __resetHoverPrefetchSchedulerForTests,
  type AnalysisParams,
} from '@/hooks/useAnalysis/useAnalysis';
import { __resetCriticalPathGateForTests } from '@/lib/critical-path-gate';
import { useDashboard } from '@/hooks/useDashboard';

// ---- fetch mock: menghormati AbortSignal seperti browser ----
interface DeferredFetch {
  url: string;
  signal: AbortSignal | undefined;
  resolve: (_body: unknown) => void;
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
      };
      pending.push(entry);
      signal?.addEventListener('abort', () => {
        const idx = pending.indexOf(entry);
        if (idx >= 0) {
          const e = new Error('The operation was aborted') as Error & { name: 'AbortError' };
          e.name = 'AbortError';
          reject(e);
          pending.splice(idx, 1);
        }
      });
    });
  }));
}

function paramsOf(month: string, week: string): AnalysisParams {
  return { month, week, compareWeek: null, compareMonth: null, area: null, kelompok: null, item: null, pic: null };
}

function setStorePeriod(month: string, week: string, compareWeek: string | null = null, compareMonth: string | null = null) {
  useDashboard.getState().setPeriod(month, week, compareWeek, compareMonth);
}

beforeEach(() => {
  pending = [];
  fetchLog = [];
  installFetchMock();
  __resetHoverPrefetchSchedulerForTests();
  __resetCriticalPathGateForTests();
  useDashboard.getState().reset();
  useDashboard.setState({ monthLabel: null, currentWeek: null, comparisonWeek: null, comparisonMonth: null });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  __resetHoverPrefetchSchedulerForTests();
  __resetCriticalPathGateForTests();
});

// ============================================================
//  Layer 1 — langganan store membatalkan timer + query basi
// ============================================================
describe('FIX PR#8/TEMUAN-2 — subscription membatalkan timer debounce saat periode berganti', () => {
  it('skenario wajib: hover Agustus → pilih September sebelum debounce selesai → Agustus tidak diprefetch', async () => {
    vi.useFakeTimers();
    const qc = new QueryClient();
    const unsub = cancelStaleAnalysisOnPeriodChange(qc);
    setStorePeriod('Juli 2026', 'WEEK 4');
    try {
      // 1-2. Hover bulan Agustus — timer debounce 300ms berjalan.
      scheduleHoverPrefetch(qc, paramsOf('Agustus 2026', 'WEEK 4'));
      await vi.advanceTimersByTimeAsync(100); // timer masih menunggu
      expect(fetchLog).toHaveLength(0);
      // 3. User memilih September sebelum debounce selesai.
      setStorePeriod('September 2026', 'WEEK 4');
      // 4. Jalankan timer (bila tidak dibatalkan, kandidat Agustus menembak di sini).
      await vi.advanceTimersByTimeAsync(500);
      // 5. Agustus tidak diprefetch — nol request basi.
      expect(fetchLog).toHaveLength(0);
    } finally {
      unsub();
    }
  });

  it('varian minggu: hover minggu lain → pilih minggu ketiga → kandidat tidak menembak', async () => {
    vi.useFakeTimers();
    const qc = new QueryClient();
    const unsub = cancelStaleAnalysisOnPeriodChange(qc);
    setStorePeriod('September 2026', 'WEEK 2');
    try {
      scheduleHoverPrefetch(qc, paramsOf('September 2026', 'WEEK 5'));
      await vi.advanceTimersByTimeAsync(100);
      expect(fetchLog).toHaveLength(0);
      // User memilih WEEK 3 (bukan minggu yang di-hover).
      setStorePeriod('September 2026', 'WEEK 3');
      await vi.advanceTimersByTimeAsync(500);
      expect(fetchLog).toHaveLength(0);
    } finally {
      unsub();
    }
  });

  it('varian perbandingan: kandidat menunggu → setCompareWeek berganti → kandidat tidak menembak', async () => {
    vi.useFakeTimers();
    const qc = new QueryClient();
    const unsub = cancelStaleAnalysisOnPeriodChange(qc);
    setStorePeriod('September 2026', 'WEEK 4');
    try {
      scheduleHoverPrefetch(qc, paramsOf('September 2026', 'WEEK 4'));
      await vi.advanceTimersByTimeAsync(100);
      // Periode perbandingan berganti (dimensi compareWeek).
      useDashboard.getState().setCompareWeek('WEEK 2', 'Juli 2026');
      await vi.advanceTimersByTimeAsync(500);
      expect(fetchLog).toHaveLength(0);
    } finally {
      unsub();
    }
  });

  it('varian filter: kandidat menunggu → area berganti → kandidat tidak menembak', async () => {
    vi.useFakeTimers();
    const qc = new QueryClient();
    const unsub = cancelStaleAnalysisOnPeriodChange(qc);
    setStorePeriod('September 2026', 'WEEK 4');
    try {
      scheduleHoverPrefetch(qc, paramsOf('September 2026', 'WEEK 4'));
      await vi.advanceTimersByTimeAsync(100);
      // Filter berganti — kandidat lama dibangun dari filter lama (null).
      useDashboard.getState().setArea('JAWA TIMUR 1');
      await vi.advanceTimersByTimeAsync(500);
      expect(fetchLog).toHaveLength(0);
    } finally {
      unsub();
    }
  });

  it('prefetch hover basi yang SEDANG berjalan dibatalkan; query periode terbaru TIDAK dibatalkan', async () => {
    const qc = new QueryClient();
    const unsub = cancelStaleAnalysisOnPeriodChange(qc);
    setStorePeriod('Juli 2026', 'WEEK 4');
    try {
      // Timer debounce untuk kandidat minggu lain masih menggantung (300ms,
      // real timers — belum tiba masanya menembak).
      scheduleHoverPrefetch(qc, paramsOf('Agustus 2026', 'WEEK 3'));
      // Prefetch Agustus (hari ini) sudah terbang (belum selesai).
      prefetchAnalysis(qc, paramsOf('Agustus 2026', 'WEEK 4'));
      await Promise.resolve();
      await Promise.resolve();
      expect(fetchLog).toHaveLength(1);
      const entryA = pending.find((e) => e.url.includes('Agustus'))!;
      // User memilih September.
      setStorePeriod('September 2026', 'WEEK 4');
      await Promise.resolve();
      // Prefetch basi Agustus dibatalkan oleh langganan.
      expect(entryA.signal?.aborted).toBe(true);
      // Query yang cocok periode terbaru TIDAK ikut dibatalkan hanya karena
      // request lama masih ada — bukti lewat prefetch warming untuk September.
      prefetchAnalysis(qc, paramsOf('September 2026', 'WEEK 4'));
      await Promise.resolve();
      await Promise.resolve();
      const entrySep = pending.find((e) => e.url.includes('September'))!;
      expect(entrySep).toBeDefined();
      expect(entrySep.signal?.aborted).toBe(false);
      entrySep.resolve({ success: true });
    } finally {
      unsub();
    }
  });
});

// ============================================================
//  Layer 2 — validasi saat timer dieksekusi (tanpa langganan)
//  ------------------------------------------------------------
//  Langganan dipasang dari useEffect FilterBar — ada jendela di mana
//  pergantian store TIDAK melalui langganan. Validasi saat timer
//  dieksekusi harus memblokir kandidat basi pada jendela itu.
// ============================================================
describe('FIX PR#8/TEMUAN-2 — validasi timer: kandidat basi tidak menembak walau timer berjalan', () => {
  it('timer DIEKSEKUSI setelah user pilih September → Agustus tetap tidak diprefetch', async () => {
    vi.useFakeTimers();
    const qc = new QueryClient();
    // TIDAK memasang cancelStaleAnalysisOnPeriodChange — pertahanan kedua
    // yang diuji: validasi snapshot di dalam callback timer.
    setStorePeriod('Juli 2026', 'WEEK 4');
    scheduleHoverPrefetch(qc, paramsOf('Agustus 2026', 'WEEK 4'));
    await vi.advanceTimersByTimeAsync(100);
    expect(fetchLog).toHaveLength(0);
    setStorePeriod('September 2026', 'WEEK 4');
    // Timer debounce benar-benar berjalan sampai eksekusi (300ms).
    await vi.advanceTimersByTimeAsync(400);
    // Kandidat Agustus basi — validasi memblokir penembakan.
    expect(fetchLog).toHaveLength(0);
  });

  it('varian minggu (tanpa langganan): state minggu berganti → kandidat minggu lama tidak menembak', async () => {
    vi.useFakeTimers();
    const qc = new QueryClient();
    setStorePeriod('September 2026', 'WEEK 2');
    scheduleHoverPrefetch(qc, paramsOf('September 2026', 'WEEK 5'));
    await vi.advanceTimersByTimeAsync(100);
    setStorePeriod('September 2026', 'WEEK 3');
    await vi.advanceTimersByTimeAsync(400);
    expect(fetchLog).toHaveLength(0);
  });

  it('varian filter (tanpa langganan): filter berganti → kandidat filter lama tidak menembak', async () => {
    vi.useFakeTimers();
    const qc = new QueryClient();
    setStorePeriod('September 2026', 'WEEK 4');
    scheduleHoverPrefetch(qc, paramsOf('September 2026', 'WEEK 4')); // filter null (state saat itu)
    await vi.advanceTimersByTimeAsync(100);
    useDashboard.getState().setArea('JAWA TIMUR 1');
    await vi.advanceTimersByTimeAsync(400);
    expect(fetchLog).toHaveLength(0);
  });

  it('kandidat dengan filter yang TIDAK cocok state (props basi) tidak menembak walau state stabil', async () => {
    vi.useFakeTimers();
    const qc = new QueryClient();
    setStorePeriod('September 2026', 'WEEK 4');
    useDashboard.getState().setArea('JAWA TIMUR 1');
    // Kandidat dibangun dari props LAGI (area null) — porsi filter kandidat
    // tidak sama dengan state terbaru → tidak boleh menembak.
    scheduleHoverPrefetch(qc, { ...paramsOf('Oktober 2026', 'WEEK 4'), area: null });
    await vi.advanceTimersByTimeAsync(400);
    expect(fetchLog).toHaveLength(0);
  });
});

// ============================================================
//  Layer 3 — fitur prefetch hover TIDAK rusak oleh validasi baru
// ============================================================
describe('FIX PR#8/TEMUAN-2 — hover baru pada konteks terbaru tetap berfungsi', () => {
  it('setelah pilih September, hover Oktober pada konteks terbaru tetap menembak', async () => {
    vi.useFakeTimers();
    const qc = new QueryClient();
    const unsub = cancelStaleAnalysisOnPeriodChange(qc);
    setStorePeriod('Juli 2026', 'WEEK 4');
    try {
      // Periode berganti dulu (pembersihan aktif)…
      setStorePeriod('September 2026', 'WEEK 4');
      // …lalu hover BARU pada konteks terbaru — state stabil sejak jadwal.
      scheduleHoverPrefetch(qc, paramsOf('Oktober 2026', 'WEEK 4'));
      await vi.advanceTimersByTimeAsync(350); // debounce 300ms terlewati
      expect(fetchLog).toHaveLength(1);
      expect(fetchLog[0]).toContain('Oktober');
    } finally {
      unsub();
    }
  });

  it('hover pada state yang stabil sejak awal tetap menembak (tidak over-blocking)', async () => {
    vi.useFakeTimers();
    const qc = new QueryClient();
    setStorePeriod('September 2026', 'WEEK 4');
    useDashboard.getState().setArea('JAWA TIMUR 1');
    // Kandidat memakai filter yang SAMA dengan state — boleh menembak.
    scheduleHoverPrefetch(qc, { ...paramsOf('Oktober 2026', 'WEEK 4'), area: 'JAWA TIMUR 1' });
    await vi.advanceTimersByTimeAsync(350);
    expect(fetchLog).toHaveLength(1);
  });

  it('ledger cap + single-flight tetap bekerja setelah pergantian periode', async () => {
    vi.useFakeTimers();
    const qc = new QueryClient();
    const unsub = cancelStaleAnalysisOnPeriodChange(qc);
    setStorePeriod('September 2026', 'WEEK 4');
    try {
      // Enam hover berjeda (melewati debounce + min-gap) → 6 prefetch —
      // ledger cap 6 per konteks filter tetap aktif.
      for (let m = 1; m <= 8; m += 1) {
        scheduleHoverPrefetch(qc, paramsOf(`Bulan ${m}`, 'WEEK 4'));
        await vi.advanceTimersByTimeAsync(800);
        const entry = pending.pop();
        entry?.resolve({ success: true });
        await vi.advanceTimersByTimeAsync(0);
      }
      expect(fetchLog).toHaveLength(6);
    } finally {
      unsub();
    }
  });
});
