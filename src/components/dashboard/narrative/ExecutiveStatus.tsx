'use client';

// ============================================================
//  ExecutiveStatus — L2 "CONTROL STATUS" (VH-3 reskin, D1-c; SPEC-1 rename)
//  --------------------------------------------------------
//  Replaces the old ExecutiveSummary (6 KPI + 2 secondary
//  cards) + HealthAlert pair with the 4-KPI executive block
//  from MASTER-CONTEXT-VISUAL-HIERARCHY.md §4 L2:
//    1. DEVIASI (Rp)  — HERO text-4xl + single amber top marker
//    2. RESIDUAL (qty) — from the old "Residual Loss" card
//    3. DEV/BOM (%)    — from the old "Deviation/BOM" card
//    4. HEALTH (0-100) — score + verdict from the old HealthAlert
//       (same payload fields, same verdict thresholds)
//  + the mandatory GROSS → W/S/T → NET cascade strip (§50,
//  D1-c) as one compact row under the KPI grid.
//
//  Semantics (spec §10): the KPI grid is a real <dl> — dt is
//  the label (+ persistent InfoTooltip formula icon), dd is
//  the value + delta + caption. Cards reuse the ui Card +
//  the old KPICard anatomy (container-query @container/card
//  so values step up 2xl→3xl / 3xl→4xl by CARD width, not
//  viewport — same pattern as the old ExecutiveSummary).
//
//  All numbers come from the SAME /api/analysis payload
//  fields the old components read — no new data source.
// ============================================================

import { memo } from 'react';
import { useQuery, keepPreviousData } from '@tanstack/react-query';
import { waitForCriticalPathThenDelay } from '@/lib/critical-path-gate';
import { Card } from '@/components/ui/card';
import { TrendingUp, TrendingDown, Minus, ArrowRight } from 'lucide-react';
import { fmtIDR, fmtNum, fmtPct, numberColorNeg } from '@/lib/format';
import { useShallow } from 'zustand/shallow';
import { useDashboard } from '@/hooks/useDashboard';
import type { AnalysisData } from '@/hooks/useAnalysis';
import { useRecommendations } from '@/hooks/useRecommendations';
import { InfoTooltip } from '@/components/dashboard/InfoTooltip';
import { DeltaBar } from '@/components/dashboard/shared/DeltaBar';
import { QuickSettings } from '@/components/dashboard/QuickSettings';
import { classifyDelta, deltaTypeColor } from '@/components/dashboard/shared/TargetComparison';
// W10 — type-only import (erased at compile, no runtime lib→component edge —
// the same house pattern as insights.ts importing AnalysisData).
import type { WasteAttributionResult } from '@/lib/queries/waste/waste-series';

// Per-KPI formula tooltips (carried over verbatim from the old
// ExecutiveSummary KPI_TOOLTIPS so the wording stays identical).
const KPI_TOOLTIPS = {
  nominalDeviasi: 'Selisih aktual vs BOM. Negatif=LOSS, positif=SURPLUS.',
  residualLoss: 'Deviasi tidak terjelaskan. >70% = critical.',
  deviationBom: 'Volume-weighted: SUM(|qtyDeviasi|) / SUM(|qtyBom|).',
  health: 'Skor Kondisi Inventory = normal / total record × 100. KRITIS saat abnormal >20%, PERLU PERHATIAN saat abnormal >5% atau warning >15%.',
  cascade: 'Kaskade deviasi (Master Context §50): GROSS (Stok Fisik − Sistem) → dijelaskan oleh Waste+Susut+Trial → NET yang belum terjelaskan. Angka QTY.',
  // W10 — the attribution line's tooltip carries the MANDATORY structural
  // disclosure (residual ≈ NET loss by construction) so the exec surface
  // teaches the correct reading of the cascade's NET figure too.
  attribution: 'Atribusi loss window (W/S/T vs residual). Residual ≈ NET loss secara konstruksi (residual = tanda × max(0, |deviasi| − (|W|+|S|+|T|))): W/S/T menjelaskan porsi GROSS deviasi, bukan NET loss, residualShare mendekati 1 adalah properti struktur data, bukan bukti loss hilang. Sensitivitas p=50% adalah HIPOTESIS, bukan pengukuran.',
};

