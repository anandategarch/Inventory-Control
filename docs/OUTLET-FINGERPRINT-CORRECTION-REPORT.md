# OUTLET-FINGERPRINT-CORRECTION-REPORT — Audit & Remediasi Metodologi Identitas Resto

> Tanggal: 2026-12-10 · Cabang: `feature/outlet-fingerprint` · Target: **PR #2** (commit `833a185` "feat(analysis): IDENTITAS RESTO")
> Sifat: koreksi metodologi **P0/P1** atas fitur Identitas Resto sebelum merge — audit menyeluruh terhadap `compute.ts`, `query.ts` (Q1–Q5), kartu UI, dan semantik NULL pipeline import.
> Hasil: **6 temuan P0 + 2 temuan P1 — semua diperbaiki**, 1037/1037 test PASS, tsc/lint/build bersih, E2E browser multi-viewport dengan PostgreSQL asli terverifikasi.
> Dokumen saudara: `OUTLET-FINGERPRINT-IMPLEMENTATION.md` (dokumentasi fitur — seksi 3/5/6/8 diperbarui).

---

## 0. Ringkasan Eksekutif

Audit metodologi PR #2 menemukan **enam cacat kelas-P0** yang membuat angka benchmark dan profil W/S/T bisa **salah secara sistematis** (bukan sekadar kosmetik):

| # | Temuan | Dampak tanpa koreksi | Status |
|---|---|---|---|
| P0-A | **FOCUS-EXCLUDE** — outlet fokus ikut populasi pembanding (median jaringan/area, jumlah peer, threshold LEMAH, persentil, median trial) | Median "jaringan" mengandung angka outlet sendiri → kesimpulan bias ke arah "normal" — **self-fulfilling benchmark** | ✅ diperbaiki |
| P0-B | **POPLIT-SPLIT** — populasi saham trial dicampur dengan populasi trial/sales (`sales > 0` saja, tanpa syarat data trial) | Median trial/sales ditekan turun palsu oleh outlet yang tidak mengisi kolom trial (0% palsu) — kesimpulan "trial outlet DI ATAS jaringan" bisa muncul dari ketidaktahuan peer | ✅ diperbaiki |
| P0-C | **GRAIN-SYNC** — peer diagregasi `SUM(ABS(qtyDeviasi))` per baris mentah; outlet fokus `Σ bertanda per bulan → ABS → Σ` | Baris +10/−10 dalam satu bulan dihitung **20** pada peer tapi **0** pada outlet fokus → persentil & median tidak apple-to-apple | ✅ diperbaiki |
| P0-D | **ITEM-ID + UNIT-SYNC** — join benchmark per **nama** item; satuan diambil `MAX()` tanpa cek konsistensi | Item kembar-nama tercampur; peer beda satuan (kg vs botol) masuk median diam-diam → median tercemar satuan asing | ✅ diperbaiki |
| P0-E | **COVERAGE-SPLIT** — semua bulan berdata dianggap "punya nilai" W/S/T; NULL ≠ nol tidak dibedakan | Bulan yang kolom waste/trial-nya **kosong** dihitung sebagai waste/trial = 0 → frekuensi turun palsu, tren salah, verdict trial "DI BAWAH" dari data yang tidak ada | ✅ diperbaiki |
| P0-F | **Verdict trial tanpa bukti outlet** — outlet tanpa data trial dinyatakan 0% | "0%" yang sebenarnya "tidak tahu" dinyatakan DI_BAWAH_JARINGAN — kesimpulan dari ketidaktahuan | ✅ diperbaiki |
| P1-a | Duplikasi filter picker Resto↔Identitas (logika verbatim 2 komponen) | Dua salinan bisa menyimpang diam-diam (sudah terjadi: ekstraksi kelompok inline vs `kelompok-resolver`) | ✅ diperbaiki (shared hook) |
| P1-b | `queryOutletIdentity` SELECT ganda (guard route + orchestrator) | 1 query ekstra per request (kecil, tapi gratis diperbaiki) | ✅ diperbaiki (LOOKUP-REUSE) |

