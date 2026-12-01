from __future__ import annotations

from datetime import datetime, timedelta, timezone
from typing import Any

from db.config import get_timezone, is_shared_demo_queue
from sessions.service import claim_ticket, mint_token, resume_ticket
from sim.scenarios import Scenario
from state.service import record_event
from watch.pipeline import evaluate_session


# Reserved seed marks the single public demo queue without requiring a schema change.
SHARED_DEMO_SEED = -2026
SHARED_DEMO_LOCK_ID = 5150494


def compute_virtual_now(demo_run: dict[str, Any], real_now: datetime) -> datetime:
    if demo_run["status"] != "playing":
        # A paused demo keeps its queue numbers frozen, but the clock follows wall
        # time. Otherwise staff/student views show an "as of" time from whenever
        # the queue was created, and the ETA window looks hours/days off.
        return real_now
    elapsed = (real_now - demo_run["real_base"]).total_seconds()
    return demo_run["virtual_base"] + timedelta(seconds=elapsed * int(demo_run["speed"]))


def create_demo_queue(
    conn: Any,
    scenario_id: str = "demo_flow",
    seed: int = 42,
    ttl_hours: int = 24,
) -> dict[str, Any]:
    kl_now = datetime.now(get_timezone())
    start_time = kl_now
    init = Scenario.init(scenario_id, seed, start_time)
    expires_at = datetime.now(timezone.utc) + timedelta(hours=ttl_hours)

    with conn.cursor() as cur:
        cur.execute(
            """
            INSERT INTO queues (kind, service_date, last_issued_number, status, expires_at)
            VALUES ('demo', %s, %s, 'open', %s)
            RETURNING id, expires_at
            """,
            (kl_now.date(), init["last_issued"], expires_at),
        )
        qrow = cur.fetchone()
        queue_id = str(qrow["id"])

        cur.execute("INSERT INTO queue_state (queue_id) VALUES (%s)", (queue_id,))
        slip = init["student_slip"]
        cur.execute(
            """
            INSERT INTO tickets (queue_id, ticket_code, queue_number)
            VALUES (%s, %s, %s)
            """,
            (queue_id, slip["ticket_code"], slip["queue_number"]),
        )
        cur.execute(
            """
            INSERT INTO demo_runs (queue_id, scenario_id, seed, status, speed, virtual_base, real_base, applied_through)
            VALUES (%s, %s, %s, 'paused', 1, %s, now(), %s)
            RETURNING *
            """,
            (queue_id, scenario_id, seed, start_time, start_time),
        )
        drow = dict(cur.fetchone())

    record_event(conn, queue_id, "called", init["initial_called"], 3, start_time)
    return {
        "demo_session_id": queue_id,
        "scenario_id": scenario_id,
        "ticket_code": init["student_slip"]["ticket_code"],
        "queue_number": init["student_slip"]["queue_number"],
        "clock": {
            "status": drow["status"],
            "speed": drow["speed"],
            "virtual_now": drow["virtual_base"].isoformat(),
        },
    }


