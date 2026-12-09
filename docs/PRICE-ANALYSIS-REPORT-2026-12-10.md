# Price Analysis — Analisa Harga Implisit × Dampak Kuantitas

**Tanggal:** 10 Desember 2026
**Request:** "Buat kan analisa khusus untuk harga, jadi harga per item kan beda beda dan impact nya berapa sih terhadap kuantitas. Harga di dapat dari nominal deviasi di bagi kuantiti deviasia. Cari ide yaa dan push to git hub repo inventory control."

Analisa harga khusus yang ADDITIVE — tidak ada formula/konvensi existing yang diubah. Kartu Bennet lama (PriceEffectCard, L5 narrative) tetap utuh; modul ini adalah lensa KOMPLEMEN: lanskap LINTAS-ITEM pada periode berjalan, bukan dekomposisi Δ vs periode pembanding.

---

## Definisi inti

**Harga implisit** per item (definisi dari user, sekaligus identik dengan P = N/Q di price-effect.ts):

```
P(item) = Σ|nominalDeviasi| ÷ Σ|qtyDeviasi|   — pada periode terpilih (month + week, filter dashboard)
```

Harga ini adalah harga yang "teramati dari deviasi" — bukan harga master. Item dengan qtyDev = 0 (deviasi nominal tanpa deviasi kuantitas — dua kolom Excel yang memang terpisah) tidak punya harga teramati dan dilaporkan jujur sebagai kategori tersendiri.

## PA-1 Dampak Harga → Kuantitas (elastisitas lintas item)

**Pertanyaan:** harga per item beda-beda — impact-nya berapa terhadap kuantitas deviasi?

**Metode:**
- Regresi OLS pada (ln harga implisit, ln Σ|qtyDeviasi|) lintas item — memakai `fitLogLog` yang SAMA dengan EW-3 (satu implementasi, bukan duplikat; di EW-3 slope-nya vs penjualan, di sini vs harga implisit).
- **Slope β** = per 1% harga implisit lebih tinggi, kuantitas deviasi bergerak β%.
- **Klasifikasi** (kontrak ambang didokumentasikan di `src/lib/queries/price-analysis/shared.ts`):
  - `SUPERLINEAR` — β ≥ 1,2 DAN |r| ≥ 0,5: item mahal punya kuantitas deviasi di atas proporsional (prioritas kontrol item bernilai tinggi).
  - `POSITIVE` — β ≥ 0,4: dampak teramati, di bawah proporsional.
  - `WEAK` — −0,4 < β < 0,4: harga hampir tidak menjelaskan variasi kuantitas.
  - `INVERSE` — β ≤ −0,4: item mahal justru lebih terkontrol — deviasi volume menumpuk di item murah (fokus kontrol pindah ke item murah bervolume besar).
  - `NO_SIGNAL` — |r| < 0,5: sebaran terlalu bervariasi; slope pada poin berserakan bukan bukti (guard yang sama dengan EW-3).
  - `INSUFFICIENT` — < 10 item berdeviasi: slope lintas item di bawah itu bukan statistik.
- **Sebaran log-log** (Recharts, lazy-load) membuat slope itu sendiri jadi visual — posisi garis tren naik/landai terlihat sebelum β dibaca; poin T3 (sepertiga termahal) disorot amber.

## PA-2 Tier Harga (sepertiga MURAH / MENENGAH / MAHAL)

**Pertanyaan:** bentuk paling siap-dipakai dari jawaban "impact-nya berapa" — share kuantitas vs share nominal per kelompok harga.

**Metode:**
- Tier = **equal-count tercile** atas peringkat harga (sepertiga item termurah / menengah / termahal), dibangun ulang tiap periode — bukan batas Rp tetap (harga relatif antar item yang relevan).
- Per tier: jumlah item, rentang harga, Σ|qtyDeviasi| + share, Σ|nominalDeviasi| + share, harga implisit **tertimbang** (Σnom ÷ Σqty per tier — konsisten dengan definisi, bukan mean-of-prices).
- Baris TOTAL mendamaikan: share nominal tier < 100% saat ada ghost items — sisanya dijelaskan di catatan kaki, tidak "dipaksa" habis.
- Bacaan contoh: "T3 MAHAL = 12% kuantitas deviasi tapi 45% nominal deviasi" → tiap unit yang hilang di tier ini paling mahal.

## PA-3 Liga Harga Implisit

**Pertanyaan:** item mana yang deviasinya paling mahal per unit?

**Metode:**
- Peringkat item berdasar harga implisit + kolom share kuantitas/nominal + jumlah resto berdeviasi + badge tier (amber khusus MAHAL — kontrak warna §15: amber = domain tekanan harga).
- Sort chips: Harga (default) | QTY Deviasi | Nominal Deviasi; klik baris → Item Deep Dive (bridge §63 yang sama dengan PriceEffectCard).
- Ghost items (nominal tanpa qty) tampil sebagai blok tersendiri dengan catatan "periksa pencatatan QTY".
- Aksi: item teratas + share nominal besar → tingkatkan frekuensi stock opname; harga implisit ekstrem → cek konsistensi satuan pencatatan (pcs/kg/liter).

## PA-4 Data honesty

