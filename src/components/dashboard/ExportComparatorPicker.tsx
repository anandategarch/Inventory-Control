'use client';

// ============================================================
//  ExportComparatorPicker — CUSTOM-COMPARE (section 13) comparator UI
//  --------------------------------------------------------
//  User request: "misal aku pilih resto mlgpar terus sebagai pembanding
//  nya aku pilih resto lain lagi yaitu bdgsek nah ini bisa export laporan
//  pdf. atau aku juga bisa filter beberapa resto atau filer pakai area
//  gitu maksud nya" — rendered inside ExportDialog whenever section 13
//  "Komparasi Pilihan" is active: pick the comparator restos (searchable
//  checkbox list over the status cache's outlets — no extra request) and
//  / or whole areas (checkbox grid). The focus resto is NOT picked here —
//  it follows the Resto tab's Filter Resto (the outlet= param, same
//  convention as sections 9/11) and is shown as a read-only chip.
// ============================================================

import { useMemo, useState } from 'react';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Building2, Check, MapPin, Search, Sparkles, X } from 'lucide-react';
import { fmtIDR, fmtPctAbs } from '@/lib/format';
// COMPCAP-1 (BUGHUNT-COMPARE P2): the picker must enforce the SAME caps
// the server's Zod gate applies — without this, a user can legally check
// 31+ restos (the picker lists the whole population) and the export then
// dies with a raw English 400. Single source: export-sections.ts.
import {
  MAX_COMPARE_OUTLETS,
  MAX_COMPARE_AREAS,
} from '@/lib/export-sections';

export interface ComparatorOutlet {
  code: string;
  name: string;
  area: string;
}

// VERSUS-REC — one recommended comparison resto for versus mode.
// Ranked by |sales gap| vs the focus outlet (smallest first) within the
// focus outlet's AREA (user scope: "khusus untuk Area BAKSO" — a BAKSO-
// area focus resto gets BAKSO-area recommendations).
export interface ComparatorRecommendation {
  code: string;
  name: string;
  /** The candidate's sales (MODE) for the active period. */
  sales: number;
  /** |candidate − focus| in Rp (the ranking key). */
  gap: number;
  /** gap / focusSales — displayed as %. */
  gapPct: number;
  /** True when gap ≤ focusSales × 0.1 — the ±10% "penjualan kurang lebih
   *  sama" band every peer-family query uses (peer-band.ts's
   *  PEER_BAND_TOLERANCE; the constant is duplicated here so the client
   *  bundle never imports a Prisma-bearing module). */
  inBand: boolean;
}

/** VERSUS-REC — the recommendation panel's state, computed by
 *  ExportDialog (which owns the sales query) and rendered by this
 *  picker in `single` (versus) mode only. */
export interface VersusRecPanel {
  /** The focus outlet's area name (e.g. "BAKSO") — null when unknown. */
  area: string | null;
  /** The focus outlet's sales for the active period — null = no data. */
  focusSales: number | null;
  loading: boolean;
  error: boolean;
  items: ComparatorRecommendation[];
}

interface ExportComparatorPickerProps {
  /** Every outlet (the /api/status cache — no extra fetch). */
  outlets: ComparatorOutlet[];
  /** Every area name. */
  areas: string[];
  /** The Resto tab's Filter Resto code (the export's focus resto). */
  focusOutlet: string | null;
  /** The focus outlet's display name (resolved by the caller). */
  focusOutletName: string | null;
  selectedOutlets: string[];
  selectedAreas: string[];
  onChange: (outlets: string[], areas: string[]) => void;
  /** VERSUS-2R — single-pick mode (mode "Versus — 1 Resto vs 1 Resto"):
   *  the list becomes a RADIO picker (clicking another row SWITCHES the
   *  pick), the area grid + cap hints are hidden, and the header copy
   *  says the whole report becomes the duel. */
  single?: boolean;
  /** VERSUS-REC — recommendation panel data (versus mode only; the
   *  ExportDialog computes it from /api/outlet-sales). Rendered above
   *  the searchable list: same-area restos ranked by smallest sales
   *  gap. Optional + non-gating — absent/failed states degrade to the
   *  plain list (user: "aku bisa pakai rekomendasi itu ataupun enggak
   *  dan pilih resto lain sendiri"). */
  rec?: VersusRecPanel;
}

