from __future__ import annotations

from dataclasses import dataclass, replace
from datetime import datetime
import json
import logging
import re
from pathlib import Path
from typing import Any

from agent.gate import Decision, WatchSnapshot
from agent.llm import generate_text, is_llm_configured
from agent.number_check import check_numbers
from agent.parse import CAMPUS_LOCATIONS, ParsedConstraints, parse_constraints

logger = logging.getLogger("queuepilot.agent")

PROMPT_VERSION = "queuepilot-agent-v1"
def _sanitize_student_text(text: str) -> str:
    """Remove common identifiers and likely names before sending text to a provider."""
    safe = re.sub(r"\b[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}\b", "[redacted]", text)
    safe = re.sub(r"(?:\+?\d[\d ().-]{7,}\d)", "[redacted]", safe)
    safe = re.sub(r"\b(?=[A-Z0-9]{6,10}\b)(?=[A-Z0-9]*[A-Z])(?=[A-Z0-9]*\d)[A-Z0-9]+\b", "[redacted]", safe)
    safe = re.sub(r"\b\d{8,}\b", "[redacted]", safe)
    safe = re.sub(
        r"\b(?:my name is|i am|i'm|this is)\s+(?!(?:free|available|busy|ready|waiting|going|unable)\b)([A-Z][a-z]+(?:\s+[A-Z][a-z]+){0,2})",
        lambda match: match.group(0)[:match.start(1) - match.start()] + "[redacted]",
        safe,
        flags=re.I,
    )
    return re.sub(r"\b[A-Z][a-z]{2,}\s+[A-Z][a-z]{2,}\b", "[redacted]", safe)


def _allowed_message_numbers(snapshot: WatchSnapshot, safe_text: str) -> set[str]:
    allowed = {str(n) for n in re.findall(r"\b\d+\b", safe_text)}
    allowed.update(re.findall(r"\b(?:zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty)\b", safe_text, re.I))
    allowed.update(re.findall(r"\b\d{1,2}:\d{2}\b", safe_text))
    for value in (snapshot.m, snapshot.called_number, snapshot.needed_shift_minutes):
        if value is not None:
            allowed.add(str(value))
    for moment in (snapshot.eta_low, snapshot.eta_point, snapshot.eta_high, snapshot.d_safe, snapshot.l_depart):
        if moment is not None:
            allowed.add(moment.strftime("%H:%M"))
            allowed.add(_fmt_time(moment))
            allowed.add(moment.strftime("%I:%M").lstrip("0"))
    return allowed


