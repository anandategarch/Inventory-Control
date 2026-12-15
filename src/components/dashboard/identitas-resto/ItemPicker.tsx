'use client';

// ============================================================
//  ItemPicker — picker item khusus (mode Bandingkan Item)
//  --------------------------------------------------------
//  Popover + Command (cmdk) multi-select dengan CHECKBOX — pola
//  idem MultiOutletPicker; sumber opsi = AUTOCOMPLETE /api/item-
//  search (nama persis di data, terurut total |nominal| menurun —
//  urutan relevansi yang sama dengan search bar tab Trend). 300ms
//  debounce (idiom useItemTrendAutocomplete — tanpa request per
//  ketikan). Item terpilih tampil sebagai grup terpisah di atas
//  hasil pencarian (bisa di-uncheck dari sana juga).
//  Cap ITEM_COMPARE_UI_MAX (12) — cap batch API compare.
//  Komponen murni controlled (value + callback) — state di store
//  tab-lokal useIdentitasCompareStore oleh pemanggil.
// ============================================================

import * as React from 'react';
import { useQuery, keepPreviousData } from '@tanstack/react-query';
import { Check, ChevronsUpDown, Loader2, Package, Plus, Search, X } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from '@/components/ui/command';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { fmtIDR } from '@/lib/format';

interface AutocompleteResult {
  itemName: string;
  outletCount: number;
  totalAbsNominal: number;
}

interface ItemPickerProps {
  selected: string[];
  onToggle: (name: string) => void;
  onClear: () => void;
  max?: number;
  monthLabel: string | null;
  currentWeek: string | null;
  disabled?: boolean;
  buttonClassName?: string;
  ariaLabel?: string;
}

