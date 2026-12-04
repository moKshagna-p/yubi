**Submission Header:** Problem 3 – Adversarial Market-Making Agent
**Candidate Name:** _[Full Name]_
**Institution & Roll Identifier:** _[VIT | Roll Number]_
**GitHub Repository Link:** https://github.com/moKshagna-p/yubi
**Target Commit Hash:** _[SHA]_

## 1. Problem Definition
A market maker quotes a bid and an ask and earns the spread from ordinary traders. Informed traders trade only when the price is about to move through our quote, so each such fill loses (adverse selection). The agent must profit from ordinary flow, lose little to toxic flow, and respect an inventory limit.

## 2. Solution Approach with Use Case
Before each event the agent quotes from past information only:

- **Width** = 2 ticks + 1.5 × an exponential average of absolute moves; volatility signals informed flow.
- **Skew**: quotes shift one tick per 3 lots against inventory.
- **Hard cap**: no quote that could take inventory past ±12 lots.

Use case: calm markets get 3–4 tick quotes; during 5–9 tick bursts width reaches about 9 ticks, so informed traders cannot profit.

## 3. User Interface Design
React dashboard (shadcn/ui, RareUI, TradingView Lightweight Charts). Changing order flow, baseline, seed, informed share or jump size instantly recomputes P&L and inventory charts, KPI cards and a 500-seed held-out table.

## 4. System Architecture & Technical Approach
- `quoting.ts`: the strategy, two pure functions.
- `replay.ts`: seeded simulator (LCG, identical on every machine). Mixed flow switches regimes via a Markov chain; informed share and jump size are hidden from the strategy. All strategies face identical orders.
- `scripts/quote-agent.mjs`: the strategy as a process over line-delimited JSON (tick in, quote out); reconciles every fill and halts on any inconsistency.
- `scripts/benchmark.mjs`: the held-out evaluation printed by `make run`.

## 5. Invariants, Concurrency & Edge Conditions
`pnpm test` gates the Docker build:
- Same seed gives identical results; different seeds diverge.
- |inventory| ≤ 12 always; at most one lot per event; fills equal inventory changes.
- P&L equals cash + inventory × mid; drawdown matches a recomputation from the P&L path.
- Unseen seeds, four perturbed markets: adaptive beats the 2-tick spread on mean P&L, win rate and drawdown, and the 4-tick spread on drawdown and worst run (≥1.5× its mean/σ outside toxic flow).
- The 4-tick width is re-derived from tuning seeds; the toxic-flow formula matches the simulator.
- Agent process: rejects malformed JSON, skipped ticks, invalid prices, inventory past the cap, fills at unquoted prices and unreconciled inventory, emitting nothing after a bad message.

Concurrency: one sequential session per agent; replays share no state.

## 6. Empirical Benchmarks & Performance Metrics
Seeds 5000–5999 (tuned on 1000–1499); 360 one-lot orders per run; no fees or latency; P&L in ticks. Baselines: the tightest spread (2 ticks) and the most profitable fixed width on tuning seeds (4). Adaptive / 2-tick / 4-tick:

| Market | Flow | Mean P&L | Mean/σ | Max drawdown |
|---|---|---|---|---|
| Default | Mixed | 367 / 207 / 403 | 2.6 / 0.5 / 1.0 | 731 / 2,325 / 2,424 |
| Default | Quiet | 614 / 522 / 632 | 9.9 / 3.1 / 3.9 | 111 / 400 / 371 |
| Default | Toxic | −4 / −738 / −292 | 0.0 / −1.0 / −0.4 | 825 / 4,414 / 4,012 |
| 90% informed | Toxic | −26 / −1,072 / −560 | −0.2 / −1.4 / −0.7 | 748 / 4,455 / 4,069 |

The 4-tick spread earns about 5% more outside toxic flow, with 2.5× worse mean/σ and 3× deeper drawdowns: our edge is risk, not raw profit. 22,000 replays run in 0.6 s.

## 7. Trade-Off Analysis & Scalability Limits
- **Rules over learning.** Two explainable parameters are hard to overfit; a learned policy would overfit the simulator.
- **Breaking even is optimal under toxic flow.** Ordinary fills earn width w; informed fills lose |move| − w. Expected P&L per order is −2.16 at w=2, −0.87 at w=4 and 0 only at w≥9: no width profits, so stepping back is the best response.
- **Simplified microstructure.** No queue position, latency, fees or multi-lot orders.
- **Live venue unverified.** No protocol is published; the agent needs only an adapter.

## 8. AI Assistance Audit Log
Tools: OpenAI Codex, Claude Code.
- **Tests silently skipped.** The AI's script ran only the agent test. `pnpm test` covers both and gates the build.
- **Strawman baseline.** Testing wider fixed spreads showed a 4-tick spread out-earned the agent; we added it as a baseline and restated the claim as risk-adjusted.
- **Misleading parameter sweep.** An AI-written sweep reported identical results for five multipliers because Node's module cache reused the first strategy. With unique paths, stress loss fell from −92 to −4.
- **Theme collision.** shadcn's `muted` token overrode our text colour; caught in diff review.
