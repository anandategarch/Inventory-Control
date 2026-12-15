# IDENTITAS-MULTI-OUTLET-REPORT — Identitas Resto Multi-Outlet (Batch)

> Tanggal: 2026-12-10 · Cabang: `feat/identitas-multi-outlet` (dari `main` @ `6540ace`) · Target: **tab Identitas Resto** + pipeline server `/api/identitas-resto/batch`
> Permintaan pengguna: *"tab Identitas akan lebih berguna apabila bisa menampilkan banyak resto sekaligus"* — dua cara pemilihan (Multi Resto / Berdasarkan Area), daftar ringkasan dengan detail per resto yang bisa dibuka, batch API dengan optimasi query, pengelompokan/urutan/filter, export Excel.
> Sifat: **additive** — mesin komputasi keenam bagian A–F (`computeIdentitasResto`) dipakai ulang tanpa satu rumus diubah; endpoint tunggal `/api/identitas-resto` tetap; hook klien single-outlet dihapus (dead-code audit — nol pemanggil).

---

## 1. Ringkasan perubahan

| Tahap | Commit | Isi |
|---|---|---|
| P0 backend | `feat(identitas): batch API multi-outlet` | `/api/identitas-resto/batch` + query layer batch + orchestrator + 15 test |
| P0 frontend | `feat(identitas): UI multi-outlet …` | store tab-lokal, picker multi/area, daftar ringkasan + expand detail A–F, 20 test |
| P1 | `feat(identitas): P1 daftar multi-outlet …` | kelompok per area, urutan (anomali/kode/area), filter perlu perhatian |
| P2 | `feat(identitas): P2 export Excel …` | `/api/identitas-resto/batch/export` + tombol Excel |

## 2. Optimasi query (catatan teknis A — "jangan memanggil API lama berulang kali")

Pipeline TUNGGAL lama (5 query) dijalankan N kali? **Tidak** — batch tetap **6 round-trip berapa pun jumlah outlet (1–30)**:

| Query batch | Grain | Keterangan |
|---|---|---|
| B1 `queryOutletIdentities` | outlet | identitas N outlet SATU round-trip (guard route) |
| Q1 `queryWindowMonths` | bulan | jendela same-week **sekali untuk seluruh batch** |
| B2 `queryOutletItemPeriodsBatch` | outlet × item × bulan | Q2 diperluas GROUP BY outlet — kolom + ekspresi agregat identik |
| B3 `queryOutletPeriodsBatch` | outlet × bulan | Q3 diperluas: months CROSS JOIN outlets + LEFT JOIN agg/sales — bulan tanpa data tetap muncul per outlet |
| Q5 `queryNetworkOutlets` | outlet (scope filter) | **populasi scope filter PENUH sekali** — pembanding jaringan tidak menyusut karena user memilih beberapa resto |
| Q4 `queryNetworkItemAggs` | outlet × item | **SATU query untuk UNION item top-deviasi seluruh outlet** (itemId IN …) |

Semua invariant single-mode dipertahankan verbatim: GRAIN-SYNC (Σ bertanda per outlet×item×bulan → ABS → Σ bulan), UNIT-SYNC (satuanSig), COVERAGE-SPLIT (NULL ≠ nol), tanda konvensi Excel (negatif = LOSS).

## 3. Perhitungan terpisah per outlet (catatan teknis B)

`computeIdentitasResto` dipanggil **per outlet** dengan slice datanya — identitas TIDAK pernah digabung menjadi satu angka:

- **Benchmark median area mengikuti area outlet masing-masing** — Resto Jakarta dibandingkan populasi area Jakarta, bukan populasi Bandung (derive per `outlet.area` di compute — benar sejak single-mode; dipintem eksplisit di test `BENCHMARK AREA PER OUTLET`).
- **FOCUS-EXCLUDE per outlet** — populasi jaringan PENUH dikirim ke setiap pemanggilan compute; compute membuang outlet fokusnya sendiri (test: A1 membandingkan B2+C3; B2 membandingkan A1+C3).

## 4. State tab-lokal (catatan teknis C — "jangan mengubah FilterBar global")

`useIdentitasBatchStore` (zustand, terpisah dari `useDashboard`):

- `setArea()`/`setFocusOutlet()` global **tidak pernah dipanggil** dari tab Identitas — pilihan di sini tidak pernah mengubah kondisi tab Resto/tab lain.
- Mode `multi` = pilihan manual eksplisit; mode `area` = area terpilih, outlet efektif **resolusi LIVE** dari `/api/status` (menghormati kelompok/PIC global saat itu — store tidak menyimpan snapshot yang bisa usang).
- Scope populasi jaringan: mode area → area lokal; mode multi → area FilterBar global (idem semantics route tunggal).
- Deep-link `?tab=identitas&outlet=X` tetap hidup: seed **sekali** saat mount dari `focusOutlet` (kopling satu arah — focusOutlet berubah setelahnya tidak menimpa pilihan user).

