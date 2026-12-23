// ============================================================
//  settings-query-keys.test.ts — BUGHUNT-R10 / TEMUAN-C1
//  --------------------------------------------------------
//  Regression contract for the settings query-key split:
//    1. DISTINCT — SettingsDialog (shape A: raw /api/settings
//       response) and QuickSettings (shape B: { values, defaults })
//       must NEVER share one cache entry again. The old collision
//       made the dialog render its error branch for a full 30s
//       (global staleTime) whenever a QuickSettings popover had
//       fetched last (and vice-versa poisoned refetches).
//    2. INVALIDATION COVERAGE — both components' save/reset paths
//       call invalidateQueries({ queryKey: ['settings'] }); TanStack
//       v5 partial matching makes ['settings'] also match
//       ['settings','map'] (prefix). This test pins that contract so
//       a future rename can't silently strand one of the queries.
// ============================================================
import { describe, it, expect } from 'vitest';
import {
  SETTINGS_DIALOG_QUERY_KEY,
  SETTINGS_MAP_QUERY_KEY,
} from '@/lib/settings-query-keys';

describe('BUGHUNT-R10 TEMUAN-C1 — settings query-key split', () => {
  it('the two keys are DISTINCT (no shared cache entry between the two shapes)', () => {
    expect(JSON.stringify(SETTINGS_MAP_QUERY_KEY)).not.toBe(
      JSON.stringify(SETTINGS_DIALOG_QUERY_KEY),
    );
    expect(SETTINGS_DIALOG_QUERY_KEY).toEqual(['settings']);
    expect(SETTINGS_MAP_QUERY_KEY).toEqual(['settings', 'map']);
  });

  it("['settings'] invalidateQueries prefix still matches BOTH keys (invalidation coverage)", () => {
    // TanStack Query v5 queryKey partial matching: a query matches when the
    // filter key is a prefix of the query key. ['settings'] must therefore
    // match ['settings'] AND ['settings','map'] — the contract both save
    // paths rely on (SettingsDialog + QuickSettings invalidate ['settings']).
    const invalidationKey = ['settings'];

    const prefixMatch = (queryKey: readonly unknown[]): boolean =>
      Array.isArray(queryKey) &&
      invalidationKey.every((part, i) => queryKey[i] === part);

    expect(prefixMatch(SETTINGS_DIALOG_QUERY_KEY)).toBe(true);
    expect(prefixMatch(SETTINGS_MAP_QUERY_KEY)).toBe(true);
  });

  it('the map key carries the dialog key as its strict prefix (stable, documented shape)', () => {
    expect(SETTINGS_MAP_QUERY_KEY.slice(0, SETTINGS_DIALOG_QUERY_KEY.length)).toEqual(
      SETTINGS_DIALOG_QUERY_KEY,
    );
    expect(SETTINGS_MAP_QUERY_KEY.length).toBeGreaterThan(SETTINGS_DIALOG_QUERY_KEY.length);
  });
});
