// ============================================================
//  report-version — PDF report design version (`rv`)
//  --------------------------------------------------------
//  GODSPLIT-W2-A: single source of truth untuk rv — sebelumnya
//  disalin manual di useDashboardActions.ts (client) +
//  export-report/route.ts (server cache key).
//
//  `rv` forks BOTH cache layers on every report design change:
//    • Client — URL param `?rv=` (useDashboardActions handleExport):
//      busts the CDN/edge cache. Ignored server-side (Zod strips
//      unknown params); its only job is a fresh URL.
//    • Server — cache-key `extra.rv` (/api/export-report route):
//      forks the SWR/DB cache namespace (swr.ts 3b serves EXPIRED
//      rows unbounded, so a forgotten bump = a pre-deploy PDF served
//      forever under the old key — see the STALE-PDF note there).
//  Bump this ONE const and both layers fork together — the old
//  two-site "keep in sync" ritual (and its missed-bump incidents,
//  see the changelog below) is gone for good.
//
//  Import-safe from BOTH client components and server routes —
//  pure constants only, no server-only imports.
// ============================================================

/**
 * Current PDF report design version. String on purpose: it is spliced
 * verbatim into the export URL param and the server cache-key `extra`
 * (both were the literal '15' before GODSPLIT-W2-A) — both sites must
 * keep producing the identical string.
 */
export const REPORT_DESIGN_VERSION = '24';

