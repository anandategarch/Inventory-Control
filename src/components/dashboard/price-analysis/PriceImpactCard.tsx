'use client';

// ============================================================
//  PriceImpactCard — "Dampak Harga → Kuantitas" (PRICE-ANALYSIS)
//  --------------------------------------------------------
//  Jawaban langsung atas permintaan user (10 Des 2026): "harga
//  per item kan beda-beda dan impact-nya berapa sih terhadap
//  kuantitas" — dua bentuk konkret:
//
//    1. ELASTISITAS lintas item: slope (ln harga implisit →
//       ln Σ|qtyDeviasi|) = per 1% harga implisit lebih tinggi,
//       kuantitas deviasi bergerak β% (+ r + n — bukti kekuatan).
//    2. TIER tercile: sepertiga item termurah vs termahal —
//       share kuantitas vs share nominal per tier. "Item mahal =
//       12% kuantitas deviasi tapi 45% nominal deviasi" itu
//       jawaban berbentuk paling siap dipakai manajemen.
//
//  Sebaran log-log di tengah membuat slope itu sendiri jadi
//  visual (garis tren naik/landai terlihat sebelum angka β
//  dibaca). Ghost item (deviasi nominal tanpa deviasi qty — dua
//  kolom Excel independen) dihitung jujur di catatan kaki.
// ============================================================
import { memo, useMemo } from 'react';
import dynamic from 'next/dynamic';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { TrendingUp } from 'lucide-react';
import { FormulaInfo } from '@/components/dashboard/FormulaInfo';
import { LoadingChart } from '@/components/dashboard/shared';
import { fmtIDR, fmtNum, fmtDecimal, fmtPct } from '@/lib/format';
import type { PriceAnalysisData } from '@/hooks/usePriceAnalysis';
import type { PriceElasticityClass, PriceTierRow } from '@/lib/queries/price-analysis';
// BUNDLE-SAFE (PRICE-1): value imports in CLIENT components must come
// from the import-safe pure module (zero imports) — the barrel
// pulls compute.ts → early-warning/elasticity → … → background-
// scheduler (`after`), a server-only chain that 500s the whole
// page when it reaches the client graph (verified on the smoke
// server: the after-error import trace ran exactly through
// queries/price-analysis/index.ts ← PriceImpactCard).
import { MIN_TIER_ITEMS } from '@/lib/queries/price-analysis/shared';
import type { PriceScatterPoint } from './PriceScatterChart';

// Recharts = 5.4MB — lazy per CONVENTIONS §5.2 (charts need window).
const PriceScatter = dynamic(() => import('./PriceScatterChart').then(m => m.PriceScatterChart), {
  ssr: false,
  loading: () => <LoadingChart />,
});

