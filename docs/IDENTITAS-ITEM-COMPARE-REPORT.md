# IDENTITAS — BANDINGKAN ITEM (ITEM KHUSUS LINTAS RESTO/AREA)

**Tanggal**: 2026-12-15
**Branch**: `feat/identitas-item-compare`
**Permintaan user**: "jangan hanya item prioritas dong yang ditampilkan di tab identitas. Cari ide lainnya. kalau aku request bisa masukan item khusus jadi nanti bisa semacam compare gitu per area atau per resto yang aku pilih."

---

## 1. Masalah

Tab Identitas (mode tunggal maupun multi-outlet) hanya menampilkan **item prioritas** — item yang DIPILIH OTOMATIS oleh sistem:

| Tampilan | Seleksi otomatis | Konstanta |
|---|---|---|
| Bagian B — Kebiasaan Deviasi per Item | top-N urut frekuensi lalu total deviasi | `HABITS_TABLE_LIMIT` (15) |
| Bagian D — Benchmark per Item | top-N dari urutan tabel kebiasaan | `BENCHMARK_TOP_ITEMS` (8) |
| Multi-Outlet batch | UNION top-8 seluruh outlet terpilih | idem |

User tidak bisa menjawab pertanyaan bottom-up: *"Saya curiga item X (bukan item terbesar) — bagaimana perilaku item itu di resto-resto yang saya pilih, dibanding area masing-masing?"*

## 2. Solusi — view "Bandingkan Item"

Mode tampilan baru di tab Identitas (toggle di atas, sejajar cakupan): **Identitas Resto** (daftar per resto — existing) | **Bandingkan Item** (grid per item khusus — baru).

Kendali dibalik: **user memasukkan item** (autocomeplete nama persis data, multi-select, maks 12 — item APA PUN, tidak harus punya deviasi besar), lalu memilih cakupan **resto manual / satu area** (pola identik multi-outlet, maks 30 resto). Hasil = perbandingan kebiasaan + benchmark item tersebut lintas resto/area terpilih.

### Alur user

1. Pilih bulan + minggu (FilterBar — read-only, idem mode resto).
2. Toggle "Bandingkan Item".
3. Ketik nama item di ItemPicker (autocomplete `/api/item-search`, debounce 300ms) → centang → maks 12 item; chip item bisa dihapus satu-satu.
4. Pilih resto (multi picker) ATAU satu area (select) → maks 30.
5. Grid tampil: per item = satu blok; baris = outlet terpilih.
   - **Rollup area** otomatis saat baris mencakup ≥ 2 area (median total deviasi per area + jumlah resto "di atas jaringan") — jawab "compare per area".
   - Mode **Per resto** (toggle grid): blok per resto, baris = item terpilih — jawab "compare per resto yang aku pilih".
6. Sort baris: total deviasi / frekuensi / kode resto. Export Excel.

### Ide tambahan yang diimplementasikan (bukan sekadar tabel)