export function ItemPicker({
  selected,
  onToggle,
  onClear,
  max = 12,
  monthLabel,
  currentWeek,
  disabled,
  buttonClassName,
  ariaLabel,
}: ItemPickerProps) {
  const [open, setOpen] = React.useState(false);
  const [search, setSearch] = React.useState('');
  const [debounced, setDebounced] = React.useState('');

  // 300ms debounce (clear propagates instantly) — idiom
  // useItemTrendAutocomplete: setState hanya di timer callback.
  React.useEffect(() => {
    const t = setTimeout(() => setDebounced(search), search === '' ? 0 : 300);
    return () => clearTimeout(t);
  }, [search]);

  const selectedSet = React.useMemo(() => new Set(selected), [selected]);

  // Autocomplete — hanya saat input ≥ 2 char + periode terpasang.
  const { data: acData, isLoading: acLoading } = useQuery<{ results: AutocompleteResult[] }>({
    queryKey: ['item-search', 'autocomplete', 'identitas-compare', monthLabel, currentWeek, debounced],
    queryFn: async () => {
      const p = new URLSearchParams({
        mode: 'autocomplete',
        q: debounced,
        month: monthLabel || '',
        week: currentWeek || '',
      });
      const res = await fetch(`/api/item-search?${p.toString()}`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return res.json();
    },
    enabled: Boolean(open && debounced.length >= 2 && monthLabel && currentWeek),
    staleTime: 60_000,
    placeholderData: keepPreviousData,
  });
  const acResults = React.useMemo(() => acData?.results ?? [], [acData]);

  // Hasil pencarian minus yang sudah terpilih (yang terpilih sudah
  // tampil di grup atas — jangan dua kali).
  const newResults = React.useMemo(
    () => acResults.filter((r) => !selectedSet.has(r.itemName)),
    [acResults, selectedSet],
  );

  const atCap = selected.length >= max;
  const triggerLabel =
    selected.length === 0
      ? 'Pilih item…'
      : selected.length === 1
        ? selected[0]
        : `${selected.length} item dipilih`;

  return (
    <Popover open={open} onOpenChange={(v) => {
      setOpen(v);
      if (!v) setSearch('');
    }}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="outline"
          role="combobox"
          aria-expanded={open}
          aria-label={ariaLabel || 'Pilih item khusus untuk dibandingkan'}
          disabled={disabled}
          className={cn('justify-between font-normal h-8 text-xs gap-1.5', buttonClassName)}
        >
          <span className={cn('truncate', selected.length === 0 && 'text-muted-foreground')}>
            {triggerLabel}
          </span>
          {selected.length > 0 && (
            <Badge variant="secondary" className="h-4 px-1.5 text-[10px] tabular-nums shrink-0">
              {selected.length}/{max}
            </Badge>
          )}
          <ChevronsUpDown className="h-3.5 w-3.5 shrink-0 opacity-50 ml-1" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-[var(--radix-popover-trigger-width)] min-w-[320px] p-0" align="start">
        <Command shouldFilter={false}>
          <div className="flex items-center border-b px-2">
            <Search className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
            <CommandInput
              placeholder="Cari nama item (mis: CABAI, MINYAK)…"
              value={search}
              onValueChange={setSearch}
              className="h-8 text-xs"
            />
            {acLoading && <Loader2 className="h-3.5 w-3.5 animate-spin text-muted-foreground shrink-0" />}
          </div>
          <CommandList className="max-h-[320px]">
            <CommandEmpty className="text-xs py-3">
              {!monthLabel || !currentWeek
                ? 'Pilih bulan dan minggu dulu di FilterBar.'
                : debounced.length < 2
                  ? 'Ketik minimal 2 huruf untuk mencari item.'
                  : 'Item tidak ditemukan.'}
            </CommandEmpty>

            {/* Item terpilih — selalu tampil di atas (uncheck di sini). */}
            {selected.length > 0 && (
              <CommandGroup
                heading={`Terpilih (${selected.length}/${max})`}
                className="[&_[cmdk-group-heading]]:text-[10px] [&_[cmdk-group-heading]]:font-semibold [&_[cmdk-group-heading]]:uppercase [&_[cmdk-group-heading]]:tracking-wider"
              >
                {selected.map((name) => (
                  <CommandItem
                    key={name}
                    value={name}
                    onSelect={() => onToggle(name)}
                    className="text-xs cursor-pointer"
                    aria-selected
                  >
                    <span className="flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-[3px] border border-primary bg-primary text-primary-foreground">
                      <Check className="h-3 w-3" />
                    </span>
                    <span className="truncate font-medium [overflow-wrap:anywhere]">{name}</span>
                  </CommandItem>
                ))}
              </CommandGroup>
            )}

            {/* Hasil autocomplete — relevansi = total |nominal| (urutan
                SQL item-search), subteks jumlah outlet terpakai. */}
            {debounced.length >= 2 && newResults.length > 0 && (
              <CommandGroup
                heading="Hasil pencarian"
                className="[&_[cmdk-group-heading]]:text-[10px] [&_[cmdk-group-heading]]:font-semibold [&_[cmdk-group-heading]]:uppercase [&_[cmdk-group-heading]]:tracking-wider"
              >
                {newResults.map((r) => (
                  <CommandItem
                    key={r.itemName}
                    value={r.itemName}
                    onSelect={() => onToggle(r.itemName)}
                    disabled={atCap}
                    className="text-xs cursor-pointer"
                  >
                    <span className="flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-[3px] border border-muted-foreground/40">
                      <Plus className="h-3 w-3" />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-medium [overflow-wrap:anywhere]">{r.itemName}</span>
                      <span className="block text-[10px] text-muted-foreground tabular-nums">
                        {r.outletCount} resto · {fmtIDR(r.totalAbsNominal)}
                      </span>
                    </span>
                  </CommandItem>
                ))}
              </CommandGroup>
            )}
          </CommandList>
          {/* Baris aksi + status cap. */}
          <div className="flex items-center gap-1.5 border-t px-2 py-1.5">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-6 px-2 text-[11px]"
              disabled={selected.length === 0}
              onClick={onClear}
            >
              <X className="h-3 w-3 mr-1" /> Kosongkan
            </Button>
            <span className="ml-auto text-[10px] text-muted-foreground tabular-nums flex items-center gap-1">
              <Package className="h-3 w-3" />
              {atCap ? `cap ${max} item` : `${selected.length}/${max} item`}
            </span>
          </div>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
