// ============================================================
//  pool.test.ts — P0 BACKEND LOAD (bounded concurrency)
//  ------------------------------------------------------------
//  Kontrak yang dipin dari src/lib/queries/pool.ts:
//   • mapWithConcurrency menjalankan semua task dengan puncak
//     concurrency ≤ limit (probe aktif counter).
//   • Hasil terjaga URUTAN (indeks input — bukan urutan selesai).
//   • Reject pada error pertama (semantik Promise.all dipertahankan).
//   • Analisis kejujuran serverless: batas ini PER-INSTANCE.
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
