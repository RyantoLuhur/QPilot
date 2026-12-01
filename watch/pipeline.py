from __future__ import annotations

import json
import time
from datetime import datetime, timedelta, timezone
from typing import Any

from agent.escalate import ToolContext, escalate
from agent.gate import Decision, NeedLlm, WatchSnapshot, decide
from engine.calculator import EngineInput, compute
from notify.dispatcher import dispatch as dispatch_notification
from notify.templates import render_template
from state.service import fetch_queue_events, get_resolved_state


def _parse_dt(val: Any) -> datetime | None:
    if val is None:
        return None
    if isinstance(val, datetime):
        return val
    return datetime.fromisoformat(str(val))


def _compute_next_eval_at(
    queue_now: datetime,
    m: int,
    l_depart: datetime | None,
    d_safe: datetime | None,
    last_data_at: datetime | None,
    config: dict[str, Any],
) -> datetime:
    candidates: list[datetime] = []
    lead = int(config.get("lead", 5))
    stale_limit = int(config.get("staleness_limit_minutes", 5))
    if l_depart is not None:
        candidates.append(l_depart - timedelta(minutes=lead))
    if d_safe is not None:
        candidates.append(d_safe - timedelta(minutes=5))
    if last_data_at is not None:
        candidates.append(last_data_at + timedelta(minutes=stale_limit))
    candidates.append(queue_now + timedelta(seconds=60 if m <= 10 else 300))
    future = [c for c in candidates if c > queue_now]
    return min(future) if future else (queue_now + timedelta(seconds=60))


def build_snapshot_and_engine(
    conn: Any,
    session_row: dict[str, Any],
    queue_now: datetime,
    config: dict[str, Any],
    llm_allowed: bool = True,
) -> tuple[WatchSnapshot, Any, Any]:
    queue_id = str(session_row["queue_id"])
    session_id = str(session_row["id"])
    qstate, resolved = get_resolved_state(conn, queue_id, queue_now, config)
    events = fetch_queue_events(conn, queue_id, limit=200)

    c_num = resolved.called_number or 0
    n_num = int(session_row["queue_number"])
    skipped_or_withdrawn = sorted(set(qstate["skipped"] or []) | set(qstate["withdrawn"] or []))
    s_between = [x for x in skipped_or_withdrawn if c_num < x < n_num]

    cutoff = queue_now - timedelta(minutes=60)
    call_times = sorted(
        ev["occurred_at"]
        for ev in events
        if ev.get("accepted", True) and ev["type"] == "called" and ev["occurred_at"] >= cutoff
    )

    plan = session_row.get("plan") or {}
    travel_minutes = plan.get("travel_minutes")
    buffer_minutes = plan.get("buffer_minutes")
    available_from = _parse_dt(plan.get("available_from"))

    eng_in = EngineInput(
        n=n_num,
        c=c_num,
        skipped_or_withdrawn_between=s_between,
        t_now=queue_now,
        call_times=call_times,
        A=int(config.get("A", 3)),
        T=float(config.get("T", 3.0)),
        W=int(config.get("W", 10)),
        k0=int(config.get("k0", 5)),
        k_f=int(config.get("k_f", 4)),
        spread=float(config.get("spread", 0.30)),
        data_age_seconds=resolved.data_age_seconds,
        aging_after_seconds=float(config.get("aging_after_minutes", 2)) * 60.0,
        stale_limit_seconds=float(config.get("staleness_limit_minutes", 5)) * 60.0,
        travel_minutes=travel_minutes,
        buffer_minutes=buffer_minutes,
        available_from=available_from,
    )
    eng_out = compute(eng_in)

    with conn.cursor() as cur:
        cur.execute(
            "SELECT type, dedupe_key, queue_time FROM notifications WHERE session_id = %s ORDER BY created_at DESC LIMIT 50",
            (session_id,),
        )
        notifs = list(cur.fetchall())

    sent_types = {n["type"] for n in notifs}
    sent_fps = {n["dedupe_key"] for n in notifs}
    last_notif_at = notifs[0]["queue_time"] if notifs else None
    last_refresh_at = next((n["queue_time"] for n in notifs if n["type"] == "ask_refresh"), None)

    eval_snap = session_row.get("eval_snapshot") or {}
    possible_offset = int(config.get("possible_missed_offset", 4))
    in_service = bool(session_row.get("in_service")) or (n_num in (qstate["in_service"] or []))
    called_flag = resolved.called_number is not None and resolved.called_number >= n_num
    possible_missed_flag = (
        resolved.called_number is not None
        and resolved.called_number >= n_num + possible_offset
        and not in_service
    )

    snap = WatchSnapshot(
        t_now=queue_now,
        session_status=session_row["status"],
        in_service=in_service,
        called=called_flag,
        possible_missed=possible_missed_flag,
        missed_confirmed=(session_row["status"] == "missed_confirmed"),
        called_number=resolved.called_number,
        source_level=resolved.source_level,
        data_age_seconds=resolved.data_age_seconds,
        stale=resolved.stale,
        reports_conflict=resolved.reports_conflict,
        m=eng_out.m,
        lambda_per_min=eng_out.lambda_per_min,
        confidence=eng_out.confidence,
        eta_low=eng_out.eta.low if eng_out.eta else None,
        eta_point=eng_out.eta.point if eng_out.eta else None,
        eta_high=eng_out.eta.high if eng_out.eta else None,
        d_safe=eng_out.d_safe,
        l_depart=eng_out.l_depart,
        conflict=bool(eng_out.conflict and eng_out.conflict.flag),
        needed_shift_minutes=eng_out.conflict.needed_shift_minutes if eng_out.conflict else 0,
        plan_version=int(session_row.get("plan_version", 0)),
        negotiation_status=str(plan.get("negotiation_status", "none")),
        last_notified_eta_point=_parse_dt(eval_snap.get("last_eta_point")),
        last_notified_lambda=eval_snap.get("last_lambda"),
        last_notified_l_depart=_parse_dt(eval_snap.get("last_l_depart")),
        sent_types=sent_types,
        sent_fingerprints=sent_fps,
        last_notification_at=last_notif_at,
        last_refresh_ask_at=last_refresh_at,
        llm_allowed=llm_allowed and (int(session_row.get("llm_calls_used", 0)) < int(config.get("llm_calls_per_session", 5))),
        watch_mode=str(config.get("watch_mode", "agent")),
    )
    return snap, eng_out, resolved


