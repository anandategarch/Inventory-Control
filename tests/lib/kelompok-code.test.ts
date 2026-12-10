// ============================================================
//  tests/lib/kelompok-code.test.ts
//  --------------------------------------------------------
//  P1 filter (OUTLET-FINGERPRINT-CORRECTION): ekstraksi kelompok
//  diekstrak ke modul PURE ini (kelompok-code.ts) supaya hook
//  client useOutletPickerOptions tidak menyeret kelompok-resolver
//  (yang mengimpor `db`). Kelompok-resolver me-RE-EXPORT fungsi ini
//  — API publik server tidak berubah; test ini pintem:
//    1. perilaku ekstraksi (paritas dengan test resolver lama);
//    2. re-export = REFERENSI fungsi yang sama (bukan salinan —
//       dua implementasi bisa menyimpang diam-diam).
// ============================================================

import { describe, expect, it } from 'vitest';
import { extractKelompokFromCode as pure } from '@/lib/kelompok-code';
import { extractKelompokFromCode as reexported } from '@/lib/kelompok-resolver';

describe('extractKelompokFromCode (kelompok-code.ts — pure, client-safe)', () => {
  it('kode dua segmen: 3 karakter pertama segmen TERAKHIR, uppercase', () => {
    expect(pure('1030.BDGSET')).toBe('BDG');
    expect(pure('B.1001.MLGPAR')).toBe('MLG');
  });

  it('kode satu segmen TIDAK ditolak (BUG-BE-4 / BUG-EDGE-2)', () => {
    expect(pure('JKT001')).toBe('JKT');
  });

  it('case-insensitive hasil — selalu uppercase', () => {
    expect(pure('x.yzset')).toBe('YZS');
  });
});

describe('re-export kelompok-resolver — SATU implementasi, bukan salinan', () => {
  it('kelompok-resolver.extractKelompokFromCode === kelompok-code.extractKelompokFromCode', () => {
    // Bila ini salinan, dua implementasi bisa menyimpang diam-diam
    // (persis duplikasi yang mau dimusnahkan P1 filter).
    expect(reexported).toBe(pure);
  });
});
