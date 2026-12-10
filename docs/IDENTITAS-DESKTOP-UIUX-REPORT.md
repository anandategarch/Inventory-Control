# IDENTITAS-DESKTOP-UIUX-REPORT — Audit & Remediasi UI/UX Tab Identitas (Desktop)

> Tanggal: 2026-12-10 · Cabang: `fix/identitas-desktop-ui-ux` (dari `main` @ `bb168af`) · Target: **tab Identitas Resto** (`src/components/dashboard/identitas-resto/`)
> Sifat: audit **UI/UX & penyajian informasi SAJA** — prinsip: *tanpa mengubah satu rumus, satu API, satu baris DB/schema, satu ambang benchmark, satu state/caching; tanpa menghapus informasi analitis apa pun*.
> Hasil: **6 temuan P0 (timeline) + 1 temuan SISTEMIK (semua kartu) + 7 temuan P1 + 5 temuan P2 — semua diperbaiki**, `tsc` 0 error, ESLint folder identitas 0 warning, **vitest 1037/1037 PASS tanpa satu test pun diubah**, verifikasi browser 4 resolusi desktop + dark mode dengan screenshot before/after.

---

## 0. Ringkasan Eksekutif

Audit tab Identitas menemukan satu **cacat sistemik** yang menimpa SEMUA kartu dan enam cacat P0 pada kartu "Perubahan Karakteristik":

