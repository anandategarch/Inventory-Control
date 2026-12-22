'use client';

// ============================================================
//  useAnalysis — main hook for /api/analysis
//  --------------------------------------------------------
//  Source: extracted from src/hooks/useAnalysis.ts (split by
//  Task ID 3-a). Includes:
//    - buildAnalysisSearchParams / buildAnalysisQueryKey
//    - ANALYSIS_STALE_TIME / ANALYSIS_GC_TIME constants
//    - useAnalysis (TanStack Query hook)
//    - prefetchAnalysis (imperative prefetch helper)
//    - scheduleHoverPrefetch + usePrefetchAnalysis (hover scheduler)
//    - cancelStaleAnalysisOnPeriodChange (store subscription)
//
//  The shared fetchAnalysis() helper lives in ./fetchAnalysis.ts so
//  both useAnalysis + prefetchAnalysis can call it without circular
//  import issues.
//
//  FIX (P0 CANCELLATION): queryFn (live DAN prefetch) kini menerima
//  `signal` dari context TanStack Query dan meneruskannya ke
//  fetchAnalysis → fetch(). Probe test (tests/hooks/analysis-cancellation)
//  membuktikan @tanstack/query-core v5 meng-abort signal queryFn ketika
//  observer berganti queryKey (user memilih periode baru) — jadi request
//  periode lama terputus di browser, tidak menumpuk di server.
//  latest-period-wins: respons periode lama tidak pernah menimpa data
//  baru karena query lama batal sebelum settle.
// ============================================================
import { useQuery, keepPreviousData, useQueryClient } from '@tanstack/react-query';
import { criticalPathStart, isCriticalPathInFlight } from '@/lib/critical-path-gate';
import { shouldRetryQuery, retryDelayMs } from '@/lib/query-retry';
import { useDashboard } from '@/hooks/useDashboard';
import { useCallback, useEffect } from 'react';
import type { QueryClient } from '@tanstack/react-query';
import type { AnalysisParams } from './types';
import { fetchAnalysis } from './fetchAnalysis';

export type { AnalysisParams };

// PERF-OPT: Build the URLSearchParams for an analysis request.
// Mirrors the param-building logic that used to live inline in useAnalysis
// so prefetch + live fetch produce identical query strings.
// (Exported for tests + the cancellation integration test that mirrors
// useAnalysis's queryFn wiring verbatim.)
export function buildAnalysisSearchParams(params: AnalysisParams): URLSearchParams {
  const p = new URLSearchParams();
  if (params.month) p.set('month', params.month);
  if (params.week) p.set('week', params.week);
  // Encode cross-month compare as "WEEK|||Month" so server can resolve month
  if (params.compareWeek) {
    if (params.compareMonth && params.compareMonth !== params.month) {
      p.set('compareWeek', `${params.compareWeek}|||${params.compareMonth}`);
    } else {
      p.set('compareWeek', params.compareWeek);
    }
  }
  if (params.area) p.set('area', params.area);
  if (params.kelompok) p.set('kelompok', params.kelompok);
  if (params.item) p.set('item', params.item);
  if (params.pic) p.set('pic', params.pic);
  return p;
}

// PERF-OPT: build the canonical analysis query key.
// Exported so prefetch callers can use the EXACT same key shape as useAnalysis.
export function buildAnalysisQueryKey(params: AnalysisParams) {
  return ['analysis', params] as const;
}

// ============================================================
//  FIX (RETRYABLE-1): shouldRetryAnalysis — retry predicate for the
//  main dashboard query, extracted as a pure function (repo test
//  convention — cf. use-toast reducer test) so the production
//  incident chain is unit-testable:
//    server errorResponse (retryable flag) → fetchAnalysis (Error
//    property) → THIS predicate.
//  History: the old inline predicate matched substrings of the RAW
//  error text ('connection', 'timeout', 'ECHECKOUTRETRIES', …) —
//  text that only reaches the client in DEV mode. In production
//  errorResponse hides it ("Gagal memproses permintaan") → 0
//  auto-retry for transient pool/statement timeouts (insiden
//  "Gagal Memuat Analisis" saat filter resto, 21 Okt 2026; the
//  analysis query was the ONLY query without self-heal — every
//  other query uses the global providers.tsx retry:1). The server
//  now sends a machine-readable `retryable` flag; honor it FIRST.
//
//  FIX (P1 RETRY): delegasi ke shouldRetryQuery bersama (max 3 retry —
//  batas lama dipertahankan). Perubahan perilaku: AbortError dan 4xx
//  non-429 kini TIDAK di-retry (pembatalan bukan kegagalan; 400/404
//  deterministik). Substring dev-mode lama tetap aktif via helper.
// ============================================================
export function shouldRetryAnalysis(failureCount: number, error: unknown): boolean {
  return shouldRetryQuery(failureCount, error, 3);
}

