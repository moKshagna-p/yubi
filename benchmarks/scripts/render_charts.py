"""Render committed measurement summaries; optional documentation tooling only."""
import json
import math
from pathlib import Path
import sys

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


def submission_charts():
    """Evaluator-facing figures from frozen results, without rerunning experiments."""
    from matplotlib.lines import Line2D
    from matplotlib.patches import Patch

    final = load("profit-v1/final.json")
    runtime = load("profit-v1/runtime.json")
    build = load("build-verification-2026-12-06.json")
    finalist = final["finalist"]
    modes = ["quiet", "mixed", "stress"]
    labels = ["Quiet", "Mixed", "Toxic"]
    teal, blue, amber, muted = "#27cbb6", "#3975f6", "#ffb65b", "#9299a6"
    plt.rcParams.update({"figure.facecolor": "#090b10", "axes.facecolor": "#090b10", "savefig.facecolor": "#090b10", "font.size": 12})
    assert final["split"] == {"firstSeed": 1000000, "runs": 5000}
    assert final["gates"]["drawdown"] is False
    assert build["cacheState"] == "warm" and build["functionalPassed"]

    def canvas(title, subtitle, height=7.2):
        fig = plt.figure(figsize=(14, height))
        fig.text(.065, .945, "YUBI  /  ENGINEERING EVIDENCE", color=teal, fontsize=10, weight="bold")
        fig.text(.065, .865, title, fontsize=25, weight="bold")
        fig.text(.065, .815, subtitle, fontsize=11, color=muted)
        return fig

    def clean(ax):
        for spine in ax.spines.values():
            spine.set_visible(False)
        ax.tick_params(length=0, pad=12)
        ax.xaxis.grid(True, color="#20252f", linewidth=.7)
        ax.set_axisbelow(True)

    def legend(fig, items):
        fig.legend(handles=[Patch(color=c, label=l) for c, l in items], loc="upper left", bbox_to_anchor=(.055, .77), ncol=len(items), frameon=False, fontsize=11, handlelength=1.3, columnspacing=2.5)

    def finish(fig, name, lines):
        for i, line in enumerate(lines):
            fig.text(.065, .115 - i * .035, line, fontsize=10, color=muted)
        fig.savefig(OUT / name, dpi=160)
        plt.close(fig)
        assert (OUT / name).stat().st_size > 1000
        print(OUT / name)

    fig = canvas("Selective quoting, measured on held-out flow", "Mean terminal net P&L · ticks per session · higher is better")
    legend(fig, [(teal, "Incumbent"), (blue, "Frozen finalist · selected default")])
    ax = fig.add_axes([.15, .25, .78, .43])
    for i, mode in enumerate(modes):
        rows = final["summaries"][mode]
        for offset, key, color in [(-.15, "incumbent", teal), (.15, finalist, blue)]:
            value = rows[key]["mean"]
            assert math.isfinite(value)
            ax.barh(i + offset, value, height=.23, color=color, zorder=3)
            ax.text(value + (10 if value >= 0 else -10), i + offset, f"{value:,.2f}", va="center", ha="left" if value >= 0 else "right", fontsize=13)
        delta = rows[finalist]["mean"] - rows["incumbent"]["mean"]
        ax.text(630, i, f"Δ {delta:+.2f}", va="center", ha="right", fontsize=11, color=muted)
    ax.set_yticks(range(3), labels)
    ax.set_ylim(2.55, -.55)
    ax.set_xlim(-390, 660)
    ax.set_xticks([-250, 0, 250, 500])
    ax.axvline(0, color="#727b8a", linewidth=1)
    clean(ax)
    finish(fig, "finalist-outcomes.png", ["5,000 frozen final sessions/regime · seeds 1,000,000–1,004,999 · 360 events/session · paired tapes.", "0.5 tick/fill · activation/cancel delay 1 event · terminal close 2 ticks/lot plus fee. Toxic mean remains negative."])

    fig = canvas("The risk gate that did not pass", "Worst within-session drawdown ratio · finalist ÷ incumbent · lower is better")
    ax = fig.add_axes([.15, .25, .78, .43])
    for i, mode in enumerate(modes):
        rows = final["summaries"][mode]
        a, b = rows[finalist]["maxDrawdown"], rows["incumbent"]["maxDrawdown"]
        ratio = a / b
        ax.barh(i, ratio, height=.34, color=amber if ratio > 1.1 else blue, zorder=3)
        ax.text(ratio + .045, i, f"{ratio:.2f}×", va="center", fontsize=14)
        ax.text(2.55, i, f"{a:,.2f} / {b:,.2f} ticks", va="center", ha="right", fontsize=10, color=muted)
    ax.axvline(1.1, color=amber, linestyle=(0, (4, 4)), linewidth=1.3)
    ax.text(1.13, -.6, "1.10× ceiling", fontsize=11, color=amber)
    ax.set_yticks(range(3), labels)
    ax.set_ylim(2.55, -.75)
    ax.set_xlim(0, 2.6)
    ax.set_xticks([0, .5, 1, 1.5, 2, 2.5], ["0", "0.5×", "1.0×", "1.5×", "2.0×", "2.5×"])
    clean(ax)
    finish(fig, "finalist-risk-gate.png", ["Quiet drawdown: 1.80× against a frozen 1.10× ceiling. User-selected default does not mean promotion gates passed.", "Same 5,000 final sessions/regime and terminal-close assumptions as the P&L figure; observed extremes are not future bounds."])

    fig = canvas("Offline runtime remains a failed gate", "Mixed-flow p99 · whole 360-event replay response · µs · lower is better")
    legend(fig, [(teal, "Incumbent"), (blue, "Frozen finalist")])
    ax = fig.add_axes([.15, .27, .78, .4])
    for i, engine in enumerate(["native", "wasm"]):
        rows = runtime["timings"]["mixed"][engine]
        for offset, key, color in [(-.14, "incumbent", teal), (.14, "candidate", blue)]:
            value = rows[key]["p99Us"]
            ax.barh(i + offset, value, height=.22, color=color, zorder=3)
            ax.text(value - 4 if key == "incumbent" else value + 5, i + offset, f"{value:.2f}", va="center", ha="right" if key == "incumbent" else "left", color="#07100e" if key == "incumbent" else "#ededed", fontsize=13)
        ceiling = rows["incumbent"]["p99Us"] * 1.2
        ax.vlines(ceiling, i-.32, i+.32, color=amber, linestyle=(0, (3, 3)), linewidth=1.4, zorder=4)
    ax.set_yticks([0, 1], ["Native JSON", "Wasm JSON"])
    ax.set_ylim(1.55, -.55)
    ax.set_xlim(0, 415)
    ax.set_xticks([0, 100, 200, 300, 400])
    clean(ax)
    fig.legend(handles=[Line2D([0], [0], color=amber, linestyle="--", label="Frozen p99 ceiling: 1.20× incumbent")], loc="upper left", bbox_to_anchor=(.055, .21), frameon=False, fontsize=10)
    finish(fig, "finalist-runtime.png", ["10,000 samples/policy/engine/regime · 200 warmups · alternating order · JSON transfer/parse included · Apple M3.", "All six regime/engine runtime comparisons failed. These are offline responses, not native per-quote latency measurements."])

    fig = canvas("A verified build, with the cache state explicit", "AMD64 image on a 2-CPU / 2-GB ARM64 VM · 6 December 2026", height=6.8)
    seconds = build["buildSeconds"]
    total = build["buildAndSmokeSeconds"]
    for x, value, label in [(.065, f"{seconds:.2f} s", "WARM BUILD + TESTS + IMAGE LOAD"), (.39, f"{total:.2f} s", "BUILD + RUNTIME VERIFICATION"), (.735, "25 + 98", "RUST + OPTIONAL CHECKS PASSED")]:
        fig.text(x, .64, value, fontsize=31, weight="bold")
        fig.text(x, .59, label, fontsize=9, color=muted)
    ax = fig.add_axes([.065, .33, .86, .13])
    ax.barh(0, seconds, color=blue, height=.52)
    ax.barh(0, total-seconds, left=seconds, color=teal, height=.52)
    ax.text(seconds/2, 0, f"Build  {seconds:.2f} s", va="center", ha="center", fontsize=12, weight="bold")
    ax.text(seconds+(total-seconds)/2, 0, f"Verify  {total-seconds:.2f} s", va="center", ha="center", fontsize=11, color="#07100e", weight="bold")
    ax.set_xlim(0, total)
    ax.axis("off")
    finish(fig, "build-verification.png", ["Warm caches. This does not establish cold-build speedup or the three-minute cold initialization requirement.", f"Last cold run: {build['coldHistorical']['buildAndSmokeSeconds']:.3f} s, before default integration. Final-source cold timing remains unverified."])


if __name__ == "__main__":
    if sys.argv[1:] == ["--submission"]:
        submission_charts()
    elif not sys.argv[1:]:
        main()
    else:
        raise SystemExit("Usage: render_charts.py [--submission]")
