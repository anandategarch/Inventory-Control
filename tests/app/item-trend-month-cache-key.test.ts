// ============================================================
//  item-trend-month-cache-key.test.ts — BUGHUNT-R10 / TEMUAN-S2
//  --------------------------------------------------------
//  /api/item-trend: `month` kini masuk cache key. Sebelumnya computeFn
//  meng-echo `period: { month, week }` ke DALAM payload yang di-cache,
//  tapi month TIDAK masuk key → dua request yang hanya beda ?month=
//  berbagi SATU baris cache → request kedua menerima echo bulan milik
//  request pertama (header route sendiri menyatakan "Cache key includes
//  month+week+itemName+metric+filters" — kode-nya tidak).
//
//  Route-level test (pola tests/app): semua dependensi db/prisma di-mock;
//  buildCacheKey dipakai REAL dari key-builder murni; withCacheAndDedup
//  di-mock pengecap kunci → memastikan kunci yang benar-benar masuk cache.
// ============================================================
import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { NextRequest } from 'next/server';

const { mockWithCacheAndDedup } = vi.hoisted(() => ({
  mockWithCacheAndDedup: vi.fn(),
}));

vi.mock('@/lib/db', () => ({ db: {} }));

vi.mock('@/lib/logger', () => ({
  logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

vi.mock('@/lib/rate-limit', () => ({
  rateLimit: vi.fn().mockReturnValue({ allowed: true }),
  getClientIP: vi.fn().mockReturnValue('127.0.0.1'),
}));

vi.mock('@/lib/month-resolver', () => ({
  getMonthResolver: vi.fn().mockResolvedValue({}),
  resolveMonthLabel: vi.fn((m: string) => m),
  clearMonthResolverCache: vi.fn(),
}));

vi.mock('@/lib/pic-resolver', () => ({
  resolvePICOutletCodes: vi.fn().mockResolvedValue(null),
}));

vi.mock('@/lib/queries/item-trend', () => ({
  queryItemTrendTimeline: vi.fn().mockResolvedValue({ periods: [] }),
}));

// buildCacheKey REAL (modul murni key-builder — tanpa db/state); denganCache
// di-mock supaya kunci yang masuk cache bisa dicap.
vi.mock('@/lib/aggregation-cache', async () => {
  const { buildCacheKey } = await import('@/lib/aggregation-cache/key-builder');
  return {
    buildCacheKey,
    withCacheAndDedup: mockWithCacheAndDedup,
  };
});

import { GET } from '@/app/api/item-trend/route';

/** Minimal NextRequest stand-in — GET hanya membaca req.url. */
function makeReq(query: string): NextRequest {
  return { url: `http://localhost/api/item-trend?${query}` } as unknown as NextRequest;
}

/** Jalankan computeFn yang di-capture oleh withCacheAndDedup (murni di mock). */
async function call(query: string): Promise<{ key: string; json: Record<string, unknown> }> {
  mockWithCacheAndDedup.mockImplementationOnce(async (_key: string, _ttl: number, computeFn: () => Promise<unknown>) => {
    return { data: await computeFn(), cached: false, stale: false };
  });
  const res = await GET(makeReq(query));
  const lastCall = mockWithCacheAndDedup.mock.calls.at(-1);
  const key = (lastCall as unknown[])[0] as string;
  const json = (await res.json()) as Record<string, unknown>;
  return { key, json };
}

beforeEach(() => {
  mockWithCacheAndDedup.mockReset();
});

describe('BUGHUNT-R10 TEMUAN-S2 — /api/item-trend cache key memuat month', () => {
  it('two requests differing ONLY in ?month= build DIFFERENT cache keys (no more month-echo poisoning)', async () => {
    const a = await call('itemName=Ayam&month=Juli%202026&week=WEEK%202');
    const b = await call('itemName=Ayam&month=Agustus%202026&week=WEEK%202');
    expect(a.key).not.toBe(b.key);
    expect(a.key).toContain('Juli 2026');
    expect(b.key).toContain('Agustus 2026');
  });

  it('the echoed period.month matches the REQUESTER month (previously it echoed whichever month warmed the row)', async () => {
    const a = await call('itemName=Ayam&month=Juli%202026&week=WEEK%202');
    const b = await call('itemName=Ayam&month=Agustus%202026&week=WEEK%202');
    const pa = a.json.period as { month: string; week: string };
    const pb = b.json.period as { month: string; week: string };
    expect(pa.month).toBe('Juli 2026');
    expect(pb.month).toBe('Agustus 2026');
  });

  it('identical params → identical key (deterministic, no key churn)', async () => {
    const a = await call('itemName=Ayam&month=Juli%202026&week=WEEK%202&metric=qtyWaste');
    const b = await call('itemName=Ayam&month=Juli%202026&week=WEEK%202&metric=qtyWaste');
    expect(a.key).toBe(b.key);
  });

  it('absent month keeps the legacy SENTINEL_ALL row (all-months timeline is month-agnostic)', async () => {
    const noMonth = await call('itemName=Ayam&week=WEEK%202');
    const withMonth = await call('itemName=Ayam&month=Juli%202026&week=WEEK%202');
    expect(noMonth.key).not.toBe(withMonth.key);
    // absent month → SENTINEL_ALL component (the pre-fix shared-row behavior
    // for the no-month caller is preserved).
    expect(noMonth.key).not.toContain('Juli 2026');
  });
});