// ------------------------------------------------------------
// Classification metadata — kontrak warna §15: red = memburuk,
// amber = tekanan, emerald = membaik, zinc = netral.
// ------------------------------------------------------------
const CLASS_META: Record<PriceElasticityClass, { label: string; cls: string; valueCls: string; title: string }> = {
  SUPERLINEAR: {
    label: 'SUPERLINEAR',
    cls: 'border-red-300 text-red-700 dark:border-red-800 dark:text-red-400 bg-red-50/60 dark:bg-red-950/30',
    valueCls: 'text-red-600 dark:text-red-400',
    title: 'Tiap 1% harga implisit lebih tinggi datang dengan ≥1,2% kuantitas deviasi — deviasi volume membesar lebih cepat dari harga',
  },
  POSITIVE: {
    label: 'POSITIF',
    cls: 'border-amber-300 text-amber-700 dark:border-amber-800 dark:text-amber-400 bg-amber-50/60 dark:bg-amber-950/30',
    valueCls: 'text-amber-700 dark:text-amber-400',
    title: 'Dampak harga teramati tapi di bawah proporsional (+0,4…+1,2% per 1% harga)',
  },
  WEAK: {
    label: 'LEMAH',
    cls: 'border-zinc-300 text-zinc-700 dark:border-zinc-700 dark:text-zinc-300 bg-zinc-50/60 dark:bg-zinc-900/30',
    valueCls: 'text-muted-foreground',
    title: 'Slope hampir datar — harga implisit hampir tidak menjelaskan variasi kuantitas deviasi',
  },
  INVERSE: {
    label: 'INVERSE',
    cls: 'border-emerald-300 text-emerald-700 dark:border-emerald-800 dark:text-emerald-400 bg-emerald-50/60 dark:bg-emerald-950/30',
    valueCls: 'text-emerald-700 dark:text-emerald-400',
    title: 'Item mahal justru lebih terkontrol kuantitasnya — deviasi volume menumpuk di item murah',
  },
  NO_SIGNAL: {
    label: 'TIDAK BERSINYAL',
    cls: 'border-zinc-300 text-zinc-700 dark:border-zinc-700 dark:text-zinc-300 bg-zinc-50/60 dark:bg-zinc-900/30',
    valueCls: 'text-muted-foreground',
    title: 'Sebaran harga vs kuantitas terlalu bervariasi (|r| < 0,5) — hubungan belum bisa dipercaya untuk periode ini',
  },
  INSUFFICIENT: {
    label: 'DATA KURANG',
    cls: 'border-zinc-200 text-zinc-500 dark:border-zinc-800 dark:text-zinc-400 bg-zinc-50/40 dark:bg-zinc-900/20',
    valueCls: 'text-muted-foreground',
    title: 'Item berdeviasi terlalu sedikit (<10) untuk kesimpulan statistik',
  },
};

/** Kalimat interpretasi — selalu menyebut β supaya angkanya ikut
 *  terbaca, bukan cuma labelnya. */
function impactSentence(e: PriceAnalysisData['elasticity']): string {
  const beta = e.slope != null ? fmtDecimal(e.slope, 1) : null;
  switch (e.classification) {
    case 'SUPERLINEAR':
      return `Item mahal punya kuantitas deviasi yang jauh di atas proporsional — tiap 1% harga implisit lebih tinggi ≈ +${beta}% kuantitas deviasi. Kontrol stok & penimbangan item bernilai tinggi perlu diprioritaskan.`;
    case 'POSITIVE':
      return `Kuantitas deviasi naik seiring harga implisit (+${beta}% per 1% harga) — dampak harga terhadap kuantitas jelas teramati, meski masih di bawah proporsional.`;
    case 'WEAK':
      return `Hubungan harga→kuantitas hampir datar (slope ${beta}): harga implisit tidak menjelaskan variasi kuantitas deviasi — volume deviasi menyebar merata lintas harga.`;
    case 'INVERSE':
      return `Item mahal justru lebih terkontrol kuantitasnya (slope ${beta}) — deviasi volume menumpuk di item murah. Fokus kontrol stok: item murah dengan volume deviasi besar.`;
    case 'NO_SIGNAL':
      return `Sebaran harga vs kuantitas terlalu bervariasi (|r| < 0,5) untuk periode ini — hubungan harga→kuantitas belum bisa dipercaya. Coba periode lain atau perkecil filter.`;
    case 'INSUFFICIENT':
      return 'Item berdeviasi terlalu sedikit (< 10) untuk kesimpulan statistik pada cakupan ini.';
  }
}

function fmtSlope(v: number | null): string {
  if (v == null || !Number.isFinite(v)) return '–';
  return `${fmtDecimal(v, 2)}×`;
}

const TIER_BADGE: Record<PriceTierRow['tier'], string> = {
  1: 'border-zinc-200 text-zinc-500 dark:border-zinc-800 dark:text-zinc-400 bg-zinc-50/40 dark:bg-zinc-900/20',
  2: 'border-zinc-300 text-zinc-700 dark:border-zinc-700 dark:text-zinc-300 bg-zinc-50/60 dark:bg-zinc-900/30',
  3: 'border-amber-300 text-amber-700 dark:border-amber-800 dark:text-amber-400 bg-amber-50/60 dark:bg-amber-950/30',
};

