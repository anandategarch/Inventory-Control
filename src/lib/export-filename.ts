// ============================================================
//  export-filename — download filename builders for /api/export-report
//  --------------------------------------------------------
//  KOMP-NAMA-1 (user request: "Komparasi Top ITem MLGPAR dibanding
//  BDGSEK_WEEK 2 Desember 2026 nama file pdf export file komparasi
//  jadi gitu dong") — the versus-mode (komparasi) download name now
//  describes the DUEL in the user's own words instead of the generic
//  "Laporan_Versus_<nama>_vs_<nama>_<Okt 26>_<WEEK 1>" machine form:
//
//    Komparasi Top Item MLGPAR dibanding BDGSEK_WEEK 2 Desember 2026.pdf
//    (after the RFC 2183/5987 sanitizer, every space → '_')
//
//  Segments, in the user's exact order:
//    • 'Komparasi'            — the report IS the komparasi export
//                               (mode Versus — 1 resto vs 1 resto).
//    • 'Top Item'             — ONLY when the export's ?sections=
//                               selection includes the topItems section
//                               (bare key or any 3.x sub token; a null
//                               sections param = all sections = included).
//                               The filename then names what the duel is
//                               about for this user (Top Item MLGPAR
//                               dibanding BDGSEK); without top items the
//                               name honestly describes the rest.
//    • focus code + 'dibanding' + versus code — outlet CODES (the user's
//      example uses codes; the codes are short, stable, ASCII-safe).
//    • weekLabel + monthLabel — the period, full words ("WEEK 2",
//      "Desember 2026") exactly as the user wrote them.
//
//  Single source of truth shared by BOTH filename sites:
//    • Server: pdf/pdf-builder.ts (the Content-Disposition name).
//    • Client: hooks/useDashboardActions.ts (the FE fallback when the
//      header is missing/unparseable — VERSUS-AUDIT-3 keeps the server
//      name preferred in versus mode, so the fallback is belt-and-
//      braces only).
//
//  Import-safe from BOTH client components and server routes — pure
//  functions only (mirrors export-sections.ts / report-version.ts).
// ============================================================

import { isSectionOn } from '@/lib/export-sections';

/**
 * RFC 2183/5987-safe charset for download filenames (the BUG-3-a C5
 * convention pdf-builder.ts has always applied): everything outside
 * [A-Za-z0-9._-] → '_'. Applied by the SERVER side (Content-Disposition
 * must never carry a raw space/quote) and mirrored in tests.
 */
export function sanitizeDownloadFileName(raw: string): string {
  return raw.replace(/[^A-Za-z0-9._-]/g, '_');
}

/** "desember 2026" → "Desember 2026" (DB month labels are already
 * title-case; this guarantees the user's written form whatever the
 * resolver handed us). Self-contained so the module never imports the
 * server-only pdf-style helpers. */
function titleCaseWords(s: string): string {
  return s.toLowerCase().replace(/(^|\s)\S/g, (c) => c.toUpperCase());
}

/** Inputs to the versus (komparasi) download filename. */
export interface VersusDownloadNameInput {
  /** The focus outlet's code (the `outlet` param — e.g. 'MLGPAR'). */
  focusCode: string;
  /** The versus comparator outlet's code (the `versus` param — e.g. 'BDGSEK'). */
  versusCode: string;
  /** The period's week label as stored in the Week table ('WEEK 2'). */
  weekLabel: string;
  /** The period's month label ('Desember 2026'). */
  monthLabel: string;
  /** The export's section token list (null = all sections). */
  sections: readonly string[] | null;
}

/**
 * Build the versus (komparasi) download filename — the user's requested
 * pattern. The result is SANITIZED (sanitizeDownloadFileName) so the
 * server can splice it straight into Content-Disposition and the client
 * into a.download.
 */
export function buildVersusDownloadName(input: VersusDownloadNameInput): string {
  // Top Item segment: the duel's core content for this user — present
  // exactly when the export actually carries the topItems section.
  const segments = [
    'Komparasi',
    ...(isSectionOn(input.sections, 'topItems') ? ['Top Item'] : []),
    input.focusCode,
    'dibanding',
    input.versusCode,
    input.weekLabel,
    titleCaseWords(input.monthLabel),
  ];
  return sanitizeDownloadFileName(`${segments.join(' ')}.pdf`);
}
