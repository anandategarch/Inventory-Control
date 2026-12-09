'use client';

// ============================================================
//  SavedViews — Saved Analysis Views (UX-P1-1).
//  --------------------------------------------------------
//  Users can save the CURRENT analysis context (period trio +
//  org filters + active tab) under a name, reopen it later,
//  rename it, or delete it (with confirmation). This removes
//  repeated re-picking of the same filter combinations
//  ("repetitive work" target, spec §1 point 8).
//
//  Storage contract:
//  - localStorage key "ic-saved-views-v1", shape
//    { version: 1, views: SavedView[] } — version-checked;
//    corrupt/foreign data is discarded gracefully (spec:
//    "tangani data penyimpanan yang rusak").
//  - Views are DISPLAY PREFERENCES ONLY (never a data source).
//  - No backend/database touched (spec: "jangan menambahkan
//    backend/database hanya untuk penyimpanan preferensi lokal").
//
//  Hydration safety: the list loads in useEffect (client-only);
//  first paint renders the empty state identically on server
//  and client → no Next.js hydration mismatch.
//
//  Apply semantics (honest degrade, no fabricated state):
//  - The saved period is validated against the LIVE /api/status
//    months/weeks — a view saved before a data refresh may point
//    at a period that no longer exists; then ONLY the org filters
//    + tab are applied and an inline note says so.
//  - No sample presets are created (spec forbids dummy data).
// ============================================================

import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BookmarkPlus, Check, Pencil, Trash2, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Tooltip, TooltipTrigger, TooltipContent } from '@/components/ui/tooltip';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { useDashboard } from '@/hooks/useDashboard';
import { useShallow } from 'zustand/shallow';
import { useStatus } from '@/hooks/useAnalysis';
import { cn } from '@/lib/utils';

const STORAGE_KEY = 'ic-saved-views-v1';
const STORAGE_VERSION = 1;

interface SavedView {
  id: string;
  name: string;
  createdAt: number;
  tab: string;
  period: { month: string | null; week: string | null; compareWeek: string | null; compareMonth: string | null } | null;
  org: { area: string | null; kelompok: string | null; pic: string | null; item: string | null };
  /** Focused outlet (resto/peer tab context) — validated against live
   * status on apply; dropped silently when the outlet no longer exists. */
  outlet?: string | null;
}

interface StorageShape {
  version: number;
  views: SavedView[];
}

/** Read + validate localStorage. Corrupt/unknown shapes → empty list. */
function readSavedViews(): SavedView[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (
      typeof parsed !== 'object' || parsed === null ||
      !Array.isArray((parsed as StorageShape).views) ||
      (parsed as StorageShape).version !== STORAGE_VERSION
    ) return [];
    // Shallow row validation — drop anything not shaped like a SavedView.
    return (parsed as StorageShape).views.filter((v): v is SavedView => (
      typeof v === 'object' && v !== null &&
      typeof v.id === 'string' && typeof v.name === 'string' &&
      typeof v.tab === 'string' && v.org != null && typeof v.org === 'object'
    ));
  } catch {
    return [];
  }
}

function writeSavedViews(views: SavedView[]): boolean {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ version: STORAGE_VERSION, views }));
    return true;
  } catch {
    return false;
  }
}

/** Short human context line for a view row — built only from its stored fields. */
function describeView(v: SavedView): string {
  const parts: string[] = [];
  if (v.period?.month && v.period.week) parts.push(`${v.period.month.replace(/ \d{4}$/, '')} · ${v.period.week}`);
  const orgCount = [v.org.area, v.org.kelompok, v.org.pic, v.org.item].filter(Boolean).length;
  if (orgCount > 0) parts.push(`${orgCount} filter`);
  if (v.outlet) parts.push(v.outlet);
  if (!v.period?.month && orgCount === 0) parts.push('konteks penuh');
  const tabLabel: Record<string, string> = {
    area: 'Area', resto: 'Resto', item: 'Item', peer: 'Peer',
    pareto: 'Pareto', historical: 'Historical', waste: 'Waste',
  };
  parts.push(tabLabel[v.tab] ?? v.tab);
  return parts.join(' · ');
}

