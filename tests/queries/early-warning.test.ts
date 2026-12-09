// ============================================================
//  Tests: src/lib/queries/early-warning — pure compute layers
//  (computeMomentum / computeTwins)
//  --------------------------------------------------------
//  AUDIT-002 regression coverage for the two logic fixes:
//    EW4-1 (HIGH) — gap-week trajectory: a week the key itself did
//      not report is UNKNOWN, not cumulative-zero. Old code read
//      `?? 0` → negative pace on the missing week, ~2× inflated
//      pace after it, momentum flag false-negatived.
//    EW2-2 (MEDIUM) — alertCount must mirror the returned top-N
//      slice, and alerting pairs are pinned inside it (they used
//      to be able to fall outside while the header counted them).
//  Both functions are pure (no DB) — fixtures feed them directly.
// ============================================================
import { describe, it, expect } from 'vitest';
import { computeMomentum } from '@/lib/queries/early-warning/momentum';
import { computeTwins } from '@/lib/queries/early-warning/twins';
import type { PeerBandScan, PeerBandScanRow } from '@/lib/queries/outlets/peer-band-scan';
import type { OutletInfoMap } from '@/lib/queries/early-warning/shared';

// ------------------------------------------------------------
// Momentum fixtures
// ------------------------------------------------------------

type MRow = Parameters<typeof computeMomentum>[0][number];

function mRow(weekLabel: string, weekNo: number, absNominal: number, outletCode = 'OUT.A', itemName = 'ITEM X'): MRow {
  return { weekLabel, weekNo, itemName, satuan: 'KG', outletCode, absNominal };
}

