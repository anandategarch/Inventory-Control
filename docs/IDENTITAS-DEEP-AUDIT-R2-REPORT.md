# IDENTITAS-DEEP-AUDIT-R2-REPORT — Audit Lanjutan (Round 2) Tab Identitas

> Tanggal: 2026-12-10 · Cabang: `fix/identitas-deep-audit-r2` (dari `main` @ `67194ab`, SETELAH merge PR #4 `fix/identitas-desktop-ui-ux`) · Target: **tab Identitas Resto** (`src/components/dashboard/identitas-resto/`)
> Sifat: audit **UI/UX & penyajian informasi SAJA** (round 2 atas kode yang SUDAH memuat remediasi audit pertama) — prinsip: *tanpa mengubah satu rumus, satu API, satu baris DB/schema, satu ambang benchmark, satu state/caching; tanpa menghapus informasi analitis apa pun*.
> Hasil: **2 temuan P1 + 4 temuan P2 + 1 temuan a11y — semua diperbaiki**, `tsc` 0 error, ESLint folder identitas 0 warning, **vitest 1037/1037 PASS tanpa satu test pun diubah**.

---

## 0. Ringkasan Eksekutif

Audit pertama (PR #4, commit `631d3ec`) telah memperbaiki 6 temuan P0 + 1 sistemik + 7 P1 + 5 P2. Audit round-2 ini memindai ulang SELURUH folder identitas pada kondisi ter-merge — termasuk lapisan helper (`parts.tsx`) yang dipakai lintas kartu — dan menemukan **7 temuan sisa**:

| # | Tingkat | Lokasi | Temuan | Dampak bagi pembaca | Status |
|---|---|---|---|---|---|
| **R2-1** | **P1** | `HabitAnomalyCard.tsx` | Kolom "Berjalan": `fmtDecimal(m.current ?? NaN, 2)` merender literal **"NaN"** saat `current == null` dan `unit ≠ 'Rp'` | Tipe `ZMetricRow.current` = *"null bila bulan itu tanpa data"* dan flag `TANPA_NILAI` ada persis untuk kasus ini — namun sel menampilkan **"NaN"**, melanggar kontrak rumah *null → '–', tidak pernah NaN/0 palsu* | ✅ `m.current == null ? '–' : …` — identik penanganan kolom Mean/z |
| **R2-2** | **P1** | `parts.tsx` `MiniBar` | `Math.max(2, …)` merender **sliver bar 2%** untuk `value = 0` — dipakai timeline (W/S/T) dan sebaran bulanan WstProfileCard | Bulan covered dengan nominal **0 terbukti** terlihat seperti "ada nilai kecil" (bar tipis berwarna); bulan tak-covered tampil sebagai titik muted — bar **mengklaim nilai yang tidak ada** | ✅ `value ≤ 0 → width 0` (track kosong). Pembeda NULL ≠ nol tetap dibawa teks nominal ('–' italic + tooltip vs `Rp 0`) — bukan lewat bar |
| **R2-3** | P2 | `WstProfileCard.tsx` | `{pct1(m.vsPrevPct).replace('%','%')}` — **no-op dead code** + singkatan kripto **"vs bulan sblm"** | Kode mati membingungkan maintainer; label metrik lebih kripto dari datanya | ✅ `.replace` dihapus; "vs bulan sebelumnya" (teks penuh); tooltip diperjelas "Bulan **covered** terakhir vs bulan covered sebelumnya" |
| **R2-4** | P2 | `DeviationHabitsCard.tsx` | Footer: "Top N dari M item **berviasi**" — salah kata (*variasi ≠ deviasi*) | Klaim berbeda dari makna: sub kartu bilang "item **dengan deviasi**" | ✅ "item **berdeviasi**" |
| **R2-5** | P2 | `parts.tsx` `KategoriBadge` | Enum mentah **`BELUM_CUKUP_DATA`** dirender dengan underscore — satu-satunya badge multi-kata | Tampilan enum mentah ≠ bahasa UI; empat kategori lain memang kata tunggal | ✅ `kategori.replace(/_/g, ' ')` → "BELUM CUKUP DATA" (nilai enum dari payload TIDAK diubah) |
| **R2-6** | P2 | `CharacteristicsTimelineCard.tsx` | Tooltip kolom Penjualan masih "**Sales** bulan ini tidak tersedia…" — sisa istilah yang audit-1 (P2-e) sudah ganti di header | Inkonisten dengan keputusan bahasa "Sales" → "Penjualan" | ✅ "Penjualan bulan ini tidak tersedia…" (istilah teknis "MODE sales" dipertahankan — penamaan agregasi backend) |
| **R2-7** | a11y | `parts.tsx` `ScrollableHint` | Container scroll **tidak bisa difokus keyboard** — tabel `min-w-[1000px]` (timeline) di kartu setengah-lebar (grid xl:2, ≈690px @1440) TIDAK terjangkau panah kiri/kanan | Pengguna keyboard tidak bisa membaca kolom Loss/Surplus/Penjualan/W/S/T yang tersembunyi di kanan — data ada tapi tak terakses | ✅ `tabIndex={0}` + ring focus halus (`ring-2 ring-ring/50 inset`) — panah kiri/kanan kini menscroll semua 6 kartu |

---

## 1. Batas Audit — apa yang TIDAK disentuh (dan buktinya)

| Lapisan | Berubah? | Bukti |
|---|---|---|
| Rumus/konstanta metodologi (`shared.ts`, `compute.ts`, `query.ts`) | **TIDAK** | `git status`: hanya 5 file `.tsx` presentasi di `src/components/dashboard/identitas-resto/` (+ laporan ini) |
| API route (`/api/identitas-resto`) | **TIDAK** | tidak ada file `src/app/api/**` yang dimodifikasi |
| Prisma schema / DB | **TIDAK** | tidak ada file `prisma/**` yang dimodifikasi |
| State/caching (`useIdentitasResto`, aggregation-cache) | **TIDAK** | tidak ada file `src/hooks/**`, `src/lib/**` yang dimodifikasi |
| Aturan benchmark/klasifikasi (FOCUS-EXCLUDE, GRAIN-SYNC, UNIT-SYNC, COVERAGE-SPLIT, POPLIT-SPLIT, LEMAH < 5) | **TIDAK** | R2-5 hanya mengubah RENDER label (`.replace(/_/g,' ')`), bukan nilai enum `kategori` yang menjadi dasar klasifikasi |
| Test suite | **TIDAK** | **1037/1037 PASS** tanpa satu test pun diubah |
| Kontrak warna §15 (red=defisit, emerald=surplus, amber=waste, orange=susut, teal=trial, zinc=netral) | **DIPERTAHANKAN** | tidak ada kelas warna yang berubah |
| Semantik NULL ≠ nol | **DIPERTAHANKAN + DIPERKUAT** | R2-1 menghilangkan render "NaN" (null → '–'); R2-2 menghilangkan bar phantom — pembeda NULL vs 0 kini eksklusif di teks nominal ('–' + tooltip vs `Rp 0`) |

## 2. Verifikasi

- `bunx tsc --noEmit` → **0 error**.
- `bunx eslint src/components/dashboard/identitas-resto/` → **0 warning/error**.
- `bun run test` (vitest) → **57 file / 1037 tests PASS** — jumlah identik dengan baseline audit-1, tanpa satu test diubah.
- Pemindaian sistemik lintas aplikasi: `ScrollArea h-auto max-h-*` (radix#1546) → **0 sisa** di `src/` (hanya komentar riwayat); `text-[9px]` → **0 sisa** di folder identitas; `truncate` di folder identitas → **0 sisa**. Pola scroll rumah tangga di luar identitas (`div max-h-* overflow-auto`) sudah benar sejak audit masing-masing dan TIDAK disentuh.

## 3. Observasi (tidak diubah — keputusan sadar)

| Observasi | Alasan dibiarkan |
|---|---|
| `BenchmarkItemRow.epistemicLabel` ('TERUKUR'/'INDIKASI') tidak dirender | Informasinya identik dengan flag `weak` yang SUDAH tampil sebagai badge LEMAH — merender keduanya redundan; menambah elemen = keluar remit "perbaiki penyajian yang salah". |
| Mean Riwayat baris "Z per item" = '–' hardcoded | Payload memang tidak mengirim mean per item (hanya z + n) — '–' jujur, kolom Mean berlaku untuk seksi metrik. |
| Scroll container di luar identitas (WasteTab dll.) juga tanpa `tabIndex` | Perbaikan R2-7 sengaja dibatasi ke `ScrollableHint` milik identitas (scope audit); menyeret 20+ file tab lain bukan bagian remit ini — dicatat untuk backlog a11y global. |

## 4. File yang berubah

```
src/components/dashboard/identitas-resto/parts.tsx                 (R2-2, R2-5, R2-7)
src/components/dashboard/identitas-resto/HabitAnomalyCard.tsx       (R2-1)
src/components/dashboard/identitas-resto/WstProfileCard.tsx         (R2-3)
src/components/dashboard/identitas-resto/DeviationHabitsCard.tsx   (R2-4)
src/components/dashboard/identitas-resto/CharacteristicsTimelineCard.tsx (R2-6)
docs/IDENTITAS-DEEP-AUDIT-R2-REPORT.md                             (laporan ini)
```
