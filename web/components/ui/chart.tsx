'use client';

import * as React from 'react';
import { ResponsiveContainer } from 'recharts';
import { cn } from '@/lib/utils';

export type ChartConfig = Record<string, { label: string; color: string }>;

/** shadcn/ui chart container: sets the series colours as CSS variables and sizes the Recharts child. */
export function ChartContainer({ config, className, children, aspect = 640 / 190 }: { config: ChartConfig; className?: string; children: React.ReactElement; aspect?: number }) {
  const style = Object.fromEntries(Object.entries(config).map(([k, v]) => [`--color-${k}`, v.color])) as React.CSSProperties;
  return (
    <div className={cn('w-full', className)} style={style}>
      <ResponsiveContainer width="100%" aspect={aspect} minWidth={0}>
        {children}
      </ResponsiveContainer>
    </div>
  );
}