// ============================================================
//  rv changelog — full history (GODSPLIT-W2-A moved it here so the
//  two former in-file copies die together with the manual sync).
//  Entries are verbatim from those copies; the trailing "Keep in sync
//  with the rv extra in /api/export-report" sentences are dropped
//  (the sync is now this module). PDFCOLOR-8 and the VAR12 scope note
//  existed only in the old export-report/route.ts copy.
// ============================================================
// REFINE-3: rv 5 — heat text fix, section 6 anomali, vs Rata-rata
// Area column, weekly composition + accumulation charts, renumbering.
// REFINE-4: rv 6 — Rata-rata Absolute + magnitude comparisons, 6.2
// flip detection, section 5 signed cells + abs heat, section 9
// per-pair grouping, 8.2 resto setara terms, plain-percent Selisih.
// HEAT-SIGN: rv 7 — section 5 heat cells encode the SIGN (red ramp =
// loss side, green ramp = surplus side; magnitude picks the step).
// PEERTOP/PEERTOP-R1: rv 8 — NEW PDF section 8.3 (Top Item Resto
// Setara — bersama vs khusus; Ranking Resto di antara Resto yang
// Selevel per Item; QTY Deviasi signed; Rata-rata Absolute |QTY|) +
// 8.4 removed. This bump was MISSING when PEERTOP landed — same URL
// hit the CDN's old cached response AND the server's stale SWR row
// (user: "kok di laporan PDF tidak ada perubahan?").
// PEERTOP-R2: rv 9 — 8.3 re-titled "Item di Resto lain (yang setara
// penjualan <nama resto>) jika dilihat dari TOP Item nya"; headers
// pakai NAMA resto (Rangking/Nominal/QTY Deviasi (KWGGAL), 8.2 juga);
// "Top di" = top-3 resto by |nominal|, target ikut bila termasuk.
// PEERTOP-R3: rv 10 — bug fix "Top di" (user: "misal resto target
// 11/11 tapi juga muncul di top di"): basis kini RANK() yang sama
// dengan kolom Rangking — target muncul di Top di persis ketika
// itemRank ≤ 3.
// BUGHUNT-Q1: rv 11 — "Rata-rata Historical" tabel 3.3-3.6 kini
// per-periode (SUM per periode lalu AVG, bukan AVG per baris mentah
// yang understated k× untuk multi-record per periode); angka kolom
// historis + persentase fmtVsHist berubah.
// PDFCOLOR-1: rv 12 — minus-RED on VALUE columns (user: "terkait
// minus atau penurunan harusnya warna merah"): KPI hero cards,
// current/previous columns of sections 1/2/7, 3.3-3.6 QTY columns,
// 4.1/4.2 nominal columns, 6.1/6.2 signed columns, 8.2 QTY columns
// (8.3 already was minus-red). The S7 trend table now agrees with
// its own red diverging bars. Render-only — no data change.
// PDFCOLOR-8: "Nominal Deviasi to Sales" change columns (S1/S2/
// cover) kini MAGNITUDE growth (calcGrowthAbs) — signed formula
// + goodUp=false membalik warna di sisi loss (rasio memburuk
// dicetak hijau ▼). Included in the same rv 12 bump.
// VAR10: rv 13 — tabel 4.1 Memburuk & 4.2 Membaik kini 10 item per
// sisi (was 5; user request). Data + render change (q-variance sv
// 2→3).
// VAR11: rv 14 — (a) chart "Akumulasi Mingguan — Total Deviasi" kini
// akumulasi SIGNED nominalDeviasi (user: "aku mau sum nilai asli /
// signed" — was absTotal magnitude); (b) section 9 Plus Minus kini
// re-ranked by pair BALANCE (disparityPct ASC — Net kecil, user:
// "harusnya selisih dikit") + q-flip-rank limit 10→200 (limit is in
// the cache key; sv stays 2).
// VAR12: rv 15 — section 6.3 "Analisis Pola Item (Massal / Regional /
// Lokal)" baru di PDF (user: "Analisis Pola item masukin juga ke pdf
// terutama bagian anomali item"; queryItemConsistency langsung — no
// new q-* namespace). (Penghapusan "Peluang Perbaikan (Rp)" +
// "Action Plan" adalah perubahan dashboard — bukan bagian cache PDF.)
// W10: rv 16 — NEW PDF section 5 "Analisis Waste" (atribusi loss W/S/T
// vs residual + skenario p HIPOTESIS + decile-shift + snapshot top waste
// dari q-topcat) + sat baris atribusi di ExecutiveStatus; tail renumbered
// (itemTrend 5→6, anomali 6→7, trend 7→8, peer 8→9, flip 9→10 — keys
// unchanged). Data + render change (new q-waste-network sv 1; q-topcat sv
// stays 2 — row shape unchanged, only the fetch gate widened).
// GODSPLIT-W2-A: bumping THIS ONE const forks both cache layers (the
// client's ?rv= param + the server cache-key extra import the SAME const
// — the old two-site "keep in sync" ritual IS this module).
// SUBSECTION-1: rv 17 — ?sections= now accepts sub-section tokens
// ('topItems:nominal' — only that sub-block renders; the section header
// still prints, numbering stays FIXED). Bare keys keep their exact
// pre-17 semantics (whole section), and the new tokens fork fresh cache
// keys by construction — this bump is belt-and-braces per the STALE-PDF
// convention (new token combos + rv17 + deploy-SHA all agree).
// LEAGUE-AREA: rv 18 — NEW PDF sections 11 "Peringkat Resto" (every
// resto in the population scope, ONE row each, ranked by |nominal
// deviasi| DESC, focus resto highlighted amber + bold — the PDF twin
// of ITEM-HL-B) + 12 "Perbandingan Area" (every area one row + |nominal|
// bar chart; selected area highlighted). Data via queryOutletHealthRanking
// (shared q-outlet-agg scan — no new namespace) + queryAreaAnalysis (the
// SAME q-area row the analysis pipeline builds); the outlet filter is
// stripped at both fetches (populationFilters). Sales nominals stay
// hidden (REFINE-1) — only the loss/sales RATIO prints.
// CUSTOM-COMPARE: rv 19 — NEW PDF section 13 "Komparasi Pilihan" (user:
// "pilih resto mlgpar, pembanding bdgsek … atau beberapa resto / pakai
// area"): focus resto + USER-PICKED comparators (?compareOutlets /
// ?compareAreas — areas expand to their whole outlet population
// server-side) side by side — 13.1 KPI table (11.1 columns, focus amber),
// 13.2 |nominal| bar chart, 13.3 per-item breakdown vs rata-rata
// pembanding (queryCustomCompareItems — direct call, no new q-*).
// ?compareOutlets/?compareAreas ride the route cache key (cmpOutlets /
// cmpAreas extras) so two different comparator sets can never share a
// cache row (the PERF-CACHE-04 bug class).
// BUGHUNT-COMPARE + CC-NAMES-1 (user: "mode compare 2 resto di laporan
// pdf header nya pakai nama resto nya aja jangan kaya misal resto
// pembanding"): rv 20 — section 13 headers/subheads/kolom memakai NAMA
// resto di mode 2-resto ("13. Komparasi BKSGOL vs CKGPAH"; kolom
// pembanding "QTY Deviasi (CKGPAH)", tanpa kolom hitungan) + CC-PARITY-1
// (13.3 sisi fokus kini agregasi baris ber-deviasi saja — populasi yang
// sama dengan 9.2, angka % Dev/BOM fokus tidak lagi ter-dilute baris
// zero-dev) + catatan missing-area/13.3 diperjelas + hitungan provenance
// disjoint + LEAGUE-POLISH-1 (§11 negColor mati di kolom QTY unsigned,
// tie-break rank liga, label Top-14 §12, label metrik §12 jujur
// "Nominal Loss/Surplus").
// VERSUS-2R (user: "aku mau sekarang dari poin 1 sampai 12 itu adalah
// laporan versus jadi Resto BKS gol versus ckg Pak ... jadi ada dua
// mode"): rv 21 — NEW mode laporan "Versus — 1 Resto vs 1 Resto"
// (?versus=CODE): seluruh sections 1-12 dirender kepala-kepala — tabel VS
// KPI side-by-side di awal section 1/2 + blok per-resto ber-badge NAMA
// resto; section 11 liga dengan KEDUA resto ter-highlight; section 12
// satu tabel; section 13 otomatis duo "Komparasi A vs B" (pembanding =
// resto versus). Pipeline data jalan 2x (fokus + pembanding, sequential —
// query unscoped/nasional kebagian warm q-* di panggilan kedua);
// ?versus fork cache key route (extra.versus) sehingga mode standar dan
// mode versus tidak pernah berbagi baris cache (kelas PERF-CACHE-04).
// DUEL-LR (user: "misal mode compare harusnya layout nya kiri dan
// kanan bukan atas bawah kan? nama nya juga compare"): rv 22 — dokumen
// versus kini A4 LANDSCAPE dan sections 1-10 dirender DUA KOLOM
// tersinkronisasi: resto fokus KIRI, resto pembanding KANAN (pdf/columns.ts
// record-replay engine; badge NAMA per kolom; chip "(lanjutan)" di
// halaman lanjutan; emblem VS di gutter tengah). Tabel VS full-width di
// awal section 1/2 tetap; sections 11-13 full-width. Mode standar tetap
// portrait byte-identical (geom default PORTRAIT_GEOM).
// DUEL-CLEAN (user: "gak perlu ada header atau footer yang gak perlu di
// laporan pdf" — keluhan berulang; "kok sama saja masih ada Laporan
// Versus Deviasi · MLGPAR vs BDGSEK · Oktober di header?"): rv 23 —
// laporan versus TANPA header sama sekali: (a) judul cover halaman 1
// "Laporan Versus Deviasi / X vs Y · <bulan>" DIHAPUS — halaman 1
// langsung dimulai dari konten (badge NAMA kedua sisi + kartu KPI 2×2
// + emblem VS); (b) running header kecil di halaman 2+ DIHAPUS untuk
// mode versus — halaman lanjutan langsung dimulai dari chip
// "(lanjutan)". Mode standar TIDAK berubah (cover REFINE-2 + running
// header minimal tetap, byte-identical). Footer memang sudah tidak ada
// sejak DESAIN-SIMPEL. Nama file unduhan & metadata Title PDF tetap
// membawa identitas duel (CC-NAMES-1).
// KOMP-NAMA-1 (user: "Komparasi Top ITem MLGPAR dibanding BDGSEK_WEEK
// 2 Desember 2026 nama file pdf export file komparasi jadi gitu dong"):
// rv 24 — nama file unduhan mode versus berganti ke pola milik user
// sendiri: "Komparasi[_Top_Item]_<kode fokus>_dibanding_<kode versus>_<
// WEEK n>_<Bulan> <Tahun>.pdf" (segmen 'Top Item' hanya bila ?sections=
// membawa topItems; builder bersama di src/lib/export-filename.ts,
// dipakai server Content-Disposition + fallback FE). Byte PDF tidak
// berubah — hanya nama file di dalam baris cache { bufferBase64, fileName };
// bump rv memastikan baris cache lama (nama lama "Laporan_Versus_...")
// tidak pernah tersaji lagi setelah deploy (kelas bug STALE-PDF).