describe('computeMomentum — gap-week trajectory (AUDIT-002-EW4-1)', () => {
  // Underlying truth: daily pace 100 → 200 → 300 → 400 Rb/day across
  // the four segments (cumulative snapshots: 700 / 2,100 / 4,200 / 5,800).
  const FULL = [
    mRow('WEEK 1', 1, 700),
    mRow('WEEK 2', 2, 2100),
    mRow('WEEK 3', 3, 4200),
    mRow('WEEK 4', 4, 5800),
  ];
  // Same outlet, but it did NOT report WEEK 2 (W2 missing for this key
  // while other keys in the month did — the axis still has 4 columns).
  const GAP = [mRow('WEEK 1', 1, 700), mRow('WEEK 3', 3, 4200), mRow('WEEK 4', 4, 5800)];
  // A second key (different outlet AND item) that DID file all four
  // weeks — this is what keeps W2 on the month's week axis, so the
  // gapped key must render a null-pace cell in that column. Flat pace
  // (50/day) so it never flags and never distracts from ITEM X.
  const FILLER = [
    mRow('WEEK 1', 1, 350, 'OUT.B', 'ITEM Y'),
    mRow('WEEK 2', 2, 700, 'OUT.B', 'ITEM Y'),
    mRow('WEEK 3', 3, 1050, 'OUT.B', 'ITEM Y'),
    mRow('WEEK 4', 4, 1250, 'OUT.B', 'ITEM Y'),
  ];
  const byName = (r: ReturnType<typeof computeMomentum>, name: string) =>
    r.items.find((i) => i.itemName === name);

  it('control: full weeks → strictly increasing paces, momentum flag on', () => {
    const r = computeMomentum([...FULL, ...FILLER]);
    expect(r.weekLabels).toEqual(['WEEK 1', 'WEEK 2', 'WEEK 3', 'WEEK 4']);
    const row = byName(r, 'ITEM X');
    if (!row) throw new Error('ITEM X should be in the flagged list');
    expect(row.weeks.map((w) => w.dailyPace)).toEqual([100, 200, 300, 400]);
    expect(row.momentumFlag).toBe(true);
    expect(row.cumLast).toBe(5800);
  });

  it('missing week renders as a null-pace point — never as cumulative-zero', () => {
    const r = computeMomentum([...GAP, ...FILLER]);
    expect(r.weekLabels).toHaveLength(4); // axis unchanged (4 columns — FILLER filed W2)
    const row = byName(r, 'ITEM X');
    if (!row) throw new Error('ITEM X should be in the flagged list');
    expect(row.weeks).toHaveLength(4); // alignment preserved
    expect(row.weeks[1].weekNo).toBe(2);
    expect(row.weeks[1].dailyPace).toBeNull();
    expect(row.weeks[1].cum).toBeNull();
    // W3 pace folds the W1→W3 span: (4200 − 700) / 14 days = 250.
    expect(row.weeks[2].dailyPace).toBe(250);
    // W4 = (5800 − 4200) / 4 days.
    expect(row.weeks[3].dailyPace).toBe(400);
  });

  it('the old false-negative is gone: gap-week key still flags momentum', () => {
    // OLD (bug) behavior was paces [100, −100, 600, 400] → flag FALSE.
    const r = computeMomentum([...GAP, ...FILLER]);
    const row = byName(r, 'ITEM X');
    if (!row) throw new Error('ITEM X should be in the flagged list');
    expect(row.momentumFlag).toBe(true);
    expect(row.paceChange).toBe(150); // 400 − 250 over present segments
    expect(row.cumLast).toBe(5800);
    expect(row.projectedTotal).toBe(5800); // W4 = day 25 → no remaining days
  });

  it('stray WEEK 5+ rows are excluded from the axis (column alignment)', () => {
    const r = computeMomentum([...GAP, mRow('WEEK 5', 5, 9999), ...FILLER]);
    expect(r.weekLabels).toEqual(['WEEK 1', 'WEEK 2', 'WEEK 3', 'WEEK 4']);
    const row = byName(r, 'ITEM X');
    if (!row) throw new Error('ITEM X should be in the flagged list');
    expect(row.weeks).toHaveLength(4);
    expect(row.cumLast).toBe(5800); // W5 row never enters the math
  });

  it('non-increasing paces do not flag (only flagged keys are returned)', () => {
    const FLAT = [mRow('WEEK 1', 1, 700), mRow('WEEK 2', 2, 1400), mRow('WEEK 3', 3, 2100), mRow('WEEK 4', 4, 2500)];
    const r = computeMomentum([...FLAT, ...FILLER]);
    expect(r.items.find((i) => i.itemName === 'ITEM X')).toBeUndefined(); // flat 100/day — not flagged
    expect(r.items.every((i) => i.momentumFlag)).toBe(true);
    expect(r.itemsEvaluated).toBe(2); // both keys evaluated; none of the flat ones flag
    expect(r.outletsEvaluated).toBe(2);
  });
});

// ------------------------------------------------------------
// Twins fixtures
// ------------------------------------------------------------

function scanRow(
  outletCode: string,
  monthKey: string,
  monthLabel: string,
  sales: number,
  nominalDeviasi: number,
): PeerBandScanRow {
  return {
    monthKey,
    monthLabel,
    outletCode,
    nominalDeviasi,
    totalLoss: Math.abs(nominalDeviasi),
    totalSurplus: 0,
    waste: 0,
    absQtyDeviasi: 0,
    absQtyBom: 0,
    sales,
  };
}

function outletInfoMap(codes: string[], area: string): OutletInfoMap {
  const m: OutletInfoMap = new Map();
  for (const c of codes) m.set(c, { code: c, name: c, area });
  return m;
}

