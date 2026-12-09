# UX Improvement & Workflow Optimization — Delivery Report

**Tanggal eksekusi**: 2026-12-09
**Repo**: `anandategarch/Inventory-Control` (branch `main`)
**Mode**: Anti-Slop DURING — aturan diterapkan sejak perencanaan hingga implementasi.
**Basis evaluasi**: Anti-Slop delivery gate di bawah hanya menyatakan PASS untuk hal yang benar-benar diverifikasi (bukti per baris).

---

## A. Perubahan UX

### A.1 Smart Filter Experience (P0)

**Masalah**: Filter aktif hanya ditampilkan sebagai badge agregat "Filter (n)" tanpa kemampuan menghapus satu filter secara individual; `itemName` adalah filter "hantu" (dihitung + di-reset tetapi tidak punya kontrol terlihat); sheet filter mobile hanyalah FilterBar desktop yang di-hosting ulang dalam layout horizontal sempit; tidak ada ringkasan konteks yang menyatukan periode + pembanding + filter organisasi dalam satu pandangan.

**Perubahan**:

1. **Active filter chips (baru)** — setiap filter organisasi aktif (Area / Kelompok / PIC / Item) kini tampil sebagai chip dengan tombol hapus per-chip (`ActiveFilterChips.tsx`). Filter `itemName` akhirnya punya afordansi penghapusan yang terlihat. Chip tampil di header pada SEMUA viewport — termasuk mobile, tanpa harus membuka sheet.
2. **Ringkasan konteks analisis** — baris Tier-1.5 header kini berbunyi `Desember 2026 · WEEK 2 · vs November 2026 · [Area: BAKSO ×]` — teks periode + chip filter dalam satu baris konteks, dibangun murni dari state store aktual (bukan teks statis). Ketika tidak ada pembanding yang bisa di-resolve, muncul hint jujur `· Pembanding belum tersedia` (sebelumnya: diam saja).
3. **Duplikasi informasi dihapus** — badge "Filter (n)" di FilterBar DIHAPUS karena chip menampilkan informasi yang sama (aturan spec: "jangan menampilkan informasi yang sama dua kali"). Tombol Reset tetap tersedia.
4. **Sheet filter mobile vertikal (layout="sheet")** — FilterBar kini punya dua mode render dari komponen yang sama (bukan komponen duplikat): `inline` (desktop, layout identik dengan sebelumnya) dan `sheet` (stack vertikal, kontrol full-width, trigger 44px / `h-11`, label berukuran `text-sm`). Tombol **Selesai** besar (h-11, amber CTA) menutup sheet; Escape tetap bekerja (native Radix). Tambahkan tombol **Filter & Aksi** mobile dari h-8 → h-11 (44px touch target).
5. **Terapapkan/Reset**: mekanisme filter bersifat immediate-commit — tombol Terapak tidak diperlukan; tombol Selesai + Reset tersedia.

**Cara membantu pengguna**: menghilangkan pekerjaan berulang (hapus satu filter tanpa mereset semuanya), memberi orientasi konteks analisis tanpa scroll, dan membuat filter di ponsel nyaman digunakan satu tangan.

### A.2 Investigation Workspace UX (P0)

**Masalah**: DrillDownDrawer hanya menampilkan tabel record mentah + metrik turunan record pertama. Pengguna yang mengklik anomali tidak langsung memahami apa yang sedang dilihat: tidak ada ringkasan deviasi/nominal, tidak ada penjelasan mengapa temuan muncul, tidak ada perbandingan historis, tidak ada navigasi tindakan berikutnya, dan header deskripsi tidak memperlihatkan pembanding.

**Perubahan pada `DrillDownDrawer.tsx`** (komposisi 8 elemen spec §3):

