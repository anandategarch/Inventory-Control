// ============================================================
//  Identitas Resto Multi-Outlet — PURE summary derivation
//  --------------------------------------------------------
//  Ringkasan per-outlet untuk daftar (batch list view): badge
//  perhatian, kalimat karakteristik, item kebiasaan teratas,
//  dominan W/S/T, keandalan data, dan urutan anomali.
//
//  PURE module (zero runtime imports — client-safe + unit-testable,
//  idem shared.ts): komponen klien boleh value-import modul ini
//  TANPA menyeret rantai server (BUNDLE-SAFE PRICE-1).
//
//  Keputusan desain (spec multi-outlet §6): TIDAK ada satu skor
//  komposit "kesehatan" yang mencampur deviasi/W/S/T/Z — indikator
//  masing-masing tetap terlihat supaya PENYEBABNYA terbaca. Level
//  perhatian = klasifikasi ATURAN atas indikator yang sudah ada
//  (tidak ada ambang baru):
//
//    DATA_TERBATAS      — bulan dengan data < HABIT_MIN_COVERAGE (2)
//                         ATAU !narrative.cukupData → "belum cukup
//                         periode untuk menyimpulkan kebiasaan".
//    PERLU_PERHATIAN    — ≥1 flag Z HISTORICAL_HIGH, ATAU ≥1 item
//                         KONSISTEN (deviasi satu arah berulang).
//    WASPADA            — ≥1 flag Z HISTORICAL_WARNING, ATAU ≥1
//                         item BERULANG.
//    TIDAK_ADA_ANOMALI  — selainnya (dengan cukup data).
//  Urutan anomali (sort default): level → zHigh → zWarn → item
//  KONSISTEN → item BERULANG → total deviasi → kode (stabil).
// ============================================================

import { HABIT_MIN_COVERAGE } from './shared';
import type {
  HabitKategori,
  IdentitasRestoResult,
  NarrativeSentence,
  WstDominant,
} from './shared';

export type AttentionLevel = 'PERLU_PERHATIAN' | 'WASPADA' | 'TIDAK_ADA_ANOMALI' | 'DATA_TERBATAS';

/** Urutan level untuk ranking (semakin kecil semakin urgen). */
export const ATTENTION_LEVEL_RANK: Record<AttentionLevel, number> = {
  PERLU_PERHATIAN: 0,
  WASPADA: 1,
  TIDAK_ADA_ANOMALI: 2,
  DATA_TERBATAS: 3,
};

export interface HabitSummaryChip {
  item: string;
  kategori: HabitKategori;
  frequency: number;
  coverage: number;
}

export interface OutletSummary {
  code: string;
  name: string | null;
  area: string | null;
  level: AttentionLevel;
  /** Kalimat karakteristik utama — kalimat naratif PERTAMA non-
   *  keterbatasan (KEBIASAAN/WST/BENCHMARK/ANOMALI); fallback kalimat
   *  pertama apa pun (daftar selalu punya ≥ 1 kalimat). */
  highlight: string;
  /** Baris kebiasaan teratas (freq → total — urutan payload). */
  topHabit: HabitSummaryChip | null;
  wstDominant: WstDominant;
  /** Bulan dengan data ÷ bulan jendela (per outlet — bukan batch). */
  monthsWithData: number;
  windowMonths: number;
  /** Indikator penyusun level + ranking (transparan — bukan skor
   *  komposit; penyebab terbaca dari angka-angka ini). */
  zHighCount: number;
  zWarnCount: number;
  konsistenCount: number;
  berulangCount: number;
  totalDeviation: number;
}

function countFlag(
  flags: Array<{ flag: string }>,
  target: 'HISTORICAL_HIGH' | 'HISTORICAL_WARNING',
): number {
  return flags.reduce((n, f) => (f.flag === target ? n + 1 : n), 0);
}

/** Kalimat karakteristik utama (KEBIASAAN/WST/BENCHMARK/ANOMALI
 *  didahulukan; KETERBATASAN hanya fallback). */