// PERF-OPT: staleTime + gcTime constants. Bumped from 60s → 120s staleTime
// (analysis is heavy — 6-8s cold) and added 10-min gcTime so the data stays
// in memory across tab switches / filter toggles.
export const ANALYSIS_STALE_TIME = 120_000; // 2 min
export const ANALYSIS_GC_TIME = 600_000;     // 10 min

export function useAnalysis(params: AnalysisParams) {
  // NOTE (BUG-FE-10): the old comment claimed this was "memoized" via useMemo,
  // but it's just a plain const. TanStack Query caches by queryKey (not queryFn
  // reference), so this is functionally fine — the queryFn closure captures
  // searchParams, and since queryKey includes all params, a param change
  // triggers a new queryFn invocation with the updated searchParams. No fix needed.
  const searchParams = buildAnalysisSearchParams(params);

  return useQuery({
    queryKey: buildAnalysisQueryKey(params),
    // PERF-FILTER4 Layer 2: analysis = CRITICAL PATH. Saat queryFn ini
    // berjalan (kombinasi DINGIN — cache miss di client & server), gate
    // di-arm sehingga query non-kritis (waste family, pareto,
    // recommendations) menunggu analysis settle dulu — memutus kontensi
    // pooler Supabase yang menyebabkan 500 beruntun pada fan-out 6
    // endpoint (insiden Sep-W4). Kombinasi hangat: queryFn tidak jalan
    // → gate tidak armed → nol delay untuk semua pihak.
    // FIX (P0 CANCELLATION): `signal` dari context TanStack diteruskan ke
    // fetchAnalysis — abort saat query dibatalkan (ganti periode/unmount/
    // cancelQueries), timeout internal 90s tetap berlaku.
    queryFn: async ({ signal }: { signal: AbortSignal }) => {
      const settleGate = criticalPathStart(searchParams.toString());
      try {
        return await fetchAnalysis(searchParams, { signal });
      } finally {
        settleGate();
      }
    },
    enabled: Boolean(params.month && params.week),
    placeholderData: keepPreviousData,
    // FIX (504-RETRY): retry once on 504/timeout — gateway proxy may timeout
    // before the heavy query (with outlet filter) completes. The 2nd attempt
    // usually hits the in-flight cache or completes faster (DB warm).
    // FIX (BUG6-POOL): also retry on ECHECKOUTRETRIES (connection pool exhaustion).
    // FIX (RETRYABLE-1): predicate extracted to shouldRetryAnalysis (above) —
    // honors the production `retryable` flag first, then the legacy dev-mode
    // substring matches.
    retry: (failureCount, error) => shouldRetryAnalysis(failureCount, error),
    // FIX (P1 RETRY): exponential backoff + jitter + Retry-After (was linear
    // 2s/4s/5s tanpa jitter — semua endpoint yang retry serentak bangun
    // bersama → burst kedua ke pooler). Delay lama 2s/4s/5s vs baru
    // ~1s/2s/4s ± jitter; Retry-After server menang bila ada.
    retryDelay: (attemptIndex, error) => retryDelayMs(attemptIndex, error, { baseMs: 1_000 }),
    // PERF-OPT: staleTime 60s → 120s. Analysis is expensive (6-8s cold,
    // 100ms warm). 2 min keeps the data fresh enough for filter toggles
    // without re-fetching on every tab switch.
    staleTime: ANALYSIS_STALE_TIME,
    // PERF-OPT: gcTime 5min (default) → 10min. Keeps the data in memory
    // longer so navigating back to a previously-viewed period is instant.
    gcTime: ANALYSIS_GC_TIME,
    // PERF-FE: analysis is heavy (6-8s cold) — don't auto-refetch when the
    // user switches browser tabs and comes back. The 2-min staleTime keeps
    // data fresh for filter toggles; an explicit "refresh" button covers
    // the manual-refresh case. Without this, every tab-switch + 2-min-stale
    // window triggers a 6-8s reload that blocks the UI.
    refetchOnWindowFocus: false,
  });
}

