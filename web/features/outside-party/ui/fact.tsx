import type { ReactNode } from 'react';

/** One fact of a party's page: its label beside it, above it on a phone. */
export function Fact({ label, children, isCompact = false }: { label: string; children: ReactNode; isCompact?: boolean }) {
  return (
    <div className={isCompact ? 'grid grid-cols-[6rem_minmax(0,1fr)] gap-1' : 'grid gap-1 sm:grid-cols-[10rem_1fr]'}>
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="flex flex-wrap items-center gap-2">{children}</dd>
    </div>
  );
}
