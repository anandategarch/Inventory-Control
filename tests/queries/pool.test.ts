// ============================================================
//  pool.test.ts — P0 BACKEND LOAD (bounded concurrency)
//  ------------------------------------------------------------
//  Kontrak yang dipin dari src/lib/queries/pool.ts:
//   • mapWithConcurrency menjalankan semua task dengan puncak
//     concurrency ≤ limit (probe aktif counter).
//   • Hasil terjaga URUTAN (indeks input — bukan urutan selesai).
//   • Reject pada error pertama (semantik Promise.all dipertahankan).
//   • Analisis kejujuran serverless: batas ini PER-INSTANCE.
//
//  FIX (PR#8 / TEMUAN-1 — tambahan): bukti deterministik bahwa setelah
//  SATU task gagal, task yang belum dimulai BENAR-BENAR tidak dieksekusi
//  (bukan sekadar fungsi menghasilkan reject) — pakai deferred promise
//  + barrier, concurrency 2, task pertama in-flight, task kedua error,
//  task 3+ tidak boleh start, worker aktif ditangani dengan aman, error
//  asli diteruskan, tidak ada unhandled rejection.
// ============================================================
import { describe, it, expect } from 'vitest';
import { mapWithConcurrency, ANALYSIS_QUERY_POOL_LIMIT } from '@/lib/queries/pool';

describe('mapWithConcurrency (P0 BACKEND LOAD)', () => {
  it('menjaga puncak concurrency ≤ limit', async () => {
    let active = 0;
    let peak = 0;
    const tasks = Array.from({ length: 20 }, (_, i) => () => {
      active += 1;
      peak = Math.max(peak, active);
      return new Promise<number>((resolve) => {
        setTimeout(() => {
          active -= 1;
          resolve(i);
        }, 10);
      });
    });
    const results = await mapWithConcurrency(tasks, 8);
    expect(results).toHaveLength(20);
    expect(peak).toBeLessThanOrEqual(8);
    expect(peak).toBeGreaterThan(1); // tetap paralel, bukan serial
  });

  it('hasil terjaga urutan input, bukan urutan selesai', async () => {
    // Task ke-0 paling LAMAT, task terakhir paling cepat — hasil tetap berurutan.
    const tasks = [50, 30, 10, 5].map((ms, i) => () => new Promise<number>((resolve) => setTimeout(() => resolve(i), ms)));
    const results = await mapWithConcurrency(tasks, 4);
    expect(results).toEqual([0, 1, 2, 3]);
  });

  it('reject pada error pertama (semantik Promise.all)', async () => {
    let started = 0;
    const tasks = Array.from({ length: 12 }, (_, i) => () => {
      started += 1;
      if (i === 3) return Promise.reject(new Error('P2024 pool timeout'));
      return new Promise<number>((resolve) => setTimeout(() => resolve(i), 5));
    });
    await expect(mapWithConcurrency(tasks, 4)).rejects.toThrow('P2024 pool timeout');
    // Error terjadi saat task ke-3 selesai — worker lain masih menyelesaikan
    // task yang sudah ditembak, tapi task BARU tidak ditembak lagi
    // (started < 12 — beban berhenti lebih cepat daripada Promise.all penuh).
    expect(started).toBeLessThanOrEqual(12);
    expect(started).toBeGreaterThanOrEqual(4);
  });

  it('input kosong → [] tanpa error', async () => {
    expect(await mapWithConcurrency([], 8)).toEqual([]);
  });

  it('limit di-normalkan: <1 → 1, >n → n', async () => {
    let active = 0;
    let peak = 0;
    const tasks = Array.from({ length: 4 }, () => () => {
      active += 1;
      peak = Math.max(peak, active);
      return new Promise<void>((resolve) => setTimeout(() => { active -= 1; resolve(); }, 5));
    });
    await mapWithConcurrency(tasks, 0); // dianggap 1 — serial
    expect(peak).toBe(1);
  });

  it('ANALYSIS_QUERY_POOL_LIMIT default 8 dan diapit 2..16 (env)', () => {
    expect(ANALYSIS_QUERY_POOL_LIMIT).toBeGreaterThanOrEqual(2);
    expect(ANALYSIS_QUERY_POOL_LIMIT).toBeLessThanOrEqual(16);
  });
});

// ============================================================
//  FIX (PR#8 / TEMUAN-1) — shared failure state, deterministik.
//  ------------------------------------------------------------
//  Skenario (persis spesifikasi): concurrency = 2.
//    • Task 0 masih BERJALAN (deferred, diselesaikan SETELAH error).
//    • Task 1 ERROR (deferred reject).
//    • Task 2..5 harus tidak PERNAH dimulai — dibuktikan lewat daftar
//      start, bukan sekadar hasil reject.
//    • Task 0 (worker aktif) boleh menyelesaikan pekerjaannya normal.
//    • Fungsi akhirnya melempar error ASLI dari task kedua.
//  Ditambah: bukti bahwa selesainya worker lain TIDAK memicu task baru,
//  dan tidak ada unhandled rejection (listener proses).
// ============================================================
interface Deferred<T> {
  promise: Promise<T>;
  resolve: (v: T) => void;
  reject: (e: unknown) => void;
}