def evaluate_session(
    conn: Any,
    session_id: str,
    queue_now: datetime,
    trigger: str,
    allow_llm: bool,
    config: dict[str, Any],
) -> dict[str, Any] | None:
    t0 = time.monotonic()
    lock_until = queue_now + timedelta(seconds=20)
    with conn.cursor() as cur:
        cur.execute(
            """
            UPDATE sessions
            SET eval_lock_until = %s
            WHERE id = %s AND (eval_lock_until IS NULL OR eval_lock_until < %s)
            RETURNING *
            """,
            (lock_until, session_id, queue_now),
        )
        srow = cur.fetchone()
    if srow is None:
        return None

    sdict = dict(srow)
    snap, eng_out, resolved = build_snapshot_and_engine(conn, sdict, queue_now, config, llm_allowed=allow_llm)
    outcome = decide(snap, config)

    llm_calls = 0
    in_tok = 0
    out_tok = 0
    esc_reason: str | None = None
    pending_esc: str | None = None

    if isinstance(outcome, NeedLlm):
        esc_reason = outcome.escalation_reason
        if allow_llm and snap.llm_allowed:
            ctx = ToolContext(session_id=session_id, queue_id=str(sdict["queue_id"]), t_now=queue_now)
            decision, llm_calls, in_tok, out_tok = escalate(snap, esc_reason, ctx, config)
        else:
            if not allow_llm:
                pending_esc = esc_reason
            fallback_snap = WatchSnapshot(**{**snap.__dict__, "llm_allowed": False})
            fb = decide(fallback_snap, config)
            assert isinstance(fb, Decision)
            decision = Decision(
                action=fb.action,
                template_type=fb.template_type,
                reason_code=fb.reason_code,
                reason_text=fb.reason_text,
                mode="Rules fallback" if allow_llm else "Rules",
                label=fb.label,
                dedupe_fingerprint=fb.dedupe_fingerprint,
            )
    else:
        decision = outcome

    notif_id: str | None = None
    if decision.action != "silent":
        text = decision.text or render_template(
            decision.template_type or decision.action,
            queue_number=int(sdict["queue_number"]),
            m=snap.m,
            eta_low=snap.eta_low,
            eta_high=snap.eta_high,
            d_safe=snap.d_safe,
            l_depart=snap.l_depart,
        )
        dedupe_key = decision.dedupe_fingerprint or f"{decision.action}:{int(queue_now.timestamp() // 180)}"
        notif_id = dispatch_notification(
            conn,
            session_id=session_id,
            notif_type=decision.template_type or decision.action,
            text=text,
            reason=decision.reason_text,
            mode=decision.mode,
            dedupe_key=dedupe_key,
            queue_time=queue_now,
        )

    latency_ms = int((time.monotonic() - t0) * 1000)
    inputs_summary = {
        "m": snap.m,
        "called": snap.called_number,
        "lambda": snap.lambda_per_min,
        "confidence": snap.confidence,
        "stale": snap.stale,
        "conflict": snap.conflict,
    }

    with conn.cursor() as cur:
        # Collapse consecutive identical silent decisions
        if decision.action == "silent":
            cur.execute(
                "SELECT id, action, reason FROM decisions WHERE session_id = %s ORDER BY id DESC LIMIT 1",
                (session_id,),
            )
            last_dec = cur.fetchone()
            if last_dec and last_dec["action"] == "silent" and last_dec["reason"] == decision.reason_text:
                cur.execute(
                    "UPDATE decisions SET repeat_count = repeat_count + 1, last_at = now() WHERE id = %s",
                    (last_dec["id"],),
                )
            else:
                cur.execute(
                    """
                    INSERT INTO decisions
                      (session_id, queue_time, trigger, mode, action, label, escalation_reason, reason, inputs, notification_id, llm_calls, latency_ms)
                    VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s::jsonb, %s, %s, %s)
                    """,
                    (
                        session_id,
                        queue_now,
                        trigger,
                        decision.mode,
                        decision.action,
                        decision.label,
                        esc_reason,
                        decision.reason_text,
                        json.dumps(inputs_summary),
                        notif_id,
                        llm_calls,
                        latency_ms,
                    ),
                )
        else:
            cur.execute(
                """
                INSERT INTO decisions
                  (session_id, queue_time, trigger, mode, action, label, escalation_reason, reason, inputs, notification_id, llm_calls, latency_ms)
                VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s::jsonb, %s, %s, %s)
                """,
                (
                    session_id,
                    queue_now,
                    trigger,
                    decision.mode,
                    decision.action,
                    decision.label,
                    esc_reason,
                    decision.reason_text,
                    json.dumps(inputs_summary),
                    notif_id,
                    llm_calls,
                    latency_ms,
                ),
            )

        if llm_calls > 0:
            cur.execute(
                """
                INSERT INTO llm_usage (day, calls, input_tokens, output_tokens)
                VALUES (CURRENT_DATE, %s, %s, %s)
                ON CONFLICT (day) DO UPDATE
                SET calls = llm_usage.calls + EXCLUDED.calls,
                    input_tokens = llm_usage.input_tokens + EXCLUDED.input_tokens,
                    output_tokens = llm_usage.output_tokens + EXCLUDED.output_tokens
                """,
                (llm_calls, in_tok, out_tok),
            )

        new_eval_snap = dict(sdict.get("eval_snapshot") or {})
        if notif_id is not None and snap.eta_point is not None:
            new_eval_snap["last_eta_point"] = snap.eta_point.isoformat()
            new_eval_snap["last_lambda"] = snap.lambda_per_min
        if notif_id is not None and snap.l_depart is not None and decision.action == "leave_by":
            new_eval_snap["last_l_depart"] = snap.l_depart.isoformat()

        next_eval = _compute_next_eval_at(
            queue_now,
            snap.m,
            snap.l_depart,
            snap.d_safe,
            resolved.updated_at,
            config,
        )
        cur.execute(
            """
            UPDATE sessions
            SET last_eval_at = %s,
                next_eval_at = %s,
                eval_lock_until = NULL,
                eval_snapshot = %s::jsonb,
                pending_escalation = %s,
                llm_calls_used = llm_calls_used + %s
            WHERE id = %s
            """,
            (queue_now, next_eval, json.dumps(new_eval_snap), pending_esc, llm_calls, session_id),
        )

    return {
        "action": decision.action,
        "mode": decision.mode,
        "reason": decision.reason_text,
        "notification_id": notif_id,
    }


