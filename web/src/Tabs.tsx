import type { KeyboardEvent } from 'react'

// WAI-ARIA tabs with roving focus: arrow keys, Home and End move between tabs and select them.
// The matching panel must be <div role="tabpanel" {...panelProps(prefix, value)}>.
type Props<T extends string> = {
  prefix: string
  label: string
  tabs: readonly { id: T; label: string }[]
  value: T
  onChange: (id: T) => void
  className: string
  tabClass: (selected: boolean) => string
}

export function Tabs<T extends string>({ prefix, label, tabs, value, onChange, className, tabClass }: Props<T>) {
  const onKey = (e: KeyboardEvent<HTMLButtonElement>) => {
    const i = tabs.findIndex(t => t.id === value), n = tabs.length
    const j = { ArrowRight: (i + 1) % n, ArrowLeft: (i - 1 + n) % n, Home: 0, End: n - 1 }[e.key]
    if (j === undefined) return
    e.preventDefault()
    onChange(tabs[j].id)
    document.getElementById(`${prefix}-tab-${tabs[j].id}`)?.focus()
  }
  return (
    <div role="tablist" aria-label={label} className={className}>
      {tabs.map(t => (
        <button key={t.id} id={`${prefix}-tab-${t.id}`} type="button" role="tab" aria-selected={t.id === value}
          aria-controls={`${prefix}-panel`} tabIndex={t.id === value ? 0 : -1}
          onClick={() => onChange(t.id)} onKeyDown={onKey} className={tabClass(t.id === value)}>
          {t.label}
        </button>
      ))}
    </div>
  )
}

export const panelProps = (prefix: string, value: string) =>
  ({ id: `${prefix}-panel`, 'aria-labelledby': `${prefix}-tab-${value}` }) as const