| Elemen spec | Implementasi |
|---|---|
| 1. Identitas outlet & item | Breadcrumb `Dashboard › {outlet (nama+kode)} › {item}` dengan chevron |
| 2. Periode & pembanding | Breadcrumb period line + `(vs {pembanding})`; window multi-bulan tetap jujur ("window N bulan") |
| 3. Nilai deviasi & nominal | Kartu **Konteks Temuan**: agregat deviasi nominal, QTY deviasi, arah (LOSS n / SURPLUS n), Dev/BOM vs toleransi |
| 4. "Rule yang terpicu" | Fakta toleransi yang jujur dari data record (arah, Dev/BOM melebihi toleransi X%) — TIDAK mengarang nama rule (kontrak API /api/drilldown tidak membawa kode rule; tidak boleh diubah) |
| 5. Alasan temuan muncul | Kalimat bahasa Indonesia dari data: residual belum terjelaskan Waste/Susut/Trial, rasio melebihi toleransi, catatan "dihitung dari record yang termuat" bila pagination belum habis |
| 6. Perbandingan historis | Strip **Perbandingan Historis**: 8 perioda terakhir nominal deviasi outlet+item dari `/api/item-history` (kontrak API existing, read-only; hanya drill single-period dengan outlet+item) dengan penanda perioda aktif (amber) |
| 7. Source records | Tidak berubah: tabel virtual + sticky thead + Load More + Sumber Lengkap; empty state kini menjelaskan apa yang terjadi + penyebab + tindakan |
| 8. Navigasi tindakan berikutnya | Baris **Tindakan Berikutnya**: Item Deep Dive, Trend Item, Profil Resto, Peer Resto — semua via setter store existing (tidak ada mekanisme baru) |

Juga: `ItemDeepDive.tsx` mendapat baris **Tindakan Berikutnya** (Trend Item / Profil Resto / Peer Resto / Data Sumber) sehingga deep-dive item juga bisa melanjutkan investigasi tanpa kehilangan konteks.

**Navigasi temuan sebelumnya/berikutnya**: TIDAK diimplementasikan — sumber data tidak mendukung (tidak ada "drill queue" lintas tabel pemanggil; spec memperbolehkan skip "jika sumber datanya mendukung"). Dicatat jujur, bukan disamarkan.

### A.3 Cross-Analysis Navigation (P0)

**Masalah**: hanya `?tab=` yang tersinkron ke URL; jump antar analisis membawa outlet/item via store tapi tidak bisa di-share/di-reload; hub navigasi tersebar.

**Perubahan**:
1. **URL state outlet** — `?tab=peer&outlet=B.1001.MLGPAR` kini deep-link valid: dibaca sekali saat mount, divalidasi terhadap `/api/status` (kode tidak valid dibuang diam-diam), diterapkan via `setFocusOutlet` existing, lalu tab URL di-restore (peer/resto). Sinkronisasi `?outlet=` mengikuti pola `replaceState` yang sama dengan `?tab=` (navigasi router tidak dipakai → tidak ada re-render churn / scroll reset). Kode invalid → diabaikan, tidak pernah difabrikasi.
2. **Bridge navigasi konsisten** — drawer & deep dive memakai setter store yang sama (`setTrendSelectedItem`, `setFocusOutlet`, `setDeepDiveItem`, `setDrilldown`) yang sudah dipakai bridge existing (RankingNasional, OutletHealthRanking, ItemPeerComparison) — ditingkatkan, tidak digandakan.
3. Ketika berpindah: outlet + item + periode + pembanding + filter aktif semuanya dipertahankan (store tidak dibersihkan oleh bridge).

### A.4 Saved Analysis Views (P1)

**Perubahan**: komponen `SavedViews.tsx` (baru) di dalam FilterBar (desktop inline + mobile sheet):
- Simpan kombinasi: periode (bulan/minggu/pembanding) + Area/Kelompok/PIC/Item + tab aktif + outlet fokus, dengan nama pilihan pengguna.
- Buka: memvalidasi perioda tersimpan terhadap `/api/status` live — perioda yang sudah tidak ada → hanya filter + tab yang diterapkan, dengan catatan inline "Periode tersimpan tidak lagi tersedia…" (degradasi jujur, bukan fabrikasi).
- Ubah nama: inline edit per baris.
- Hapus: AlertDialog konfirmasi.
- Penyimpanan: localStorage `ic-saved-views-v1`, version-checked, corrupt → dibuang (mulai dari kosong); muat lazy di event-handler open (bukan effect render-phase) → tidak ada hydration mismatch, tidak ada setState-in-effect.
- Tanpa preset contoh dengan angka fiktif (dilarang spec); empty state menjelaskan cara pakai.
- Tampilan tersimpan = preferensi tampilan, bukan sumber data analisis (tidak ada backend/database baru).

### A.5 Data Table Experience (P1)