def get_or_create_demo_queue(conn: Any, demo_session_id: str | None, config: dict[str, Any]) -> dict[str, Any]:
    if is_shared_demo_queue():
        # Serialize first-time creation so concurrent devices all receive one ID.
        with conn.cursor() as cur:
            cur.execute("SELECT pg_advisory_xact_lock(%s)", (SHARED_DEMO_LOCK_ID,))
            cur.execute(
                """
                SELECT q.id, d.scenario_id, d.status, d.speed, d.virtual_base, d.real_base
                FROM queues q
                JOIN demo_runs d ON d.queue_id = q.id
                WHERE q.kind = 'demo' AND q.status = 'open' AND d.seed = %s
                  AND (q.expires_at IS NULL OR q.expires_at > now())
                ORDER BY q.created_at DESC
                LIMIT 1
                """,
                (SHARED_DEMO_SEED,),
            )
            row = cur.fetchone()
            if row is None:
                # Adopt the most recently staff-updated demo queue so enabling
                # shared mode preserves the queue staff is already using.
                cur.execute(
                    """
                    SELECT q.id, d.scenario_id, d.status, d.speed, d.virtual_base, d.real_base
                    FROM queues q
                    JOIN demo_runs d ON d.queue_id = q.id
                    WHERE q.kind = 'demo' AND q.status = 'open'
                      AND (q.expires_at IS NULL OR q.expires_at > now())
                      AND EXISTS (
                        SELECT 1 FROM queue_events e
                        WHERE e.queue_id = q.id AND e.source_level = 1
                      )
                    ORDER BY (
                      SELECT max(e.occurred_at) FROM queue_events e
                      WHERE e.queue_id = q.id AND e.source_level = 1
                    ) DESC, q.created_at DESC
                    LIMIT 1
                    FOR UPDATE OF q
                    """
                )
                row = cur.fetchone()
                if row:
                    cur.execute(
                        "UPDATE demo_runs SET seed = %s WHERE queue_id = %s",
                        (SHARED_DEMO_SEED, row["id"]),
                    )
                    cur.execute(
                        "UPDATE queues SET expires_at = now() + interval '10 years' WHERE id = %s",
                        (row["id"],),
                    )
        if row:
            vnow = compute_virtual_now(dict(row), datetime.now(timezone.utc))
            return {
                "demo_session_id": str(row["id"]),
                "scenario_id": row["scenario_id"],
                "ticket_code": "K7P2QX",
                "queue_number": 42,
                "clock": {
                    "status": row["status"],
                    "speed": row["speed"],
                    "virtual_now": vnow.isoformat(),
                },
            }
        return create_demo_queue(
            conn,
            seed=SHARED_DEMO_SEED,
            ttl_hours=int(config.get("demo_shared_queue_ttl_hours", 87600)),
        )

    if demo_session_id:
        with conn.cursor() as cur:
            cur.execute(
                """
                SELECT q.id, d.scenario_id, d.status, d.speed, d.virtual_base, d.real_base
                FROM queues q
                JOIN demo_runs d ON d.queue_id = q.id
                WHERE q.id = %s AND q.kind = 'demo'
                """,
                (demo_session_id,),
            )
            row = cur.fetchone()
        if row:
            vnow = compute_virtual_now(dict(row), datetime.now(timezone.utc))
            return {
                "demo_session_id": str(row["id"]),
                "scenario_id": row["scenario_id"],
                "ticket_code": "K7P2QX",
                "queue_number": 42,
                "clock": {
                    "status": row["status"],
                    "speed": row["speed"],
                    "virtual_now": vnow.isoformat(),
                },
            }
    return create_demo_queue(conn, ttl_hours=int(config.get("demo_queue_ttl_hours", 24)))


def advance_demo_queue(conn: Any, queue_id: str, config: dict[str, Any]) -> dict[str, Any]:
    with conn.cursor() as cur:
        cur.execute("SELECT * FROM demo_runs WHERE queue_id = %s FOR UPDATE", (queue_id,))
        drow = cur.fetchone()
        if drow is None:
            return {"clock": None, "applied": 0, "decisions": []}
        d = dict(drow)

    real_now = datetime.now(timezone.utc)
    vnow = compute_virtual_now(d, real_now)

    if d["status"] != "playing":
        return {
            "clock": {"status": d["status"], "speed": d["speed"], "virtual_now": vnow.isoformat()},
            "applied": 0,
            "decisions": [],
        }

    start_time = d["created_at"]
    events = Scenario.events_between(d["scenario_id"], int(d["seed"]), start_time, d["applied_through"], vnow)

    for ev in events:
        record_event(conn, queue_id, ev.type, ev.number, ev.source_level, ev.at, payload=ev.payload)

    with conn.cursor() as cur:
        cur.execute("UPDATE demo_runs SET applied_through = %s WHERE queue_id = %s", (vnow, queue_id))
        cur.execute("SELECT id FROM sessions WHERE queue_id = %s AND status = 'active'", (queue_id,))
        active_sessions = [str(r["id"]) for r in cur.fetchall()]

    decisions = []
    for sid in active_sessions:
        res = evaluate_session(conn, sid, vnow, "demo_advance", allow_llm=True, config=config)
        if res:
            decisions.append(res)

    return {
        "clock": {"status": d["status"], "speed": d["speed"], "virtual_now": vnow.isoformat()},
        "applied": len(events),
        "decisions": decisions,
    }


