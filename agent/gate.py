from __future__ import annotations

from dataclasses import dataclass, field
from datetime import datetime
from typing import Any


@dataclass(frozen=True)
class WatchSnapshot:
    t_now: datetime
    session_status: str
    in_service: bool
    called: bool
    possible_missed: bool
    missed_confirmed: bool
    called_number: int | None
    source_level: int | None
    data_age_seconds: float
    stale: bool
    reports_conflict: bool
    m: int
    lambda_per_min: float
    confidence: str
    eta_low: datetime | None
    eta_point: datetime | None
    eta_high: datetime | None
    d_safe: datetime | None
    l_depart: datetime | None
    conflict: bool
    needed_shift_minutes: int
    plan_version: int
    negotiation_status: str
    last_notified_eta_point: datetime | None = None
    last_notified_lambda: float | None = None
    last_notified_l_depart: datetime | None = None
    sent_types: set[str] = field(default_factory=set)
    sent_fingerprints: set[str] = field(default_factory=set)
    last_notification_at: datetime | None = None
    last_refresh_ask_at: datetime | None = None
    llm_allowed: bool = True
    watch_mode: str = "agent"


@dataclass(frozen=True)
class Decision:
    action: str  # silent | inform | leave_by | urgent | conflict_advisory | ask_refresh
    template_type: str | None
    reason_code: str
    reason_text: str
    mode: str = "Rules"
    label: str | None = None
    dedupe_fingerprint: str | None = None
    text: str | None = None


@dataclass(frozen=True)
class NeedLlm:
    escalation_reason: str  # conflict_negotiation | replan | ambiguous
    reason_code: str
    reason_text: str


def _minutes_since(later: datetime, earlier: datetime | None) -> float:
    if earlier is None:
        return 999999.0
    return (later - earlier).total_seconds() / 60.0


def _minutes_diff(a: datetime | None, b: datetime | None) -> float:
    if a is None or b is None:
        return 0.0
    return abs((a - b).total_seconds()) / 60.0


