'use client';

// PERF (AUDIT-FE): animations disabled — charts re-mount on tab re-entry
// (Radix unmounts inactive tabs).

// ============================================================
//  PriceScatterChart — harga implisit × kuantitas deviasi (log-log)
//  --------------------------------------------------------
//  Presentational scatter for the PriceImpactCard. Axes are
//  LOG10-TRANSFORMED by the caller (points carry x = log10 harga
//  implisit, y = log10 Σ|qtyDeviasi|) so the cross-item
//  elasticity slope is literally the visual trend line of this
//  chart; ticks are integer log positions formatted back to the
//  original magnitudes (Rp 1 / 10 / 100 / 1 rb …; 1 / 10 / 100 …).
//
//  Colors (kontrak warna §15): T3 MAHAL = amber (--chart-waste —
//  domain tekanan harga), T1/T2 = zinc neutral (--chart-residual).
//  NO red/emerald — the chart carries no verdict, only position.
// ============================================================
import { memo, useMemo } from 'react';
import {
  ScatterChart, Scatter, XAxis, YAxis, CartesianGrid, Tooltip as RTooltip,
  ResponsiveContainer, Cell,
} from 'recharts';
import { fmtIDR, fmtNum } from '@/lib/format';

export interface PriceScatterPoint {
  item: string;
  /** log10(harga implisit) — always finite (caller filters price > 0). */
  x: number;
  /** log10(Σ|qtyDeviasi|) — always finite (caller filters qtyDev > 0). */
  y: number;
  /** Raw harga implisit (Rp) — tooltip. */
  price: number;
  /** Raw Σ|qtyDeviasi| — tooltip. */
  qtyDev: number;
  tier: 1 | 2 | 3 | null;
}

/** Integer log-position ticks inside [logMin, logMax], ≤ maxCount
 *  values; fractional fallback when the span covers no integer
 *  (e.g. semua harga di satu dekade). */
export function logTicks(logMin: number, logMax: number, maxCount = 6): number[] {
  if (!Number.isFinite(logMin) || !Number.isFinite(logMax)) return [];
  if (logMax <= logMin) return [logMin];
  const lo = Math.ceil(logMin - 1e-9);
  const hi = Math.floor(logMax + 1e-9);
  if (hi >= lo) {
    const span = hi - lo;
    const step = Math.max(1, Math.ceil(span / Math.max(1, maxCount - 1)));
    const ticks: number[] = [];
    for (let v = lo; v <= hi; v += step) ticks.push(v);
    return ticks;
  }
  return [logMin, (logMin + logMax) / 2, logMax];
}

function fmtPriceTick(v: number): string {
  return fmtIDR(Math.pow(10, v));
}

function fmtQtyTick(v: number): string {
  return fmtNum(Math.pow(10, v));
}

export const PriceScatterChart = memo(function PriceScatterChart({
  points,
  height = 200,
}: {
  points: PriceScatterPoint[];
  height?: number;
}) {
  const finite = useMemo(
    () => points.filter((p) => Number.isFinite(p.x) && Number.isFinite(p.y)),
    [points],
  );
  const { xTicks, yTicks, domain } = useMemo(() => {
    const xs = finite.map((p) => p.x);
    const ys = finite.map((p) => p.y);
    const xMin = Math.min(...xs, 0);
    const xMax = Math.max(...xs, 1);
    const yMin = Math.min(...ys, 0);
    const yMax = Math.max(...ys, 1);
    return {
      xTicks: logTicks(xMin, xMax),
      yTicks: logTicks(yMin, yMax),
      domain: {
        x: [xMin - 0.6, xMax + 0.6] as [number, number],
        y: [yMin - 0.6, yMax + 0.6] as [number, number],
      },
    };
  }, [finite]);

  return (
    <div className="w-full" style={{ height }} aria-label="Sebaran harga implisit vs kuantitas deviasi (skala log)" role="img">
      <ResponsiveContainer width="100%" height="100%">
        <ScatterChart margin={{ top: 8, right: 12, bottom: 4, left: 0 }}>
          <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" className="opacity-60" />
          <XAxis
            type="number"
            dataKey="x"
            name="Harga implisit"
            domain={domain.x}
            ticks={xTicks}
            tickFormatter={fmtPriceTick}
            tick={{ fontSize: 10, fill: 'var(--muted-foreground)' }}
            stroke="var(--border)"
            tickLine={false}
            axisLine={false}
            label={{ value: 'Harga implisit (log)', position: 'insideBottom', offset: -2, fontSize: 10, fill: 'var(--muted-foreground)' }}
          />
          <YAxis
            type="number"
            dataKey="y"
            name="QTY deviasi"
            domain={domain.y}
            ticks={yTicks}
            tickFormatter={fmtQtyTick}
            tick={{ fontSize: 10, fill: 'var(--muted-foreground)' }}
            stroke="var(--border)"
            tickLine={false}
            axisLine={false}
            width={52}
          />
          <RTooltip
            cursor={{ strokeDasharray: '3 3' }}
            content={({ active, payload }) => {
              if (!active || !payload || payload.length === 0) return null;
              const p = payload[0].payload as PriceScatterPoint;
              return (
                <div className="rounded-lg border bg-popover p-2.5 text-[11px] shadow-lg max-w-[220px]">
                  <div className="font-semibold border-b pb-1 mb-1">{p.item}</div>
                  <div className="text-muted-foreground tabular-nums">Harga implisit: {fmtIDR(p.price)}</div>
                  <div className="text-muted-foreground tabular-nums">Σ|QTY Deviasi|: {fmtNum(p.qtyDev)}</div>
                  {p.tier === 3 && <div className="text-amber-700 dark:text-amber-400 mt-1">TIER 3 — sepertiga termahal</div>}
                </div>
              );
            }}
          />
          {/* PERF (AUDIT-FE): isAnimationActive={false} — entrance animation
              replays on every tab re-entry + period-change refetch. */}
          <Scatter data={finite} isAnimationActive={false}>
            {finite.map((entry, i) => (
              <Cell
                key={`cell-${i}`}
                fill={entry.tier === 3 ? 'var(--chart-waste)' : 'var(--chart-residual)'}
                stroke="var(--background)"
                strokeWidth={1}
                r={entry.tier === 3 ? 5 : 3.5}
              />
            ))}
          </Scatter>
        </ScatterChart>
      </ResponsiveContainer>
    </div>
  );
});
