// ============================================================
//  tests/queries/identitas-resto-summary.test.ts
//  --------------------------------------------------------
//  PURE derivation ringkasan daftar multi-outlet (summary.ts):
//    · level perhatian = ATURAN atas indikator existing (tanpa
//      skor komposit — penyebab terbaca dari indikatornya);
//    · pickHighlight (kalimat non-keterbatasan didahulukan);
//    · urutan anomali deterministik (tie-break kode);
//    · needsAttention (filter P1).
//  Fixture identitas minimal — hanya field yang dibaca summary.
// ============================================================

import { describe, expect, it } from 'vitest';
import {
  ATTENTION_LEVEL_RANK,
  compareByAttention,
  deriveBatchSummaries,
  deriveOutletSummary,
  needsAttention,
  pickHighlight,
  type OutletSummary,
} from '@/lib/queries/identitas-resto/summary';
import type { IdentitasRestoResult } from '@/lib/queries/identitas-resto/shared';

// ------------------------------------------------------------
// Fixture builder — hasil identitas minimal (field yang dibaca
// derivasi; field lain dikosongkan — derivasi tidak membacanya).
// ------------------------------------------------------------

interface FixtureTweaks {
  monthsWithData?: number;
  cukupData?: boolean;
  zFlags?: string[]; // flags metrics + topItems digabung
  habitKategori?: string[];
  habitItem?: string;
  totalDeviation?: number;
  code?: string;
  area?: string | null;
  sentences?: Array<{ text: string; kind: string }>;
  wstDominant?: 'W-DOMINANT' | 'S-DOMINANT' | 'T-DOMINANT' | null;
}

function makeResult(t: FixtureTweaks = {}): IdentitasRestoResult {
  const monthsWithData = t.monthsWithData ?? 6;
  const zFlags = t.zFlags ?? [];
  const kategori = t.habitKategori ?? [];
  return {
    outlet: { code: t.code ?? 'A1', name: 'Resto A', area: t.area ?? 'JKT' },
    window: {
      monthLabel: 'Juli 2026',
      weekLabel: 'WEEK 4',
      months: Array.from({ length: 12 }, (_, i) => `M${i + 1}`),
      monthsWithData,
      windowMonths: 12,
    },
    narrative: {
      sentences: (t.sentences ?? [
        { text: 'Kalimat utama.', kind: 'KEBIASAAN' },
        { text: 'Catatan keterbatasan.', kind: 'KETERBATASAN' },
      ]) as IdentitasRestoResult['narrative']['sentences'],
      periodCount: 12,
      monthsWithData,
      cukupData: t.cukupData ?? monthsWithData >= 2,
    },
    itemHabits: kategori.map((k, i) => ({
      item: t.habitItem ?? `Item ${i + 1}`,
      itemId: i + 1,
      satuan: 'pcs',
      frequency: 3,
      coverage: monthsWithData,
      avgDeviation: 2,
      totalDeviation: t.totalDeviation ?? 10,
      netDeviation: -10,
      arahDominan: 'DEFISIT',
      consistencyPct: 50,
      trend: 'STABIL',
      kategori: k as never,
      alasan: 'alasan',
    })),
    itemHabitsTotal: kategori.length,
    cleanItemsCount: 0,
    habitsLimit: 15,
    wstProfile: {
      monthsWithData,
      waste: {} as never,
      susut: {} as never,
      trial: {} as never,
      dominant: t.wstDominant !== undefined ? t.wstDominant : 'W-DOMINANT',
      explainedTotal: 0,
      trialVsNetwork: {} as never,
    },
    benchmark: { rows: [], scopeArea: 'JKT', weakNote: null },
    habitAnomaly: {
      metrics: zFlags.map((f) => ({
        label: 'M', unit: 'u', current: 1, mean: 0, stdDev: 1, z: 1, n: 5,
        flag: f as never, cukupData: true,
      })),
      topItems: [],
      minPeriods: 4,
      disclaimer: '',
    },
    timeline: { points: [], arahDominanBerubah: 0, itemTeratasBerulang: null, wasteTrend: 'STABIL', susutTrend: 'STABIL', trialTrend: 'STABIL' },
    meta: { generatedAt: '2026-12-10T00:00:00Z', limitations: [] },
  } as IdentitasRestoResult;
}

