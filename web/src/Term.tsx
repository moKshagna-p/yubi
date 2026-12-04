import { useId, type ReactNode } from 'react'

// Plain-language definitions, matched to how the engine computes each number.
const GLOSSARY = {
  'Clean price': 'Quoted price per 100 face, without accrued interest. Bonds trade on clean price so the quote does not jump on coupon dates.',
  'Dirty price': 'Clean price plus accrued interest: what the buyer pays per 100 face. It equals the present value of the remaining cash flows.',
  'Accrued interest': 'Coupon earned by the seller since the last coupon date, measured with the bond\'s day count. Negative when the bond trades ex-coupon.',
  'Yield to maturity': 'The single rate, compounded once per coupon period, that discounts every remaining cash flow to the dirty price.',
  'Yield to worst': 'The lowest yield over maturity and every call date. Issuers call when it suits them, so this is the yield a buyer can count on.',
  'Yield to call': 'Yield assuming the issuer redeems the bond at the call price on this call date.',
  'Modified duration': 'Percentage change in dirty price for a 1-point change in yield. 6.5 means a 1bp rise in yield costs about 0.065% of the price.',
  'Macaulay duration': 'Present-value-weighted average time to the cash flows, in years. Modified duration is Macaulay divided by (1 + y/f).',
  Convexity: 'How much duration itself changes as yield moves. Higher convexity means the price falls less when yields rise and gains more when they fall.',
  DV01: 'Dollar value of one basis point: how much the dirty price per 100 face rises when the yield falls by 0.01%.',
  'Z-spread': 'Constant spread, in basis points, added to every point of the fitted sovereign zero curve so the discounted cash flows match the bond\'s dirty price. It measures credit and liquidity premium.',
  'Price elasticity to yield': '% change in price for a 1% (relative) change in yield. Equals minus modified duration times yield.',
  'Ex-coupon': 'Inside the ex-coupon window the next coupon is paid to the holder on record, not the buyer, so accrued interest turns negative.',
  'Odd period': 'A first coupon period that is shorter or longer than a regular one (a stub). Accrual uses ICMA notional periods.',
  'Nelson-Siegel': 'A four-parameter zero curve: level, slope, curvature and a decay time. Smooth, hard to overfit, and the standard choice for sovereign curves.',
  RMSE: 'Root mean square yield error between the fitted curve and the sovereign bonds that built it.',
  'Fill probability': 'Chance the client trades at a given markup, from a logistic regression on past requests for quote.',
  'Log-odds': 'The logit coefficient: each extra basis point of markup shifts ln(p / (1 − p)) by this amount.',
  'Demand elasticity': '% change in filled size for a 1% change in price over fair value, estimated by log-log regression.',
} as const

export type TermName = keyof typeof GLOSSARY

/** A term with a dotted underline that explains itself on hover, focus or tap. */
export function Term({ name, children }: { name: TermName; children?: ReactNode }) {
  return <Tip title={name} text={GLOSSARY[name]}>{children ?? name}</Tip>
}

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