describe('computeTwins — alert visibility vs top-N slice (AUDIT-002-EW2-2)', () => {
  // Two areas. AREA A ("JAWA TIMUR"): 30 chained outlets — every pair's
  // current gap is 10jt but SHRINKING (was 20jt) → big gaps, no alerts.
  // AREA B ("BALI"): 2 outlets with matching sales — the designated
  // ALERTING pair (gap 0jt → 6jt, widening AND ≥ Rp 5jt).
  // TWINS_TOP_N = 12: under the OLD pure currentGap-desc sort the 6jt
  // alerting pair ranked below all 29 ten-jt pairs → sliced OUT while
  // the header still counted 1 alert. The FIX pins alerts first.
  const M1 = '2026-10';
  const M2 = '2026-11';
  const rows: PeerBandScanRow[] = [];

  // Area A — 30 outlets, sales chained 1jt apart (twins = neighbors).
  const codesA = Array.from({ length: 30 }, (_, i) => `OUT.${String(i + 1).padStart(2, '0')}`);
  for (let i = 0; i < codesA.length; i++) {
    const sales = 100_000_000 + i * 1_000_000;
    const d1 = (i + 1) * 20_000_000; // gap vs prev = 20jt (M1)
    const d2 = (i + 1) * 10_000_000; // gap vs prev = 10jt (M2) — shrinking
    rows.push(scanRow(codesA[i], M1, 'Oktober 2026', sales, -d1));
    rows.push(scanRow(codesA[i], M2, 'November 2026', sales, -d2));
  }
  // Area B — the alerting pair.
  const codesB = ['OUT.ALERT', 'OUT.TWIN'];
  for (const [code, m1Dev, m2Dev] of [
    ['OUT.ALERT', -1_000_000, -7_000_000],
    ['OUT.TWIN', -1_000_000, -1_000_000],
  ] as const) {
    rows.push(scanRow(code, M1, 'Oktober 2026', 200_000_000, m1Dev));
    rows.push(scanRow(code, M2, 'November 2026', 200_000_000, m2Dev));
  }

  const scan: PeerBandScan = { rows };
  const codes = [...codesA, ...codesB];
  const scope = new Set(codes);
  const info = new Map<string, { code: string; name: string; area: string }>();
  for (const c of codesA) info.set(c, { code: c, name: c, area: 'JAWA TIMUR' });
  for (const c of codesB) info.set(c, { code: c, name: c, area: 'BALI' });

  it('alerting pair is pinned inside the returned slice and alertCount matches the slice', () => {
    const r = computeTwins(scan, scope, info as OutletInfoMap);
    expect(r.pairsEvaluated).toBe(32); // every outlet found a same-area twin
    expect(r.pairs).toHaveLength(12);
    // The alerting pair must be VISIBLE and pinned FIRST.
    expect(r.pairs[0].outletCode).toBe('OUT.ALERT');
    expect(r.pairs[0].twinCode).toBe('OUT.TWIN');
    expect(r.pairs[0].alert).toBe(true);
    expect(r.pairs[0].widening).toBe(true);
    expect(r.pairs[0].currentGap).toBe(6_000_000); // ≥ TWIN_ALERT_MIN_RP
    // Header count mirrors the slice exactly — the old code counted
    // over ALL pairs (alert could be invisible with count = 1).
    expect(r.alertCount).toBe(1);
    expect(r.alertCount).toBe(r.pairs.filter((p) => p.alert).length);
  });

  it('non-alerting remainder still sorts by currentGap desc after the alert', () => {
    const r = computeTwins(scan, scope, info as OutletInfoMap);
    const rest = r.pairs.slice(1);
    for (let i = 1; i < rest.length; i++) {
      expect(rest[i - 1].currentGap).toBeGreaterThanOrEqual(rest[i].currentGap);
    }
    expect(rest.every((p) => !p.alert)).toBe(true);
  });

  it('gap series only includes months where BOTH outlets reported', () => {
    const r = computeTwins(scan, scope, info as OutletInfoMap);
    const p = r.pairs[0];
    expect(p.series.map((s) => s.monthKey)).toEqual([M1, M2]);
    expect(p.prevGap).toBe(0);
    expect(p.widening).toBe(true);
  });

  it('solo outlet in its area gets no twin row (guard intact)', () => {
    const solo = ['OUT.SOLO'];
    const soloScan: PeerBandScan = {
      rows: [scanRow('OUT.SOLO', M1, 'Oktober 2026', 50_000_000, -1_000_000)],
    };
    const r = computeTwins(soloScan, new Set(solo), outletInfoMap(solo, 'BALI'));
    expect(r.pairs).toHaveLength(0);
    expect(r.pairsEvaluated).toBe(0);
    expect(r.alertCount).toBe(0);
  });
});