def run_housekeeping(conn: Any) -> int:
    with conn.cursor() as cur:
        cur.execute("DELETE FROM queues WHERE kind = 'demo' AND expires_at IS NOT NULL AND expires_at < now()")
        deleted_demos = cur.rowcount or 0
        cur.execute("DELETE FROM rate_limits WHERE window_start < now() - interval '1 day'")
        cur.execute("DELETE FROM push_subscriptions WHERE failure_count >= 5")
    return deleted_demos


def run_tick(conn: Any, config: dict[str, Any]) -> dict[str, Any]:
    with conn.cursor() as cur:
        cur.execute(
            """
            SELECT s.id, q.kind
            FROM sessions s
            JOIN queues q ON q.id = s.queue_id
            LEFT JOIN demo_runs d ON d.queue_id = q.id
            WHERE s.status = 'active'
              AND q.status = 'open'
              AND (q.kind = 'live' OR d.status = 'playing')
              AND (s.pending_escalation IS NOT NULL OR s.next_eval_at IS NULL OR s.next_eval_at <= now())
            ORDER BY s.next_eval_at ASC NULLS FIRST
            LIMIT %s
            """,
            (int(config.get("tick_max_sessions", 50)),),
        )
        due = list(cur.fetchall())

    if not due:
        return {"status": "idle", "evaluated": 0}

    budget = float(config.get("tick_time_budget_seconds", 20))
    start = time.monotonic()
    evaluated = 0
    for row in due:
        if time.monotonic() - start >= budget:
            break
        evaluate_session(conn, str(row["id"]), datetime.now(timezone.utc), "tick", allow_llm=True, config=config)
        evaluated += 1

    return {"status": "ok", "evaluated": evaluated}


def run_keepalive(conn: Any) -> dict[str, Any]:
    with conn.cursor() as cur:
        cur.execute("UPDATE heartbeat SET at = now() WHERE id = 1 RETURNING at")
        hrow = cur.fetchone()
        if hrow is None:
            cur.execute("INSERT INTO heartbeat (id, at) VALUES (1, now()) RETURNING at")
            hrow = cur.fetchone()
    deleted = run_housekeeping(conn)
    return {
        "status": "ok",
        "heartbeat_at": hrow["at"].isoformat() if hrow else datetime.now(timezone.utc).isoformat(),
        "deleted_demo_queues": deleted,
    }
