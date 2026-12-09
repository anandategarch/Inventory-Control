'use client';

// ============================================================
//  Early-warning cards — shared presentation atoms
//  --------------------------------------------------------
//  Sub-block label INSIDE a card (movers A/B, elasticity
//  resto/item, momentum item/resto): a sectioned strip between
//  two tables sharing one ScrollArea. Kept local to this folder
//  (same convention as peer-comparison/helpers.ts).
// ============================================================
import { TableRow, TableCell } from '@/components/ui/table';

/** Strip between sub-tables inside one card. */
export function SubBlockHead({
  tone = 'muted',
  children,
}: {
  tone?: 'muted' | 'red' | 'teal' | 'amber' | 'yellow';
  children: React.ReactNode;
}) {
  const toneCls =
    tone === 'red'
      ? 'text-red-700 dark:text-red-400'
      : tone === 'teal'
        ? 'text-teal-700 dark:text-teal-400'
        : tone === 'amber'
          ? 'text-amber-700 dark:text-amber-400'
          : tone === 'yellow'
            ? 'text-yellow-700 dark:text-yellow-400'
            : 'text-muted-foreground';
  return (
    <div
      className="px-3 py-1.5 bg-muted/30 border-y border-border/60 sticky top-8 z-[5]"
      // top-8: sits under the sticky thead (h-8) so it stays visible
      // while scrolling inside the card's ScrollArea.
    >
      <p className={`text-[11px] font-semibold uppercase tracking-wide leading-tight ${toneCls}`}>
        {children}
      </p>
    </div>
  );
}

/** Muted empty row for a sub-table. */
export function EmptyRow({ colSpan, children }: { colSpan: number; children: React.ReactNode }) {
  return (
    <TableRow>
      <TableCell colSpan={colSpan} className="text-center text-xs text-muted-foreground py-6 leading-relaxed">
        {children}
      </TableCell>
    </TableRow>
  );
}
