'use client';

// ============================================================
//  NarrativeCard — Bagian A: "Ringkasan Karakteristik"
//  --------------------------------------------------------
//  Naratif rule-based dari server (TANPA LLM — template kalimat
//  murni fungsi dari angka terverifikasi). Render = daftar kalimat
//  dengan chip jenis (KEBIASAAN/WST/BENCHMARK/ANOMALI/KETERBATASAN);
//  kalimat keterbatasan diberi bobot visual lebih tinggi supaya
//  "data tidak cukup" TIDAK PERNAH terlewat (spec A).
// ============================================================

import { memo } from 'react';
import { FileText } from 'lucide-react';
import type { NarrativeSection } from '@/lib/queries/identitas-resto/shared';
import { SectionShell, ScrollableHint } from './parts';

const KIND_META: Record<NarrativeSection['sentences'][number]['kind'], { label: string; chip: string }> = {
  KEBIASAAN: { label: 'Kebiasaan', chip: 'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-900' },
  WST: { label: 'W/S/T', chip: 'bg-orange-50 text-orange-800 border-orange-200 dark:bg-orange-950/40 dark:text-orange-300 dark:border-orange-900' },
  BENCHMARK: { label: 'Benchmark', chip: 'bg-teal-50 text-teal-800 border-teal-200 dark:bg-teal-950/40 dark:text-teal-300 dark:border-teal-900' },
  ANOMALI: { label: 'Anomali', chip: 'bg-red-50 text-red-800 border-red-200 dark:bg-red-950/40 dark:text-red-300 dark:border-red-900' },
  KETERBATASAN: { label: 'Keterbatasan', chip: 'bg-zinc-100 text-zinc-700 border-zinc-300 dark:bg-zinc-900/50 dark:text-zinc-300 dark:border-zinc-700' },
};

export const NarrativeCard = memo(function NarrativeCard({
  narrative,
  outletLabel,
}: {
  narrative: NarrativeSection;
  outletLabel: string;
}) {
  return (
    <SectionShell
      icon={<FileText className="h-3.5 w-3.5" />}
      iconCls="bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-400"
      title="Ringkasan Karakteristik"
      info={{
        formula: 'Narasi = fungsi aturan dari angka bagian B–F (tanpa AI/LLM)',
        description:
          'UNTUK APA: Ringkasan satu-tatap "resto ini seperti apa" — dibangun dari angka yang sama dengan kartu di bawah, bukan opini.\nCARA BACA: Kalimat ber-label KETERBATASAN wajib dibaca dulu — kalau data kurang, karakteristik di bawahnya belum final.\nCONTOH: "Air mineral menyimpang pada 5 dari 6 periode dengan data — rata-rata 10 botol per periode deviasi (arah defisit)."',
      }}
      sub={
        <>
          <span className="font-medium text-foreground">{outletLabel}</span>
          {' · '}
          {narrative.monthsWithData}/{narrative.periodCount} bulan dengan data
          {!narrative.cukupData && (
            <span className="ml-2 rounded-md border border-zinc-300 bg-zinc-50 px-1.5 py-0.5 text-[10px] font-semibold text-zinc-600 dark:border-zinc-700 dark:bg-zinc-900/40 dark:text-zinc-400">
              DATA BELUM CUKUP
            </span>
          )}
        </>
      }
    >
      {/* DESKTOP-UIUX: ScrollArea h-auto max-h-72 lama mengklip kalimat
          bawah tanpa scrollbar berfungsi (radix#1546) — idiom div
          overflow-auto rumah tangga. */}
      <ScrollableHint scrollCls="max-h-72">
        <ul className="divide-y divide-border/60">
          {narrative.sentences.length === 0 ? (
            <li className="px-4 py-6 text-xs text-muted-foreground">
              Belum ada karakteristik yang bisa dirangkum — pilih outlet dengan data.
            </li>
          ) : (
            narrative.sentences.map((s, i) => {
              const meta = KIND_META[s.kind];
              const isLimit = s.kind === 'KETERBATASAN';
              return (
                <li key={i} className={`flex items-start gap-2.5 px-4 py-2.5 ${isLimit ? 'bg-muted/30' : ''}`}>
                  <span
                    className={`mt-0.5 inline-flex shrink-0 items-center rounded-md border px-1.5 py-0.5 text-[10px] font-semibold ${meta.chip}`}
                  >
                    {meta.label}
                  </span>
                  <p className={`text-xs leading-relaxed min-w-0 ${isLimit ? 'text-muted-foreground' : 'text-foreground/90'}`}>
                    {s.text}
                  </p>
                </li>
              );
            })
          )}
        </ul>
      </ScrollableHint>
    </SectionShell>
  );
});
