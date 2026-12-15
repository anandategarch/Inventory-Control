'use client';

// ============================================================
//  IdentitasRestoTab — tab shell (RestoTab/PeerTab pattern)
//  --------------------------------------------------------
//  Tipis: konten berat (scope bar + daftar multi-outlet + detail
//  6 bagian A-F) di-lazy-load dari section utama (dynamic import
//  ssr:false — charts/recharts butuh window). Tidak menerima
//  `data` prop — self-fetch via useIdentitasRestoBatch (pattern
//  WasteTab/PeerTab; payload /api/analysis TIDAK memuat data
//  lintas-bulan per outlet). Endpoint tunggal /api/identitas-resto
//  tetap tersedia (kontrak server); hook klien tunggalnya
//  dihapus bersama UI single-outlet (dead-code audit —
//  useIdentitasRestoBatch menggantikan alur interaktifnya).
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
