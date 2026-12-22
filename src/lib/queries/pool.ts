// ============================================================
//  pool — bounded-concurrency task runner (P0 BACKEND LOAD)
//  ------------------------------------------------------------
//  MASALAH (dibuktikan dari run-queries.ts main): satu request
//  /api/analysis dingin menembak ~19-20 statement SQL bersamaan
//  (16 query di Promise.all + 3-6 early-fire). Dua-tiga request
//  bersamaan (ganti periode cepat + prefetch hover lama yang belum
//  selesai) = 40-60 statement in-flight → jenuhkan pool koneksi
//  (connection_limit=30) dan pooler Supabase → P2024/P2028 →
//  kartu "Server database sedang sibuk".
//
//  Helper ini menjalankan daftar task dengan batas concurrency
//  (default 8, env ANALYSIS_QUERY_POOL_LIMIT): query ringan tetap
//  paralel (limit 8 jauh di atas jumlah query yang benar-benar
//  berat), puncak statement per request turun dari ~19 ke ≤8.
//
//  KEJUJURAN ARSITEKTUR (deployment serverless Vercel):
//  batas ini PER-INSTANCE (satu lambda Vercel). Vercel dapat
//  menjalankan banyak instance paralel — semaphore memori tidak
//  menjadi batas global. Mitigasi lintas-instance yang memang
//  dimiliki repo ini dan TIDAK diubah: (a) in-flight Promise
//  deduplication per cache-key di aggregation-cache (request
//  identik bergabung ke satu compute dalam instance), (b)
//  AggregationCache PostgreSQL (hit lintas instance tidak
//  menembak SQL sama sekali), (c) client-side critical-path gate
//  + pembatalan signal yang baru (mengurangi request basi dari
//  sumbernya). Batas global koneksi tetap di sisi Supabase
//  (pooler transaction mode ~200 concurrent; db.ts memaksa
//  connection_limit=30 + pool_timeout=60 per instance).
// ============================================================

/**
 * Batas concurrency statement SQL per request analysis.
 * Default 8: cukup untuk menjaga query ringan tetap paralel, jauh
 * di bawah connection_limit=30 yang dipaksa db.ts per instance.
 * Env: ANALYSIS_QUERY_POOL_LIMIT (diapit 2..16).
 */
export const ANALYSIS_QUERY_POOL_LIMIT = (() => {
  const raw = Number(process.env.ANALYSIS_QUERY_POOL_LIMIT || 8);
  if (!Number.isFinite(raw)) return 8;
  return Math.min(Math.max(Math.round(raw), 2), 16);
})();

/**
 * Jalankan task-task dengan batas concurrency, hasil terjaga URUTAN
 * (indeks sama dengan input). Semantik kegagalan SAMA dengan
 * Promise.all: reject pada error pertama yang terjadi — sisa task
 * yang belum selesai tetap berjalan (dengan Promise.all semua
 * promise sudah ditembak; di sini sisa task TIDAK ditembakkan
 * lagi setelah error, mengurangi beban lebih cepat).
 *
 * Tanpa dedup/serialisasi tambahan — task dianggap independen.
 */
export async function mapWithConcurrency<T>(
  tasks: ReadonlyArray<() => Promise<T>>,
  limit: number,
): Promise<T[]> {
  const n = tasks.length;
  if (n === 0) return [];
  const concurrency = Math.max(1, Math.min(limit, n));
  const results = new Array<T>(n);
  let nextIndex = 0;

  const worker = async (): Promise<void> => {
    // Setiap worker mengambil indeks berikutnya sampai habis/error.
    for (;;) {
      const i = nextIndex;
      nextIndex += 1;
      if (i >= n) return;
      results[i] = await tasks[i]();
    }
  };

  const workers: Array<Promise<void>> = [];
  for (let w = 0; w < concurrency; w += 1) workers.push(worker());
  await Promise.all(workers);
  return results;
}