export function pickHighlight(sentences: NarrativeSentence[]): string {
  const main = sentences.find((s) => s.kind !== 'KETERBATASAN');
  return (main ?? sentences[0])?.text ?? 'Belum ada ringkasan.';
}

/**
 * Derivasi ringkasan SATU outlet dari payload identitas lengkap.
 * Pure — input apa adanya dari /api/identitas-resto/batch.
 */
export function deriveOutletSummary(r: IdentitasRestoResult): OutletSummary {
  const zFlags = [
    ...r.habitAnomaly.metrics.map((m) => ({ flag: m.flag })),
    ...r.habitAnomaly.topItems.map((m) => ({ flag: m.flag })),
  ];
  const zHighCount = countFlag(zFlags, 'HISTORICAL_HIGH');
  const zWarnCount = countFlag(zFlags, 'HISTORICAL_WARNING');
  const konsistenCount = r.itemHabits.filter((h) => h.kategori === 'KONSISTEN').length;
  const berulangCount = r.itemHabits.filter((h) => h.kategori === 'BERULANG').length;
  // Total deviasi = Σ top-15 baris kebiasaan (bounded — tidak
  // menarik itemHabitsTotal; angka urutan sudah deterministik).
  const totalDeviation = r.itemHabits.reduce((s, h) => s + Math.abs(h.totalDeviation), 0);

  // cukupData = monthsWithData ≥ HABIT_MIN_COVERAGE (buildNarrative —
  // aturan yang sama, dipakai ulang; cek ganda di bawah hanya
  // menjaga kontrak bila payload datang dari sumber lain).
  const cukupData = r.narrative.cukupData || r.window.monthsWithData >= HABIT_MIN_COVERAGE;

  let level: AttentionLevel;
  if (!cukupData) {
    level = 'DATA_TERBATAS';
  } else if (zHighCount >= 1 || konsistenCount >= 1) {
    level = 'PERLU_PERHATIAN';
  } else if (zWarnCount >= 1 || berulangCount >= 1) {
    level = 'WASPADA';
  } else {
    level = 'TIDAK_ADA_ANOMALI';
  }

  const top = r.itemHabits[0] ?? null;

  return {
    code: r.outlet.code,
    name: r.outlet.name,
    area: r.outlet.area,
    level,
    highlight: pickHighlight(r.narrative.sentences),
    topHabit: top
      ? { item: top.item, kategori: top.kategori, frequency: top.frequency, coverage: top.coverage }
      : null,
    wstDominant: r.wstProfile.dominant,
    monthsWithData: r.window.monthsWithData,
    windowMonths: r.window.months.length,
    zHighCount,
    zWarnCount,
    konsistenCount,
    berulangCount,
    totalDeviation,
  };
}

/**
 * Urutan anomali (default daftar): level → zHigh → zWarn → item
 * KONSISTEN → item BERULANG → total deviasi → kode. Deterministik
 * (tie-break kode) — tidak pernah "acak antar render".
 */
export function compareByAttention(a: OutletSummary, b: OutletSummary): number {
  return (
    ATTENTION_LEVEL_RANK[a.level] - ATTENTION_LEVEL_RANK[b.level] ||
    b.zHighCount - a.zHighCount ||
    b.zWarnCount - a.zWarnCount ||
    b.konsistenCount - a.konsistenCount ||
    b.berulangCount - a.berulangCount ||
    b.totalDeviation - a.totalDeviation ||
    a.code.localeCompare(b.code)
  );
}

/** Derivasi seluruh batch (urut anomali). */
export function deriveBatchSummaries(results: IdentitasRestoResult[]): OutletSummary[] {
  return results.map(deriveOutletSummary).sort(compareByAttention);
}

/** Predikat "perlu perhatian" (filter P1) — level urgen saja. */
export function needsAttention(s: OutletSummary): boolean {
  return s.level === 'PERLU_PERHATIAN' || s.level === 'DATA_TERBATAS';
}
