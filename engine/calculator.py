from __future__ import annotations

import math
from dataclasses import dataclass, field
from datetime import datetime, timedelta


@dataclass(frozen=True)
class EngineInput:
    n: int
    c: int
    skipped_or_withdrawn_between: list[int]
    t_now: datetime
    call_times: list[datetime]
    A: int = 3
    T: float = 3.0
    W: int = 10
    k0: int = 5
    k_f: int = 4
    spread: float = 0.30
    data_age_seconds: float = 0.0
    aging_after_seconds: float = 120.0
    stale_limit_seconds: float = 300.0
    travel_minutes: int | None = None
    buffer_minutes: int | None = None
    available_from: datetime | None = None


@dataclass(frozen=True)
class EtaRange:
    low: datetime
    point: datetime
    high: datetime


@dataclass(frozen=True)
class ConflictInfo:
    flag: bool
    needed_shift_minutes: int


@dataclass(frozen=True)
class EngineOutput:
    m: int
    lambda_per_min: float
    confidence: str
    eta: EtaRange | None
    d_safe: datetime | None
    l_depart: datetime | None
    conflict: ConflictInfo | None
    notes: list[str] = field(default_factory=list)


def _percentile(sorted_vals: list[float], p: float) -> float:
    if not sorted_vals:
        return 0.0
    if len(sorted_vals) == 1:
        return sorted_vals[0]
    idx = p * (len(sorted_vals) - 1)
    lo = math.floor(idx)
    hi = math.ceil(idx)
    if lo == hi:
        return sorted_vals[lo]
    frac = idx - lo
    return sorted_vals[lo] * (1 - frac) + sorted_vals[hi] * frac


def compute(inp: EngineInput) -> EngineOutput:
    notes: list[str] = []
    valid_s = [s for s in inp.skipped_or_withdrawn_between if inp.c < s < inp.n]
    raw_m = (inp.n - inp.c) - len(set(valid_s))
    m = max(0, raw_m)

    lambda_prior = max(0.05, inp.A / max(0.5, inp.T))
    window_start = inp.t_now - timedelta(minutes=inp.W)
    recent_calls = [t for t in inp.call_times if window_start <= t <= inp.t_now]
    k = len(recent_calls)
    lambda_obs = (k / inp.W) if inp.W > 0 else lambda_prior
    alpha = min(1.0, k / max(1, inp.k0))
    lam = max(0.05, alpha * lambda_obs + (1.0 - alpha) * lambda_prior)

    is_stale = inp.data_age_seconds > inp.stale_limit_seconds
    is_aging = inp.data_age_seconds > inp.aging_after_seconds

    if k >= inp.k0 and len(recent_calls) >= 3:
        rates: list[float] = []
        for i in range(1, len(recent_calls)):
            dt_min = max(0.25, (recent_calls[i] - recent_calls[i - 1]).total_seconds() / 60.0)
            rates.append(1.0 / dt_min)
        rates.sort()
        lam_low = max(0.03, _percentile(rates, 0.20))
        lam_high = max(lam_low, _percentile(rates, 0.80))
        confidence = "high"
    else:
        spread = inp.spread * (1.5 if is_stale else 1.0)
        lam_low = max(0.03, lam * (1.0 - spread))
        lam_high = max(lam_low, lam * (1.0 + spread))
        confidence = "medium" if k >= 2 else "low"
        if k < inp.k0:
            notes.append("insufficient_observed_calls")

    if is_stale:
        lam_low = max(0.02, lam_low * 0.75)
        lam_high = lam_high * 1.25
        confidence = "low"
        notes.append("stale_data")
    elif is_aging and confidence == "high":
        confidence = "medium"
        notes.append("aging_data")

    if inp.c >= inp.n or raw_m <= 0:
        notes.append("number_already_called")
        m_safe = max(0, (inp.n - inp.c) + inp.k_f)
        d_safe = inp.t_now + timedelta(minutes=m_safe / lam_high)
        l_depart = None
        conflict = None
        if inp.travel_minutes is not None:
            buf = inp.buffer_minutes or 0
            l_depart = d_safe - timedelta(minutes=inp.travel_minutes + buf)
            if inp.available_from is not None:
                diff_sec = (inp.available_from - l_depart).total_seconds()
                needed = max(0, math.ceil(diff_sec / 60.0)) if diff_sec > 0 else 0
                conflict = ConflictInfo(flag=diff_sec > 0, needed_shift_minutes=needed)
        return EngineOutput(
            m=0,
            lambda_per_min=round(lam, 4),
            confidence=confidence,
            eta=None,
            d_safe=d_safe,
            l_depart=l_depart,
            conflict=conflict,
            notes=notes,
        )

    eta = EtaRange(
        low=inp.t_now + timedelta(minutes=m / lam_high),
        point=inp.t_now + timedelta(minutes=m / lam),
        high=inp.t_now + timedelta(minutes=m / lam_low),
    )

    m_safe = m + inp.k_f
    d_safe = inp.t_now + timedelta(minutes=m_safe / lam_high)
    l_depart = None
    conflict = None

    if inp.travel_minutes is not None:
        buf = inp.buffer_minutes or 0
        l_depart = d_safe - timedelta(minutes=inp.travel_minutes + buf)
        if inp.available_from is not None:
            diff_sec = (inp.available_from - l_depart).total_seconds()
            needed = max(0, math.ceil(diff_sec / 60.0)) if diff_sec > 0 else 0
            conflict = ConflictInfo(flag=diff_sec > 0, needed_shift_minutes=needed)

    return EngineOutput(
        m=m,
        lambda_per_min=round(lam, 4),
        confidence=confidence,
        eta=eta,
        d_safe=d_safe,
        l_depart=l_depart,
        conflict=conflict,
        notes=notes,
    )
