// ============================================================
//  Route-specific schemas — peer-comparison family (±10% band).
//  GODSPLIT-W1-A: moved verbatim from the monolithic
//  src/lib/validation.ts (483 LOC). One schema per consumer route:
//  /api/peer-comparison (+/items, /trend, /top-items),
//  /api/peer-track-record (DEEP-RESTO-1 — rank in band),
//  /api/benchmark-opportunity (ANA-1-E — PEER tab).
// ============================================================
import { z } from 'zod';
import {
  monthLabelSchema,
  weekLabelSchema,
  kelompokSchema,
  limitSchema,
  noControlChars,
} from './shared';

// ============================================================
//  FIX (BUGHUNT-R10 / TEMUAN-S1): ?peers= daftar kode outlet eksplisit
//  untuk /api/peer-comparison/trend. Sebelumnya param ini DIBACA MENTAH
//  dari searchParams DI LUAR zod (tidak ada di schema → di-strip diam-diam
//  dari validation.data) → tanpa panjang-cap dan tanpa gate karakter
//  kontrol — kelas kerentanan yang sudah pernah diperbaiki repo ini untuk
//  SEMUA param lain (BUGHUNT-A2: control char lolos validasi, lalu
//  sanitizeKeyPart di key-builder MENGGUKURKANNYA dari cache key → request
//  rakitan menyimpan hasilnya di bawah kunci nilai asli = cache-key
//  poisoning, plus daftar rakitan masuk daftar IN SQL). Mirror pola
//  identitasRestoBatchQuerySchema.outlets (analysis.ts): regex charset +
//  noControlChars + batas jumlah. Batas 20 = jalur auto-compute route
//  memotong peers di 20 (dan FE mengirim .slice(0, 20)).
// ============================================================
export const PEER_TREND_MAX_PEERS = 20;

const peersListSchema = z.string()
  .min(1)
  .max(2000)
  .regex(
    /^[A-Za-z0-9.]+(\s*,\s*[A-Za-z0-9.]+)*$/,
    'peers: daftar kode outlet dipisah koma (alfanumerik + titik)',
  )
  .refine(noControlChars)
  .refine(
    (v) => {
      const codes = v.split(',').map((s) => s.trim()).filter(Boolean);
      return codes.length >= 1 && codes.length <= PEER_TREND_MAX_PEERS;
    },
    `peers: 1-${PEER_TREND_MAX_PEERS} kode outlet per permintaan`,
  )
  .optional();

/**
 * FIX (BUGHUNT-R10 / TEMUAN-S1): normalisasi kanonik daftar peers —
 * split → trim → buang kosong → dedup → cap 20 (sisipan lebih dulu,
 * mirror FE .slice(0,20)) → SORT. Kanonikalisasi membuat cache key stabil
 * terhadap urutan/duplikat (varian urutan dari klien berbeda tidak lagi
 * memecah baris cache), dan string hasil SELALU lolos gate schema di atas
 * (regex charset). Catatan: cap jumlah sebenarnya sudah ditegakkan schema
 * (refine 1-20) — cap di sini defense-in-depth untuk pemanggilan internal.
 * Murni — dipakai route untuk kunci cache DAN daftar IN SQL.
 */
export function normalizePeersList(raw: string): string[] {
  const seen = new Set<string>();
  for (const part of raw.split(',')) {
    const code = part.trim();
    if (code) seen.add(code);
    if (seen.size >= PEER_TREND_MAX_PEERS) break;
  }
  return [...seen].sort();
}

// /api/peer-comparison?outletCode=&month=&week=&mode=&limit=&kelompok=
// FIX (BUG2-RESTO-1 / FIX-P1-PEER-1): kelompok scopes the PEER set only —
// the focus outlet is always queried by outletCode regardless.
export const peerComparisonQuerySchema = z.object({
  outletCode: z.string().min(1).max(50),
  month: monthLabelSchema,
  week: weekLabelSchema,
  mode: z.enum(['week', 'month']).optional(),
  limit: limitSchema,
  kelompok: kelompokSchema,
});

// /api/peer-comparison/items?outletCode=&month=&week=&kelompok=
export const peerComparisonItemsQuerySchema = z.object({
  outletCode: z.string().min(1).max(50),
  month: monthLabelSchema,
  week: weekLabelSchema,
  kelompok: kelompokSchema,
});

// /api/peer-comparison/trend?outletCode=&month=&week=&kelompok=&peers=A,B,C
// FIX (BUGHUNT-R10 / TEMUAN-S1): `peers` kini DI DALAM schema (lihat
// peersListSchema di atas) — sebelumnya dibaca mentah di luar validasi
// (kelas bug BUGHUNT-A2: noControlChars + cap panjang/jumlah absen →
// cache-key poisoning + IN-list rakitan masuk SQL).
export const peerComparisonTrendQuerySchema = z.object({
  outletCode: z.string().min(1).max(50),
  month: monthLabelSchema,
  week: weekLabelSchema,
  kelompok: kelompokSchema,
  peers: peersListSchema,
});

// /api/peer-comparison/top-items?outletCode=&month=&week=&kelompok=
// PEERTOP-1 — per-peer top-N items + cross-peer union. topN/limit/mode are
// parsed + clamped manually in the route (same style as the items route's
// topItems: bogus values must not reach the cache key, so they never enter
// the zod schema).
export const peerTopItemsQuerySchema = z.object({
  outletCode: z.string().min(1).max(50),
  month: monthLabelSchema,
  week: weekLabelSchema,
  kelompok: kelompokSchema,
});

// /api/peer-track-record?outletCode=&month=&week=&kelompok=
// DEEP-RESTO-1: per-month rank of the outlet inside its dynamic ±10%
// sales band (net deviation + total loss) over the same window.
// kelompok scopes the PEER set only — the focus outlet is always included.
export const peerTrackRecordQuerySchema = z.object({
  outletCode: z.string().min(1).max(50),
  month: monthLabelSchema,
  week: weekLabelSchema,
  kelompok: kelompokSchema,
});

// /api/benchmark-opportunity?month=&week=&kelompok=
// ANA-1-E ("Peluang Perbaikan (Rp)" — Rp gap vs AREA MEDIAN loss, PEER tab).
// Same filter scope as the peer-comparison family (kelompok scopes the
// outlet set; no target outlet — the metric is network-wide per area).
export const benchmarkOpportunityQuerySchema = z.object({
  month: monthLabelSchema,
  week: weekLabelSchema,
  kelompok: kelompokSchema,
});
