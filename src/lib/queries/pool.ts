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
 * Promise.all: reject pada error pertama yang terjadi.
 *
 * FIX (PR#8 / TEMUAN-1 — shared failure state): sebelumnya worker lain
 * tetap mengambil task BERIKUTNYA setelah satu task gagal (loop hanya
 * berhenti pada worker yang error) → setelah satu query gagal, pekerjaan
 * database TAMBAH masih bisa diluncurkan. Sekarang pool punya shared
 * failure flag: begitu satu task gagal, SEMUA worker berhenti mengambil
 * task baru SEBELUM menariknya; task yang sudah terlanjur berjalan tetap
 * boleh selesai normal (settle aman — Promise.all memasang handler pada
 * setiap worker sejak awal, jadi tidak ada unhandled rejection), dan
 * error asli tetap diteruskan ke caller.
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

  // FIX (PR#8 / TEMUAN-1): shared failure state — bukan sekadar boolean:
  // menyimpan error pertama sebagai penanda bahwa pool sudah gagal
  // (objek non-null juga berfungsi sebagai memory barrier sederhana
  // antar-iterasi worker di antara titik await).
  let failure: { error: unknown } | null = null;

  const worker = async (): Promise<void> => {
    for (;;) {
      // Cek failure state SEBELUM mengambil task berikutnya: task baru
      // tidak boleh dimulai setelah kegagalan pertama terdeteksi —
      // termasuk ketika worker lain baru saja SELESAI (selesainya satu
      // worker bukan alasan menembak task tambahan).
      if (failure !== null) return;
      const i = nextIndex;
      nextIndex += 1;
      if (i >= n) return;
      try {
        results[i] = await tasks[i]();
      } catch (error) {
        // Simpan error PERTAMA (worker lain yang gagal belakangan tidak
        // menimpa). Worker ini berhenti dan melempar error ASLI supaya
        // Promise.all meneruskannya ke caller (semantik Promise.all
        // tetap: reject dengan rejection yang settle paling awal = error
        // pertama secara kronologis).
        if (failure === null) failure = { error };
        throw error;
      }
    }
  };

  const workers: Array<Promise<void>> = [];
  for (let w = 0; w < concurrency; w += 1) workers.push(worker());
  // Promise.all memasang handler pada SEMUA worker saat konstruksi →
  // rejection worker yang datang belakangan (task in-flight lain yang ikut
  // gagal setelah pool ditandai failed) tetap HANDLED — tidak ada
  // unhandled rejection. Promise.all menolak dengan rejection pertama.
  await Promise.all(workers);
  return results;
}
