// ============================================================
//  analysis-server-cancellation.test.ts — FIX PR#8 / TEMUAN-3
//  ------------------------------------------------------------
//  Route-level regression test untuk pembatalan bertahap di
//  /api/analysis (route.ts): request basi (client disconnect /
//  AbortSignal) tidak boleh melanjutkan compute ketika tidak ada
//  konsumen aktif — tapi TIDAK BOLEH merusak compute bersama:
//  request lain yang menunggu in-flight key sama tetap dilayani.
//
//  Setup: validate-and-resolve REAL (registrasi in-flight + waiter
//  registry nyata dieksekusi), tahap 2-5 (fetch-records, run-queries,
//  post-process, assemble-response) dimock dengan deferred promise
//  supaya titik abort bisa diorkestrasi deterministik. db dimock
//  (cache miss permanen → jalur cold-compute penuh).
//
//  Kontrak yang dipin:
//   • Request aborted saat MASUK → 499, nol DB, nol in-flight.
//   • Abort setelah validasi → tidak menembak fetch records.
//   • Abort setelah fetch records → tidak menembak gelombang SQL.
//   • Abort saat query berjalan → post-process/write-back dilewati.
//   • Waiter aktif pada key sama → compute DITERUSKAN untuk mereka.
//   • In-flight Promise SELALU settle (marker, bukan reject).
//   • Tidak ada cache write yang merusak generation guard.
//   • Signal tidak tersedia → pipeline penuh (aman, tidak TypeError).
// ============================================================
import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { NextRequest } from 'next/server';
import type { FetchedRecords } from '@/app/api/analysis/services/fetch-records';

const {
  mockSourceFileFindMany,
  mockAggFindUnique,
  mockAggUpsert,
  mockFetchRecords,
  mockRunQueries,
  mockPostProcess,
} = vi.hoisted(() => ({
  mockSourceFileFindMany: vi.fn(),
  mockAggFindUnique: vi.fn(),
  mockAggUpsert: vi.fn(),
  mockFetchRecords: vi.fn(),
  mockRunQueries: vi.fn(),
  mockPostProcess: vi.fn(),
}));

vi.mock('@/lib/db', () => ({
  db: {
    sourceFile: { findMany: mockSourceFileFindMany },
    aggregationCache: {
      findUnique: mockAggFindUnique,
      upsert: mockAggUpsert,
      deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
    },
  },
}));

