import { useId } from 'react'
import { Area, AreaChart, CartesianGrid, ReferenceDot, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { fmt } from './api'

type Point = { yield_pct: number; clean: number }
type Props = { points: Point[]; current: Point }

export function Engraved({ points, current }: Props) {
  const fillId = useId()
  if (points.length < 2) return null

  return (
    <div className="h-[clamp(12rem,23vw,17rem)] min-w-0" role="group"
      aria-label={`Price versus yield. Current clean price ${fmt(current.clean)} at ${fmt(current.yield_pct)}% yield.`}>
      <ResponsiveContainer>
        <AreaChart data={points} margin={{ top: 10, right: 22, bottom: 0, left: 0 }}>
          <defs>
            <linearGradient id={fillId} x1="0" x2="0" y1="0" y2="1">
              <stop offset="0%" stopColor="var(--color-engrave)" stopOpacity={0.17} />
              <stop offset="100%" stopColor="var(--color-engrave)" stopOpacity={0.02} />
            </linearGradient>
          </defs>
          <CartesianGrid vertical={false} stroke="var(--color-rule)" strokeDasharray="3 4" />
          <XAxis type="number" dataKey="yield_pct" domain={['dataMin', 'dataMax']} tickCount={6} minTickGap={22}
            tickFormatter={v => `${fmt(v, 2)}%`} tickLine={false} tickMargin={10} axisLine={{ stroke: 'var(--color-rule)' }}
            tick={{ fill: 'var(--color-muted-foreground)', fontSize: 11 }} />
          <YAxis type="number" domain={['auto', 'auto']} tickCount={5} width={48} tickFormatter={v => fmt(v, 1)}
            tickLine={false} axisLine={false} tick={{ fill: 'var(--color-muted-foreground)', fontSize: 11 }} />
          <Tooltip labelFormatter={v => `Yield ${fmt(Number(v), 2)}%`} formatter={v => [fmt(Number(v)), 'Clean price']}
            contentStyle={{ background: 'var(--card)', borderColor: 'var(--border)', borderRadius: 8, fontSize: 12 }} />
          <Area dataKey="clean" type="monotone" stroke="var(--color-engrave)" strokeWidth={2.5}
            fill={`url(#${fillId})`} isAnimationActive={false} />
          <ReferenceLine x={current.yield_pct} stroke="var(--color-engrave)" strokeDasharray="3 4" />
          <ReferenceDot x={current.yield_pct} y={current.clean} r={5} fill="var(--color-engrave)" stroke="white" strokeWidth={2} />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  )
}
