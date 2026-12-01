from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime
from typing import Any

from agent.gate import Decision, WatchSnapshot
from agent.llm import generate_text, is_llm_configured
from agent.number_check import check_numbers
from agent.parse import ParsedConstraints, parse_constraints


@dataclass(frozen=True)
class ToolContext:
    session_id: str
    queue_id: str
    t_now: datetime


def _fmt_time(dt: datetime | None) -> str:
    if dt is None:
        return "N/A"
    return dt.strftime("%I:%M %p").lstrip("0")


def _allowed_tokens_from_snapshot(snapshot: WatchSnapshot) -> set[str]:
    allowed = {
        str(snapshot.m),
        str(snapshot.needed_shift_minutes),
        "109",
        "5",
    }
    if snapshot.called_number is not None:
        allowed.add(str(snapshot.called_number))
    for dt in (snapshot.eta_low, snapshot.eta_point, snapshot.eta_high, snapshot.d_safe, snapshot.l_depart):
        if dt is not None:
            hhmm = dt.strftime("%I:%M").lstrip("0")
            allowed.add(hhmm)
            allowed.add(dt.strftime("%H:%M"))
            for part in hhmm.split(":"):
                allowed.add(part.lstrip("0") or "0")
    return allowed


def escalate(
    snapshot: WatchSnapshot,
    reason: str,
    ctx: ToolContext,
    config: dict[str, Any],
) -> tuple[Decision, int, int, int]:
    """Run Layer 2 escalation. Returns (Decision, llm_calls, in_tokens, out_tokens)."""
    if reason == "conflict_negotiation":
        default_text = (
            f"Your schedule conflicts with your safe arrival ({_fmt_time(snapshot.d_safe)}). "
            f"If you can leave {snapshot.needed_shift_minutes} min early at {_fmt_time(snapshot.l_depart)}, "
            "you can still make it."
        )
        fallback = Decision(
            action="conflict_advisory",
            template_type="negotiation",
            reason_code="conflict_negotiation",
            reason_text=f"Proposed {snapshot.needed_shift_minutes}-minute earlier departure.",
            mode="Agent",
            label="Self-correction",
            dedupe_fingerprint=f"conflict:{snapshot.plan_version}",
            text=default_text,
        )
    elif reason == "replan":
        default_text = (
            f"Queue pace shifted. Updated leave-by time is {_fmt_time(snapshot.l_depart)} "
            f"(safe arrival {_fmt_time(snapshot.d_safe)})."
        )
        fallback = Decision(
            action="leave_by",
            template_type="leave_by",
            reason_code="proactive_replan",
            reason_text="Proactive re-planning adjusted leave-by time after queue pace shift.",
            mode="Agent",
            label="Proactive replan",
            dedupe_fingerprint=f"leave:{snapshot.plan_version}:replan",
            text=default_text,
        )
    else:
        default_text = (
            f"About {snapshot.m} numbers ahead (estimated call {_fmt_time(snapshot.eta_low)}-"
            f"{_fmt_time(snapshot.eta_high)}, low confidence due to data source)."
        )
        fallback = Decision(
            action="inform",
            template_type="inform",
            reason_code="ambiguous_eta",
            reason_text="Composed cautious update under low-confidence queue data.",
            mode="Agent",
            dedupe_fingerprint=f"inform:{int(snapshot.t_now.timestamp() // 300)}",
            text=default_text,
        )

    if not is_llm_configured():
        return fallback, 0, 0, 0

    prompt = (
        f"You are QueuePilot for Mailing Room 109. Escalation reason: {reason}. "
        f"Facts: m={snapshot.m}, called={snapshot.called_number}, "
        f"eta={_fmt_time(snapshot.eta_low)}-{_fmt_time(snapshot.eta_high)}, "
        f"d_safe={_fmt_time(snapshot.d_safe)}, l_depart={_fmt_time(snapshot.l_depart)}, "
        f"needed_shift_minutes={snapshot.needed_shift_minutes}. "
        "Write one concise, calm English sentence using ONLY these numbers/times."
    )
    res = generate_text(prompt, timeout_seconds=int(config.get("llm_timeout_seconds", 8)))
    if not res.ok or not res.text:
        return (
            Decision(
                action=fallback.action,
                template_type=fallback.template_type,
                reason_code="llm_error",
                reason_text=fallback.reason_text,
                mode="Rules fallback",
                dedupe_fingerprint=fallback.dedupe_fingerprint,
                text=fallback.text,
            ),
            1,
            res.input_tokens,
            res.output_tokens,
        )

    allowed = _allowed_tokens_from_snapshot(snapshot)
    if not check_numbers(res.text, allowed):
        return (
            Decision(
                action=fallback.action,
                template_type=fallback.template_type,
                reason_code="number_check_failed",
                reason_text=fallback.reason_text,
                mode="Rules fallback",
                dedupe_fingerprint=fallback.dedupe_fingerprint,
                text=fallback.text,
            ),
            1,
            res.input_tokens,
            res.output_tokens,
        )

    return (
        Decision(
            action=fallback.action,
            template_type=fallback.template_type,
            reason_code=fallback.reason_code,
            reason_text=fallback.reason_text,
            mode="Agent",
            label=fallback.label,
            dedupe_fingerprint=fallback.dedupe_fingerprint,
            text=res.text,
        ),
        1,
        res.input_tokens,
        res.output_tokens,
    )


def handle_message(
    text: str,
    snapshot: WatchSnapshot,
    ctx: ToolContext,
    config: dict[str, Any],
) -> tuple[ParsedConstraints, str]:
    parsed = parse_constraints(text, ctx.t_now, config)
    if parsed.intent == "withdraw":
        return parsed, "Session can be closed as withdrawn. Remember to return your physical queue slip to Mailing Room 109 staff."
    if parsed.intent == "question":
        eta_str = (
            f"{_fmt_time(snapshot.eta_low)}-{_fmt_time(snapshot.eta_high)}"
            if snapshot.eta_low and snapshot.eta_high
            else "already called"
        )
        plan_note = (
            f" Your leave-by time is {_fmt_time(snapshot.l_depart)} (safe arrival {_fmt_time(snapshot.d_safe)})."
            if snapshot.l_depart
            else ""
        )
        return parsed, f"Counter is at #{snapshot.called_number}, {snapshot.m} numbers ahead (estimated call {eta_str}).{plan_note}"
    if parsed.intent == "unclear":
        return parsed, 'Tell me when you are free and how long your walk takes, for example "Class at Block C until 3:30, 10 min walk".'
    return parsed, "Got it, updating your return plan."
