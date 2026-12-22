// ============================================================
//  inflight — in-flight Promise dedup map (FIX M3)
//  --------------------------------------------------------
//  Extracted from the former src/lib/aggregation-cache.ts monolith
//  (REFACTOR-1-a pure-move split). Owns the module-level map of
//  in-flight computations keyed by cacheKey. Prevents cache stampede:
//  if two concurrent requests miss the cache for the same key, only
//  one computes; the second awaits the first's result.
// ============================================================

// FIX M3: in-flight Promise map — prevents cache stampede.
// When a request misses the cache and starts computing, we store
// the Promise here. Subsequent requests for the same key await the
// same Promise instead of computing in parallel.
const inflightPromises = new Map<string, Promise<unknown>>();

/**
 * FIX M3: Get or create an in-flight Promise for a cache key.
 * If a computation for this key is already running, return its Promise
 * (preventing cache stampede — multiple concurrent requests share one computation).
 * If not, return null (caller should compute, then call setCached + clearInflight).
 */
export function getInflight<T>(cacheKey: string): Promise<T> | null {
  return (inflightPromises.get(cacheKey) as Promise<T> | undefined) ?? null;
}

/**
 * FIX M3: Register an in-flight Promise for a cache key.
 * The Promise is automatically removed from the map when it settles
 * (resolve or reject), so subsequent requests will check the DB cache
 * (which should now be populated by setCached).
 */
export function setInflight<T>(cacheKey: string, promise: Promise<T>): Promise<T> {
  inflightPromises.set(cacheKey, promise);
  // Auto-cleanup when the promise settles
  // FIX (BUG-2-b): delete ONLY if this promise is still the registered one —
  // the in-flight re-enter path (generation mismatch after awaiting a stale
  // compute) can register a NEWER promise for the same key while the older
  // one is still settling; an unconditional delete here would drop the new
  // registration and re-open the stampede window this map exists to close.
  promise.finally(() => {
    if (inflightPromises.get(cacheKey) === promise) {
      inflightPromises.delete(cacheKey);
    }
  }).catch(() => {
    // Swallow — the original caller handles the error
  });
  return promise;
}

// ============================================================
//  FIX (PR#8 / TEMUAN-3): waiter registry — menghitung request aktif yang
//  sedang MENUNGGU hasil compute in-flight untuk sebuah cacheKey. Dipakai
//  route /api/analysis untuk memutuskan apakah compute bersama boleh
//  ditinggalkan saat requesternya sudah terputus (client abort): bila masih
//  ada waiter aktif, compute TIDAK boleh dihentikan di batas tahapan —
//  request lain masih membutuhkan hasil yang sedang dihitung. Tanpa registry
//  ini, menghentikan compute karena satu requester pergi akan membuang /
//  menggagalkan request lain yang masih terhubung dan menunggu key sama.
//  Registry ini sengaja TERPISAH dari peta promise di atas: menambah
//  counter di getInflight() akan mengubah kontrak semua endpoint lain
//  (swr.ts) — di sini kita menambah, bukan mengubah, mekanisme lama.
// ============================================================
const inflightWaiters = new Map<string, number>();

/**
 * FIX (PR#8 / TEMUAN-3): tandai satu request sebagai waiter aktif untuk
 * cacheKey ini. Dipanggil tepat sebelum `await getInflight(cacheKey)` —
 * sinkron, sebelum titik await apa pun, supaya pemilik compute yang
 * memeriksa `countInflightWaiters` tidak melihat angka kosong palsu
 * (tidak ada jendela check-then-act).
 */
export function acquireInflightWaiter(cacheKey: string): void {
  inflightWaiters.set(cacheKey, (inflightWaiters.get(cacheKey) ?? 0) + 1);
}

/**
 * FIX (PR#8 / TEMUAN-3): bebaskan satu waiter (dipanggil di `finally` setelah
 * await selesai — resolve maupun reject). Jumlah tersisa < 1 → entri dihapus
 * supaya map tidak bocor.
 */
export function releaseInflightWaiter(cacheKey: string): void {
  const next = (inflightWaiters.get(cacheKey) ?? 1) - 1;
  if (next <= 0) inflightWaiters.delete(cacheKey);
  else inflightWaiters.set(cacheKey, next);
}

/**
 * FIX (PR#8 / TEMUAN-3): jumlah waiter AKTIF untuk cacheKey ini. Nol berarti
 * compute tidak lagi punya konsumen — aman (bagi route pemilik) untuk
 * berhenti di batas tahapan berikutnya bila requesternya sendiri sudah
 * terputus.
 */
export function countInflightWaiters(cacheKey: string): number {
  return inflightWaiters.get(cacheKey) ?? 0;
}
