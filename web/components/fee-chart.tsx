'use client';

import { Bar, BarChart, Cell, ReferenceLine, Tooltip, XAxis, YAxis } from 'recharts';
import { ChartContainer, type ChartConfig } from './ui/chart';
import { useSolUsd } from './amount';
import { approxUsd } from '@/lib/format';
import type { Money } from '@/lib/api/types';

const config = { fees: { label: 'creator fees per day', color: '#1a6b48' } } satisfies ChartConfig;

export function niceMax(v: number): number {
  if (v <= 0) return 1;
  const pow = 10 ** Math.floor(Math.log10(v));
  const f = v / pow;
  return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10) * pow;
}

const tick = { fill: '#748096', fontSize: 11, fontFamily: 'IBM Plex Mono' } as const;

function XTick({ x, y, payload, last, label }: { x?: number; y?: number; payload?: { value: number }; last: number; label: (i: number) => string }) {
  if (x == null || y == null || !payload) return null;
  return (
    <text x={payload.value === last ? x + 6 : x} y={y + 12} textAnchor={payload.value === last ? 'end' : 'middle'} {...tick}>
      {label(payload.value)}
    </text>
  );
}

/** An axis value in SOL: 0, 0.25, 1.5, 12. */
const solTick = (v: number) => String(+v.toFixed(v >= 10 ? 0 : v >= 1 ? 2 : 4));

export function FeeChart({ history }: { history: Money[] }) {
  const price = useSolUsd();
  const data = history.map((m, i) => ({ day: i, sol: Number(m.lamports) / 1e9 }));
  const max = niceMax(Math.max(...data.map((d) => d.sol), 0));
  const tip = (v: number) => `${solTick(v)} sol${price ? ` ${approxUsd(v * price)}` : ''}`;
  const n = data.length;
  const labelAt = (i: number) => (i === n - 1 ? 'today' : `${n - i} days ago`);
  return (
    <div className="chart" data-testid="fee-chart">
      <ChartContainer config={config}>
        <BarChart data={data} margin={{ top: 8, right: 0, bottom: 0, left: 0 }} barCategoryGap="14%" accessibilityLayer role="img" aria-label="creator fees per day, last 30 days">
          <XAxis dataKey="day" tickLine={false} axisLine={false} ticks={[0, 10, 20, n - 1].filter((t) => t < n)} tick={<XTick last={n - 1} label={labelAt} />} interval={0} padding={{ left: 4 }} />
          <YAxis width={44} tickLine={false} axisLine={false} ticks={[0, max / 2, max]} domain={[0, max]} tickFormatter={(v: number) => solTick(v)} tick={tick} />
          <Tooltip
            cursor={{ fill: 'rgba(34,224,138,.07)' }}
            contentStyle={{
              background: '#0b0f17',
              border: '1px solid #28344a',
              borderRadius: 4,
              boxShadow: '0 10px 26px rgba(0, 0, 0, 0.5)',
              fontFamily: 'IBM Plex Mono',
              fontSize: 12,
              padding: '8px 10px',
            }}
            labelFormatter={(d) => labelAt(Number(d))}
            formatter={(v) => [tip(Number(v)), '']}
            separator=""
            itemStyle={{ color: '#eef2f8', fontWeight: 700 }}
            labelStyle={{ color: '#9aa5ba', marginBottom: 2 }}
          />
          {[0, max / 2, max].map((v) => (
            <ReferenceLine key={v} y={v} stroke="#1b2333" strokeDasharray={v === 0 ? undefined : '3 3'} ifOverflow="extendDomain" />
          ))}
          <Bar dataKey="sol" isAnimationActive={false} fill="var(--color-fees)" radius={[2, 2, 0, 0]}>
            {data.map((d, i) => (
              <Cell key={d.day} fill={i === n - 1 ? '#22e08a' : '#1b734c'} />
            ))}
          </Bar>
        </BarChart>
      </ChartContainer>
    </div>
  );
}