Semua perbaikan **mempertahankan** konvensi lama yang benar: median bukan mean, ambang 5 (rate-league), abs-each-then-sum BUG-2-9, engine `computeZScore`/`computeDirection`/`classifyFingerprintClass` dipakai ulang tanpa disalin, dan disiplin same-week MTD.

---

## 1. Konteks Audit

Sumber kebenaran semantik data (dipinjem dari kode, bukan asumsi):

- **Tanda**: `qtyDeviasi`/`nominalLossSurplus` NEGATIF = LOSS (schema line 105; `metrics/deviation.ts`).
- **NULL ≠ nol**: pipeline import `toNum` (`src/engine/transform.ts:28`) mengembalikan `number | null` — **sel kosong Excel → NULL**, bukan 0. Kolom `nominalWaste/Susut/Trial` NULL berarti "tidak diisi", bukan "nol rupiah".
- **Natural key InventoryRecord** = (week, outlet, item, **akunPenyesuaian**) — satu item bisa punya BEBERAPA baris dalam satu bulan (akun beda).
- **WEEK = snapshot kumulatif MTD** — satu-satunya perbandingan sah lintas bulan adalah weekLabel SAMA (`historical-baseline.ts`).

## 2. Temuan & Remediasi (detail per P0)

### P0-A — FOCUS-EXCLUDE (benchmark & trial)

**Kode lama** (`compute.ts buildBenchmark`): komentar eksplisit *"peer-zscore precedent: focus outlet is always included"* — populasi `net` (seluruh scope) dipakai langsung untuk `networkMedianPerPeriod`, `networkComparable`, `areaRows`, dan `weak` (threshold 5); hanya persentil yang memakai `others`. Di `buildWstProfile`, populasi trial-share = `networkOutlets` (memuat outlet fokus).

**Mengapa salah**: benchmark menjawab "outlet ini vs RESTO LAIN". Memasukkan diri sendiri ke median menarik median ke arah nilai sendiri; dengan populasi kecil (mis. 1 pembanding + diri), median = rata-rata(diri, peer) → kesimpulan "sesuai jaringan" yang tak pernah bisa salah. Threshold LEMAH `< 5` pun bisa "ditambal" oleh kehadiran diri sendiri (contoh terverifikasi: scope area JAWA TIMUR + fokus MLGPAR → lama menghitung 2 [diri + SBYUT], sekarang 1 — LEMAH jujur).

**Remediasi**: satu filter di awal — `peers = net.filter(r => r.outletCode !== outletCode)`; SEMUA statistik pembanding (median area, median jaringan, n, persentil, weak, median trial) dihitung dari `peers` saja. `buildWstProfile` menerima `outletCode` (parameter baru) dan menerapkan pengecualian yang sama.

**Bukti**: test *"FOCUS-EXCLUDE: median jaringan/persentil/n HANYA resto pembanding"* — 6 baris jaringan (SELF + P1..P5, avg 1..5, SELF 10): median lama 3,5/n=6 → **sekarang 3/n=5**. E2E: area filter JAWA TIMUR + MLGPAR → *"resto pembanding dengan data W/S/T < 5 (1 tersedia)"* (bukan 2).

### P0-B — POPLIT-SPLIT (populasi terpisah Trial Share vs Trial-to-Sales)

**Kode lama**: populasi trial-share = outlet dengan `explained (w+s+t) > 0`; populasi trial/sales = outlet dengan `sales > 0` — **dua populasi berbeda dipakai bergantian tanpa disadari**, dan populasi trial/sales tidak mensyaratkan data trial.

**Mengapa salah**: pertanyaan "berapa % explained loss yang berupa trial?" dan "berapa % penjualan yang dipakai trial?" memiliki denominator berbeda. Outlet dengan sales besar tapi **tidak pernah mengisi kolom trial** (trialNom = 0 karena NULL semua) akan menyumbang rasio 0% palsu ke median — menekan median turun dan membuat outlet fokus tampak "DI ATAS jaringan" tanpa bukti.