// ============================================================
//  PERF-OPT: prefetchAnalysis
//  --------------------------------------------------------
//  Used by:
//    1. FilterBar — on hover over a month/week dropdown option,
//       prefetch the analysis for that period so the click is instant
//       (routed through the hover scheduler below — FIX P0 PREFETCH).
//    2. page.tsx / useDashboardEffects — on first successful status
//       load, prefetch the default (latest) period so the dashboard's
//       first paint doesn't wait for the user to interact (direct
//       call — bukan hover, tanpa scheduler: mount-warming tepat
//       sekali, key identik dengan live query).
//
//  Implementation: queryClient.prefetchQuery with the SAME queryKey
//  shape as useAnalysis. TanStack Query dedupes — if a real useAnalysis
//  call is already in flight for the same key, prefetch is a no-op.
//  FIX (P0 CANCELLATION): queryFn prefetch juga menerima `signal` dari
//  context TanStack — prefetchQuery tanpa observer tidak dibatalkan
//  otomatis oleh pergantian key, TAPI scheduler hover memanggil
//  cancelQueries untuk prefetch-nya sebelum menembak baru (single
//  flight), dan langganan store (cancelStaleAnalysisOnPeriodChange)
//  membatalkannya saat user benar-benar memilih periode.
// ============================================================
export function prefetchAnalysis(
  queryClient: QueryClient,
  params: AnalysisParams,
): void {
  if (!params.month || !params.week) return;
  const searchParams = buildAnalysisSearchParams(params);
  void queryClient.prefetchQuery({
    queryKey: buildAnalysisQueryKey(params),
    // PERF-FILTER4 Layer 2: prefetch hover (PERF-FILTER1-C) menjalankan
    // compute dingin yang SAMA dengan useAnalysis — arm gate juga di sini
    // (TanStack dedupe dengan useAnalysis per key, jadi tidak double-arm).
    queryFn: async ({ signal }: { signal: AbortSignal }) => {
      const settleGate = criticalPathStart(searchParams.toString());
      try {
        return await fetchAnalysis(searchParams, { signal });
      } finally {
        settleGate();
      }
    },
    staleTime: ANALYSIS_STALE_TIME,
    gcTime: ANALYSIS_GC_TIME,
  });
}

// ============================================================
//  FIX (P0 PREFETCH): hover scheduler — module-scope, client-only.
//  ------------------------------------------------------------
//  MASALAH (dibuktikan audit PeriodSelects.tsx): onMouseEnter tiap opsi
//  bulan/minggu langsung memanggil prefetchAnalysis() — menyapu mouse
//  melewati 12 opsi memicu hingga 12 prefetch dengan queryKey BERBEDA
//  (TanStack hanya dedupe key sama) = 12 compute analysis penuh
//  server-side (~19 query SQL masing-masing) yang berkompetisi dengan
//  live query → lonjakan pooler → P2024/P2028 → "Server database
//  sedang sibuk".
//
//  Scheduler ini membatasi prefetch hover dengan:
//    1. DEBOUNCE 300ms — hanya opsi terakhir yang sempat di-hover
//       (mouse berhenti) yang menembak; sapuan cepat = nol request.
//    2. THROTTLE min-gap 700ms — dua prefetch tidak boleh menembak
//       beruntun lebih cepat dari itu.
//    3. LEDGER cap 6 key per konteks filter (area/kelompok/item/pic) —
//       batas total prefetch hover per konteks; ganti filter mereset.
//    4. SKIP bila compute analysis dingin sedang berjalan
//       (isCriticalPathInFlight — live query maupun prefetch) → klik
//       pengguna dan live query selalu diutamakan, tidak digandakan.
//    5. SINGLE FLIGHT — prefetch hover sebelumnya yang masih in-flight
//       dibatalkan (cancelQueries) sebelum menembak yang baru.
//    6. Skip bila cache segar (dataUpdatedAt < staleTime) — TanStack
//       memang skip, cek eksplisit menghindari arm-gate percuma.
// ============================================================