def control_demo_queue(
    conn: Any,
    queue_id: str,
    action: str,
    speed: int | None,
    scenario_id: str | None,
    config: dict[str, Any],
) -> dict[str, Any]:
    with conn.cursor() as cur:
        cur.execute("SELECT * FROM demo_runs WHERE queue_id = %s FOR UPDATE", (queue_id,))
        drow = cur.fetchone()
        if drow is None:
            return {"error": "demo_not_found"}
        d = dict(drow)

    real_now = datetime.now(timezone.utc)
    vnow = compute_virtual_now(d, real_now)

    if action == "play":
        with conn.cursor() as cur:
            # Resume from now and skip events that would have fired while paused,
            # so pressing Play does not burst a backlog of calls into the queue.
            cur.execute(
                "UPDATE demo_runs SET status = 'playing', virtual_base = %s, real_base = %s, applied_through = %s WHERE queue_id = %s",
                (vnow, real_now, vnow, queue_id),
            )
    elif action == "pause":
        with conn.cursor() as cur:
            cur.execute(
                "UPDATE demo_runs SET status = 'paused', virtual_base = %s, real_base = %s WHERE queue_id = %s",
                (vnow, real_now, queue_id),
            )
    elif action == "set_speed" and speed is not None:
        clamped = max(1, min(60, int(speed)))
        with conn.cursor() as cur:
            cur.execute(
                "UPDATE demo_runs SET speed = %s, virtual_base = %s, real_base = %s WHERE queue_id = %s",
                (clamped, vnow, real_now, queue_id),
            )
    elif action in {"reset", "set_scenario"}:
        next_scenario = scenario_id or d["scenario_id"]
        start_time = datetime.now(get_timezone())
        init = Scenario.init(next_scenario, int(d["seed"]), start_time)
        with conn.cursor() as cur:
            cur.execute("DELETE FROM sessions WHERE queue_id = %s", (queue_id,))
            cur.execute("UPDATE tickets SET claimed_at = NULL WHERE queue_id = %s", (queue_id,))
            cur.execute(
                """
                UPDATE demo_runs
                SET scenario_id = %s, status = 'paused', speed = 1,
                    virtual_base = %s, real_base = %s, applied_through = %s
                WHERE queue_id = %s
                """,
                (next_scenario, start_time, real_now, start_time, queue_id),
            )
        record_event(conn, queue_id, "reset", init["initial_called"], 3, start_time)

    return advance_demo_queue(conn, queue_id, config)


def view_as_demo_role(conn: Any, queue_id: str, role: str, config: dict[str, Any]) -> dict[str, Any]:
    if role == "staff":
        with conn.cursor() as cur:
            cur.execute("SELECT expires_at FROM queues WHERE id = %s", (queue_id,))
            qrow = cur.fetchone()
        token, exp = mint_token(
            conn,
            role="staff",
            queue_id=queue_id,
            session_id=None,
            ttl_hours=int(config.get("staff_token_ttl_hours", 8)),
            queue_expires_at=qrow["expires_at"] if qrow else None,
        )
        return {"role": "staff", "token": token, "expires_at": exp.isoformat()}

    with conn.cursor() as cur:
        cur.execute("SELECT claimed_at FROM tickets WHERE queue_id = %s AND ticket_code = 'K7P2QX'", (queue_id,))
        trow = cur.fetchone()
    if trow and trow["claimed_at"] is None:
        srow, token, exp = claim_ticket(conn, queue_id, "K7P2QX", config)
    else:
        srow, token, exp = resume_ticket(conn, queue_id, "K7P2QX", config)
    return {
        "role": "student",
        "token": token,
        "session_id": str(srow["id"]),
        "queue_number": srow["queue_number"],
        "expires_at": exp.isoformat(),
    }
