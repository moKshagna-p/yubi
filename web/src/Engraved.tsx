// Price-yield curve drawn the way bond certificates are engraved: a bundle of
// fine offset strokes. The marker shows where the bond is priced right now.
type Props = { points: { yield_pct: number; clean: number }[]; current: { yield_pct: number; clean: number } }

const W = 720, H = 300, PAD = { l: 56, r: 16, t: 16, b: 36 }

export function Engraved({ points, current }: Props) {
  if (points.length < 2) return null
  const xs = points.map(p => p.yield_pct), ys = points.map(p => p.clean)
  const x0 = Math.min(...xs), x1 = Math.max(...xs)
  const y0 = Math.min(...ys), y1 = Math.max(...ys)
  const sx = (x: number) => PAD.l + ((x - x0) / (x1 - x0)) * (W - PAD.l - PAD.r)
  const sy = (y: number) => PAD.t + (1 - (y - y0) / (y1 - y0 || 1)) * (H - PAD.t - PAD.b)
  const path = (dy: number) => points.map((p, i) => `${i ? 'L' : 'M'}${sx(p.yield_pct).toFixed(2)},${(sy(p.clean) + dy).toFixed(2)}`).join('')
  const strokes = Array.from({ length: 9 }, (_, i) => i - 4)
  const ticksX = Array.from({ length: 7 }, (_, i) => x0 + ((x1 - x0) * i) / 6)
  const ticksY = Array.from({ length: 5 }, (_, i) => y0 + ((y1 - y0) * i) / 4)
  const cx = sx(current.yield_pct), cy = sy(current.clean)

  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="draw w-full h-auto" role="img"
      aria-label={`Clean price against yield. Currently ${current.clean.toFixed(4)} at ${current.yield_pct.toFixed(4)}%`}>
      {ticksY.map(t => (
        <g key={t}>
          <line x1={PAD.l} x2={W - PAD.r} y1={sy(t)} y2={sy(t)} stroke="var(--color-rule)" strokeWidth="1" />
          <text x={PAD.l - 8} y={sy(t) + 4} textAnchor="end" fontSize="11" fill="var(--color-muted)">{t.toFixed(2)}</text>
        </g>
      ))}
      {ticksX.map(t => (
        <text key={t} x={sx(t)} y={H - 12} textAnchor="middle" fontSize="11" fill="var(--color-muted)">{t.toFixed(2)}%</text>
      ))}
      {strokes.map(k => (
        <path key={k} className="engraved" d={path(k * 2.2)} fill="none"
          stroke={k === 0 ? 'var(--color-ink)' : 'var(--color-engrave)'}
          strokeOpacity={k === 0 ? 1 : 0.55 - Math.abs(k) * 0.1} strokeWidth={k === 0 ? 1.8 : 0.7} />
      ))}
      <line x1={cx} x2={cx} y1={PAD.t} y2={H - PAD.b} stroke="var(--color-ink)" strokeDasharray="2 4" strokeWidth="1" />
      <circle cx={cx} cy={cy} r="9" fill="none" stroke="var(--color-ink)" strokeWidth="1" />
      <circle cx={cx} cy={cy} r="3.5" fill="var(--color-ink)" />
    </svg>
  )
}
