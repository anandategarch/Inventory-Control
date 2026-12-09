'use client';

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';
import { ThemeProvider } from 'next-themes';

export function QueryProvider({ children }: { children: ReactNode }) {
  const [client] = useState(() => new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: 30_000,
        retry: 1,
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
