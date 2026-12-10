'use client';

// ============================================================
//  WstProfileCard — Bagian C: "Profil Waste / Susut / Trial"
//  --------------------------------------------------------
//  TIGA sub-blok independen (spec C: waste, susut, trial tidak
//  dicampur): masing-masing menampilkan total (Rp), frekuensi
//  (bulan COVERED dengan nominal > 0 — NULL ≠ nol), kontributor
//  terbesar (item + qty satuan), tren (atas bulan covered),
//  vs bulan covered sebelumnya, dan sebaran per-periode (bar =
//  nominal relatif max bulan — visual proporsional, bukan
//  dekoratif). Bulan data-tapi-tidak-covered ditampilkan
//  "tidak tercatat" — bukan 0 palsu (COVERAGE-SPLIT). Trial
//  diberi blok "vs jaringan" (median; populasi POPLIT-SPLIT:
//  saham = peer dengan explained > 0; trial/sales = peer dengan
//  sales > 0 DAN data trial — dua populasi tidak pernah dicampur,
//  dan outlet fokus tidak pernah jadi pembanding dirinya).
//
//  Unit: nominal Rp (satuan item tidak dijumlah lintas item —
//  qty hanya per item kontributor).
// ============================================================

import { memo, useMemo } from 'react';
import { FlaskConical, PackageX, Recycle } from 'lucide-react';
import { fmtIDR, fmtNum } from '@/lib/format';
import { BENCHMARK_MIN_COMPARABLE } from '@/lib/queries/identitas-resto/shared';
import type { WstKey, WstMetricProfile, WstProfile } from '@/lib/queries/identitas-resto/shared';
import { SectionShell, MiniBar, ScrollableHint, SubBlockHead, TrendTagView, pct1, wstDominantLabel, wstMeta } from './parts';

const ICONS: Record<WstKey, { icon: React.ReactNode; cls: string }> = {
  waste: { icon: <Recycle className="h-3.5 w-3.5" />, cls: 'bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-400' },
  susut: { icon: <PackageX className="h-3.5 w-3.5" />, cls: 'bg-orange-50 dark:bg-orange-950/40 text-orange-700 dark:text-orange-400' },
  trial: { icon: <FlaskConical className="h-3.5 w-3.5" />, cls: 'bg-teal-50 dark:bg-teal-950/40 text-teal-700 dark:text-teal-400' },
};