**Remediasi** (`buildWstProfile`):
- Populasi **saham trial** = peer dengan `w+s+t > 0` (tidak berubah — preseden rate-league: populasi sah = ada data).
- Populasi **trial/sales** = peer dengan `sales > 0` **DAN `trialCovered`** (flag baru Q5: `BOOL_OR(nominalTrial IS NOT NULL)`).
- `salesComparable` (field baru payload) = jumlah populasi trial/sales — ditampilkan di UI supaya dua-n-tidak-sama-jelas terlihat.

**Bukti**: test *"populasi trial/sales = sales > 0 DAN trialCovered"* — 3 peer bertrial + 2 peer sales-tanpa-trial: `salesComparable = 3`, median = 0,2% (bila 0-palsu ikut: median turun palsu). E2E seed: 6 peer punya explained (`comparableOutlets 6`) tapi hanya 4 yang punya data trial (`salesComparable 4`) — UI menampilkan *"6 resto pembanding dengan data W/S/T (saham) · 4 trial/sales"*.

### P0-C — GRAIN-SYNC (grain deviasi outlet fokus vs peer)

**Kode lama** (Q4 `queryNetworkItemAggs`): `SUM(ABS(ir."qtyDeviasi"))` — ABS **per baris mentah** kemudian dijumlah. Outlet fokus (Q2 + `buildBenchmark`) memakai grain `item × bulan`: Σ bertanda per bulan → ABS → Σ (konvensi BUG-2-9).

**Mengapa salah**: satu item bisa punya beberapa baris per bulan (akun beda — natural key menyertakan `akunPenyesuaian`). Baris +10 dan −10 dalam satu bulan = NET 0 pada outlet fokus, tapi 20 pada peer. Persentil "outlet vs peer" membandingkan angka yang grain-nya berbeda.

**Remediasi** (SQL Q4 — tetap set-based, tetap SATU round-trip):

```sql
WITH scoped AS (...),
per_month AS (
  SELECT "itemId", "outletId", "monthKey", SUM("qtyDeviasi") AS "qtyDev", SUM(ABS("qtyBom")) AS "qtyBom"
  FROM scoped GROUP BY "itemId", "outletId", "monthKey"   -- Σ BERTANDA per bulan
),
poi AS (SELECT ..., SUM(ABS("qtyDev")) ... )               -- ABS SETELAH grain bulan
```

**Bukti**: test kontrak SQL (*"GRAIN-SYNC SQL: Q4 memakai CTE per_month"*) + test compute (*"+10 dan −10 di bulan BERBEDA → total 20"* — arah sebaliknya tetap abs-each-then-sum, tidak pernah |Σ|). E2E: seed 'Gula Pasir' +10/−10 satu bulan → muncul sebagai **item bersih** (Σ per bulan = 0), bukan "top deviator 20" — dulu peer semacam itu akan tampak menyimpang.

### P0-D — ITEM-ID + UNIT-SYNC (identitas item & satuan)

**Kode lama**: `buildItemHabits` & `buildBenchmark` mengelompokkan/join per **nama** item; satuan pembanding dianggap sama secara implisit (Q4 bahkan tidak membawa satuan ke hasil; display pakai `MAX(satuan)`).

**Mengapa salah**: (1) Nama bukan identitas — `Item.name` unik di DB, tapi agregat nama vs id bisa menyimpang saat item master direkonfigurasi; join benchmark yang benar adalah `itemId` (peer dan fokus merujuk Item yang sama). (2) `MAX(satuan)` menyembunyikan campuran satuan (kg vs botol) — median bisa berisi botol dan kg dijumlah sebagai "angka".

