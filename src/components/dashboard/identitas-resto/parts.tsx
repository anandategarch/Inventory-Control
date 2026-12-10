'use client';

// ============================================================
//  Identitas Resto — shared UI atoms
//  --------------------------------------------------------
//  Kontrak warna §15 (CONVENTIONS): red = defisit/memburuk/kritis,
//  emerald = surplus/membaik, amber = brand/waste/tekanan,
//  zinc = netral/data kurang. TIDAK ada indigo/blue.
//  Semua angka pakai tabular-nums; null → '–' (en-dash), tidak
//  pernah 0 palsu.
// ============================================================

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { FormulaInfo } from '@/components/dashboard/FormulaInfo';
import { fmtDecimal } from '@/lib/format';
import type { ArahDominan, HabitKategori, TrendTag, WstKey, WstDominant } from '@/lib/queries/identitas-resto/shared';

// ------------------------------------------------------------
// Format helpers lokal (pct di payload disimpan 0-100, fmtPct
// format.ts menerima fraksi — jadi pct 0-100 diformat di sini)
// ------------------------------------------------------------

export function pct1(v: number | null | undefined): string {
  return v == null || !Number.isFinite(v) ? '–' : `${fmtDecimal(v, 1)}%`;
}

export function pct0(v: number | null | undefined): string {
  return v == null || !Number.isFinite(v) ? '–' : `${fmtDecimal(v, 0)}%`;
}

// ------------------------------------------------------------
// SectionShell — kepala seksi penuh-lebar (FULL-WIDTH-SECTIONS)
// ------------------------------------------------------------
// DESKTOP-UIUX R3 (permintaan pengguna): tab Identitas TIDAK lagi
// memakai kartu berbingkai/berbayang — tiap bagian (A–F) dirender
// sebagai SEKSI penuh-lebar, ditumpuk ke bawah. Alasan: grid
// xl:grid-cols-2 memaksa tabel 7–9 kolom masuk kartu setengah-lebar
// (±690px @1440) sehingga min-w tabel (timeline 1000px, benchmark
// 760px) melahirkan scroll horizontal yang harus dilakukan pembaca.
// Seksi penuh-lebar (main px-6 max-w-1600 tanpa sidebar → ±1232px
// @1280) memuat seluruh kolom TANPA scroll horizontal.
// Struktur: tile ikon + judul (h3) + FormulaInfo + sub-baris,
// digarisbawahi border-b. Kontrak FormulaInfo/tooltip/warna §15/
// NULL ≠ nol tidak berubah sedikit pun.
// ------------------------------------------------------------

export function SectionShell({
  icon,
  iconCls,
  title,
  info,
  sub,
  children,
  contentCls = '',
}: {
  icon: ReactNode;
  iconCls: string;
  title: string;
  info: { formula: string; description: string; example?: string };
  sub?: ReactNode;
  children: ReactNode;
  contentCls?: string;
}) {
  return (
    <section className="min-w-0">
      <div className="flex items-start gap-2.5 min-w-0 border-b border-border/60 pb-2.5">
        <span className={`flex h-7 w-7 items-center justify-center rounded-lg border shrink-0 mt-0.5 ${iconCls}`}>
          {icon}
        </span>
        <div className="min-w-0 flex-1">
          {/* Judul seksi = heading dokumen (h3) — layout flat
              memberi struktur semantik yang kartu tidak punya;
              judul boleh wrap (text-balance), tidak pernah truncate. */}
          <h3 className="text-sm font-semibold flex items-start gap-1.5 min-w-0">
            <span className="text-balance min-w-0">{title}</span>
            <FormulaInfo formula={info.formula} description={info.description} example={info.example} />
          </h3>
          {sub != null && <div className="text-xs text-muted-foreground mt-0.5 tabular-nums min-w-0">{sub}</div>}
        </div>
      </div>
      <div className={`min-w-0 ${contentCls}`}>{children}</div>
    </section>
  );
}

// ------------------------------------------------------------
// Sub-block head — strip label sub-seksi (Waste/Susut/Trial)
// ------------------------------------------------------------

export function SubBlockHead({ label, right }: { label: string; right?: ReactNode }) {
  return (
    <div className="sticky top-0 z-[5] flex items-center justify-between gap-2 bg-background/95 dark:bg-zinc-900/95 backdrop-blur-sm px-3 py-1.5 border-b border-border/60">
      <span className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground shrink-0">{label}</span>
      {/* DESKTOP-UIUX: konteks kanan boleh wrap (angka populasi/Σ penting —
          truncate membuat syarat pembanding tidak terbaca di kolom sempit). */}
      {right != null && (
        <span className="text-[11px] text-muted-foreground tabular-nums min-w-0 text-right [overflow-wrap:anywhere]">
          {right}
        </span>
      )}
    </div>
  );
}

