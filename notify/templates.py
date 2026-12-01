from __future__ import annotations

from datetime import datetime
from zoneinfo import ZoneInfo

KL_TZ = ZoneInfo("Asia/Kuala_Lumpur")


def _fmt_kl(dt: datetime | None) -> str:
    if dt is None:
        return "soon"
    local = dt.astimezone(KL_TZ) if dt.tzinfo else dt
    return local.strftime("%I:%M %p").lstrip("0")


def render_template(
    template_type: str,
    queue_number: int,
    m: int = 0,
    eta_low: datetime | None = None,
    eta_high: datetime | None = None,
    d_safe: datetime | None = None,
    l_depart: datetime | None = None,
) -> str:
    if template_type == "called":
        return f"Queue number #{queue_number} has been called. Please report to Mailing Room 109."
    if template_type == "possible_missed":
        return (
            f"Subsequent numbers have been called after #{queue_number}. "
            "Your turn may have been missed. Please check with Mailing Room staff."
        )
    if template_type == "missed_confirmed":
        return (
            f"Staff marked queue number #{queue_number} as skipped (turn forfeited). "
            "Please return your physical number to Mailing Room staff and obtain a new one."
        )
    if template_type == "urgent":
        return (
            f"Urgent: only {m} numbers ahead of #{queue_number} "
            f"(safe arrival before {_fmt_kl(d_safe)}). Head to Mailing Room 109 now."
        )
    if template_type == "leave_by":
        return (
            f"Leave by {_fmt_kl(l_depart)} to reach Mailing Room 109 "
            f"before your safe arrival deadline ({_fmt_kl(d_safe)})."
        )
    if template_type == "conflict_advisory":
        return (
            f"Your schedule conflicts with safe arrival ({_fmt_kl(d_safe)}). "
            "You may miss your turn. Check with staff or withdraw and return your physical number."
        )
    if template_type == "ask_refresh":
        return "Queue data is older than 5 minutes. Please check the display or tap Refresh."
    if template_type == "withdraw_reminder":
        return (
            f"Session closed for #{queue_number}. "
            "Please return your physical number to Mailing Room staff."
        )
    if template_type == "completed":
        return f"Collection confirmed for #{queue_number}. Thank you for using QueuePilot."
    if template_type == "test":
        return f"Test notification for Ticket #{queue_number}. Web push is working."
    # Default: inform
    return (
        f"About {m} numbers ahead of #{queue_number}. "
        f"Estimated call window: {_fmt_kl(eta_low)}-{_fmt_kl(eta_high)}."
    )
