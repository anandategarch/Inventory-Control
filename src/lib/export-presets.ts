// ============================================================
//  export-presets — SAVED-EXPORT-1: saved export views ("preset")
//  --------------------------------------------------------
//  User request: "terus ada semacam custom saved export yaitu berisi
//  poin point apa yang biasa nay aku gunakan waktu export all resto
//  atau pun komparasi, ya semacam saved tampilan gitu paham gak?" —
//  the export dialog's full configuration (mode + section/sub-section
//  checks + comparator picks + versus pick) saved under a NAME, so
//  the recurring "export all resto" / "export komparasi" flows are
//  one click instead of a re-check ritual every time the dialog
//  opens (BUG-3-b A5 deliberately resets the live selection on every
//  open — presets are the explicit, persistent counterpart).
//
//  A preset captures:
//    • mode          'standar' | 'versus'
//    • sections      the COMPACT token list (compactSectionTokens —
//                    byte-compatible with the export URL form; expanded
//                    back to the dialog's full sub-token form on apply
//                    via expandSectionTokens)
//    • compareOutlets / compareAreas — section 13's comparator picks
//                    (mode standar only; normalized to [] in versus
//                    mode — the versus resto IS the comparison there)
//    • versus        the single versus comparator's outlet code
//                    (mode versus only)
//
//  Storage: browser localStorage, one JSON array under one key.
//  Client-only by design (no schema/migration cost for a view
//  preference), but the module is import-safe everywhere: the pure
//  core (parse/upsert/remove) never touches storage, the adapters
//  degrade to no-ops when localStorage is unavailable (SSR, sandboxed
//  iframe, Safari private mode).
//
//  Robustness against tampered/stale storage: every row re-validates
//  on load with the SAME token gate the export URL uses
//  (isExportSectionToken) + the SAME comparator caps the picker and
//  the server's Zod gate enforce (MAX_COMPARE_OUTLETS / AREAS) — a
//  preset saved before a registry change can never poison a live
//  export; bad rows are dropped, never throw.
// ============================================================

import {
  MAX_COMPARE_AREAS,
  MAX_COMPARE_OUTLETS,
  isExportSectionToken,
} from '@/lib/export-sections';

/** Most presets a user plausibly needs ("all resto", "komparasi",
 *  a handful of variants). Saves beyond the cap are refused (the UI
 *  explains; nothing is silently deleted). */
export const MAX_EXPORT_PRESETS = 12;

/** Preset display names are trimmed + capped (they render as chips). */
export const MAX_PRESET_NAME_LEN = 40;

/** localStorage key (v1 — bump on a format change). */
const STORAGE_KEY = 'inventory-control.export-presets.v1';

// ------------------------------------------------------------
//  Types
// ------------------------------------------------------------

/** The report mode a preset pins (same union as the dialog's ExportMode). */
export type ExportPresetMode = 'standar' | 'versus';

/** One saved export view. */
export interface ExportPreset {
  /** Stable identity (survives re-saves; generated at creation). */
  id: string;
  /** User-chosen display name (trimmed, ≤ MAX_PRESET_NAME_LEN). */
  name: string;
  mode: ExportPresetMode;
  /** Compact section token list (the export URL form). */
  sections: string[];
  /** Section 13 comparator outlet codes (mode standar only). */
  compareOutlets: string[];
  /** Section 13 comparator areas (mode standar only). */
  compareAreas: string[];
  /** The versus comparator's outlet code (mode versus only). */
  versus: string | null;
  /** Epoch ms — newest-first ordering. */
  createdAt: number;
  /** Epoch ms — bumped on overwrite-by-name re-saves. */
  updatedAt: number;
}

/** The live dialog configuration a preset snapshots. */
export interface ExportPresetConfig {
  mode: ExportPresetMode;
  sections: readonly string[];
  /** Section 13 comparator outlet codes (mode standar only). */
  compareOutlets?: readonly string[];
  /** Section 13 comparator areas (mode standar only). */
  compareAreas?: readonly string[];
  /** The versus pick (the dialog holds it as a 0/1-length array). */
  versusOutlet?: readonly string[];
}

// ------------------------------------------------------------
//  Pure core — parse / create / upsert / remove (no storage I/O)
// ------------------------------------------------------------

/**
 * Generate a preset id. crypto.randomUUID when available (browser,
 * Node ≥ 19), a timestamp+random fallback otherwise (old embedded
//  webviews) — both collision-safe for a 12-item local list.
 */
