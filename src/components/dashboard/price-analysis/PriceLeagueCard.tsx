'use client';

// ============================================================
//  PriceLeagueCard — "Liga Harga Implisit" (PRICE-ANALYSIS)
//  --------------------------------------------------------
//  Peringkat item berdasarkan harga implisit (Nominal Deviasi ÷
//  QTY Deviasi): item paling atas = deviasi paling mahal per
//  unit — tiap unit yang hilang di situ biayanya terbesar, jadi
//  stock opname per unit memberikan Rp yang paling banyak
//  "dipulihkan". Kolom share menjaga konteks: harga tinggi dengan
//  volume deviasi kecil ≠ prioritas yang sama dengan harga tinggi
//  + volume besar.
//
//  Sort chips: Harga (default) | QTY Deviasi | Nominal Deviasi.
//  Klik baris → Item Deep Dive (clickableRowProps — §63
//  traceability, same bridge as PriceEffectCard).
// ============================================================
import { memo, useMemo, useState } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Coins } from 'lucide-react';
import { FormulaInfo } from '@/components/dashboard/FormulaInfo';
import { useDashboard } from '@/hooks/useDashboard';
import { clickableRowProps } from '@/lib/a11y';
import { fmtIDR, fmtNum, fmtPct } from '@/lib/format';
import type { PriceAnalysisData } from '@/hooks/usePriceAnalysis';
import type { PriceItemRow } from '@/lib/queries/price-analysis';

const LEAGUE_TOP_N = 15;

type SortMode = 'price' | 'qty' | 'nominal';
const SORT_OPTIONS: Array<{ key: SortMode; label: string }> = [
  { key: 'price', label: 'Harga' },
  { key: 'qty', label: 'QTY Deviasi' },
  { key: 'nominal', label: 'Nominal Deviasi' },
];

const TIER_BADGE: Record<NonNullable<PriceItemRow['tier']>, { cls: string; label: string }> = {
  1: { cls: 'border-zinc-200 text-zinc-500 dark:border-zinc-800 dark:text-zinc-400 bg-zinc-50/40 dark:bg-zinc-900/20', label: 'MURAH' },
  2: { cls: 'border-zinc-300 text-zinc-700 dark:border-zinc-700 dark:text-zinc-300 bg-zinc-50/60 dark:bg-zinc-900/30', label: 'MENENGAH' },
  3: { cls: 'border-amber-300 text-amber-700 dark:border-amber-800 dark:text-amber-400 bg-amber-50/60 dark:bg-amber-950/30', label: 'MAHAL' },
};

function tierBadge(it: PriceItemRow) {
  if (it.tier == null) return null;
  const b = TIER_BADGE[it.tier];
  return (
    <Badge variant="outline" className={`text-[10px] h-5 font-medium ${b.cls}`} title={`Tier harga ${it.tier} dari 3 (sepertiga item berdasarkan peringkat harga implisit)`}>
      {b.label}
    </Badge>
  );
}

