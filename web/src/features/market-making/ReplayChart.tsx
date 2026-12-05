import { useEffect, useRef } from 'react'
import { ColorType, CrosshairMode, LineSeries, LineStyle, LineType, createChart, type IChartApi, type IPriceLine, type ISeriesApi, type UTCTimestamp } from 'lightweight-charts'

export type Point = { event: number; adaptive: number; baseline: number }

const GREEN = '#3ddc97'
const GREY = '#8f8f8f'
const toSeries = (points: Point[], key: 'adaptive' | 'baseline') => points.map(p => ({ time: p.event as UTCTimestamp, value: p[key] }))

/** Two-line replay chart (TradingView Lightweight Charts). The x axis is the order number. */
export function ReplayChart({ points, limit, label }: { points: Point[]; limit?: number; label: string }) {
  const el = useRef<HTMLDivElement>(null)
  const api = useRef<{ chart: IChartApi; adaptive: ISeriesApi<'Line'>; baseline: ISeriesApi<'Line'>; lines: IPriceLine[] } | null>(null)

  useEffect(() => {
    const chart = createChart(el.current!, {
      autoSize: true,
      layout: { background: { type: ColorType.Solid, color: 'transparent' }, textColor: '#707070', fontFamily: '"Geist Mono Variable", ui-monospace, monospace', fontSize: 11, attributionLogo: false /* credited in the page footer, as the licence allows */ },
      grid: { vertLines: { visible: false }, horzLines: { color: '#161616' } },
      rightPriceScale: { borderVisible: false, scaleMargins: { top: 0.1, bottom: 0.1 } },
      timeScale: {
        borderVisible: false,
        fixLeftEdge: true,
        fixRightEdge: true,
        lockVisibleTimeRangeOnResize: true,
        tickMarkFormatter: (t: number) => String(t),
      },
      localization: { timeFormatter: (t: number) => `Order ${t}`, priceFormatter: (v: number) => Math.round(v).toLocaleString('en-IN') },
      crosshair: {
        mode: CrosshairMode.Magnet,
        vertLine: { color: '#3a3a3a', labelBackgroundColor: '#1f1f1f', style: LineStyle.Solid },
        horzLine: { color: '#3a3a3a', labelBackgroundColor: '#1f1f1f', style: LineStyle.Solid },
      },
      handleScroll: false,
      handleScale: false,
    })
    // Whole-number ticks: the formatter rounds, so fractional ticks (2.5, 7.5) would print as wrong labels.
    const priceFormat = { type: 'price' as const, precision: 0, minMove: 1 }
    const baseline = chart.addSeries(LineSeries, { priceFormat, color: GREY, lineWidth: 1, lineStyle: LineStyle.Dashed, priceLineVisible: false, lastValueVisible: false, crosshairMarkerRadius: 3 })
    const adaptive = chart.addSeries(LineSeries, { priceFormat, color: GREEN, lineWidth: 2, priceLineVisible: false, lastValueVisible: false, crosshairMarkerRadius: 4 })
    api.current = { chart, adaptive, baseline, lines: [] }
    return () => { chart.remove(); api.current = null }
  }, [])

  useEffect(() => {
    const a = api.current
    if (!a) return
    a.adaptive.setData(toSeries(points, 'adaptive'))
    a.baseline.setData(toSeries(points, 'baseline'))
    for (const line of a.lines) a.adaptive.removePriceLine(line)
    const fixed = limit ? () => ({ priceRange: { minValue: -limit, maxValue: limit } }) : undefined
    // Inventory changes in whole lots, so draw it as steps rather than diagonal lines.
    const lineType = limit ? LineType.WithSteps : LineType.Simple
    a.adaptive.applyOptions({ autoscaleInfoProvider: fixed, lineType })
    a.baseline.applyOptions({ autoscaleInfoProvider: fixed, lineType })
    // The library may space ticks by 2.5 lots, which cannot label cleanly. For inventory, hide its ticks
    // and draw our own every 4 lots, with the ±cap in red. Latest values live in the legend, not on the axis.
    a.chart.applyOptions({
      grid: { horzLines: { visible: !limit } },
      localization: { tickmarksPriceFormatter: limit ? (prices: number[]) => prices.map(() => '') : null },
    })
    const tick = (price: number, cap: boolean) => a.adaptive.createPriceLine({
      price, lineWidth: 1, lineStyle: cap ? LineStyle.Dotted : LineStyle.Solid, color: cap ? '#f8717188' : price === 0 ? '#2a2a2a' : '#161616',
      axisLabelVisible: true, axisLabelColor: 'transparent', axisLabelTextColor: cap ? '#f87171' : '#707070', title: cap ? 'cap' : '',
    })
    a.lines = limit
      ? Array.from({ length: Math.floor(limit / 2) + 1 }, (_, i) => -limit + i * 4).filter(p => p <= limit).map(price => tick(price, Math.abs(price) === limit))
      : [a.adaptive.createPriceLine({ price: 0, color: '#2a2a2a', lineWidth: 1, lineStyle: LineStyle.Solid, axisLabelVisible: false })]
    a.chart.timeScale().fitContent()
  }, [points, limit])

  return <div ref={el} role="img" aria-label={label} className="h-full w-full" />
}
