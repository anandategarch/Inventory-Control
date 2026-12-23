// ============================================================
//  export-presets.test.ts — SAVED-EXPORT-1 ("saved tampilan")
//  --------------------------------------------------------
//  Covers the pure core (parse/create/upsert/remove) + the guarded
//  localStorage adapters of the export-preset shelf:
//    • every stored row re-validates against the SAME section-token
//      gate + comparator caps the export URL/picker enforce;
//    • mode normalization (versus = single comparator pick, comparator
//      lists empty; standar keeps its section-13 picks, versus null);
//    • overwrite-by-name upsert + the MAX_EXPORT_PRESETS refusal;
//    • corrupt / tampered / over-cap storage degrades to a clean list.
//  localStorage is stubbed per-test (vitest node env has none).
// ============================================================
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  MAX_COMPARE_AREAS,
  MAX_COMPARE_OUTLETS,
} from '@/lib/export-sections';
import {
  MAX_EXPORT_PRESETS,
  MAX_PRESET_NAME_LEN,
  parseExportPreset,
  createExportPreset,
  upsertExportPreset,
  removeExportPreset,
  loadExportPresets,
  persistExportPresets,
  presetConfigIssue,
  type ExportPreset,
} from '@/lib/export-presets';

// ------------------------------------------------------------
//  A Map-backed localStorage stub (vitest runs in node env).
// ------------------------------------------------------------
function fakeStorage() {
  const store = new Map<string, string>();
  return {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => {
      store.set(k, v);
    },
  };
}

let stub: ReturnType<typeof fakeStorage>;

