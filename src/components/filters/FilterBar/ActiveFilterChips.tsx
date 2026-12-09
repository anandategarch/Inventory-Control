'use client';

// ============================================================
//  ActiveFilterChips — removable per-filter chips (UX-P0-1).
//  --------------------------------------------------------
//  Shows each ACTIVE org filter (area / kelompok / PIC / item)
//  as a chip with an individual remove button, so a user can
//  dismiss ONE filter without resetting all (previously the
//  only affordances were the aggregate "Filter (n)" badge and
//  the all-or-nothing Reset — see spec §3 P0 "active filter
//  chips"). Rendered inline in the DashboardHeader's analysis
//  context row, next to the period summary — visible on ALL
//  viewports (desktop inline + mobile, unlike the FilterBar
//  which collapses behind the mobile sheet).
//
//  Design notes:
//  - One source of truth: the same zustand store fields the
//    FilterBar binds to (no parallel filter state).
//  - `itemName` finally gets a visible dismissal affordance —
//    it was previously "phantom" (counted in the badge, set by
//    insight actions, but had no visible control).
//  - Chip X buttons are secondary controls; sized comfortably
//    (28px hit area inside a 32px chip) rather than the 44px
//    main-control target.
//  - Color contract: amber = brand accent + "needs attention";
//    chips use the neutral-amber tint already used by the
//    filter UI (border-amber-300/amber-50 bg) — no new colors.
// ============================================================

import { memo, useCallback } from 'react';
import { X } from 'lucide-react';
import { useDashboard } from '@/hooks/useDashboard';
import { useShallow } from 'zustand/shallow';

interface ActiveChip {
  key: string;
  label: string;
  value: string;
  remove: () => void;
}

export const ActiveFilterChips = memo(function ActiveFilterChips() {
  const { area, kelompok, pic, itemName, setArea, setKelompok, setPic, setItem } = useDashboard(
    useShallow((s) => ({
      area: s.area,
      kelompok: s.kelompok,
      pic: s.pic,
      itemName: s.itemName,
      setArea: s.setArea,
      setKelompok: s.setKelompok,
      setPic: s.setPic,
      setItem: s.setItem,
    })),
  );

  // Stable per-chip removers (chips map over 4 fixed keys).
  const removeArea = useCallback(() => setArea(null), [setArea]);
  const removeKelompok = useCallback(() => setKelompok(null), [setKelompok]);
  const removePic = useCallback(() => setPic(null), [setPic]);
  const removeItem = useCallback(() => setItem(null), [setItem]);

  const chips: ActiveChip[] = [];
  if (area) chips.push({ key: 'area', label: 'Area', value: area, remove: removeArea });
  if (kelompok) chips.push({ key: 'kelompok', label: 'Kelompok', value: kelompok, remove: removeKelompok });
  if (pic) chips.push({ key: 'pic', label: 'PIC', value: pic, remove: removePic });
  if (itemName) chips.push({ key: 'item', label: 'Item', value: itemName, remove: removeItem });

  if (chips.length === 0) return null;

  return (
    <div role="group" aria-label="Filter aktif" className="flex flex-wrap items-center gap-1.5">
      {chips.map((c) => (
        <span
          key={c.key}
          className="inline-flex h-8 max-w-[260px] items-center gap-0.5 rounded-full border border-amber-300/80 dark:border-amber-800/70 bg-amber-50/60 dark:bg-amber-950/30 pl-2.5 pr-1"
        >
          <span className="truncate text-xs font-medium text-amber-800 dark:text-amber-300" title={`${c.label}: ${c.value}`}>
            {c.label}: {c.value}
          </span>
          <button
            type="button"
            onClick={c.remove}
            aria-label={`Hapus filter ${c.label} ${c.value}`}
            title={`Hapus filter ${c.label}`}
            className="grid h-7 w-7 shrink-0 place-items-center rounded-full text-amber-700/80 dark:text-amber-400/80 transition-colors hover:bg-amber-100 dark:hover:bg-amber-900/50 hover:text-amber-800 dark:hover:text-amber-300 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-amber-600 dark:focus-visible:outline-amber-500"
          >
            <X className="h-3.5 w-3.5" aria-hidden />
          </button>
        </span>
      ))}
    </div>
  );
});
