from __future__ import annotations

import hmac
from datetime import datetime, timezone
from typing import Any
from db.config import get_timezone

from fastapi import Header

from api.errors import ApiError
from db.config import get_tick_token
from sessions.service import AuthError, resolve_token


def _extract_bearer(authorization: str | None) -> str:
    if not authorization or not authorization.startswith("Bearer "):
        raise ApiError(401, "unauthorized", "Missing Bearer token.")
    return authorization[7:].strip()


def require_auth(conn: Any, authorization: str | None) -> dict[str, Any]:
    raw = _extract_bearer(authorization)
    try:
        return resolve_token(conn, raw)
    except AuthError as exc:
        raise ApiError(exc.status_code, exc.code, exc.message) from exc


def require_student(conn: Any, authorization: str | None, session_id: str | None = None) -> dict[str, Any]:
    claims = require_auth(conn, authorization)
    if claims["role"] != "student":
        raise ApiError(403, "forbidden", "Student role required.")
    if session_id is not None and str(claims["session_id"]) != str(session_id):
        raise ApiError(403, "forbidden", "Cannot access another student's session.")
    return claims


def require_staff(conn: Any, authorization: str | None) -> dict[str, Any]:
    claims = require_auth(conn, authorization)
    if claims["role"] != "staff":
        raise ApiError(403, "forbidden", "Staff role required.")
    return claims


def verify_tick_token(x_tick_token: str | None = Header(default=None, alias="X-Tick-Token")) -> None:
    expected = get_tick_token()
    if not expected or not x_tick_token or not hmac.compare_digest(x_tick_token, expected):
        raise ApiError(401, "unauthorized", "Invalid tick token.")


def get_queue_clock(conn: Any, queue_id: str) -> datetime:
    kl_tz = get_timezone()
    with conn.cursor() as cur:
        cur.execute("SELECT kind FROM queues WHERE id = %s", (queue_id,))
        qrow = cur.fetchone()
        if qrow and qrow["kind"] == "demo":
            cur.execute("SELECT status, speed, virtual_base, real_base FROM demo_runs WHERE queue_id = %s", (queue_id,))
            drow = cur.fetchone()
            if drow:
                from demo.service import compute_virtual_now
                return compute_virtual_now(dict(drow), datetime.now(timezone.utc)).astimezone(kl_tz)
    return datetime.now(kl_tz)