// ------------------------------------------------------------
// Summary tile (same atom shape as PriceEffectCard)
// ------------------------------------------------------------
function SummaryTile({ label, value, sub, valueCls }: {
  label: string;
  value: string;
  sub?: string;
  valueCls?: string;
}) {
  return (
    <div className="rounded-lg border bg-muted/20 px-3 py-2.5 min-w-0">
      <p className="text-[11px] font-semibold text-muted-foreground uppercase tracking-wider">{label}</p>
      <p className={`mt-0.5 text-sm font-bold tabular-nums ${valueCls ?? ''}`}>{value}</p>
      {sub && <p className="mt-1 text-[11px] text-muted-foreground tabular-nums">{sub}</p>}
    </div>
  );
}

export const PriceImpactCard = memo(function PriceImpactCard({ data }: { data: PriceAnalysisData }) {
  const { summary: s, tiers, elasticity: e } = data;

  // P3-HYG-7a pattern: pin identity for the scatter derivation.
  const items = useMemo(() => data.items ?? [], [data.items]);

  // Scatter points: log10 of harga implisit × log10 of Σ|qtyDeviasi|
  // — slope visual of the elasticity fit. Only priced items with
  // price > 0 (log domain).
  const scatterPoints: PriceScatterPoint[] = useMemo(
    () => items
      .filter((it) => it.price != null && it.price > 0 && it.qtyDev > 0)
      .map((it) => ({
        item: it.item,
        x: Math.log10(it.price as number),
        y: Math.log10(it.qtyDev),
        price: it.price as number,
        qtyDev: it.qtyDev,
        tier: it.tier,
      })),
    [items],
  );

  const meta = CLASS_META[e.classification];
  const tierQtyShareSum = tiers.reduce((a, t) => a + t.qtySharePct, 0);
  const tierNomShareSum = tiers.reduce((a, t) => a + t.nomSharePct, 0);

  return (
    <Card className="overflow-hidden shadow-md shadow-black/5 dark:shadow-black/20 min-w-0">
      <CardHeader className="pb-3 border-b">
        <CardTitle className="text-sm flex items-center gap-2.5">
          <span className="flex h-7 w-7 items-center justify-center rounded-lg border bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-400 shrink-0">
            <TrendingUp className="h-3.5 w-3.5" />
          </span>
          Dampak Harga → Kuantitas
          <FormulaInfo
            formula="Harga implisit = Σ|Nominal Deviasi| ÷ Σ|QTY Deviasi| per item · Elastisitas = slope regresi (ln harga implisit → ln Σ|QTY Deviasi|) lintas item"
            description={'UNTUK APA: Menjawab "harga per item beda-beda — impact-nya berapa terhadap kuantitas?". Harga implisit didapat dari Nominal Deviasi dibagi QTY Deviasi, lalu dampaknya diukur dua cara: elastisitas lintas item (per 1% harga lebih tinggi, kuantitas deviasi bergerak berapa persen) dan tier harga (sepertiga item termurah vs termahal — share kuantitas vs share nominal).\nCARA BACA: SUPERLINEAR = deviasi kuantitas membesar lebih cepat dari harga (prioritas kontrol item mahal). INVERSE = item mahal justru terkontrol, deviasi volume menumpuk di item murah. Item dengan harga implisit tinggi = tiap unit hilang paling mahal — prioritas stock opname. Tier dibangun dari peringkat harga periode ini (jumlah item setara per tier), bukan batas Rp tetap.\nCONTOH: KEJU MOZARELLA harga implisit Rp 120rb/unit dengan Σqty dev 80 pcs; AYAM Rp 8rb/unit dengan Σqty dev 1.500 pcs. Kalau slope = 1,4× (r 0,7): tiap 1% harga implisit lebih tinggi ≈ +1,4% kuantitas deviasi.\nACTION: Item tier MAHAL dengan share nominal besar → stock opname + penimbangan lebih sering. Slope superlinear → audit portion control di jam sibuk untuk item bernilai tinggi.'}
            example="Tier MAHAL: 34 item (1/3 termahal) = 12% kuantitas deviasi tapi 45% nominal deviasi — tiap unit yang hilang di tier ini paling mahal"
            side="bottom"
          />
        </CardTitle>
        <p className="text-xs text-muted-foreground ml-9">
          <span className="font-medium text-foreground/70">Seberapa besar harga menjumlah kuantitas deviasi?</span>: elastisitas lintas item + tier harga pada periode terpilih
        </p>
      </CardHeader>
      <CardContent className="pt-4 space-y-4">
        {/* Summary tiles */}
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <SummaryTile
            label="Elastisitas harga→qty"
            value={fmtSlope(e.slope)}
            valueCls={meta.valueCls}
            sub="per 1% harga implisit → %Δ qty deviasi"
          />
          <SummaryTile
            label="Korelasi r"
            value={e.r != null ? fmtDecimal(e.r, 2) : '–'}
            sub={`${e.nPoints} titik item`}
          />
          <SummaryTile
            label="Item harga teramati"
            value={`${s.pricedItems}`}
            sub={s.noPriceItems > 0 ? `${s.noPriceItems} item nominal tanpa qty dev` : 'semua item berdeviasi punya harga'}
          />
          <SummaryTile
            label="Harga implisit rata-rata"
            value={s.weightedAvgPrice != null ? fmtIDR(s.weightedAvgPrice) : '–'}
            sub="Σ|nom| ÷ Σ|qty| item berdeviasi"
          />
        </div>

        {/* Classification + interpretation sentence */}
        <div className="flex flex-col gap-2">
          <Badge variant="outline" className={`text-xs h-6 font-medium w-fit ${meta.cls}`} title={meta.title}>
            {meta.label}
            {e.slope != null && e.classification !== 'INSUFFICIENT' && e.classification !== 'NO_SIGNAL' ? ` · ${fmtSlope(e.slope)}` : ''}
          </Badge>
          <p className="text-xs leading-relaxed text-muted-foreground">{impactSentence(e)}</p>
        </div>

        {/* Sebaran log-log — slope jadi visual */}
        {scatterPoints.length >= 2 ? (
          <div className="rounded-lg border bg-muted/10 px-2 py-2">
            <PriceScatter points={scatterPoints} />
            <div className="flex items-center justify-center gap-4 text-[10px] text-muted-foreground mt-1 flex-wrap">
              <span className="flex items-center gap-1.5">
                <span className="inline-block h-2.5 w-2.5 rounded-full bg-[var(--chart-residual)]" /> T1/T2 (murah–menengah)
              </span>
              <span className="flex items-center gap-1.5">
                <span className="inline-block h-2.5 w-2.5 rounded-full bg-[var(--chart-waste)]" /> T3 (sepertiga termahal)
              </span>
              <span>sumbu log — posisi garis tren = slope</span>
            </div>
          </div>
        ) : null}

        {/* Tier table */}
        {tiers.length === 0 ? (
          <p className="text-xs text-muted-foreground rounded-lg border border-dashed border-border bg-muted/25 px-4 py-3">
            Item dengan harga teramati &lt; {MIN_TIER_ITEMS} pada cakupan ini — pembagian tier harga belum bermakna.
          </p>
        ) : (
          <div className="overflow-x-auto -mx-1 px-1">
            <Table>
              <TableHeader className="sticky top-0 bg-background/95 dark:bg-zinc-900/95 backdrop-blur-sm shadow-sm z-10">
                <TableRow className="border-b hover:bg-transparent">
                  <TableHead className="h-8 text-xs font-semibold uppercase tracking-wider">Tier harga</TableHead>
                  <TableHead className="text-right h-8 text-xs font-semibold uppercase tracking-wider">Rentang harga</TableHead>
                  <TableHead className="text-right h-8 text-xs font-semibold uppercase tracking-wider">Item</TableHead>
                  <TableHead className="text-right h-8 text-xs font-semibold uppercase tracking-wider">Σ QTY dev (share)</TableHead>
                  <TableHead className="text-right h-8 text-xs font-semibold uppercase tracking-wider">Σ Nominal dev (share)</TableHead>
                  <TableHead className="text-right h-8 text-xs font-semibold uppercase tracking-wider">Harga² tertimbang</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {tiers.map((t) => (
                  <TableRow key={t.tier} className="hover:bg-muted/30 transition-colors">
                    <TableCell className="py-2">
                      <Badge variant="outline" className={`text-xs h-6 font-medium ${TIER_BADGE[t.tier]}`} title={`Sepertiga item ke-${t.tier} berdasarkan harga implisit`}>
                        {t.label}
                      </Badge>
                    </TableCell>
                    <TableCell className="text-right text-xs tabular-nums text-muted-foreground whitespace-nowrap">
                      {fmtIDR(t.priceMin)} – {fmtIDR(t.priceMax)}
                    </TableCell>
                    <TableCell className="text-right text-xs tabular-nums">{t.itemCount}</TableCell>
                    <TableCell className="text-right text-xs tabular-nums whitespace-nowrap">
                      <span className="font-semibold">{fmtNum(t.qtyDev)}</span>
                      <span className="text-muted-foreground"> ({fmtPct(t.qtySharePct / 100, false, 1)})</span>
                    </TableCell>
                    <TableCell className="text-right text-xs tabular-nums whitespace-nowrap">
                      <span className="font-semibold">{fmtIDR(t.nomDev)}</span>
                      <span className="text-muted-foreground"> ({fmtPct(t.nomSharePct / 100, false, 1)})</span>
                    </TableCell>
                    <TableCell className="text-right text-xs tabular-nums text-muted-foreground whitespace-nowrap">{fmtIDR(t.weightedPrice)}</TableCell>
                  </TableRow>
                ))}
                {/* TOTAL row — share nominal < 100% saat ada ghost items */}
                <TableRow className="border-t bg-muted/20">
                  <TableCell className="py-2 text-xs font-semibold">TOTAL</TableCell>
                  <TableCell className="text-right text-xs text-muted-foreground">—</TableCell>
                  <TableCell className="text-right text-xs font-semibold tabular-nums">{s.pricedItems}</TableCell>
                  <TableCell className="text-right text-xs font-semibold tabular-nums whitespace-nowrap">
                    {fmtNum(s.totalQtyDev)} <span className="text-muted-foreground font-normal">({fmtPct(tierQtyShareSum / 100, false, 1)})</span>
                  </TableCell>
                  <TableCell className="text-right text-xs font-semibold tabular-nums whitespace-nowrap">
                    {fmtIDR(s.totalNomDev)} <span className="text-muted-foreground font-normal">({fmtPct(tierNomShareSum / 100, false, 1)})</span>
                  </TableCell>
                  <TableCell className="text-right text-xs font-semibold tabular-nums">{s.weightedAvgPrice != null ? fmtIDR(s.weightedAvgPrice) : '–'}</TableCell>
                </TableRow>
              </TableBody>
            </Table>
          </div>
        )}

        {/* Footnotes */}
        <p className="text-[11px] leading-relaxed text-muted-foreground">
          Harga implisit hanya dari baris berdeviasi pada periode terpilih — bukan harga master.
          {' '}Tier = sepertiga item berdasarkan peringkat harga (jumlah item setara), dibangun ulang tiap periode.
          {s.noPriceItems > 0 && (
            <>
              {' '}{s.noPriceItems} item berdeviasi nominal tanpa deviasi kuantitas ({fmtIDR(s.noPriceNominal)}) tidak punya harga teramati — nominalnya di luar tier (share nominal tier &lt; 100%).
            </>
          )}
          {' '}Indikasi statistik, bukan bukti root cause.
        </p>
      </CardContent>
    </Card>
  );
});
