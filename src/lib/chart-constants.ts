// ============================================================
//  Shared chart constants — semantic color palette using CSS variables.
//  Fix #7: Replaces hard-coded hex colors across dashboard components.
//  Supports dark mode via CSS variable overrides in globals.css.
//
//  Anti-slop audit-001 #13b: COLORS now references the --chart-* tokens in
//  globals.css (single source of truth — the .dark block there flips the
//  values automatically). The previous static hex list had already drifted
//  from the tokens (susut/trial). Recharts accepts var(--…) strings in SVG
//  fill/stroke attributes, and every COLORS consumer uses it exactly there.
//  The dead *Dark hex entries (zero consumers) were removed with the list.
// ============================================================

export const COLORS = {
  loss: 'var(--chart-loss)',
  surplus: 'var(--chart-surplus)',
  waste: 'var(--chart-waste)',
  susut: 'var(--chart-susut)',
  trial: 'var(--chart-trial)',
  residual: 'var(--chart-residual)',
  neutral: 'var(--chart-neutral)',
  warning: 'var(--chart-warning)',
};

// Shared tooltip style for all Recharts components
// FIX (AUDIT-ANIMATION): hsl(var(--X)) is INVALID CSS — var already contains hsl value.
export const TOOLTIP_STYLE: React.CSSProperties = {
  backgroundColor: 'rgba(255, 255, 255, 0.97)',
  border: '1px solid var(--border)',
  borderRadius: '8px',
  fontSize: '11px',
  color: 'var(--foreground)',
  padding: '8px 10px',
  boxShadow: '0 4px 12px rgba(0,0,0,0.08)',
};

// Dark mode tooltip style
export const TOOLTIP_STYLE_DARK: React.CSSProperties = {
  backgroundColor: 'rgba(24, 24, 27, 0.97)',
  border: '1px solid rgba(255, 255, 255, 0.1)',
  borderRadius: '8px',
  fontSize: '11px',
  color: '#fafafa',
  padding: '8px 10px',
  boxShadow: '0 4px 12px rgba(0,0,0,0.3)',
};

// Helper: get tooltip style based on current theme
export function getTooltipStyle(): React.CSSProperties {
  if (typeof document === 'undefined') return TOOLTIP_STYLE;
  return document.documentElement.classList.contains('dark')
    ? TOOLTIP_STYLE_DARK
    : TOOLTIP_STYLE;
}
