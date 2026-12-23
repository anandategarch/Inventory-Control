// ============================================================
//  settings-query-keys — the TWO DISTINCT TanStack Query keys that
//  fetch /api/settings (BUGHUNT-R10 / TEMUAN-C1)
//  --------------------------------------------------------
//  MASALAH: SettingsDialog (fetchSettings → bentuk A: response mentah
//  /api/settings { success, settings[], byCategory, categories }) dan
//  QuickSettings (fetchSettingsMap → bentuk B: { values, defaults })
//  sebelumnya BERBAGI satu queryKey ['settings']. Dua queryFn dengan
//  dua bentuk data pada SATU entri cache: `QueryObserver.setOptions`
//  meneruskan options observer yang terakhir re-render ke query
//  (queryObserver.ts), sehingga bentuk data di cache bergantung pada
//  siapa yang terakhir menembak. QuickSettings ter-mount permanen di
//  ~10 kartu; staleTime global providers.tsx = 30s. Urutan gagal nyata:
//  buka popover QuickSettings (bentuk B masuk cache) → tutup → buka
//  dialog Pengaturan dalam 30s → data masih "fresh" → tidak refetch →
//  `!data?.success` → cabang error merah "Gagal memuat pengaturan:
//  Error tidak diketahui" padahal API sehat.
//
//  FIX: dua kunci BERBEDA. Invalidasi kedua komponen tetap memanggil
//  invalidateQueries({ queryKey: ['settings'] }) — TanStack
//  prefix-matching membuat ['settings'] juga meng-invalidasi
//  ['settings','map'] (kontrak diuji di tests/lib/settings-query-keys).
//  Import-safe dari kedua komponen client — modul murni tanpa I/O.
// ============================================================

/** SettingsDialog — bentuk A (response mentah /api/settings). */
export const SETTINGS_DIALOG_QUERY_KEY = ['settings'] as const;

/** QuickSettings — bentuk B (peta { values, defaults }). */
export const SETTINGS_MAP_QUERY_KEY = ['settings', 'map'] as const;
