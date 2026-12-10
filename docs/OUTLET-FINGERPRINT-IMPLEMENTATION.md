# OUTLET-FINGERPRINT-IMPLEMENTATION — Identitas Resto (Restaurant Operational Identity)

> Tanggal: 2026-12-10 · Cabang: `feature/outlet-fingerprint` · Tab: **Identitas** (ke-8, shortcut keyboard `8`)
> Fitur: "IDENTITAS RESTO" — sidik jari operasional satu outlet lintas periode: kebiasaan deviasi per item, profil Waste/Susut/Trial, benchmark vs resto lain, habit vs anomaly, dan evolusi karakteristik.
> Dokumen ini adalah dokumentasi implementasi lengkap (13 seksi) sekaligus bukti verifikasi.
> **⚠️ UPDATE KOREKSI (2026-12-10, audit PR #2)**: metodologi telah dikoreksi di 6 titik
> (FOCUS-EXCLUDE, GRAIN-SYNC, UNIT-SYNC, ITEM-ID, COVERAGE-SPLIT, POPLIT-SPLIT) —
> lihat **`OUTLET-FINGERPRINT-CORRECTION-REPORT.md`**. Bagian 3/5/6/8 di bawah
> sudah ditulis ulang sesuai metodologi yang benar; bagian lain yang belum disentuh
> tetap berlaku.

---

## 1. Tujuan

Menjawab pertanyaan manajemen yang TIDAK terjawab oleh tab yang sudah ada (semuanya snapshot satu periode):

- "Apa karakter khas resto ini?" — item mana yang selalu menyimpang (bukan hanya bulan ini), arahnya apa, dan seberapa konsisten.
- "Air mineral 10 botol itu besar atau normal?" — dibandingkan dengan resto lain untuk item dan satuan yang sama (median, bukan mean).
- "Bulan ini aneh, atau memang sudah biasanya begitu?" — memisahkan KEBIASAAN (deskriptif, lintas periode) dari ANOMALI (Z-Score vs riwayat sendiri).
- "Karakter resto ini memburuk atau membaik?" — evolusi arah, item deviator utama, dan W/S/T per bulan.

Semua output **rule-based** — TIDAK ada LLM/API AI eksternal. Narasi = fungsi murni dari angka agregat yang terverifikasi (bagian A).

## 2. Struktur Halaman

Tab baru **Identitas** ditambahkan pada strip tab DEEP ANALYSIS yang ada (nilai `identitas`, ikon `Fingerprint`, shortcut `8`), mengikuti arsitektur tab yang berlaku:

- `TabsContent forceMount` + `data-[state=inactive]:hidden` (keep-alive) + gate `visitedTabs` (konten baru mount saat kunjungan pertama — PERF H-8 QW3).
- Lazy chunk: `src/components/dashboard/tabs/IdentitasRestoTab.tsx` → `dynamic(import('…/identitas-resto'), { ssr:false })`.
- Deep-link URL yang sudah berlaku bekerja tanpa perubahan: `?tab=identitas&outlet=B.1001.MLGPAR` (whitelist `VALID_TABS` + efek restore `?outlet=` page.tsx).

**Filter — SATU SUMBER STATE dengan tab Resto (tidak ada filter kedua):**

| Filter | Sumber | Perilaku |
|---|---|---|
| Outlet | `focusOutlet` (Zustand store) — field yang SAMA dengan picker tab Resto | Single-select `string \| null`, default null → kartu "Pilih outlet" |
| Periode | `monthLabel` + `currentWeek` (setter atomik `setPeriod`) | Mengikuti FilterBar global |
| Area/Kelompok/PIC | `area` / `kelompok` / `pic` (FilterBar global) | Menyempitkan populasi jaringan benchmark (konsisten tab Waste/Peer) |
| URL | `?tab=` dan `?outlet=` via `replaceState` (pola UX-P0-3) | Sinkron dua arah otomatis |

Detail perilaku picker: `setFocusOutlet(code)` memaksa `activeTab:'resto'` (desain lama semua fokus outlet); tab ini langsung memanggil `setActiveTab('identitas')` setelahnya — pola restore yang sama dengan `SavedViews.tsx`, jadi memilih outlet DI SINI tidak "menarik" user pindah tab. Opsi picker = cache `useStatus` + konsistensi area/PIC/kelompok yang sama dengan picker Resto (`BUG-FE-2`).

**Enam bagian (A–F)** dirender dari SATU payload `/api/identitas-resto` (satu request per kombinasi filter):

| Bagian | Kartu | Isi |
|---|---|---|
| A | Ringkasan Karakteristik | Narasi rule-based + chip jenis (KEBIASAAN/WST/BENCHMARK/ANOMALI/KETERBATASAN) |
| B | Kebiasaan Deviasi per Item | Tabel: Item · Frekuensi · Cakupan Data · Rata-rata · Total · Arah Dominan · Konsistensi · Tren · Kategori |
| C | Profil Waste / Susut / Trial | Tiga sub-blok independen + blok Trial vs Jaringan |
| D | Benchmark per Item (Unit Sama) | Outlet vs median area/jaringan + persentil + n pembanding + bendera LEMAH |
| E | Habit vs Anomaly (Z-Score Historis) | 4 metrik outlet + Z per 2 kebiasaan teratas |
| F | Perubahan Karakteristik per Periode | Timeline bulanan: arah, top deviator, bar W/S/T, tren |

## 3. Sumber Data

Lima query set-based (GROUP BY) — semua di DB, **tanpa N+1**, tanpa baris mentah ke klien (`src/lib/queries/identitas-resto/query.ts`):

| Query | Grain | Isi |
|---|---|---|
| Q1 `queryWindowMonths` | bulan | Bulan dengan weekLabel terpinned, `monthKey <= bulan berjalan`, terbaru dulu `LIMIT 12` (idiom `monthWindowBound` waste/network) |
| Q2 `queryOutletItemPeriods` | item × bulan (outlet fokus) | Σ qtyDeviasi bertanda, Σ qtyLossSurplus bertanda, Σ\|qty/BOM\| W/S/T, COUNT baris, **`satuanSig`** — signature satuan DISTINCT per item×bulan ('' = semua NULL; UNIT-SYNC) |
| Q3 `queryOutletPeriods` | bulan (outlet fokus) | lossNominal/surplusNominal (idiom `dashboard.ts`), Σ\|nominal\| W/S/T, Σ\|qtyDeviasi\|, Σ\|qtyBom\|, Σ\|nominalDeviasi\| + LEFT JOIN MODE sales (`OutletPeriodSales`) + **`wasteCovered/susutCovered/trialCovered`** (BOOL_OR non-NULL — COVERAGE-SPLIT: NULL ≠ nol) |
| Q4 `queryNetworkItemAggs` | outlet × item (SELURUH scope) | `itemId IN (top-8 deviasi outlet)` — SATU round-trip; **GRAIN-SYNC**: CTE `per_month` menjumlah Σ qtyDeviasi BERTANDA per (outlet×item×bulan) dulu, baru ABS per bulan, baru Σ lintas bulan; **`satuanSig`** per outlet×item (signature satuan DISTINCT seluruh jendela) |
| Q5 `queryNetworkOutlets` | outlet (seluruh scope) | Σ\|nominal\| W/S/T, Σ\|qtyDeviasi\|, Σ\|qtyBom\|, bulan aktif, Σ MODE sales, **`trialCovered`** (≥1 baris nominalTrial non-NULL — syarat populasi Trial-to-Sales) |

Urutan eksekusi: Q1 → (Q2 ∥ Q3 ∥ Q5) → Q4 → compute. Tiga round-trip paralel + satu lanjutan. Identitas outlet dari guard route **diteruskan ke orchestrator** (`outletIdentity` — LOOKUP-REUSE: tanpa SELECT Outlet ganda).

## 4. Definisi Tiap Metrik

Mengikuti definisi yang SUDAH ADA (tidak ada definisi baru yang bertentangan):

- **Deviasi (GROSS)** = `qtyDeviasi` bertanda (`definitions.ts:52`; negatif = LOSS, positif = SURPLUS — konvensi Excel, tersurat schema line 105).
- **NET** = `qtyLossSurplus` bertanda; arah per periode = `computeDirection(nls, qtyDeviasi)` — **engine lama dipakai ulang** (NET dulu, fallback GROSS; `metrics/deviation.ts:36`).
- **lossNominal** = Σ\|NLS\| atas baris NLS<0 (idiom `queries/dashboard.ts:18`); surplusNominal = Σ NLS atas baris NLS>0.
- **Waste/Susut/Trial** = kolom Excel tersimpan NEGATIF; semua agregasi membungkus `ABS()` (idiom `waste/network/query.ts`). Nominal = Rp; qty = satuan item (`satuan`) — **tidak pernah dijumlahkan lintas satuan**.
- **Sales** = MODE `nominalSales` per (outlet, monthLabel, weekLabel) dari `OutletPeriodSales` (DB-06).
- **DEV/BOM** = Σ\|qtyDeviasi\| ÷ Σ\|qtyBom\| (rumus DEV_BOM agregat lama, `definitions.ts:33` — bukan rata-rata persentase per baris).
- **Total deviasi per item** = Σ\|Σ qtyDeviasi per bulan\| — abs-each-then-sum (konvensi BUG-2-9). Grain ini SAMA untuk outlet fokus dan pembanding (GRAIN-SYNC, koreksi PR #2).
- **Satuan (signature)** = `satuanSig` — DISTINCT satuan terurut abjad join `|`; '' = semua NULL. Pembanding sah hanya bila signature IDENTIK dengan outlet fokus (UNIT-SYNC). Identitas item = **itemId** (nama boleh kembar — ITEM-ID).

## 5. Formula Perhitungan Karakteristik

Semua di `compute.ts` (murni, tanpa DB, tervalidasi 90 test setelah koreksi PR #2):

- **Frekuensi** = jumlah bulan (same-week) dengan \|Σ qtyDeviasi\| > 0.
- **Cakupan data** = jumlah bulan dengan baris (`rowCount > 0`).
- **Rata-rata deviasi** = total deviasi ÷ frekuensi (rata-rata saat MENYIMPANG; null bila frekuensi 0).
- **Konsistensi** = frekuensi ÷ cakupan × 100%.
- **Arah dominan**: per periode dihitung `computeDirection(nls, qtyDev)`; saham arah terbesar ≥ 75% → arah itu; dua arah sama kuat → FLUKTUATIF; tanpa periode beryarah (NET 0 semua) → null.
- **Tren** (`halfRatioTrend`): rasio mean paruh akhir ÷ paruh awal atas |deviasi| periode berviasi; **ambang 1,1 / 0,9 disalin dari trend `metrics/historical.ts`** (DETERIORATING/IMPROVING).
- **Profil W/S/T** (COVERAGE-SPLIT — koreksi PR #2): total = Σ\|nominal\| **hanya dari bulan covered** (≥1 baris nilai metrik non-NULL); frekuensi = bulan **covered** dengan nominal > 0; `monthsCovered` ≠ `monthsWithData` (bulan berdata tapi kolom metrik kosong ≠ nol — pipeline import `toNum`: sel kosong → NULL); kontributor terbesar = item dengan Σ\|nominal\| maksimum; vs bulan sebelumnya = bulan **covered** terakhir vs sebelumnya; saham explained = total ÷ Σ(w+s+t). Periode non-covered tampil sebagai **“–”** (bukan 0 palsu).
- **Dominan W/S/T**: `classifyFingerprintClass(shareW, shareS, shareT)` — **fungsi lama dipakai ulang** dari `waste/waste-top-items/fingerprint.ts` (max-saham, tie-break W>S>T, explained 0 → null "TANPA EXPLAINED").

## 6. Definisi Periode & Denominator

- **Satu "periode" = satu bulan pada weekLabel terpinned** (disiplin snapshot kumulatif MTD — `historical-baseline.ts`: WEEK adalah snapshot kumulatif; satu-satunya perbandingan sah adalah weekLabel SAMA lintas bulan). W4 vs W2 TIDAK PERNAH dibandingkan/dijumlahkan.
- **Jendela** = ≤ 12 bulan (nilai `DEEP_REPORT_WINDOW_MONTHS` — jalur laporan-dalam; 5 bulan interaktif tidak cukup untuk "kebiasaan"). Bulan tanpa data pada week itu tidak masuk jendela (Q1 join ke InventoryRecord).
- **Periode tanpa data TIDAK dihitung deviasi nol**: cakupan/frekuensi hanya dihitung dari bulan dengan baris; timeline menampilkan "Tidak ada data" untuk bulan kosong (bukan angka 0).
- **Denumerator sah (diperbarui koreksi PR #2)**: benchmark per item hanya atas **resto PEMBANDING** (≠ outlet fokus — FOCUS-EXCLUDE) dengan `periods > 0` **DAN `satuanSig` identik** (UNIT-SYNC); pembanding beda satuan dihitung di `unitExcluded` (eksplisit, tidak digabung paksa). **Dua populasi trial terpisah (POPLIT-SPLIT)**: saham trial = pembanding dengan explained (w+s+t) > 0; trial/sales = pembanding dengan sales > 0 **DAN `trialCovered`** (punya data trial — NULL ≠ nol). Dev/BOM null bila Σ\|qtyBom\| = 0 (konvensi orphan rate-league).
- **Syarat verdict trial**: populasi saham ≥ 5 **DAN** trial outlet fokus terbukti (`monthsCovered > 0`) — tanpa data trial, "0%" adalah ketidaktahuan → TIDAK_TERBANDING, bukan DI_BAWAH.
- Empat status dibedakan eksplisit: **tanpa data** (bulan tanpa baris) / **kolom kosong** (ada baris, nilai metrik NULL — covered=false, ≠ nol) / **nilai 0** (covered, nominal 0) / **belum cukup** (coverage < 2 atau baseline Z < runtime min) / **tidak valid** (BOM 0 → devBom null).

## 7. Aturan Klasifikasi (Kebiasaan per Item)

Ambang — SEMUA berbasis aturan yang sudah ada, tidak ada ambang baru tanpa dasar:

| Konstanta | Nilai | Dasar |
|---|---|---|
| `HABIT_MIN_COVERAGE` | 2 | n≥2 — minimum statistik deskriptif (satu titik bukan pola; sama dengan syarat pasangan pertama persistence.ts) |
| `DIRECTION_DOMINANT_SHARE` | 0,75 | mayoritas kuat 3/4 (satu angka mendefinisikan "dominan" dan "konsisten" — tidak bisa bertentangan) |
| `KONSISTEN_FREQ_SHARE` | 0,75 | idem |
| `TREND_MENINGKAT/MEMBAIK_RATIO` | 1,1 / 0,9 | disalin dari trend metrics/historical.ts |

Urutan keputusan `classifyItemHabit`:

1. cakupan < 2 → **BELUM_CUKUP_DATA**
2. frekuensi = 0 → item BERSIH (bukan baris tabel; dihitung di ringkasan "n item bersih tanpa deviasi")
3. frekuensi = 1 → **SEKALI**
4. saham arah dominan < 0,75 → **FLUKTUATIF**
5. satu arah dominan DAN frekuensi ÷ cakupan ≥ 0,75 → **KONSISTEN**
6. sisanya → **BERULANG** (berulang tapi belum mendominasi; termasuk arah belum jelas saat NET = 0 semua)

Tren (MENINGKAT/MEMBAIK/STABIL/TIDAK_TERSEDIA) adalah kolom terpisah — semua 7 label spec muncul; alasan klasifikasi per baris tersedia di atribut `alasan` (hover badge).

## 8. Perhitungan Benchmark

- Scope: **item yang sama (identitas = itemId)**, satuan yang sama (**signature identik** — perbandingan qty lintas satuan tidak pernah dilakukan; pembanding beda satuan → `unitExcluded` + `unitNote`, tidak digabung paksa).
- Metrik per outlet×item: `avgPerPeriod = Σ|Σ qtyDeviasi/bulan| ÷ bulan dengan data` (GRAIN-SYNC — peer diagregasi pada grain yang sama dengan outlet fokus) dan `devBom = Σ|Σ qtyDeviasi/bulan| ÷ Σ|qtyBom|` (ternormalisasi terhadap pemakaian teoretis; absolut + ternormalisasi keduanya disertakan).
- **Median, bukan mean** (anti-outlier; preseden rate-league/peer-track-record). **FOCUS-EXCLUDE (koreksi PR #2): outlet fokus TIDAK PERNAH masuk populasi** median area/jaringan, jumlah pembanding, persentil, maupun threshold LEMAH — membandingkan diri dengan diri = bias ke median. Median area = atas resto pembanding **area outlet fokus** (`Outlet.area`); median jaringan = atas SELURUH scope filter (area/kelompok/PIC aktif — konsisten tab Waste).
- **n pembanding selalu ditampilkan** (area/scope, satuan sama) + **persentil** = % resto pembanding yang lebih RENDAH dari outlet ini.
- **Pembanding < 5 → LEMAH** (bendera baris + catatan; dasar `WASTE_RATE_LEAGUE_MIN_OUTLETS = 5` — "di bawah 5, robust-stat adalah aritmetika, bukan bukti"). Epistemic label: TERUKUR / INDIKASI.
- **TIDAK ada skor komposit** — hanya metrik mentah + median + persentil (spec D).
- Trial relatif jaringan: saham trial outlet vs **median** saham trial jaringan × faktor 1,5 (`BENCHMARK_AREA_FACTOR` lama) → DI_ATAS/SESUAI/DI_BAWAH/TIDAK_TERBANDING; sekunder trial/sales atas populasi **sales > 0 DAN trialCovered** (POPLIT-SPLIT — median tidak pernah ditekan 0 palsu oleh outlet yang tidak mengisi kolom trial).

## 9. Deteksi Habit vs Anomaly

- **Engine Z-Score historis LAMA dipakai ulang**: `computeZScore` dari `metrics/historical.ts` dipanggil langsung (abs magnitude, stddev sampel N-1, exclude bulan berjalan, ambang runtime `HISTORICAL_ZSCORE_WARN/HIGH/MIN_WEEKS` dari `getRuntimeThresholds()` — settings yang sama dengan tab Historical). **Rule engine TIDAK disalin**; tidak ada rule baru.
- Baseline = bulan-bulan SEBELUM bulan berjalan pada weekLabel terpinned (pin same-week). **Koreksi PR #2 (COVERAGE-SPLIT)**: baseline Waste/Susut/Trial hanya dari bulan **covered** (kolom kosong ≠ nol — bukan titik 0 palsu); Deviasi (Nominal) dari semua bulan berdata.
- Metrik: Deviasi (Nominal), Waste, Susut, Trial (Rp) + Z per 2 kebiasaan teratas (|Σ qtyDeviasi| per bulan).
- Status per baris: NORMAL / HISTORICAL_WARNING / HISTORICAL_HIGH / **INSUFFICIENT** (baseline < minWeeks → "Belum cukup data", z = null — tidak dipaksa jadi angka) / HOMOGEN (stddev 0, bukan z = 0) / TANPA_NILAI (bulan berjalan tanpa data).
- **Pembedaan epistemic eksplisit**: bagian B/C = karakteristik deskriptif ("biasanya begini"); bagian E = anomali statistik vs riwayat sendiri. Disclaimer tampil di kartu: *"Z-Score … indikasi statistik, BUKAN penilaian kepatuhan SOP."*

## 10. Strategi Performa

- **Agregasi 100% di DB** (5 GROUP BY, set-based). Q4 memakai `itemId IN (top-8)` — satu round-trip untuk semua benchmark (bukan per item → tanpa N+1).
- **Tidak ada baris mentah ke klien** — payload hasil ≈ 12 KB (outlet benchmark 50 resto, 6 bulan, 14 item, 16.576 record sumber).
- **Tab lazy + visited-gating** (H-8 QW3): nol biaya sampai kunjungan pertama; keep-alive setelahnya.
- **Top-N**: tabel kebiasaan Top-15 (`HABITS_TABLE_LIMIT`) + tombol tampilkan semua; benchmark dibatasi 8 item (`BENCHMARK_TOP_ITEMS`); naratif hanya top-1 + agregat.
- **Anti-data-sisa saat ganti filter cepat**: query key memuat SEMUA param (outlet/bulan/minggu/area/kelompok/pic) → ganti filter = key baru; **TANPA `keepPreviousData`** (sengaja, beda tab lain) → layar kembali ke skeleton, data outlet LAMA tidak pernah tampil saat outlet baru dimuat (diverifikasi browser: 300 ms setelah ganti outlet, tidak ada teks outlet lama). AbortController 90 s membatalkan fetch menggantung.
- **Index DB**: seluruh query memakai index yang SUDAH ADA — `@@index([outletId, weekId])`, `@@index([monthLabel, weekLabel, outletId])`, `@@index([weekLabel, monthLabel, outletId, itemId])`, `@@index([area, weekId])`. **Tidak ada index baru** (semuanya ter-covering; menambah index tanpa bukti dilarang spec).

**Bukti ukur (embedded PostgreSQL lokal, 16.576 record, 50 outlet, jendela 6 bulan, outlet B.1001.BDGPAR):**

| Ukuran | Nilai |
|---|---|
| Respons cold (compute penuh, cache miss) | **56–70 ms** (`curl time_total`) |
| Respons cached (AggregationCache hit) | **≈ 11 ms** |
| Payload | **≈ 12 KB** (12.091 B) |
| Query DB per request | **5 set-based** (3 paralel + 1 lanjutan + guard), 0 N+1 |
| Tab cost sebelum kunjungan pertama | **0** (lazy + visited-gating) |

## 11. Cache & Invalidation

- **Server**: `withCacheAndDedup` TTL **30 menit** (keluarga scan multi-bulan berat — waste-series/waste-rate-league), key `buildCacheKey({ route:'identitas-resto', month, week, area, kelompok, outletCode, pic, extra:{ w: 12 } })` — **semua** param yang memengaruhi hasil + versi jendela (`extra.w`, aturan WINDOW-SYNC-1: dua jendela tidak pernah berbagi baris). SWR bawaan (`swr.ts`): hit stale → kembalikan stale + recompute background.
- **Invalidation**: route id `'identitas-resto'` TERDAFTAR di `aggregation-cache/invalidate.ts` (semua mutasi: ingest/upload/delete/settings/PIC/migrate → `invalidateAnalysisCache` menghapus prefiks `identitas-resto␟`). Root klien `['identitas-resto']` TERDAFTAR di `lib/query-invalidation.ts` (semua dialog mutasi + refresh → invalidateAllData) — DOCSYNC-1-B/AUDIT-E E1 dicegah dari lahirnya.
- **Klien**: staleTime 5 menit, gcTime 10 menit, retry 1, `refetchOnWindowFocus:false` (konvensensi PAKET A / usePriceAnalysis).

## 12. Batasan Data

Terverifikasi & dieksplisitkan di UI (chip KETERBATASAN + footer "Keterbatasan data"):

- Bulan dengan data < jendela maksimum → "Jendela data baru N bulan (maks 12) — klasifikasi kebiasaan bisa berubah."
- Data < 2 bulan → kalimat "Data belum cukup untuk menggambarkan karakteristik stabil" + `cukupData=false`.
- Pembanding benchmark < 5 → baris diberi bendera LEMAH + note kartu; benchmark lemah juga muncul di narasi.
- Trial vs jaringan lemah → "populasi pembanding kecil".
- Disiplin same-week selalu dicantumkan ("Semua metrik memakai snapshot kumulatif MTD pada weekLabel yang sama lintas bulan").
- Catatan epistemic: klasifikasi fingerprint = **pola, bukan akar masalah**; trial-abuse = INDIKASI (semantik akun trial belum terverifikasi — konvensi W11); Z-Score = anomali statistik, bukan penilaian SOP.

## 13. Hasil Pengujian

**Semua dijalankan nyata pada cabang `feature/outlet-fingerprint` (bukan diklaim):**

| Gerbang | Perintah | Hasil |
|---|---|---|
| Unit + integration (Vitest) | `bun run test` | **1037/1037 PASS** (1004 sebelum koreksi + 33 baru/diperluas koreksi PR #2 — lihat `OUTLET-FINGERPRINT-CORRECTION-REPORT.md`) |
| TypeScript | `bunx tsc --noEmit` | **CLEAN** (0 error) |
| ESLint | `bun run lint` | **0 error** (496 warning — seluruhnya house-style kelas yang sama dengan file lama: non-null assertion route/test, unused `tx` mock) |
| Production build | `bunx next build --turbo` | **✓ Compiled successfully** — route `/api/identitas-resto` terdaftar |
| API guards (curl) | — | 400: param wajib · minggu tidak valid · outlet tidak ada · bulan tak valid (zod) — **semua terverifikasi** |
| Browser E2E (agent-browser, data 16.576 record / 50 outlet) | — | Lihat bawah |

**Lingkungan verifikasi**: PostgreSQL 17 embedded (localhost:5433), seed 50 outlet × 14 item × 6 bulan × 4 minggu (16.576 record + 1.184 baris sales), 5 outlet pola sengaja (kronis defisit / trial-heavy / susut-heavy / uploader jarang / item fluktuatif).

**Skenario browser yang lulus:**

1. Tab Identitas muncul di strip, klik → NoOutletCard + picker tersemat (50 opsi, difilter konsisten).
2. Pilih outlet → **tetap di tab Identitas** (pattern SavedViews) — URL `?tab=identitas&outlet=…`.
3. Keenam kartu A–F render dengan data nyata: naratif 5 jenis + tabel 9 kolom + 3 sub-blok W/S/T + trial vs jaringan (n=50) + benchmark 8 baris + Z (Waste z=2,83 HISTORICAL_HIGH) + timeline 6 bulan.
4. Filter konsisten lintas-tab: outlet dipilih di Identitas → picker "Filter resto" tab Resto menunjukkan outlet yang sama (satu state).
5. Ganti outlet cepat: 300 ms setelah klik, **tidak ada** data outlet lama di section (tanpa keepPreviousData), URL ikut berganti.
6. Keyboard `8` → tab Identitas; `2` → Resto; `8` lagi → Identitas (perbaikan whitelist digit ikut diterapkan).
7. Deep-link `?tab=identitas&outlet=1050.MLGSUK` → outlet jarang-upload: timeline 4 bulan "Tidak ada data" (jujur, bukan nol), keterbatasan eksplisit.
8. Dark mode + mobile: screenshot 360/390/768/1280/1440 — **tanpa overflow horizontal** (scrollWidth == clientWidth di semua lebar), footer tetap di bawah.
9. Konsol browser & log dev: 0 error baru (satu jejak error awal `unnest` sebelum perbaikan SQL — sudah tidak terulang).

**Bug ditemukan & diperbaiki selama verifikasi** (semua dengan reproduksi):
- SQL `unnest(${Prisma.join(list)})` → Prisma.join mengembang jadi daftar koma; diperbaiki menjadi `unnest(ARRAY[...]::text[])` (Q3/Q5).
- Shortcut keyboard `8` tidak aktif — whitelist kondisi hanya '1'–'7' (kelas bug BUGHUNT-R2 yang persis didokumentasikan kode lama); digit '8' ditambahkan ke kondisi + tabMap + help tooltip.

**Screenshot** (`docs/ux-shots/identitas/`): `desktop-ringkasan.png`, `desktop-deviasi-habits.png`, `desktop-wst-benchmark.png`, `desktop-anomaly-timeline.png`, `desktop-full.png`, `desktop-dark.png`, `mobile-390.png`, `mobile-360.png`, `sparse-outlet-timeline.png`.

---

### Lampiran — Peta File

**Baru:**
- `src/lib/queries/identitas-resto/{shared,compute,query,index}.ts` — modul query (shared = client-safe zero-import; compute = murni; query = SQL; index = orkestrator).
- `src/app/api/identitas-resto/route.ts` — guard chain lengkap (rate-limit → zod strict → month/week/outlet resolvable 400 → PIC → cache 30 menit `extra.w`).
- `src/hooks/useIdentitasResto.ts` — fetcher (AbortController 90 s, tanpa keepPreviousData — sengaja).
- `src/components/dashboard/identitas-resto/{index,parts,NarrativeCard,DeviationHabitsCard,WstProfileCard,BenchmarkCard,HabitAnomalyCard,CharacteristicsTimelineCard}.tsx`.
- `src/components/dashboard/tabs/IdentitasRestoTab.tsx`.
- `tests/queries/identitas-resto.test.ts` — 90 test (pure compute + query mapping + guard + pintem koreksi PR #2: FOCUS-EXCLUDE, GRAIN-SYNC, UNIT-SYNC, ITEM-ID, COVERAGE-SPLIT, POPLIT-SPLIT, LOOKUP-REUSE, baseline-Z covered).
- `docs/ux-shots/identitas/*.png`, dokumen ini.

**Dimodifikasi (wiring minimal, tanpa perubahan perilaku lama):**
- `src/app/page.tsx` — VALID_TABS + lazy + TabsTrigger/TabsContent (forceMount + gate kunjungan).
- `src/hooks/useDashboardActions.ts` — digit `8` di whitelist + tabMap.
- `src/components/dashboard/DashboardHeader.tsx` — entri help "Tab Identitas — 8".
- `src/lib/validation/analysis.ts` — `identitasRestoQuerySchema`.
- `src/lib/aggregation-cache/invalidate.ts` — route `'identitas-resto'`.
- `src/lib/query-invalidation.ts` — root klien `['identitas-resto']`.

**Tidak diubah sama sekali**: store (`useDashboard.ts` — semua field generik), semua formula/threshold lama, semua route lama, semua komponen tab lain. Enjin yang dipakai ulang: `computeZScore`, `computeDirection`, `classifyFingerprintClass`, `medianOf`, `getRuntimeThresholds`, `buildSqlFilters`, `withStatementTimeout`, `withCacheAndDedup`, `buildCacheKey`.