export function ExportComparatorPicker({
  outlets,
  areas,
  focusOutlet,
  focusOutletName,
  selectedOutlets,
  selectedAreas,
  onChange,
  single = false,
  rec,
}: ExportComparatorPickerProps) {
  const [outletQuery, setOutletQuery] = useState('');

  // The focus resto is never a comparator (the server dedupes too — one
  // amber row, not two); it is hidden from the picker list entirely so
  // the count the user sees matches the PDF's comparator rows.
  const outletOptions = useMemo(
    () => outlets.filter((o) => o.code !== focusOutlet),
    [outlets, focusOutlet],
  );

  const filteredOutlets = useMemo(() => {
    const q = outletQuery.trim().toLowerCase();
    if (!q) return outletOptions;
    return outletOptions.filter(
      (o) =>
        o.code.toLowerCase().includes(q) ||
        o.name.toLowerCase().includes(q) ||
        o.area.toLowerCase().includes(q),
    );
  }, [outletOptions, outletQuery]);

  // COMPCAP-1 — selections are capped to the server's limits: adding is
  // silently refused at the cap (removal always works); the checkbox list
  // disables unchecked rows and a hint explains why, so the limit is
  // discoverable instead of a surprise 400 at export time.
  // VERSUS-2R (`single`): the cap is ONE and clicking another row
  // SWITCHES the pick (radio semantics — the cap-block pattern would lock
  // the user into their first pick forever).
  const pickedOutletCount = selectedOutlets.filter(
    (c) => c !== focusOutlet,
  ).length;
  const atOutletCap = single ? pickedOutletCount >= 1 : pickedOutletCount >= MAX_COMPARE_OUTLETS;
  const atAreaCap = selectedAreas.length >= MAX_COMPARE_AREAS;

  const toggleOutlet = (code: string) => {
    if (single) {
      // Radio: pick the clicked row, or clear it when re-clicked.
      const next = selectedOutlets.includes(code) ? [] : [code];
      onChange(next, []);
      return;
    }
    if (
      !selectedOutlets.includes(code) &&
      selectedOutlets.length >= MAX_COMPARE_OUTLETS
    )
      return;
    const next = selectedOutlets.includes(code)
      ? selectedOutlets.filter((c) => c !== code)
      : [...selectedOutlets, code];
    onChange(next, selectedAreas);
  };

  const toggleArea = (area: string) => {
    if (!selectedAreas.includes(area) && selectedAreas.length >= MAX_COMPARE_AREAS)
      return;
    const next = selectedAreas.includes(area)
      ? selectedAreas.filter((a) => a !== area)
      : [...selectedAreas, area];
    onChange(selectedOutlets, next);
  };

  const focusLabel = focusOutlet
    ? `${focusOutletName ? `${focusOutletName} · ` : ''}${focusOutlet}`
    : null;

  return (
    <div className={`rounded-lg border p-3 space-y-3 ${single ? 'border-teal-200 bg-teal-50/40 dark:border-teal-500/30 dark:bg-teal-500/[0.05]' : 'border-amber-200 bg-amber-50/50 dark:border-amber-500/30 dark:bg-amber-500/[0.06]'}`}>
      {/* Header — what this panel feeds + the focus provenance */}
      <div className="space-y-1">
        <p className={`text-xs font-medium flex items-center gap-1.5 ${single ? 'text-teal-800 dark:text-teal-300' : 'text-amber-800 dark:text-amber-300'}`}>
          <Building2 className="h-3.5 w-3.5" />
          {single
            ? 'Resto pembanding: Mode Versus (seluruh laporan)'
            : 'Pembanding: Section 13. Komparasi Pilihan'}
        </p>
        <p className="text-[11px] leading-tight text-muted-foreground">
          {single
 ? (
            <>
              Pilih SATU resto pembanding, seluruh section 1–12 menjadi laporan
              versus (resto fokus vs resto ini). Resto fokus:{' '}
              {focusLabel ? (
                <Badge variant="outline" className="font-mono text-[11px] mx-0.5 py-0">
                  {focusLabel}
                </Badge>
              ) : (
                <span className="text-teal-700 dark:text-teal-400">
                  belum dipilih (pilih Filter Resto di tab Resto Analysis dulu)
                </span>
              )}
            </>
          ) : (
            <>
              Pilih resto dan/atau area pembanding. Resto fokus:{' '}
              {focusLabel ? (
                <Badge variant="outline" className="font-mono text-[11px] mx-0.5 py-0">
                  {focusLabel}
                </Badge>
              ) : (
                <span className="text-amber-700 dark:text-amber-400">
                  belum dipilih (mengikuti Filter Resto di tab Resto Analysis)
                </span>
              )}
            </>
          )}
        </p>
      </div>

      {/* VERSUS-REC — recommended comparators (same area, smallest sales
          gap). Only in single/versus mode; click a row to PICK it (same
          radio semantics as the list below — the recommendation is a
          shortcut, never a constraint). */}
      {single && rec && (
        <VersusRecommendations
          rec={rec}
          selectedCode={selectedOutlets.find((c) => c !== focusOutlet) ?? null}
          onPick={(code) => toggleOutlet(code)}
        />
      )}

      {/* Resto pembanding — searchable list (radio in single mode) */}
      <div className="space-y-1.5">
        <div className="flex items-center gap-2">
          <div className="relative flex-1">
            <Search className="absolute left-2 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground pointer-events-none" />
            <Input
              value={outletQuery}
              onChange={(e) => setOutletQuery(e.target.value)}
              placeholder={single ? 'Cari resto pembanding versus (kode / nama / area)...' : 'Cari resto pembanding (kode / nama / area)...'}
              className="h-8 text-xs pl-7"
              aria-label="Cari resto pembanding"
            />
          </div>
          <Badge variant="secondary" className="text-[11px] shrink-0">
            {single ? '1 resto' : `${pickedOutletCount}/${MAX_COMPARE_OUTLETS} resto`}
          </Badge>
        </div>
        {!single && atOutletCap && (
          <p className="text-[11px] leading-tight text-amber-700 dark:text-amber-400">
            Maksimal {MAX_COMPARE_OUTLETS} resto pembanding, untuk cakupan lebih
            luas, gunakan pilihan area di bawah (satu area membawa seluruh resto di dalamnya).
          </p>
        )}
        <div className="max-h-40 overflow-y-auto overscroll-contain rounded-md border bg-background divide-y divide-border/50 pr-1">
          {filteredOutlets.length === 0 ? (
            <p className="text-[11px] text-muted-foreground px-2.5 py-2">
              Resto tidak ditemukan.
            </p>
          ) : (
            filteredOutlets.map((o) => {
              const on = selectedOutlets.includes(o.code);
              // COMPCAP-1: unchecked rows go inert at the cap (removal stays
              // possible; the hint above explains why). Never in single mode
              // — radio rows are always clickable (click = SWITCH).
              const blocked = !single && !on && atOutletCap;
              return (
                <label
                  key={o.code}
                  className={`flex items-center gap-2 px-2.5 py-1.5 transition-colors ${
                    blocked
                      ? 'cursor-not-allowed opacity-45'
                      : on
                        ? 'bg-primary/[0.05] cursor-pointer'
                        : 'hover:bg-muted/50 cursor-pointer'
                  }`}
                >
                  <Checkbox
                    checked={on}
                    disabled={blocked}
                    onCheckedChange={() => toggleOutlet(o.code)}
                    className="h-3.5 w-3.5"
                    aria-label={`${o.code} ${o.name}`}
                  />
                  <span className="text-[11px] font-mono leading-tight text-muted-foreground shrink-0">
                    {o.code}
                  </span>
                  <span className="text-[11px] leading-tight truncate flex-1" title={o.name}>
                    {o.name}
                  </span>
                  <span className="text-[11px] leading-tight text-muted-foreground shrink-0">
                    {o.area}
                  </span>
                </label>
              );
            })
          )}
        </div>
      </div>

      {/* Area pembanding — checkbox grid (NOT in single mode: mode versus
          compares ONE resto — an area pick has no meaning there). */}
      {!single && (
      <div className="space-y-1.5">
        <p className="text-[11px] font-medium flex items-center gap-1.5">
          <MapPin className="h-3.5 w-3.5 text-muted-foreground" />
          Area pembanding (semua resto di area ikut dibandingkan)
        </p>
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-1">
          {areas.map((a) => {
            const on = selectedAreas.includes(a);
            // COMPCAP-1: unchecked areas go inert at the cap.
            const blocked = !on && atAreaCap;
            return (
              <label
                key={a}
                className={`flex items-center gap-1.5 rounded-md border px-2 py-1.5 transition-colors text-[11px] ${
                  blocked
                    ? 'border-border opacity-45 cursor-not-allowed'
                    : on
                      ? 'border-primary/25 bg-primary/[0.05] cursor-pointer'
                      : 'border-border hover:bg-muted/40 cursor-pointer'
                }`}
              >
                <Checkbox
                  checked={on}
                  disabled={blocked}
                  onCheckedChange={() => toggleArea(a)}
                  className="h-3.5 w-3.5"
                  aria-label={`Area ${a}`}
                />
                <span className="leading-tight truncate" title={a}>
                  {a}
                </span>
              </label>
            );
          })}
        </div>
      </div>
      )}

      {/* Active picks — chips with remove buttons */}
      {(selectedOutlets.length > 0 || selectedAreas.length > 0) && (
        <div className="flex flex-wrap gap-1 pt-0.5">
          {selectedOutlets
            .filter((c) => c !== focusOutlet)
            .map((c) => {
              const o = outlets.find((x) => x.code === c);
              return (
                <Badge
                  key={`o-${c}`}
                  variant="secondary"
                  className="text-[11px] gap-1 py-0.5 font-mono"
                >
                  {o ? `${o.name} · ${c}` : c}
                  <button
                    type="button"
                    onClick={() => toggleOutlet(c)}
                    className="ml-0.5 rounded-full hover:bg-muted-foreground/20 p-0.5"
                    aria-label={`Hapus pembanding ${c}`}
                  >
                    <X className="h-2.5 w-2.5" />
                  </button>
                </Badge>
              );
            })}
          {selectedAreas.map((a) => (
            <Badge
              key={`a-${a}`}
              variant="outline"
              className="text-[11px] gap-1 py-0.5"
            >
              {a}
              <button
                type="button"
                onClick={() => toggleArea(a)}
                className="ml-0.5 rounded-full hover:bg-muted-foreground/20 p-0.5"
                aria-label={`Hapus area ${a}`}
              >
                <X className="h-2.5 w-2.5" />
              </button>
            </Badge>
          ))}
        </div>
      )}
    </div>
  );
}

