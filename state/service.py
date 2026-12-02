from __future__ import annotations

import json
from datetime import datetime
from typing import Any

from state.resolver import ResolvedState, resolve_queue_state


class ConflictActionError(Exception):
    def __init__(self, code: str, message: str):
        super().__init__(message)
        self.code = code
        self.message = message


def fetch_queue_events(conn: Any, queue_id: str, limit: int = 200) -> list[dict[str, Any]]:
    with conn.cursor() as cur:
        cur.execute(
            """
            SELECT id, queue_id, type, queue_number, source_level, accepted,
                   session_id, client_action_id, occurred_at, recorded_at, payload
            FROM queue_events
            WHERE queue_id = %s
            ORDER BY occurred_at DESC, id DESC
            LIMIT %s
            """,
            (queue_id, limit),
        )
        return list(cur.fetchall())


def get_resolved_state(
    conn: Any,
    queue_id: str,
    queue_now: datetime,
    config: dict[str, Any],
) -> tuple[dict[str, Any], ResolvedState]:
    with conn.cursor() as cur:
        cur.execute("SELECT * FROM queue_state WHERE queue_id = %s", (queue_id,))
        qstate = cur.fetchone() or {
            "queue_id": queue_id,
            "called_number": None,
            "source_level": None,
            "updated_at": None,
            "skipped": [],
            "withdrawn": [],
            "completed": [],
            "in_service": [],
            "version": 0,
        }
    events = fetch_queue_events(conn, queue_id, limit=200)
    resolved = resolve_queue_state(
        events,
        queue_now,
        aging_after_minutes=int(config.get("aging_after_minutes", 2)),
        staleness_limit_minutes=int(config.get("staleness_limit_minutes", 5)),
    )
    return qstate, resolved


def record_event(
    conn: Any,
    queue_id: str,
    event_type: str,
    queue_number: int | None,
    source_level: int,
    occurred_at: datetime,
    accepted: bool = True,
    session_id: str | None = None,
    client_action_id: str | None = None,
    payload: dict[str, Any] | None = None,
) -> bool:
    """Append event and update queue_state atomically. Returns False if duplicate client_action_id."""
    with conn.cursor() as cur:
        cur.execute("SELECT * FROM queue_state WHERE queue_id = %s FOR UPDATE", (queue_id,))
        qstate = cur.fetchone()
        if qstate is None:
            cur.execute("INSERT INTO queue_state (queue_id) VALUES (%s) ON CONFLICT DO NOTHING", (queue_id,))
            cur.execute("SELECT * FROM queue_state WHERE queue_id = %s FOR UPDATE", (queue_id,))
            qstate = cur.fetchone()

        if client_action_id is not None:
            cur.execute(
                "SELECT 1 FROM queue_events WHERE queue_id = %s AND client_action_id = %s",
                (queue_id, client_action_id),
            )
            if cur.fetchone():
                return False

        cur.execute(
            """
            INSERT INTO queue_events
              (queue_id, type, queue_number, source_level, accepted, session_id, client_action_id, occurred_at, payload)
            VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s::jsonb)
            """,
            (
                queue_id,
                event_type,
                queue_number,
                source_level,
                accepted,
                session_id,
                client_action_id,
                occurred_at,
                json.dumps(payload or {}),
            ),
        )

        if not accepted:
            return True

        skipped = list(qstate["skipped"] or [])
        withdrawn = list(qstate["withdrawn"] or [])
        completed = list(qstate["completed"] or [])
        in_service = list(qstate["in_service"] or [])
        called_number = qstate["called_number"]
        src_lvl = qstate["source_level"]
        updated_at = qstate["updated_at"]

        if event_type == "called" and queue_number is not None:
            called_number = queue_number
            src_lvl = source_level
            updated_at = occurred_at
        elif event_type == "student_report" and queue_number is not None:
            if called_number is None or queue_number > called_number:
                called_number = queue_number
                src_lvl = source_level
                updated_at = occurred_at
        elif event_type == "skipped" and queue_number is not None:
            if queue_number not in skipped:
                skipped.append(queue_number)
            if queue_number in in_service:
                in_service.remove(queue_number)
        elif event_type == "withdrawn" and queue_number is not None:
            if queue_number not in withdrawn:
                withdrawn.append(queue_number)
            if queue_number in in_service:
                in_service.remove(queue_number)
        elif event_type == "service_started" and queue_number is not None:
            if queue_number not in in_service:
                in_service.append(queue_number)
        elif event_type == "completed" and queue_number is not None:
            if queue_number not in completed:
                completed.append(queue_number)
            if queue_number in in_service:
                in_service.remove(queue_number)
        elif event_type == "reset":
            called_number = queue_number
            src_lvl = source_level
            updated_at = occurred_at
            skipped, withdrawn, completed, in_service = [], [], [], []

        cur.execute(
            """
            UPDATE queue_state
            SET called_number = %s,
                source_level = %s,
                updated_at = %s,
                skipped = %s,
                withdrawn = %s,
                completed = %s,
                in_service = %s,
                version = version + 1
            WHERE queue_id = %s
            """,
            (called_number, src_lvl, updated_at, skipped, withdrawn, completed, in_service, queue_id),
        )
        return True


