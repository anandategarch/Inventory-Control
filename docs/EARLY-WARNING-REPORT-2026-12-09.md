# Early Warning (EW-1..EW-4) — Laporan Delivery

**Tanggal:** 9 Desember 2026
**Request:** "Movers / Delta Ranking … Twin resto otomatis … Elastisitas deviasi vs penjualan … Momentum deviasi (akselerasi W1→W2→W3) — kerjakan itu semua dan push ke GitHub."

Empat lensa peringatan-dini baru di atas jendela same-week-across-months yang sama dengan keluarga query band (q-peer-band-scan, `DASHBOARD_LOOKBACK_MONTHS`). Semua perhitungan ADDITIVE — tidak ada formula/konvensi existing yang diubah.

---

## EW-1 Movers / Delta Ranking

**Pertanyaan:** outlet yang peringkatnya memburuk paling cepat minggu-ke-minggu, TERPISAH dari yang memang sudah buruk lama (beda tindakan: intervensi darurat vs program perbaikan).

**Metode:**
- Rank per bulan = urutan |Σ nominalDeviasi| (1 = TERBURUK), ties share rank (semantik SQL `RANK()`), dihitung di atas SCOPE filter aktif (area/kelompok/outlet/PIC — konvensi yang sama dengan peer-track-record).
- `deltaRank = prevRank − currentRank` (positif = memburuk).
- **MOVER** (intervensi darurat): lompatan ≥3 posisi ke arah rank 1 dalam satu bulan (`MOVER_MIN_RANK_JUMP=3`).
- **KRONIS** (program perbaikan): dilacak ≥3 bulan DAN avgRank ≤ kuartil terburuk scope (`CHRONIC_MIN_MONTHS=3`, `CHRONIC_TOP_QUARTILE=0.25`).
- Outlet bisa keduanya (badge "kronis+melompat").

**Data Desember 2026 (WEEK 2):** 1 mover — JKTBKT rank 7→2 (Δ+5); 3 kronis — BKTRWA (avg 2,3), SOLO01 (avg 2,3), TNGRC (avg 3,0).

## EW-2 Twin Resto Otomatis

**Pertanyaan:** tiap resto punya "twin" tetap (penjualan terdekat se-area), gap deviasinya dilacak bulan-demi-bulan; resto yang melebar dari twinnya = sinyal lebih tajam daripada ranking statis.

**Metode:**
- Twin = outlet se-area (master `Outlet.area`) dengan **median penjualan window terdekat** — median, bukan bulan terakhir, supaya twin TETAP terhadap satu bulan aneh; twin dikunci per window (dibuat ulang hanya saat ada bulan baru masuk).
- Gap per bulan (kedua pihak punya data) = `|deviasi resto| − |deviasi twin|` (positif = resto lebih menyimpang dari benchmark alaminya).
- **Melebar** = gap kini > gap bulan lalu; **alert** = melebar DAN gap ≥ Rp 5jt (`TWIN_ALERT_MIN_RP=5_000_000` — di bawah itu widening = derau angka kecil).
- Sales gap % (median vs twin) ditampilkan untuk menjelaskan "sebanding".

**Data:** 12 pasangan dilacak; 1 alert — SOLO01 vs SRGPAR gap Rp 1,35jt → Rp 6,67jt (melebar).

## EW-3 Elastisitas Deviasi vs Penjualan

**Pertanyaan:** saat penjualan naik 10%, deviasi bergerak berapa? Item/resto yang deviasinya tumbuh superlinear terhadap penjualan = masalah portion control yang makin parah saat ramai.

**Metode:**
- OLS slope pada (ln penjualan, ln deviasi) — bentuk elastisitas-konstan standar. Slope 1 = proporsional; slope > 1 = superlinear.
- **Level RESTO:** deret waktu bulanan outlet itu sendiri (dari q-peer-band-scan).
- **Level ITEM:** poin per (item × outlet × bulan) — di-fit **within-outlet (fixed effects)**: per outlet, ln-points di-demean oleh rata-rata outletnya, lalu satu slope pooled. Ini mengisolasi "saat outlet INI lebih ramai dari biasanya" — bukan mencampur outlet besar vs kecil.
- **Flag:** slope ≥ 1,2 (`ELASTICITY_SUPERLINEAR_SLOPE` — 1,2 memberi ruang di atas band proporsional murni) DAN |r| ≥ 0,5 DAN ≥3 titik — slope besar pada poin berserakan bukan bukti.

