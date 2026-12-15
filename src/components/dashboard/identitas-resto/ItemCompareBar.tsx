'use client';

// ============================================================
//  ItemCompareBar — bar cakupan mode Bandingkan Item
//  --------------------------------------------------------
//  Dua masukan user (permintaan fitur: "kalau aku request bisa
//  masukan item khusus jadi nanti bisa semacam compare gitu per
//  area atau per resto yang aku pilih"):
//    · ITEM KHUSUS — ItemPicker (autocomplete nama persis data,
//      multi-select, cap 12) + chip nama terpilih (bisa dihapus);
//    · RESTO/AREA — Multi Resto (picker multi) atau Berdasarkan
//      Area (satu Select area → seluruh resto di dalamnya) —
//      pola identik BatchScopeBar, tapi state TERPISAH (store
//      compare — jangan bawa sisa seleksi mode resto-list).
//  State → useIdentitasCompareStore (TAB-LOKAL — catatan C: tidak
//  menyentuh setArea/setFocusOutlet global).
// ============================================================

import { memo, useMemo } from 'react';
import { GitCompareArrows, MapPin, Package, Store, X } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useShallow } from 'zustand/shallow';
import {
  useIdentitasCompareStore,
  ITEM_COMPARE_UI_MAX,
  COMPARE_UI_OUTLET_MAX,
} from '@/hooks/useIdentitasCompareStore';
import { filterOutletsByScope, type StatusOutlet } from '@/hooks/useOutletPickerOptions';
import { ItemPicker } from './ItemPicker';
import { MultiOutletPicker } from './MultiOutletPicker';

interface ItemCompareBarProps {
  outletOptions: StatusOutlet[];
  allOutlets: StatusOutlet[];
  kelompok: string | null;
  pic: string | null;
  monthLabel: string | null;
  currentWeek: string | null;
  windowInfo?: React.ReactNode;
  isFetching?: boolean;
}

