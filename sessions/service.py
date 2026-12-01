from __future__ import annotations

import hashlib
import hmac
import re
import secrets
from datetime import datetime, timedelta, timezone
from typing import Any

from db.config import get_staff_access_code, get_token_pepper

TICKET_CODE_RE = re.compile(r"^[A-HJ-NP-Z2-9]{6}$")


class AuthError(Exception):
    def __init__(self, status_code: int, code: str, message: str):
        super().__init__(message)
        self.status_code = status_code
        self.code = code
        self.message = message


def hash_token(raw_token: str) -> str:
    pepper = get_token_pepper()
    return hashlib.sha256(f"{raw_token}{pepper}".encode("utf-8")).hexdigest()


def normalize_ticket_code(raw: str) -> str | None:
    cleaned = re.sub(r"\s+", "", raw or "").upper()
    if not TICKET_CODE_RE.match(cleaned):
        return None
    return cleaned


def mint_token(
    conn: Any,
    role: str,
    queue_id: str,
    session_id: str | None,
    ttl_hours: int,
    queue_expires_at: datetime | None = None,
) -> tuple[str, datetime]:
    raw = "qp_" + secrets.token_urlsafe(32)
    token_hash = hash_token(raw)
    now = datetime.now(timezone.utc)
    expires_at = now + timedelta(hours=ttl_hours)
    if queue_expires_at is not None and queue_expires_at < expires_at:
        expires_at = queue_expires_at

    with conn.cursor() as cur:
        cur.execute(
            """
            INSERT INTO auth_tokens (token_hash, role, queue_id, session_id, expires_at)
            VALUES (%s, %s, %s, %s, %s)
            """,
            (token_hash, role, queue_id, session_id, expires_at),
        )
    return raw, expires_at


def resolve_token(conn: Any, raw_token: str) -> dict[str, Any]:
    token_hash = hash_token(raw_token)
    with conn.cursor() as cur:
        cur.execute(
            """
            SELECT token_hash, role, queue_id, session_id, expires_at, revoked_at
            FROM auth_tokens
            WHERE token_hash = %s
            """,
            (token_hash,),
        )
        row = cur.fetchone()
    if row is None or row["revoked_at"] is not None:
        raise AuthError(401, "unauthorized", "Invalid or revoked token.")
    if row["expires_at"] <= datetime.now(timezone.utc):
        raise AuthError(401, "token_expired", "Token has expired.")
    return dict(row)


def revoke_token(conn: Any, raw_token: str) -> None:
    token_hash = hash_token(raw_token)
    with conn.cursor() as cur:
        cur.execute(
            "UPDATE auth_tokens SET revoked_at = now() WHERE token_hash = %s AND revoked_at IS NULL",
            (token_hash,),
        )


def claim_ticket(
    conn: Any,
    queue_id: str,
    raw_code: str,
    config: dict[str, Any],
) -> tuple[dict[str, Any], str, datetime]:
    code = normalize_ticket_code(raw_code)
    if not code:
        raise AuthError(404, "ticket_not_found", "Ticket code not found or already claimed.")

    with conn.cursor() as cur:
        cur.execute("SELECT expires_at FROM queues WHERE id = %s", (queue_id,))
        qrow = cur.fetchone()
        if qrow is None:
            raise AuthError(404, "ticket_not_found", "Ticket code not found or already claimed.")

        cur.execute(
            """
            UPDATE tickets
            SET claimed_at = now()
            WHERE queue_id = %s AND ticket_code = %s AND claimed_at IS NULL
            RETURNING id, queue_number
            """,
            (queue_id, code),
        )
        trow = cur.fetchone()
        if trow is None:
            raise AuthError(404, "ticket_not_found", "Ticket code not found or already claimed.")

        cur.execute(
            """
            INSERT INTO sessions (queue_id, ticket_id, queue_number, status)
            VALUES (%s, %s, %s, 'active')
            RETURNING *
            """,
            (queue_id, trow["id"], trow["queue_number"]),
        )
        srow = dict(cur.fetchone())

    token, expires_at = mint_token(
        conn,
        role="student",
        queue_id=queue_id,
        session_id=str(srow["id"]),
        ttl_hours=int(config.get("student_token_ttl_hours", 12)),
        queue_expires_at=qrow["expires_at"],
    )
    return srow, token, expires_at


def resume_ticket(
    conn: Any,
    queue_id: str,
    raw_code: str,
    config: dict[str, Any],
) -> tuple[dict[str, Any], str, datetime]:
    code = normalize_ticket_code(raw_code)
    if not code:
        raise AuthError(404, "session_not_found", "Session code not found. Claim your ticket to start a new session.")

    with conn.cursor() as cur:
        cur.execute("SELECT expires_at FROM queues WHERE id = %s", (queue_id,))
        qrow = cur.fetchone()
        if qrow is None:
            raise AuthError(404, "session_not_found", "Session code not found. Claim your ticket to start a new session.")

        cur.execute(
            """
            SELECT s.*
            FROM sessions s
            JOIN tickets t ON t.id = s.ticket_id
            WHERE t.queue_id = %s AND t.ticket_code = %s AND t.claimed_at IS NOT NULL
            """,
            (queue_id, code),
        )
        srow = cur.fetchone()
        if srow is None:
            raise AuthError(404, "session_not_found", "Session code not found. Claim your ticket to start a new session.")

        sdict = dict(srow)
        if sdict["status"] == "ended":
            cur.execute("UPDATE sessions SET status = 'active', closed_at = NULL WHERE id = %s RETURNING *", (sdict["id"],))
            sdict = dict(cur.fetchone())

    token, expires_at = mint_token(
        conn,
        role="student",
        queue_id=queue_id,
        session_id=str(sdict["id"]),
        ttl_hours=int(config.get("student_token_ttl_hours", 12)),
        queue_expires_at=qrow["expires_at"],
    )
    return sdict, token, expires_at


def staff_login(
    conn: Any,
    queue_id: str,
    code: str,
    config: dict[str, Any],
) -> tuple[str, datetime]:
    expected = get_staff_access_code()
    if not code or not hmac.compare_digest(code.strip(), expected):
        raise AuthError(401, "invalid_code", "Invalid staff access code.")

    with conn.cursor() as cur:
        cur.execute("SELECT expires_at FROM queues WHERE id = %s", (queue_id,))
        qrow = cur.fetchone()
        q_exp = qrow["expires_at"] if qrow else None

    return mint_token(
        conn,
        role="staff",
        queue_id=queue_id,
        session_id=None,
        ttl_hours=int(config.get("staff_token_ttl_hours", 8)),
        queue_expires_at=q_exp,
    )
