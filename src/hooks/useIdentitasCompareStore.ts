'use client';

// ============================================================
//  useIdentitasCompareStore — state Bandingkan Item (tab Identitas)
//  --------------------------------------------------------
//  Idem disiplin useIdentitasBatchStore (spec multi-outlet catatan
//  teknik C): pemilihan item khusus + cakupan resto/area mode
//  Bandingkan Item adalah state KHUSUS tab Identitas — TIDAK
//  memakai setArea()/setFocusOutlet() store global. Store global
//  hanya dibaca (monthLabel/currentWeek/area/kelompok/pic untuk
//  scope populasi benchmark).
//
//  Pemisahan dari useIdentitasBatchStore (bukan digabung): mode
//  resto-list dan mode compare mempunyai siklus pilihan berbeda —
//  user yang memilih 3 resto untuk identitas penuh TIDAK ingin
//  3 resto itu menempel pada pemilihan compare-nya (dan
//  sebaliknya). Dua state terpisah = ganti mode tidak pernah
//  membawa sisa seleksi lama (idem catatan D: perlindungan data
//  lama).
//
//  View toggle `identitasView` ('resto' | 'compare') ditaruh DI
//  SINI (bukan useState section) supaya bertahan re-render dan
//  tidak direset saat tab keluar-masuk react-query cache.
// ============================================================

import { create } from 'zustand';

/** Mode tampilan tab Identitas: daftar identitas resto (existing)
 *  atau bandingkan item khusus (baru). */
export type IdentitasViewMode = 'resto' | 'compare';
export type CompareScopeMode = 'multi' | 'area';
export type CompareGroupMode = 'perItem' | 'perResto';
export type CompareSortMode = 'total' | 'freq' | 'outlet';

interface IdentitasCompareStore {
  /** Mode tampilan tab (toggle utama section). */
  identitasView: IdentitasViewMode;
  setIdentitasView: (v: IdentitasViewMode) => void;

  // --- Pemilihan item khusus ---
  /** Nama item terpilih (persis nama di data — dari autocomplete
   *  /api/item-search; key pencarian nama idem item-trend). */
  selectedItems: string[];
  /** Toggle satu nama item (idempotent; cap ITEM_COMPARE_UI_MAX). */
  toggleItem: (name: string) => void;
  setSelectedItems: (names: string[]) => void;
  removeItem: (name: string) => void;
  clearItems: () => void;

  // --- Cakupan resto (idem dua mode batch, terpisah state) ---
  compareScopeMode: CompareScopeMode;
  compareSelectedOutlets: string[];
  compareSelectedArea: string | null;
  setCompareScopeMode: (mode: CompareScopeMode) => void;
  toggleCompareOutlet: (code: string) => void;
  setCompareSelectedOutlets: (codes: string[]) => void;
  applyCompareAreaSelection: (area: string) => void;
  clearCompareSelection: () => void;

  // --- Preferensi tampilan grid ---
  /** Kelompok baris: per item (default — jawaban "item ini banding
   *  apa di tiap resto") atau per resto (jawaban "resto ini
   *  banding apa di item-item terpilih"). */
  compareGroupMode: CompareGroupMode;
  setCompareGroupMode: (v: CompareGroupMode) => void;
  compareSortMode: CompareSortMode;
  setCompareSortMode: (v: CompareSortMode) => void;
}

/** Batas item — sama dengan ITEM_COMPARE_MAX_ITEMS (nilai konstanta
 *  server; disalin di sini supaya store tetap zero-import
 *  client-safe murni — simetri angka diuji di test). */
export const ITEM_COMPARE_UI_MAX = 12;

/** Batas outlet — sama dengan IDENTITAS_BATCH_UI_MAX (satu
 *  permintaan compare = subset keluarga batch). */
export const COMPARE_UI_OUTLET_MAX = 30;

export const useIdentitasCompareStore = create<IdentitasCompareStore>((set) => ({
  identitasView: 'resto',
  setIdentitasView: (v) => set({ identitasView: v }),

  selectedItems: [],
  toggleItem: (name) =>
    set((s) => {
      if (s.selectedItems.includes(name)) {
        return { selectedItems: s.selectedItems.filter((n) => n !== name) };
      }
      if (s.selectedItems.length >= ITEM_COMPARE_UI_MAX) return s;
      return { selectedItems: [...s.selectedItems, name] };
    }),
  setSelectedItems: (names) =>
    set({ selectedItems: [...new Set(names)].slice(0, ITEM_COMPARE_UI_MAX) }),
  removeItem: (name) => set((s) => ({ selectedItems: s.selectedItems.filter((n) => n !== name) })),
  clearItems: () => set({ selectedItems: [] }),

  compareScopeMode: 'multi',
  compareSelectedOutlets: [],
  compareSelectedArea: null,
  setCompareScopeMode: (mode) => set({ compareScopeMode: mode }),
  toggleCompareOutlet: (code) =>
    set((s) => {
      if (s.compareScopeMode !== 'multi') {
        // Pindah mode area → multi otomatis saat user memilih manual.
        return {
          compareScopeMode: 'multi',
          compareSelectedArea: null,
          compareSelectedOutlets: s.compareSelectedOutlets.includes(code)
            ? s.compareSelectedOutlets.filter((c) => c !== code)
            : s.compareSelectedOutlets.length >= COMPARE_UI_OUTLET_MAX
              ? s.compareSelectedOutlets
              : [...s.compareSelectedOutlets, code],
        };
      }
      return {
        compareSelectedOutlets: s.compareSelectedOutlets.includes(code)
          ? s.compareSelectedOutlets.filter((c) => c !== code)
          : s.compareSelectedOutlets.length >= COMPARE_UI_OUTLET_MAX
            ? s.compareSelectedOutlets
            : [...s.compareSelectedOutlets, code],
      };
    }),
  setCompareSelectedOutlets: (codes) =>
    set({
      compareScopeMode: 'multi',
      compareSelectedArea: null,
      compareSelectedOutlets: [...new Set(codes)].slice(0, COMPARE_UI_OUTLET_MAX),
    }),
  applyCompareAreaSelection: (area) =>
    set({
      compareScopeMode: 'area',
      compareSelectedArea: area,
      compareSelectedOutlets: [],
    }),
  clearCompareSelection: () =>
    set({ compareScopeMode: 'multi', compareSelectedOutlets: [], compareSelectedArea: null }),

  compareGroupMode: 'perItem',
  setCompareGroupMode: (v) => set({ compareGroupMode: v }),
  compareSortMode: 'total',
  setCompareSortMode: (v) => set({ compareSortMode: v }),
}));
