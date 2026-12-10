// ============================================================
//  kelompok-code — PURE util ekstraksi kelompok dari kode outlet
//  --------------------------------------------------------
//  EKSTRAKSI-BAGIAN-PURE dari kelompok-resolver.ts (P1 filter
//  OUTLET-FINGERPRINT-CORRECTION): kelompok-resolver mengimpor
//  `db` (server-only) — komponen klien tidak boleh mengimpornya
//  (BUNDLE-SAFE), jadi selama ini logika ekstraksi DUPLIKAT inline
//  di RestoAnalysis + identitas-resto. Modul ini zero-import
//  (client-safe, unit-testable); kelompok-resolver me-RE-EXPORT
//  supaya API publiknya tidak berubah.
// ============================================================

/**
 * Extract kelompok (3-char prefix) from an outlet code.
 *
 * Outlet codes have two formats:
 *   "1030.BDGSET"   → last segment = "BDGSET" → "BDG"
 *   "B.1001.MLGPAR" → last segment = "MLGPAR" → "MLG"
 *
 * Takes the LAST dot-separated segment's first 3 chars, uppercased.
 * Works for single-segment codes too (returns first 3 chars).
 *
 * FIX (BUG-BE-4 / BUG-EDGE-2): Removed the `if (segs.length < 2) return ''`
 * guard — single-segment codes are valid and should be handled consistently
 * with the SQL extraction (SUBSTRING with '[^.]+$' matches the whole string
 * when there's no dot).
 */
export function extractKelompokFromCode(code: string): string {
  const segs = code.split('.');
  const lastSeg = segs[segs.length - 1] || '';
  return lastSeg.substring(0, 3).toUpperCase();
}