**Remediasi**:
- `buildItemHabits` mengelompokkan per **itemId**; benchmark join per **itemId**.
- `satuanSig` = signature satuan **DISTINCT** terurut abjad join `|` ('' = semua NULL) — dihitung SQL (Q2 per item×bulan, Q4 per outlet×item seluruh jendela) dan digabung lintas bulan oleh `mergeSatuanSigs` (pure, deterministik).
- Pembanding sah hanya bila `satuanSig` **identik** dengan outlet fokus ('' ≡ '' — dua-duanya tanpa satuan tercatat tetap sebanding). Pembanding beda satuan **tidak digabung diam-diam**: dihitung di `unitExcluded` + dijelaskan di `unitNote` (field baru), badge ⚠ di UI.

**Bukti**: test *"UNIT-SYNC: pembanding beda satuan DIELUARKAN"* — peer kg (avg 300) tidak menarik median dari 2; *"ITEM-ID: dua habit bernama sama tidak saling mencampur peer"*. E2E seed: peer BDGMID mencatat 'Air Mineral' dalam 'dus' → baris benchmark *"Air Mineral ⚠ 1 pembanding beda satuan — dikecualikan"*, n=5 (bukan 6).

### P0-E — COVERAGE-SPLIT (NULL ≠ nol, coverage W/S/T independen)

**Kode lama**: `buildWstMetric` menghitung total/frekuensi/tren/vsPrev atas **semua bulan dengan data inventori**; bulan yang kolom metriknya kosong (semua NULL) menyumbang "0". `perPeriod` mengirim angka 0 untuk bulan tidak-covered (UI tidak bisa membedakan "tercatat nol" dari "tidak diisi").

**Mengapa salah**: import pipeline mengubah sel kosong menjadi **NULL** (`toNum` → `number | null`). Bulan tanpa satu pun baris waste non-NULL bukan "waste nol" — itu "waste tidak terbukti". Frekuensi 3/6 (dengan 3 bulan kosong dihitung 0) mengecilkan karakter waste-driven; tren paruh-akhir/awal bisa berbalik karena titik nol palsu.

**Remediasi**:
- Q3: flag `wasteCovered/susutCovered/trialCovered` per bulan (`BOOL_OR(nominalWaste IS NOT NULL)` dst.).
- `buildWstMetric`: `monthsCovered` baru ≠ `monthsWithData`; total/frekuensi/tren/vsPrev **hanya atas bulan covered**; `perPeriod` mengirim `nominal: null` + `covered: false` untuk bulan tidak-covered.
- **Baseline Z-Score (bagian E) ikut disinkronkan**: baseline Waste/Susut/Trial hanya dari bulan covered — bulan dengan kolom kosong bukan "titik 0" yang menyeret mean/stddev turun palsu (test: bulan 900k-tidak-covered keluar dari baseline; n=4, mean tetap 100k).
- Timeline points membawa `wasteCovered/susutCovered/trialCovered` (UI menampilkan "–" + bar pudar + tooltip *kolom kosong ≠ nol*).
- UI: header sub-blok "Σ Rp · f/covered bulan tercatat" + chip "(covered/data terbukti)" bila `monthsCovered ≠ monthsWithData`.

**Bukti**: test *"bulan hasData tapi kolom metrik kosong → nominal null, TIDAK dihitung total/frekuensi"* (Juni 900k tidak-covered → total 300k, bukan 1,2jt; vsPrev +100% bukan −78%); test *"semua bulan data tapi kolom trial kosong → outletTrialToSalesPct null"*. E2E seed: trial "4/6 terbukti" (April+Mei kolom kosong), waste "5/6 terbukti".

### P0-F — Verdict trial tanpa bukti outlet

**Kode lama**: verdict dihitung bila `comparableOutlets ≥ 5` dan kedua median ada — outlet fokus tanpa satu pun data trial mempunyai `shareOfExplainedPct = 0` → "DI_BAWAH_JARINGAN".

**Remediasi**: syarat verdict ditambah `trial.monthsCovered > 0`. Outlet tanpa data trial → `outletTrialToSalesPct = null` (bukan 0) dan verdict `TIDAK_TERBANDING` dengan kalimat eksplisit di naratif + kartu: *"Outlet belum punya data trial terbukti pada jendela ini (kolom kosong ≠ nol)"*. Pembandinnya: trial yang **tercatat nol** (covered, 0) tetap jujur dihukum/dipuji — test *"trial TERBUKTI nol → verdict jujur"*.