// ------------------------------------------------------------
// Level — aturan
// ------------------------------------------------------------

describe('deriveOutletSummary — level perhatian', () => {
  it('DATA_TERBATAS: bulan dengan data < 2', () => {
    const s = deriveOutletSummary(makeResult({ monthsWithData: 1, cukupData: false }));
    expect(s.level).toBe('DATA_TERBATAS');
    expect(s.monthsWithData).toBe(1);
    expect(s.windowMonths).toBe(12);
  });

  it('DATA_TERBATAS menang atas indikator lain (tidak bisa "perlu perhatian" tanpa cukup data)', () => {
    const s = deriveOutletSummary(makeResult({ monthsWithData: 1, cukupData: false, zFlags: ['HISTORICAL_HIGH'] }));
    expect(s.level).toBe('DATA_TERBATAS');
  });

  it('PERLU_PERHATIAN: ≥1 flag Z HISTORICAL_HIGH', () => {
    const s = deriveOutletSummary(makeResult({ zFlags: ['HISTORICAL_HIGH', 'NORMAL'] }));
    expect(s.level).toBe('PERLU_PERHATIAN');
    expect(s.zHighCount).toBe(1);
  });

  it('PERLU_PERHATIAN: item KONSISTEN (deviasi satu arah berulang) — tanpa flag Z', () => {
    const s = deriveOutletSummary(makeResult({ habitKategori: ['KONSISTEN', 'SEKALI'] }));
    expect(s.level).toBe('PERLU_PERHATIAN');
    expect(s.konsistenCount).toBe(1);
  });

  it('WASPADA: ≥1 flag Z HISTORICAL_WARNING saja', () => {
    const s = deriveOutletSummary(makeResult({ zFlags: ['HISTORICAL_WARNING'] }));
    expect(s.level).toBe('WASPADA');
  });

  it('WASPADA: item BERULANG (tanpa KONSISTEN, tanpa flag Z)', () => {
    const s = deriveOutletSummary(makeResult({ habitKategori: ['BERULANG'] }));
    expect(s.level).toBe('WASPADA');
    expect(s.berulangCount).toBe(1);
  });

  it('TIDAK_ADA_ANOMALI: cukup data + tidak ada indikator', () => {
    const s = deriveOutletSummary(makeResult({ habitKategori: ['SEKALI', 'FLUKTUATIF'], zFlags: ['NORMAL'] }));
    expect(s.level).toBe('TIDAK_ADA_ANOMALI');
  });

  it('flag INSUFFICIENT/HOMOGEN/TANPA_NILAI TIDAK menaikkan level', () => {
    const s = deriveOutletSummary(makeResult({ zFlags: ['INSUFFICIENT', 'HOMOGEN', 'TANPA_NILAI'] }));
    expect(s.level).toBe('TIDAK_ADA_ANOMALI');
    expect(s.zHighCount).toBe(0);
    expect(s.zWarnCount).toBe(0);
  });
});

// ------------------------------------------------------------
// Ringkasan turunan
// ------------------------------------------------------------

describe('deriveOutletSummary — field turunan', () => {
  it('highlight: kalimat non-KETERBATASAN didahulukan', () => {
    const s = deriveOutletSummary(makeResult({
      sentences: [
        { text: 'Batas data.', kind: 'KETERBATASAN' },
        { text: 'Item X menyimpang 5 dari 6 periode.', kind: 'KEBIASAAN' },
      ],
    }));
    expect(s.highlight).toBe('Item X menyimpang 5 dari 6 periode.');
  });

  it('highlight: fallback kalimat pertama bila semua keterbatasan', () => {
    const s = deriveOutletSummary(makeResult({
      sentences: [{ text: 'Hanya keterbatasan.', kind: 'KETERBATASAN' }],
    }));
    expect(s.highlight).toBe('Hanya keterbatasan.');
  });

  it('topHabit: baris pertama kebiasaan + chip field', () => {
    const s = deriveOutletSummary(makeResult({ habitKategori: ['KONSISTEN'], habitItem: 'Teh' }));
    expect(s.topHabit?.item).toBe('Teh');
    expect(s.topHabit?.kategori).toBe('KONSISTEN');
    expect(s.topHabit?.frequency).toBe(3);
  });

  it('topHabit null bila tidak ada kebiasaan', () => {
    const s = deriveOutletSummary(makeResult({ habitKategori: [] }));
    expect(s.topHabit).toBeNull();
  });

  it('totalDeviation = Σ |totalDeviation| baris kebiasaan (bukan |Σ|)', () => {
    const s = deriveOutletSummary(makeResult({ habitKategori: ['KONSISTEN', 'BERULANG'], totalDeviation: 10 }));
    expect(s.totalDeviation).toBe(20);
  });

  it('wstDominant terpropagasi (null → null)', () => {
    expect(deriveOutletSummary(makeResult({ wstDominant: 'S-DOMINANT' })).wstDominant).toBe('S-DOMINANT');
    expect(deriveOutletSummary(makeResult({ wstDominant: null })).wstDominant).toBeNull();
  });

  it('pickHighlight: daftar kosong → fallback aman', () => {
    expect(pickHighlight([])).toBe('Belum ada ringkasan.');
  });
});

