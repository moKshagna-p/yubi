# Submission checklist

Scope: Problem 3 and the applicable repository/submission requirements from the four-page assignment brief. Problem 1 is preserved on [`feat/bond-pricing-engine`](https://github.com/moKshagna-p/yubi/tree/feat/bond-pricing-engine).

| Requirement | Evidence / status |
|---|---|
| Selected identifier and title | Problem 3 – Adversarial Market-Making Agent, in README and SUBMISSION |
| Candidate identity | Mokshagna Reddy; Vellore Institute Of Technology Chennai; 23BCE1997 |
| Modular source and tests | Root Rust crate in `src/`, web app in `web/`, invariant/parity/protocol tests in `tests/` |
| Architecture and execution flow | [Architecture](architecture.md) and [README](../README.md) |
| One-command execution | `make run` builds, tests, evaluates and serves the dashboard |
| End-to-end startup within three minutes | **Unverified:** full image build blocked by the current machine's full Docker VM disk; cold Wasm CLI installation also takes time |
| Dependency pinning | Cargo.lock, pnpm-lock.yaml, Rust/Node version files, exact wasm-bindgen CLI and image digests |
| Invariants and adversarial generalization | Test suite, unseen seeds, four market configurations plus extreme settings, sequence/fill/framing rejection |
| Empirical performance and assumptions | [PERFORMANCE.md](../PERFORMANCE.md), committed PNGs and JSON summaries |
| Eight-section report, ≤800 words | [SUBMISSION.md](../SUBMISSION.md); checked before delivery |
| AI assistance audit | Recorded utilities, known current model, and concrete diagnosis/fixes in section 8; earlier session model versions still require confirmation |
| Reviewer access | Repository is private; confirm designated reviewer access or explicitly choose a visibility change |
| Frozen target commit | Supply the final exact SHA with the repository URL to the coordinator. The report/hash convention remains unresolved because a file cannot embed the hash of its own containing commit; do not submit an earlier SHA that omits later fixes |
| Sunday, 5:00 PM IST cutoff | Brief gives no calendar date; confirm the applicable Sunday. Do not push the submitted branch after its cutoff |
| Official tournament | Automatic Problem 3 entry is described by the brief; actual compatibility/reconnect/resync/cancellation needs the official spec/SDK and sandbox |
| Independent review | Outstanding; delegation was not authorized |

A Git push is not a coordinator submission. No coordinator message, reviewer-sharing change, repository visibility change or live order is performed by this work.