### P1-a — Filter Resto-Identitas tanpa duplikasi (shared hook)

**Kode lama**: logika "opsi picker = outlet yang lolos filter area/pic/kelompok" **duplikat verbatim** di `RestoAnalysis/index.tsx` dan `identitas-resto/index.tsx` — termasuk ekstraksi kelompok inline (padahal `kelompok-resolver.extractKelompokFromCode` sudah ada, tapi tak bisa diimpor klien karena resolver membawa `db`).

**Remediasi**:
- `src/lib/kelompok-code.ts` — ekstraksi kelompok **pure** (zero-import, client-safe); `kelompok-resolver` me-RE-EXPORT (API server tak berubah; test menegaskan `reexported === pure` — satu implementasi, bukan salinan).
- `src/hooks/useOutletPickerOptions.ts` — **SATU hook** (cache `useStatus` yang sama, predikat pure `filterOutletsByScope`); kedua komponen memakai hook ini.
- Test predikat murni (6 kasus: area/pic/kelompok/interseksi/kode-satu-segmen) tanpa DOM.

**Bukti E2E**: kedua picker menawarkan 7 outlet tanpa filter; setelah Filter Area = JAWA TIMUR, **keduanya** menyempit ke 2 outlet (BUG-FE-2 lewat satu jalur kode).

### P1-b — LOOKUP-REUSE (performa)

**Kode lama**: route guard 3 `SELECT` outlet, lalu `queryIdentitasResto` `SELECT` lagi (`queryOutletIdentity` dua kali per request).

**Remediasi**: `IdentitasRestoParams.outletIdentity?` — route meneruskan hasil guard; orchestrator memakai fallback lookup untuk pemanggil internal. Cache key server (month/week/area/kelompok/outlet/pic + `extra.w`) sudah benar — tidak diubah. Q4 tetap set-based `itemId IN (...)` — **tanpa N+1** (diperkuat test kontrak SQL). Test: *"outletIdentity dari route → TIDAK ada SELECT Outlet kedua"* (mock dipanggil 1×, Q1 saja).

### Bonus — React key ITEM-ID di RestoAnalysis (ditemukan saat E2E)

Seed multi-akun (satu item dua baris akun — pola nyata) memunculkan warning *duplicate key `Gula Pasir`* di `RestoAnalysis/profile-cards.tsx` Top Risk: `key={r.itemName}` dengan komentar yang mengklaim itemName unik per outlet slice — **klaim itu salah** (natural key menyertakan akun). Diperbaiki: key komposit `${r.itemName}-${idx}` + koreksi komentar.

---

## 3. Perubahan Kode (peta file)