// ------------------------------------------------------------
//  Delta pill — same classifyDelta/deltaTypeColor logic the old
//  KPICard used (PATTERN-2 / TREMOR Pattern 6): 5-level delta
//  classification, strong vs moderate pill saturation.
// ------------------------------------------------------------
function DeltaPill({ growth, inverse }: { growth: number; inverse?: boolean }) {
  const deltaType = classifyDelta(growth);
  const colorCls = deltaTypeColor(deltaType, Boolean(inverse));
  // Pill strength mirrors the old KPICard: strong (increase/decrease) = full
  // saturation, moderate = lighter tint (amber = the project's "watch" hue).
  const strong = deltaType === 'increase' || deltaType === 'decrease' || deltaType === 'unchanged';
  const cls = colorCls.includes('emerald')
    ? strong
      // P23 A5: dark: variants were missing on every pill saturation.
      ? 'bg-emerald-100/80 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-400'
      : 'bg-emerald-50/60 text-emerald-700 dark:text-emerald-400 dark:bg-emerald-950/30'
    : colorCls.includes('red')
      ? strong
        ? 'bg-red-100/80 text-red-700 dark:bg-red-950/40 dark:text-red-400'
        : 'bg-red-50/60 text-red-600 dark:bg-red-950/30 dark:text-red-400'
      : colorCls.includes('amber')
        ? 'bg-amber-50/60 text-amber-700 dark:bg-amber-950/40 dark:text-amber-400'
        : 'bg-muted text-muted-foreground';
  // FIX (BUG-HUNT B5/BUG-3-01): icon must follow the SIGN of the delta, not
  // the 5-level bucket — moderateIncrease/moderateDecrease (the common case,
  // |growth| ≤ 10%) used to render a Minus icon right next to a signed
  // "+5,0%" (icon contradicts the number on the hero KPI pill). The deleted
  // ExecutiveSummary KPICard used sign-based icons; restored here.
  const Icon = growth > 0 ? TrendingUp : growth < 0 ? TrendingDown : Minus;
  return (
    <span className={`inline-flex items-center gap-0.5 rounded-full px-2 py-0.5 text-xs font-semibold tabular-nums shrink-0 ${cls}`}>
      <Icon className="h-3 w-3" />
      {fmtPct(growth)}
    </span>
  );
}

// ------------------------------------------------------------
//  One KPI card — dt (label + tooltip) + dd (value + delta +
//  caption + bar). Rendered as the direct <div> child of the
//  grid <dl> so the description-list semantics stay valid.
//  SPEC-1 (§4.2): optional `eyebrow` — the hero's interpretive
//  verdict chip (SEHAT / PERLU PERHATIAN / KRITIS) rendered
//  ABOVE the label so the user never has to interpret the number
//  alone ("Operational Intelligence", not "KPI wall").
// ------------------------------------------------------------
function KpiCard({ label, tooltip, value, valueCls, hero, pill, caption, bar, eyebrow }: {
  label: string;
  tooltip: string;
  value: string;
  valueCls?: string;
  hero?: boolean;
  pill?: React.ReactNode;
  caption?: React.ReactNode;
  bar?: React.ReactNode;
  eyebrow?: React.ReactNode;
}) {
  return (
    <Card
      // SHADCN Pattern 2: @container/card so the value size responds to
      // the CARD's own width (old KPICard pattern, preserved).
      className={`@container/card gap-0 p-4 pt-3.5 ${hero ? 'border-t-2 border-t-amber-600' : ''}`}
    >
      <dt className="flex flex-wrap items-start justify-between gap-2">
        <span className="flex min-w-0 flex-col items-start gap-1">
          {eyebrow}
          <span className="flex min-w-0 items-center gap-1 text-xs font-medium text-muted-foreground">
            <span className="truncate">{label}</span>
            <InfoTooltip content={tooltip} />
          </span>
        </span>
        {pill}
      </dt>
      <dd className="mt-1.5 min-w-0">
        {/* LAYOUT-1 (better-layout): value size steps on the card's OWN
            container width — identical to the old scale from 200px up
            (text-3xl → text-4xl at 250px); below 200px (2-col KPI grid on
            phones) it drops one step so "Rp 84,00Jt" never overflows the
            card box or paints over the neighbouring card. */}
        <p className={`font-bold tabular-nums tracking-tight ${
          hero ? 'text-2xl @[200px]/card:text-3xl @[250px]/card:text-4xl' : 'text-2xl @[250px]/card:text-3xl'
        } ${valueCls ?? ''}`}>
          {value}
        </p>
        {caption && <p className="mt-0.5 truncate text-xs text-muted-foreground">{caption}</p>}
        {bar && <div className="mt-2">{bar}</div>}
      </dd>
    </Card>
  );
}

