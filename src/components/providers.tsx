'use client';

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';
import { ThemeProvider } from 'next-themes';
import { shouldRetryQuery, retryDelayMs } from '@/lib/query-retry';

export function QueryProvider({ children }: { children: ReactNode }) {
  const [client] = useState(() => new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: 30_000,
        // FIX (P1 RETRY): was blanket `retry: 1` — it retried EVERYTHING,
        // including 404 "no data" / 400 validation answers (deterministik —
        // retry hanya membakar kuota rate-limit) and (via the legacy
        // substring list) abort-shaped errors. Now: one retry ONLY for
        // recoverable classes — retryable flag produksi (P2024/P2028/
        // P2034/ECONNRESET dari errorResponse), 429/5xx, dev-mode timeout
        // substring. AbortError tidak pernah di-retry (pembatalan request ≠
        // kegagalan DB).
        retry: (failureCount, error) => shouldRetryQuery(failureCount, error, 1),
        // FIX (P1 RETRY): was the default linear delay (3s, 6s, …) tanpa
        // jitter — semua query yang gagal serentak (fan-out endpoint saat
        // ganti periode) bangun kembali SERENTAK → burst kedua ke pooler.
        // Sekarang exponential backoff 1s/2s + jitter ±20%, menghormati
        // Retry-After dari server bila dikirim.
        retryDelay: (attemptIndex, error) => retryDelayMs(attemptIndex, error, { baseMs: 1_000 }),
        refetchOnWindowFocus: false,
      },
    },
  }));
  return (
    <QueryClientProvider client={client}>
      {/* Anti-slop audit-001 #14: dark mode is now user-reachable. Default
          stays "light" (enterprise back-office default, deterministic — no
          system preference surprise on shared/kiosk machines); the toggle in
          DashboardHeader flips light/dark and persists the choice (R-21:
          build a working toggle when a theme is shipped). */}
      <ThemeProvider attribute="class" defaultTheme="light" enableSystem={false} themes={['light', 'dark']}>
        {children}
      </ThemeProvider>
    </QueryClientProvider>
  );
}