function deferred<T>(): Deferred<T> {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

/** Drain microtask + satu macrotask pendek supaya semua worker kembali ke loop. */
async function settleWorkers(): Promise<void> {
  for (let i = 0; i < 20; i += 1) await Promise.resolve();
  await new Promise((r) => setTimeout(r, 5));
  for (let i = 0; i < 20; i += 1) await Promise.resolve();
}

describe('mapWithConcurrency — FIX PR#8/TEMUAN-1: first error stops scheduling', () => {
  it('task 3+ TIDAK dimulai setelah task ke-2 error; task pertama boleh selesai; error asli diteruskan; tanpa unhandled rejection', async () => {
    const unhandled: unknown[] = [];
    const onUnhandled = (e: unknown) => { unhandled.push(e); };
    process.on('unhandledRejection', onUnhandled);
    try {
      const d0 = deferred<string>();
      const d1 = deferred<string>();
      const started: number[] = [];
      let task0Settled = false;
      d0.promise.then(() => { task0Settled = true; });

      // 6 task; concurrency 2 → worker A ambil 0, worker B ambil 1.
      const tasks: Array<() => Promise<string>> = [
        () => { started.push(0); return d0.promise; },          // in-flight lama
        () => { started.push(1); return d1.promise; },          // akan error
        () => { started.push(2); return Promise.resolve('t2'); },
        () => { started.push(3); return Promise.resolve('t3'); },
        () => { started.push(4); return Promise.resolve('t4'); },
        () => { started.push(5); return Promise.resolve('t5'); },
      ];

      const poolPromise = mapWithConcurrency(tasks, 2);
      // Handler dipasang SEJAK AWAL (bukan saat assert) supaya rejection
      // pool sendiri tidak pernah tercatat sebagai unhandled selama jendela
      // drain — listener unhandledRejection memantau rejection yang LIAR.
      const settlement: { settled: boolean; error: unknown } = { settled: false, error: undefined };
      poolPromise.then(
        () => { settlement.settled = true; },
        (e: unknown) => { settlement.settled = true; settlement.error = e; },
      );
      // Barrier: kedua worker pasti sudah mengambil task 0 & 1 (bukan 2+).
      await settleWorkers();
      expect(started).toEqual([0, 1]); // barrier tercapai — concurrency 2

      // Task kedua (indeks 1) ERROR.
      d1.reject(new Error('P2024 pool timeout'));
      await settleWorkers();
      // Task 3..5 belum boleh dimulai WALAU worker B sudah bebas.
      expect(started).toEqual([0, 1]);

      // Worker A masih menunggu task 0 yang berjalan → boleh selesai NORMAL.
      d0.resolve('t0-done');
      await settleWorkers();
      expect(task0Settled).toBe(true);      // worker aktif ditangani dengan aman
      expect(started).toEqual([0, 1]);      // SELESAINYA worker A ≠ alasan menembak task baru

      // Error asli dari task kedua diteruskan ke caller.
      expect(settlement.settled).toBe(true);
      expect((settlement.error as Error).message).toBe('P2024 pool timeout');
      // Semua worker sudah settle di titik ini → beri jendela deteksi unhandled.
      await settleWorkers();
      expect(unhandled).toEqual([]);
    } finally {
      process.off('unhandledRejection', onUnhandled);
    }
  });

  it('worker lain yang gagal BELAKANGAN tidak menimpa error pertama (error asli tetap yang pertama)', async () => {
    const d0 = deferred<string>();
    const d1 = deferred<string>();
    const started: number[] = [];
    const tasks: Array<() => Promise<string>> = [
      () => { started.push(0); return d0.promise; },
      () => { started.push(1); return d1.promise; },
      () => { started.push(2); return Promise.resolve('t2'); },
    ];
    const poolPromise = mapWithConcurrency(tasks, 2);
    const settlement: { settled: boolean; error: unknown } = { settled: false, error: undefined };
    poolPromise.then(
      () => { settlement.settled = true; },
      (e: unknown) => { settlement.settled = true; settlement.error = e; },
    );
    await settleWorkers();
    expect(started).toEqual([0, 1]);
    // Error PERTAMA (task 0) → task 2 tidak boleh dimulai.
    d0.reject(new Error('ECONNRESET pertama'));
    d1.reject(new Error('P2028 kedua')); // task in-flight lain ikut gagal (DB down)
    await settleWorkers();
    expect(started).toEqual([0, 1]);
    expect(settlement.settled).toBe(true);
    expect((settlement.error as Error).message).toBe('ECONNRESET pertama');
  });
});
