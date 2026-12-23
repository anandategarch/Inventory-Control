// ============================================================
//  validation-peer-trend-peers.test.ts — BUGHUNT-R10 / TEMUAN-S1
//  --------------------------------------------------------
//  /api/peer-comparison/trend `?peers=` kini divalidasi zod
//  (peerComparisonTrendQuerySchema.peers) + dinormalisasi kanonik
//  (normalizePeersList) sebelum masuk cache key DAN daftar IN SQL.
//  Sebelumnya param dibaca MENTAH di luar schema: tanpa cap
//  panjang/jumlah + tanpa gate karakter kontrol — kelas bug
//  BUGHUNT-A2 (cache-key poisoning) yang repo sudah pernatangi
//  untuk semua param lain, plus daftar rakitan masuk IN SQL.
// ============================================================
import { describe, it, expect } from 'vitest';
import {
  peerComparisonTrendQuerySchema,
  normalizePeersList,
  PEER_TREND_MAX_PEERS,
} from '@/lib/validation/peer';
import { validateQuery } from '@/lib/validation/shared';

function makeParams(overrides: Record<string, string>): URLSearchParams {
  // outletCode + month are the mandatory members of the trend schema.
  const p = new URLSearchParams({ outletCode: '1016.MLGJAK', month: 'Juli 2026' });
  for (const [k, v] of Object.entries(overrides)) p.set(k, v);
  return p;
}

describe('BUGHUNT-R10 TEMUAN-S1 — peerComparisonTrendQuerySchema.peers gate', () => {
  it('accepts a well-formed explicit peer list (codes with dots, comma separated)', () => {
    const r = validateQuery(peerComparisonTrendQuerySchema, makeParams({
      peers: '1030.BDGSET,1042.BKSGOL,1055.CKGPAH',
    }));
    expect(r.success).toBe(true);
    if (r.success) expect(r.data.peers).toBe('1030.BDGSET,1042.BKSGOL,1055.CKGPAH');
  });

  it('peers stays optional (auto-compute path: no peers param)', () => {
    const r = validateQuery(peerComparisonTrendQuerySchema, makeParams({}));
    expect(r.success).toBe(true);
    if (r.success) expect(r.data.peers).toBeUndefined();
  });

  it('rejects a CONTROL character in the list (the BUGHUNT-A2 poisoning vector)', () => {
    const r = validateQuery(peerComparisonTrendQuerySchema, makeParams({
      peers: '1030.BDGSET%1B', // decoded ESC by the URL layer
    }));
    expect(r.success).toBe(false);
  });

  it('rejects an illegal charset (spaces inside codes, quotes, slashes…)', () => {
    expect(validateQuery(peerComparisonTrendQuerySchema, makeParams({
      peers: '1030 BDGSET',
    })).success).toBe(false);
    expect(validateQuery(peerComparisonTrendQuerySchema, makeParams({
      peers: "A'; DROP TABLE--",
    })).success).toBe(false);
  });

  it('rejects MORE than PEER_TREND_MAX_PEERS codes (mirrors the auto-path cap)', () => {
    const tooMany = Array.from({ length: PEER_TREND_MAX_PEERS + 1 }, (_, i) => `C${i}`).join(',');
    const r = validateQuery(peerComparisonTrendQuerySchema, makeParams({ peers: tooMany }));
    expect(r.success).toBe(false);
  });

  it('accepts exactly PEER_TREND_MAX_PEERS codes (boundary)', () => {
    const exact = Array.from({ length: PEER_TREND_MAX_PEERS }, (_, i) => `C${i}`).join(',');
    const r = validateQuery(peerComparisonTrendQuerySchema, makeParams({ peers: exact }));
    expect(r.success).toBe(true);
  });

  it('rejects an empty-string peers param (min 1)', () => {
    const r = validateQuery(peerComparisonTrendQuerySchema, makeParams({ peers: '' }));
    expect(r.success).toBe(false);
  });
});

describe('BUGHUNT-R10 TEMUAN-S1 — normalizePeersList canonicalization', () => {
  it('trims, drops empties, dedupes, SORTS, and caps at PEER_TREND_MAX_PEERS', () => {
    expect(normalizePeersList(' B ,, A, A, C ')).toEqual(['A', 'B', 'C']);
  });

  it('order-insensitive: two orderings of the same set normalize identically (stable cache key)', () => {
    expect(normalizePeersList('1030.BDGSET,1016.MLGJAK')).toEqual(
      normalizePeersList('1016.MLGJAK,1030.BDGSET'),
    );
  });

  it('caps the list at PEER_TREND_MAX_PEERS (insertion-first, then sorted — mirrors FE slice(0,20))', () => {
    const raw = Array.from({ length: 60 }, (_, i) => `Z${String(i).padStart(2, '0')}`).reverse().join(',');
    const out = normalizePeersList(raw);
    expect(out.length).toBe(PEER_TREND_MAX_PEERS);
    // The FIRST 20 listed codes win the cap (Z59..Z40), presented sorted.
    expect(out).toEqual(Array.from({ length: PEER_TREND_MAX_PEERS }, (_, i) => `Z${59 - i}`).sort());
    expect(out[0]).toBe('Z40');
    expect(out.at(-1)).toBe('Z59');
  });

  it('the normalized join is itself schema-valid (round-trip through the zod gate)', () => {
    const raw = ' C, A , B,,A ';
    const canonical = normalizePeersList(raw).join(',');
    const r = validateQuery(peerComparisonTrendQuerySchema, makeParams({ peers: canonical }));
    expect(r.success).toBe(true);
  });

  it('empty segments only → empty list (route falls back to auto-compute path)', () => {
    expect(normalizePeersList(',, ,')).toEqual([]);
  });
});