beforeEach(() => {
  stub = fakeStorage();
  vi.stubGlobal('localStorage', stub);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

const NOW = 1_700_000_000_000;

// compact tokens the way the dialog hands them to presetConfigIssue.
const compactSectionTokensForTest = (tokens: string[]) => tokens;

function rawPreset(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 'p-1',
    name: 'Komparasi Top Item',
    mode: 'standar',
    sections: ['exec', 'topItems', 'customCompare'],
    compareOutlets: ['BDGSEK'],
    compareAreas: [],
    versus: null,
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  };
}

describe('parseExportPreset — validation + normalization', () => {
  it('round-trips a valid standar preset (section-13 picks intact)', () => {
    const p = parseExportPreset(rawPreset(), NOW);
    expect(p).not.toBeNull();
    expect(p?.name).toBe('Komparasi Top Item');
    expect(p?.mode).toBe('standar');
    expect(p?.sections).toEqual(['exec', 'topItems', 'customCompare']);
    expect(p?.compareOutlets).toEqual(['BDGSEK']);
    expect(p?.compareAreas).toEqual([]);
    expect(p?.versus).toBeNull();
  });

  it('round-trips a valid versus preset with a single comparator code', () => {
    const p = parseExportPreset(rawPreset({
      mode: 'versus',
      versus: 'BDGSEK',
      compareOutlets: ['CKGPAH', 'BDGSEK'],
      compareAreas: ['BAKSO'],
    }), NOW);
    expect(p?.mode).toBe('versus');
    expect(p?.versus).toBe('BDGSEK');
    // The versus resto IS the comparison — comparator lists are emptied.
    expect(p?.compareOutlets).toEqual([]);
    expect(p?.compareAreas).toEqual([]);
  });

  it('rejects a versus preset without a comparator code', () => {
    expect(parseExportPreset(rawPreset({ mode: 'versus', versus: null }), NOW)).toBeNull();
    expect(parseExportPreset(rawPreset({ mode: 'versus', versus: '  ' }), NOW)).toBeNull();
  });

  it('rejects non-object payloads, bad names, bad modes, missing sections', () => {
    expect(parseExportPreset(null, NOW)).toBeNull();
    expect(parseExportPreset('preset', NOW)).toBeNull();
    expect(parseExportPreset([rawPreset()], NOW)).toBeNull();
    expect(parseExportPreset(rawPreset({ name: '   ' }), NOW)).toBeNull();
    expect(parseExportPreset(rawPreset({ name: 'x'.repeat(MAX_PRESET_NAME_LEN + 1) }), NOW)).toBeNull();
    expect(parseExportPreset(rawPreset({ mode: 'duel' }), NOW)).toBeNull();
    expect(parseExportPreset(rawPreset({ sections: 'exec' }), NOW)).toBeNull();
  });

  it('drops stale/unknown section tokens but keeps the valid ones', () => {
    const p = parseExportPreset(rawPreset({
      sections: ['exec', 'pareto', 'topitems', 'topItems:nominal', 'summary'],
    }), NOW);
    expect(p?.sections).toEqual(['exec', 'topItems:nominal']);
  });

  it('rejects a preset whose sections all fail the token gate', () => {
    expect(parseExportPreset(rawPreset({ sections: ['pareto', 'nope'] }), NOW)).toBeNull();
    expect(parseExportPreset(rawPreset({ sections: [] }), NOW)).toBeNull();
  });

  it('caps the comparator lists at the same limits the picker + Zod gate use', () => {
    const manyOutlets = Array.from({ length: MAX_COMPARE_OUTLETS + 9 }, (_, i) => `O${i}`);
    const manyAreas = Array.from({ length: MAX_COMPARE_AREAS + 3 }, (_, i) => `AREA${i}`);
    const p = parseExportPreset(rawPreset({
      compareOutlets: manyOutlets,
      compareAreas: manyAreas,
    }), NOW);
    expect(p?.compareOutlets).toHaveLength(MAX_COMPARE_OUTLETS);
    expect(p?.compareAreas).toHaveLength(MAX_COMPARE_AREAS);
  });

  it('dedupes comparator picks and drops non-string entries', () => {
    const p = parseExportPreset(rawPreset({
      compareOutlets: ['BDGSEK', 'BDGSEK ', 42, '', null],
      compareAreas: ['BAKSO', 'BAKSO'],
    }), NOW);
    expect(p?.compareOutlets).toEqual(['BDGSEK']);
    expect(p?.compareAreas).toEqual(['BAKSO']);
  });

  it('generates an id for legacy rows missing one; keeps valid timestamps, defaults the rest', () => {
    const p = parseExportPreset(rawPreset({ id: '', createdAt: 'nope', updatedAt: undefined }), NOW);
    expect(p?.id).toMatch(/^p-|^[0-9a-f-]{8,}$/);
    expect(p?.createdAt).toBe(NOW);
    expect(p?.updatedAt).toBe(NOW);
  });
});

describe('createExportPreset — dialog snapshot', () => {
  it('snapshots the dialog config (standar, compact token list, picks)', () => {
    const p = createExportPreset('  All Resto  ', {
      mode: 'standar',
      sections: ['exec', 'growth', 'topItems:nominal'],
      compareOutlets: ['BDGSEK', 'CKGPAH'],
      compareAreas: [],
    }, NOW);
    expect(p.name).toBe('All Resto');
    expect(p.mode).toBe('standar');
    expect(p.sections).toEqual(['exec', 'growth', 'topItems:nominal']);
    expect(p.compareOutlets).toEqual(['BDGSEK', 'CKGPAH']);
    expect(p.versus).toBeNull();
  });

  it('versus mode takes the single pick and empties the comparator lists', () => {
    const p = createExportPreset('Komparasi', {
      mode: 'versus',
      sections: ['topItems'],
      compareOutlets: ['BDGSEK'],
      compareAreas: ['BAKSO'],
      versusOutlet: ['BDGSEK'],
    }, NOW);
    expect(p.mode).toBe('versus');
    expect(p.versus).toBe('BDGSEK');
    expect(p.compareOutlets).toEqual([]);
    expect(p.compareAreas).toEqual([]);
  });

  it('versus mode with an empty pick list yields versus null (parse would reject it persisted)', () => {
    const p = createExportPreset('Komparasi', {
      mode: 'versus',
      sections: ['topItems'],
      versusOutlet: [],
    }, NOW);
    expect(p.versus).toBeNull();
  });

  it('caps the name + filters invalid section tokens at creation', () => {
    const p = createExportPreset('x'.repeat(60), {
      mode: 'standar',
      sections: ['exec', 'bogus', 'topItems:'],
    }, NOW);
    expect(p.name).toHaveLength(MAX_PRESET_NAME_LEN);
    expect(p.sections).toEqual(['exec']);
  });
});

describe('upsertExportPreset — overwrite-by-name + cap', () => {
  const base = () => createExportPreset('All Resto', {
    mode: 'standar', sections: ['exec'], compareOutlets: [], compareAreas: [],
  }, NOW);

  it('prepends a NEW preset (newest first)', () => {
    const a = base();
    const b = createExportPreset('Komparasi', { mode: 'versus', sections: ['topItems'], versusOutlet: ['BDGSEK'] }, NOW);
    const list = upsertExportPreset([a], b);
    expect(list).toHaveLength(2);
    expect(list[0].name).toBe('Komparasi');
  });

  it('re-saving under an EXISTING name overwrites the config but keeps id + createdAt', () => {
    const a = base();
    const newer = createExportPreset('All Resto', {
      mode: 'standar', sections: ['exec', 'trend'], compareOutlets: [], compareAreas: [],
    }, NOW + 5000);
    const list = upsertExportPreset([a], newer);
    expect(list).toHaveLength(1);
    expect(list[0].id).toBe(a.id);
    expect(list[0].createdAt).toBe(a.createdAt);
    expect(list[0].sections).toEqual(['exec', 'trend']);
    expect(list[0].updatedAt).toBeGreaterThanOrEqual(NOW);
  });

  it('refuses a NEW name at the MAX cap (list unchanged, nothing dropped)', () => {
    const presets: ExportPreset[] = Array.from({ length: MAX_EXPORT_PRESETS }, (_, i) =>
      createExportPreset(`Preset ${i}`, { mode: 'standar', sections: ['exec'], compareOutlets: [], compareAreas: [] }, NOW + i));
    const extra = createExportPreset('One Too Many', { mode: 'standar', sections: ['exec'], compareOutlets: [], compareAreas: [] }, NOW);
    const list = upsertExportPreset(presets, extra);
    expect(list).toHaveLength(MAX_EXPORT_PRESETS);
    expect(list.some((p) => p.name === 'One Too Many')).toBe(false);
  });

  it('still OVERWRITES an existing name at the cap (no size change)', () => {
    const presets: ExportPreset[] = Array.from({ length: MAX_EXPORT_PRESETS }, (_, i) =>
      createExportPreset(`Preset ${i}`, { mode: 'standar', sections: ['exec'], compareOutlets: [], compareAreas: [] }, NOW + i));
    const reSave = createExportPreset('Preset 3', { mode: 'standar', sections: ['exec', 'waste'], compareOutlets: [], compareAreas: [] }, NOW);
    const list = upsertExportPreset(presets, reSave);
    expect(list).toHaveLength(MAX_EXPORT_PRESETS);
    expect(list.find((p) => p.name === 'Preset 3')?.sections).toEqual(['exec', 'waste']);
  });
});

describe('removeExportPreset', () => {
  it('removes by id; absent id is a no-op', () => {
    const a = createExportPreset('A', { mode: 'standar', sections: ['exec'], compareOutlets: [], compareAreas: [] }, NOW);
    const b = createExportPreset('B', { mode: 'standar', sections: ['exec'], compareOutlets: [], compareAreas: [] }, NOW);
    expect(removeExportPreset([a, b], a.id)).toEqual([b]);
    expect(removeExportPreset([b], 'nope')).toEqual([b]);
  });
});

describe('loadExportPresets / persistExportPresets — guarded storage', () => {
  it('round-trips save → load (validated + newest first)', () => {
    const a = createExportPreset('All Resto', { mode: 'standar', sections: ['exec'], compareOutlets: [], compareAreas: [] }, NOW);
    const b = createExportPreset('Komparasi', { mode: 'versus', sections: ['topItems'], versusOutlet: ['BDGSEK'] }, NOW + 10);
    expect(persistExportPresets([a, b])).toBe(true);
    const loaded = loadExportPresets();
    expect(loaded.map((p) => p.name)).toEqual(['Komparasi', 'All Resto']);
  });

  it('returns [] when storage is empty / unavailable', () => {
    expect(loadExportPresets()).toEqual([]);
    vi.unstubAllGlobals();
    expect(loadExportPresets()).toEqual([]);
    expect(persistExportPresets([])).toBe(false);
  });

  it('degrades corrupt JSON, non-array payloads, and invalid rows to a clean list', () => {
    const s = stub as unknown as { setItem: (k: string, v: string) => void };
    s.setItem('inventory-control.export-presets.v1', '{not json');
    expect(loadExportPresets()).toEqual([]);
    s.setItem('inventory-control.export-presets.v1', JSON.stringify({ a: 1 }));
    expect(loadExportPresets()).toEqual([]);
    s.setItem('inventory-control.export-presets.v1', JSON.stringify([
      rawPreset(),
      'garbage',
      rawPreset({ name: '' }),
      rawPreset({ sections: 'nope' }),
    ]));
    const loaded = loadExportPresets();
    expect(loaded).toHaveLength(1);
    expect(loaded[0].name).toBe('Komparasi Top Item');
  });

  it('trims an over-cap stored array to the newest MAX_EXPORT_PRESETS (tamper guard)', () => {
    const s = stub as unknown as { setItem: (k: string, v: string) => void };
    const rows = Array.from({ length: MAX_EXPORT_PRESETS + 4 }, (_, i) =>
      rawPreset({ id: `p-${i}`, name: `Preset ${i}`, updatedAt: NOW + i }));
    s.setItem('inventory-control.export-presets.v1', JSON.stringify(rows));
    const loaded = loadExportPresets();
    expect(loaded).toHaveLength(MAX_EXPORT_PRESETS);
    // Newest kept (updatedAt desc): the four oldest are the ones gone.
    expect(loaded[0].name).toBe(`Preset ${MAX_EXPORT_PRESETS + 3}`);
    expect(loaded.some((p) => p.name === 'Preset 0')).toBe(false);
    expect(loaded.some((p) => p.name === 'Preset 3')).toBe(false);
  });
});

// ============================================================
//  BUGHUNT-R10 / TEMUAN-M1 — presetConfigIssue: SAVE must enforce the
//  SAME rules parseExportPreset (LOAD) enforces. Before the fix the
//  dialog could save a 0-section config or a versus-mode config with
//  no comparator pick — parseExportPreset silently DROPS such rows on
//  load, so the preset the UI just confirmed as "tersimpan" vanished
//  on the next dialog open.
// ============================================================
describe('presetConfigIssue — SAVE-path validation mirrors the LOAD-path gate', () => {
  it('null for a fully valid standar config', () => {
    expect(presetConfigIssue({
      mode: 'standar',
      sections: compactSectionTokensForTest(['exec', 'topItems']),
      compareOutlets: ['BDGSEK'],
      compareAreas: [],
    })).toBeNull();
  });

  it('null for a valid versus config (single pick present)', () => {
    expect(presetConfigIssue({
      mode: 'versus',
      sections: ['topItems'],
      versusOutlet: ['BDGSEK'],
    })).toBeNull();
  });

  it('flags a config with NO active sections (would be dropped by parseExportPreset on load)', () => {
    const issue = presetConfigIssue({ mode: 'standar', sections: [] });
    expect(issue).toBeTruthy();
    expect(issue).toContain('section');
    // Sections filtered to only VALID tokens — an all-stale list is also empty.
    expect(presetConfigIssue({ mode: 'standar', sections: ['staleTokenFromOldVersion'] })).toBeTruthy();
  });

  it('flags a versus config with NO comparator pick (would be dropped by parseExportPreset on load)', () => {
    const issue = presetConfigIssue({ mode: 'versus', sections: ['topItems'], versusOutlet: [] });
    expect(issue).toBeTruthy();
    expect(issue).toContain('resto pembanding');
    expect(presetConfigIssue({ mode: 'versus', sections: ['topItems'] })).toBeTruthy();
  });

  it('the flagged configs are EXACTLY the ones parseExportPreset refuses (save/load parity)', () => {
    // Save-side verdicts…
    const badEmpty = { mode: 'standar' as const, sections: [] as string[] };
    const badVersus = { mode: 'versus' as const, sections: ['topItems'] as string[], versusOutlet: [] as string[] };
    const goodStandar = { mode: 'standar' as const, sections: ['exec'] as string[] };
    // …must match the load-side verdicts for the created preset row.
    const createdBad = (cfg: typeof badEmpty | typeof badVersus | typeof goodStandar) =>
      createExportPreset('X', cfg, NOW);
    expect(presetConfigIssue(badEmpty)).toBeTruthy();
    expect(parseExportPreset(createdBad(badEmpty), NOW)).toBeNull();
    expect(presetConfigIssue(badVersus)).toBeTruthy();
    expect(parseExportPreset(createdBad(badVersus), NOW)).toBeNull();
    expect(presetConfigIssue(goodStandar)).toBeNull();
    expect(parseExportPreset(createdBad(goodStandar), NOW)).not.toBeNull();
  });
});
