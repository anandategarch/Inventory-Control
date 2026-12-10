// ============================================================
//  tests/hooks/useOutletPickerOptions.test.ts
//  --------------------------------------------------------
//  P1 filter (OUTLET-FINGERPRINT-CORRECTION): opsi outlet picker
//  dulunya DUPLIKAT verbatim di RestoAnalysis + identitas-resto
//  (BUG-FE-2: dropdown tidak boleh menawarkan outlet yang
//  disembunyikan filter aktif). Sekarang SATU hook memakai predikat
//  PURE filterOutletsByScope — diuji di sini TANPA DOM (hook-nya
//  hanya membungkus predikat + useStatus cache react-query yang
//  sama dengan FilterBar).
// ============================================================

import { describe, expect, it } from 'vitest';
import { filterOutletsByScope } from '@/hooks/useOutletPickerOptions';

const OUTLETS = [
  { code: '1030.BDGSET', name: 'Bandung Setiabudi', area: 'JAWA BARAT', pic: 'Rina' },
  { code: '1030.BDGMID', name: 'Bandung\Middleware', area: 'JAWA BARAT', pic: null },
  { code: 'B.1001.MLGPAR', name: 'Malang Paris', area: 'JAWA TIMUR', pic: 'Dwi' },
  { code: 'X.SMTMID', name: 'Semarang Mid', area: 'JAWA TENGAH', pic: 'Rina' },
  { code: 'JKT001', name: 'Jakarta Pusat', area: 'DKI JAKARTA', pic: null },
];

describe('filterOutletsByScope — predikat scope outlet picker (shared hook Resto + Identitas)', () => {
  it('tanpa filter → semua outlet', () => {
    expect(filterOutletsByScope(OUTLETS, null, null, null)).toHaveLength(5);
  });

  it('filter area → hanya outlet area itu', () => {
    const rows = filterOutletsByScope(OUTLETS, 'JAWA BARAT', null, null);
    expect(rows.map((o) => o.code)).toEqual(['1030.BDGSET', '1030.BDGMID']);
  });

  it('filter pic → pic sama (null pic ≠ string pic — tidak pernah cocok)', () => {
    const rows = filterOutletsByScope(OUTLETS, null, 'Rina', null);
    expect(rows.map((o) => o.code).sort()).toEqual(['1030.BDGSET', 'X.SMTMID']);
  });

  it('filter kelompok → 3 karakter pertama segmen terakhir (identik backend SQL)', () => {
    // kelompok 'BDG' → BDGSET + BDGMID; 'MLG' → MLGPAR; case-insensitive
    expect(filterOutletsByScope(OUTLETS, null, null, 'BDG')).toHaveLength(2);
    expect(filterOutletsByScope(OUTLETS, null, null, 'mlg').map((o) => o.code)).toEqual(['B.1001.MLGPAR']);
  });

  it('kelompok + area digabung (INTERSEKSI — dropdown tidak menawarkan yang tersembunyi)', () => {
    const rows = filterOutletsByScope(OUTLETS, 'JAWA TENGAH', null, 'SMT');
    expect(rows.map((o) => o.code)).toEqual(['X.SMTMID']);
    // X.SMTMID lolos area tapi beda kelompok → hilang
    expect(filterOutletsByScope(OUTLETS, 'JAWA TENGAH', null, 'BDG')).toHaveLength(0);
  });

  it('kode satu segmen ikut aturan kelompok yang sama (JKT001 → JKT)', () => {
    expect(filterOutletsByScope(OUTLETS, null, null, 'JKT').map((o) => o.code)).toEqual(['JKT001']);
  });
});