def apply_staff_action(
    conn: Any,
    queue_id: str,
    action: str,
    number: int | None,
    client_action_id: str | None,
    queue_now: datetime,
    config: dict[str, Any],
) -> dict[str, Any]:
    with conn.cursor() as cur:
        cur.execute("SELECT last_issued_number FROM queues WHERE id = %s", (queue_id,))
        qrow = cur.fetchone()
        last_issued = int(qrow["last_issued_number"]) if qrow else 0

        cur.execute("SELECT * FROM queue_state WHERE queue_id = %s FOR UPDATE", (queue_id,))
        qstate = cur.fetchone()
        current = int(qstate["called_number"] or 0) if qstate else 0
        excluded = set(qstate["skipped"] or []) | set(qstate["withdrawn"] or []) | set(qstate["completed"] or []) if qstate else set()

    if action == "call_next":
        if number is not None and number > current:
            nxt = int(number)
        else:
            nxt = current + 1
        while nxt in excluded:
            nxt += 1
        if last_issued > 0 and nxt > last_issued:
            raise ConflictActionError("no_next_number", "No remaining queue numbers to call.")
        record_event(conn, queue_id, "called", nxt, 1, queue_now, client_action_id=client_action_id)
        target_num = nxt
    elif action == "skip":
        target_num = number if number is not None else current
        if target_num <= 0:
            raise ConflictActionError("invalid_transition", "No number specified to skip.")
        record_event(conn, queue_id, "skipped", target_num, 1, queue_now, client_action_id=client_action_id)
        with conn.cursor() as cur:
            cur.execute(
                """
                UPDATE sessions
                SET status = 'missed_confirmed', closed_at = %s
                WHERE queue_id = %s AND queue_number = %s AND status = 'active'
                """,
                (queue_now, queue_id, target_num),
            )
        if config.get("skip_auto_advance", True) and target_num == current:
            nxt = current + 1
            while nxt in (excluded | {target_num}):
                nxt += 1
            if last_issued <= 0 or nxt <= last_issued:
                record_event(conn, queue_id, "called", nxt, 1, queue_now)
    elif action == "withdrawn":
        if number is None:
            raise ConflictActionError("invalid_transition", "Queue number is required for withdrawn.")
        target_num = number
        record_event(conn, queue_id, "withdrawn", target_num, 1, queue_now, client_action_id=client_action_id)
        with conn.cursor() as cur:
            cur.execute(
                """
                UPDATE sessions
                SET status = 'withdrawn', closed_at = %s
                WHERE queue_id = %s AND queue_number = %s AND status IN ('active','ended')
                """,
                (queue_now, queue_id, target_num),
            )
    elif action == "completed":
        target_num = number if number is not None else current
        if target_num <= 0:
            raise ConflictActionError("invalid_transition", "Queue number is required for completed.")
        record_event(conn, queue_id, "completed", target_num, 1, queue_now, client_action_id=client_action_id)
        with conn.cursor() as cur:
            cur.execute(
                """
                UPDATE sessions
                SET status = 'completed', in_service = false, closed_at = %s
                WHERE queue_id = %s AND queue_number = %s AND status IN ('active','ended')
                """,
                (queue_now, queue_id, target_num),
            )
    elif action == "started":
        target_num = number if number is not None else current
        if target_num <= 0:
            raise ConflictActionError("invalid_transition", "Queue number is required for started.")
        record_event(conn, queue_id, "service_started", target_num, 1, queue_now, client_action_id=client_action_id)
        with conn.cursor() as cur:
            cur.execute(
                """
                UPDATE sessions
                SET in_service = true
                WHERE queue_id = %s AND queue_number = %s AND status = 'active'
                """,
                (queue_id, target_num),
            )
    elif action == "reset":
        target_num = number if number is not None else 1
        record_event(conn, queue_id, "reset", target_num, 1, queue_now, client_action_id=client_action_id)
        with conn.cursor() as cur:
            cur.execute(
                """
                UPDATE sessions
                SET next_eval_at = %s
                WHERE queue_id = %s AND status = 'active'
                """,
                (queue_now, queue_id),
            )
        return {"action": "reset", "number": target_num}
    else:
        raise ConflictActionError("invalid_transition", f"Unknown staff action: {action}")

    # Mark affected active sessions due for evaluation
    with conn.cursor() as cur:
        cur.execute(
            """
            UPDATE sessions
            SET next_eval_at = %s
            WHERE queue_id = %s AND status = 'active' AND queue_number >= %s
            """,
            (queue_now, queue_id, max(0, target_num - 4)),
        )
    return {"action": action, "number": target_num}