export const SavedViews = memo(function SavedViews({ stacked = false }: { stacked?: boolean }) {
  const {
    monthLabel, currentWeek, comparisonWeek, comparisonMonth,
    area, kelompok, pic, itemName, activeTab, focusOutlet,
    setPeriod, setArea, setKelompok, setPic, setItem, setActiveTab, setFocusOutlet,
  } = useDashboard(useShallow((s) => ({
    monthLabel: s.monthLabel,
    currentWeek: s.currentWeek,
    comparisonWeek: s.comparisonWeek,
    comparisonMonth: s.comparisonMonth,
    area: s.area,
    kelompok: s.kelompok,
    pic: s.pic,
    itemName: s.itemName,
    activeTab: s.activeTab,
    focusOutlet: s.focusOutlet,
    setPeriod: s.setPeriod,
    setArea: s.setArea,
    setKelompok: s.setKelompok,
    setPic: s.setPic,
    setItem: s.setItem,
    setActiveTab: s.setActiveTab,
    setFocusOutlet: s.setFocusOutlet,
  })));
  const { data: status } = useStatus();

  const [open, setOpen] = useState(false);
  const [views, setViews] = useState<SavedView[]>([]);
  const [draftName, setDraftName] = useState('');
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const [deleteTarget, setDeleteTarget] = useState<SavedView | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const noteTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Hydration-safe lazy load: the list is (re)read from localStorage in the
  // OPEN event handler — never in a render-phase effect. First paint (server
  // + client) renders the empty state identically; data appears only inside
  // the popover, which starts closed. Re-reading on every open also keeps a
  // second FilterBar instance (mobile sheet) in sync with external writes.
  const handleOpenChange = useCallback((o: boolean) => {
    setOpen(o);
    if (o) setViews(readSavedViews());
  }, []);

  useEffect(() => () => { if (noteTimer.current) clearTimeout(noteTimer.current); }, []);

  const flashNote = useCallback((msg: string) => {
    setNote(msg);
    if (noteTimer.current) clearTimeout(noteTimer.current);
    noteTimer.current = setTimeout(() => setNote(null), 6000);
  }, []);

  const handleSave = useCallback(() => {
    const name = draftName.trim();
    if (!name) return;
    const next: SavedView = {
      id: `sv-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
      name,
      createdAt: Date.now(),
      tab: activeTab,
      period: monthLabel ? {
        month: monthLabel, week: currentWeek,
        compareWeek: comparisonWeek, compareMonth: comparisonMonth,
      } : null,
      org: { area, kelompok, pic, item: itemName },
      outlet: focusOutlet,
    };
    const updated = [...readSavedViews(), next];
    if (!writeSavedViews(updated)) {
      flashNote('Gagal menyimpan (penyimpanan lokal tidak tersedia).');
      return;
    }
    setViews(updated);
    setDraftName('');
    flashNote(`Tampilan "${name}" tersimpan.`);
  }, [draftName, activeTab, monthLabel, currentWeek, comparisonWeek, comparisonMonth, area, kelompok, pic, itemName, focusOutlet, flashNote]);

  const handleApply = useCallback((v: SavedView) => {
    // Honest period application: only apply the saved period when that
    // month+week still exists in the LIVE status; otherwise keep the current
    // period and note the degradation (never fabricate a dead period).
    let periodApplied = false;
    if (v.period?.month && v.period.week && status) {
      const savedMonth = v.period.month;
      const savedWeek = v.period.week;
      const monthMeta = status.months?.find((m) => m.label === savedMonth);
      const weekExists = monthMeta
        ? (status.weeksByMonth?.[monthMeta.key] ?? []).includes(savedWeek)
        : false;
      if (monthMeta && weekExists) {
        setPeriod(savedMonth, savedWeek, v.period.compareWeek, v.period.compareMonth);
        periodApplied = true;
      }
    }
    setArea(v.org.area ?? null);
    setKelompok(v.org.kelompok ?? null);
    setPic(v.org.pic ?? null);
    setItem(v.org.item ?? null);
    // Focused outlet (resto/peer context): validated against live outlets;
    // setFocusOutlet lands on the resto tab, so the saved tab re-applies AFTER.
    if (v.outlet && status?.outlets?.some((o) => o.code === v.outlet)) {
      setFocusOutlet(v.outlet);
    }
    setActiveTab(v.tab);
    if (v.period?.month && !periodApplied) {
      flashNote(`Periode tersimpan (${v.period.month} ${v.period.week ?? ''}) tidak lagi tersedia — filter & tab diterapkan, periode tetap yang aktif.`);
    } else {
      flashNote(`Tampilan "${v.name}" diterapkan.`);
    }
  }, [status, setPeriod, setArea, setKelompok, setPic, setItem, setActiveTab, setFocusOutlet, flashNote]);

  const commitRename = useCallback((v: SavedView) => {
    const name = renameDraft.trim();
    if (!name || name === v.name) {
      setRenamingId(null);
      return;
    }
    const updated = readSavedViews().map((x) => (x.id === v.id ? { ...x, name } : x));
    if (writeSavedViews(updated)) {
      setViews(updated);
      setRenamingId(null);
    } else {
      flashNote('Gagal mengubah nama (penyimpanan lokal tidak tersedia).');
    }
  }, [renameDraft, flashNote]);

  const handleDelete = useCallback(() => {
    if (!deleteTarget) return;
    const updated = readSavedViews().filter((x) => x.id !== deleteTarget.id);
    if (writeSavedViews(updated)) {
      setViews(updated);
      flashNote(`Tampilan "${deleteTarget.name}" dihapus.`);
    } else {
      flashNote('Gagal menghapus (penyimpanan lokal tidak tersedia).');
    }
    setDeleteTarget(null);
  }, [deleteTarget, flashNote]);

  const saveDisabled = draftName.trim().length === 0;
  const saveHint = useMemo(() => {
    const orgCount = [area, kelompok, pic, itemName].filter(Boolean).length;
    const parts: string[] = [];
    if (monthLabel) parts.push(monthLabel + (currentWeek ? ` · ${currentWeek}` : ''));
    if (orgCount > 0) parts.push(`${orgCount} filter`);
    parts.push(`tab ${activeTab}`);
    return parts.join(' · ');
  }, [monthLabel, currentWeek, area, kelompok, pic, itemName, activeTab]);

  return (
    <>
      <Popover open={open} onOpenChange={handleOpenChange}>
        <Tooltip>
          <TooltipTrigger asChild>
            <PopoverTrigger asChild>
              <Button
                variant="outline"
                size="sm"
                aria-label="Tampilan tersimpan"
                className={cn(
                  'gap-1.5 hover:bg-muted/50 press-scale',
                  stacked ? 'h-11 w-full text-sm justify-start' : 'h-8 px-2 text-xs',
                )}
              >
                <BookmarkPlus className="h-3.5 w-3.5" />
                <span className={stacked ? '' : 'hidden lg:inline'}>Tampilan</span>
              </Button>
            </PopoverTrigger>
          </TooltipTrigger>
          <TooltipContent side="bottom">Tampilan analisis tersimpan</TooltipContent>
        </Tooltip>
        <PopoverContent align={stacked ? 'center' : 'end'} className="w-80 p-3">
          <p className="text-xs font-semibold text-muted-foreground uppercase">Tampilan Tersimpan</p>

          {/* Save-current form */}
          <div className="mt-2 flex gap-1.5">
            <Input
              value={draftName}
              onChange={(e) => setDraftName(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter' && !saveDisabled) handleSave(); }}
              placeholder="Nama tampilan baru…"
              aria-label="Nama tampilan baru"
              className="h-8 text-xs"
              maxLength={60}
            />
            <Button
              size="sm"
              onClick={handleSave}
              disabled={saveDisabled}
              aria-label="Simpan tampilan saat ini"
              className="h-8 px-2.5 text-xs bg-amber-700 hover:bg-amber-800 text-white press-scale"
            >
              Simpan
            </Button>
          </div>
          <p className="mt-1 text-[11px] text-muted-foreground truncate" title={saveHint}>
            Akan menyimpan: {saveHint}
          </p>

          {/* Saved list */}
          <div className="mt-2 max-h-56 overflow-y-auto" role="list" aria-label="Daftar tampilan tersimpan">
            {views.length === 0 && (
              <p className="py-4 text-center text-xs text-muted-foreground">
                Belum ada tampilan tersimpan.
                <br />
                Simpan kombinasi filter + tab yang sering dipakai untuk membukanya lagi nanti.
              </p>
            )}
            {views.map((v) => (
              <div
                key={v.id}
                role="listitem"
                className="group flex items-center gap-1 rounded-md border px-2 py-1.5 mb-1 last:mb-0 hover:bg-muted/40"
              >
                {renamingId === v.id ? (
                  <>
                    <Input
                      autoFocus
                      value={renameDraft}
                      onChange={(e) => setRenameDraft(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') commitRename(v);
                        if (e.key === 'Escape') setRenamingId(null);
                      }}
                      aria-label={`Nama baru untuk ${v.name}`}
                      className="h-7 text-xs flex-1"
                      maxLength={60}
                    />
                    <Button variant="ghost" size="sm" className="h-7 w-7 p-0" aria-label="Konfirmasi nama" onClick={() => commitRename(v)}>
                      <Check className="h-3.5 w-3.5" />
                    </Button>
                    <Button variant="ghost" size="sm" className="h-7 w-7 p-0" aria-label="Batal ubah nama" onClick={() => setRenamingId(null)}>
                      <X className="h-3.5 w-3.5" />
                    </Button>
                  </>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={() => handleApply(v)}
                      className="flex-1 min-w-0 text-left"
                      aria-label={`Buka tampilan ${v.name}`}
                    >
                      <span className="block truncate text-xs font-medium">{v.name}</span>
                      <span className="block truncate text-[11px] text-muted-foreground">{describeView(v)}</span>
                    </button>
                    <Button
                      variant="ghost" size="sm" className="h-7 w-7 p-0 opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
                      aria-label={`Ubah nama ${v.name}`}
                      onClick={() => { setRenamingId(v.id); setRenameDraft(v.name); }}
                    >
                      <Pencil className="h-3 w-3" />
                    </Button>
                    <Button
                      variant="ghost" size="sm" className="h-7 w-7 p-0 opacity-0 group-hover:opacity-100 focus-visible:opacity-100 hover:text-red-600 dark:hover:text-red-400"
                      aria-label={`Hapus ${v.name}`}
                      onClick={() => setDeleteTarget(v)}
                    >
                      <Trash2 className="h-3 w-3" />
                    </Button>
                  </>
                )}
              </div>
            ))}
          </div>

          {/* Inline feedback (kept visible — no toast for this) */}
          {note && (
            <p role="status" className="mt-2 border-t pt-2 text-[11px] text-muted-foreground">
              {note}
            </p>
          )}
        </PopoverContent>
      </Popover>

      {/* Delete confirmation (spec: konfirmasi saat menghapus) */}
      <AlertDialog open={deleteTarget !== null} onOpenChange={(o) => { if (!o) setDeleteTarget(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Hapus tampilan "{deleteTarget?.name}"?</AlertDialogTitle>
            <AlertDialogDescription>
              Tampilan tersimpan akan dihapus permanen dari penyimpanan lokal ini.
              Data analisis dan filter aktif tidak terpengaruh.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Batal</AlertDialogCancel>
            <AlertDialogAction
              onClick={handleDelete}
              className="bg-red-600 hover:bg-red-700 text-white"
            >
              Hapus
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
});
