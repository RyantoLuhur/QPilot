from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, timedelta
from typing import Any

SOURCE_LABELS = {
    0: "Official feed",
    1: "Staff panel",
    2: "Student-reported",
    3: "Simulator",
}

SOURCE_PRIORITY = [0, 1, 3, 2]


@dataclass(frozen=True)
class ResolvedState:
    called_number: int | None
    source_level: int | None
    source_label: str
    updated_at: datetime | None
    data_age_seconds: float
    freshness: str  # fresh | aging | stale
    stale: bool
    reports_conflict: bool


def validate_student_report(
    raw_value: Any,
    last_known: int | None,
    last_issued: int,
    plausible_jump: int = 15,
) -> tuple[bool, int | None, str | None]:
    if isinstance(raw_value, bool) or not isinstance(raw_value, int):
        return False, None, "not_integer"
    if raw_value < 0:
        return False, None, "lower_than_known"
    if last_known is not None and raw_value < last_known:
        return False, None, "lower_than_known"
    if last_known is not None and raw_value > last_known + plausible_jump:
        return False, None, "implausible_jump"
    if last_issued > 0 and raw_value > last_issued:
        return False, None, "above_last_issued"
    return True, raw_value, None


def resolve_queue_state(
    events: list[dict[str, Any]],
    queue_now: datetime,
    aging_after_minutes: int = 2,
    staleness_limit_minutes: int = 5,
) -> ResolvedState:
    """Resolve current called number by trust priority (0, 1, 3, 2) and freshness."""
    ordered = sorted(events, key=lambda e: (e["occurred_at"], int(e.get("id") or 0)))
    latest_by_level: dict[int, dict[str, Any]] = {}
    recent_level2: list[dict[str, Any]] = []

    for ev in ordered:
        if not ev.get("accepted", True):
            continue
        ev_type = ev["type"]
        lvl = int(ev["source_level"])
        num = ev.get("queue_number")

        if ev_type == "reset":
            latest_by_level.clear()
            recent_level2.clear()
            if num is not None:
                latest_by_level[lvl] = ev
            continue

        if num is None:
            continue
        if (ev_type == "called" and lvl in (0, 1, 3)) or (ev_type == "student_report" and lvl == 2):
            latest_by_level[lvl] = ev
            if lvl == 2 and (queue_now - ev["occurred_at"]) <= timedelta(minutes=3):
                recent_level2.append(ev)

    reports_conflict = False
    conflict_lower_num: int | None = None
    if len(recent_level2) >= 2:
        nums = [int(e["queue_number"]) for e in recent_level2]
        if max(nums) - min(nums) > 1:
            reports_conflict = True
            conflict_lower_num = min(nums)

    stale_limit_sec = staleness_limit_minutes * 60.0
    aging_after_sec = aging_after_minutes * 60.0

    chosen: dict[str, Any] | None = None
    for lvl in SOURCE_PRIORITY:
        cand = latest_by_level.get(lvl)
        if cand is None:
            continue
        age = max(0.0, (queue_now - cand["occurred_at"]).total_seconds())
        if age <= stale_limit_sec:
            chosen = cand
            break

    if chosen is None and latest_by_level:
        chosen = max(latest_by_level.values(), key=lambda e: e["occurred_at"])

    if chosen is None:
        return ResolvedState(
            called_number=None,
            source_level=None,
            source_label="Unknown",
            updated_at=None,
            data_age_seconds=999999.0,
            freshness="stale",
            stale=True,
            reports_conflict=reports_conflict,
        )

    age = max(0.0, (queue_now - chosen["occurred_at"]).total_seconds())
    if age > stale_limit_sec:
        freshness = "stale"
        stale = True
    elif age > aging_after_sec:
        freshness = "aging"
        stale = False
    else:
        freshness = "fresh"
        stale = False

    called_num = int(chosen["queue_number"])
    if int(chosen["source_level"]) == 2 and reports_conflict and conflict_lower_num is not None:
        called_num = conflict_lower_num

    lvl = int(chosen["source_level"])
    return ResolvedState(
        called_number=called_num,
        source_level=lvl,
        source_label=SOURCE_LABELS.get(lvl, "Unknown"),
        updated_at=chosen["occurred_at"],
        data_age_seconds=age,
        freshness=freshness,
        stale=stale,
        reports_conflict=reports_conflict,
    )
