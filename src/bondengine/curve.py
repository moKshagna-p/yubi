"""Nelson-Siegel zero curve fitted to bond prices, Z-spreads and rich/cheap.

z(t) = b0 + b1 * L1(t/tau) + b2 * L2(t/tau),  L1(x) = (1-e^-x)/x,  L2 = L1 - e^-x
Bond model dirty price = sum CF * exp(-z(t) t)   (continuous compounding, ACT/365F t).

Fitting: for each tau on a fixed grid the model is smooth in beta, solved by
Gauss-Newton on duration-weighted price errors (~= yield errors). Best tau
wins. A fixed grid and iteration count keep the fit deterministic: same quotes,
same curve, bit for bit. No external optimizer.
"""
from __future__ import annotations

from dataclasses import dataclass

import numpy as np

TAU_GRID = np.round(np.geomspace(0.3, 12.0, 40), 6)


def _loadings(t: np.ndarray, tau: float) -> np.ndarray:
    x = np.maximum(t, 1e-9) / tau
    l1 = -np.expm1(-x) / x
    return np.stack([np.ones_like(t), l1, l1 - np.exp(-x)], axis=-1)


@dataclass(frozen=True)
class Curve:
    beta: tuple[float, float, float]
    tau: float
    rmse_bp: float          # yield-equivalent fit error

    def zero(self, t) -> np.ndarray:
        t = np.asarray(t, dtype=float)
        return _loadings(t, self.tau) @ np.array(self.beta)

    def discount(self, t) -> np.ndarray:
        t = np.asarray(t, dtype=float)
        return np.exp(-self.zero(t) * t)

    def par_yield(self, t: float, freq: int = 2) -> float:
        ts = np.arange(1, max(1, int(round(t * freq))) + 1) / freq
        df = self.discount(ts)
        return float(freq * (1 - df[-1]) / df.sum())


def fit_nelson_siegel(amounts: np.ndarray, times: np.ndarray, dirty: np.ndarray, durations: np.ndarray, iters: int = 30) -> Curve:
    """amounts/times: (N, M) zero-padded cash flows; dirty: (N,) market prices;
    durations: (N,) modified durations used to convert price to yield error."""
    if len(dirty) < 4:
        raise ValueError("need at least 4 bonds to fit a 3-factor curve")
    w = 1.0 / np.maximum(durations * dirty, 1e-6)   # price error -> yield error
    best = None
    for tau in TAU_GRID:
        L = _loadings(times, tau)                    # (N, M, 3)
        beta = np.array([0.06, -0.01, 0.0])
        for _ in range(iters):
            df = np.exp(-(L @ beta) * times)
            model = (amounts * df).sum(axis=1)
            J = -(amounts * df * times)[..., None] * L     # dP/dbeta, (N, M, 3)
            J = J.sum(axis=1) * w[:, None]
            r = (dirty - model) * w
            step, *_ = np.linalg.lstsq(J, r, rcond=None)
            beta = beta + step
            if np.abs(step).max() < 1e-12:
                break
        df = np.exp(-(L @ beta) * times)
        err = ((dirty - (amounts * df).sum(axis=1)) * w)
        sse = float(err @ err)
        if np.isfinite(sse) and (best is None or sse < best[0]):
            best = (sse, beta, tau)
    sse, beta, tau = best
    return Curve(tuple(float(b) for b in beta), float(tau), float(np.sqrt(sse / len(dirty)) * 1e4))


def z_spread(curve: Curve, amounts: np.ndarray, times: np.ndarray, dirty: np.ndarray, iters: int = 50) -> np.ndarray:
    """Constant spread s over the zero curve (continuous) repricing each bond. Vectorized Newton."""
    base = np.exp(-curve.zero(times) * times)
    s = np.zeros(len(dirty))
    for _ in range(iters):
        pv = amounts * base * np.exp(-s[:, None] * times)
        f, fp = pv.sum(axis=1) - dirty, -(pv * times).sum(axis=1)
        step = f / np.where(fp == 0, -1e-12, fp)
        s = s - step
        if np.abs(step).max() < 1e-14:
            break
    return s