Audit seluruh `<TableHeader>`/`<thead>` (38+ instansi sticky + 6 pengecualian ditemukan):
- **Diperbaiki (3 tabel dalam scroll-container tanpa sticky)**: tabel file di `DataManagementDialog` (scroll `flex-1 overflow-auto`), tabel outlet tertanam di `GapAnalysisCard` (`max-h-48 overflow-auto`), tabel outlet anomali di `AnomaliOutletExpansion` (`max-h-48 overflow-auto`).
- **Diperiksa dan sengaja tetap non-sticky**: tabel pendek tanpa scroll-container vertikal (BomCorrelationCard — terdokumentasi di kode, ItemDeepDive top-5, items-table metrik, decomposition/persistence mini-table, FlipMatrix — horizontal-scroll only).
- **Kolom identitas sticky**: tabel 17-kolom `SourceDataModal` kini punya kolom Outlet sticky-left (identitas baris tidak hilang saat scroll horizontal; z-index dikalibrasi: thead z-20 > kolom sticky z-10 agar baris tidak melintas di atas header).
- Alignment angka rata-kanan: audit menyeluruh — hanya 1 pengecualian yang disengaja (kolom gap ranking di sub-tabel GapAnalysisCard, center bersama kolom rank tetangganya). fmtIDR sudah konsisten.

### A.6 Context & Feedback (P1)

- "Pembanding belum tersedia" hint inline (header) ketika compare tidak bisa di-resolve (baru).
- Badge "Memperbarui..." kini `role="status"` (screen reader announcements untuk status penting).
- Empty state drilldown diperluas: apa yang terjadi + penyebab yang diketahui + tindakan.
- Indikator cache/cache-lama/langsung, toast export, badge ingest — sudah ada dari sesi sebelumnya, tidak diubah.

### A.7 Visual Hierarchy & A11y (P1)

- Tab strip (navigasi utama): `min-h-11` → target sentuh ≥ 44px di semua viewport.
- Struktur layer L0-L6, hierarki tipografi, dan kontrak warna (amber brand / red LOSS / emerald SURPLUS) TIDAK diubah — sudah benar dari pekerjaan VH sebelumnya. Tidak ada palette/gradien/glassmorphism baru. MOTION tetap rendah (tidak ada animasi dekoratif baru).

---

## B. Perubahan Visual

| Komponen | Perubahan |
|---|---|
| Header Tier 1.5 | Baris tunggal → baris konteks fleksibel: teks periode + chip amber inline, wrap di layar sempit |
| Header mobile | Tombol Filter & Aksi h-8/text-xs → h-11/text-sm (44px) |
| Sheet filter mobile | Layout horizontal wrap → stack vertikal full-width h-11; footer sticky dengan CTA "Selesai" amber |
| FilterBar | Badge "Filter (n)" dihapus; tombol "Tampilan" (bookmark icon) ditambahkan; Reset tetap |
| Drawer | +3 kartu section ber-border ringan (Konteks Temuan grid 2×4, strip historis scrollable, actions row) — bahasa visual sama dengan kartu Metrik Turunan existing |
| SourceDataModal | Kolom pertama sticky-left; thead z-20 |
| Tab strip | min-h-11 |
| Chips | h-8 rounded-full amber-tinted (tint sama dengan UI filter existing), tombol X 28px dalam chip 32px |

Tidak ada perubahan: warna semantik, typography chart, spacing antar layer, identitas amber, dark mode tokens.

## C. Perubahan Fungsional (kemampuan UX baru)

1. Hapus satu filter aktif secara individual dari chip di header (semua viewport).
2. Baca konteks analisis lengkap (periode + pembanding + filter + outlet via URL) dalam satu baris.
3. Buka sheet filter mobile vertikal dengan target sentuh layak + tombol Selesai.
4. Deep-link URL: `?tab=resto|peer&outlet=CODE` — shareable, reload-safe, kode divalidasi.
5. Dari drawer: lanjut investigasi ke Item Deep Dive / Trend Item / Profil Resto / Peer Resto tanpa kehilangan konteks.
6. Dari ItemDeepDive: lanjut ke Trend / Profil Resto / Peer / Data Sumber.
7. Simpan, buka, rename, hapus (dengan konfirmasi) tampilan analisis via localStorage.
8. Kolom Outlet tetap terlihat saat tabel sumber 17 kolom digulir horizontal.
9. Strip historis 8 perioda terakhir di drawer.

## D. Elemen yang Dihilangkan

- **Badge "Filter (n)"** di FilterBar — digantikan chip per-filter (informasi yang sama dua kali; aturan spec).
- **Layout sheet filter mobile horizontal** (re-host desktop) — digantikan stack vertikal (komponen sama, mode `sheet`).
- **Diam pada pembanding tidak tersedia** — digantikan hint jujur.
- Tidak ada tombol lain yang dihapus; tidak ada komponen yang digabung; tidak ada informasi bisnis yang dikurangi.

## E. Elemen yang Dipertahankan (tidak disentuh)

