# IDENTITAS-FULLWIDTH-SECTIONS-REPORT — Layout Seksi Penuh-Lebar Tab Identitas

> Tanggal: 2026-12-10 · Cabang: `fix/identitas-fullwidth-sections` (dari `main` @ `a0f5c5d`, setelah merge PR #5 audit round-2) · Target: **tab Identitas Resto** (`src/components/dashboard/identitas-resto/`)
> Permintaan pengguna: *"tampilan jangan dibuat card gitu tapi per section dibuat full aja biar aku gak scroll ke kanan dan ke kiri"* — kartu dihapus, tiap seksi penuh-lebar, tanpa scroll horizontal.
> Sifat: murni **layout & penyajian** — tanpa mengubah satu rumus, satu API, satu baris DB/schema, satu state/caching; tanpa menghapus satu informasi analitis.

---

## 1. Apa yang berubah

### L1 — Kartu → seksi penuh-lebar (semua 6 bagian A–F)

- **Sebelum**: tiap bagian dibungkus `<Card>` (bingkai + bayangan); C+D dan E+F dipasangkan dalam `grid xl:grid-cols-2` → kartu setengah-lebar (±690px @1440) → tabel `min-w` (timeline 1000px, benchmark 760px) **wajib discroll horizontal** untuk membaca kolom Loss/Surplus/Penjualan/W/S/T dan Persentil/n Pembanding.
- **Sesudah**: `CardShell` (parts.tsx) diganti **`SectionShell`** — seksi flat penuh-lebar: kepala seksi (tile ikon + judul + FormulaInfo + sub-baris) digarisbawahi `border-b`, konten langsung di bawahnya, tanpa bingkai/bayangan. Keenam seksi ditumpuk vertikal (`space-y-6`) — ritme dokumen/laporan, bukan dasbor kartu.
- Judul seksi kini `<h3>` semantik (bonus a11y: struktur heading yang kartu tidak punya).

### L2 — Scroll horizontal dihapus dari tabel

| Tabel | Sebelum | Sesudah |
|---|---|---|
| Perubahan Karakteristik (9 kolom) | `min-w-[1000px]` + hint "geser →" | tanpa `min-w` — `w-full` memuat ±1232px @1280 (main `px-6 max-w-1600` tanpa sidebar) |
| Benchmark per Item (7 kolom) | `min-w-[760px]` + hint | tanpa `min-w` — muat penuh |
| Kebiasaan Deviasi (9 kolom) / Habit vs Anomaly (6 kolom) | sudah tanpa `min-w`, tapi terkotak kartu | tetap, kini full-width |

`ScrollableHint` **tetap dipertahankan** sebagai jaring pengaman: scroll vertikal (max-h) + thead sticky tetap bekerja; fade/chip "geser" hanya muncul bila jendela benar-benar lebih sempit dari tabel (mis. <1280) — tidak pernah menghilangkan jangkauan, hanya tak lagi terpakai di resolusi target.

## 2. Yang TIDAK berubah (kontrak penuh)

| Lapisan | Bukti |
|---|---|
| Rumus/API/DB/state | `git status`: hanya 7 file `.tsx` di `identitas-resto/` (+ laporan); tidak ada `src/lib/**`, `src/app/api/**`, `prisma/**` yang disentuh |
| FormulaInfo, tooltip penuh, `title` di sel yang bisa wrap | dipertahankan verbatim di `SectionShell` |
| Semantik NULL ≠ nol ('–' + tooltip) | tidak ada satu render nilai yang diubah |
| Kontrak warna §15 (red/emerald/amber/orange/teal/zinc) | tidak ada kelas warna yang diubah |
| ErrorBoundary per-seksi | tetap — satu seksi rusak ≠ tab mati |
| Empty/loading/error state (NoOutlet/NoPeriod/Error) | tetap berbentuk Card — itu *prompt state*, bukan seksi data |
| Test suite | **1037/1037 PASS** tanpa satu test diubah |

## 3. Verifikasi

- `bunx tsc --noEmit` → **0 error**
- `bunx eslint src/components/dashboard/identitas-resto/` → **0 warning/error**
- `bun run test` → **57 file / 1037 tests PASS** (baseline sama, nol test diubah)

## 4. File yang berubah

```
src/components/dashboard/identitas-resto/parts.tsx                    (CardShell → SectionShell flat)
src/components/dashboard/identitas-resto/index.tsx                   (grid 2-kolom → tumpukan vertikal full-width, space-y-6)
src/components/dashboard/identitas-resto/CharacteristicsTimelineCard.tsx (min-w-1000 dihapus, import SectionShell)
src/components/dashboard/identitas-resto/BenchmarkCard.tsx           (min-w-760 dihapus, import SectionShell)
src/components/dashboard/identitas-resto/DeviationHabitsCard.tsx     (import SectionShell)
src/components/dashboard/identitas-resto/HabitAnomalyCard.tsx        (import SectionShell)
src/components/dashboard/identitas-resto/NarrativeCard.tsx           (import SectionShell)
src/components/dashboard/identitas-resto/WstProfileCard.tsx          (import SectionShell)
docs/IDENTITAS-FULLWIDTH-SECTIONS-REPORT.md                         (laporan ini)
```