| File | Perubahan |
|---|---|
| `src/lib/queries/identitas-resto/shared.ts` | Tipe baru: `satuanSig` (ItemPeriodAgg, NetworkItemAgg), `wasteCovered/susutCovered/trialCovered` (OutletPeriodAgg, TimelinePoint), `monthsCovered` + `perPeriod{covered}` (WstMetricProfile), `salesComparable` (TrialVsNetwork), `unitExcluded/unitNote` (BenchmarkItemRow) — semua dengan docstring semantik |
| `src/lib/queries/identitas-resto/query.ts` | Q2 `satuanSig`; Q3 covered flags; Q4 GRAIN-SYNC (CTE `scoped→per_month→sig→poi`) + `satuanSig`; Q5 `trialCovered`; header metodologi |
| `src/lib/queries/identitas-resto/compute.ts` | `mergeSatuanSigs`; `buildItemHabits` per itemId; `buildWstMetric` covered-only; `buildWstProfile(…, outletCode)` FOCUS-EXCLUDE + POPLIT-SPLIT + verdict-syarat-bukti; `buildBenchmark` FOCUS-EXCLUDE + itemId + UNIT-SYNC + unitExcluded/unitNote; `buildTimeline` covered flags; naratif verdict-condition + kalimat data-trial-belum-terbukti |
| `src/lib/queries/identitas-resto/index.ts` | `outletIdentity` param (LOOKUP-REUSE); export `mergeSatuanSigs` |
| `src/app/api/identitas-resto/route.ts` | teruskan `outletIdentity` dari guard |
| `src/components/dashboard/identitas-resto/WstProfileCard.tsx` | header tercatat/terbukti; bar "–" untuk non-covered; state `monthsCovered 0`; dua populasi (saham vs trial/sales); verdict TIDAK_TERBANDING versi belum-terbukti |
| `src/components/dashboard/identitas-resto/BenchmarkCard.tsx` | badge ⚠ unitExcluded + unitNote; header/footer FOCUS-EXCLUDE + signature satuan |
| `src/components/dashboard/identitas-resto/CharacteristicsTimelineCard.tsx` | bar W/S/T "–" untuk non-covered |
| `src/lib/kelompok-code.ts` **(baru)** | ekstraksi kelompok pure, client-safe |
| `src/lib/kelompok-resolver.ts` | re-export dari kelompok-code (API tak berubah) |
| `src/hooks/useOutletPickerOptions.ts` **(baru)** | shared hook picker + predikat pure `filterOutletsByScope` |
| `src/components/dashboard/RestoAnalysis/index.tsx` | pakai shared hook; key komposit Top Risk |
| `src/components/dashboard/identitas-resto/index.tsx` | pakai shared hook |
| `scripts/seed-e2e.ts` **(baru)** | dataset verifikasi semantik (embedded PG lokal) |
| `tests/queries/identitas-resto.test.ts` | 58 → **90 test** (semua pintem koreksi) |
| `tests/hooks/useOutletPickerOptions.test.ts` **(baru)** | 6 test predikat scope picker |
| `tests/lib/kelompok-code.test.ts` **(baru)** | 4 test (ekstraksi + paritas re-export) |
| `docs/OUTLET-FINGERPRINT-IMPLEMENTATION.md` | seksi 3/5/6/8/13 ditulis ulang sesuai metodologi benar |

## 4. Ekspansi Unit Test (58 → 1037 total)

`tests/queries/identitas-resto.test.ts` (90 test) — pintem baru/diperbarui:

- **FOCUS-EXCLUDE**: median/persentil/n hanya peer; area median tanpa SELF; trial comparable tanpa SELF; median saham 10% (bukan 15% bila self ikut).
- **GRAIN-SYNC**: +10/−10 bulan berbeda → 20 (bukan 0); kontrak SQL `per_month` CTE.
- **UNIT-SYNC**: beda satuan → excluded + `unitExcluded` 2 + `unitNote`; '' ≡ ''; campuran 'botol|kg' ≠ 'botol'.
- **ITEM-ID**: dua Item nama sama → dua baris habits; benchmark join per itemId; satu item lintas bulan satu baris.
- **COVERAGE-SPLIT**: bulan kosong → nominal null + tidak ikut total/frekuensi; tren/vsPrev covered-only; trial kosong semua → trial/sales null + TIDAK_TERBANDING; trial tercatat 0 → verdict jujur; flags di timeline; **baseline Z Waste/Susut/Trial covered-only** (bulan 900k-tidak-covered keluar dari baseline, n=4 mean 100k).
- **POPLIT-SPLIT**: salesComparable 3 ≠ comparableOutlets 5; median 0,2% bukan 0,1%; peer tanpa sales keluar.
- **LOOKUP-REUSE**: 1 panggilan mock (Q1 saja) dengan `outletIdentity`.
- **Query layer**: mapping `satuanSig`/covered/trialCovered; `BOOL_OR` di SQL Q3.
- Ekspektasi lama yang **sengaja berubah** ditulis ulang dengan komentar "bukan X" (dokumentasi regresi).

