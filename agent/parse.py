from __future__ import annotations

import re
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from typing import Any
from zoneinfo import ZoneInfo

KL_TZ = ZoneInfo("Asia/Kuala_Lumpur")


CAMPUS_LOCATIONS = [
    (re.compile(r"\b(?:d6|block\s*d6?)\b", re.I), "Block D6", 6),
    (re.compile(r"\b(?:library|lib)\b", re.I), "XMUM Library", 7),
    (re.compile(r"\b(?:b1|block\s*b1?|canteen)\b", re.I), "Block B1", 8),
    (re.compile(r"\b(?:a3|block\s*a3?)\b", re.I), "Block A3", 8),
    (re.compile(r"\b(?:block\s*c|blk\s*c)\b", re.I), "Block C", 10),
    (re.compile(r"\b(?:ly|hostel|dorm)\b", re.I), "Hostel (LY)", 12),
    (re.compile(r"\b(?:sports|gym|pool)\b", re.I), "Sports Complex", 11),
]


@dataclass(frozen=True)
class ParsedConstraints:
    intent: str  # return_plan | question | withdraw | unclear
    available_from_local: str | None
    travel_minutes: int | None
    buffer_preference: str | None  # minimal | normal | extra
    location_label: str | None = None
    used_llm: bool = False
    llm_calls: int = 0
    input_tokens: int = 0
    output_tokens: int = 0
    assistant_reply: str | None = None
    llm_status: str | None = None


def resolve_local_time(local_hhmm: str | None, queue_now: datetime) -> datetime | None:
    if not local_hhmm:
        return None
    parts = local_hhmm.split(":")
    if len(parts) != 2:
        return None
    hour = int(parts[0])
    minute = int(parts[1])
    if not (0 <= hour <= 23 and 0 <= minute <= 59):
        return None
    local_now = queue_now.astimezone(KL_TZ) if queue_now.tzinfo == timezone.utc else queue_now
    candidate = local_now.replace(hour=hour, minute=minute, second=0, microsecond=0)
    if candidate < local_now - timedelta(hours=1):
        # Handle 12-hour ambiguity if caller passed 03:30 for afternoon
        if 1 <= hour <= 11:
            pm_candidate = candidate.replace(hour=hour + 12)
            if pm_candidate >= local_now - timedelta(hours=1):
                return pm_candidate
    return candidate


def parse_constraints(text: str, queue_now: datetime, config: dict[str, Any] | None = None) -> ParsedConstraints:
    cleaned = text.strip()
    if not cleaned:
        return ParsedConstraints(intent="unclear", available_from_local=None, travel_minutes=None, buffer_preference=None)

    if re.search(r"\b(?:withdraw|cancel|can't make it|cannot collect|give up|return number)\b", cleaned, re.I):
        return ParsedConstraints(intent="withdraw", available_from_local=None, travel_minutes=None, buffer_preference=None)

    # Extract time
    available_local: str | None = None
    if re.search(r"\b(?:now|right now|free now|already free)\b", cleaned, re.I):
        available_local = queue_now.strftime("%H:%M")
    else:
        rel = re.search(r"\bin\s+(\d{1,3})\s*(?:min|mins|minute|minutes)\b", cleaned, re.I)
        if rel:
            target = queue_now + timedelta(minutes=int(rel.group(1)))
            available_local = target.strftime("%H:%M")
        else:
            clk = re.search(r"\b(\d{1,2})[:.](\d{2})(?:\s*(am|pm))?\b", cleaned, re.I)
            if clk:
                h = int(clk.group(1))
                m = int(clk.group(2))
                per = clk.group(3).lower() if clk.group(3) else None
                if 0 <= h <= 23 and 0 <= m <= 59:
                    if per == "pm" and h < 12:
                        h += 12
                    elif per == "am" and h == 12:
                        h = 0
                    elif not per and 1 <= h <= 6:
                        h += 12
                    available_local = f"{h:02d}:{m:02d}"

    # Extract travel minutes or campus location
    travel_minutes: int | None = None
    loc_label: str | None = None
    for pat, label, mins in CAMPUS_LOCATIONS:
        if pat.search(cleaned):
            loc_label = label
            travel_minutes = mins
            break

    is_rel_only = bool(re.search(r"\bin\s+\d{1,3}\s*(?:min|mins|minute|minutes)\b", cleaned, re.I))
    walk_match = re.search(r"(\d{1,2})\s*(?:min|mins|minute|minutes)\s*(?:walk|away|to walk)?", cleaned, re.I)
    if walk_match and not is_rel_only:
        val = int(walk_match.group(1))
        if 0 <= val <= 120:
            travel_minutes = val

    buf_pref: str | None = None
    if re.search(r"\b(?:minimal|tight|no buffer)\b", cleaned, re.I):
        buf_pref = "minimal"
    elif re.search(r"\b(?:extra|safe|early|plenty)\b", cleaned, re.I):
        buf_pref = "extra"

    if available_local is not None or travel_minutes is not None:
        return ParsedConstraints(
            intent="return_plan",
            available_from_local=available_local,
            travel_minutes=travel_minutes,
            buffer_preference=buf_pref,
            location_label=loc_label,
        )

    if re.search(r"\b(?:why|how many|ahead|status|eta|when|safe|what if|can i|called|\?)\b", cleaned, re.I):
        return ParsedConstraints(intent="question", available_from_local=None, travel_minutes=None, buffer_preference=None)

    return ParsedConstraints(intent="unclear", available_from_local=None, travel_minutes=None, buffer_preference=None)