/** Hover harus berhenti selama ini pada satu opsi sebelum prefetch menembak. */
export const HOVER_PREFETCH_DEBOUNCE_MS = 300;
/** Jarak minimum antara dua prefetch hover yang benar-benar menembak. */
export const HOVER_PREFETCH_MIN_GAP_MS = 700;
/** Jumlah maksimum key periode yang boleh di-prefetch hover per konteks filter. */
export const HOVER_PREFETCH_MAX_KEYS = 6;

// Module-scope scheduler state (client-only module — dipakai dari hook).
let hoverDebounceTimer: ReturnType<typeof setTimeout> | null = null;
let hoverLastFireAt = 0;
let hoverInFlightKey: string | null = null;
const hoverLedger = new Map<string, number>();
let hoverLedgerFingerprint = '';

function hoverFilterFingerprint(params: AnalysisParams): string {
  return [params.area ?? '', params.kelompok ?? '', params.item ?? '', params.pic ?? ''].join('|');
}

// ============================================================
//  FIX (PR#8 / TEMUAN-2): snapshot state periode+filter dari store
//  Zustand — dipakai untuk validasi kandidat hover saat timer debounce
//  akan dieksekusi. Mencakup SEMUA dimensi yang relevan: bulan, minggu,
//  periode perbandingan (minggu + bulan), area, kelompok, item, PIC.
// ============================================================
function dashboardPeriodFilterSnapshot(): string {
  const s = useDashboard.getState();
  return [
    s.monthLabel ?? '',
    s.currentWeek ?? '',
    s.comparisonWeek ?? '',
    s.comparisonMonth ?? '',
    s.area ?? '',
    s.kelompok ?? '',
    s.itemName ?? '',
    s.pic ?? '',
  ].join('\u0001');
}

// ============================================================
//  FIX (PR#8 / TEMUAN-2): batalkan timer debounce hover yang masih
//  menunggu + buang kandidatnya. Dipanggil dari langganan store saat
//  periode/filter BENAR-BENAR berubah (cancelStaleAnalysisOnPeriodChange)
//  dan dari reset test.
// ============================================================
function cancelPendingHoverDebounce(): void {
  if (hoverDebounceTimer) {
    clearTimeout(hoverDebounceTimer);
    hoverDebounceTimer = null;
  }
}

/** Exported for tests. */
export function __resetHoverPrefetchSchedulerForTests(): void {
  cancelPendingHoverDebounce();
  hoverLastFireAt = 0;
  hoverInFlightKey = null;
  hoverLedger.clear();
  hoverLedgerFingerprint = '';
}

function fireHoverPrefetch(queryClient: QueryClient, params: AnalysisParams): void {
  const keyString = JSON.stringify(buildAnalysisQueryKey(params));
  // Single flight: batalkan prefetch hover yang masih berjalan.
  if (hoverInFlightKey && hoverInFlightKey !== keyString) {
    void queryClient.cancelQueries({ queryKey: JSON.parse(hoverInFlightKey) as unknown[] });
  }
  hoverInFlightKey = keyString;
  hoverLastFireAt = Date.now();
  hoverLedger.set(keyString, hoverLastFireAt);
  prefetchAnalysis(queryClient, params);
}