def decide(snapshot: WatchSnapshot, config: dict[str, Any]) -> Decision | NeedLlm:
    # Row 1: Session not active
    if snapshot.session_status != "active":
        return Decision(
            action="silent",
            template_type=None,
            reason_code="not_active",
            reason_text="Session is no longer active.",
        )

    t_now = snapshot.t_now
    min_gap = float(config.get("min_gap_minutes", 3))
    in_min_gap = _minutes_since(t_now, snapshot.last_notification_at) < min_gap

    # Row 2: Staff-confirmed missed
    if snapshot.missed_confirmed and "missed_confirmed" not in snapshot.sent_types:
        return Decision(
            action="urgent",
            template_type="missed_confirmed",
            reason_code="missed_confirmed",
            reason_text="Staff confirmed your number was skipped.",
            dedupe_fingerprint="missed_confirmed",
        )

    # Row 3: Possible missed (5 subsequent calls, not in service)
    if snapshot.possible_missed and not snapshot.in_service and "possible_missed" not in snapshot.sent_types:
        return Decision(
            action="urgent",
            template_type="possible_missed",
            reason_code="possible_missed",
            reason_text="Subsequent numbers have been called; turn may have been missed.",
            dedupe_fingerprint="possible_missed",
        )

    # Row 4: Number called and not in service
    if snapshot.called and not snapshot.in_service and "called" not in snapshot.sent_types:
        return Decision(
            action="urgent",
            template_type="called",
            reason_code="number_called",
            reason_text="Your queue number has been called.",
            dedupe_fingerprint="called",
        )

    # Row 5: Data stale
    if snapshot.stale:
        if _minutes_since(t_now, snapshot.last_refresh_ask_at) >= 5.0 and not in_min_gap:
            return Decision(
                action="ask_refresh",
                template_type="ask_refresh",
                reason_code="data_stale",
                reason_text="Queue data is older than the staleness limit.",
                dedupe_fingerprint=f"stale:{int(t_now.timestamp() // 300)}",
            )
        return Decision(
            action="silent",
            template_type=None,
            reason_code="min_gap",
            reason_text="Data is stale, waiting before asking for another refresh.",
        )

    # Basic mode: fixed thresholds only, no Return Plan
    if snapshot.watch_mode == "basic":
        if snapshot.m <= int(config.get("urgent_m", 3)) and "urgent:m" not in snapshot.sent_fingerprints:
            return Decision(
                action="urgent",
                template_type="urgent",
                reason_code="urgent_m",
                reason_text=f"Only {snapshot.m} numbers ahead.",
                dedupe_fingerprint="urgent:m",
            )
        if snapshot.m <= int(config.get("inform_m", 10)) and "inform:m10" not in snapshot.sent_fingerprints and not in_min_gap:
            return Decision(
                action="inform",
                template_type="inform",
                reason_code="approaching_m10",
                reason_text=f"About {snapshot.m} numbers ahead.",
                dedupe_fingerprint="inform:m10",
            )
        return Decision(
            action="silent",
            template_type=None,
            reason_code="unchanged",
            reason_text="Basic threshold not crossed.",
        )

    # Row 6: Plan conflict
    max_neg_shift = int(config.get("max_negotiation_shift", 15))
    conflict_fp = f"conflict:{snapshot.plan_version}"
    if snapshot.conflict and conflict_fp not in snapshot.sent_fingerprints:
        if (
            snapshot.llm_allowed
            and snapshot.watch_mode == "agent"
            and snapshot.negotiation_status == "none"
            and 0 < snapshot.needed_shift_minutes <= max_neg_shift
        ):
            return NeedLlm(
                escalation_reason="conflict_negotiation",
                reason_code="conflict_negotiation",
                reason_text=f"Schedule conflict of {snapshot.needed_shift_minutes} min can be negotiated.",
            )
        return Decision(
            action="conflict_advisory",
            template_type="conflict_advisory",
            reason_code="plan_conflict",
            reason_text="Available time plus walking time exceeds safe arrival deadline.",
            dedupe_fingerprint=conflict_fp,
        )

    # Row 7: Urgent m <= 3 or within 5 min of D_safe
    urgent_m = int(config.get("urgent_m", 3))
    urgent_before_dsafe = float(config.get("urgent_before_dsafe", 5))
    if snapshot.m <= urgent_m and "urgent:m" not in snapshot.sent_fingerprints:
        return Decision(
            action="urgent",
            template_type="urgent",
            reason_code="urgent_m",
            reason_text=f"Only {snapshot.m} numbers ahead of yours.",
            dedupe_fingerprint="urgent:m",
        )
    if snapshot.d_safe is not None:
        mins_to_dsafe = (snapshot.d_safe - t_now).total_seconds() / 60.0
        if mins_to_dsafe <= urgent_before_dsafe and "urgent:dsafe" not in snapshot.sent_fingerprints:
            return Decision(
                action="urgent",
                template_type="urgent",
                reason_code="urgent_dsafe",
                reason_text="Within 5 minutes of safe arrival deadline.",
                dedupe_fingerprint="urgent:dsafe",
            )

    # Row 8 & Row 9: Leave-by and Proactive Re-Planning
    lead = float(config.get("lead", 5))
    replan_shift = float(config.get("replan_shift", 5))
    replan_lambda = float(config.get("replan_lambda_change", 0.30))
    leave_fp = f"leave:{snapshot.plan_version}"

    if snapshot.l_depart is not None:
        leave_sent_for_plan = leave_fp in snapshot.sent_fingerprints
        if leave_sent_for_plan and snapshot.last_notified_l_depart is not None:
            l_moved_earlier = (snapshot.last_notified_l_depart - snapshot.l_depart).total_seconds() / 60.0
            lambda_delta = (
                abs(snapshot.lambda_per_min - snapshot.last_notified_lambda) / max(0.05, snapshot.last_notified_lambda)
                if snapshot.last_notified_lambda
                else 0.0
            )
            eta_shift = _minutes_diff(snapshot.eta_point, snapshot.last_notified_eta_point)
            if l_moved_earlier >= replan_shift or (lambda_delta >= replan_lambda and eta_shift >= replan_shift):
                if snapshot.llm_allowed and snapshot.watch_mode == "agent":
                    return NeedLlm(
                        escalation_reason="replan",
                        reason_code="replan_trigger",
                        reason_text="Queue pace shifted significantly after leave-by reminder.",
                    )
                if not in_min_gap:
                    return Decision(
                        action="leave_by",
                        template_type="leave_by",
                        reason_code="leave_by_shifted",
                        reason_text="Leave-by time moved earlier due to queue pace.",
                        label="Proactive replan",
                        dedupe_fingerprint=f"leave:{snapshot.plan_version}:r{int(t_now.timestamp() // 180)}",
                    )

        if t_now >= snapshot.l_depart and not leave_sent_for_plan:
            if not in_min_gap:
                return Decision(
                    action="leave_by",
                    template_type="leave_by",
                    reason_code="leave_by_due",
                    reason_text="Now is at or past leave-by time.",
                    dedupe_fingerprint=leave_fp,
                )

        mins_to_leave = (snapshot.l_depart - t_now).total_seconds() / 60.0
        if mins_to_leave <= lead and not leave_sent_for_plan and not in_min_gap:
            return Decision(
                action="leave_by",
                template_type="leave_by",
                reason_code="leave_by_approaching",
                reason_text=f"Now is within {int(lead)} minutes of leave-by time.",
                dedupe_fingerprint=leave_fp,
            )

    # Row 10: Inform (ETA shift >= 5 min or m <= 10 first time)
    inform_shift = float(config.get("inform_shift", 5))
    silent_shift = float(config.get("silent_shift", 3))
    inform_m = int(config.get("inform_m", 10))
    eta_shift = _minutes_diff(snapshot.eta_point, snapshot.last_notified_eta_point)

    m10_fp = "inform:m10"
    should_inform_m10 = snapshot.m <= inform_m and m10_fp not in snapshot.sent_fingerprints
    should_inform_shift = snapshot.last_notified_eta_point is not None and eta_shift >= inform_shift

    if should_inform_m10 or should_inform_shift:
        if in_min_gap:
            return Decision(
                action="silent",
                template_type=None,
                reason_code="min_gap",
                reason_text="Within minimum notification gap.",
            )
        if (snapshot.confidence == "low" or snapshot.source_level == 2 or snapshot.reports_conflict) and snapshot.llm_allowed and snapshot.watch_mode == "agent":
            return NeedLlm(
                escalation_reason="ambiguous",
                reason_code="ambiguous_eta",
                reason_text="ETA shifted under low confidence or student-reported data.",
            )
        fp = m10_fp if should_inform_m10 else f"inform:{int(t_now.timestamp() // 300)}"
        return Decision(
            action="inform",
            template_type="inform",
            reason_code="eta_shift_large" if should_inform_shift else "approaching_m10",
            reason_text="Estimated call window updated meaningfully." if should_inform_shift else f"Queue is within {inform_m} numbers.",
            dedupe_fingerprint=fp,
        )

    # Row 11: Silent (with 3-5 min band tracking)
    if snapshot.last_notified_eta_point is not None and silent_shift <= eta_shift < inform_shift:
        return Decision(
            action="silent",
            template_type=None,
            reason_code="eta_shift_in_band",
            reason_text="ETA shift is in the 3 to 5 minute silent band.",
        )

    return Decision(
        action="silent",
        template_type=None,
        reason_code="unchanged",
        reason_text="Queue conditions do not require a notification.",
    )
