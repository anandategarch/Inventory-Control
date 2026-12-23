'use client';

import { useMemo, useState } from 'react';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from '@/components/ui/dialog';
import { Checkbox } from '@/components/ui/checkbox';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import {
  FileDown,
  Loader2,
  CheckCheck,
  Square,
  ChevronRight,
  Swords,
  Globe2,
  BookmarkPlus,
  X,
} from 'lucide-react';
import {
  EXPORT_SECTIONS,
  exportSubToken,
  compactSectionTokens,
  expandSectionTokens,
  isSectionOn,
  type ExportSection,
} from '@/lib/export-sections';
// SAVED-EXPORT-1 — saved export presets ("saved tampilan") for the
// recurring "export all resto" / "export komparasi" flows.
import {
  createExportPreset,
  loadExportPresets,
  persistExportPresets,
  presetConfigIssue,
  removeExportPreset,
  upsertExportPreset,
  MAX_EXPORT_PRESETS,
  MAX_PRESET_NAME_LEN,
  type ExportPreset,
} from '@/lib/export-presets';
// CUSTOM-COMPARE — section 13's comparator picker (resto + area picks).
import {
  ExportComparatorPicker,
  type ComparatorOutlet,
  type ComparatorRecommendation,
  type VersusRecPanel,
} from './ExportComparatorPicker';
// VERSUS-REC — per-outlet sales for the active period (versus picker's
// same-area, smallest-gap recommendations).
import { useOutletSales } from '@/hooks/useOutletSales';

// H-5: '5. Analisis Korelasi BOM' removed per user request (same removal
// series as Loss-to-Sales / Kepatuhan).
// EXPAND-1: report grew 6 → 9 sections.
// EXPORT-PDF: output switched .docx → .pdf (full design + charts).
// EXPORT-TRIM (user request): report trimmed 13 → 6 sections — only
// Ringkasan (renamed from "Ringkasan Eksekutif"), Perubahan vs Periode
// Pembanding, Item Prioritas, Perubahan Item, Trend Item Multi-Periode,
// Trend Antar Periode remain. Section numbering is FIXED (stable across
// ?sections= selections — mirrors pdf-builder.ts). Keep the keys in sync
// with EXPORT_SECTION_KEYS (validation.ts).
// REFINE-1 (user request): + section 7 (Resto dengan Penjualan Kurang
// Lebih Sama — peer-to-peer dengan breakdown per item) + section 8 (Item
// yang Kemungkinan Plus Minus antar Periode — flip antar periode). Nominal
// penjualan tidak pernah dicetak di laporan (angka rahasia).
// REFINE-3 (user request): + section 6 (Item Anomali vs Riwayat Sendiri —
// kuantitas vs rata-rata riwayat sendiri, same-week antar bulan); trend
// renumbered 6→7 (+ komposisi per minggu & akumulasi mingguan), peer 7→8,
// flip 8→9.
// W10 (Atribusi + Skenario Sensitivitas Residual): + section 5 (Analisis
// Waste — atribusi loss W/S/T vs residual + skenario p HIPOTESIS +
// pergeseran decile + snapshot top waste item), inserted after the
// variance context; REFINE-3 precedent renumber: itemTrend 5→6, anomali
// 6→7, trend 7→8, peer 8→9, flip 9→10 (keys unchanged).
// SUBSECTION-1 (user request: "waktu export laporan pdf kan ada section
// yang bisa aku centang namun tiap section ada anak nya lagi atau sub
// section. nah sub section ini juga harusnya bisa aku centang juga"):
// the section rows now carry INDENTED sub-section checkboxes — every
// numbered sub-block the PDF itself prints (3.1-3.6, 4.1/4.2, 5.1-5.3,
// 7.1-7.3, 9.1-9.3 + the table/chart blocks of sections 2 & 8) is
// individually selectable. The key/token registry moved to
// src/lib/export-sections.ts (single source of truth shared with the
// server's validation + render gates — this file's local SECTIONS array
// is gone). Parent checkboxes are TRI-STATE (all/partial/none) and
// toggle all children; sections without sub-blocks (1, 6, 10) are plain
// rows exactly as before.

