**Submission Header:** Problem 1 – High-Precision Bond Pricing Engine
**Candidate Name:** _[Full Name]_
**Institution & Roll Identifier:** _[VIT | Roll Number]_
**GitHub Repository Link:** https://github.com/moKshagna-p/yubi
**Target Commit Hash:** _[SHA]_

## 1. Problem Definition
Turn a term sheet and a quote into a price that settles to the paisa: identical on every machine, true to market conventions (day counts, stubs, holidays, ex-coupon, amortisation, calls), fast enough to reprice a book every tick. "Elasticity" means both price sensitivity to yield and client demand versus quoted price.

## 2. Solution Approach with Use Case
1. A dealer enters a term sheet, picks a preset (G-Sec, SDL, SEBI corporate, UST, gilt, Eurobond), and types a yield or price.
2. It returns prices, accrued, yields to maturity and worst, risk, cash flows and exact settlement.
3. For a book, uploaded quotes are cleaned, a sovereign curve is fitted, and each bond gets a Z-spread.
4. From RFQ history the engine estimates fill probability and size elasticity, then recommends a markup.

Trade-off: float64 analytics (1e-13 relative error) with `Decimal` only at settlement. Exact arithmetic everywhere would cost about 100× throughput for no measurable gain.

## 3. User Interface Design
React dashboard: live pricing with price-yield curve and settlement; market valuation with fitted curve, filterable securities table, rejected quotes and CSV upload; a markup slider over the fill curve; a live QuantLib benchmark.

## 4. System Architecture & Technical Approach
- P = Σ CFᵢ(1+y/f)^−eᵢ, where eᵢ counts coupon periods on unadjusted dates; the first fraction is DSC = E − A (SIFMA). Stubs use ICMA notional periods anchored on maturity.
- **Build once, price many.** Cash flows are built once per (bond, settlement date) into a padded N×M matrix. One NumPy kernel serves 1 or 10⁶ bonds; fixed-order row sums make padding bit-exact.
- **Yield solving.** Vectorised Newton, guarded by a bisection bracket (P is monotone and convex); about 9 iterations per chunk.
- **Curve.** Nelson-Siegel fitted by Gauss-Newton on duration-weighted errors over a fixed tau grid (deterministic).
- **Demand.** OLS of ln(filled/requested) on ln(P/fair) with HC1 errors, plus an IRLS fill logit; the markup maximises markup × Pr(fill).

## 5. Invariants, Concurrency & Edge Conditions
- Parity with QuantLib on 1,500 random bonds, amortising bonds included: price within 1e-9, accrued within 1e-10.
- Yield ⇄ price round trip within 1e-9.
- Price strictly decreasing and convex in yield.
- Batch output bit-identical to scalar; reports identical on macOS and Linux.
- Par at coupon dates. Yield to worst ≤ yield to maturity. Principal sums to par.
- Settlement amounts are exact decimals.

Concurrency: bonds and cash flows are immutable and the kernel is pure, so API threads share no mutable state and chunks can run in parallel without changing results.

Edge cases: stubs, 31st and month-end rolls, February under 30/360 US, ex-coupon, zero coupons, negative yields; fat-finger, stale, crossed, negative or unknown quotes (422 with a reason).

Out-of-sample seeds: 100% precision and recall on bad quotes, curves within 10bp, 95% elasticity intervals covering the truth in 97.5% of 40 markets.

## 6. Empirical Benchmarks & Performance Metrics
Docker, Apple M-series aarch64, Python 3.12.12, NumPy 2.5.5, one thread, 100,000 random bonds:

| Operation | Engine | QuantLib 1.44 | Speed-up |
|---|---|---|---|
| Price from yield | 3.9M bonds/s | 142k | 27.7× |
| Yield from price | 332k bonds/s | 19.5k | 17.0× |
| Full risk | 2.7M bonds/s | – | – |
| Single bond, end to end | p50 83 µs, p99 306 µs | – | – |

Largest gap to QuantLib: 7.7e-13. Curve RMSE: 0.35bp (India), 0.28bp (US). Full pipeline plus benchmark: 21s.

## 7. Trade-Off Analysis & Scalability Limits
- **NumPy over Rust:** the hot path is already vectorised C; Rust adds build risk for about 2–3×.
- **Dense padding** wastes memory on mixed tenors; sorting by flow count limits it.
- **At 10× (1M bonds)** the bottleneck is building cash flows in Python (125µs per bond, about 2 minutes per settlement roll). Fix: shift exponents day to day, vectorise schedules, shard chunks across processes.

## 8. AI Assistance Audit Log
Tool: Claude Code (Claude Opus 5.5); conventions checked against QuantLib and SIFMA.
- **First-period exponent.** The AI used yf(settle, next coupon). QuantLib parity failed on 31st-of-month settlements because 30/360 is not additive. Fixed to DSC = E − A.
- **Solver bracket collapse.** Float noise at the root flipped the sign of the price error, collapsing the bracket and forcing bisection jumps: 26 iterations instead of 9. Fixed by freezing converged rows.
- **Hidden nondeterminism.** NumPy's pairwise `sum` regroups by row length, so padding changed the last bit. Fixed-order accumulation; tests require exact equality.
- **Elasticity design.** Regressing raw quantity let ticket size swamp the price signal (R² 0.007). Normalising by requested size gave R² 0.44.
