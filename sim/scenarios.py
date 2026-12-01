from __future__ import annotations

from dataclasses import dataclass, field
from datetime import datetime, timedelta
from typing import Any


@dataclass(frozen=True)
class SimEvent:
    at: datetime
    type: str
    number: int | None
    source_level: int
    payload: dict[str, Any] = field(default_factory=dict)


SCENARIOS: list[dict[str, str]] = [
    {
        "id": "demo_flow",
        "name": "Demo Flow (PRD Section 18)",
        "description": "Ticket #42 (K7P2QX): starts at #27, progresses to #35, accelerates with a student report, then reaches #42.",
    },
    {
        "id": "normal",
        "name": "Normal Progression",
        "description": "Steady 1 call/min pace across 3 counters.",
    },
    {
        "id": "accelerates",
        "name": "Queue Accelerates",
        "description": "Queue starts slow then doubles speed, triggering proactive re-planning.",
    },
    {
        "id": "class_conflict",
        "name": "Class Conflict",
        "description": "Student class ends after leave-by time, triggering 1-turn conflict negotiation.",
    },
    {
        "id": "stale_data",
        "name": "Stale Data",
        "description": "Simulator pauses emitting events after #29 so data ages past 5 minutes.",
    },
    {
        "id": "conflicting_reports",
        "name": "Conflicting Student Reports",
        "description": "Two level-2 student reports differ by more than 1 within 3 minutes.",
    },
    {
        "id": "withdraw",
        "name": "Withdraw Flow",
        "description": "Student cannot collect and withdraws ticket #42 per QR-09.",
    },
]


class Scenario:
    @staticmethod
    def list_scenarios() -> list[dict[str, str]]:
        return list(SCENARIOS)

    @staticmethod
    def init(scenario_id: str, seed: int, start_time: datetime) -> dict[str, Any]:
        return {
            "scenario_id": scenario_id,
            "last_issued": 60,
            "student_slip": {"queue_number": 42, "ticket_code": "K7P2QX"},
            "params": {"A": 3, "T": 3.0},
            "initial_called": 27,
            "start_time": start_time,
        }

    @staticmethod
    def events_between(
        scenario_id: str,
        seed: int,
        start_time: datetime,
        t0: datetime,
        t1: datetime,
    ) -> list[SimEvent]:
        if t1 <= t0:
            return []

        timeline = _build_timeline(scenario_id, start_time)
        return [ev for ev in timeline if t0 < ev.at <= t1]


def _build_timeline(scenario_id: str, start_time: datetime) -> list[SimEvent]:
    events: list[SimEvent] = []

    if scenario_id == "stale_data":
        for i, num in enumerate([28, 29], start=1):
            events.append(SimEvent(at=start_time + timedelta(minutes=i), type="called", number=num, source_level=3))
        return events

    if scenario_id == "conflicting_reports":
        events.append(SimEvent(at=start_time + timedelta(minutes=1), type="called", number=28, source_level=3))
        events.append(SimEvent(at=start_time + timedelta(minutes=2), type="student_report", number=30, source_level=2))
        events.append(SimEvent(at=start_time + timedelta(minutes=3), type="student_report", number=34, source_level=2))
        return events

    if scenario_id == "accelerates":
        offsets = [2, 4, 5, 6, 6.6, 7.2, 7.8, 8.4, 9.0, 9.6, 10.2, 10.8, 11.4, 12.0, 12.6]
        for idx, mins in enumerate(offsets, start=28):
            events.append(SimEvent(at=start_time + timedelta(minutes=mins), type="called", number=idx, source_level=3))
        return events

    if scenario_id == "demo_flow":
        # Progress 28..35 steadily, pause for student report at 36, then accelerate 37..42
        for idx, num in enumerate(range(28, 36), start=1):
            events.append(SimEvent(at=start_time + timedelta(minutes=idx), type="called", number=num, source_level=3))
        # Planned freshness gap then student-reported #36
        events.append(SimEvent(at=start_time + timedelta(minutes=14), type="student_report", number=36, source_level=2))
        for idx, num in enumerate(range(37, 43), start=1):
            events.append(SimEvent(at=start_time + timedelta(minutes=14 + idx * 0.6), type="called", number=num, source_level=3))
        return events

    # Default: normal / class_conflict / withdraw (1 call/min)
    for idx, num in enumerate(range(28, 45), start=1):
        events.append(SimEvent(at=start_time + timedelta(minutes=idx), type="called", number=num, source_level=3))
    return events