- Harga implisit hanya dari baris berdeviasi pada scope filter aktif (area/kelompok/PIC) — bukan harga master, dan item tanpa deviasi memang tidak punya harga teramati.
- Card menampilkan semua state nyata: skeleton saat fetch, error inline + "Coba lagi" (tidak pernah memblokir kartu lain), empty row saat periode tanpa deviasi, gate "item < 6" untuk tier, gate "item < 10" untuk elastisitas.

---

## Ide lanjutan (backlog — tidak diimplementasi sekarang, disengaja)

1. **Disparitas harga implisit antar outlet untuk item yang sama** — harga implisit satu item harusnya ~seragam; outlet yang "harga implisitnya" menyimpang = pencatatan porsi/satuan beda (CV per item per outlet). Melengkapi ItemConsistencyAnalysis dari sisi harga.
2. **Drift harga implisit W1→W4** — harga implisit yang bergerak antar week dalam satu bulan = portion creep; penghubung alami ke EW-4 Momentum.
3. **Harga implisit vs BOM** — harga implisit dibanding proporsi qtyBOM per item: item yang "mahal relatif terhadap pemakaiannya" = kandidat salah satuan/over-portion.
4. **Twin-price antar twin resto (EW-2)** — bandingkan harga implisit item yang sama antar pasangan twin; gap harga implisit = inkonsistensi pencatatan, bukan perbedaan harga supplier (seharusnya sama).
5. **Elastisitas harga implisit antar bulan (fixed effects item)** — "saat harga implisit item INI naik dari biasanya, apakah qty deviasinya ikut?" — panel slope per item, bukan lintas item.

## Arsitektur & file

| Lapisan | File |
|---|---|
| Tipe + ambang (pure, zero-import) | `src/lib/queries/price-analysis/shared.ts` |
| Hitungan murnis (unit-testable, no DB) | `src/lib/queries/price-analysis/compute.ts` |
| Agregasi SQL (1 GROUP BY, ~154 baris) | `src/lib/queries/price-analysis/query.ts` |
| Barrel + orchestrator | `src/lib/queries/price-analysis/index.ts` |
| Skema Zod | `src/lib/validation/analysis.ts` (`priceAnalysisQuerySchema`) |
| Route `/api/price-analysis` (cache 5 mnt, rate-limit, guard bulan/minggu) | `src/app/api/price-analysis/route.ts` |
| Registrasi invalidasi cache | `src/lib/aggregation-cache/invalidate.ts` (`'price-analysis'`) |
| Hook client | `src/hooks/usePriceAnalysis.ts` |
| Card dampak + tier + sebaran | `src/components/dashboard/price-analysis/PriceImpactCard.tsx` |
| Chart sebaran (Recharts lazy, log-log) | `src/components/dashboard/price-analysis/PriceScatterChart.tsx` |
| Liga harga | `src/components/dashboard/price-analysis/PriceLeagueCard.tsx` |
| Section (self-fetch, EarlyWarningSection pattern) | `src/components/dashboard/price-analysis/index.tsx` |
| Mount point | `src/components/dashboard/tabs/ItemTab.tsx` (Item tab, antara Item Prioritas dan Trend Item) |
| Unit tests (19 test baru) | `tests/queries/price-analysis.test.ts` |
| Docs | `docs/CONVENTIONS.md` §3 (cached routes 19 + daftar mati dibersihkan — DOC-PRICE-1) |

**Temuan penting saat verifikasi (BUNDLE-SAFE PRICE-1):** value-import dari barrel `queries/price-analysis` oleh komponen client menarik rantai server-only `compute → early-warning/elasticity → shared → peer-band-scan → query-cache → swr → background-scheduler (after)` ke graph client → seluruh halaman 500 (dibuktikan lewat import trace pada dev server; clean tree 200, tree dengan import salah 500). Diperbaiki dengan mengambil konstanta dari modul zero-import `price-analysis/shared`; barrel diberi header peringatan + barier ini diuji ulang (halaman 200 kembali). Client components kini hanya `import type` dari barrel.

## Verifikasi

- `tsc --noEmit`: 0 error.
- `eslint`: 0 error, 485 warning — 1 warning baru (`'tx' is defined but never used` pada mock `$transaction`) identik pola dengan 3 file test saudara + SNIPPET RESMI §13 CONVENTIONS.md (pattern terdokumentasi).
- `vitest run`: **946/946 pass** (927 existing + 19 baru — compute fixtures: power-law slope eksak, ghost share, tercile 3/3/3, boundary klasifikasi, mapping bigint).
- Smoke server (next dev): `/` → 200; `/api/price-analysis` → validasi Zod hidup (400 pada param rusak), envelope `dbUnreachable` bawaan saat DB tak terjangkau.
- **Catatan jujur:** verifikasi browser penuh dengan data produksi TIDAK bisa dilakukan di sandbox ini — repo butuh PostgreSQL Supabase (DATABASE_URL di .env, tidak tersedia di sini). Kartu dirender hanya setelah fetch sukses; state empty/error-nya mengikuti pattern keluarga yang sudah terverifikasi di sesi-sesi sebelumnya.

**Deliverable gate:** PASS pada tsc / eslint / vitest / smoke-compile. Runtime berdata = terverifikasi sejauh lingkungan sandbox mengizinkan; tidak ada klaim di luar itu.
