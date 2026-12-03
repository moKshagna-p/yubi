"""Price elasticity of demand, estimated from RFQ (request-for-quote) history.

Two models, both fitted deterministically (closed form or Newton, no random numbers):

1. Constant-elasticity demand on filled RFQs
       ln(Q_filled / Q_requested) = a + eps * ln(P_quote / P_fair) + u
   (normalizing by requested size removes the 25x ticket-size dispersion)
   OLS with heteroskedasticity-robust (HC1) standard errors. eps < 0 is the
   %-change in quantity per %-change in price relative to fair value. The
   profit-maximizing markup for a dealer with cost P_fair follows the Lerner
   rule  P*/P_fair = eps / (1 + eps)  (defined for eps < -1).

2. Fill probability vs. markup (logistic, fitted by IRLS / Newton):
       Pr(fill) = sigmoid(a + b * markup_bp)
   Expected P&L per unit of notional, markup * Pr(fill), is maximized on a
   fine grid; the elasticity of fill probability at that markup is reported.
"""
from __future__ import annotations

from dataclasses import dataclass

import numpy as np

Z95 = 1.959963984540054


@dataclass(frozen=True)
class ElasticityFit:
    epsilon: float
    stderr: float
    ci95: tuple[float, float]
    intercept: float
    r2: float
    n: int
    optimal_markup_pct: float | None   # Lerner markup over fair; None when demand is inelastic


def fit_constant_elasticity(quote: np.ndarray, fair: np.ndarray, qty: np.ndarray, requested: np.ndarray) -> ElasticityFit:
    quote, fair, qty, requested = (np.asarray(a, dtype=float) for a in (quote, fair, qty, requested))
    m = (qty > 0) & (requested > 0) & (quote > 0) & (fair > 0)
    if m.sum() < 10:
        raise ValueError("need at least 10 filled RFQs with positive prices and quantities")
    x, y = np.log(quote[m] / fair[m]), np.log(qty[m] / requested[m])
    if np.ptp(x) < 1e-9:
        raise ValueError("quotes show no price variation relative to fair value; elasticity is unidentified")
    X = np.column_stack([np.ones_like(x), x])
    beta, *_ = np.linalg.lstsq(X, y, rcond=None)
    resid = y - X @ beta
    n, k = X.shape
    xtx_inv = np.linalg.inv(X.T @ X)
    meat = (X * resid[:, None] ** 2).T @ X
    cov = xtx_inv @ meat @ xtx_inv * n / (n - k)       # HC1
    se = float(np.sqrt(cov[1, 1]))
    eps = float(beta[1])
    r2 = float(1 - resid @ resid / ((y - y.mean()) @ (y - y.mean())))
    lerner = (eps / (1 + eps) - 1) * 100 if eps < -1 else None
    return ElasticityFit(eps, se, (eps - Z95 * se, eps + Z95 * se), float(beta[0]), r2, int(n), lerner)


@dataclass(frozen=True)
class FillFit:
    a: float
    b: float                 # log-odds per bp of markup (negative)
    stderr_b: float
    optimal_markup_bp: float
    fill_prob_at_optimum: float
    fill_elasticity_at_optimum: float   # d ln Pr / d ln markup
    n: int


def fit_fill_probability(markup_bp: np.ndarray, filled: np.ndarray, max_iter: int = 100) -> FillFit:
    x, y = np.asarray(markup_bp, dtype=float), np.asarray(filled, dtype=float)
    if len(x) < 20 or y.min() == y.max():
        raise ValueError("need at least 20 RFQs containing both fills and misses")
    X = np.column_stack([np.ones_like(x), x])
    beta = np.zeros(2)
    for _ in range(max_iter):
        p = 1 / (1 + np.exp(-(X @ beta)))
        W = np.clip(p * (1 - p), 1e-12, None)
        H = X.T @ (X * W[:, None]) + 1e-9 * np.eye(2)  # tiny ridge: separable data stays finite
        step = np.linalg.solve(H, X.T @ (y - p) - 1e-9 * beta)
        beta = beta + step
        if np.abs(step).max() < 1e-12:
            break
    se_b = float(np.sqrt(np.linalg.inv(H)[1, 1]))
    a, b = beta
    grid = np.linspace(0.0, max(1.0, float(np.percentile(x, 99)) * 2), 20001)
    pr = 1 / (1 + np.exp(-(a + b * grid)))
    i = int(np.argmax(grid * pr))
    m_star, p_star = float(grid[i]), float(pr[i])
    return FillFit(float(a), float(b), se_b, m_star, p_star, float(b * m_star * (1 - p_star)), len(x))