function generatePresetId(): string {
  const c = typeof globalThis !== 'undefined' ? (globalThis as { crypto?: { randomUUID?: () => string } }).crypto : undefined;
  if (c && typeof c.randomUUID === 'function') return c.randomUUID();
  return `p-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

/** Read a string field off an unknown object (undefined on miss). */
function str(v: unknown): string | undefined {
  return typeof v === 'string' ? v : undefined;
}

/** Coerce an unknown value into a clean string list: keep strings,
 *  trim, drop empties, dedupe, cap the length. */
function cleanList(v: unknown, cap: number): string[] {
  if (!Array.isArray(v)) return [];
  const seen = new Set<string>();
  for (const item of v) {
    if (typeof item !== 'string') continue;
    const s = item.trim();
    if (s) seen.add(s);
    if (seen.size >= cap) break;
  }
  return [...seen];
}

/**
 * Validate + normalize ONE unknown payload (a localStorage row or any
 * hand-rolled object) into an ExportPreset. Returns null when the
 * payload is not a plausible preset. Never throws — storage is
 * untrusted input.
 *
 * Normalizations (all documented in the header):
 *  • section tokens filter through isExportSectionToken (stale keys
 *    from older app versions drop silently);
 *  • mode 'versus' requires a non-empty `versus` code and FORCES the
 *    comparator lists empty (the versus resto is the comparison);
 *  • mode 'standar' forces `versus` null;
 *  • compare lists cap at MAX_COMPARE_OUTLETS / MAX_COMPARE_AREAS
 *    (the same limits the picker + the server Zod gate enforce).
 */
export function parseExportPreset(raw: unknown, now?: number): ExportPreset | null {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null;
  const o = raw as Record<string, unknown>;

  const name = (str(o.name) ?? '').trim();
  if (!name || name.length > MAX_PRESET_NAME_LEN) return null;

  const mode = o.mode === 'versus' ? 'versus' : o.mode === 'standar' ? 'standar' : null;
  if (!mode) return null;

  if (!Array.isArray(o.sections)) return null;
  const sections = [...new Set(
    o.sections.filter((t): t is string => typeof t === 'string' && isExportSectionToken(t)),
  )];
  if (sections.length === 0) return null;

  const compareOutlets = cleanList(o.compareOutlets, MAX_COMPARE_OUTLETS);
  const compareAreas = cleanList(o.compareAreas, MAX_COMPARE_AREAS);

  let versus: string | null = null;
  if (mode === 'versus') {
    const v = (str(o.versus) ?? '').trim();
    if (!v) return null;
    versus = v;
    // The versus resto IS the comparison — comparator picks have no
    // meaning in this mode (mirrors the dialog + the versus pipeline,
    // which forces the comparator set to [versusCode] server-side).
    compareOutlets.length = 0;
    compareAreas.length = 0;
  } else {
    versus = null;
  }

  const ts = typeof now === 'number' ? now : 0;
  const created = typeof o.createdAt === 'number' && Number.isFinite(o.createdAt) ? o.createdAt : ts;
  const updated = typeof o.updatedAt === 'number' && Number.isFinite(o.updatedAt) ? o.updatedAt : ts;

  const id = (str(o.id) ?? '').trim() || generatePresetId();
  return { id, name, mode, sections, compareOutlets, compareAreas, versus, createdAt: created, updatedAt: updated };
}

/**
 * Snapshot the dialog's live configuration into a new preset
 * (deterministic `now` injectable for tests).
 */
export function createExportPreset(
  name: string,
  config: ExportPresetConfig,
  now: number = Date.now(),
): ExportPreset {
  const trimmed = name.trim().slice(0, MAX_PRESET_NAME_LEN);
  const mode: ExportPresetMode = config.mode === 'versus' ? 'versus' : 'standar';
  const sections = [...new Set(config.sections.filter((t) => isExportSectionToken(t)))];
  const versus = mode === 'versus'
    ? (config.versusOutlet?.find((c) => c) ?? null)
    : null;
  return {
    id: generatePresetId(),
    name: trimmed,
    mode,
    sections,
    // Mode normalization lives in parseExportPreset for stored rows;
    // the same rule applies at creation (versus → single comparator).
    compareOutlets: mode === 'standar' ? [...new Set(config.compareOutlets ?? [])].slice(0, MAX_COMPARE_OUTLETS) : [],
    compareAreas: mode === 'standar' ? [...new Set(config.compareAreas ?? [])].slice(0, MAX_COMPARE_AREAS) : [],
    versus: versus ?? null,
    createdAt: now,
    updatedAt: now,
  };
}

/**
 * SAVED-EXPORT-1 — FIX (BUGHUNT-R10 / TEMUAN-M1): alasan konfigurasi live
 * TIDAK boleh disimpan sebagai preset (null = layak simpan). parseExportPreset
 * (jalur LOAD) dengan sengaja membuang baris tanpa section aktif dan baris
 * mode-versus tanpa pick versus — tetapi jalur SAVE dulu tidak memvalidasi
 * aturan yang sama: user bisa mengetik nama lalu klik Simpan saat dialog
 * kosong (0 section) atau mode Versus tanpa resto pembanding → feedback
 * "tersimpan" muncul → barisnya hilang diam-diam saat dialog dibuka lagi
 * (parseExportPreset → null → ter-drop). Helper murni ini menjaga SAVE dan
 * LOAD pada aturan identik — dipanggil handleSavePreset sebelum create.
 * Pesan Bahasa Indonesia karena langsung ditampilkan inline dialog.
 */
export function presetConfigIssue(config: ExportPresetConfig): string | null {
  const sections = config.sections.filter((t) => isExportSectionToken(t));
  if (sections.length === 0) {
    return 'Centang minimal satu section sebelum menyimpan preset — preset kosong tidak bisa dimuat kembali.';
  }
  if (config.mode === 'versus' && !config.versusOutlet?.find((c) => c)) {
    return 'Pilih dulu satu resto pembanding Mode Versus sebelum menyimpan preset.';
  }
  return null;
}

/**
 * Insert or update a preset, OVERWRITE-BY-NAME: re-saving under an
 * existing name updates that preset's config (the user's "save my
 * 'Komparasi' preset again" intent), keeping its id + createdAt and
 * bumping updatedAt. New presets are prepended (newest first). At
 * the cap a NEW name is refused — the list returns unchanged (the
 * UI layer surfaces why; nothing is silently dropped). Overwriting
 * an existing name at the cap is always allowed (no size change).
 */
export function upsertExportPreset(list: readonly ExportPreset[], preset: ExportPreset): ExportPreset[] {
  const idx = list.findIndex((p) => p.name === preset.name);
  if (idx >= 0) {
    const next = [...list];
    next[idx] = { ...preset, id: list[idx].id, createdAt: list[idx].createdAt, updatedAt: Date.now() };
    return next;
  }
  if (list.length >= MAX_EXPORT_PRESETS) return [...list];
  return [preset, ...list];
}

/** Remove the preset with `id` (no-op when absent). */
export function removeExportPreset(list: readonly ExportPreset[], id: string): ExportPreset[] {
  return list.filter((p) => p.id !== id);
}

// ------------------------------------------------------------
//  Storage adapters — lazy, guarded, never throw
// ------------------------------------------------------------

/** localStorage accessor that degrades to null off-browser / when
 *  the storage global throws (Safari private mode). */
function storage(): Pick<Storage, 'getItem' | 'setItem'> | null {
  try {
    const s = typeof globalThis !== 'undefined'
      ? (globalThis as { localStorage?: Pick<Storage, 'getItem' | 'setItem'> }).localStorage
      : undefined;
    return s && typeof s.getItem === 'function' && typeof s.setItem === 'function' ? s : null;
  } catch {
    return null;
  }
}

/**
 * Read + re-validate the stored preset list. Corrupt JSON, non-array
 * payloads, and rows that fail parseExportPreset are dropped (the
 * dialog sees a clean list or []). Over-cap lists are trimmed to the
 * MAX_EXPORT_PRESETS newest (updatedAt desc — manual edits of the
 * stored array cannot wedge the UI).
 */
export function loadExportPresets(): ExportPreset[] {
  const s = storage();
  if (!s) return [];
  try {
    const raw = s.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const presets = parsed
      .map((row) => parseExportPreset(row))
      .filter((p): p is ExportPreset => p !== null)
      .sort((a, b) => b.updatedAt - a.updatedAt);
    return presets.slice(0, MAX_EXPORT_PRESETS);
  } catch {
    return [];
  }
}

/** Persist the list (JSON). Returns false when storage is unavailable
 *  or the write throws (quota) — the UI keeps working with its
 *  in-memory copy. */
export function persistExportPresets(list: readonly ExportPreset[]): boolean {
  const s = storage();
  if (!s) return false;
  try {
    s.setItem(STORAGE_KEY, JSON.stringify(list));
    return true;
  } catch {
    return false;
  }
}
