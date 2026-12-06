# Submission checklist

Audited against all four pages of **VIT X Yubi Assignment (1).pdf**, titled *Yubi Engineering Campus Challenge: Guidelines & Protocol*. Scope is Problem 3. Checked boxes mean evidence exists; unchecked boxes remain open. Final repeated ARM64/AMD64 cold verification remains open; older revision timings do not certify the current Dockerfile.

## Problem selection and submission protocol — PDF pages 1–2

- [x] Select one problem: **3 – Adversarial Market-Making Agent**. Problems 1, 2, 4 and 5 are alternatives, not additional deliverables. Problem 1 is preserved separately on `feat/bond-pricing-engine`.
- [x] Show profitable ordinary-flow quoting and adverse-selection/risk evidence: unseen-seed mixed/quiet results, toxic-flow comparisons and inventory/drawdown measurements in [PERFORMANCE.md](../PERFORMANCE.md). Simulator results do not promise live profit or profitability in every regime.
- [x] Candidate name and roll number supplied: **Mokshagna Reddy | 23BCE1997**.
- [x] Institution supplied: **Vellore Institute Of Technology Chennai**.
- [x] Selected problem identifier/title appear in README and SUBMISSION.
- [x] GitHub URL supplied: [moKshagna-p/yubi](https://github.com/moKshagna-p/yubi).
- [x] PDF cutoff is Sunday, 5 PM IST. The candidate confirmed our stricter working deadline: **Sunday, 6 December 2026, 2:00 PM IST**.
- [x] Reviewer-access ownership confirmed: the **company will arrange access**, per the candidate. No sharing or visibility changes performed.
- [ ] Company/reviewer confirms the private repository is accessible to the designated reviewers. Repository is currently private; access is not independently verified.
- [x] Freeze the tested implementation before the cutoff: `5c4f94bb9d4cf3c84cb94e3216c88b3832bffb86`. The user explicitly authorized multiple commits and a push. The subsequent documentation snapshot retains identical application inputs; its final SHA is supplied for the coordinator submission.
- [x] `SUBMISSION.md` explicitly records the frozen target `1a2175d0ba80cbc07cecff8b668a8d89e41b9d94`, matching the coordinator submission. This metadata-only documentation correction follows the frozen snapshot; it does not change the selected target or application inputs.
- [ ] Send the repository URL, frozen SHA, full name/roll and problem identifier/title to the assigned campus coordinator before the cutoff. No coordinator message has been sent by this work.
- [ ] After submission, retain the submitted branch/commit without post-deadline pushes. The user authorized the pre-deadline commit/push sequence; no post-deadline updates are authorized.
- [ ] Official tournament/leaderboard/live-final integration: PDF says Problem 3 entrants participate automatically; venue specification/SDK, sandbox and live opposing-agent compatibility remain unavailable/unverified.

## Repository architecture and technical mandates — PDF page 2

- [x] Root `README.md` explains architecture, execution flow and run commands.
- [x] Root `SUBMISSION.md` follows the required report template.
- [x] Root production `Dockerfile` and pinned `Cargo.lock`/`web/pnpm-lock.yaml` exist.
- [x] Modular `src/` separates domain logic, stdio validation and Wasm adapters; see [architecture](architecture.md).
- [x] Automated `tests/` cover unit, edge, protocol, invariant, parity and benchmark behavior.
- [x] One-command routine is documented: `make run` builds, tests, evaluates sample data and serves the dashboard; `PORT` changes only host binding.
- [ ] Current Rust-only AMD64 cold initialization: compiler/tool/package downloads, 16 Rust unit/invariant/UI-state tests, nine native integration tests, required native benchmark, Wasm dashboard compilation, image load and runtime checks. The user approved retaining the original 95 shared tests as optional checks; with three new default-policy parity checks, all 98 pass without skips. The last pre-integration cold AMD64 run passed functionality in 365.719 seconds, exceeding 180; final-source cold timing remains open. Repeated timing and exact cold `make run` remain unverified; older images do not certify this source.
- [x] Direct Rust/JS dependency versions, Cargo/pnpm lockfiles, Rust/Node/pnpm versions, base-image digests and tool archive checksums are pinned. CI action references use commit SHAs. Frozen installs and checksum failures stop the build.
- [x] Invariant evidence covers ±12 inventory bounds, one-lot fills, cash/inventory/P&L reconciliation, drawdown identities and full Rust/Wasm/TypeScript parity.
- [x] Input and recovery checks cover framing limits, fragmented UTF-8, LF/CRLF, invalid/nonfinite JSON, sequence/fill rejection, price boundaries, both inventory caps and fresh-process recovery.
- [x] Causality and ownership checks cover completed-event quotes, future-independent prefixes, owned Wasm buffers, bounded/stale estimators, delayed cancel/fill races and effective-plus-pending risk reservations.
- [x] Out-of-sample/adversarial offline checks cover disjoint tuning/evaluation seeds, quiet/mixed/toxic regimes, perturbed informed share/jumps, extreme settings and paired baseline comparisons. No finalist/final-seed retuning was performed for Docker testing.
- [ ] Official unseen feeds and live opposing agents: local mock stress tests are evidence for offline behavior; actual venue compatibility requires the company-provided interface/sandbox.
- [x] Rust rewrite local checks: 25 native Rust checks, all 98 optional shared tests, native/Wasm Clippy, formatting, Rust dashboard assembly and preserved React build/lint pass. `make lint-reference` retains web lint.
- [x] Final-source AMD64 cached build/tests/runtime verification passed with 16+9 Rust checks, default/incumbent fixtures, selected benchmark and HTTP/Wasm assets. Integrated-browser checks of the packaged app passed nine independent TypeScript cases and keyboard/mobile checks. This is functional evidence, not cold timing. Earlier images passed actual ELF-machine checks, target Rust tests/agents and Nginx execution via QEMU; compiler and Node run natively on ARM64. This establishes target compatibility, not native AMD64 throughput.

## Report schema and contents — PDF page 3

- [x] Entire `SUBMISSION.md` is under the strict **800-word** limit (word count rechecked before handback).
- [x] Header contains problem number/title, full name, institution/roll and repository URL. Frozen commit field remains separately open above.
- [x] **1. Problem Definition:** objective, adverse-selection losses, inventory exposure and limitations described.
- [x] **2. Solution Approach with use case:** numbered user workflow, quote rule, inventory skew and width/fill-risk rationale described.
- [x] **3. User Interface Design:** Rust/Wasm controls, KPI/charts, comparison, loading-error behavior and optional mock venue described.
- [x] **4. System Architecture & Technical Approach:** domain formulation, modules, seeded generator, sequential runtime, shared Rust/Wasm math and independent oracle described; packed numeric transfer and workload measurements justify the data boundary.
- [x] **5. Invariants, Concurrency & Edge Conditions:** risk/ledger guarantees, sequential session ownership, no shared replay state, malformed inputs and adversarial test cases described.
- [x] **6. Empirical Benchmarks & Performance Metrics:** quantitative P&L/risk, latency percentiles and throughput comparisons supplied.
- [x] Environment and baseline assumptions supplied: hardware/OS/tool versions, release/Wasm modes, seeds, workload/sample counts, fixed-width baselines, timing scope and historical no-fee/no-latency assumptions and current synthetic cost/delay/terminal-close assumptions; complete methods and limitations in PERFORMANCE.
- [x] **7. Trade-Off Analysis & Scalability Limits:** mean-return/risk trade-offs, compact transfer, per-quote flushing, 10× bottlenecks and proposed worker/session partitioning described. Bottlenecks at 10× are a stated projection, not a fabricated load measurement.
- [x] **8. AI Assistance Audit Log:** **OpenAI Codex only**, confirmed by the candidate; current audit model identified.
- [x] AI error, diagnosis and fix documented: omitted stronger fixed-width baseline corrected by a width sweep; cached module reuse corrected with unique module paths.

## Evaluation pillars — PDF page 4

- [x] **Correctness & System Invariants (35%):** automated stress/unseen/edge/invariant evidence supplied; official feed/opponent testing remains open above.
- [x] **Software Engineering Rigor & Maintainability (25%):** modular code, pinned setup, documentation and repeatable automated checks supplied; commit freeze/reviewer access remain open above.
- [x] **Performance Optimization & Quantitative Depth (20%):** matched baselines, repeated benchmark passes, full-result timing scope, percentiles and held-out risk/generalization evidence supplied. Frozen strategy finalist failed risk/runtime gates and remains unpromoted on evidence; the user explicitly selected it as default on 6 December.
- [ ] **Technical Defense & Architectural Mastery (20%):** candidate must demonstrate implementation knowledge, defend trade-offs and adapt to changed constraints live. The previously requested tutoring/defense practice has not started; automated tests cannot certify personal mastery.

## Additional assurance limits

- [ ] Independent technical/domain review remains outstanding; subagents/delegation were not authorized. Self-review does not satisfy independent review.
- [x] Existing unrelated containers/volumes and protected Git refs preserved; no VM resize, live order, PR, coordinator message or repository-sharing change performed. Commits and the push were explicitly authorized separately.

A Git push is not a coordinator submission. Unchecked external/freeze/defense items must be resolved by their owners before calling the entire submission complete.