export const PriceLeagueCard = memo(function PriceLeagueCard({ data }: { data: PriceAnalysisData }) {
  const setDeepDiveItem = useDashboard((s) => s.setDeepDiveItem);
  const [sortMode, setSortMode] = useState<SortMode>('price');

  const { priced, ghosts } = useMemo(() => {
    const all = data.items ?? [];
    return {
      priced: all.filter((it) => it.price != null),
      ghosts: all.filter((it) => it.price == null),
    };
  }, [data.items]);

  // Sorted + capped — P3-HYG-7a: derived inside ONE useMemo on
  // pinned identity ([priced, sortMode]).
  const sorted = useMemo(() => {
    const arr = [...priced];
    if (sortMode === 'qty') arr.sort((a, b) => b.qtyDev - a.qtyDev);
    else if (sortMode === 'nominal') arr.sort((a, b) => b.nomDev - a.nomDev);
    else arr.sort((a, b) => (b.price ?? 0) - (a.price ?? 0)); // 'price' default
    return arr.slice(0, LEAGUE_TOP_N);
  }, [priced, sortMode]);

  // "Deviasi termahal" concentration — top-15 by harga implisit's
  // combined nominal share gives the "kenapa liga ini penting" line.
  const topPriceNomShare = useMemo(
    () => [...priced]
      .sort((a, b) => (b.price ?? 0) - (a.price ?? 0))
      .slice(0, LEAGUE_TOP_N)
      .reduce((s, it) => s + it.nomSharePct, 0),
    [priced],
  );

  return (
    <Card className="overflow-hidden shadow-md shadow-black/5 dark:shadow-black/20 min-w-0">
      <CardHeader className="pb-3">
        <CardTitle className="text-sm flex items-center gap-2.5">
          <span className="flex h-7 w-7 items-center justify-center rounded-lg border bg-amber-50 dark:bg-amber-950/40 text-amber-600 dark:text-amber-400 shrink-0">
            <Coins className="h-3.5 w-3.5" />
          </span>
          Liga Harga Implisit
          <FormulaInfo
            formula="Harga implisit = Σ|Nominal Deviasi| ÷ Σ|QTY Deviasi| per item (periode terpilih)"
            description={'UNTUK APA: Menjawab "harga per item kan beda-beda" — item mana yang deviasinya paling mahal per unit. Tiap unit yang hilang di item harga-tinggi biayanya terbesar, jadi stock opname di situ paling "menghasilkan" per unit.\nCARA BACA: Kolom share menjaga konteks — harga implisit tinggi dengan ΣQTY deviasi kecil beda prioritas dengan harga tinggi + volume besar. Badge MURAH/MENENGAH/MAHAL = sepertiga item berdasarkan peringkat harga periode ini.\nCONTOH: SAUS XO harga implisit Rp 150rb/liter, Σqty dev 40 liter → tiap liter hilang = Rp 150rb; nominal deviasi Rp 6jt (share 18%).\nACTION: Item teratas dengan share nominal besar → tingkatkan frekuensi stock opname + penimbangan; cek satuan pencatatan (pcs vs kg vs liter) untuk item dengan harga implisit ekstrem.'}
            example={`Top ${LEAGUE_TOP_N} termahal menyumbang ${fmtPct(topPriceNomShare / 100, false, 1)} nominal deviasi`}
            side="bottom"
          />
        </CardTitle>
        <p className="text-xs text-muted-foreground ml-9">
          <span className="font-medium text-foreground/70">Item mana yang deviasinya paling mahal per unit?</span>: harga implisit dari baris berdeviasi, bukan harga master
        </p>
      </CardHeader>
      <CardContent className="p-0">
        {/* Sort chips — same atom as PriceEffectCard */}
        <div className="flex items-center gap-1.5 flex-wrap px-4 py-3">
          <span className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground mr-1">Urutkan</span>
          {SORT_OPTIONS.map((opt) => (
            <button
              key={opt.key}
              type="button"
              onClick={() => setSortMode(opt.key)}
              className={`h-6 rounded-full px-2.5 text-xs font-medium border transition-colors ${
                sortMode === opt.key
                  ? 'bg-foreground text-background border-foreground'
                  : 'bg-background text-muted-foreground border-border hover:bg-muted/40'
              }`}
              aria-pressed={sortMode === opt.key}
            >
              {opt.label}
            </button>
          ))}
          <span className="ml-auto text-[11px] text-muted-foreground">Klik baris untuk drill-down item</span>
        </div>

        <ScrollArea className="h-80">
          <Table>
            <TableHeader className="sticky top-0 bg-background/95 dark:bg-zinc-900/95 backdrop-blur-sm shadow-sm z-10">
              <TableRow className="border-b hover:bg-transparent">
                <TableHead className="text-xs font-semibold uppercase tracking-wider h-8 px-3">Item</TableHead>
                <TableHead className="text-xs font-semibold uppercase tracking-wider h-8 px-3 text-right">Harga implisit</TableHead>
                <TableHead className="text-xs font-semibold uppercase tracking-wider h-8 px-3 text-right">Σ|QTY Dev| (share)</TableHead>
                <TableHead className="text-xs font-semibold uppercase tracking-wider h-8 px-3 text-right">Σ|Nominal Dev| (share)</TableHead>
                <TableHead className="text-xs font-semibold uppercase tracking-wider h-8 px-3 text-center">Tier</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {sorted.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={5} className="text-center text-xs text-muted-foreground py-6 leading-relaxed">
                    Tidak ada item berdeviasi dengan harga teramati pada periode ini.
                  </TableCell>
                </TableRow>
              ) : (
                sorted.map((it, i) => (
                  <TableRow
                    key={it.item}
                    className={`cursor-pointer hover:bg-muted/40 transition-colors ${i % 2 === 1 ? 'bg-muted/20' : ''}`}
                    {...clickableRowProps(() => setDeepDiveItem({ itemName: it.item, outletCode: null }))}
                  >
                    <TableCell className="px-3 py-2">
                      <div className="text-xs font-medium leading-tight whitespace-normal" title={it.item}>
                        {it.item}
                      </div>
                      <div className="text-[10px] text-muted-foreground leading-tight">
                        {it.satuan ? `${it.satuan} · ` : ''}{it.outlets} resto
                      </div>
                    </TableCell>
                    <TableCell className="text-xs px-3 py-2 text-right tabular-nums font-semibold text-amber-700 dark:text-amber-400 whitespace-nowrap">
                      {fmtIDR(it.price)}
                    </TableCell>
                    <TableCell className="text-xs px-3 py-2 text-right tabular-nums whitespace-nowrap">
                      <span className="font-semibold">{fmtNum(it.qtyDev)}</span>
                      <span className="text-muted-foreground"> ({fmtPct(it.qtySharePct / 100, false, 1)})</span>
                    </TableCell>
                    <TableCell className="text-xs px-3 py-2 text-right tabular-nums whitespace-nowrap">
                      <span className="font-semibold">{fmtIDR(it.nomDev)}</span>
                      <span className="text-muted-foreground"> ({fmtPct(it.nomSharePct / 100, false, 1)})</span>
                    </TableCell>
                    <TableCell className="text-xs px-3 py-2 text-center">{tierBadge(it)}</TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
          {/* Ghost items — nominal-only deviations, harga tak teramati */}
          {ghosts.length > 0 && (
            <>
              <div className="px-3 py-1.5 bg-muted/30 border-y border-border/60">
                <p className="text-[11px] font-semibold uppercase tracking-wide leading-tight text-muted-foreground">
                  TANPA HARGA TERAMATI — {ghosts.length} item
                </p>
              </div>
              <Table>
                <TableHeader className="sticky top-0 bg-background/95 dark:bg-zinc-900/95 backdrop-blur-sm shadow-sm z-10">
                  <TableRow className="border-b hover:bg-transparent">
                    <TableHead className="text-xs font-semibold uppercase tracking-wider h-8 px-3">Item</TableHead>
                    <TableHead className="text-xs font-semibold uppercase tracking-wider h-8 px-3 text-right">Harga implisit</TableHead>
                    <TableHead className="text-xs font-semibold uppercase tracking-wider h-8 px-3 text-right">Σ|QTY Dev|</TableHead>
                    <TableHead className="text-xs font-semibold uppercase tracking-wider h-8 px-3 text-right">Σ|Nominal Dev|</TableHead>
                    <TableHead className="text-xs font-semibold uppercase tracking-wider h-8 px-3 text-center">Tier</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {ghosts.slice(0, 8).map((it, i) => (
                    <TableRow
                      key={it.item}
                      className={`cursor-pointer hover:bg-muted/40 transition-colors ${i % 2 === 1 ? 'bg-muted/20' : ''}`}
                      {...clickableRowProps(() => setDeepDiveItem({ itemName: it.item, outletCode: null }))}
                    >
                      <TableCell className="px-3 py-2">
                        <div className="text-xs font-medium leading-tight whitespace-normal" title={it.item}>
                          {it.item}
                        </div>
                        <div className="text-[10px] text-muted-foreground leading-tight">
                          {it.outlets} resto · QTY dev 0
                        </div>
                      </TableCell>
                      <TableCell className="text-xs px-3 py-2 text-right tabular-nums text-muted-foreground">–</TableCell>
                      <TableCell className="text-xs px-3 py-2 text-right tabular-nums text-muted-foreground">0</TableCell>
                      <TableCell className="text-xs px-3 py-2 text-right tabular-nums whitespace-nowrap">{fmtIDR(it.nomDev)}</TableCell>
                      <TableCell className="text-xs px-3 py-2 text-center text-muted-foreground">–</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
              <p className="px-4 py-2 text-[10px] text-muted-foreground">
                Deviasi nominal tanpa deviasi kuantitas (dua kolom Excel terpisah) — harga implisit tidak bisa dihitung. Periksa pencatatan QTY untuk item ini.
              </p>
            </>
          )}
        </ScrollArea>
      </CardContent>
    </Card>
  );
});