@dataclass(frozen=True)
class ToolContext:
    session_id: str
    queue_id: str
    t_now: datetime
    trace_id: str | None = None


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
    res = generate_text(prompt, timeout_seconds=int(config.get("llm_timeout_seconds", 20)))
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
    is_conversational = (
        "?" in text
        or len(text.split()) > 6
        or bool(re.search(r"\b(?:what if|can i|could i|would i|should i|apakah|sempat|bisa|gimana|bagaimana)\b", text, re.I))
    )
    needs_llm = parsed.intent in {"unclear", "question"} or (parsed.intent == "return_plan" and is_conversational)
    configured = is_llm_configured()
    llm_allowed = config.get("allow_llm_message_parse", True)
    if needs_llm and not configured:
        parsed = replace(parsed, llm_status="not_configured")
    elif needs_llm and not llm_allowed:
        parsed = replace(parsed, llm_status=str(config.get("llm_block_reason") or "budget_blocked"))
    if needs_llm and configured and llm_allowed:
        # Student text is untrusted data. The model may classify and phrase only;
        # Python validates the JSON and all returned numbers before use.
        try:
            system_prompt = (Path(__file__).with_name("prompts") / "message_parse_v1.txt").read_text(encoding="utf-8")
        except OSError:
            system_prompt = "QueuePilot parser v1. Extract only explicit English time and walk constraints. Return JSON."
        safe_text = _sanitize_student_text(text[:500])
        facts = (
            f"Trusted queue facts: called_number={snapshot.called_number}; numbers_ahead={snapshot.m}; "
            f"eta_low={_fmt_time(snapshot.eta_low) if snapshot.eta_low else 'unknown'}; "
            f"eta_high={_fmt_time(snapshot.eta_high) if snapshot.eta_high else 'unknown'}; "
            f"safe_arrival={_fmt_time(snapshot.d_safe) if snapshot.d_safe else 'unknown'}; "
            f"leave_by={_fmt_time(snapshot.l_depart) if snapshot.l_depart else 'unknown'}."
        )
        prompt = f"{system_prompt}\n{facts}\nStudent text begins: <student_text>{safe_text}</student_text>"
        result = generate_text(
            prompt,
            timeout_seconds=int(config.get("llm_timeout_seconds", 20)),
            trace_id=ctx.trace_id,
        )
        llm_status = "invalid_json" if result.ok else (result.error or "provider_error")
        if result.ok and result.text:
            try:
                raw = result.text.strip()
                if raw.startswith("```"):
                    raw = re.sub(r"^```(?:json)?\s*|\s*```$", "", raw, flags=re.I)
                data = json.loads(raw)
                llm_status = "invalid_schema"
                intent = data.get("intent")
                available = data.get("available_from_local")
                travel = data.get("travel_minutes")
                buffer = data.get("buffer_preference")
                location = data.get("location_label")
                assistant_reply = data.get("reply")
                valid_time = available is None or (
                    isinstance(available, str)
                    and re.fullmatch(r"(?:[01]\d|2[0-3]):[0-5]\d", available)
                )
                valid_travel = travel is None or (type(travel) is int and 0 <= travel <= 120)
                valid_intent = intent in {"plan_update", "question", "withdraw", "unclear"}
                valid_buffer = buffer is None or buffer in {"minimal", "normal", "extra"}
                allowed_input_numbers = {str(n) for n in re.findall(r"\b\d+\b", safe_text)}
                allowed_input_numbers.update(
                    str(n) for n in re.findall(
                        r"\b(?:zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty)\b",
                        safe_text,
                        re.I,
                    )
                )
                allowed_input_numbers.update(re.findall(r"\b\d{1,2}:\d{2}\b", safe_text))
                time_is_grounded = available is None or check_numbers(available, allowed_input_numbers)
                travel_is_grounded = travel is None or check_numbers(str(travel), allowed_input_numbers)
                reply_is_valid = assistant_reply is None or (isinstance(assistant_reply, str) and len(assistant_reply) <= 300)
                reply_numbers_valid = assistant_reply is None or check_numbers(
                    assistant_reply,
                    _allowed_message_numbers(snapshot, safe_text),
                )
                has_plan_constraint = any(value is not None for value in (available, travel, buffer))
                if intent == "plan_update" and not has_plan_constraint:
                    valid_intent = False
                if intent == "question" and not assistant_reply:
                    valid_intent = False
                safe_numbers = time_is_grounded and travel_is_grounded and reply_numbers_valid
                if not safe_numbers:
                    llm_status = "number_check_failed"
                if valid_intent and valid_time and valid_travel and valid_buffer and reply_is_valid and safe_numbers:
                    parsed = ParsedConstraints(
                        intent="return_plan" if intent == "plan_update" else intent,
                        available_from_local=available,
                        travel_minutes=travel,
                        buffer_preference=buffer,
                        location_label=(
                            location
                            if isinstance(location, str) and location in {row[1] for row in CAMPUS_LOCATIONS}
                            else None
                        ),
                        used_llm=True,
                        input_tokens=result.input_tokens,
                        output_tokens=result.output_tokens,
                        assistant_reply=assistant_reply,
                    )
                    llm_status = "ok"
            except (ValueError, TypeError, AttributeError):
                llm_status = "invalid_json"
        elif result.ok:
            llm_status = "empty_response"
        logger.info(
            "stage=agent_validation trace_id=%s status=%s parsed_intent=%s",
            ctx.trace_id or "none", llm_status, parsed.intent,
        )
        parsed = replace(
            parsed,
            llm_calls=1,
            input_tokens=result.input_tokens,
            output_tokens=result.output_tokens,
            llm_status=llm_status,
        )
    if parsed.intent == "withdraw":
        return parsed, "Session can be closed as withdrawn. Remember to return your physical queue slip to Mailing Room 109 staff."
    if parsed.assistant_reply:
        return parsed, parsed.assistant_reply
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