// ------------------------------------------------------------
// Urutan anomali
// ------------------------------------------------------------

describe('compareByAttention — urutan anomali deterministik', () => {
  function s(code: string, over: Partial<OutletSummary> = {}): OutletSummary {
    return {
      code, name: null, area: 'JKT',
      level: 'TIDAK_ADA_ANOMALI',
      highlight: '', topHabit: null, wstDominant: null,
      monthsWithData: 6, windowMonths: 12,
      zHighCount: 0, zWarnCount: 0, konsistenCount: 0, berulangCount: 0,
      totalDeviation: 0,
      ...over,
    };
  }

  it('level lebih urgen lebih dulu (rank mapping konsisten)', () => {
    expect(ATTENTION_LEVEL_RANK.PERLU_PERHATIAN).toBeLessThan(ATTENTION_LEVEL_RANK.WASPADA);
    expect(ATTENTION_LEVEL_RANK.WASPADA).toBeLessThan(ATTENTION_LEVEL_RANK.TIDAK_ADA_ANOMALI);
    expect(ATTENTION_LEVEL_RANK.TIDAK_ADA_ANOMALI).toBeLessThan(ATTENTION_LEVEL_RANK.DATA_TERBATAS);
    const arr = [s('B', { level: 'WASPADA' }), s('A', { level: 'PERLU_PERHATIAN' })];
    expect([...arr].sort(compareByAttention).map((x) => x.code)).toEqual(['A', 'B']);
  });

  it('tie level → zHigh desc → zWarn desc', () => {
    const arr = [
      s('A', { zWarnCount: 2 }),
      s('B', { zHighCount: 1 }),
      s('C', { zHighCount: 2 }),
    ];
    expect([...arr].sort(compareByAttention).map((x) => x.code)).toEqual(['C', 'B', 'A']);
  });

  it('tie semua indikator → total deviasi desc → kode asc (stabil antar render)', () => {
    const arr = [s('B', { totalDeviation: 5 }), s('A', { totalDeviation: 5 }), s('C', { totalDeviation: 9 })];
    expect([...arr].sort(compareByAttention).map((x) => x.code)).toEqual(['C', 'A', 'B']);
  });

  it('deriveBatchSummaries: urut anomali dari payload batch', () => {
    const rs = [
      makeResult({ code: 'Z9', monthsWithData: 1, cukupData: false }),
      makeResult({ code: 'M5', zFlags: ['HISTORICAL_HIGH'] }),
      makeResult({ code: 'A1' }),
    ];
    expect(deriveBatchSummaries(rs).map((x) => x.code)).toEqual(['M5', 'A1', 'Z9']);
  });
});

// ------------------------------------------------------------
// Filter P1
// ------------------------------------------------------------

describe('needsAttention — filter "Perlu Perhatian"', () => {
  it('hanya PERLU_PERHATIAN + DATA_TERBATAS yang lolos', () => {
    expect(needsAttention(deriveOutletSummary(makeResult({ zFlags: ['HISTORICAL_HIGH'] })))).toBe(true);
    expect(needsAttention(deriveOutletSummary(makeResult({ monthsWithData: 1, cukupData: false })))).toBe(true);
    expect(needsAttention(deriveOutletSummary(makeResult({ zFlags: ['HISTORICAL_WARNING'] })))).toBe(false);
    expect(needsAttention(deriveOutletSummary(makeResult({ habitKategori: [] })))).toBe(false);
  });
});