vi.mock('@/lib/logger', () => ({
  logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

vi.mock('@/lib/rate-limit', () => ({
  rateLimit: vi.fn().mockReturnValue({ allowed: true }),
  getClientIP: vi.fn().mockReturnValue('127.0.0.1'),
  RATE_LIMITS: { analysis: { maxRequests: 999, windowMs: 60_000 } },
}));

vi.mock('@/app/api/analysis/services/fetch-records', () => ({
  fetchRecords: mockFetchRecords,
}));
vi.mock('@/app/api/analysis/services/run-queries', () => ({
  runQueries: mockRunQueries,
}));
vi.mock('@/app/api/analysis/services/post-process', () => ({
  postProcess: mockPostProcess,
}));
vi.mock('@/app/api/analysis/services/assemble-response', () => ({
  assembleResponse: vi.fn().mockReturnValue({ success: true, period: 'stub' }),
}));

import { GET } from '@/app/api/analysis/route';
import { buildCacheKey, getInflight, countInflightWaiters } from '@/lib/aggregation-cache';
import { bumpCacheGeneration } from '@/lib/aggregation-cache/generation';
import { ANALYSIS_PAYLOAD_SCHEMA_VERSION } from '@/app/api/analysis/services/payload-schema';
import { clearMonthResolverCache } from '@/lib/month-resolver';

// ---- util ----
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
async function drain(): Promise<void> {
  for (let i = 0; i < 30; i += 1) await Promise.resolve();
}

const URL_ANALYSIS = 'http://localhost/api/analysis?month=Agustus%202026&week=WEEK%204';
const CACHE_KEY = buildCacheKey({
  route: 'analysis',
  month: 'Agustus 2026',
  week: 'WEEK 4',
  compareWeek: null,
  compareMonth: null,
  area: null, kelompok: null, outletCode: null, itemName: null, pic: null,
  extra: { v: ANALYSIS_PAYLOAD_SCHEMA_VERSION },
});

/** Minimal NextRequest stand-in — route membaca req.url, req.headers, req.signal. */
function makeReq(signal?: AbortSignal, url: string = URL_ANALYSIS): NextRequest {
  return { url, headers: new Headers(), ...(signal ? { signal } : {}) } as unknown as NextRequest;
}

const RECORDS_OK = { currRecordCount: 10 } as unknown as FetchedRecords;

beforeEach(() => {
  vi.clearAllMocks();
  clearMonthResolverCache();
  mockSourceFileFindMany.mockReset().mockResolvedValue([
    { monthLabel: 'Agustus 2026', monthKey: '2026-08' },
    { monthLabel: 'September 2026', monthKey: '2026-09' },
  ]);
  // Cache MISS permanen (null) kecuali test yang override.
  mockAggFindUnique.mockReset().mockResolvedValue(null);
  mockAggUpsert.mockReset().mockResolvedValue({});
  mockFetchRecords.mockReset().mockResolvedValue(RECORDS_OK);
  mockRunQueries.mockReset().mockResolvedValue({});
  mockPostProcess.mockReset().mockResolvedValue({});
});

// ============================================================
//  C1 — request sudah aborted saat masuk
// ============================================================
describe('FIX PR#8/TEMUAN-3 — GET /api/analysis server-side cancellation', () => {
  it('signal SUDAH aborted saat masuk → 499; nol cache read, nol in-flight, nol service', async () => {
    const controller = new AbortController();
    controller.abort();
    const res = await GET(makeReq(controller.signal));
    expect(res.status).toBe(499);
    expect(mockAggFindUnique).not.toHaveBeenCalled();
    expect(mockFetchRecords).not.toHaveBeenCalled();
    await drain();
    expect(getInflight(CACHE_KEY)).toBeNull();
    expect(mockAggUpsert).not.toHaveBeenCalled();
  });

  it('abort SETELAH validasi (selama cache read) → berhenti sebelum fetch records; in-flight Promise settle', async () => {
    const controller = new AbortController();
    const dCache = deferred<null>();
    mockAggFindUnique.mockReset().mockReturnValue(dCache.promise);
    const getA = GET(makeReq(controller.signal));
    // Tunggu sampai request masuk tahap cache-read (in-flight sudah teregistrasi).
    await vi.waitFor(() => expect(mockAggFindUnique).toHaveBeenCalledTimes(1));
    // Klien memutus koneksi selama validasi berjalan.
    controller.abort();
    dCache.resolve(null); // cache miss → 'continue'
    const res = await getA;
    expect(res.status).toBe(499);
    expect(mockFetchRecords).not.toHaveBeenCalled();
    expect(mockAggUpsert).not.toHaveBeenCalled();
    await drain();
    // Kontrak "Promise selalu settle": registrasi in-flight dibersihkan
    // (auto-cleanup hanya berjalan setelah settle).
    expect(getInflight(CACHE_KEY)).toBeNull();
  });

  it('abort SETELAH fetch records → gelombang SQL (runQueries) TIDAK diluncurkan', async () => {
    const controller = new AbortController();
    const dRecords = deferred<FetchedRecords>();
    mockFetchRecords.mockReset().mockReturnValue(dRecords.promise);
    const getA = GET(makeReq(controller.signal));
    await vi.waitFor(() => expect(mockFetchRecords).toHaveBeenCalledTimes(1));
    controller.abort();
    dRecords.resolve(RECORDS_OK);
    const res = await getA;
    expect(res.status).toBe(499);
    expect(mockRunQueries).not.toHaveBeenCalled();
    expect(mockUpsertGuard()).toBe(false);
    await drain();
    expect(getInflight(CACHE_KEY)).toBeNull();
  });

  it('abort SAAT query sedang berjalan → statement yang terbang selesai normal, post-process + write-back dilewati', async () => {
    const controller = new AbortController();
    const dQueries = deferred<Record<string, unknown>>();
    mockRunQueries.mockReset().mockReturnValue(dQueries.promise);
    const getA = GET(makeReq(controller.signal));
    await vi.waitFor(() => expect(mockRunQueries).toHaveBeenCalledTimes(1));
    // Selama gelombang SQL berjalan klien pergi — statement in-flight tidak
    // bisa dibatalkan (kejujuran audit), tapi saat gelombang SELESAI:
    controller.abort();
    dQueries.resolve({});
    const res = await getA;
    expect(res.status).toBe(499);
    expect(mockPostProcess).not.toHaveBeenCalled();
    expect(mockUpsertGuard()).toBe(false);
    await drain();
    expect(getInflight(CACHE_KEY)).toBeNull();
  });

  it('waiter AKTIF pada in-flight key sama → compute DITERUSKAN untuknya (owner abort tidak merusak request lain)', async () => {
    const controllerA = new AbortController();
    const dRecords = deferred<FetchedRecords>();
    mockFetchRecords.mockReset().mockReturnValue(dRecords.promise);
    // Request A (owner) — fetch records berjalan lama.
    const getA = GET(makeReq(controllerA.signal));
    await vi.waitFor(() => expect(getInflight(CACHE_KEY)).not.toBeNull());
    // Request B (konsumen lain, masih terhubung) — key sama → B menunggu A.
    const getB = GET(makeReq(new AbortController().signal));
    await vi.waitFor(() => expect(countInflightWaiters(CACHE_KEY)).toBe(1));
    // Klien A pergi — tapi B masih menunggu → compute bersama HARUS lanjut.
    controllerA.abort();
    dRecords.resolve(RECORDS_OK);
    const [resA, resB] = await Promise.all([getA, getB]);
    expect(resA.status).toBe(200);
    expect(resB.status).toBe(200);
    const bodyB = await resB.text();
    expect(bodyB).toContain('"cached":true');  // waiter dilayani hasil compute bersama
    expect(bodyB).toContain('"success":true');
    expect(mockFetchRecords).toHaveBeenCalledTimes(1); // dedup tetap: SATU compute untuk dua request
    expect(mockUpsertGuard()).toBe(true);              // write-back tetap dilakukan (compute selesai penuh)
  });

  it('generation bump saat compute berjalan → write-back tetap di-skip (BUGHUNT-A1 tidak rusak); response tetap 200', async () => {
    const dRecords = deferred<FetchedRecords>();
    mockFetchRecords.mockReset().mockReturnValue(dRecords.promise);
    const getA = GET(makeReq(new AbortController().signal));
    await vi.waitFor(() => expect(mockFetchRecords).toHaveBeenCalledTimes(1));
    // Mutasi mendarat saat compute (invalidateAnalysisCache mem-bump generation).
    bumpCacheGeneration();
    dRecords.resolve(RECORDS_OK);
    const res = await getA;
    expect(res.status).toBe(200);
    expect(mockUpsertGuard()).toBe(false); // payload pra-mutasi TIDAK boleh ditulis ulang
  });

  it('signal TIDAK tersedia → pipeline penuh berjalan aman (tidak TypeError, tidak 499)', async () => {
    const res = await GET(makeReq(undefined));
    expect(res.status).toBe(200);
    expect(mockUpsertGuard()).toBe(true);
  });
});

/** Guard sederhana supaya kegagalan assertion memunculkan nama mock yang jelas. */
function mockUpsertGuard(): boolean {
  return mockAggUpsert.mock.calls.length > 0;
}
