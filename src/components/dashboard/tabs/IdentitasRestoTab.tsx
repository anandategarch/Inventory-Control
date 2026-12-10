'use client';

// ============================================================
//  IdentitasRestoTab — tab shell (RestoTab/PeerTab pattern)
//  --------------------------------------------------------
//  Tipis: konten berat (6 kartu) di-lazy-load dari section utama
//  (dynamic import ssr:false — charts/recharts butuh window).
//  Tidak menerima `data` prop — self-fetch via useIdentitasResto
//  (pattern WasteTab/PeerTab; payload /api/analysis TIDAK memuat
//  data lintas-bulan per outlet).
// ============================================================

import { memo } from 'react';
import dynamic from 'next/dynamic';
import { LoadingChart } from '@/components/dashboard/shared';

const IdentitasRestoSection = dynamic(
  () => import('@/components/dashboard/identitas-resto').then((m) => m.IdentitasRestoSection),
  { ssr: false, loading: () => <LoadingChart /> },
);

export const IdentitasRestoTab = memo(function IdentitasRestoTab() {
  return <IdentitasRestoSection />;
});