## 5. Perlindungan data lama (catatan teknis D)

`useIdentitasRestoBatch` TANPA `keepPreviousData` — ganti seleksi = skeleton, bukan sisa daftar resto lama; race ganti-seleksi cepat tidak menyisakan data silang. `queryKey` memuat **daftar kode terurut** + bulan/minggu/area/kelompok/pic (mirror key server `extra.outlets` — `'A,B' == 'B,A'`).

## 6. Cache + invalidasi

- Route id `identitas-resto-batch`, TTL 30 menit (keluarga identitas), key: month/week/area/kelompok/pic + `extra.w` (WINDOW-SYNC-1) + `extra.outlets` (SET-SYNC — dua himpunan outlet tidak berbagi baris).
- **Entri invalidasi sendiri** `'identitas-resto-batch'` di `invalidate.ts` — prefix `identitas-resto\x1f` TIDAK mencakupnya (char setelah 'identitas-resto' adalah '-', bukan \x1f — kelas gap F1 peer-comparison-top-items).
- Route export **membaca entri cache yang sama** (key identik) — export pasca-UI tanpa rekomputasi; tanpa entri invalidasi baru (tidak menulis cache row ber-id lain).

## 7. Ringkasan daftar (tanpa skor komposit — spec §6)

`summary.ts` (PURE, client-safe) — `deriveOutletSummary` + `compareByAttention`:

| Level | Aturan (semua atas indikator existing — tanpa ambang baru) |
|---|---|
| `DATA_TERBATAS` | bulan berdata < 2 ATAU !narrative.cukupData |
| `PERLU_PERHATIAN` | ≥1 flag Z `HISTORICAL_HIGH` ATAU ≥1 item KONSISTEN |
| `WASPADA` | ≥1 flag Z `HISTORICAL_WARNING` ATAU ≥1 item BERULANG |
| `TIDAK_ADA_ANOMALI` | selainnya (cukup data) |

Urutan anomali: level → zHigh → zWarn → KONSISTEN → BERULANG → total deviasi → kode (deterministik). Indikator **tetap terpisah** di baris (chip kebiasaan/W-S-T/data, badge Z) — penyebab terbaca, bukan dicampur jadi satu skor.

## 8. Excel export (P2)

`/api/identitas-resto/batch/export` — guard chain + schema identik route batch; rate limit bucket EXPORT (10/min); exceljs dynamic import. Sheets: `RINGKASAN` (urut anomali — modul summary yang sama dengan UI), `NARATIF`, `KEBIASAAN`, `BENCHMARK`, `WST`, `INFO` hidden (metadata + metodologi; aman re-import — idem export-db BUG-INFO-REIMPORT-9).

## 9. File baru / diubah

**Baru**: `query.ts` +B1/B2/B3 · `batch.ts` (orchestrator) · `summary.ts` (pure) · `route.ts` batch · `route.ts` export · `useIdentitasRestoBatch.ts` · `useIdentitasBatchStore.ts` · `MultiOutletPicker.tsx` · `BatchScopeBar.tsx` · `IdentitasBatchList.tsx` · `tests/queries/identitas-resto-batch.test.ts` (15) · `tests/queries/identitas-resto-summary.test.ts` (20).
**Diubah**: `shared.ts` (+konstanta/tipe batch) · `index.ts` barrel · `validation/analysis.ts` (+schema) · `invalidate.ts` (+entri) · `identitas-resto/index.tsx` (rewrite section) · `IdentitasRestoTab.tsx` (komentar).
**Dihapus**: `useIdentitasResto.ts` (dead-code — hook klien single-outlet, nol pemanggil setelah UI beralih batch; endpoint server tunggal TETAP ada).

## 10. Verifikasi

- `npx tsc --noEmit` — bersih.
- `bun run lint` — 0 error (warning sisa = kelas false-positive `no-unused-vars` TYPE-position, sama dengan baseline house).
- `bun run test` — **1072/1072 PASS** (1037 baseline + 35 baru), tanpa satu test lama diubah.
- CI GitHub (`ci.yml`): tsc + lint + test dengan DATABASE_URL placeholder — hijau lokal.

## 11. Yang TIDAK berubah

| Lapisan | Bukti |
|---|---|
| Rumus A–F (`compute.ts`) | tidak ada satu baris compute yang diubah — mesin dipakai ulang |
| Endpoint tunggal `/api/identitas-resto` | tetap (kontrak server; guard + cache-nya utuh) |
| FilterBar global / store dashboard | hanya DIBACA (periode + scope populasi) — tidak pernah ditulis dari tab ini |
| Kontrak warna §15 | red=urgent, amber=tekanan, emerald=baik, zinc=data kurang |
| ErrorBoundary per-seksi detail | tetap — satu seksi rusak ≠ daftar mati |
| Semantik NULL ≠ nol ('–') | tetap di semua render turunan |