export function scheduleHoverPrefetch(
  queryClient: QueryClient,
  params: AnalysisParams,
): void {
  if (!params.month || !params.week) return;
  // Reset ledger bila konteks filter berganti (prefetch lama tidak relevan) —
  // kandidat debounce yang masih menggantung juga dibuang (key-nya memuat
  // nilai filter LAMA — menembaknya hanya membuang request basi).
  const fp = hoverFilterFingerprint(params);
  if (fp !== hoverLedgerFingerprint) {
    hoverLedgerFingerprint = fp;
    hoverLedger.clear();
    hoverInFlightKey = null;
    if (hoverDebounceTimer) {
      clearTimeout(hoverDebounceTimer);
      hoverDebounceTimer = null;
    }
  }
  const keyString = JSON.stringify(buildAnalysisQueryKey(params));
  // Sudah pernah di-prefetch dalam konteks filter ini → tidak menembak lagi.
  if (hoverLedger.has(keyString)) return;
  // Cache segar → tandai agar tidak dicek ulang, jangan arm gate.
  const state = queryClient.getQueryState(buildAnalysisQueryKey(params));
  if (state?.dataUpdatedAt && Date.now() - state.dataUpdatedAt < ANALYSIS_STALE_TIME) {
    hoverLedger.set(keyString, Date.now());
    return;
  }
  // Prioritaskan klik/live: compute analysis dingin sedang berjalan → skip.
  if (isCriticalPathInFlight()) return;
  // Cap jumlah periode yang boleh diprefetch per konteks filter.
  if (hoverLedger.size >= HOVER_PREFETCH_MAX_KEYS) return;

  // Debounce: sapuan mouse antar opsi hanya meninggalkan kandidat terakhir;
  // timer lama dibuang (kandidat lama tidak menembak).
  if (hoverDebounceTimer) clearTimeout(hoverDebounceTimer);
  // FIX (PR#8 / TEMUAN-2): snapshot base state saat kandidat DIJADWALKAN.
  // Timer yang terlambat dieksekusi akan membandingkan snapshot ini dengan
  // state terbaru — bila state sudah berganti, kandidat basi tidak menembak.
  const baseSnapshot = dashboardPeriodFilterSnapshot();
  hoverDebounceTimer = setTimeout(() => {
    hoverDebounceTimer = null;
    // ============================================================
    // FIX (PR#8 / TEMUAN-2 — validasi saat timer dieksekusi): SEBELUM
    // memanggil prefetchAnalysis(), pastikan kandidat masih konsisten
    // dengan state periode+filter TERBARU dari Zustand. Dua lapis:
    //   (1) state periode+filter belum berubah sejak kandidat
    //       dijadwalkan (snapshot identik) — pergantian bulan/minggu/
    //       perbandingan/area/kelompok/item/PIC membuat kandidat basi;
    //   (2) porsi filter kandidat (area/kelompok/item/pic) masih sama
    //       dengan state filter terbaru.
    // Dengan demikian, walau ada timer yang terlambat diproses (mis.
    // langganan store belum terpasang saat pergantian), kandidat lama
    // tetap TIDAK menembak request.
    // ============================================================
    const s = useDashboard.getState();
    const candidateFiltersStillCurrent =
      (params.area ?? null) === s.area &&
      (params.kelompok ?? null) === s.kelompok &&
      (params.item ?? null) === s.itemName &&
      (params.pic ?? null) === s.pic;
    if (!candidateFiltersStillCurrent) return;
    if (dashboardPeriodFilterSnapshot() !== baseSnapshot) return;
    if (hoverLastFireAt && Date.now() - hoverLastFireAt < HOVER_PREFETCH_MIN_GAP_MS) {
      // Gap terlalu sempit — tetap single flight: prefetch sebelumnya
      // dibiarkan menyelesaikan cache-nya, kandidat ini dilewati.
      return;
    }
    fireHoverPrefetch(queryClient, params);
  }, HOVER_PREFETCH_DEBOUNCE_MS);
}

// ============================================================
//  FIX (P0 CANCELLATION — click priority): langganan store dashboard.
//  ------------------------------------------------------------
//  Saat user BENAR-BENAR memilih periode (klik Select / auto-select),
//  semua query ['analysis'] yang in-flight dan key-nya TIDAK cocok dengan
//  periode+filter baru dibatalkan. Query ber-observer dibatalkan
//  otomatis oleh TanStack saat observer pindah key (probe: signal
//  aborted); query TANPA observer (hover-prefetch, warming mount) tidak
//  — langganan ini yang menutup celahnya. Key yang COCOK periode baru
//  (mis. warming mount untuk periode auto-select) dibiarkan hidup agar
//  dedupe dengan live query tetap bekerja.
//  Langganan dipasang dari usePrefetchAnalysis (FilterBar selalu mounted)
//  dan memanggil return-unsubscribe via useEffect.
// ============================================================
function analysisKeyMatchesPeriod(
  queryKey: unknown,
  target: { month: string | null; week: string | null; compareWeek: string | null; compareMonth: string | null; area: string | null; kelompok: string | null; item: string | null; pic: string | null },
): boolean {
  if (!Array.isArray(queryKey) || queryKey.length < 2) return false;
  const p = queryKey[1] as Partial<AnalysisParams> | undefined;
  if (!p || typeof p !== 'object') return false;
  return (p.month ?? null) === target.month &&
    (p.week ?? null) === target.week &&
    (p.compareWeek ?? null) === target.compareWeek &&
    (p.compareMonth ?? null) === target.compareMonth &&
    (p.area ?? null) === target.area &&
    (p.kelompok ?? null) === target.kelompok &&
    (p.item ?? null) === target.item &&
    (p.pic ?? null) === target.pic;
}

