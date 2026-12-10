'use client';

// ============================================================
//  CharacteristicsTimelineCard — Bagian F: "Perubahan
//  Karakteristik"
//  --------------------------------------------------------
//  Timeline per bulan (weekLabel terpinned): arah dominan bulan
//  itu, loss/surplus, item deviator terbesar (evidence), dan
//  evolusi Waste/Susut/Trial (bar tri-warna proporsional — bukan
//  dekorasi: panjang = nominal bulan). Ringkasan perubahan:
//  jumlah transisi arah + item yang paling sering jadi top
//  deviator + tren W/S/T. Bulan tanpa data ditandai TIDAK ADA —
//  tidak pernah "diluruskan" jadi nol.
// ============================================================

import { memo, useMemo } from 'react';
import { GitBranch } from 'lucide-react';
import { ScrollArea } from '@/components/ui/scroll-area';
import { fmtIDR, fmtDecimal } from '@/lib/format';
import type { TimelinePoint, TimelineSection } from '@/lib/queries/identitas-resto/shared';
import { CardShell, MiniBar, TrendTagView, wstMeta } from './parts';

const ARAH_META: Record<TimelinePoint['arah'], { label: string; cls: string }> = {
  LOSS: { label: 'Defisit', cls: 'text-red-600 dark:text-red-400' },
  SURPLUS: { label: 'Surplus', cls: 'text-emerald-700 dark:text-emerald-400' },
  NEUTRAL: { label: 'Seimbang', cls: 'text-muted-foreground' },
  TIDAK_ADA: { label: 'Tidak ada data', cls: 'text-muted-foreground/50' },
};

export const CharacteristicsTimelineCard = memo(function CharacteristicsTimelineCard({
  timeline,
}: {
  timeline: TimelineSection;
}) {
  const maxWst = useMemo(
    () => Math.max(...timeline.points.map((p) => Math.max(p.wasteNom, p.susutNom, p.trialNom)), 0),
    [timeline.points],
  );

  return (
    <CardShell
      icon={<GitBranch className="h-3.5 w-3.5" />}
      iconCls="bg-zinc-50 dark:bg-zinc-900/60 text-zinc-600 dark:text-zinc-400 border-zinc-200 dark:border-zinc-700"
      title="Perubahan Karakteristik per Periode"
      info={{
        formula: 'Satu baris per bulan pada weekLabel terpinned; bar W/S/T proporsional nominal bulan itu',
        description:
          'UNTUK APA: Melihat apakah "identitas" outlet stabil, membaik, atau bergeser — dominasi arah, item deviator utama, dan evolusi Waste/Susut/Trial berdampingan per bulan.\nCARA BACA: Transisi arah = berapa kali arah dominan berubah antar bulan berurutan yang ada datanya. "Tidak ada data" jujur ditandai kosong — bulan tanpa upload tidak dihitung nol.\nACTION: Arah berubah > 2× + tren W/S/T meningkat = identitas sedang bergeser — cari penyebab (PIC baru, menu baru, volume naik).',
      }}
      sub={
        <>
          {timeline.arahDominanBerubah}× transisi arah
          {timeline.itemTeratasBerulang && (
            <>
              {' · '}
              <span className="font-medium">{timeline.itemTeratasBerulang.item}</span>
              {' '}
              top deviator {timeline.itemTeratasBerulang.count}×
            </>
          )}
        </>
      }
    >
      <ScrollArea className="h-auto max-h-96">
        <div className="divide-y divide-border/60">
          {timeline.points.length === 0 && (
            <p className="px-4 py-6 text-xs text-muted-foreground">Jendela data kosong.</p>
          )}
          {timeline.points.map((p) => {
            const arah = ARAH_META[p.arah];
            return (
              <div key={p.monthKey} className="grid grid-cols-[7.5rem_1fr] items-start gap-x-3 px-3 py-2 min-w-0">
                {/* Kolom bulan */}
                <div className="min-w-0">
                  <p className="text-xs font-medium truncate" title={p.monthLabel}>
                    {p.monthLabel}
                  </p>
                  <p className={`text-[11px] font-semibold ${arah.cls}`}>{arah.label}</p>
                </div>
                {/* Kolom isi */}
                {p.hasData ? (
                  <div className="min-w-0 space-y-1">
                    <p className="text-[11px] tabular-nums text-muted-foreground">
                      Loss <span className="font-semibold text-red-600 dark:text-red-400">{fmtIDR(p.lossNominal)}</span>
                      {' · '}
                      Surplus <span className="font-semibold text-emerald-700 dark:text-emerald-400">{fmtIDR(p.surplusNominal)}</span>
                      {p.sales != null && <>{' · '}Sales {fmtIDR(p.sales)}</>}
                    </p>
                    {p.topDevItem && (
                      <p className="text-[11px] tabular-nums truncate">
                        <span className="text-muted-foreground">Top deviator:</span>{' '}
                        <span className="font-medium">{p.topDevItem}</span>
                        {p.topDevQty != null && (
                          <span className="text-muted-foreground">
                            {' '}(±{fmtDecimal(p.topDevQty, 2)} {p.topDevSatuan ?? 'unit'})
                          </span>
                        )}
                      </p>
                    )}
                    {/* Bar W/S/T tri-warna — proporsional ke max bulan;
                        bulan tanpa nilai tercatat (NULL ≠ nol) → “–” */}
                    <div className="grid grid-cols-3 gap-2 pt-0.5" aria-label="Waste, susut, trial bulan ini">
                      {(['waste', 'susut', 'trial'] as const).map((k) => {
                        const meta = wstMeta(k);
                        const v = k === 'waste' ? p.wasteNom : k === 'susut' ? p.susutNom : p.trialNom;
                        const cov = k === 'waste' ? p.wasteCovered : k === 'susut' ? p.susutCovered : p.trialCovered;
                        return (
                          <div key={k} className="min-w-0">
                            <MiniBar value={cov ? v : 0} max={maxWst} cls={cov ? meta.bar : 'bg-muted-foreground/20'} />
                            <p
                              className={`mt-0.5 text-[9px] tabular-nums ${cov ? meta.chip : 'text-muted-foreground/50 italic'}`}
                              title={cov ? undefined : 'Kolom kosong bulan ini — nilai belum terbukti (NULL ≠ nol)'}
                            >
                              {meta.label} {cov ? fmtIDR(v) : '–'}
                            </p>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ) : (
                  <p className="text-[11px] text-muted-foreground/60 italic">
                    Bulan tanpa data pada weekLabel ini — tidak dihitung sebagai nol.
                  </p>
                )}
              </div>
            );
          })}
        </div>
      </ScrollArea>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-border/60 px-3 py-2 text-[11px] text-muted-foreground">
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2 w-2 rounded-full bg-amber-500" aria-hidden="true" /> Waste
          <TrendTagView trend={timeline.wasteTrend} />
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2 w-2 rounded-full bg-orange-500" aria-hidden="true" /> Susut
          <TrendTagView trend={timeline.susutTrend} />
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2 w-2 rounded-full bg-teal-500" aria-hidden="true" /> Trial
          <TrendTagView trend={timeline.trialTrend} />
        </span>
      </div>
    </CardShell>
  );
});