**Data:** 2 resto superlinear — SOLO01 7,00× (r 0,58), SOLO02 5,50× (r 0,52); 1 item — KEJU MOZARELLA 23,39× (r 0,80, 36 titik di 12 resto).

## EW-4 Momentum Deviasi (Akselerasi W1→W2→W3)

**Pertanyaan:** week itu kumulatif — laju perubahan antar-week bisa dideteksi; item yang deviasinya melaju tiap week = early warning sebelum akhir bulan, bukan baru ketahuan pas W4.

**Metode (menghormati GRAIN kumulatif WEEK — W1=hari 1-7, W2=1-14, W3=1-21, W4=1-25):**
- Increment antar-week = `cum_k − cum_{k−1}` (W1 = segmen hari 1-7 sendiri) — TAMBAHAN periode baru, bukan delta snapshot.
- Segmen TIDAK sama panjang (7/7/7/4 hari) → dinormalkan ke **laju harian** `pace_k = inc_k / (days_c(k) − days_c(k−1))` agar segmen 4-hari W4 adil dibanding segmen 7-hari.
- **Momentum** = laju harian menaik STIKT di semua segmen (≥2 segmen) dengan laju terakhir > 0.
- **Proyeksi** s.d. hari-25 = `cum_last + pace_last × sisa hari` — dilabeli proyeksi (bukan aktual).

**Data (catatan jujur):** dataset sandbox ini punya snapshot identik antar-week (Σ|dev| W1 = W2 untuk semua item — diuji langsung ke DB), sehingga tidak ada item melaju dan card menampilkan EMPTY STATE nyata: "Tidak ada item yang laju deviasinya menaik tiap week pada Desember 2026". Pada data produksi dengan file weekly asli (W2 ≠ W1), lensa ini menyala otomatis. Kartu juga menampilkan week yang tercatat (W1 → W2) + jumlah item/resto dievaluasi.

---

## Arsitektur & File

**Query layer** (`src/lib/queries/early-warning/`):
- `shared.ts` — konstanta ambang (semua terdokumentasi di komentar), `buildOutletScope` (JS scope atas scan unfiltered — pola buildPeerBands), `WEEK_CUMULATIVE_DAYS`.
- `movers.ts` — `computeMovers` (pure).
- `twins.ts` — `computeTwins` (pure; median via helper `medianOf` peer-band-scan).
- `elasticity.ts` — `fitLogLog` + `computeOutletElasticity` (pure, dari scan) + `queryItemElasticityPoints` (SQL: per item×outlet×bulan, CTE months/labels/sales same shape dengan band-scan sehingga axis bulan sejajar; `MAX(s.sales)` — join tidak functionally-dependent menurut aturan GROUP BY PostgreSQL).
- `momentum.ts` — `queryMonthWeeklyDeviation` (SQL: per week×item×outlet dalam bulan berjalan) + `computeMomentum` (pure fold ke trayektori item & outlet).
- `index.ts` — `queryEarlyWarning` orchestrator: 1 `Promise.all` (scan bersama ter-cache + master Outlet 19 baris + 2 SQL bounded, semua `withStatementTimeout`).

**API:** `src/app/api/early-warning/route.ts` — GET `?month=&week=&area=&kelompok=&outlet=&item=&pic=`; pola route peer-track-record (rate-limit, Zod `earlyWarningQuerySchema` di validation/analysis.ts, resolve bulan + currentMonthKey 400-guard, PIC resolver + sentinel `__NO_MATCH__`, normalisasi 'all'→null sebelum cache key, `withCacheAndDedup` TTL 30 mnt, header `CACHE_ANALYSIS`, `errorResponse`). Route terdaftar di `invalidateAnalysisCache` (`'early-warning'`), jadi setiap mutasi (ingest/settings/pic/delete/migrate) mematikan row-nya.