/** Dipanggil dari usePrefetchAnalysis dalam useEffect — return unsubscribe. */
export function cancelStaleAnalysisOnPeriodChange(queryClient: QueryClient): () => void {
  // useDashboard hanya mengimpor zustand (tidak ada import-cycle). Zustand
  // store aman dipakai di SSR (subscribe tidak pernah dipanggil server-side
  // — hanya dipasang dari useEffect 'use client').
  return useDashboard.subscribe((state, prev) => {
    const changed = state.monthLabel !== prev.monthLabel ||
      state.currentWeek !== prev.currentWeek ||
      state.comparisonWeek !== prev.comparisonWeek ||
      state.comparisonMonth !== prev.comparisonMonth ||
      state.area !== prev.area ||
      state.kelompok !== prev.kelompok ||
      state.itemName !== prev.itemName ||
      state.pic !== prev.pic;
    if (!changed) return;
    const target = {
      month: state.monthLabel,
      week: state.currentWeek,
      compareWeek: state.comparisonWeek,
      compareMonth: state.comparisonMonth,
      area: state.area,
      kelompok: state.kelompok,
      item: state.itemName,
      pic: state.pic,
    };
    // ============================================================
    // FIX (PR#8 / TEMUAN-2): saat periode/filter BENAR-BENAR berubah,
    // kandidat hover debounce yang masih menunggu harus ikut dibatalkan
    // (dibangun dari state lama — menembaknya hanya membuang request
    // basi ke server). Sebelumnya hanya query in-flight yang dibatalkan;
    // timer yang masih menggantung tetap menembak setelah pergantian.
    // (a) Batalkan timer debounce yang masih menunggu + buang kandidatnya.
    // (b) Bersihkan status single-flight yang sudah tidak valid — key yang
    //     COCOK periode baru dipertahankan (prefetch/warming untuk periode
    //     terbaru tetap hidup, dedupe dengan live query tetap bekerja).
    // ============================================================
    cancelPendingHoverDebounce();
    const targetKey = JSON.stringify(buildAnalysisQueryKey({
      month: target.month,
      week: target.week,
      compareWeek: target.compareWeek,
      compareMonth: target.compareMonth,
      area: target.area,
      kelompok: target.kelompok,
      item: target.item,
      pic: target.pic,
    }));
    if (hoverInFlightKey && hoverInFlightKey !== targetKey) hoverInFlightKey = null;
    // (c) Batalkan prefetch hover lama yang sedang berjalan: SEMUA query
    //     analysis in-flight yang key-nya TIDAK cocok dengan periode+filter
    //     terbaru (hover-prefetch basi tanpa observer termasuk di sini).
    //     Cache analisis yang masih valid TIDAK dihapus (cancel ≠ remove —
    //     struktur cache/gcTime tetap utuh), dan query yang cocok periode
    //     terbaru TIDAK dibatalkan hanya karena request lama masih ada.
    void queryClient.cancelQueries({
      predicate: (query) =>
        Array.isArray(query.queryKey) &&
        query.queryKey[0] === 'analysis' &&
        !analysisKeyMatchesPeriod(query.queryKey, target),
    });
  });
}

// ============================================================
//  PERF-OPT: usePrefetchAnalysis — React hook wrapper around the
//  hover scheduler. Returns a stable callback that can be passed
//  to onMouseEnter handlers without re-creating closures every render.
//  (Behavior before P0-PREFETCH: langsung prefetchQuery per hover —
//  diganti scheduler di atas.)
// ============================================================
export function usePrefetchAnalysis() {
  const queryClient = useQueryClient();
  useEffect(() => cancelStaleAnalysisOnPeriodChange(queryClient), [queryClient]);
  return useCallback(
    (params: AnalysisParams) => scheduleHoverPrefetch(queryClient, params),
    [queryClient],
  );
}