- **Rank blok** (#1..#3 tampil sebagai badge) — resto penyimpang terbesar per item langsung terlihat.
- **Badge vs jaringan** per sel: `Di atas jaringan` (merah) / `Sesuai` / `Di bawah` (hijau) / `Tidak terbanding` — derivasi sederhana outletAvg vs networkMedian untuk pembacaan manajemen (BUKAN verdict baru).
- **Sel "Data terbatas"** eksplisit — outlet yang tidak mencatat item itu tetap tampil sebagai baris (kekosongan = informasi; bukan baris hilang diam-diam, bukan "deviasi nol").
- **Keterbatasan epistemic**: item tanpa data di seluruh outlet (peringatan ejaan), satuan beda ANTAR outlet terpilih pada item sama (perbandingan lintas baris hanya valid dalam satuan sama), satuan beda pembanding (unitExcluded).

## 3. Arsitektur

### 3.1 Backend — `/api/identitas-resto/compare`

```
GET ?month=&week=&items=NAMA1|NAMA2&outlets=CODE1,CODE2&area=&kelompok=&pic=
```

Pipeline (jumlah round-trip KONSTAN terhadap jumlah item × outlet — tanpa N+1):

```
guard nama item (Item table) + guard outlet (Outlet table)  ← route, SEBELUM cache
   ↓ LOOKUP-REUSE (resolvedItems + outletIdentities diteruskan)
Q1 windowMonths (jendela same-week 12 bulan)                ← 1×
   ↓ paralel
B2 queryOutletItemPeriodsBatch(codes, week, monthKeys, itemIds)   ← grain outlet×item×bulan, DIFILTER item terpilih
Q4 queryNetworkItemAggs(filters, week, monthKeys, itemIds)        ← populasi pembanding SEMUA item terpilih sekali
   ↓
computeCompareResult (PURE) — per sel (item × outlet):
   · classifyItemHabit (mesin bagian B — DIPAKAI ULANG verbatim)
   · buildCompareBenchmarkCell (logika bagian D verbatim: median,
     FOCUS-EXCLUDE per sel, UNIT-SYNC, percentile, weak)
   · rank blok, vsNetwork, unitExcludedTotal, limitations
```

Invariant keluarga identitas dipertahankan verbatim: GRAIN-SYNC (Σ bertanda per bulan → ABS → Σ), UNIT-SYNC (satuanSig), FOCUS-EXCLUDE, COVERAGE-SPLIT (NULL ≠ nol), median bukan mean, benchmark area mengikuti area outlet SEL (perhitungan terpisah per pasangan — spec multi-outlet catatan B).

**Keputusan desain:**

1. **Item dipilih berdasarkan NAMA, bukan id.** Autocomplete klien bekerja pada nama (`/api/item-search` tidak mengembalikan id); idem kontrak `/api/item-trend` (`itemName` param). Guard: nama tak dikenal → 400 dengan pesan ejaan (compare tidak pernah diam-diam menganalisis sebagian item).
2. **Separator items = PIPE `|`, bukan koma.** Nama item bisa mengandung koma ("TEH BOTOL, 250ML"); pipe tidak muncul pada nama item (dan sudah dibersihkan dari input via `noControlChars`).
3. **`queryOutletItemPeriodsBatch` diperluas param `itemIds?` opsional** — filter SET-BASED pada query yang sama (satu sumber kebenaran SQL B2; omit = perilaku batch lama, backwards-compat penuh — test eksplisit).
4. **Tipe benchmark compare terpisah (`CompareBenchmarkCell`) dari `BenchmarkItemRow`** — semantik IDENTIK (median/FOCUS-EXCLUDE/UNIT-SYNC), bentuk beda: nullable satu tingkat (sel tanpa data outlet sendiri → null, bukan baris skip) + catatan satuan/LEMAH dinaikkan ke level blok (satu kalimat, bukan diulang 30× per sel).
5. **Cap 12 item** (`ITEM_COMPARE_MAX_ITEMS`) — kompromi keterbacaan grid (12 × 30 = 360 sel) vs kebebasan pilihan; nilai ikut cache key (`extra.items`).
6. **State compare TERPISAH dari state batch** (`useIdentitasCompareStore` vs `useIdentitasBatchStore`) — ganti view tidak membawa sisa seleksi lama (idem catatan D: perlindungan data lama); keduanya tab-lokal, tidak menyentuh `setArea()`/`setFocusOutlet()` global (catatan C).
7. **Invalidasi**: entri `'identitas-resto-compare'` ditambahkan di `aggregation-cache/invalidate.ts` (prefix-gap idem `'identitas-resto-batch'` — tidak tertutup `'identitas-resto\x1f'`). Sisi klien: hook key `['identitas-resto-compare', …]` otomatis ter-invalidasi oleh root `['identitas-resto']` yang sudah terdaftar (prefix-match TanStack).

### 3.2 Frontend

| File | Peran |
|---|---|
| `src/hooks/useIdentitasCompareStore.ts` | state tab-lokal: view toggle, item terpilih (cap 12), cakupan resto/area, kelompok per item/per resto, sort |
| `src/hooks/useIdentitasItemCompare.ts` | fetcher — queryKey daftar item+outlet TERURUT + filter; TANPA keepPreviousData (catatan D) |
| `src/components/dashboard/identitas-resto/ItemPicker.tsx` | popover multi-select + autocomplete (debounce 300ms, cap 12, grup "Terpilih" + "Hasil pencarian") |
| `src/components/dashboard/identitas-resto/ItemCompareBar.tsx` | bar cakupan: ItemPicker + resto pilihan / satu area + chip item + info jendela |
| `src/components/dashboard/identitas-resto/ItemCompareGrid.tsx` | grid hasil: blok per item (baris outlet + AreaRollupStrip) / per resto (baris item); CellRow 12 kolom; toolbar kelompok/sort/Excel |
| `src/components/dashboard/identitas-resto/index.tsx` | view toggle + dua pipeline independen (batch ∥ compare) + state early-return/error retry |

BUNDLE-SAFE (PRICE-1) dipertahankan: komponen klien hanya `import type` dari `shared.ts`; value-import hanya konstanta pure dari `shared.ts`.

### 3.3 Export Excel — `/api/identitas-resto/compare/export`

Cache key IDENTIK route compare (`route: 'identitas-resto-compare'` + `extra.w/outlets/items`) — export pasca-UI membaca entri cache hangat 30 menit (tanpa rekomputasi). Sheets: `PERBANDINGAN` (satu baris per pasangan item × resto — 29 kolom termasuk Status Data / vs Jaringan / LEMAH), `PER ITEM` (rollup per area), `INFO` hidden (metadata + keterbatasan + metodologi — aman re-import).

## 4. Guard chain route (idem batch — CONVENTIONS §1-4, AUDIT-002-EW-4)

rate-limit → zod strict (`identitasItemCompareQuerySchema`: items PIPE 1..12 + noControlChars + panjang per nama; outlets koma 1..30) → month/week/items/outlets required → month resolvable (400) → week valid (400) → SEMUA outlet ada (400) → **SEMUA nama item ada (400 + pesan ejaan)** → resolvePICOutletCodes → cache 30 menit dengan `extra.w + outlets + items` (WINDOW-SYNC-1 + SET-SYNC dua dimensi).

## 5. Verifikasi

- `tsc --noEmit` — bersih.
- `bun run lint` — 0 error (596 warning — seluruhnya baseline pola existing).
- `npx vitest run` — **1104/1104 tests pass** (dari 1037; +26 compare + 6 schema − overlap rename). Termasuk 26 test baru `identitas-resto-compare.test.ts`:
  - query layer: mapping bigint, filter itemIds fragment SET-BASED (helper rekursif tagged-template), backwards-compat tanpa itemIds, guard kosong;
  - pure compute: matriks penuh + sel data-terbatas TETAP tampil, determinisme, habit per sel (freq 2/2 KONSISTEN), FOCUS-EXCLUDE per sel, benchmark area per outlet sel, percentile/weak, vs jaringan, rank, unitExcludedTotal, limitations, window meta;
  - orchestrator: round-trip invariant (2 item × 2 outlet = 3 query — KONSTAN), LOOKUP-REUSE, dedup+sort, guard nama item/outlet tak dikenal, cap 12.
- Zona uji manual (checklist): lintas-area resto + item dengan satuan beda antar outlet; item tanpa data di seluruh outlet (400? tidak — sel data-terbatas + limitation ejaan); nama item typo (400 eksplisit); mode per resto; export Excel.

## 6. Yang TIDAK dilakukan (disengaja)

- **Tidak mengubah bagian A-F mode resto/multi-outlet** — keenam bagian + perhitungan tidak tersentuh; mode compare ADDITIF (view toggle).
- **Tidak menambah filter item ke FilterBar global** — item khusus adalah konsep tab Identitas mode compare saja (idem disiplin area-mode lokal; setArea/setFocusOutlet global tidak pernah ditulis).
- **Tidak membuat skor komposit** — idem spec D: hanya metrik mentah + median + persentil; badge `vs jaringan` adalah derivasi satu-kalimat dari dua angka yang sudah tampil, bukan verdict baru.
- **Tidak menggabungkan identitas lintas resto** — perhitungan per sel terpisah (spec B): benchmark median area mengikuti area outlet sel masing-masing.

## 7. Commit (bertahap)

| # | Commit | Isi |
|---|---|---|
| 1 | `583ed99` | backend — shared types + query itemIds + orchestrator + zod + route + invalidation |
| 2 | `1b1acb9` | UI — store + hook + ItemPicker + ItemCompareBar + ItemCompareGrid + view toggle section |
| 3 | `49718e1` | export Excel — route export + tombol Excel grid |
| 4 | `1f20d62` | tests — 26 test compare + 6 test schema (1104/1104) |
| 5 | (docs) | laporan ini |