// ------------------------------------------------------------
// ScrollableHint — container scroll rumah tangga (WasteTab
// profile-table idiom: max-h + overflow-auto PLAIN div).
// --------------------------------------------------------
// Menggantikan pola `<ScrollArea h-auto max-h-*>` lama yang rusak:
// viewport Radix (height:100%) di root ber-height:auto = tinggi
// konten penuh → root max-h MENGKLIP baris bawah TANPA scrollbar
// yang berfungsi (radix-ui/primitives#1546) — konten tak terjangkau
// dan thead sticky tidak menempel. Idiom div overflow-auto
// (dipakai WasteTab/ItemTrendTable) membuat scroll vertikal +
// horizontal + sticky thead bekerja sekaligus.
//
// Tambahan hint horizontal (DESKTOP-UIUX): saat meja lebih lebar
// dari kartu (kolom setengah-lebar pada grid xl:grid-cols-2),
// gradien tepi kanan + chip "geser" memberi tahu bahwa ada kolom
// tersembunyi. Chip & gradien dekoratif (aria-hidden), hilang
// otomatis saat pengguna sudah sampai ujung kanan.
// ------------------------------------------------------------

export function ScrollableHint({
  scrollCls = '',
  children,
}: {
  /** Kelas tinggi/lebar container scroll, mis. 'max-h-96'. */
  scrollCls?: string;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [hintX, setHintX] = useState(false);
  const [hintY, setHintY] = useState(false);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const update = () => {
      setHintX(el.scrollWidth - el.clientWidth > 1 && el.scrollLeft + el.clientWidth < el.scrollWidth - 4);
      setHintY(el.scrollHeight - el.clientHeight > 1 && el.scrollTop + el.clientHeight < el.scrollHeight - 4);
    };
    update();
    el.addEventListener('scroll', update, { passive: true });
    const ro = new ResizeObserver(update);
    ro.observe(el);
    for (const child of Array.from(el.children)) ro.observe(child);
    return () => {
      el.removeEventListener('scroll', update);
      ro.disconnect();
    };
  }, []);

  return (
    <div className="group relative min-w-0">
      {/* DEEP-AUDIT-R2 (a11y): container scroll kini bisa difokus
          keyboard (tabIndex=0) — tabel min-w (timeline 1000px di
          kartu setengah-lebar) sebelumnya TIDAK terjangkau panah
          kiri/kanan; ring focus halus, inset supaya tidak menambah
          layout shift. */}
      <div
        ref={ref}
        tabIndex={0}
        className={`overflow-auto focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:ring-inset ${scrollCls}`}
      >
        {children}
      </div>
      {/* Fade tepi kanan: kolom tersembunyi di sebelah kanan (di atas thead
          sticky juga — supaya fade satu bidang penuh). Hilang saat sudah
          sampai ujung. */}
      {hintX && (
        <div
          className="pointer-events-none absolute inset-y-0 right-0 z-[11] w-10 bg-gradient-to-l from-background via-background/80 to-transparent dark:from-zinc-900 dark:via-zinc-900/80"
          aria-hidden="true"
        />
      )}
      {/* Fade tepi bawah: baris tersembunyi di bawah (scroll vertikal
          reachable — scrollbar overlay macOS/headless tak terlihat). */}
      {hintY && (
        <div
          className="pointer-events-none absolute inset-x-0 bottom-0 z-[11] h-8 bg-gradient-to-t from-background via-background/80 to-transparent dark:from-zinc-900 dark:via-zinc-900/80"
          aria-hidden="true"
        />
      )}
      {/* Chip "geser" aktif hanya saat hover container (desktop) — tidak
          pernah menutup data dalam kondisi diam; pojok kanan-atas = area
          thead sticky, bukan baris data. */}
      {hintX && (
        <span
          className="pointer-events-none absolute right-2 top-1.5 z-[12] rounded-md border border-border/70 bg-background/95 px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground opacity-0 shadow-sm transition-opacity group-hover:opacity-100 dark:bg-zinc-900/95"
          aria-hidden="true"
        >
          geser →
        </span>
      )}
    </div>
  );
}

// ------------------------------------------------------------
// EmptyRow — baris "tidak ada data" di dalam tabel
// ------------------------------------------------------------

export function EmptyRow({ colSpan, children }: { colSpan: number; children: ReactNode }) {
  return (
    <tr>
      <td colSpan={colSpan} className="px-3 py-6 text-center text-xs text-muted-foreground">
        {children}
      </td>
    </tr>
  );
}

// ------------------------------------------------------------
// Badges — kategori/tren/arah/W-S-T dominan
// ------------------------------------------------------------