export const ExecutiveStatus = memo(function ExecutiveStatus({ data }: { data: AnalysisData }) {
  const s = data.executiveSummary;
  const hs = data.healthStatus;
  const dq = data.dqStatus;

  // SPEC-1 (§4.2 hero interpretation): "N resto menjadi prioritas" —
  // same /api/recommendations query as the L3 RestoRecommendationCard
  // (same dashboard scope → identical queryKey → TanStack dedupes; no
  // extra request).
  // FIX (BUG-2-a #3): `recommendations.length` is capped by the DISPLAY limit
  // (RECOMMENDATIONS_LIMIT = 5) — on a 333-outlet network the hero used to
  // read "5 resto menjadi prioritas" no matter the real count. BUG-2-c adds
  // the server-side pre-slice `priorityCount`; until it lands (or on a stale
  // cached response without the field) fall back to the capped length.
  const { data: recsResp } = useRecommendations(null);
  const priorityRestoCount = recsResp?.priorityCount ?? recsResp?.recommendations?.length ?? 0;

  // W10 (Atribusi + Skenario Sensitivitas Residual) — ONE additive
  // narrative line under the cascade. Self-fetch of the SAME
  // /api/waste-series payload the Waste tab uses: identical queryKey
  // ⇒ TanStack dedups (opening the Waste tab reuses this row; no
  // second request), 5-min staleTime matches the tab's convention.
  // `select` keeps ONLY the attribution block + window length so the
  // big monthly/outlets arrays never re-render this component.
  // Precedent: useRecommendations above (the exec surface already
  // self-fetches a second query with a shared key).
  const { monthLabel: scopeMonth, currentWeek: scopeWeek, area: scopeArea, kelompok: scopeKelompok, pic: scopePic } = useDashboard(
    useShallow((s) => ({
      monthLabel: s.monthLabel,
      currentWeek: s.currentWeek,
      area: s.area,
      kelompok: s.kelompok,
      pic: s.pic,
    })),
  );
  // Normalize 'all' → null ONCE (same convention as the routes + the
  // WasteTab key builder — raw 'all' would fork the cache key).
  const scopeAreaParam = scopeArea && scopeArea !== 'all' ? scopeArea : null;
  const scopeKelompokParam = scopeKelompok && scopeKelompok !== 'all' ? scopeKelompok : null;
  const scopePicParam = scopePic && scopePic !== 'all' ? scopePic : null;
  // (Three-generic v5 form: TQueryFnData = the raw /api/waste-series slice
  // the queryFn resolves; TData = the select projection — a single generic
  // would force queryFn to return the SELECTED shape.)
  const { data: attributionLine } = useQuery<
    { attribution?: WasteAttributionResult; months?: unknown[] },
    Error,
    { attr: WasteAttributionResult; windowMonths: number } | null
  >({
    queryKey: ['waste-series', scopeMonth, scopeWeek, scopeAreaParam, scopeKelompokParam, scopePicParam],
    queryFn: async ({ signal }: { signal: AbortSignal }) => {
      // PERF-FILTER4 Layer 2: waste-series (exec line) = non-kritis —
      // beri jalan pada analysis (critical path) agar fan-out tidak
      // menjenuhkan pooler (insiden 500 beruntun Sep-W4). Delay 0 ms.
      await waitForCriticalPathThenDelay(0);
      // FIX (P0 CANCELLATION): signal TanStack diteruskan ke fetch — query
      // periode lama di-abort saat user memilih periode baru (latest-wins).
      const p = new URLSearchParams();
      p.set('month', scopeMonth || '');
      p.set('week', scopeWeek || '');
      if (scopeAreaParam) p.set('area', scopeAreaParam);
      if (scopeKelompokParam) p.set('kelompok', scopeKelompokParam);
      if (scopePicParam) p.set('pic', scopePicParam);
      const res = await fetch(`/api/waste-series?${p.toString()}`, { signal });
      const contentType = res.headers.get('content-type') || '';
      if (!contentType.includes('application/json')) throw new Error(`Server error (HTTP ${res.status})`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return res.json() as Promise<{ attribution?: WasteAttributionResult; months?: unknown[] }>;
    },
    enabled: Boolean(scopeMonth && scopeWeek),
    staleTime: 5 * 60_000,
    gcTime: 10 * 60_000,
    placeholderData: keepPreviousData,
    // Keep only the exec line's inputs — the response's monthly/outlets
    // arrays (MBs) never trigger re-renders here.
    select: (d) => (d && d.attribution ? { attr: d.attribution, windowMonths: Array.isArray(d.months) ? d.months.length : 0 } : null),
  });
  // The p=50% sensitivity row (fallback: no line on shapes without it).
  const attribution = attributionLine?.attr;
  const scenarioP50 = attribution?.scenarios.find((s) => s.p === attribution.decile.p);

  // Health score + verdict — same fields + thresholds as the old HealthAlert.
  const total = hs.normal + hs.warning + hs.abnormal;
  const healthScore = total > 0 ? Math.round((hs.normal / total) * 100) : 100;
  const abnormalPct = total > 0 ? (hs.abnormal / total) * 100 : 0;
  const warningPct = total > 0 ? (hs.warning / total) * 100 : 0;
  let verdict = 'SEHAT';
  // P23 A5: dark: variants were missing on all three verdict colors.
  let verdictColor = 'text-emerald-700 dark:text-emerald-400';
  let verdictBar = 'bg-emerald-600';
  if (abnormalPct > 20) {
    verdict = 'KRITIS';
    verdictColor = 'text-red-600 dark:text-red-400';
    verdictBar = 'bg-red-600';
  } else if (abnormalPct > 5 || warningPct > 15) {
    verdict = 'PERLU PERHATIAN';
    verdictColor = 'text-amber-700 dark:text-amber-400';
    verdictBar = 'bg-amber-600';
  }

  // "vs {pembanding}" caption — same period segments the old
  // ExecutiveSummary badge + DashboardHeader PeriodLabel use.
  const cmpWeek = data.period.comparisonWeek;
  const cmpMonth = data.period.comparisonMonth;
  const compareLabel = cmpWeek
    ? `vs ${cmpWeek}${cmpMonth && cmpMonth !== data.period.monthLabel ? ` ${cmpMonth}` : ''}`
    : null;

  // SPEC-1 (§4.2): the hero's interpretive eyebrow — SAME verdict
  // classification the Health KPI computes (thresholds unchanged), so the
  // two can never disagree. Copy-only reuse, no new logic.
  const heroVerdictChip = (
    <span
      title={verdict === 'SEHAT' ? 'Kondisi inventory sehat' : verdict === 'KRITIS' ? 'Kondisi inventory kritis: investigasi segera' : 'Kondisi inventory perlu perhatian'}
      className={`max-w-full inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-bold uppercase tracking-[0.12em] ${
        verdict === 'KRITIS'
          ? 'bg-red-100/80 text-red-700 dark:bg-red-950/40 dark:text-red-400'
          : verdict === 'PERLU PERHATIAN'
            ? 'bg-amber-100/80 text-amber-700 dark:bg-amber-950/40 dark:text-amber-400'
            : 'bg-emerald-100/80 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-400'
      }`}
    >
      {verdict}
    </span>
  );

  // Cascade GROSS → W/S/T → NET (§50) — the same QTY fields the old
  // ExecutiveSummary's Gross/Explained/Net KPI cards read.
  const grossQty = Math.abs(s.qtyDeviasi.current ?? 0);
  const explainedQty = Math.abs((s.qtyWaste.current || 0) + (s.qtySusut.current || 0) + (s.qtyTrial.current || 0));
  const netQty = s.qtyLossSurplus.current ?? 0;
  const explainedPct = grossQty > 0 ? explainedQty / grossQty : null;

  return (
    <div className="space-y-4 min-w-0">
      {/* KPI grid — spec §4 L2: grid-cols-4 gap-4 on desktop, <dl> semantics.
          LAYOUT-1 (better-layout — "hold structure until it breaks"): the
          old fixed grid-cols-4 gave each card 56px at 320px — the verdict
          chip / labels / delta pill painted up to 162px past the viewport
          edge (measured). Now 2 cols on phones (128px cards, value steps
          down via the card's own @container/card) and 4 cols once the MAIN
          container passes @2xl (672px ⇒ viewport ≥ 720px) — the main
          container, not the viewport, drives the switch because the KPI
          band lives inside `@container/main` (SHADCN Pattern 2, page.tsx). */}
      <dl className="grid grid-cols-2 gap-4 @2xl/main:grid-cols-4">
        <KpiCard
          label="Nominal Deviasi"
          tooltip={KPI_TOOLTIPS.nominalDeviasi}
          value={fmtIDR(s.nominalDeviasi.current)}
          // P23 A5: hero VALUE column — signed value gets minus-red only
          // (PDF cover.ts negColor parity); positive stays neutral.
          valueCls={numberColorNeg(s.nominalDeviasi.current)}
          hero
          eyebrow={heroVerdictChip}
          pill={s.nominalDeviasi.growth != null ? (
            <DeltaPill growth={s.nominalDeviasi.growth} inverse />
          ) : undefined}
          caption={priorityRestoCount > 0 ? (
            <span className="tabular-nums">{priorityRestoCount} resto menjadi prioritas</span>
          ) : (compareLabel ?? (s.nominalDeviasi.previous != null ? `vs ${fmtIDR(s.nominalDeviasi.previous)}` : undefined))}
          bar={s.nominalDeviasi.growth != null ? (
            <DeltaBar value={s.nominalDeviasi.growth * 100} isIncreasePositive={false} label="" showAnimation />
          ) : undefined}
        />
        <KpiCard
          label="Residual"
          tooltip={KPI_TOOLTIPS.residualLoss}
          value={fmtNum(s.residualLossQty, '')}
          valueCls="text-amber-700"
          caption={s.residualLossPct != null ? `${fmtPct(s.residualLossPct, false)} dari deviasi` : undefined}
        />
        <KpiCard
          label="Dev/BOM"
          tooltip={KPI_TOOLTIPS.deviationBom}
          value={fmtPct(s.deviationToBom, false)}
          caption="rasio ternormalisasi volume"
        />
        <KpiCard
          label="Health"
          tooltip={KPI_TOOLTIPS.health}
          value={String(healthScore)}
          valueCls={verdictColor}
          caption={
            <span className="tabular-nums">
              <span className={`font-semibold ${verdictColor}`}>{verdict}</span>
              {' · '}{fmtNum(total, '')} record
            </span>
          }
          bar={
            <>
              {/* Mini progress bar colored by verdict — score/100 width */}
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted" role="presentation">
                <div className={`h-full ${verdictBar}`} style={{ width: `${healthScore}%` }} />
              </div>
              {(dq.errors > 0 || dq.warnings > 0) && (
                <p className="mt-1 text-[11px] text-amber-700 tabular-nums">
                  Data Quality: {dq.errors} error · {dq.warnings} warning
                </p>
              )}
            </>
          }
          pill={
            <QuickSettings
              settings={[
                { key: 'STD_DEVIASI_BOM_PCT', label: 'Toleransi Deviasi BOM', dataType: 'percent', min: 0, max: 1, step: 0.05 },
                { key: 'FALLBACK_TOLERANCE_PCT', label: 'Toleransi Fallback', dataType: 'percent', min: 0, max: 1, step: 0.05 },
              ]}
            />
          }
        />
      </dl>

      {/* Cascade strip GROSS → W/S/T → NET (§50 — WAJIB visible, one compact row,
          NOT a card). Same QTY fields as the old ExecutiveSummary cascade KPIs. */}
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 rounded-lg border border-border/60 bg-muted/20 px-3 py-2 text-xs">
        <span className="flex items-center gap-1 font-medium text-muted-foreground">
          Kaskade QTY Deviasi
          <InfoTooltip content={KPI_TOOLTIPS.cascade} />
        </span>
        <span className="font-semibold tabular-nums text-foreground" title="GROSS: Stok Fisik − Sistem">
          |GROSS| {fmtNum(grossQty, '')}
        </span>
        <ArrowRight className="h-3 w-3 text-muted-foreground/50" aria-hidden />
        <span className="tabular-nums text-muted-foreground" title="Waste + Susut + Trial: terjelaskan">
          W+S+T {fmtNum(explainedQty, '')}
          {explainedPct != null && <span className="ml-1 text-muted-foreground">({fmtPct(explainedPct, false, 0)})</span>}
        </span>
        <ArrowRight className="h-3 w-3 text-muted-foreground/50" aria-hidden />
        <span className={`font-semibold tabular-nums ${numberColorNeg(netQty)}`} title="NET: belum terjelaskan (Residual)">
          NET {fmtNum(netQty, '')}
        </span>
      </div>

      {/* W10 — ONE additive line under the cascade: window-level loss
          attribution sensitivity (findings-DEEPWASTE2-B §3 item 3: "satu
          baris di naratif eksekutif"). The line is hidden until the
          attribution payload arrives and the scope has loss; a failed
          fetch degrades to nothing (the cascade above is untouched). */}
      {attribution && attribution.totalLoss > 0 && scenarioP50 && (
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 rounded-lg border border-border/60 bg-muted/20 px-3 py-2 text-xs">
          <span className="flex items-center gap-1 font-medium text-muted-foreground">
            Atribusi Loss (window {attributionLine?.windowMonths ?? 0} bulan)
            <InfoTooltip content={KPI_TOOLTIPS.attribution} />
          </span>
          <span className="font-semibold tabular-nums text-foreground" title="(W+S+T) / total loss: window, TERUKUR">
            W/S/T {fmtPct(attribution.explainedShare, false, 1)}
          </span>
          <ArrowRight className="h-3 w-3 text-muted-foreground/50" aria-hidden />
          <span className="tabular-nums text-muted-foreground" title="Bila 50% residual adalah waste tak tercatat: trueWaste = W + 0,5 × residual">
            sensitivitas residual: +{fmtIDR(scenarioP50.trueWaste - attribution.waste)} waste bila p=50%
          </span>
          {/* Epistemic guard: the p=50% figure is a HYPOTHESIS, never a
              measurement (spec W10 guard). */}
          <span
            title="Angka hasil asumsi p = 50% × residual dianggap waste tak tercatat, bukan pengukuran."
            className="inline-flex items-center rounded-full bg-amber-100/80 px-2 py-0.5 text-[11px] font-bold uppercase tracking-[0.12em] text-amber-700 dark:bg-amber-950/40 dark:text-amber-400"
          >
            HIPOTESIS
          </span>
        </div>
      )}
    </div>
  );
});
