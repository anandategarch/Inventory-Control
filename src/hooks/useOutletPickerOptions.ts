'use client';

// ============================================================
//  useOutletPickerOptions — SHARED hook opsi outlet picker
//  --------------------------------------------------------
//  P1 filter (OUTLET-FINGERPRINT-CORRECTION): logika "outlet yang
//  ditawarkan picker = outlet yang lolos filter global (area/pic/
//  kelompok)" sebelumnya DUPLIKAT verbatim di RestoAnalysis +
//  identitas-resto (BUG-FE-2: dropdown tidak boleh menawarkan
//  outlet yang disembunyikan filter aktif). Kedua komponen kini
//  memakai hook INI — satu sumber kebenaran, ekstraksi kelompok
//  dari modul pure kelompok-code (bukan inline lagi).
//
//  Sumber data: useStatus (cache react-query yang SAMA dengan
//  FilterBar — tanpa request tambahan).
// ============================================================

import { useMemo } from 'react';
import { useDashboard } from '@/hooks/useDashboard';
import { useShallow } from 'zustand/shallow';
import { useStatus } from '@/hooks/useAnalysis';
import { extractKelompokFromCode } from '@/lib/kelompok-code';

/** Satu outlet pada /api/status (outlets) — bentuk sama dengan
 *  useStatus payload (inline di useStatus.ts). */
export interface StatusOutlet {
  code: string;
  name: string;
  area: string;
  pic: string | null;
}

/**
 * Predikat scope outlet picker — PURE (unit-testable tanpa DOM):
 * lolos bila cocok filter area/pic/kelompok global. Ekstraksi
 * kelompok identik backend (extractKelompokFromCode — kelompok-
 * code.ts, bukan inline; sama dengan SQL buildSqlFilters).
 */
export function filterOutletsByScope<T extends { code: string; area: string; pic: string | null }>(
  outlets: T[],
  area: string | null,
  pic: string | null,
  kelompok: string | null,
): T[] {
  return outlets.filter((o) => {
    if (area && o.area !== area) return false;
    if (pic && o.pic !== pic) return false;
    if (kelompok && extractKelompokFromCode(o.code) !== kelompok.toUpperCase()) return false;
    return true;
  });
}

/**
 * Outlet yang ditawarkan picker — lolos filter area/pic/kelompok
 * global (konsisten dengan scope query backend; ekstraksi kelompok
 * identik SQL buildSqlFilters via extractKelompokFromCode).
 */
export function useOutletPickerOptions(): StatusOutlet[] {
  const { area, pic, kelompok } = useDashboard(
    useShallow((s) => ({ area: s.area, pic: s.pic, kelompok: s.kelompok })),
  );
  const { data: status } = useStatus();
  return useMemo(
    () => filterOutletsByScope(status?.outlets ?? [], area, pic, kelompok),
    [status?.outlets, area, pic, kelompok],
  );
}
