'use client';

// ============================================================
//  MultiOutletPicker — picker multi-resto (mode "Multi Resto")
//  --------------------------------------------------------
//  Popover + Command (cmdk) dengan CHECKBOX multi-select, pola
//  idem SearchableComboBox (search manual shouldFilter={false} +
//  clear-on-close). Opsi dikelompokkan per AREA (header Command-
//  Group) supaya pemilihan lintas-area terbaca; tombol "pilih
//  semua hasil" + "kosongkan" + batas 30 (cap batch API).
//  Seleksi → store TAB-LOKAL (spec C) — komponen ini murni
//  controlled: value + callback, tidak menyentuh store global.
// ============================================================

import * as React from 'react';
import { Check, ChevronsUpDown, Search, Users2, X } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from '@/components/ui/command';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';

export interface MultiOutletOption {
  code: string;
  name: string;
  area: string;
}

interface MultiOutletPickerProps {
  options: MultiOutletOption[];
  selected: string[];
  onToggle: (code: string) => void;
  onSelectAll: (codes: string[]) => void;
  onClear: () => void;
  /** Batas pemilihan (cap permintaan batch). */
  max?: number;
  disabled?: boolean;
  buttonClassName?: string;
  ariaLabel?: string;
}

export function MultiOutletPicker({
  options,
  selected,
  onToggle,
  onSelectAll,
  onClear,
  max = 30,
  disabled,
  buttonClassName,
  ariaLabel,
}: MultiOutletPickerProps) {
  const [open, setOpen] = React.useState(false);
  const [search, setSearch] = React.useState('');

  const selectedSet = React.useMemo(() => new Set(selected), [selected]);

  // Search manual (idem SearchableComboBox — shouldFilter=false).
  const filtered = React.useMemo(() => {
    if (!search.trim()) return options;
    const q = search.toLowerCase();
    return options.filter(
      (o) => o.code.toLowerCase().includes(q) || o.name.toLowerCase().includes(q) || o.area.toLowerCase().includes(q),
    );
  }, [options, search]);

  // Kelompok per area (urut nama area — deterministik).
  const byArea = React.useMemo(() => {
    const map = new Map<string, MultiOutletOption[]>();
    for (const o of filtered) {
      const list = map.get(o.area);
      if (list) list.push(o);
      else map.set(o.area, [o]);
    }
    return [...map.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  }, [filtered]);

  const atCap = selected.length >= max;
  const filteredUnselected = filtered.filter((o) => !selectedSet.has(o.code)).map((o) => o.code);

  const triggerLabel =
    selected.length === 0
      ? 'Pilih resto…'
      : selected.length === 1
        ? options.find((o) => o.code === selected[0])?.code ?? selected[0]
        : `${selected.length} resto dipilih`;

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
          aria-label={ariaLabel || 'Pilih beberapa resto untuk identitas'}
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
      <PopoverContent className="w-[var(--radix-popover-trigger-width)] min-w-[300px] p-0" align="start">
        <Command shouldFilter={false}>
          <div className="flex items-center border-b px-2">
            <Search className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
            <CommandInput
              placeholder="Cari kode / nama resto…"
              value={search}
              onValueChange={setSearch}
              className="h-8 text-xs"
            />
          </div>
          <CommandList className="max-h-[320px]">
            <CommandEmpty className="text-xs py-3">Resto tidak ditemukan.</CommandEmpty>
            {byArea.map(([area, outlets]) => (
              <CommandGroup key={area} heading={area} className="[&_[cmdk-group-heading]]:text-[10px] [&_[cmdk-group-heading]]:font-semibold [&_[cmdk-group-heading]]:uppercase [&_[cmdk-group-heading]]:tracking-wider">
                {outlets.map((o) => {
                  const isSelected = selectedSet.has(o.code);
                  return (
                    <CommandItem
                      key={o.code}
                      value={o.code}
                      // Multi-select: jangan tutup popover saat pilih.
                      onSelect={() => onToggle(o.code)}
                      className="text-xs cursor-pointer"
                      aria-selected={isSelected}
                    >
                      <span
                        className={cn(
                          'flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-[3px] border',
                          isSelected
                            ? 'border-primary bg-primary text-primary-foreground'
                            : 'border-muted-foreground/40',
                        )}
                      >
                        {isSelected && <Check className="h-3 w-3" />}
                      </span>
                      <span className="truncate font-medium">{o.code}</span>
                      <span className="truncate text-muted-foreground">· {o.name}</span>
                    </CommandItem>
                  );
                })}
              </CommandGroup>
            ))}
          </CommandList>
          {/* Baris aksi: pilih semua hasil / kosongkan + status cap. */}
          <div className="flex items-center gap-1.5 border-t px-2 py-1.5">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-6 px-2 text-[11px]"
              disabled={filteredUnselected.length === 0 || atCap}
              onClick={() => onSelectAll([...selected, ...filteredUnselected].slice(0, max))}
            >
              <Users2 className="h-3 w-3 mr-1" /> Pilih semua hasil
            </Button>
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
            <span className="ml-auto text-[10px] text-muted-foreground tabular-nums">
              {atCap ? `cap ${max}` : `${selected.length}/${max}`}
            </span>
          </div>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
