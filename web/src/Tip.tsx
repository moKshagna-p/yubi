import { useId, type ReactNode } from 'react'

/** Any label that explains itself on hover, focus or tap, via a native popover (works on touch too). */
export function Tip({ title, text, children, className }: { title: string; text: string; children: ReactNode; className?: string }) {
  const id = 'tip' + useId().replace(/[^\w-]/g, '')
  const toggle = (open: boolean) => {
    const el = document.getElementById(id)
    if (el && el.matches(':popover-open') !== open) el.togglePopover(open)
  }
  const show = () => toggle(true), hide = () => toggle(false)
  return (
    <>
      <button type="button" popoverTarget={id} popoverTargetAction="show" aria-describedby={id}
        onMouseEnter={show} onMouseLeave={hide} onFocus={show} onBlur={hide}
        style={{ anchorName: `--${id}` } as React.CSSProperties}
        className={className ?? 'cursor-help text-left underline decoration-muted-foreground decoration-dotted underline-offset-[3px]'}>
        {children}
      </button>
      <span id={id} popover="auto" role="tooltip" style={{ positionAnchor: `--${id}` } as React.CSSProperties}
        className="tip">
        <strong className="block font-semibold">{title}</strong>{text}
      </span>
    </>
  )
}