// Section descriptions (UI copy only — the keys/labels/sub tree live in
// export-sections.ts). Parent sections that enumerate their content via
// sub rows carry a one-line summary instead of the old full inventory.
const SECTION_DESCRIPTIONS: Record<string, string> = {
  exec: 'Kartu KPI + tabel metrik: Nominal Deviasi, QTY, rasio, dengan growth vs pembanding (nominal penjualan disembunyikan)',
  growth:
    'Perubahan tiap metrik vs periode pembanding (nominal penjualan disembunyikan)',
  topItems:
    'Enam ranking penyimpangan terbesar: QTY prev, rata-rata per bulan, rata-rata area + vs rata-rata area',
  variance:
    'Item dengan perubahan selisih nominal terbesar vs periode pembanding (memburuk / membaik)',
  waste:
    'Atribusi loss window same-week: terjelaskan W/S/T vs residual + skenario sensitivitas + snapshot top waste item',
  itemTrend:
    'Matriks 15 item teratas × periode (maks 7 bulan) dengan sel warna panas + trend terakhir',
  anomali:
    'Item dengan QTY deviasi paling jauh dari rata-rata riwayatnya sendiri (same-week antar bulan, penyimpangan ≥ 50% dari baseline)',
  trend:
    'Metrik per periode + grafik: nominal deviasi, loss vs surplus, komposisi per minggu, akumulasi mingguan',
  peer: 'Resto lain dengan total penjualan kurang lebih sama: nominal deviasi yang dihasilkan + breakdown per item (kuantitas, % to BOM)',
  flip: 'Item yang QTY deviasinya berbalik arah (plus menjadi minus / sebaliknya) antar periode sejenis',
  outletLeague:
    'Semua resto dalam scope filter SATU BARIS PER RESTO (satu per satu), peringkat dari nominal deviasi terbesar, resto terpilih di-highlight; nominal penjualan disembunyikan',
  areaCompare:
    'Semua area berdampingan satu per satu: jumlah resto, nominal deviasi, % Dev/BOM, % Loss to Sales + grafik per area',
  customCompare:
    'Resto fokus vs PEMBANDING PILIHAN SENDIRI: beberapa resto tertentu (mis. mlgpar vs bdgsek) dan/atau seluruh resto per area: tabel KPI, grafik, dan breakdown per item; pilih pembanding di panel di bawah',
};

/** Every selectable token: leaf bare keys + every parent's sub tokens. */
function allTokens(): Set<string> {
  const s = new Set<string>();
  for (const sec of EXPORT_SECTIONS) {
    if (!sec.subs) s.add(sec.key);
    else for (const sub of sec.subs) s.add(exportSubToken(sec.key, sub.key));
  }
  return s;
}

/** The DEFAULT selection (dialog open + reset on close): everything
 *  EXCEPT section 13 — CUSTOM-COMPARE needs a comparator set the legacy
 *  flow never picked, so shipping it pre-checked would disable the
 *  Export button on every dialog open (the "export everything in one
 *  click" flow must stay untouched). Section 13 is opt-in: check it,
 *  the comparator panel appears, pick resto/area, export. */
function defaultTokens(): Set<string> {
  const s = allTokens();
  for (const t of [...s]) {
    if (t === 'customCompare' || t.startsWith('customCompare:')) s.delete(t);
  }
  return s;
}

/** The comparator selection payload handed to the export action. */
export interface ComparatorSelection {
  outlets: string[];
  areas: string[];
}

// VERSUS-2R — the report mode (user: "jadi ada dua mode yaitu poin 1
// sampai 12 nya Resto itu sendiri versus area atau versus Resto lain
// yang banyak dan mode satunya lagi satu Resto itu versus satu Resto
// lainnya").
//   'standar' — sections 1-12 = data resto fokus vs area/populasi
//               (perilaku lama, default);
//   'versus'  — sections 1-12 = resto fokus vs SATU resto pembanding
//               (laporan versus, mis. BKSGOL vs CKGPAH).
export type ExportMode = 'standar' | 'versus';

interface ExportDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onExport: (
    sections: string[],
    compare?: ComparatorSelection,
    /** VERSUS-2R — the versus comparator's outlet code (mode 'versus'
     *  only; the URL param ?versus=). */
    versus?: string,
  ) => void;
  isExporting: boolean;
  /** CUSTOM-COMPARE — every outlet for the comparator picker (/api/status
   *  cache; no extra fetch). */
  outlets: ComparatorOutlet[];
  /** CUSTOM-COMPARE — every area name. */
  areas: string[];
  /** CUSTOM-COMPARE — the Resto tab's Filter Resto (the export's focus). */
  focusOutlet: string | null;
  /** The focus outlet's display name (resolved from the status cache). */
  focusOutletName: string | null;
  /** VERSUS-REC — the active dashboard period (month label + week label);
   *  the versus picker's sales-gap recommendations are computed for THIS
   *  period (the same period the export itself will use). */
  periodMonth: string | null;
  /** VERSUS-REC — see periodMonth. */
  periodWeek: string | null;
}

