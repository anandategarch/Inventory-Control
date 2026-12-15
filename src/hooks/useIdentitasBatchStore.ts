'use client';

// ============================================================
//  useIdentitasBatchStore — state cakupan TAB Identitas (khusus)
//  --------------------------------------------------------
//  Spec multi-outlet catatan teknis C: pemilihan multi-resto/area
//  adalah state KHUSUS tab Identitas — TIDAK memakai setArea()/
//  setFocusOutlet() store global (setArea mengosongkan focusOutlet
//  dan mengubah tab Resto + tab lain; user memilih cakupan di sini
//  tidak boleh mengubah kondisi tab lain). Store global hanya
//  dibaca (monthLabel/currentWeek/area/kelompok/pic untuk scope
//  populasi — konsisten tab Waste/Peer) — tidak pernah ditulis
//  dari tab ini.
//
//  Catatan D (perlindungan data lama): hook query batch TIDAK
//  memakai keepPreviousData; queryKey memuat daftar kode terurut +
//  periode + filter. Store ini hanya seleksi — ganti seleksi =
//  key baru = skeleton, bukan sisa resto lama.
//
//  Deep-link: page.tsx mem-restore ?outlet= → focusOutlet. Tab
//  identitas membacanya SEKALI saat mount (jika seleksi masih
//  kosong) sebagai seed — tanpa kopling berkelanjutan (focusOutlet
//  berubah setelahnya TIDAK menimpa pilihan user di sini).
// ============================================================

import { create } from 'zustand';

export type IdentitasScopeMode = 'multi' | 'area';
export type IdentitasSortMode = 'anomaly' | 'code' | 'area';

interface IdentitasBatchStore {
  /** Mode cakupan: pilih manual beberapa resto, atau satu area
   *  (seluruh resto di dalamnya). */
  scopeMode: IdentitasScopeMode;
  /** Kode outlet terpilih manual (mode 'multi' HANYA — pilihan
   *  eksplisit user; area mode tidak menyimpan snapshot kode,
   *  outlet efektifnya diresolusi live oleh section). */
  selectedOutlets: string[];
  /** Area terpilih (mode 'area') — label untuk konteks UI. Outlet
   *  efektif area mode DIRESOLUSI LIVE oleh section dari data status
   *  terbaru (menghormati kelompok/PIC global saat itu) — store
   *  tidak menyimpan snapshot kode yang bisa usang. */
  selectedArea: string | null;

  // Preferensi tampilan daftar (P1):
  /** Hanya tampilkan outlet PERLU_PERHATIAN/DATA_TERBATAS. */
  onlyAttention: boolean;
  /** Kelompokkan baris per area (header area). */
  groupByArea: boolean;
  /** Urutan daftar. */
  sortMode: IdentitasSortMode;
  /** Outlet yang detailnya terbuka (expand/collapse). */
  expandedOutlets: string[];

  setScopeMode: (mode: IdentitasScopeMode) => void;
  /** Toggle satu kode (mode multi). Idempotent terhadap duplikat. */
  toggleOutlet: (code: string) => void;
  /** Set pilihan manual penuh (mode multi — dipakai init/deep-link). */
  setSelectedOutlets: (codes: string[]) => void;
  /** Terapkan pilihan area (mode area — hanya label area; outlet
   *  efektif diresolusi live oleh section). */
  applyAreaSelection: (area: string) => void;
  clearSelection: () => void;

  setOnlyAttention: (v: boolean) => void;
  setGroupByArea: (v: boolean) => void;
  setSortMode: (v: IdentitasSortMode) => void;
  toggleExpanded: (code: string) => void;
  collapseAll: () => void;
}

/** Batas permintaan batch — sama dengan IDENTITAS_BATCH_MAX_OUTLETS
 *  (nilai konstanta server; disalin di sini supaya store tetap
 *  zero-import client-safe murni — import nilai dari shared.ts juga
 *  aman, tapi simetri angka diuji di test). */
export const IDENTITAS_BATCH_UI_MAX = 30;

export const useIdentitasBatchStore = create<IdentitasBatchStore>((set) => ({
  scopeMode: 'multi',
  selectedOutlets: [],
  selectedArea: null,

  onlyAttention: false,
  groupByArea: false,
  sortMode: 'anomaly',
  expandedOutlets: [],

  setScopeMode: (mode) => set({ scopeMode: mode }),
  toggleOutlet: (code) =>
    set((s) => {
      if (s.scopeMode !== 'multi') {
        // Pindah mode area → multi otomatis saat user memilih manual.
        return {
          scopeMode: 'multi',
          selectedArea: null,
          selectedOutlets: s.selectedOutlets.includes(code)
            ? s.selectedOutlets.filter((c) => c !== code)
            : s.selectedOutlets.length >= IDENTITAS_BATCH_UI_MAX
              ? s.selectedOutlets
              : [...s.selectedOutlets, code],
        };
      }
      return {
        selectedOutlets: s.selectedOutlets.includes(code)
          ? s.selectedOutlets.filter((c) => c !== code)
          : s.selectedOutlets.length >= IDENTITAS_BATCH_UI_MAX
            ? s.selectedOutlets
            : [...s.selectedOutlets, code],
      };
    }),
  setSelectedOutlets: (codes) =>
    set((s) => ({
      scopeMode: 'multi',
      selectedArea: null,
      selectedOutlets: [...new Set(codes)].slice(0, IDENTITAS_BATCH_UI_MAX),
      // Seleksi baru = detail lama tidak relevan — tutup semua
      // (jangan biarkan expand outlet yang tak lagi dipilih).
      expandedOutlets: s.expandedOutlets.filter((c) => codes.includes(c)),
    })),
  applyAreaSelection: (area) =>
    set({
      scopeMode: 'area',
      selectedArea: area,
      selectedOutlets: [],
      expandedOutlets: [],
    }),
  clearSelection: () =>
    set({ scopeMode: 'multi', selectedOutlets: [], selectedArea: null, expandedOutlets: [] }),

  setOnlyAttention: (v) => set({ onlyAttention: v }),
  setGroupByArea: (v) => set({ groupByArea: v }),
  setSortMode: (v) => set({ sortMode: v }),
  toggleExpanded: (code) =>
    set((s) => ({
      expandedOutlets: s.expandedOutlets.includes(code)
        ? s.expandedOutlets.filter((c) => c !== code)
        : [...s.expandedOutlets, code],
    })),
  collapseAll: () => set({ expandedOutlets: [] }),
}));
