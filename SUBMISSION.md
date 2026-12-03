**Submission Header:** Problem 1 – High-Precision Bond Pricing Engine
**Candidate Name:** _[Full Name]_
**Institution & Roll Identifier:** _[VIT | Roll Number]_
**GitHub Repository Link:** https://github.com/moKshagna-p/yubi
**Target Commit Hash:** _[SHA]_

## 1. Problem Definition
Turn a term sheet and a quote into a price that settles to the paisa. Output is identical on every machine, follows market conventions (day counts, stubs, holidays, ex-coupon, amortisation, calls), and is fast enough to reprice a book on every tick. "Price elasticity of demand" has two readings, both covered: sensitivity to yield (duration, convexity) and client demand versus the quoted price.

## 2. Solution Approach with Use Case
1. A dealer enters a term sheet, picks a preset (G-Sec, SDL, SEBI corporate, UST, US corporate, gilt, Eurobond), and types a yield or a price.
2. The engine returns clean and dirty price, accrued interest, yield to maturity and to worst, risk, the cash-flow schedule, and the exact settlement amount.
3. For a book, uploaded quotes are cleaned, a sovereign curve is fitted, and each bond gets a Z-spread.
4. From RFQ history the engine estimates fill probability and size elasticity, then recommends a markup.

Trade-off: float64 analytics (1e-13 relative error, parity with QuantLib) with `Decimal` only at settlement, where money moves. Exact arithmetic everywhere would cost about 100× throughput for no measurable gain.

## 3. User Interface Design
React dashboard with four views:
- **Price a bond:** live repricing, price-yield curve, cash flows, settlement amount.
- **Market valuation:** fitted curve, sortable securities, rejected quotes with reasons, CSV upload.
- **Client demand:** a markup slider over the fitted fill curve.
- **Performance:** a live benchmark against QuantLib.

## 4. System Architecture & Technical Approach
- P = Σ CFᵢ(1+y/f)^−eᵢ. Here eᵢ counts coupon periods on unadjusted dates, and the first fraction is DSC = E − A (SIFMA). Stubs use ICMA notional periods anchored on maturity.
- **Build once, price many.** Cash flows are built once per (bond, settlement date) and padded into an N×M matrix. One NumPy kernel serves 1 or 10⁶ bonds, so the scalar and batch paths cannot drift apart. Rows sum in a fixed order, so padding never changes a bit.
- **Yield solving.** Vectorised Newton, guarded by a bisection bracket (P is monotone and convex). Converged rows are frozen, giving about 9 iterations per chunk.
- **Curve.** Nelson-Siegel fitted by Gauss-Newton on duration-weighted errors over a fixed tau grid, so the result is deterministic.
- **Demand.** OLS of ln(filled/requested) on ln(P/fair) with HC1 errors, plus a fill logit fitted by IRLS. Markup is set by maximising markup × Pr(fill).

## 5. Invariants, Concurrency & Edge Conditions
Tested invariants:
- Parity with QuantLib on 1,500 random bonds, amortising bonds included: price within 1e-9, accrued within 1e-10.
- Yield ⇄ price round trip within 1e-9.
- Price strictly decreasing and convex in yield.
- Batch output bit-identical to scalar. The report is identical on macOS and Linux.
- Par at coupon dates. Yield to worst ≤ yield to maturity. Principal sums to par.
- Settlement amounts are exact decimals.

Edge cases:
- Term sheets: short and long stubs, 31st and month-end rolls, February under 30/360 US, ex-coupon (negative accrued), zero coupons, negative yields.
- Bad quotes: fat-finger, stale, crossed, negative, unknown ISIN, missing size. Bad input returns 422 with a reason.

Out-of-sample seeds:
- 100% precision and recall on injected bad quotes.
- Curves recovered within 10bp.
- 95% elasticity intervals cover the truth in 97.5% of 40 markets.

## 6. Empirical Benchmarks & Performance Metrics
Docker on Apple M-series (aarch64), Python 3.12.12, NumPy 2.5.5, single thread, 100,000 random bonds:

| Operation | Engine | QuantLib 1.44 | Speed-up |
|---|---|---|---|
| Price from yield | 3.9M bonds/s | 142k | 27.7× |
| Yield from price | 332k bonds/s | 19.5k | 17.0× |
| Full risk | 2.7M bonds/s | – | – |
| Single bond, end to end | p50 83 µs, p99 306 µs | – | – |

Largest gap to QuantLib: 7.7e-13. Curve RMSE: 0.35bp (India), 0.28bp (US). Full pipeline plus benchmark: 21s.

## 7. Trade-Off Analysis & Scalability Limits
- **NumPy over Rust:** the hot path is already vectorised C. Rust would add build risk for roughly 2–3× more speed.
- **Dense padding:** wastes memory on mixed tenors. Sorting by flow count before chunking keeps the waste small.
- **At 10× (1M bonds):**
  - Building cash flows in Python takes 125µs per bond, about 2 minutes per settlement roll. Fix: shift exponents day to day, and vectorise schedule generation.
  - Shard chunks across processes. Rows are independent, so determinism holds.
  - Compact unconverged rows during yield solving.

## 8. AI Assistance Audit Log
Tool: Claude Code (Claude Opus 5.5). Every convention was checked against QuantLib and SIFMA.
- **First-period exponent.** The AI used yf(settle, next coupon). QuantLib parity failed on 31st-of-month settlements because 30/360 is not additive. Fixed to DSC = E − A.
- **Solver bracket collapse.** At the root, floating-point noise flipped the sign of the price error. The bracket collapsed and forced bisection jumps away from the root: 26 iterations instead of 9. Found by tracing iterations. Fixed by freezing converged rows.
- **Hidden nondeterminism.** NumPy's pairwise `sum` regroups by row length, so padding changed the last bit. Replaced with fixed-order accumulation, and the test now requires exact equality.
- **Elasticity design.** The AI regressed raw quantity, and ticket size swamped the price signal (R² 0.007). Normalising by requested size gave R² 0.44. A coverage test proves the intervals are calibrated.