export function ExportDialog({
  open,
  onOpenChange,
  onExport,
  isExporting,
  outlets,
  areas,
  focusOutlet,
  focusOutletName,
  periodMonth,
  periodWeek,
}: ExportDialogProps) {
  const [selected, setSelected] = useState<Set<string>>(() => defaultTokens());
  // CUSTOM-COMPARE — the comparator picks (reset together with the
  // section selection on every open→false transition, BUG-3-b A5).
  const [compareOutlets, setCompareOutlets] = useState<string[]>([]);
  const [compareAreas, setCompareAreas] = useState<string[]>([]);
  // VERSUS-2R — the report mode + the single versus pick (same reset
  // semantics as the comparator picks above).
  const [mode, setMode] = useState<ExportMode>('standar');
  const [versusOutlet, setVersusOutlet] = useState<string[]>([]);
  // SAVED-EXPORT-1 — the preset shelf: the SAVED views themselves live in
  // localStorage (loaded on every open — see the open-transition block
  // below); the live selection still resets per BUG-3-b A5, presets are
  // the explicit one-click counterpart. `appliedPresetId` only drives the
  // chip highlight — ANY manual mutation clears it (the preset no longer
  // describes what's on screen). `presetNote` is inline feedback (save
  // confirmation / the cap refusal) — no toast dependency here.
  const [presets, setPresets] = useState<ExportPreset[]>([]);
  const [presetName, setPresetName] = useState('');
  const [appliedPresetId, setAppliedPresetId] = useState<string | null>(null);
  const [presetNote, setPresetNote] = useState<string | null>(null);

  // SUBSECTION-1: leaf rows toggle their bare key; parent rows toggle ALL
  // of their sub tokens (tri-state — see parentChecked below).
  const toggleSection = (section: ExportSection) => {
    setAppliedPresetId(null);
    setSelected((prev) => {
      const next = new Set(prev);
      if (!section.subs) {
        if (next.has(section.key)) next.delete(section.key);
        else next.add(section.key);
        return next;
      }
      const subTokens = section.subs.map((sub) =>
        exportSubToken(section.key, sub.key),
      );
      const allOn = subTokens.every((t) => next.has(t));
      if (allOn) subTokens.forEach((t) => next.delete(t));
      else subTokens.forEach((t) => next.add(t));
      return next;
    });
  };

  const toggleSub = (sectionKey: string, subKey: string) => {
    setAppliedPresetId(null);
    const token = exportSubToken(sectionKey, subKey);
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(token)) next.delete(token);
      else next.add(token);
      return next;
    });
  };

  const selectAll = () => { setAppliedPresetId(null); setSelected(defaultTokens()); };
  const deselectAll = () => { setAppliedPresetId(null); setSelected(new Set()); };

  // Parent tri-state: true (every sub on) | 'indeterminate' (some) | false.
  const parentChecked = (section: ExportSection): boolean | 'indeterminate' => {
    if (!section.subs) return selected.has(section.key);
    const on = section.subs.filter((sub) =>
      selected.has(exportSubToken(section.key, sub.key)),
    ).length;
    if (on === section.subs.length) return true;
    if (on > 0) return 'indeterminate';
    return false;
  };

  // A section is ACTIVE when it (leaf) or ≥1 of its sub tokens is on.
  const activeSectionCount = EXPORT_SECTIONS.filter((sec) =>
    sec.subs
      ? sec.subs.some((sub) => selected.has(exportSubToken(sec.key, sub.key)))
      : selected.has(sec.key),
  ).length;

  // CUSTOM-COMPARE — is section 13 (or any of its sub tokens) selected?
  // Drives the comparator panel + the export-button validation.
  const customCompareActive = isSectionOn([...selected], 'customCompare');
  const compareCount = compareOutlets.length + compareAreas.length;
  // VERSUS-2R — in versus mode section 13 auto-compares against the
  // versus resto server-side, so the user's OWN picks are not required
  // (compareMissing only gates mode standar).
  const compareMissing = mode === 'standar' && customCompareActive && compareCount === 0;
  // VERSUS-2R — mode versus validation: exactly ONE comparator + a focus
  // resto (the server's Zod guard enforces the same rules; this keeps the
  // Export button honest before the request).
  const versusMode = mode === 'versus';
  const versusPick = versusOutlet[0] ?? null;
  const versusMissingFocus = versusMode && !focusOutlet;
  const versusMissingPick = versusMode && !versusPick;
  const versusInvalid = versusMissingFocus || versusMissingPick;
  const versusPickName = versusPick
    ? outlets.find((o) => o.code === versusPick)?.name ?? versusPick
    : null;

  // VERSUS-REC — per-outlet sales for the ACTIVE period (month + week),
  // fetched ONLY while the dialog is open in versus mode with a focus
  // resto (TanStack dedupes re-opens; 5-min staleTime in the hook).
  // Failures are non-blocking: the picker degrades to the plain list.
  const outletSalesQuery = useOutletSales(
    periodMonth,
    periodWeek,
    open && versusMode && Boolean(focusOutlet),
  );

  // VERSUS-REC — recommendation panel: same-AREA candidates ranked by
  // |sales gap| vs the focus resto, smallest first (top 5). Pure compute
  // over the fetched rows + the status cache (area names) — no extra
  // request. The ±10% band test matches peer-band.ts's PEER_BAND_TOLERANCE
  // (duplicated as a literal so the client never imports a Prisma-bearing
  // module).
  const versusRecPanel = useMemo<VersusRecPanel | null>(() => {
    if (!versusMode) return null;
    const salesRows = outletSalesQuery.data?.outlets;
    const focusArea = outlets.find((o) => o.code === focusOutlet)?.area ?? null;
    const focusSales = focusOutlet
      ? salesRows?.find((r) => r.outletCode === focusOutlet)?.sales ?? null
      : null;
    if (!salesRows || !focusOutlet || !focusArea) {
      return { area: focusArea, focusSales: null, loading: outletSalesQuery.isLoading, error: outletSalesQuery.isError, items: [] };
    }
    const items: ComparatorRecommendation[] = focusSales != null && focusSales > 0
      ? salesRows
          .filter((r) => r.outletCode !== focusOutlet && r.area === focusArea && r.sales > 0)
          .map((r) => {
            const gap = Math.abs(r.sales - focusSales);
            return {
              code: r.outletCode,
              name: r.outletName,
              sales: r.sales,
              gap,
              gapPct: gap / focusSales,
              inBand: gap <= focusSales * 0.1,
            };
          })
          .sort((a, b) => a.gap - b.gap)
          .slice(0, 5)
      : [];
    return { area: focusArea, focusSales, loading: false, error: outletSalesQuery.isError, items };
  }, [versusMode, outletSalesQuery.data, outletSalesQuery.isLoading, outletSalesQuery.isError, outlets, focusOutlet]);

  // FIX (BUG-3-b A5): handleExport in the parent (useDashboardActions) closes
  // the dialog PROGRAMMATICALLY via setExportDialogOpen(false) — that path
  // never ran the reset in handleOpenChange, so a reduced selection
  // ("2/6 section") silently persisted to the next open. Reset on every
  // open→false transition (user-initiated AND programmatic) so the next open
  // starts fresh. Uses the React-recommended "adjust state during render"
  // pattern (same as SettingsDialog BUG FIX #005) — no setState-in-effect.
  const [prevOpen, setPrevOpen] = useState(open);
  if (open !== prevOpen) {
    setPrevOpen(open);
    if (!open) {
      // CUSTOM-COMPARE: the comparator picks reset together with the
      // section selection (same BUG-3-b A5 reset semantics).
      // VERSUS-2R: the mode + versus pick reset too — the next open
      // always starts in mode standar with a clean slate.
      setSelected(defaultTokens());
      setCompareOutlets([]);
      setCompareAreas([]);
      setMode('standar');
      setVersusOutlet([]);
      // SAVED-EXPORT-1: the preset shelf itself PERSISTS (that is the
      // point); only the transient dialog-local preset state resets.
      setPresetName('');
      setAppliedPresetId(null);
      setPresetNote(null);
    } else {
      // SAVED-EXPORT-1: (re)read the shelf on every open — cheap, and a
      // write from another tab lands on the next open.
      setPresets(loadExportPresets());
    }
  }

  // ============================================================
  //  SAVED-EXPORT-1 — preset actions (apply / save / delete)
  //  --------------------------------------------------------
  //  Apply = wholesale state restore (mode + sections expanded back to
  //  the dialog's full sub-token form via expandSectionTokens — the
  //  compact URL form cannot drive parentChecked — + the mode's picks).
  //  Save = snapshot the CURRENT config (compactSectionTokens, the URL
  //  form) under a name; same name → overwrite (update), new name at the
  //  cap → refused with a note. Delete = remove + persist.
  // ============================================================
  const applyPreset = (preset: ExportPreset) => {
    setMode(preset.mode);
    setSelected(new Set(expandSectionTokens(preset.sections)));
    setCompareOutlets(preset.mode === 'standar' ? preset.compareOutlets : []);
    setCompareAreas(preset.mode === 'standar' ? preset.compareAreas : []);
    setVersusOutlet(preset.mode === 'versus' && preset.versus ? [preset.versus] : []);
    setAppliedPresetId(preset.id);
    setPresetNote(null);
  };

  const handleSavePreset = () => {
    const name = presetName.trim();
    if (!name) return;
    const existing = presets.find((p) => p.name === name);
    if (!existing && presets.length >= MAX_EXPORT_PRESETS) {
      setPresetNote(`Maksimal ${MAX_EXPORT_PRESETS} preset — hapus salah satu dulu.`);
      return;
    }
    // FIX (BUGHUNT-R10 / TEMUAN-M1): validasi SAVE = validasi LOAD. Tanpa ini
    // user bisa menyimpan preset 0-section / mode Versus tanpa pembanding —
    // parseExportPreset membuang baris seperti itu saat load → preset yang
    // barusan "tersimpan" hilang diam-diam pada buka dialog berikutnya.
    // presetConfigIssue memakai aturan EXACT yang dipakai parseExportPreset
    // (sections valid ≥ 1; versus wajib ada pick) — pesannya inline di shelf.
    const saveIssue = presetConfigIssue({
      mode,
      sections: compactSectionTokens(selected),
      compareOutlets: mode === 'standar' ? compareOutlets : [],
      compareAreas: mode === 'standar' ? compareAreas : [],
      versusOutlet,
    });
    if (saveIssue) {
      setPresetNote(saveIssue);
      return;
    }
    const preset = createExportPreset(name, {
      mode,
      sections: compactSectionTokens(selected),
      compareOutlets: mode === 'standar' ? compareOutlets : [],
      compareAreas: mode === 'standar' ? compareAreas : [],
      versusOutlet,
    });
    const next = upsertExportPreset(presets, preset);
    setPresets(next);
    persistExportPresets(next);
    setAppliedPresetId(next.find((p) => p.name === name)?.id ?? null);
    setPresetName('');
    setPresetNote(existing
      ? `Preset "${name}" diperbarui.`
      : `Preset "${name}" tersimpan.`);
  };

  const handleDeletePreset = (id: string) => {
    const next = removeExportPreset(presets, id);
    setPresets(next);
    persistExportPresets(next);
    if (appliedPresetId === id) setAppliedPresetId(null);
  };

  const handleExport = () => {
    // compactSectionTokens: a parent with EVERY sub selected collapses to
    // its bare key (byte-compatible with the pre-SUBSECTION-1 full-section
    // URLs — shares the server cache row); a partial selection expands to
    // the selected sub tokens.
    const tokens = compactSectionTokens(selected);
    // VERSUS-2R — mode versus: hand the single comparator to the export
    // action (?versus=). Section 13 (when checked) compares against this
    // SAME resto server-side — its own picker stays a mode-standar tool.
    if (versusMode) {
      onExport(tokens, undefined, versusPick ?? undefined);
      return;
    }
    // CUSTOM-COMPARE — hand the comparator picks to the export action ONLY
    // when section 13 is actually in the token list (a stale pick with the
    // section unchecked must not fork the server cache key).
    if (customCompareActive && compareCount > 0) {
      onExport(tokens, { outlets: compareOutlets, areas: compareAreas });
    } else {
      onExport(tokens);
    }
  };

  const handleOpenChange = (next: boolean) => {
    onOpenChange(next);
  };

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="sm:max-w-[600px] max-h-[85dvh] flex flex-col overflow-hidden">
        <DialogHeader className="shrink-0">
          <DialogTitle className="flex items-center gap-2 text-base">
            <FileDown className="h-4 w-4" />
            Export ke PDF (.pdf)
          </DialogTitle>
          <DialogDescription className="text-xs">
            {/* FIX (BUGHUNT-R2 / pasca-FILTERDROP-1): dropped "(atau filter resto
                global)" — the global resto filter no longer exists; export scope
                comes only from the Resto tab's "Filter Resto" picker (focusOutlet).
                VERSUS-2R: two report modes — Standar (sections 1-12 = resto
                fokus vs area/populasi) or Versus (1 resto vs 1 resto). */}
            Pilih mode laporan + section yang ingin di-export: sub-section di
            bawah tiap section juga bisa dicentang sendiri. Laporan PDF dengan
            desain penuh dan grafik. Filter resto mengikuti Filter Resto di tab
            Resto Analysis. Mode <b>Versus</b> menjadikan section 1–12 laporan
            duel kiri-kanan (PDF landscape: resto fokus di kiri, pembanding di
            kanan); section 13 tetap membandingkan resto fokus dengan pembanding
            pilihan sendiri.
          </DialogDescription>
        </DialogHeader>

        {/* VERSUS-SCROLL-1 (user: "aku kurang suka ui atau tampilan export
            pada mode 2 tidak bisa scroll") — ONE scroll region between the
            pinned header and footer. The versus picker used to sit OUTSIDE
            the scrollable section list (shrink-0): its ~300px + header +
            mode radios + hints + select-all + footer exceeded max-h on
            laptop screens, so the section list collapsed to 0px and the
            footer (tombol Export) was clipped under overflow-hidden — mode
            Versus literally could not scroll. Everything between header and
            footer now scrolls here; max-h 80vh → 85vh gives the region more
            room on short screens. */}
        <div className="flex-1 overflow-y-auto overscroll-contain pr-1 space-y-3">
        {/* SAVED-EXPORT-1 (user: "terus ada semacam custom saved export
            yaitu berisi poin point apa yang biasa nay aku gunakan waktu
            export all resto atau pun komparasi, ya semacam saved tampilan
            gitu paham gak?") — the preset shelf, first thing in the
            scroll region: apply = one click, save = name the current
            config, delete = X on the chip. Sits INSIDE the scrollable
            region (VERSCROLL-1 convention — never a shrink-0 block). */}
        <div className="rounded-lg border p-3 space-y-2" data-testid="export-preset-shelf">
          <div className="flex items-center gap-1.5">
            <BookmarkPlus className="h-3.5 w-3.5 text-muted-foreground shrink-0" aria-hidden />
            <p className="text-xs font-medium">Preset Export Tersimpan</p>
            <Badge variant="secondary" className="text-[11px] ml-auto shrink-0">
              {presets.length}/{MAX_EXPORT_PRESETS}
            </Badge>
          </div>
          <p className="text-[11px] leading-tight text-muted-foreground">
            Simpan pilihan (mode laporan + section/sub-section + pembanding)
            dengan nama — klik preset untuk memuat pilihan yang biasa dipakai
            (mis. "All Resto" atau "Komparasi"). Pembanding tetap bisa
            diubah setelah preset dimuat.
          </p>
          {presets.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {presets.map((p) => {
                const applied = appliedPresetId === p.id;
                return (
                  <span
                    key={p.id}
                    className="inline-flex items-center rounded-md border overflow-hidden"
                  >
                    <button
                      type="button"
                      onClick={() => applyPreset(p)}
                      aria-pressed={applied}
                      title={p.mode === 'versus' && p.versus
                        ? `Mode Versus — pembanding ${p.versus} saat disimpan`
                        : p.mode === 'versus' ? 'Mode Versus' : 'Mode Standar'}
                      className={`flex items-center gap-1 px-2 py-1 text-[11px] leading-tight transition-colors ${
                        applied
                          ? 'bg-primary/[0.07] text-foreground font-medium'
                          : 'hover:bg-muted/50 text-foreground'
                      }`}
                    >
                      {p.mode === 'versus' && <Swords className="h-2.5 w-2.5 text-muted-foreground" aria-hidden />}
                      {p.name}
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDeletePreset(p.id)}
                      aria-label={`Hapus preset ${p.name}`}
                      title={`Hapus preset ${p.name}`}
                      className="px-1.5 py-1 text-muted-foreground hover:text-destructive transition-colors"
                    >
                      <X className="h-2.5 w-2.5" aria-hidden />
                    </button>
                  </span>
                );
              })}
            </div>
          )}
          <div className="flex items-center gap-2">
            <Input
              value={presetName}
              onChange={(e) => setPresetName(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') handleSavePreset(); }}
              placeholder="Nama preset (mis. All Resto / Komparasi)…"
              className="h-8 text-xs flex-1"
              maxLength={MAX_PRESET_NAME_LEN}
              aria-label="Nama preset export"
            />
            <Button
              variant="outline"
              size="sm"
              className="h-8 text-xs gap-1 shrink-0"
              onClick={handleSavePreset}
              disabled={!presetName.trim()}
            >
              <BookmarkPlus className="h-3 w-3" /> Simpan
            </Button>
          </div>
          {presetNote && (
            <p className="text-[11px] leading-tight text-muted-foreground" role="status">
              {presetNote}
            </p>
          )}
        </div>

        {/* VERSUS-2R — mode laporan: Standar (resto vs area/populasi) atau
            Versus (1 resto vs 1 resto — seluruh sections 1-12 jadi duel). */}
        <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="Mode laporan">
          <button
            type="button"
            role="radio"
            aria-checked={mode === 'standar'}
            onClick={() => { setMode('standar'); setAppliedPresetId(null); }}
            className={`text-left rounded-lg border p-2.5 transition-colors ${
              mode === 'standar'
                ? 'border-primary/40 bg-primary/5'
                : 'border-border hover:bg-muted/40'
            }`}
          >
            <p className="text-xs font-medium flex items-center gap-1.5">
              <Globe2 className="h-3.5 w-3.5 shrink-0" /> Standar
            </p>
            <p className="text-[11px] leading-tight text-muted-foreground mt-0.5">
              Section 1–12: resto fokus vs area / resto lain yang banyak (perilaku biasa)
            </p>
          </button>
          <button
            type="button"
            role="radio"
            aria-checked={mode === 'versus'}
            onClick={() => { setMode('versus'); setAppliedPresetId(null); }}
            className={`text-left rounded-lg border p-2.5 transition-colors ${
              mode === 'versus'
                ? 'border-teal-500/50 bg-teal-50/60 dark:bg-teal-500/[0.08]'
                : 'border-border hover:bg-muted/40'
            }`}
          >
            <p className="text-xs font-medium flex items-center gap-1.5">
              <Swords className="h-3.5 w-3.5 shrink-0" /> Versus: 1 Resto vs 1 Resto
            </p>
            <p className="text-[11px] leading-tight text-muted-foreground mt-0.5">
              Section 1–12 jadi laporan versus kiri-kanan (mis. BKSGOL vs CKGPAH, PDF landscape), pilih 1 resto pembanding
            </p>
          </button>
        </div>

        {/* VERSUS-2R — the versus pick (radio list) + its validation
            hints. Only in mode versus. */}
        {versusMode && (
          <div className="space-y-1.5">
            <ExportComparatorPicker
              single
              outlets={outlets}
              areas={[]}
              focusOutlet={focusOutlet}
              focusOutletName={focusOutletName}
              selectedOutlets={versusOutlet}
              selectedAreas={[]}
              onChange={(nextOutlets) => { setVersusOutlet(nextOutlets); setAppliedPresetId(null); }}
              // VERSUS-REC — same-area recommendations (smallest sales gap
              // first) above the searchable list.
              rec={versusRecPanel ?? undefined}
            />
            {versusMissingFocus && (
              <p className="text-[11px] text-destructive leading-tight px-1" role="alert">
                Mode Versus butuh resto fokus: pilih Filter Resto di tab Resto
                Analysis dulu, lalu buka dialog Export lagi.
              </p>
            )}
            {!versusMissingFocus && versusMissingPick && (
              <p className="text-[11px] text-destructive leading-tight px-1" role="alert">
                Pilih satu resto pembanding untuk Mode Versus
                {focusOutletName ? ` (${focusOutletName} vs …)` : ''}.
              </p>
            )}
          </div>
        )}

        {/* Select All / Deselect All */}
        <div className="flex items-center gap-2 pb-1">
          <Button
            variant="outline"
            size="sm"
            className="h-7 text-xs gap-1"
            onClick={selectAll}
          >
            <CheckCheck className="h-3 w-3" /> Pilih Semua
          </Button>
          <Button
            variant="outline"
            size="sm"
            className="h-7 text-xs gap-1"
            onClick={deselectAll}
          >
            <Square className="h-3 w-3" /> Kosongkan
          </Button>
          <Badge variant="secondary" className="text-[11px] ml-auto">
            {activeSectionCount}/{EXPORT_SECTIONS.length} section
          </Badge>
        </div>

        {/* Section list — SUBSECTION-1: parent rows + indented sub rows */}
        <div className="space-y-1">
          {EXPORT_SECTIONS.map((section) => {
            const checked = parentChecked(section);
            const hasSubs = Boolean(section.subs);
            return (
              <div key={section.key} className="space-y-1">
                <label
                  className={`flex items-start gap-2.5 rounded-lg border p-2.5 cursor-pointer transition-colors ${
                    checked === true
                      ? 'border-primary/40 bg-primary/5'
                      : checked === 'indeterminate'
                        ? 'border-primary/30 bg-primary/[0.03]'
                        : 'border-border hover:bg-muted/40'
                  }`}
                >
                  <Checkbox
                    checked={checked}
                    onCheckedChange={() => toggleSection(section)}
                    className="mt-0.5"
                    aria-label={section.label}
                  />
                  <div className="flex-1 min-w-0">
                    <p className="text-xs font-medium leading-snug">
                      {section.label}
                    </p>
                    <p className="text-[11px] text-muted-foreground leading-tight">
                      {SECTION_DESCRIPTIONS[section.key] ?? ''}
                    </p>
                  </div>
                  {hasSubs && (
                    <span className="flex items-center gap-0.5 text-[11px] text-muted-foreground mt-0.5 shrink-0">
                      <ChevronRight className="h-3 w-3 rotate-90" />
                      {section.subs?.length} sub
                    </span>
                  )}
                </label>
                {/* WINDOW-SYNC-1 batch (BUGHUNT-COMPARE P3): a one-line note
                    so "Pilih Semua" silently skipping section 13 is no
                    longer a surprise — the 12/13 badge was the only hint. */}
                {section.key === 'customCompare' && !customCompareActive && !versusMode && (
                  <p className="text-[11px] leading-tight text-muted-foreground/80 ml-7 mr-1 -mt-0.5">
                    Opt-in: tidak ikut &quot;Pilih Semua&quot;, centang dulu, lalu pilih
                    resto/area pembanding sebelum export.
                  </p>
                )}
                {/* VERSUS-2R: in versus mode section 13 compares against the
                    VERSUS resto automatically (no own picker needed). */}
                {section.key === 'customCompare' && !customCompareActive && versusMode && (
                  <p className="text-[11px] leading-tight text-muted-foreground/80 ml-7 mr-1 -mt-0.5">
                    Opt-in: di Mode Versus section ini otomatis membandingkan
                    {focusOutletName ? ` ${focusOutletName}` : ' resto fokus'} vs
                    {versusPickName ? ` ${versusPickName}` : ' resto pembanding versus'}
                    (pembanding mengikuti pilihan Mode Versus di atas).
                  </p>
                )}
                {section.subs?.map((sub) => {
                  const token = exportSubToken(section.key, sub.key);
                  const subOn = selected.has(token);
                  return (
                    <label
                      key={token}
                      className={`flex items-center gap-2 rounded-md border ml-6 mr-1 px-2.5 py-1.5 cursor-pointer transition-colors ${
                        subOn
                          ? 'border-primary/25 bg-primary/[0.04]'
                          : 'border-transparent hover:bg-muted/40'
                      }`}
                    >
                      <Checkbox
                        checked={subOn}
                        onCheckedChange={() => toggleSub(section.key, sub.key)}
                        className="h-3.5 w-3.5"
                        aria-label={sub.label}
                      />
                      <span
                        className={`text-[11px] leading-tight ${subOn ? 'text-foreground' : 'text-muted-foreground'}`}
                      >
                        {sub.label}
                      </span>
                    </label>
                  );
                })}
                {/* CUSTOM-COMPARE — the comparator picker rides directly
                    under section 13's rows: checking the section makes the
                    panel appear exactly where the user's eyes are (inside
                    the scrollable list, not above it).
                    VERSUS-2R: NOT in versus mode — the section then uses
                    the versus resto (the note above says so); the picker
                    panel here would suggest a second, conflicting pick. */}
                {section.key === 'customCompare' && customCompareActive && !versusMode && (
                  <div className="ml-6 mr-1">
                    <ExportComparatorPicker
                      outlets={outlets}
                      areas={areas}
                      focusOutlet={focusOutlet}
                      focusOutletName={focusOutletName}
                      selectedOutlets={compareOutlets}
                      selectedAreas={compareAreas}
                      onChange={(nextOutlets, nextAreas) => {
                        setCompareOutlets(nextOutlets);
                        setCompareAreas(nextAreas);
                        setAppliedPresetId(null);
                      }}
                    />
                    {compareMissing && (
                      <p
                        className="text-[11px] text-destructive leading-tight px-1 pt-1"
                        role="alert"
                      >
                        Pilih minimal satu resto atau area pembanding untuk
                        section 13, atau batalkan centangnya.
                      </p>
                    )}
                  </div>
                )}
                {/* VERSUS-2R — section 13 checked in versus mode: the
                    comparison target is the versus resto (factual note,
                    no picker). */}
                {section.key === 'customCompare' && customCompareActive && versusMode && (
                  <div className="ml-6 mr-1">
                    <p className="text-[11px] leading-tight text-muted-foreground px-1">
                      Section 13 di Mode Versus otomatis membandingkan
                      {focusOutletName ? ` ${focusOutletName}` : ' resto fokus'} vs
                      {versusPickName ? ` ${versusPickName}` : ' resto pembanding versus'}
                      : tabel KPI, grafik, dan breakdown per item kepala-kepala
                      (pembanding = pilihan Mode Versus di atas).
                    </p>
                  </div>
                )}
              </div>
            );
          })}
        </div>
        </div>

        <DialogFooter className="shrink-0 border-t border-border pt-3">
          <Button
            variant="outline"
            size="sm"
            onClick={() => handleOpenChange(false)}
            disabled={isExporting}
          >
            Batal
          </Button>
          <Button
            size="sm"
            onClick={handleExport}
            disabled={isExporting || activeSectionCount === 0 || compareMissing || versusInvalid}
            className="gap-1.5"
          >
            {isExporting ? (
              <>
                <Loader2 className="h-3.5 w-3.5 animate-spin" /> Exporting...
              </>
            ) : (
              <>
                <FileDown className="h-3.5 w-3.5" /> Export (
                {activeSectionCount} section)
              </>
            )}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
