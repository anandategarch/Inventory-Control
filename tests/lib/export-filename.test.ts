// ============================================================
//  export-filename.test.ts — KOMP-NAMA-1 versus (komparasi) download name
//  --------------------------------------------------------
//  User request: "Komparasi Top ITem MLGPAR dibanding BDGSEK_WEEK 2
//  Desember 2026 nama file pdf export file komparasi jadi gitu dong" —
//  the versus-mode export's download filename must carry the duel's
//  identity + period in the user's own pattern, with the 'Top Item'
//  segment exactly when the export's ?sections= carries the topItems
//  section. Shared by the server (pdf-builder Content-Disposition) and
//  the FE fallback (useDashboardActions) — both splice the SAME builder.
// ============================================================
import { describe, it, expect } from 'vitest';
import {
  buildVersusDownloadName,
  sanitizeDownloadFileName,
} from '@/lib/export-filename';

const USER_EXAMPLE = {
  focusCode: 'MLGPAR',
  versusCode: 'BDGSEK',
  weekLabel: 'WEEK 2',
  monthLabel: 'Desember 2026',
};

describe('sanitizeDownloadFileName (BUG-3-a C5 charset)', () => {
  it('keeps [A-Za-z0-9._-] and replaces everything else with _', () => {
    expect(sanitizeDownloadFileName('abc XYZ 123.pdf')).toBe('abc_XYZ_123.pdf');
    expect(sanitizeDownloadFileName('a-b_c.d')).toBe('a-b_c.d');
    expect(sanitizeDownloadFileName('låporan (final)!.pdf')).toBe('l_poran__final__.pdf');
  });

  it('is idempotent (double-sanitize never double-escapes)', () => {
    const once = sanitizeDownloadFileName('Top Item MLGPAR dibanding BDGSEK.pdf');
    expect(sanitizeDownloadFileName(once)).toBe(once);
  });
});

describe('buildVersusDownloadName — the user pattern', () => {
  it('reproduces the exact requested example when topItems is exported', () => {
    expect(
      buildVersusDownloadName({ ...USER_EXAMPLE, sections: ['exec', 'topItems', 'trend'] }),
    ).toBe('Komparasi_Top_Item_MLGPAR_dibanding_BDGSEK_WEEK_2_Desember_2026.pdf');
  });

  it('includes the Top Item segment for a sub-token-only topItems selection', () => {
    // 3.1 only — isSectionOn counts the 'topItems:' prefix, so the duel
    // still names its top-item content.
    expect(
      buildVersusDownloadName({ ...USER_EXAMPLE, sections: ['topItems:nominal'] }),
    ).toBe('Komparasi_Top_Item_MLGPAR_dibanding_BDGSEK_WEEK_2_Desember_2026.pdf');
  });

  it('includes the Top Item segment when sections is null (param absent = ALL sections)', () => {
    expect(
      buildVersusDownloadName({ ...USER_EXAMPLE, sections: null }),
    ).toBe('Komparasi_Top_Item_MLGPAR_dibanding_BDGSEK_WEEK_2_Desember_2026.pdf');
  });

  it('omits the Top Item segment when the export carries no topItems', () => {
    expect(
      buildVersusDownloadName({ ...USER_EXAMPLE, sections: ['exec', 'trend:akumulasi'] }),
    ).toBe('Komparasi_MLGPAR_dibanding_BDGSEK_WEEK_2_Desember_2026.pdf');
  });

  it('omits the Top Item segment for an empty sections list (?sections= = none)', () => {
    expect(
      buildVersusDownloadName({ ...USER_EXAMPLE, sections: [] }),
    ).toBe('Komparasi_MLGPAR_dibanding_BDGSEK_WEEK_2_Desember_2026.pdf');
  });

  it('title-cases a lowercase month label the resolver could hand over', () => {
    expect(
      buildVersusDownloadName({ ...USER_EXAMPLE, monthLabel: 'desember 2026', sections: ['topItems'] }),
    ).toBe('Komparasi_Top_Item_MLGPAR_dibanding_BDGSEK_WEEK_2_Desember_2026.pdf');
  });

  it('sanitizes outlet codes / labels that carry unsafe characters', () => {
    const name = buildVersusDownloadName({
      focusCode: 'MLG PAR',
      versusCode: 'BDG/SEK',
      weekLabel: 'WEEK 1',
      monthLabel: 'Okt 26',
      sections: ['topItems'],
    });
    expect(name).toBe('Komparasi_Top_Item_MLG_PAR_dibanding_BDG_SEK_WEEK_1_Okt_26.pdf');
  });

  it('ends with .pdf and never carries a raw space (Content-Disposition safe)', () => {
    const name = buildVersusDownloadName({ ...USER_EXAMPLE, sections: ['topItems'] });
    expect(name.endsWith('.pdf')).toBe(true);
    expect(name).not.toMatch(/\s/);
  });
});