// ============================================================
//  VersusRecommendations — VERSUS-REC panel body
//  --------------------------------------------------------
//  "muncul rekomendasi resto pembandingnya dengan penjualan terdekat
//  atau gap penjualan terkecil" — same-AREA candidates ranked by
//  |sales gap| vs the focus resto (top 5). Every state is NON-gating:
//  loading/error/empty each render ONE muted line so the searchable
//  list below stays the always-works path; picking a recommendation
//  uses the exact same radio toggle the list uses.
// ============================================================
function VersusRecommendations({
  rec,
  selectedCode,
  onPick,
}: {
  rec: VersusRecPanel;
  /** The current versus pick (radio state — highlight + Check icon). */
  selectedCode: string | null;
  onPick: (code: string) => void;
}) {
  return (
    <div className="space-y-1">
      <p className="text-[11px] font-medium flex items-center gap-1.5 text-teal-800 dark:text-teal-300">
        <Sparkles className="h-3.5 w-3.5 shrink-0" aria-hidden />
        Rekomendasi pembanding{rec.area ? ` — se-area ${rec.area}` : ''}
      </p>
      <p className="text-[11px] leading-tight text-muted-foreground">
        Resto dengan gap penjualan terkecil vs resto fokus
        {rec.focusSales != null ? ` (penjualan fokus ${fmtIDR(rec.focusSales)})` : ''}.{' '}
        Pakai rekomendasi, atau pilih resto lain sendiri di daftar bawah.
      </p>

      {rec.loading ? (
        <p className="text-[11px] leading-tight text-muted-foreground/80 px-0.5">
          Memuat rekomendasi…
        </p>
      ) : rec.error ? (
        <p className="text-[11px] leading-tight text-muted-foreground/80 px-0.5">
          Rekomendasi tidak tersedia (gagal memuat data penjualan) — pilih manual di bawah.
        </p>
      ) : rec.items.length === 0 ? (
        <p className="text-[11px] leading-tight text-muted-foreground/80 px-0.5">
          {rec.focusSales == null
            ? 'Penjualan resto fokus belum tersedia untuk periode ini — rekomendasi belum bisa dihitung.'
            : 'Tidak ada resto se-area dengan data penjualan pada periode ini.'}
        </p>
      ) : (
        <div className="rounded-md border bg-background divide-y divide-border/50 overflow-hidden">
          {rec.items.map((item, i) => {
            const on = item.code === selectedCode;
            return (
              <button
                key={item.code}
                type="button"
                onClick={() => onPick(item.code)}
                aria-pressed={on}
                aria-label={`Pilih rekomendasi pembanding ${item.code} ${item.name}, gap ${fmtIDR(item.gap)}`}
                title={`Penjualan ${fmtIDR(item.sales)} · gap ${fmtIDR(item.gap)} (${fmtPctAbs(item.gapPct)}) vs resto fokus`}
                className={`w-full text-left px-2.5 py-1.5 transition-colors flex items-center gap-2 ${
                  on
                    ? 'bg-teal-50 dark:bg-teal-500/10'
                    : 'hover:bg-muted/50'
                }`}
              >
                <span className="text-[11px] font-mono leading-tight text-muted-foreground shrink-0 tabular-nums">
                  {i + 1}.
                </span>
                <span className="text-[11px] font-mono leading-tight text-muted-foreground shrink-0">
                  {item.code}
                </span>
                <span className="text-[11px] leading-tight truncate flex-1" title={item.name}>
                  {item.name}
                </span>
                {item.inBand && (
                  <Badge
                    variant="outline"
                    className="text-[10px] h-4 px-1 py-0 shrink-0 border-teal-300/70 dark:border-teal-700/70 text-teal-700 dark:text-teal-400 bg-teal-50/60 dark:bg-teal-950/30"
                    title="Gap ≤ ±10% dari penjualan resto fokus — band penjualan kurang lebih sama"
                  >
                    sebanding
                  </Badge>
                )}
                <span className="text-[11px] leading-tight tabular-nums shrink-0 text-muted-foreground">
                  {fmtIDR(item.gap)}
                </span>
                {on ? (
                  <Check className="h-3.5 w-3.5 shrink-0 text-teal-700 dark:text-teal-400" aria-hidden />
                ) : (
                  <span className="w-3.5 shrink-0" aria-hidden />
                )}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