const KATEGORI_META: Record<HabitKategori, { cls: string; title: string }> = {
  KONSISTEN: {
    cls: 'border-red-300 text-red-700 dark:border-red-800 dark:text-red-400 bg-red-50/60 dark:bg-red-950/30',
    title: 'Deviasi berulang di hampir semua periode dengan data, satu arah dominan — kebiasaan kokoh',
  },
  BERULANG: {
    cls: 'border-amber-300 text-amber-700 dark:border-amber-800 dark:text-amber-400 bg-amber-50/60 dark:bg-amber-950/30',
    title: 'Deviasi muncul > 1 periode — berulang tapi belum mendominasi periode dengan data',
  },
  FLUKTUATIF: {
    cls: 'border-zinc-300 text-zinc-700 dark:border-zinc-700 dark:text-zinc-300 bg-zinc-50/60 dark:bg-zinc-900/30',
    title: 'Arah campur antara defisit dan surplus — bukan pola satu arah',
  },
  SEKALI: {
    cls: 'border-zinc-300 text-zinc-600 dark:border-zinc-700 dark:text-zinc-400 bg-zinc-50/50 dark:bg-zinc-900/20',
    title: 'Hanya menyimpang sekali — belum jadi kebiasaan',
  },
  BELUM_CUKUP_DATA: {
    cls: 'border-zinc-200 text-zinc-500 dark:border-zinc-800 dark:text-zinc-400 bg-zinc-50/40 dark:bg-zinc-900/20',
    title: 'Periode dengan data < 2 — pola belum bisa dinilai',
  },
};

export function KategoriBadge({ kategori }: { kategori: HabitKategori }) {
  const meta = KATEGORI_META[kategori];
  return (
    <span
      title={meta.title}
      className={`inline-flex items-center rounded-md border px-1.5 py-0.5 text-[10px] font-semibold tracking-wide whitespace-nowrap ${meta.cls}`}
    >
      {/* DEEP-AUDIT-R2 (P2): enum `BELUM_CUKUP_DATA` tampil dengan
          underscore mentah — satu-satunya badge multi-kata. Kategori
          tetap identik (nilai enum dari payload tidak diubah);
          hanya dirender siap-baca. */}
      {kategori.replace(/_/g, ' ')}
    </span>
  );
}

const TREND_META: Record<TrendTag, { cls: string; label: string }> = {
  MENINGKAT: { cls: 'text-red-600 dark:text-red-400', label: '↗ Meningkat' },
  MEMBAIK: { cls: 'text-emerald-700 dark:text-emerald-400', label: '↘ Membaik' },
  STABIL: { cls: 'text-muted-foreground', label: '→ Stabil' },
  TIDAK_TERSEDIA: { cls: 'text-muted-foreground/60', label: '– Belum cukup titik' },
};

export function TrendTagView({ trend }: { trend: TrendTag }) {
  const meta = TREND_META[trend];
  return <span className={`text-[11px] font-medium tabular-nums whitespace-nowrap ${meta.cls}`}>{meta.label}</span>;
}

export function arahCls(arah: ArahDominan): string {
  if (arah === 'DEFISIT') return 'text-red-600 dark:text-red-400';
  if (arah === 'SURPLUS') return 'text-emerald-700 dark:text-emerald-400';
  if (arah === 'FLUKTUATIF') return 'text-zinc-600 dark:text-zinc-400';
  return 'text-muted-foreground';
}

export function arahLabel(arah: ArahDominan): string {
  if (arah === 'DEFISIT') return 'Defisit';
  if (arah === 'SURPLUS') return 'Surplus';
  if (arah === 'FLUKTUATIF') return 'Fluktuatif';
  return '–';
}

const WST_META: Record<WstKey, { label: string; chip: string; bar: string }> = {
  waste: { label: 'Waste', chip: 'text-amber-700 dark:text-amber-400', bar: 'bg-amber-500 dark:bg-amber-400' },
  susut: { label: 'Susut', chip: 'text-orange-700 dark:text-orange-400', bar: 'bg-orange-500 dark:bg-orange-400' },
  trial: { label: 'Trial', chip: 'text-teal-700 dark:text-teal-400', bar: 'bg-teal-500 dark:bg-teal-400' },
};

export function wstMeta(key: WstKey) {
  return WST_META[key];
}

export function wstDominantLabel(d: WstDominant): string | null {
  if (d === 'W-DOMINANT') return 'Waste';
  if (d === 'S-DOMINANT') return 'Susut';
  if (d === 'T-DOMINANT') return 'Trial';
  return null;
}

// ------------------------------------------------------------
// MiniBar — bar horizontal sebaran per-periode (non-dekoratif:
//  panjang bar = nominal bulan itu, relatif ke max bulan)
// ------------------------------------------------------------

export function MiniBar({ value, max, cls }: { value: number; max: number; cls: string }) {
  // DEEP-AUDIT-R2 (P1): value ≤ 0 dulu merender sliver 2% — bulan
  // covered dengan nominal 0 TERBUKTI terlihat seperti "ada nilai
  // kecil", dan bulan tak-covered (pemanggil mengirim 0 + cls muted)
  // ikut tampak sebagai titik nilai. Kini: nol/tak-terbukti = track
  // kosong. Pembeda NULL ≠ nol tetap dibawa pemanggil lewat teks
  // nominal ('–' italic + tooltip) vs "Rp 0" — bukan lewat bar.
  const w = max > 0 && value > 0 ? Math.max(2, Math.round((value / max) * 100)) : 0;
  return (
    <div className="h-1.5 w-full rounded-full bg-muted overflow-hidden" aria-hidden="true">
      <div className={`h-full rounded-full ${cls}`} style={{ width: `${w}%` }} />
    </div>
  );
}