- Seluruh business logic: rumus perhitungan, sign convention LOSS/SURPLUS, BOM/COM, residual, threshold, rule engine, Z-Score, priority scoring, SQL queries.
- Prisma schema, struktur database, kontrak respons API (36 route), proses import Excel, Google Drive integration, proses export PDF (termasuk mode Versus + rekomendasi se-area dari commit e8eba76).
- Semua 7 tab + seluruh komponen analisis (Executive Summary, Health & Alert, Investigation Worklist, AI Narrative, Recommendation Engine, Growth, Pareto, Waste, Historical, Peer).
- Footer sticky + statistiknya; header badge cache/cache-lama/langsung; keyboard shortcuts 1-7/⌘E/⌘R/Esc; dark mode; semua 38+ sticky header yang sudah bekerja.
- Tooltips, formula info, DQ indicators.

## F. Daftar File yang Berubah

| File | Alasan |
|---|---|
| `src/components/filters/FilterBar/ActiveFilterChips.tsx` | **BARU** — chip filter aktif removable |
| `src/components/filters/FilterBar/SavedViews.tsx` | **BARU** — saved analysis views (localStorage) |
| `src/components/filters/FilterBar/index.tsx` | prop `layout` (inline/sheet), hapus badge Filter (n), integrasi SavedViews, divider responsif |
| `src/components/filters/FilterBar/PeriodSelects.tsx` | mode stacked (trigger h-11 full-width) untuk sheet |
| `src/components/filters/FilterBar/OrgSelects.tsx` | mode stacked (button h-11 full-width) untuk sheet |
| `src/components/dashboard/DashboardHeader.tsx` | baris konteks + chip + hint pembanding; sheet mobile controlled + layout sheet + tombol Selesai; role=status |
| `src/app/page.tsx` | URL state `?outlet=` (mount-read tervalidasi + replaceState sync); tab strip min-h-11 |
| `src/components/drilldown/DrillDownDrawer.tsx` | breadcrumb, Konteks Temuan, Perbandingan Historis, Tindakan Berikutnya, empty state jujur (perilaku query/load-more/race-guard tidak berubah) |
| `src/components/dashboard/ItemDeepDive.tsx` | Tindakan Berikutnya row |
| `src/components/drilldown/SourceDataModal.tsx` | kolom identitas Outlet sticky-left |
| `src/components/filters/DataManagementDialog.tsx` | sticky thead (scroll container) |
| `src/components/dashboard/TopItems/GapAnalysisCard.tsx` | sticky thead tabel nested (scroll container) |
| `src/components/dashboard/advanced-analysis/AnomaliOutletExpansion.tsx` | sticky thead (scroll container) |
| `docs/ux-shots/*.png` (13 file) | bukti before/after laporan ini |
| `docs/UX-IMPROVEMENT-REPORT-2026-12-09.md` | laporan ini |

Lokal (TIDAK di-commit, di-exclude via `.git/info/exclude`): `scripts/dev-seed-local.ts` (fixture dev DB lokal untuk E2E), `.env` (DB lokal).

## G. Pengujian (hasil nyata)

| Uji | Hasil | Catatan |
|---|---|---|
| TypeScript (`tsc --noEmit`) | PASS | 0 error |
| ESLint | PASS | 0 error (484 warning pre-existing, tidak bertambah signifikan — warning `no-explicit-any`/`no-non-null-assertion` di file lama) |
| Vitest | PASS | 918/918 (52 file) — sama dengan baseline |
| Production build (`next build --turbo`) | PASS | 1 warning Cache-Control custom headers (pre-existing, terdokumentasi CONVENTIONS §8.9) |
| Browser E2E (agent-browser, dev server port 3100) | PASS | lihat rincian di bawah |
| Console check | PASS* | 1 transien "unique key" React warning saat navigasi keyboard sangat cepat dengan overlay mid-close — tidak bisa direproduksi (drawer/modal cascade + waste/item tab dibersihkan & dicek ulang: bersih). Dicatat apa adanya. |

Rincian E2E yang dijalankan (semua lulus):
1. Filter: pilih Area (JKTUTA/BAKSO) → chip muncul; hapus chip → filter hilang.
2. Sheet mobile: buka (layout vertikal + Tampilan tersimpan + Selesai) → Escape menutup.
3. Drawer: klik baris TopItems → Konteks Temuan + Perbandingan Historis (8 perioda nyata) + Tindakan Berikutnya; Sumber Lengkap → SourceDataModal; scroll horizontal → kolom Outlet sticky.
4. Bridge: Trend Item dari drawer → tab=item + item terpilih; Profil Resto → tab=resto + outlet terpasang; URL deep-link `?tab=peer&outlet=…` → Peer dengan outlet.
5. Saved Views: simpan → muncul di daftar; pindah konteks → apply → URL + tab + outlet + filter kembali; rename; delete + konfirmasi; reload halaman → view tetap ada.
6. Keyboard: `5` → Pareto, `7` → Waste, Esc menutup overlay.
7. Dark mode: toggle → screenshot dark; toggle balik.
8. 5 viewport overflow: 1440/1280/768/390/360 — `scrollWidth ≤ innerWidth` semua OK.
9. Footer: `sticky bottom-0 mt-auto` terkonfirmasi (terlihat di halaman pendek, terdorong natural saat panjang).
10. Drawer di 360px: bounding box = lebar viewport penuh, tidak terpotong.