export const ItemCompareBar = memo(function ItemCompareBar({
  outletOptions,
  allOutlets,
  kelompok,
  pic,
  monthLabel,
  currentWeek,
  windowInfo,
  isFetching,
}: ItemCompareBarProps) {
  const {
    selectedItems,
    toggleItem,
    clearItems,
    removeItem,
    compareScopeMode,
    compareSelectedOutlets,
    compareSelectedArea,
    setCompareScopeMode,
    toggleCompareOutlet,
    setCompareSelectedOutlets,
    applyCompareAreaSelection,
    clearCompareSelection,
  } = useIdentitasCompareStore(
    useShallow((s) => ({
      selectedItems: s.selectedItems,
      toggleItem: s.toggleItem,
      clearItems: s.clearItems,
      removeItem: s.removeItem,
      compareScopeMode: s.compareScopeMode,
      compareSelectedOutlets: s.compareSelectedOutlets,
      compareSelectedArea: s.compareSelectedArea,
      setCompareScopeMode: s.setCompareScopeMode,
      toggleCompareOutlet: s.toggleCompareOutlet,
      setCompareSelectedOutlets: s.setCompareSelectedOutlets,
      applyCompareAreaSelection: s.applyCompareAreaSelection,
      clearCompareSelection: s.clearCompareSelection,
    })),
  );

  // Daftar area mode 'area' — SEMUA area (idem BatchScopeBar).
  const areas = useMemo(() => {
    const set = new Set<string>(allOutlets.map((o) => o.area));
    return [...set].sort((a, b) => a.localeCompare(b));
  }, [allOutlets]);

  const areaOutlets = useMemo(
    () => (compareSelectedArea ? filterOutletsByScope(allOutlets, compareSelectedArea, pic, kelompok) : []),
    [allOutlets, compareSelectedArea, pic, kelompok],
  );
  const effectiveAreaCount = Math.min(areaOutlets.length, COMPARE_UI_OUTLET_MAX);
  const cappedNote = areaOutlets.length > COMPARE_UI_OUTLET_MAX;

  const pickerOptions = useMemo(
    () => outletOptions.map((o) => ({ code: o.code, name: o.name, area: o.area })),
    [outletOptions],
  );

  return (
    <div className="rounded-lg border border-border/60 bg-muted/25 px-3 py-2 min-w-0 space-y-2">
      {/* Baris 1 — item khusus + mode resto/area */}
      <div className="flex flex-wrap items-center gap-2 min-w-0">
        <span className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground shrink-0">
          Item
        </span>
        <ItemPicker
          selected={selectedItems}
          onToggle={toggleItem}
          onClear={clearItems}
          max={ITEM_COMPARE_UI_MAX}
          monthLabel={monthLabel}
          currentWeek={currentWeek}
          buttonClassName="w-full max-w-80"
          ariaLabel="Pilih item khusus untuk dibandingkan"
        />

        <span className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground shrink-0">
          Dibandingkan di
        </span>
        <div className="inline-flex rounded-md border bg-background p-0.5 shrink-0" role="group" aria-label="Mode cakupan resto bandingkan">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            aria-pressed={compareScopeMode === 'multi'}
            className={`h-6 rounded-[5px] px-2.5 text-[11px] gap-1 ${compareScopeMode === 'multi' ? 'bg-muted font-medium' : 'text-muted-foreground'}`}
            onClick={() => setCompareScopeMode('multi')}
          >
            <Store className="h-3 w-3" /> Resto pilihan
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            aria-pressed={compareScopeMode === 'area'}
            className={`h-6 rounded-[5px] px-2.5 text-[11px] gap-1 ${compareScopeMode === 'area' ? 'bg-muted font-medium' : 'text-muted-foreground'}`}
            onClick={() => setCompareScopeMode('area')}
          >
            <MapPin className="h-3 w-3" /> Satu area
          </Button>
        </div>

        {compareScopeMode === 'multi' ? (
          <MultiOutletPicker
            options={pickerOptions}
            selected={compareSelectedOutlets}
            onToggle={toggleCompareOutlet}
            onSelectAll={setCompareSelectedOutlets}
            onClear={clearCompareSelection}
            max={COMPARE_UI_OUTLET_MAX}
            buttonClassName="w-full max-w-72"
            ariaLabel="Pilih resto untuk perbandingan item"
          />
        ) : (
          <>
            <Select
              value={compareSelectedArea ?? ''}
              onValueChange={(v) => applyCompareAreaSelection(v)}
            >
              <SelectTrigger
                aria-label="Pilih area perbandingan"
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
            {compareSelectedArea && (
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

      {/* Baris 2 — chip item terpilih (hapus satu per satu). */}
      {selectedItems.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5 min-w-0">
          <Package className="h-3 w-3 text-muted-foreground shrink-0" aria-hidden />
          {selectedItems.map((name) => (
            <Badge
              key={name}
              variant="outline"
              className="h-6 max-w-[260px] gap-1 pl-2 pr-1 text-[10px] font-medium"
            >
              <span className="truncate" title={name}>{name}</span>
              <button
                type="button"
                className="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded hover:bg-muted/70 transition-colors"
                onClick={() => removeItem(name)}
                aria-label={`Hapus item ${name} dari perbandingan`}
              >
                <X className="h-2.5 w-2.5" />
              </button>
            </Badge>
          ))}
          <span className="text-[10px] text-muted-foreground tabular-nums shrink-0">
            {selectedItems.length}/{ITEM_COMPARE_UI_MAX} item
          </span>
        </div>
      )}

      {/* Catatan cap mode area — jangan diam-diam membandingkan 30 dari 45. */}
      {compareScopeMode === 'area' && cappedNote && (
        <p className="text-[11px] text-amber-700 dark:text-amber-400 flex items-center gap-1">
          <GitCompareArrows className="h-3 w-3 shrink-0" />
          Area ini punya {areaOutlets.length} resto — batas perbandingan {COMPARE_UI_OUTLET_MAX} (urut abjad kode); persempit kelompok/PIC untuk cakupan penuh.
        </p>
      )}
    </div>
  );
});
