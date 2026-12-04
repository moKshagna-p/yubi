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
- `web/src/quoting.ts` defines the strategy used by the dashboard, replay and TypeScript reference agent.
- `replay.ts`: seeded simulator (LCG, identical on every machine). Mixed flow switches regimes via a Markov chain; informed share and jump size are hidden from the strategy. All strategies face identical orders.
- `rust-agent` is the standalone Rust execution agent. It ports the same EWMA, quote width, inventory skew and fill reconciliation over the existing stdin/stdout protocol.
- `web/scripts/quote-agent.mjs` runs the TypeScript reference over the same mock protocol.
- `scripts/benchmark.mjs`: the held-out evaluation printed by `make run`.

### Local mock venue contract

Send one JSON tick per frame in well-formed UTF-8 without a byte order mark. End every frame with LF or CRLF. A raw CR is valid only as part of the CRLF terminator. The payload limit is 4,096 bytes, counted before UTF-8 decoding and excluding the terminator. A stream that exceeds the limit fails even while stdin is open.

JSON supports up to 127 nested objects and arrays, counting the outer object. Strings must decode to Unicode scalar values. Every number must convert to a finite IEEE 754 binary64 value, including numbers in extra fields and fields overwritten by duplicate keys.

Each sequential session starts at zero inventory. `seq` starts at 1 and increments by 1. `mid` is an integer from 1 to 1,000,000,000 ticks. `inventory` is the position after the reported fill and must stay within ±12 lots. Use `fill: null` for no fill or `fill: { "side": "bid" | "ask", "price": ... }` for a one-lot fill at the price quoted on that side in the previous response.

The process flushes one `{ "type": "quote", "seq": ..., "bid": ..., "ask": ... }` line per accepted tick. A `null` price disables the side. EOF between frames exits successfully. An incomplete frame at EOF or any other invalid input stops the session with exit code 1 and a diagnostic on stderr. Only quotes for preceding valid frames can reach stdout. Parity checks compare parsed quote fields, the rejection reason and the exit status.

Local recovery starts a fresh process with sequence 1, zero inventory and `fill: null`. Sequence, inventory, prior quotes and volatility history belong to the original process. Replay from the start in a fresh process if the mock venue needs to reconstruct that state.

### Build and verify locally

From the repository root with Rust/Cargo 1.94.1, Node 22.17.0 and pnpm. Cargo uses the exact versions in `rust-agent/Cargo.lock`. Add `--offline` to the Cargo build and test commands when the crates are cached.

```sh
cargo build --release --locked --manifest-path rust-agent/Cargo.toml
cargo test --locked --manifest-path rust-agent/Cargo.toml
RUST_QUOTE_AGENT="$PWD/rust-agent/target/release/quote-agent" pnpm -C web test
printf '%s\n' '{"type":"tick","seq":1,"mid":1000,"inventory":0,"fill":null}' \
  | rust-agent/target/release/quote-agent
```

### Walkthrough and execution benchmarks

After building the Rust release binary, start the mock venue and open `http://127.0.0.1:4317/`. Choose either inventory-limit scenario, run the walkthrough, and download the aligned price and latency chart as a PNG. **Run speed test** measures the quiet, stressed, inventory-limit and price-bound workloads. The server listens on loopback and sends ticks to local processes.

```sh
pnpm -C web exec node scripts/mock-venue/server.mjs
```

The command-line benchmarks return JSON. The default quote test measures 100,000 round trips per agent and workload after warm-up. The rejection test measures time to the first stderr diagnostic in 40 warmed sessions per agent and case, and reports process startup separately.

The bounded-load mode runs five sessions per agent and reader profile. Each session warms up for 2,000 ticks and measures 20,000 stressed ticks. The venue offers at most 2,048 ticks in one burst and reads all replies before offering another. The slow reader pauses stdout consumption for 8 ms at the start of each measured burst. Reports include throughput, mean and peak in-flight ticks, and p99 and p99.9 latency. In-flight ticks are those the venue has offered and still awaits. Latency starts at burst submission and includes pipe queueing and time the reader spends paused.

```sh
pnpm -C web exec node --experimental-strip-types --disable-warning=ExperimentalWarning scripts/benchmark-quote-agents.mjs
pnpm -C web exec node --experimental-strip-types --disable-warning=ExperimentalWarning scripts/benchmark-quote-rejections.mjs
mkdir -p .codex/mock-venue-hardening
pnpm -C web exec node --experimental-strip-types --disable-warning=ExperimentalWarning \
  scripts/benchmark-quote-agents.mjs --bounded-load > .codex/mock-venue-hardening/bounded-load.json
```

## 5. Invariants, Concurrency & Edge Conditions
`pnpm test` gates the Docker build:
- Same seed gives identical results; different seeds diverge.
- |inventory| ≤ 12 always; at most one lot per event; fills equal inventory changes.
- P&L equals cash + inventory × mid; drawdown matches a recomputation from the P&L path.
- Unseen seeds, four perturbed markets: adaptive beats the 2-tick spread on mean P&L, win rate and drawdown, and the 4-tick spread on drawdown and worst run (≥1.5× its mean/σ outside toxic flow).
- The 4-tick width is re-derived from tuning seeds; the toxic-flow formula matches the simulator.
- Agent process: rejects malformed JSON, skipped ticks, invalid prices, inventory past the cap, fills at unquoted prices and unreconciled inventory, emitting nothing after a bad message.
- With `RUST_QUOTE_AGENT` set, the same harness checks both agents. It covers a 3,000-tick batch, quiet and stressed traces, price bounds, both inventory limits, negative skew and half-tick width rounding. Wire tests cover fragmented UTF-8 and CRLF, byte limits, incomplete frames, parser parity and rejection with valid input queued behind a bad frame. Recovery tests cover a fresh process after rejection, stale sequence and fill rejection, and quoting and fills in the fresh session. A Rust unit test checks ties and adjacent floating-point values.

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
- **Live venue unverified.** The challenge brief says Problem 3 enters the bonus tournament automatically and describes a head-to-head live final. The Rust binary speaks the repository's local mock protocol. Verifying official Yubi reconnect, resync and cancellation requires the wire specification or SDK and a sandbox.

## 8. AI Assistance Audit Log
Tools: OpenAI Codex, Claude Code.
- **Tests silently skipped.** The AI's script ran only the agent test. `pnpm test` covers both and gates the build.
- **Strawman baseline.** Testing wider fixed spreads showed a 4-tick spread out-earned the agent; we added it as a baseline and restated the claim as risk-adjusted.
- **Misleading parameter sweep.** An AI-written sweep reported identical results for five multipliers because Node's module cache reused the first strategy. With unique paths, stress loss fell from −92 to −4.
- **Theme collision.** shadcn's `muted` token overrode our text colour; caught in diff review.