**Keterbatasan yang dinyatakan jujur**:
- E2E berjalan di atas **fixture database lokal** (12 outlet, 16 item, 3 bulan, 1.920 record, PostgreSQL portable di sandbox) — DB produksi Supabase tidak dapat diakses dari sandbox. Angka pada screenshot berasal dari fixture ini; UI/alur yang diverifikasi adalah kode yang sama yang akan berjalan di atas data produksi.
- Tidak ada komponen-level DOM test baru (vitest config repo: node-env only) — verifikasi interaksi dilakukan via E2E browser.
- Screenshot "before" diambil sesi ini sebelum perubahan (bukan screenshot histori lama).

## H. Screenshot

Semua screenshot diambil langsung dari aplikasi berjalan (dev server + fixture lokal; lihat keterbatasan §G). Folder: `docs/ux-shots/`.

| Konteks | Before | After |
|---|---|---|
| Dashboard desktop 1440 | `before-dashboard-desktop.png` | `after-dashboard-desktop.png` |
| Dashboard mobile 390 | `before-dashboard-mobile.png` | `after-dashboard-mobile.png` |
| Filter (chips, desktop) | — | `after-filter-chips-desktop.png` |
| Filter sheet mobile | `before-filter-sheet-mobile.png` | `after-filter-sheet-mobile.png` |
| Investigation drawer | `before-drilldown-drawer.png` | `after-drilldown-drawer.png` |
| Source data (17 kolom) | `before-source-data.png` | `after-source-data.png`, `after-source-data-stickycol.png` (kolom Outlet sticky saat scroll) |
| Saved Views | — (fitur baru) | `after-saved-views.png` |
| Dark mode | — | `after-dashboard-dark.png` |

## I. Anti-Slop Delivery Gate

| Gerbang | Status | Bukti |
|---|---|---|
| Tidak ada palette/warna baru di luar kontrak warna | PASS | chip & section baru memakai tint amber existing + token bg-background/zinc-900 dark (kode terlihat §A) |
| Tidak ada gradien dekoratif/glassmorphism/glow baru | PASS | semua penambahan flat border-card, bahasa visual existing |
| Tidak ada emoji dekoratif | PASS | nol emoji di komponen baru |
| Tidak ada dummy metric/angka fiktif di UI | PASS | Konteks Temuan & historis dihitung dari data nyata response API; tanpa fabrikasi rule |
| Tidak ada komponen duplikat | PASS | FilterBar 1 komponen 2 mode; bridge navigasi pakai setter store existing |
| Dependency baru | PASS | nol package.json change |
| Bisnis logic/schema/API contract tak tersentuh | PASS | diff hanya `src/components/**`, `src/app/page.tsx` (URL state read-side), nol perubahan `src/lib`, `src/engine`, `prisma/`, `src/app/api/` |
| Escape & keyboard | PASS | Radix native + global handler; E2E item 6 |
| Target sentuh utama ≥ 44px | PASS | tab strip min-h-11; trigger sheet h-11; CTA Selesai h-11 (chip X = kontrol sekunder 28px, dinyatakan) |
| WCAG AA kontras teks nilai | PASS | memakai shade red-600/amber-700/emerald-700 (light) & -400 (dark) yang sudah lolos audit-001 |
| 5 viewport tanpa overflow | PASS | §G item 8 |
| Hydration aman (localStorage) | PASS | lazy-load di event-handler; E2E reload bersih |
| Laporan jujur (tidak menyamarkan) | PASS | warning transien + skip prev/next + fixture lokal dinyatakan eksplisit |

**VERDICT: PASS** (dengan keterbatasan yang dinyatakan di §G — bukan PASS yang disamarkan).

---

*Ditulis oleh sesi UX-IMPROVEMENT 2026-12-09. Identitas commit: `anandategarch <anandategarch@users.noreply.github.com>` sesuai CONVENTIONS §14.*