`tests/hooks/useOutletPickerOptions.test.ts` (6) + `tests/lib/kelompok-code.test.ts` (4) — filter shared-hook paritas.

## 5. Regresi (semua dijalankan, bukan diklaim)

| Gerbang | Perintah | Hasil |
|---|---|---|
| TypeScript | `bunx tsc --noEmit` | **CLEAN** (0 error) |
| ESLint | `bun run lint` | **0 error** · 499 warning (baseline 496 — +3 non-null assertion di test baru, kelas house-style yang sama) |
| Unit + integration | `bun run test` | **1037/1037 PASS** (57 file; sebelum koreksi 1004/1004) |
| Production build | `bun run build` | **✓ Compiled successfully** (`/api/identitas-resto` terdaftar) |
| API kontrak | `curl /api/identitas-resto` | FOCUS-EXCLUDE (n peer), UNIT-SYNC (unitExcluded 1), COVERAGE (4/6 terbukti), POPLIT (salesComparable 4) — semua sesuai |
| Browser E2E | agent-browser (Chromium) × {1440×900, 768×1024, 390×844} | 6 kartu render; filter area → kedua picker menyempit (BUG-FE-2); scope sempit → LEMAH jujur; **tanpa** page-error; console bersih setelah fix key; footer sticky (`footerBottom == vh` di 390 & 1440); **tanpa** overflow-X mobile |

**Lingkungan E2E**: PostgreSQL 16.2 asli (embedded pgserver, TCP 127.0.0.1:5433) + `scripts/seed-e2e.ts` — 7 outlet × 6 bulan × WEEK 4, dataset sengaja memuat: peer beda satuan ('dus'), 2 peer tanpa data trial, bulan kolom W/S/T kosong (April/Mei), item multi-akun +10/−10 (GRAIN-SYNC), fokus trial-driven (Susu UHT) untuk verdict DI_ATAS.

**Screenshot**: `docs/ux-shots/identitas-correction/` — `desktop-final.png`, `desktop-identitas.png`, `tablet-identitas.png`, `mobile-final.png`, `mobile-identitas.png`.

## 6. Verifikasi Angka Nyata (seed E2E, outlet fokus 1030.BDGSET)

| Metrik | Sebelum koreksi (dihitung ulang dari seed) | Sesudah koreksi (terverifikasi API) |
|---|---|---|
| Benchmark Air Mineral — n jaringan | 6 (termasuk diri) | **5** (⚠ 1 beda satuan dikecualikan) |
| Benchmark Air Mineral — median | tercampur 'dus' BDGMID | **5,27** (botol saja) |
| Trial — bulan tercatat | 6/6 (April+Mei dihitung 0) | **4/6 terbukti** (kolom kosong ≠ nol) |
| Trial/sales — median jaringan | semua peer "0%" ikut | **hanya 4 peer dengan data trial** |
| Verdict trial | dari campuran NULL | **DI_ATAS_JARINGAN** (49,9% vs median 16,3%, 6 pembanding, lemah=false) |
| Gula Pasir (+10/−10 satu bulan) | peer: deviasi 20 | **item bersih** (Σ per bulan = 0) |

## 7. Keputusan yang TIDAK Diambil (dan alasannya)

- **Tidak mengubah ambang** (5/0,75/1,1/0,9/1,5×) — semua dasar konvensi lama tetap; koreksi hanya menyapu populasi/grain/semantik NULL.
- **Tidak menambah index DB** — seluruh query ter-cover index yang ada (Q4 baru memakai filter yang sama: weekLabel + monthKey + itemId).
- **Tidak menyentuh engine Z-Score / arah / fingerprint** — dipakai ulang apa adanya (garis merah spec: no copies).
- **Tidak merge PR** — branch didorong dengan commit koreksi terpisah; keputusan merge milik reviewer.

## 8. Status

- Branch: `feature/outlet-fingerprint` (basis `833a185`) + commit koreksi ini.
- PR #2: diperbarui dengan laporan ini — **siap direview ulang; TIDAK di-merge**.