**Frontend:**
- `src/hooks/useEarlyWarning.ts` — React Query, key fork per filter, staleTime 5 mnt, gagal = NON-blocking.
- `src/components/dashboard/early-warning/` — `index.tsx` (section self-fetch + skeleton + inline-error/Coba lagi + empty state per list), `MoversCard`, `TwinsCard`, `ElasticityCard`, `MomentumCard`, `parts.tsx` (SubBlockHead/EmptyRow).
- Semua card: pola OutletHealthRanking (icon chip, `FormulaInfo` UNTUK APA/CARA BACA/CONTOH/ACTION, ScrollArea h-80, **thead sticky**, angka kanan `tabular-nums`, zebra + hover, `clickableRowProps` keyboard-accessible).
- **Navigasi silang via bridge EXISTING (tanpa navigasi baru):** baris movers/twin/elasticity-resto/momentum-resto → `setFocusOutlet` (Resto Analysis, deep-link `?tab=resto&outlet=…`); baris elasticity-item/momentum-item → `setDeepDiveItem` (modal Item Deep Dive lintas outlet).
- Dipasang di **tab Area** (default) di bawah Perbandingan Area + Ranking Kondisi Outlet — static import (tanpa recharts), fetch menyala hanya setelah payload analysis siap (Area tab render di-gate `analysis.data`).

**Semantik warna:** merah = memburuk/melarik (movers, gap melebar, Δ laju), teal = keluarga pembanding (twin, konsisten versus-rec), emerald = membaik/menyempit, amber = diagnostik (elastisitas), kuning = perhatian dini (momentum). Tidak ada indigo/blue.

---

## Verifikasi (bukti, bukan asumsi)

| Cek | Hasil |
|---|---|
| TypeScript (`tsc --noEmit`) | 0 error |
| ESLint file baru | 0 warning tambahan (repo baseline 490 warning lama tidak tersentuh) |
| Vitest | **918/918 lulus** (52 file) — nol regresi |
| API live | `GET /api/early-warning?month=Desember 2026&week=WEEK 2` → 200, 35ms (cache panas), data valid |
| Browser (agent-browser, port 3100) | Section render di tab Area; keempat card berisi data riil; JKTBKT 7→2; SOLO01 twin SRGPAR alert; KEJU MOZARELLA 23,39×; momentum empty-state jujur |
| Navigasi silang | Klik baris JKTBKT (movers) → `?tab=resto&outlet=2002.JKTBKT`; klik baris KEJU MOZARELLA (elastisitas) → modal Item Deep Dive terbuka ("Analisis lintas outlet · LOSS 9 · SURPLUS 3") |
| Responsif | 375px & 360px: `scrollWidth == clientWidth` (nol overflow horizontal); kartu stack 1 kolom, 2 kolom di xl |
| Dark mode | Render benar (screenshot `early-warning-area-dark.png`), nol error console |
| Sticky thead | Viewport twins discroll 320px (scrollH 746): `th.top == viewport.top` — header tetap nempel saat baris scroll |
| Console/error halaman | Kosong seluruh sesi uji |

**Screenshot:** `docs/ux-shots/early-warning-area-desktop-light.png`, `early-warning-area-desktop.png`, `early-warning-mobile-375.png`, `early-warning-area-dark.png`.

**Limitasi yang diungkap (bukan disembunyikan):**
1. Momentum kosong pada dataset sandbox ini karena snapshot antar-week identik (diverifikasi langsung ke DB) — kosong jujur dengan penjelasan, bukan dipaksa ada.
2. Elastisitas item butuh ≥2 poin per outlet dalam ≥1 outlet (fixed effects) — window 5 bulan × outlet aktif; dataset ini menghasilkan 36 poin untuk KEJU MOZARELLA (12 resto).
3. Movers/twin/elasticity-resto dibentuk dari q-peer-band-scan yang sengaja UNFILTERED; filter diterapkan sebagai JS scope (pola existing buildPeerBands) sehingga cache tetap satu baris nasional per period.
