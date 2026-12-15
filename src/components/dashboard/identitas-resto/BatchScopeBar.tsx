'use client';

// ============================================================
//  BatchScopeBar — bar cakupan analisis tab Identitas
//  --------------------------------------------------------
//  Spec multi-outlet §2: dua cara pemilihan —
//    · MULTI RESTO: picker multi (checkbox, dikelompokkan area);
//    · BERDASARKAN AREA: satu Select area → seluruh resto di
//      dalamnya (resolve dari data /api/status, tetap menghormati
//      kelompok/PIC global — konsistensi BUG-FE-2).
//  State → useIdentitasBatchStore (TAB-LOKAL — catatan C: tidak
//  menyentuh setArea/setFocusOutlet global). Info jendela + indikator
//  memperbarui idem baris konteks mode tunggal lama.
// ============================================================

import { memo, useMemo } from 'react';
import { Fingerprint, MapPin, Store } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useShallow } from 'zustand/shallow';
import { useIdentitasBatchStore, IDENTITAS_BATCH_UI_MAX } from '@/hooks/useIdentitasBatchStore';
import { filterOutletsByScope, type StatusOutlet } from '@/hooks/useOutletPickerOptions';
import { MultiOutletPicker } from './MultiOutletPicker';

interface BatchScopeBarProps {
  /** Opsi mode multi — outlet yang lolos filter GLOBAL (area/
   *  kelompok/pic) — konsistensi picker tab Resto (BUG-FE-2). */
  outletOptions: StatusOutlet[];
  /** SEMUA outlet (mode area — daftar area tidak dibatasi area
   *  global; kelompok/pic global tetap dihormati). */
  allOutlets: StatusOutlet[];
  kelompok: string | null;
  pic: string | null;
  /** Info jendela hasil batch (mode tunggal lama menampilkannya
   *  setelah data; di sini dipasang via slot children). */
  windowInfo?: React.ReactNode;
  isFetching?: boolean;
}

export const BatchScopeBar = memo(function BatchScopeBar({
  outletOptions,
  allOutlets,
  kelompok,
  pic,
  windowInfo,
  isFetching,
}: BatchScopeBarProps) {
  const { scopeMode, selectedOutlets, selectedArea, setScopeMode, toggleOutlet, setSelectedOutlets, applyAreaSelection, clearSelection } =
    useIdentitasBatchStore(
      useShallow((s) => ({
        scopeMode: s.scopeMode,
        selectedOutlets: s.selectedOutlets,
        selectedArea: s.selectedArea,
        setScopeMode: s.setScopeMode,
        toggleOutlet: s.toggleOutlet,
        setSelectedOutlets: s.setSelectedOutlets,
        applyAreaSelection: s.applyAreaSelection,
        clearSelection: s.clearSelection,
      })),
    );

  // Daftar area mode 'area' — SEMUA area (tab-lokal, tidak dibatasi
  // area global — catatan C: pilihan area identitas tidak mengubah
  // FilterBar; kelompok/PIC global tetap dihormati di resolusi kode
  // yang dilakukan section). Jumlah outlet efektif dihitung di sini
  // untuk badge konteks (live, sama dengan resolusi section).
  const areas = useMemo(() => {
    const set = new Set<string>(allOutlets.map((o) => o.area));
    return [...set].sort((a, b) => a.localeCompare(b));
  }, [allOutlets]);

  const areaOutlets = useMemo(
    () => (selectedArea ? filterOutletsByScope(allOutlets, selectedArea, pic, kelompok) : []),
    [allOutlets, selectedArea, pic, kelompok],
  );
  const effectiveAreaCount = Math.min(areaOutlets.length, IDENTITAS_BATCH_UI_MAX);
  const cappedNote = areaOutlets.length > IDENTITAS_BATCH_UI_MAX;

  const pickerOptions = useMemo(
    () => outletOptions.map((o) => ({ code: o.code, name: o.name, area: o.area })),
    [outletOptions],
  );

  return (
    <div className="rounded-lg border border-border/60 bg-muted/25 px-3 py-2 min-w-0 space-y-2">
      <div className="flex flex-wrap items-center gap-2 min-w-0">
        {/* Mode cakupan */}
        <span className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground shrink-0">
          Cakupan
        </span>
        <div className="inline-flex rounded-md border bg-background p-0.5 shrink-0" role="group" aria-label="Mode cakupan analisis">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            aria-pressed={scopeMode === 'multi'}
            className={`h-6 rounded-[5px] px-2.5 text-[11px] gap-1 ${scopeMode === 'multi' ? 'bg-muted font-medium' : 'text-muted-foreground'}`}
            onClick={() => setScopeMode('multi')}
          >
            <Store className="h-3 w-3" /> Multi Resto
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            aria-pressed={scopeMode === 'area'}
            className={`h-6 rounded-[5px] px-2.5 text-[11px] gap-1 ${scopeMode === 'area' ? 'bg-muted font-medium' : 'text-muted-foreground'}`}
            onClick={() => setScopeMode('area')}
          >
            <MapPin className="h-3 w-3" /> Berdasarkan Area
          </Button>
        </div>

        {/* Picker sesuai mode */}
        {scopeMode === 'multi' ? (
          <MultiOutletPicker
            options={pickerOptions}
            selected={selectedOutlets}
            onToggle={toggleOutlet}
            onSelectAll={setSelectedOutlets}
            onClear={clearSelection}
            max={IDENTITAS_BATCH_UI_MAX}
            buttonClassName="w-full max-w-72"
            ariaLabel="Pilih beberapa resto untuk identitas"
          />
        ) : (
          <>
            <Select
              value={selectedArea ?? ''}
              onValueChange={(v) => applyAreaSelection(v)}
            >
              <SelectTrigger
                aria-label="Pilih area"
                className="h-8 w-full max-w-56 text-xs bg-background"
              >
                <SelectValue placeholder="Pilih area…" />
              </SelectTrigger>
              <SelectContent>
                {areas.map((a) => (
                  <SelectItem key={a} value={a} className="text-xs">
                    {a}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {selectedArea && (
              <Badge variant="secondary" className="h-5 text-[10px] tabular-nums shrink-0">
                {effectiveAreaCount} resto{cappedNote ? ` / ${areaOutlets.length}` : ''}
              </Badge>
            )}
          </>
        )}

        {windowInfo}
        {isFetching && (
          <span className="ml-auto text-[11px] text-muted-foreground animate-pulse shrink-0">memperbarui…</span>
        )}
      </div>

      {/* Catatan cap mode area — jangan diam-diam menganalisis 30 dari 45. */}
      {scopeMode === 'area' && cappedNote && (
        <p className="text-[11px] text-amber-700 dark:text-amber-400 flex items-center gap-1">
          <Fingerprint className="h-3 w-3 shrink-0" />
          Area ini punya {areaOutlets.length} resto — batas analisis {IDENTITAS_BATCH_UI_MAX} (urut abjad kode); persempit kelompok/PIC untuk cakupan penuh.
        </p>
      )}
    </div>
  );
});