function MetricBlock({ m }: { m: WstMetricProfile }) {
  const meta = wstMeta(m.key);
  const maxNom = useMemo(() => Math.max(...m.perPeriod.map((p) => p.nominal ?? 0), 0), [m.perPeriod]);
  return (
    <div className="min-w-0">
      <SubBlockHead
        label={m.label}
        right={
          <>
            Σ {fmtIDR(m.totalNominal)} · {m.frequency}/{m.monthsCovered} bulan tercatat
            {m.monthsCovered !== m.monthsWithData && m.monthsWithData > 0 && (
              <span
                className="text-muted-foreground/70"
                title={`${m.monthsWithData - m.monthsCovered} bulan berdata tapi kolom ${m.label.toLowerCase()} kosong (NULL ≠ nol — tidak dihitung frekuensi/tren)`}
              >
                {' '}({m.monthsCovered}/{m.monthsWithData} terbukti)
              </span>
            )}
            {m.shareOfExplainedPct != null && <> · {pct1(m.shareOfExplainedPct)} dari explained</>}
          </>
        }
      />
      {m.monthsWithData === 0 ? (
        <p className="px-3 py-3 text-xs text-muted-foreground">
          Belum ada data pada jendela ini — frekuensi dan tren belum bisa dihitung.
        </p>
      ) : m.monthsCovered === 0 ? (
        <p className="px-3 py-3 text-xs text-muted-foreground">
          Ada {m.monthsWithData} bulan dengan data inventori, tetapi kolom {m.label.toLowerCase()} kosong semua —
          nilai belum terbukti (NULL ≠ nol), frekuensi/tren tidak dihitung.
        </p>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-1.5 px-3 py-2.5">
          {/* Kontributor terbesar — DESKTOP-UIUX: tidak truncate senyap;
              nama item panjang wrap 2 baris + tooltip detail penuh. */}
          <div className="sm:col-span-2 min-w-0">
            <p className="text-[10px] uppercase tracking-wider text-muted-foreground">Kontributor terbesar</p>
            {m.topContributor ? (
              <p
                className="text-xs tabular-nums min-w-0 line-clamp-2 [overflow-wrap:anywhere]"
                title={`${m.topContributor.item} — ${fmtIDR(m.topContributor.nominal)}${m.topContributor.qty > 0 && m.topContributor.satuan ? ` (${fmtNum(m.topContributor.qty, m.topContributor.satuan ?? '', false)})` : ''}`}
              >
                <span className="font-medium">{m.topContributor.item}</span>
                {' — '}
                {fmtIDR(m.topContributor.nominal)}
                {m.topContributor.qty > 0 && m.topContributor.satuan && (
                  <span className="text-muted-foreground">
                    {' '}({fmtNum(m.topContributor.qty, m.topContributor.satuan ?? '', false)})
                  </span>
                )}
              </p>
            ) : (
              <p className="text-xs text-muted-foreground">Tidak ada transaksi {m.label.toLowerCase()} tercatat.</p>
            )}
          </div>
          {/* Tren + vs bulan sebelumnya */}
          <div className="min-w-0">
            <p className="text-[10px] uppercase tracking-wider text-muted-foreground">Tren jendela</p>
            <div className="flex items-center gap-2">
              <TrendTagView trend={m.trend} />
              {m.vsPrevPct != null && (
                <span
                  className={`text-[11px] tabular-nums ${m.vsPrevPct > 0 ? 'text-red-600 dark:text-red-400' : m.vsPrevPct < 0 ? 'text-emerald-700 dark:text-emerald-400' : 'text-muted-foreground'}`}
                  title="Bulan covered terakhir vs bulan covered sebelumnya"
                >
                  {/* DEEP-AUDIT-R2 (P2): `.replace('%','%')` no-op dihapus;
                      singkatan "sblm" diluruskan — label metrik tidak
                      boleh lebih kripto dari datanya. */}
                  {m.vsPrevPct > 0 ? '+' : ''}
                  {pct1(m.vsPrevPct)} vs bulan sebelumnya
                </span>
              )}
            </div>
          </div>
          {/* Saham komposisi */}
          <div className="min-w-0">
            <p className="text-[10px] uppercase tracking-wider text-muted-foreground">Saham explained loss</p>
            <p className={`text-xs tabular-nums font-semibold ${meta.chip}`}>
              {m.shareOfExplainedPct == null ? '– (explained = 0)' : pct1(m.shareOfExplainedPct)}
            </p>
          </div>
          {/* Sebaran per periode — DESKTOP-UIUX: SEMUA bulan dirender;
              dulu max-h-28 overflow-y-auto = scroll BERSARANG di dalam
              scroll kartu (dua roda gigi bersaing, sulit dikendalikan,
              trackpad mudah nyangkut). 12 baris × ~20px muat wajar. */}
          <div className="sm:col-span-2 min-w-0">
            <p className="text-[10px] uppercase tracking-wider text-muted-foreground mb-1">
              Sebaran per bulan (bar = nominal bulan itu; “–” = kolom kosong, ≠ nol)
            </p>
            <div className="grid grid-cols-1 gap-1">
              {m.perPeriod.map((p) => (
                <div key={p.monthLabel} className="flex items-center gap-2 min-w-0">
                  <span className="w-20 shrink-0 text-[10px] text-muted-foreground whitespace-nowrap" title={p.monthLabel}>
                    {p.monthLabel}
                  </span>
                  <span className="flex-1 min-w-0">
                    <MiniBar value={p.covered ? (p.nominal ?? 0) : 0} max={maxNom} cls={p.covered ? meta.bar : 'bg-muted-foreground/20'} />
                  </span>
                  <span
                    className={`w-[4.5rem] shrink-0 text-right text-[10px] tabular-nums ${p.covered ? 'text-muted-foreground' : 'text-muted-foreground/50 italic'}`}
                    title={p.covered ? undefined : 'Bulan ini tidak punya nilai tercatat untuk metrik ini (NULL ≠ nol)'}
                  >
                    {p.covered ? fmtIDR(p.nominal) : '–'}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export const WstProfileCard = memo(function WstProfileCard({ profile }: { profile: WstProfile }) {
  const dominantLabel = wstDominantLabel(profile.dominant);
  const tv = profile.trialVsNetwork;
  return (
    <SectionShell
      icon={<Recycle className="h-3.5 w-3.5" />}
      iconCls={ICONS.waste.cls}
      title="Profil Waste / Susut / Trial"
      info={{
        formula: 'Σ|nominal| per metrik atas bulan COVERED saja (satuan tersimpan negatif → ABS, idiom network/query.ts)',
        description:
          'UNTUK APA: Tiga "keran explained loss" dianalisis TERPISAH — resto bisa waste-driven (prep), susut-driven (penyimpanan/cold-chain), atau trial-driven (R&D vs keran pembuangan).\nCARA BACA: Frekuensi = bulan COVERED dengan nominal > 0 — bulan dengan kolom kosong (NULL ≠ nol) tidak dihitung. Trial vs jaringan memakai MEDIAN (tahan outlier) atas resto PEMBANDING (≠ outlet ini); populasi saham trial ≠ populasi trial/sales.\nACTION: Trial DI ATAS jaringan → audit pemakaian akun trial (apakah masih R&D).',
      }}
      sub={
        dominantLabel ? (
          <>
            Dominan <span className="font-semibold">{dominantLabel}</span> dari {fmtIDR(profile.explainedTotal)} explained
          </>
        ) : (
          <>Tidak ada explained loss (waste+susut+trial = 0) — {profile.monthsWithData} bulan dengan data</>
        )
      }
    >
      {/* DESKTOP-UIUX: ScrollArea h-auto max-h-* lama MENGKLIP konten
          tanpa scrollbar berfungsi (radix#1546) — diganti idiom div
          overflow-auto rumah tangga (ScrollableHint). */}
      <ScrollableHint scrollCls="max-h-[520px]">
        <div className="divide-y divide-border/60">
          <MetricBlock m={profile.waste} />
          <MetricBlock m={profile.susut} />
          <MetricBlock m={profile.trial} />
          {/* Trial vs jaringan */}
          <div className="min-w-0">
            <SubBlockHead
              label="Trial vs Jaringan"
              right={
                <>
                  {tv.comparableOutlets} resto pembanding dengan data W/S/T
                  <span
                    className="text-muted-foreground/70"
                    title="Populasi median saham trial: outlet PEMBANDING (≠ outlet ini) dengan waste+susut+trial > 0"
                  >
                    {' '}(saham)
                  </span>
                  <span
                    className="text-muted-foreground/70"
                    title={`Populasi median trial/sales: outlet PEMBANDING dengan sales > 0 DAN data trial tercatat — ${tv.salesComparable} resto (NULL ≠ nol: outlet tanpa data trial tidak ikut)`}
                  >
                    {' '}· {tv.salesComparable} trial/sales
                  </span>
                </>
              }
            />
            <div className="px-3 py-2.5 space-y-1.5">
              <div className="grid grid-cols-2 gap-x-4 gap-y-1.5">
                <div>
                  <p className="text-[10px] uppercase tracking-wider text-muted-foreground">Saham trial outlet</p>
                  <p className="text-xs tabular-nums font-semibold">
                    {tv.outletTrialSharePct == null ? '–' : pct1(tv.outletTrialSharePct)}
                  </p>
                </div>
                <div>
                  <p className="text-[10px] uppercase tracking-wider text-muted-foreground">Median jaringan</p>
                  <p className="text-xs tabular-nums font-semibold">
                    {tv.networkMedianTrialSharePct == null ? '–' : pct1(tv.networkMedianTrialSharePct)}
                  </p>
                </div>
                {tv.outletTrialToSalesPct != null && (
                  <>
                    <div>
                      <p className="text-[10px] uppercase tracking-wider text-muted-foreground">
                        Trial/Sales outlet
                        <span className="font-normal normal-case" title="Syarat: outlet punya data trial terbukti DAN sales > 0">
                          {' '}(n terbukti)
                        </span>
                      </p>
                      <p className="text-xs tabular-nums">{pct1(tv.outletTrialToSalesPct)}</p>
                    </div>
                    <div>
                      <p className="text-[10px] uppercase tracking-wider text-muted-foreground">
                        Median Trial/Sales jaringan
                        <span className="font-normal normal-case" title="Populasi: pembanding dengan sales > 0 DAN data trial (POPLIT-SPLIT)">
                          {' '}(n={tv.salesComparable})
                        </span>
                      </p>
                      <p className="text-xs tabular-nums">
                        {tv.networkMedianTrialToSalesPct == null ? '–' : pct1(tv.networkMedianTrialToSalesPct)}
                      </p>
                    </div>
                  </>
                )}
              </div>
              <p
                className={`text-xs font-medium ${
                  tv.verdict === 'DI_ATAS_JARINGAN'
                    ? 'text-red-600 dark:text-red-400'
                    : tv.verdict === 'DI_BAWAH_JARINGAN'
                      ? 'text-emerald-700 dark:text-emerald-400'
                      : 'text-muted-foreground'
                }`}
              >
                {tv.verdict === 'DI_ATAS_JARINGAN' && 'Posisi trial DI ATAS level jaringan — indikasi (bukti bukan) keran pembuangan; audit pemakaian akun trial.'}
                {tv.verdict === 'SESUAI_JARINGAN' && 'Posisi trial sesuai level jaringan — pemakaian trial wajar relatif populasi.'}
                {tv.verdict === 'DI_BAWAH_JARINGAN' && 'Posisi trial di bawah level jaringan — tidak ada indikasi pemakaian berlebih.'}
                {tv.verdict === 'TIDAK_TERBANDING' &&
                  (profile.trial.monthsCovered === 0
                    ? `Outlet belum punya data trial terbukti pada jendela ini (kolom kosong ≠ nol) — posisi vs jaringan belum bisa dinilai.`
                    : tv.comparableOutlets > 0
                      ? `Saham trial outlet 0% atau populasi pembanding < ${BENCHMARK_MIN_COMPARABLE} — belum bisa dibandingkan.`
                      : `Tidak ada resto pembanding dengan data W/S/T pada scope filter ini.`)}
                {tv.weak && ` Kesimpulan LEMAH: pembanding < ${BENCHMARK_MIN_COMPARABLE} resto.`}
              </p>
            </div>
          </div>
        </div>
      </ScrollableHint>
    </SectionShell>
  );
});