| # | Temuan | Dampak bagi pembaca | Status |
|---|---|---|---|
| **SYS-1** | **Klip tanpa scroll** — semua 6 kartu memakai `<ScrollArea className="h-auto max-h-*">`; viewport Radix (`height:100%`) pada root ber-height `auto` = tinggi konten penuh, sehingga root `max-h` **memotong konten di bawah batas TANPA scrollbar yang berfungsi** (radix-ui/primitives#1546) | Baris/kalimat terakhir **tak terjangkau sama sekali** (bukan sekadar sulit); `thead` sticky ikut tidak menempel; scrollbar horizontal terrender di bawah area terklip → tak terlihat | ✅ `ScrollableHint` (idiom `div overflow-auto` WasteTab + fade kanan/bawah + chip `geser →` hover) |
| **P0-1** | Timeline: label bulan di-`truncate` (kolom grid fixed 7.5rem) | "September 2026" terpotong — periode = sumbu utama kartu | ✅ kolom tabel `whitespace-nowrap`, label penuh |
| **P0-2** | Timeline: nama **penyimpang utama** di-`truncate` **senyap** (tanpa `title`/tooltip apa pun) | Bukti utama bulan itu hilang tanpa jejak — tidak ada cara melihat nama lengkap | ✅ `line-clamp-2` + `[overflow-wrap:anywhere]` + tooltip penuh (nama + ±qty + satuan) |
| **P0-3** | Timeline: **Loss · Surplus · Penjualan** dipaksa satu baris inline `text-[11px]` | Tiga nominal besar (ratusan juta) berdesakan; sulit membandingkan antar-bulan | ✅ tiga kolom terpisah, `tabular-nums`, sejajar per digit |
| **P0-4** | Timeline: lebar kolom fixed `grid-cols-[7.5rem_1fr]` | Kolom bulan boros/sisa mati; kolom isi ganti menampung 3 baris sub-konten | ✅ tabel 9 kolom proporsional `min-w-[1000px]` + scroll horizontal |
| **P0-5** | Timeline: baris bawah **terpotong tinggi container** (`ScrollArea h-auto max-h-96`) | 12 bulan × ~76px = ~912px, hanya ~5 baris terlihat; sisanya terklip tak terjangkau (SYS-1) | ✅ scroll vertikal nyata + fade tepi bawah |
| **P0-6** | Timeline: label **W/S/T 9px** inline (`text-[9px]`) | Di bawah ambang keterbacaan (9px ≈ 6.75pt); VLM:before "hard to read, sometimes clipped" | ✅ label pindah ke header kolom `text-xs`; nominal `text-[10px] tabular-nums` |
| **P1-a** | `parts.tsx` `CardShell` judul `truncate` | Judul kartu = label navigasi; terpotong = hilang | ✅ `text-balance` (boleh wrap) |
| **P1-b** | `parts.tsx` `SubBlockHead` konteks kanan `truncate` | Σ total + syarat "n terbukti" terpotong di kartu setengah-lebar | ✅ wrap + `[overflow-wrap:anywhere]` |
| **P1-c** | `WstProfileCard`: **scroll bersarang** — daftar 12 bulan `max-h-28 overflow-y-auto` DI DALAM scroll kartu (520px) | Dua roda scroll bersaing; trackpad mudah nyangkut di scroll yang salah | ✅ semua 12 bulan dirender (12×20px, muat wajar) |
| **P1-d** | `WstProfileCard`: kontributor terbesar `truncate` senyap (tanpa `title`) | Item penjelas terbesar tak bisa dilihat utuh | ✅ wrap 2 baris + tooltip detail (item — Rp — qty satuan) |
| **P1-e** | `BenchmarkCard`: 7 kolom numerik mepet di kartu setengah-lebar; header "n Pembanding" terpotong tanpa scroll terjangkau | Kolom verdict (Persentil, n, LEMAH) di luar paint pertama dan tak tersignal | ✅ `min-w-[760px]` + `ScrollableHint` + fade + chip |
| **P1-f** | `HabitAnomalyCard`: kolom **Mean Riwayat selalu `fmtIDR`** meski `unit ≠ 'Rp'` (mean metrik qty/rasio tampil sebagai "Rp 143,20 jt") | Salah satuan = salah baca baseline z-score (bug presentasi, nilai server benar) | ✅ format mengikuti `m.unit` (identik kolom Berjalan) — nilai tidak diubah |
| **P1-g** | Sel item 3 tabel kebiasaan/benchmark/anomaly: `truncate` 1 baris | Nama panjang (45+ karakter) selalu terpotong meski ada `title` (hover-only, tak ditemukan) | ✅ `line-clamp-2` + `[overflow-wrap:anywhere]` + `title` |
| **P2-a** | `BenchmarkCard` `text-[9px]` (badge LEMAH, catatan ⚠ unitExcluded) | 9px di bawah ambang; flag epistemik LEMAH harusnya mudah dibaca | ✅ `text-[10px]` |
| **P2-b** | Footnote metodologi kartu 10px | Kalimat penjelas (syarat pembanding, konvensi abs) terlalu kecil | ✅ `text-[11px] leading-relaxed` |
| **P2-c** | `index.tsx` baris konteks `Jendela: …` di-`truncate` | Syarat interpretasi (berapa bulan benar-benar berdata) terpotong tanpa hint | ✅ wrap (baris konteks memang `flex-wrap`) |
| **P2-d** | `index.tsx` epilog "Keterbatasan data" 10/11px | Catatan epistemik WAJIB mudah dibaca (spec A) | ✅ judul 11px, isi `text-xs leading-relaxed` |
| **P2-e** | Istilah Inggris di UI timeline: "**Top deviator**", "Sales" | Inkonisten dengan bahasa kartu lain | ✅ "Penyimpang utama", "Penjualan" ("explained"/"baseline"/"z-Score" dipertahankan — istilah domain yang dipakai lintas aplikasi) |
| **A11y** | `aria-sort` diklaim di komentar tetapi tidak ada di DOM | Pembaca layar tidak tahu urutan tabel | ✅ timeline `Periode` `aria-sort="ascending"`, kebiasaan `Frekuensi` `aria-sort="descending"` |

---

## 1. Batas Audit — apa yang TIDAK disentuh (dan buktinya)

| Lapisan | Berubah? | Bukti |
|---|---|---|
| Rumus/konstanta metodologi (`shared.ts`, `compute.ts`, `query.ts`) | **TIDAK** | `git status`: hanya 8 file `.tsx` presentasi di `src/components/dashboard/identitas-resto/` (+ laporan ini) |
| API route (`/api/identitas-resto`) | **TIDAK** | tidak ada file `src/app/api/**` yang dimodifikasi |
| Prisma schema / DB | **TIDAK** | tidak ada file `prisma/**` yang dimodifikasi |
| State/caching (`useIdentitasResto`, query-cache, swr) | **TIDAK** | tidak ada file `src/hooks/**`, `src/lib/**` yang dimodifikasi |
| Aturan benchmark/klasifikasi (FOCUS-EXCLUDE, GRAIN-SYNC, UNIT-SYNC, COVERAGE-SPLIT, POPLIT-SPLIT, LEMAH < 5) | **TIDAK** | semua flag/verdict dirender dari payload yang sama — hanya cara menampilkannya yang berubah |
| Test suite | **TIDAK** | **1037/1037 PASS** tanpa satu test diubah (lapisan compute/query tidak tersentuh) |
| Kontrak warna §15 (red=LOSS, emerald=surplus, amber=waste, orange=susut, teal=trial, zinc=netral) | **DIPERTAHANKAN** | semua kelas warna lama dipertahankan; kolom Loss header+nilai diberi aksen red yang sudah menjadi makna nilainya |
| Semantik NULL ≠ nol | **DIPERTAHANKAN** | '–' + tooltip "kolom kosong… NULL ≠ nol" di SEMUA tempat yang sama (timeline W/S/T, sebaran bulanan WST, penjualan) |

---

## 2. Temuan & Remediasi — detail

### SYS-1 — Klip tanpa scroll (semua 6 kartu) → `ScrollableHint`

**Sebelum** (6 kartu): `<ScrollArea className="h-auto max-h-96|80|72|[520px]">`. Mekanisme kegagalan: root Radix `overflow:hidden` + tinggi `auto`; viewport `height:100%` pada induk auto = tinggi konten → tidak ada overflow yang bisa discroll → root `max-h` memotong. Akibat: (a) baris/kalimat di bawah batas **tak terjangkau**, (b) `thead sticky` tidak menempel, (c) scrollbar horizontal (dirender BUG-HUNT A2) berada di bawah area terklip — tak terlihat.

**Sesudah**: komponen baru `ScrollableHint` (`parts.tsx`) = idiom **`div max-h-* overflow-auto`** yang sudah menjadi konvensi rumah (WasteTab `profile-table.tsx:112`, ItemTrendTable) — scroll vertikal + horizontal + sticky thead bekerja dari satu container. Tambahan affordance:
- **fade tepi kanan** (z di atas thead) saat ada kolom tersembunyi — hilang otomatis di ujung;
- **fade tepi bawah** saat ada baris tersembunyi (scrollbar overlay macOS/headless tidak terlihat, fade yang mengisyaratkan);
- **chip `geser →`** hanya saat hover container (desktop), diposisikan di area `thead` — **tidak pernah menutup baris data** saat diam.
- `ResizeObserver` + listener scroll — murah, tanpa dependensi baru.

**Verifikasi DOM**: timeline `scrollWidth 1000 > clientWidth 686`; setelah `scrollLeft = max`, jumlah fade kanat turun 2→1 (fade timeline hilang, benchmark tetap — benar).

### P0-1..P0-6 — CharacteristicsTimelineCard: baris → tabel

Kartu ini adalah **tabel yang menyamar jadi daftar**: 12 baris × (bulan, arah, 3 nominal, penyimpang, 3 bar W/S/T). Desain baru: `<Table>` 9 kolom — `Periode | Arah | Penyimpang utama | Loss | Surplus | Penjualan | Waste | Susut | Trial`:

- **Periode** `whitespace-nowrap` penuh (+ `aria-sort="ascending"` — urutan kronologis);
- **Arah** label berwarna kontrak §15 (Defisit merah / Surplus emerald / Seimbang zinc);
- **Penyimpang utama** ditempatkan **setelah Arah** supaya paint pertama kartu setengah-lebar berisi cerita lengkap satu bulan (bulan + arah + siapa) — kolom angka berikutnya terjangkau via scroll ter-hint;
- **Loss/Surplus/Penjualan** kolom kanan-sejajar `tabular-nums` ( LOSS merah tebal, Surplus emerald tebal, Penjualan netral; `sales == null → '–'` + tooltip, bukan 0 palsu);
- **W/S/T** per kolom: `MiniBar` (proporsional max jendela — semantik bar lama dipertahankan) + nominal `text-[10px]`; label kini di **header kolom** `text-xs` (P0-6) — tidak ada lagi 3 label 9px per baris; kolom NULL tetap bar `bg-muted-foreground/20` + '–' italic + tooltip;
- **Bulan tanpa data**: baris `bg-muted/10` + pesan jujur kolspan "Bulan tanpa data pada weekLabel ini — tidak dihitung sebagai nol." (teks lama dipertahankan verbatim);
- `min-w-[1000px]` + `ScrollableHint scrollCls="max-h-[440px]"` + thead sticky rumah tangga.

Footer tren W/S/T (↗ Meningkat / → Stabil / ↘ Membaik + dot tri-warna) tidak berubah.

### P1-c/P1-d — WstProfileCard

- Sebaran per bulan: `max-h-28 overflow-y-auto` (scroll bersarang) → **semua 12 baris dirender** — blok bertambah ~170px tetapi kartu tetap dibatasi `max-h-[520px]` oleh scroll luar yang kini benar-benar berfungsi; lebar kolom nominal `w-16`→`w-[4.5rem]` ("Rp 28,10 jt" tidak mepet), label bulan `truncate`→`whitespace-nowrap`.
- Kontributor terbesar: `truncate` senyap → wrap 2 baris + tooltip penuh.
- Konteks `SubBlockHead` kanan ("Σ Rp · x/y bulan tercatat (x/y terbukti) · z% dari explained") kini wrap (P1-b) — syarat populasi tidak boleh terpotong.

### P1-e — BenchmarkCard

`min-w-[760px]` + `ScrollableHint max-h-96` (7 kolom + subteks n/bulan data). Sel item `line-clamp-2`; catatan "⚠ N pembanding beda satuan — dikecualikan" naik 9px→10px dan boleh wrap (`whitespace-normal` — override `whitespace-nowrap` bawaan `TableCell`); badge LEMAH 10px. Baris tanpa median area tetap '–' + `n=0` (tidak dipaksa angka).

### P1-f — HabitAnomalyCard (bug presentasi satuan)

Kolom Mean Riwayat lama: `{m.mean == null ? '–' : fmtIDR(m.mean)}` — untuk metrik `unit: 'qty'/'rasio'` tampil "Rp 143,20 jt" padahal mean = 143,2 unit. Kini identik dengan kolom Berjalan: `m.unit === 'Rp' ? fmtIDR : fmtDecimal`. **Nilai server tidak disentuh** — ini murni salah tampil satuan. Sel item `line-clamp-2`; footer 11px.

### P1-a/P1-b — parts.tsx

`CardShell` judul `truncate` → `text-balance` + `items-start`; `SubBlockHead` label `shrink-0`, konteks kanan wrap. `MiniBar`, badge kategori/tren, helper `pct0/pct1`, `arah*` tidak berubah.

### P1-g — sel item 3 tabel

`max-w-52/56 truncate` → `max-w-64 line-clamp-2 [overflow-wrap:anywhere] whitespace-normal` + `title` penuh (yang lama sebagian sudah punya `title`, tetapi wrap 2 baris membuat nama terbaca tanpa hover).

### P2 — tipografi & bahasa

- 9px: **0 sisa** di seluruh folder identitas (`rg "text-\[9px\]"` → hanya di komentar riwayat). Badge LEMAH & catatan ⚠ kini 10px.
- Footnote metodologi 10px→11px; epilog Keterbatasan data 11px/`text-xs`; baris konteks `Jendela:` boleh wrap (kanker `truncate` dihapus, teks sama).
- "Top deviator"→"Penyimpang utama" (sub kartu + kolom + kalimat sub "penyimpang utama N×"); "Sales"→"Penjualan" (header kolom timeline). `SearchableComboBox`, `weekLabel`, istilah domain (explained, baseline, z-Score, Dev/BOM) dipertahankan.

---

## 3. Elemen yang dihapus / disederhanakan (dan alasan — tanpa kehilangan informasi)

| Elemen lama | Nasib | Alasan | Informasi ke mana? |
|---|---|---|---|
| Label inline `Waste/Susut/Trial Rp X` 9px per baris timeline (36 label × 12 baris) | **Dihapus** (redundan) | Label sama berulang tiap baris; 9px tak terbaca | Pindah ke **header kolom** `text-xs` — sekali, besar, terwarnai kontrak §15 |
| Layout grid `7.5rem_1fr` per baris timeline | **Diganti tabel** | Kolom fixed = ruang mati + sub-baris bertumpuk | Tabel proporsional |
| `max-h-28 overflow-y-auto` daftar sebaran WST (scroll bersarang) | **Dihapus** (tanpa pengganti) | Scroll dalam scroll = anti-pattern desktop | Semua 12 bulan tampil langsung |
| Baris `Loss Rp X · Surplus Rp Y · Sales Rp Z` inline | **Dipindah** | Bukan "dihapus" — dipecah jadi 3 kolom | Kolom Loss/Surplus/Penjualan |
| `truncate` di 9 titik (judul, sub-head, konteks, kontributor, item, penyimpang, Jendela) | **Dihapus** | Memotong informasi tanpa memberi jalan melihatnya | wrap 2 baris / text-balance + tooltip penuh |

**Tidak ada satu nilai, flag, syarat, disclaimer, tooltip epistemik, atau baris data yang hilang** — SEMUA nilai lama tetap dirender; yang berubah hanya struktur/ukuran/lokasinya.

---

## 4. Bukti visual — screenshot before/after

Folder: `docs/ux-shots/identitas-desktop-audit/`

| Resolusi | Sebelum | Sesudah |
|---|---|---|
| 1280×800 | `before/before-1280x800.png` | `after/after-1280x800.png` |
| 1366×768 | `before/before-1366x768.png` | `after/after-1366x768.png` |
| 1440×900 | `before/before-1440x900.png` | `after/after-1440x900.png` (+ `after-1440x900-dark.png`) |
| 1920×1080 | `before/before-1920x1080.png` | `after/after-1920x1080.png` |

Screenshot diambil dari **komponen produksi asli** yang dirender dengan harness fixture lokal (`/identitas-preview`, tidak di-commit) yang mereplikasi cabang-data `IdentitasRestoSection` dan payload tepi: nama item 45+ karakter, 12 bulan (2 bulan tanpa data), kolom W/S/T NULL, benchmark LEMAH + unitExcluded, z INSUFFICIENT — kondisi yang memicu semua temuan. (DB Supabase tidak dijangkau dari lingkungan audit, jadi fixture adalah satu-satunya cara mendapatkan kondisi tepi secara deterministik.)

**Ringkasan VLM-verify** (model visi, blind terhadap kode):
- BEFORE 1280×800: 6 kategori masalah terkonfirmasi (item ellipsized semua tabel, baris terklip di batas kartu, label W/S/T ~8-9px "hard to read", baris timeline ~70px "run together", footnote overlap di tepi klip).
- AFTER 1280×800 (ronde 2): *PASS* — "No element covers live data rows", paint pertama timeline bersih (bulan+arah+penyimpang utuh), item wrap 2 baris tanpa ellipsis, fade kanan menyala tanpa menutup data.
- AFTER 1920×1080 light + 1440×900 dark: semua 6 kartu render penuh, kontras dark mode terbaca, tanpa overlap. (Baris "terfaded" di bawah/kolom di tepi kanan = batas area scroll yang memang diinginkan — DOM-verify: konten reachable, fade hilang di ujung.)

---

## 5. Uji interaksi terverifikasi (browser nyata)

| Uji | Hasil |
|---|---|
| Klik "Tampilkan semua 18" (DeviationHabitsCard) | ✅ 18 baris dirender, tombol berubah "Tampilkan lebih sedikit" |
| Overflow horizontal timeline | ✅ `scrollWidth 1000 > clientWidth 686`; `scrollLeft` bisa sampai 314 |
| Fade tepi kanan hilang di ujung | ✅ jumlah elemen fade `2 → 1` setelah scroll ke ujung |
| Fade tepi bawah aktif saat overflow vertikal | ✅ 6 container (narrative, habits, wst, benchmark, anomaly, timeline) |
| Page errors setelah reload bersih (kode final) | ✅ **0 error** — 6 kartu ter-render (dicek via DOM: keenam judul kartu hadir) |
| Dark mode (`next-themes` attribute=class) | ✅ `documentElement.className === 'dark'` pada screenshot dark |

---

## 6. Hasil verifikasi kode

- `bunx tsc --noEmit` → **0 error** (seluruh repo).
- `bunx eslint src/components/dashboard/identitas-resto/` → **0 error, 0 warning** (folder audit bersih; warning repo lain pre-existing, tidak tersentuh).
- `bun run test` (vitest) → **57 file, 1037/1037 PASS** — termasuk `tests/queries/identitas-resto.test.ts` (lapisan compute/query identitas) yang tidak dimodifikasi: bukti tidak ada semantik bisnis yang berubah.
- `git status` → hanya 8 file `.tsx` di `src/components/dashboard/identitas-resto/` + laporan ini + screenshot; **nol** perubahan di `src/lib/queries/**`, `src/app/api/**`, `prisma/**`, `src/hooks/**`.

---

## 7. Catatan harness lokal

`src/app/identitas-preview/page.tsx` dibuat **sementara** untuk audit: merender 6 kartu identitas produksi dengan fixture `IdentitasRestoResult` deterministik (kondisi tepi yang mustahil direproduksi cepat dari DB live) supaya before/after bisa dibandingkan apple-to-appel pada 4 resolusi. File ini **sengaja tidak ikut di-commit** — tidak ada jejaknya di branch. Markup baris konteks pada harness disalin dari `index.tsx` (lalu disinkronkan dengan fix P2-c) supaya temuan konteks terverifikasi visual juga.
