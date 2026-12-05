"""Render committed measurement summaries; optional documentation tooling only."""
import json
import math
from pathlib import Path

import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
from matplotlib.ticker import FuncFormatter

ROOT = Path(__file__).resolve().parents[2]
DATA = ROOT / "benchmarks/results"
OUT = ROOT / "docs/assets/performance"
COLORS = {"Old Wasm": "#fbbf24", "TypeScript": "#386bea", "Rust Wasm": "#25c7b3", "Rust": "#25c7b3", "Adaptive": "#25c7b3", "Fixed 2": "#386bea", "Fixed 4": "#fbbf24", "Before": "#fbbf24", "After": "#25c7b3"}
plt.rcParams.update({"figure.facecolor": "#090909", "axes.facecolor": "#090909", "text.color": "#ededed", "axes.labelcolor": "#999999", "xtick.color": "#999999", "ytick.color": "#ededed", "font.family": "DejaVu Sans", "font.size": 11, "axes.titlesize": 16, "axes.titleweight": "normal", "savefig.facecolor": "#090909"})


def load(name):
    return json.loads((DATA / name).read_text())


def bars(ax, title, labels, values, unit, decimals=2):
    assert labels and len(labels) == len(values)
    assert all(isinstance(v, (float, int)) and math.isfinite(v) for v in values)
    ax.set_title(title, loc="left", pad=18)
    ax.barh(labels, values, height=0.42, color=[COLORS[x] for x in labels])
    ax.invert_yaxis()
    low, high = min(0, min(values)), max(values)
    span = max(high - low, 1)
    ax.set_xlim(low - (0.08 * span if low < 0 else 0), high + 0.3 * span)
    for row, value in enumerate(values):
        ax.text(value + 0.025 * span, row, f"{value:,.{decimals}f}", va="center", fontsize=12)
    ax.set_xlabel(unit, loc="right", labelpad=8)
    ax.tick_params(axis="both", length=0)
    ax.locator_params(axis="x", nbins=3)
    if max(abs(v) for v in values) >= 100_000:
        ax.xaxis.set_major_formatter(FuncFormatter(lambda value, _: "0" if value == 0 else f"{value / 1_000_000:g}M" if abs(value) >= 1_000_000 else f"{value / 1000:g}k"))
    for spine in ax.spines.values():
        spine.set_visible(False)
    ax.margins(y=0.3)


def save(fig, name, caption):
    fig.text(0.02, 0.02, caption, color="#999999", fontsize=10)
    fig.subplots_adjust(left=0.12, right=0.98, top=0.84, bottom=0.24, wspace=0.42)
    fig.savefig(OUT / name, dpi=180)
    plt.close(fig)


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    replay = load("replay-before-after-repeat.json")["result"]["mixed"]
    labels = ["Old Wasm", "TypeScript", "Rust Wasm"]
    keys = ["JsonWasm", "TypeScript", "RustWasm"]
    fig, axes = plt.subplots(1, 2, figsize=(13, 3.5))
    for ax, metric, title in zip(axes, ["p50", "p99"], ["Full replay median · µs", "Full replay p99 · µs"]):
        bars(ax, title, labels, [replay[k][metric] for k in keys], "µs · lower is better")
    save(fig, "replay-latency.png", "Mixed flow · repeat pass · 10,000 calls per engine · full results and transfer included")

    batch = load("replay-repeat.json")["workloads"]["mixed"]["batch"]
    native = load("native-bounded.json")["summary"]
    fig, axes = plt.subplots(1, 2, figsize=(13, 3.5))
    bars(axes[0], "1,000-run batch · ms", ["TypeScript", "Rust Wasm"], [batch[k]["us"]["p50"] / 1000 for k in ["TypeScript", "RustWasm"]], "ms · lower is better")
    bars(axes[1], "Native throughput · quotes/s", ["TypeScript", "Rust"], [native["burst"][k]["pooled"]["quotesPerSecond"] for k in ["TypeScript", "Rust"]], "quotes/s · higher is better", 0)
    save(fig, "throughput.png", "Left: 32 paired batches · Right: five runs, 20,000 measured ticks/run · different workloads")

    fig, axes = plt.subplots(1, 2, figsize=(13, 3.5))
    for ax, profile, title in zip(axes, ["burst", "slowReader"], ["Continuous reader p99 · ms", "8 ms reader pause p99 · ms"]):
        bars(ax, title, ["TypeScript", "Rust"], [native[profile][k]["pooled"]["latency"]["p99"] / 1000 for k in ["TypeScript", "Rust"]], "ms · lower is better")
    save(fig, "backpressure.png", "Five runs · bursts ≤2,048 outstanding ticks · latency includes queueing and reader pauses")

    encoder = load("native-encoder-summary.json")["burst"]
    variants = [encoder["quote-agent-before"], encoder["quote-agent-after"]]
    fig, axes = plt.subplots(1, 2, figsize=(13, 3.5))
    bars(axes[0], "Rust encoder · quotes/s", ["Before", "After"], [row["medianQuotesPerSecond"] for row in variants], "quotes/s · higher is better", 0)
    bars(axes[1], "Rust encoder p99 · ms", ["Before", "After"], [row["medianP99Us"] / 1000 for row in variants], "ms · lower is better")
    save(fig, "native-encoder.png", "Continuous reader · medians of 32 runs · alternating paired order · paused-reader regressions reported separately")

    strategy = load("strategy.json")
    mixed = next(row for row in strategy["rows"] if row["market"] == "default" and row["scenario"] == "mixed")
    result = [mixed["naive"]["adaptive"], mixed["naive"]["baseline"], mixed["best"]["baseline"]]
    fig, axes = plt.subplots(1, 2, figsize=(13, 3.5))
    for ax, metric, title, unit in [(axes[0], "mean", "Mixed-flow mean P&L · ticks", "ticks · higher is better"), (axes[1], "maxDrawdown", "Worst drawdown · ticks", "ticks · lower is better")]:
        bars(ax, title, ["Adaptive", "Fixed 2", "Fixed 4"], [r[metric] for r in result], unit, 0)
    save(fig, "strategy-risk.png", "Seeds 5000–5999 · 360 one-lot orders/run · identical flow · no fees, latency or queue priority")
    costs = load("profit-sensitivity.json")["markets"]
    fig, axes = plt.subplots(1, 3, figsize=(13, 3.7))
    for ax, mode, title in zip(axes, ["quiet", "mixed", "stress"], ["Quiet", "Mixed", "Toxic"]):
        profiles = costs[mode]
        for key, label in [("adaptive", "Adaptive"), ("baseline", "Fixed 4")]:
            ax.plot([p["costPerFill"] for p in profiles], [p[key]["meanPnl"] for p in profiles], marker="o", label=label, color=COLORS[label])
        ax.axhline(0, color="#999999", linestyle=":", linewidth=1, label="No trade")
        ax.set_title(f"{title} · mean net P&L", loc="left", pad=14)
        ax.set_xlabel("Hypothetical cost/fill · ticks")
        ax.set_ylabel("ticks/session")
        ax.tick_params(length=0)
        ax.spines[["top", "right"]].set_visible(False)
        ax.legend(frameon=False, fontsize=9)
    save(fig, "execution-costs.png", "Seeds 5000–5999 · 360 orders/session · hypothetical costs · marked at mid · immediate fills · no queue, delay or liquidation model")

    for name in ["replay-latency.png", "throughput.png", "backpressure.png", "strategy-risk.png", "native-encoder.png", "execution-costs.png"]:
        assert (OUT / name).stat().st_size > 1000
        print(OUT / name)


if __name__ == "__main__":
    main()
