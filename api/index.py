from __future__ import annotations

import asyncio
import json
import logging
import os
import time
import uuid
from datetime import datetime, timedelta, timezone
from typing import Any

from fastapi import BackgroundTasks, FastAPI, Header, Query, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse, StreamingResponse
from pydantic import BaseModel, Field

from agent.escalate import ToolContext, handle_message
from agent.llm import llm_configuration_status
from agent.parse import parse_constraints, resolve_local_time
from api.deps import get_queue_clock, require_auth, require_staff, require_student, verify_tick_token
from api.errors import ApiError, api_error_handler, error_response
from api.rate_limit import check_rate_limit, hash_ip
from db.config import get_staff_access_code, get_timezone, is_demo_mode, load_config
from db.connection import DatabaseUnavailableError, get_connection
from demo.service import advance_demo_queue, control_demo_queue, get_or_create_demo_queue, view_as_demo_role
from notify.dispatcher import dispatch as dispatch_notification
from notify.templates import render_template
from sessions.service import AuthError, claim_ticket, resume_ticket, revoke_token, staff_login
from sim.scenarios import Scenario
from state.resolver import SOURCE_LABELS, validate_student_report
from state.service import ConflictActionError, apply_staff_action, fetch_queue_events, get_resolved_state, record_event
from watch.pipeline import build_snapshot_and_engine, evaluate_session, run_keepalive, run_tick

app = FastAPI(title="QueuePilot API", version="1.1.0")
app.add_exception_handler(ApiError, api_error_handler)
logger = logging.getLogger("queuepilot.api")


@app.exception_handler(DatabaseUnavailableError)
async def db_unavailable_handler(request: Request, exc: DatabaseUnavailableError) -> JSONResponse:
    return error_response(503, "service_unavailable", str(exc), request_id=getattr(request.state, "request_id", None))


@app.exception_handler(RequestValidationError)
async def validation_handler(request: Request, exc: RequestValidationError) -> JSONResponse:
    return error_response(
        422,
        "validation_error",
        "Request body failed validation.",
        details={"errors": exc.errors()},
        request_id=getattr(request.state, "request_id", None),
    )


@app.middleware("http")
async def add_request_id(request: Request, call_next: Any) -> Any:
    req_id = str(uuid.uuid4())
    request.state.request_id = req_id
    try:
        response = await call_next(request)
    except Exception as exc:
        route = getattr(request.scope.get("route"), "path", "unmatched")
        logger.error(
            "stage=http_request_failed request_id=%s method=%s route=%s error_type=%s",
            req_id, request.method, route, type(exc).__name__,
        )
        raise
    if response.status_code >= 400:
        route = getattr(request.scope.get("route"), "path", "unmatched")
        logger.warning(
            "stage=http_response_error request_id=%s method=%s route=%s status=%s",
            req_id, request.method, route, response.status_code,
        )
    response.headers["X-Request-Id"] = req_id
    return response


def _iso(dt: datetime | None) -> str | None:
    if dt is None:
        return None
    tz = get_timezone()
    local = dt.astimezone(tz) if dt.tzinfo else dt.replace(tzinfo=tz)
    return local.isoformat()


def _resolve_target_queue(conn: Any, x_demo_session: str | None, config: dict[str, Any]) -> str:
    if is_demo_mode():
        demo = get_or_create_demo_queue(conn, x_demo_session, config)
        return str(demo["demo_session_id"])
    with conn.cursor() as cur:
        cur.execute("SELECT id FROM queues WHERE kind = 'live' AND status = 'open' ORDER BY created_at DESC LIMIT 1")
        row = cur.fetchone()
    if row is None:
        raise ApiError(404, "queue_not_found", "No open live queue found.")
    return str(row["id"])


class TicketCodeBody(BaseModel):
    ticket_code: str


class StaffLoginBody(BaseModel):
    code: str


class MessageBody(BaseModel):
    text: str = Field(..., min_length=1, max_length=500)


class NegotiationBody(BaseModel):
    decision: str = Field(..., pattern="^(accept|decline)$")


class ReportBody(BaseModel):
    number: Any


class PushSubscribeBody(BaseModel):
    endpoint: str
    p256dh: str
    auth: str


class PushDeleteBody(BaseModel):
    endpoint: str | None = None


class StaffActionBody(BaseModel):
    action: str = Field(..., pattern="^(call_next|skip|withdrawn|completed|started|reset)$")
    number: int | None = None
    client_action_id: str | None = None


class DemoViewAsBody(BaseModel):
    role: str = Field(..., pattern="^(student|staff)$")


class DemoControlBody(BaseModel):
    action: str = Field(..., pattern="^(play|pause|set_speed|set_scenario|reset)$")
    speed: int | None = None
    scenario_id: str | None = None


@app.get("/api/health")
def health(deep: int = Query(default=0)) -> dict[str, Any]:
    if not deep:
        return {"status": "ok"}
    t0 = time.monotonic()
    with get_connection() as conn:
        with conn.cursor() as cur:
            cur.execute("SELECT 1")
            cur.execute("SELECT coalesce(calls, 0) AS calls FROM llm_usage WHERE day = CURRENT_DATE")
            row = cur.fetchone()
    return {
        "status": "ok",
        "db_latency_ms": int((time.monotonic() - t0) * 1000),
        "llm_calls_today": int(row["calls"]) if row else 0,
    }


@app.get("/api/config/public")
def public_config() -> dict[str, Any]:
    cfg = load_config()
    demo_on = is_demo_mode()
    return {
        "demo_mode": demo_on,
        "timezone": cfg.get("timezone", "Asia/Kuala_Lumpur"),
        "staleness_limit_minutes": int(cfg.get("staleness_limit_minutes", 5)),
        "staff_code_hint": get_staff_access_code() if demo_on else None,
    }


@app.post("/api/auth/student/claim")
def auth_student_claim(
    body: TicketCodeBody,
    request: Request,
    x_demo_session: str | None = Header(default=None, alias="X-Demo-Session"),
) -> dict[str, Any]:
    cfg = load_config()
    ip_h = hash_ip(request.client.host if request.client else None)
    with get_connection() as conn:
        check_rate_limit(conn, f"claim:{ip_h}", 20, 3600)
        queue_id = _resolve_target_queue(conn, x_demo_session, cfg)
        try:
            srow, token, exp = claim_ticket(conn, queue_id, body.ticket_code, cfg)
        except AuthError as exc:
            # The shared demo ticket is one queue-wide view. Let each device
            # resume its existing demo session and mint its own auth token.
            if is_demo_mode() and body.ticket_code.strip().upper() == "K7P2QX":
                try:
                    srow, token, exp = resume_ticket(conn, queue_id, body.ticket_code, cfg)
                except AuthError:
                    raise ApiError(exc.status_code, exc.code, exc.message) from exc
            else:
                raise ApiError(exc.status_code, exc.code, exc.message) from exc
    return {
        "token": token,
        "expires_at": _iso(exp),
        "session_id": str(srow["id"]),
        "queue_id": queue_id,
        "queue_number": int(srow["queue_number"]),
        "demo_session_id": queue_id if is_demo_mode() else None,
    }


@app.post("/api/auth/student/resume")
def auth_student_resume(
    body: TicketCodeBody,
    request: Request,
    x_demo_session: str | None = Header(default=None, alias="X-Demo-Session"),
) -> dict[str, Any]:
    cfg = load_config()
    ip_h = hash_ip(request.client.host if request.client else None)
    with get_connection() as conn:
        check_rate_limit(conn, f"resume:{ip_h}", 30, 3600)
        queue_id = _resolve_target_queue(conn, x_demo_session, cfg)
        try:
            srow, token, exp = resume_ticket(conn, queue_id, body.ticket_code, cfg)
        except AuthError as exc:
            raise ApiError(exc.status_code, exc.code, exc.message) from exc
    return {
        "token": token,
        "expires_at": _iso(exp),
        "session_id": str(srow["id"]),
        "queue_id": queue_id,
        "queue_number": int(srow["queue_number"]),
        "status": srow["status"],
        "demo_session_id": queue_id if is_demo_mode() else None,
    }


@app.post("/api/auth/staff/login")
def auth_staff_login(
    body: StaffLoginBody,
    request: Request,
    x_demo_session: str | None = Header(default=None, alias="X-Demo-Session"),
) -> dict[str, Any]:
    cfg = load_config()
    ip_h = hash_ip(request.client.host if request.client else None)
    with get_connection() as conn:
        check_rate_limit(conn, f"staff_login:{ip_h}", 15, 900)
        queue_id = _resolve_target_queue(conn, x_demo_session, cfg)
        try:
            token, exp = staff_login(conn, queue_id, body.code, cfg)
        except AuthError as exc:
            raise ApiError(exc.status_code, exc.code, exc.message) from exc
    return {
        "token": token,
        "expires_at": _iso(exp),
        "queue_id": queue_id,
        "demo_session_id": queue_id if is_demo_mode() else None,
    }


@app.get("/api/auth/me")
def auth_me(authorization: str | None = Header(default=None, alias="Authorization")) -> dict[str, Any]:
    with get_connection() as conn:
        claims = require_auth(conn, authorization)
    return {
        "role": claims["role"],
        "queue_id": str(claims["queue_id"]),
        "session_id": str(claims["session_id"]) if claims["session_id"] else None,
        "expires_at": _iso(claims["expires_at"]),
    }


@app.post("/api/auth/logout")
def auth_logout(authorization: str | None = Header(default=None, alias="Authorization")) -> dict[str, Any]:
    with get_connection() as conn:
        require_auth(conn, authorization)
        revoke_token(conn, authorization[7:].strip())
    return {"status": "logged_out"}


@app.get("/api/queue/state")
def queue_state(authorization: str | None = Header(default=None, alias="Authorization")) -> dict[str, Any]:
    cfg = load_config()
    with get_connection() as conn:
        claims = require_auth(conn, authorization)
        queue_id = str(claims["queue_id"])
        if is_demo_mode():
            advance_demo_queue(conn, queue_id, cfg)
        q_now = get_queue_clock(conn, queue_id)
        qstate, resolved = get_resolved_state(conn, queue_id, q_now, cfg)
    return {
        "called_number": resolved.called_number,
        "active_numbers": list(qstate["in_service"] or []),
        "skipped": list(qstate["skipped"] or []),
        "withdrawn": list(qstate["withdrawn"] or []),
        "completed": list(qstate["completed"] or []),
        "source": {"level": resolved.source_level, "label": resolved.source_label},
        "updated_at": _iso(resolved.updated_at),
        "queue_time": _iso(q_now),
        "freshness": resolved.freshness,
        "stale": resolved.stale,
        "reports_conflict": resolved.reports_conflict,
        "is_synthetic": is_demo_mode(),
    }


@app.get("/api/queue/events")
def queue_events(
    limit: int = Query(default=10, ge=1, le=50),
    authorization: str | None = Header(default=None, alias="Authorization"),
) -> dict[str, Any]:
    with get_connection() as conn:
        claims = require_staff(conn, authorization)
        events = fetch_queue_events(conn, str(claims["queue_id"]), limit=limit)
    return {
        "events": [
            {
                "id": ev["id"],
                "type": ev["type"],
                "queue_number": ev["queue_number"],
                "source_level": ev["source_level"],
                "accepted": ev["accepted"],
                "occurred_at": _iso(ev["occurred_at"]),
            }
            for ev in events
        ]
    }


@app.get("/api/queue/stream")
async def queue_stream(
    token: str | None = Query(default=None),
    authorization: str | None = Header(default=None, alias="Authorization"),
) -> StreamingResponse:
    auth_header = authorization or (f"Bearer {token}" if token else None)
    with get_connection() as conn:
        claims = require_auth(conn, auth_header)
        queue_id = str(claims["queue_id"])

    async def event_generator():
        last_version: int | None = None
        try:
            with get_connection() as conn:
                for tick in range(15):
                    with conn.cursor() as cur:
                        cur.execute(
                            "SELECT version, called_number, in_service FROM queue_state WHERE queue_id = %s",
                            (queue_id,),
                        )
                        row = cur.fetchone()
                    conn.commit()
                    if row:
                        ver = int(row["version"])
                        event_data = json.dumps({
                            "version": ver,
                            "called_number": row["called_number"],
                            "active_numbers": list(row["in_service"] or []),
                        })
                        if last_version is None:
                            last_version = ver
                            yield f"event: init\ndata: {event_data}\n\n"
                        elif ver != last_version:
                            last_version = ver
                            yield f"event: queue_update\ndata: {event_data}\n\n"
                    if tick % 5 == 4:
                        yield ": keepalive\n\n"
                    await asyncio.sleep(1.0)
        except Exception:
            yield ": retry\n\n"

    return StreamingResponse(
        event_generator(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )


def _evaluate_polled_session(session_id: str, queue_now: datetime, config: dict[str, Any]) -> None:
    try:
        with get_connection() as conn:
            evaluate_session(conn, session_id, queue_now, "poll", allow_llm=False, config=config)
    except Exception:
        # A background notification/evaluation failure must not affect ETA reads.
        return


@app.get("/api/sessions/{session_id}")
def get_session_view(
    session_id: str,
    background_tasks: BackgroundTasks,
    fast: bool = Query(default=False),
    authorization: str | None = Header(default=None, alias="Authorization"),
) -> dict[str, Any]:
    cfg = load_config()
    with get_connection() as conn:
        claims = require_student(conn, authorization, session_id=session_id)
        queue_id = str(claims["queue_id"])
        if is_demo_mode():
            advance_demo_queue(conn, queue_id, cfg)
        q_now = get_queue_clock(conn, queue_id)

        with conn.cursor() as cur:
            cur.execute("SELECT * FROM sessions WHERE id = %s", (session_id,))
            srow = cur.fetchone()
        if srow is None:
            raise ApiError(404, "session_not_found", "Session not found.")

        # Layer 1 only inside GET (no LLM)
        if srow["status"] == "active":
            if fast:
                background_tasks.add_task(_evaluate_polled_session, session_id, q_now, cfg)
            else:
                evaluate_session(conn, session_id, q_now, "poll", allow_llm=False, config=cfg)
                with conn.cursor() as cur:
                    cur.execute("SELECT * FROM sessions WHERE id = %s", (session_id,))
                    srow = cur.fetchone()

        sdict = dict(srow)
        snap, eng_out, resolved = build_snapshot_and_engine(conn, sdict, q_now, cfg, llm_allowed=False)
        with conn.cursor() as cur:
            cur.execute("SELECT in_service FROM queue_state WHERE queue_id = %s", (queue_id,))
            qs = cur.fetchone()

    plan = sdict.get("plan") or {}
    return {
        "session": {
            "id": str(sdict["id"]),
            "status": sdict["status"],
            "queue_number": int(sdict["queue_number"]),
            "in_service": snap.in_service,
            "flags": {
                "called": snap.called,
                "possible_missed": snap.possible_missed,
                "staff_confirmed_missed": snap.missed_confirmed,
            },
        },
        "queue": {
            "called_number": resolved.called_number,
            "active_numbers": list(qs["in_service"] or []) if qs else [],
            "source": {"level": resolved.source_level, "label": resolved.source_label},
            "updated_at": _iso(resolved.updated_at),
            "queue_time": _iso(q_now),
            "freshness": resolved.freshness,
            "stale": resolved.stale,
            "reports_conflict": resolved.reports_conflict,
            "is_synthetic": is_demo_mode(),
        },
        "eta": (
            {
                "low": _iso(eng_out.eta.low),
                "point": _iso(eng_out.eta.point),
                "high": _iso(eng_out.eta.high),
                "confidence": eng_out.confidence,
                "numbers_ahead": eng_out.m,
                "as_of": _iso(q_now),
            }
            if eng_out.eta
            else None
        ),
        "eta_unavailable_reason": "number_already_called" if eng_out.eta is None else None,
        "plan": {
            "available_from": plan.get("available_from"),
            "travel_minutes": plan.get("travel_minutes"),
            "buffer_minutes": plan.get("buffer_minutes"),
            "location_label": plan.get("location_label"),
            "safe_arrival_deadline": _iso(eng_out.d_safe),
            "leave_by": _iso(eng_out.l_depart),
            "conflict": snap.conflict,
            "needed_shift_minutes": snap.needed_shift_minutes,
            "negotiation_status": snap.negotiation_status,
            "version": int(sdict.get("plan_version", 0)),
        },
    }


@app.post("/api/sessions/{session_id}/message")
def post_session_message(
    session_id: str,
    body: MessageBody,
    request: Request,
    authorization: str | None = Header(default=None, alias="Authorization"),
) -> dict[str, Any]:
    cfg = load_config()
    request_id = getattr(request.state, "request_id", "unknown")
    session_ref = hash_ip(session_id)
    logger.info("stage=student_message_received request_id=%s session_ref=%s chars=%s", request_id, session_ref, len(body.text))
    with get_connection() as conn:
        claims = require_student(conn, authorization, session_id=session_id)
        check_rate_limit(conn, f"msg:{session_id}", int(cfg.get("messages_per_session_10m", 10)), 600)
        queue_id = str(claims["queue_id"])
        q_now = get_queue_clock(conn, queue_id)

        with conn.cursor() as cur:
            cur.execute("SELECT * FROM sessions WHERE id = %s", (session_id,))
            srow = cur.fetchone()
        if srow is None:
            raise ApiError(404, "session_not_found", "Session not found.")
        sdict = dict(srow)

        # Reserve the LLM budget atomically only when deterministic parsing cannot
        # classify the message. Capped/unconfigured sessions continue with Rules.
        deterministic = parse_constraints(body.text, q_now, cfg)
        message_cfg = dict(cfg)
        llm_config_status = llm_configuration_status()
        needs_message_llm = deterministic.intent in {"unclear", "question"}
        should_parse_with_llm = needs_message_llm and llm_config_status == "ready"
        logger.info(
            "stage=message_classified request_id=%s session_ref=%s intent=%s llm_configuration=%s",
            request_id, session_ref, deterministic.intent, llm_config_status,
        )
        llm_allowed = should_parse_with_llm
        llm_block_reason: str | None = None
        if should_parse_with_llm:
            ip_h = hash_ip(request.client.host if request.client else None)
            with conn.cursor() as cur:
                cur.execute("SELECT llm_calls_used FROM sessions WHERE id = %s FOR UPDATE", (session_id,))
                budget_row = cur.fetchone()
                cur.execute("SELECT coalesce(calls, 0) AS calls FROM llm_usage WHERE day = CURRENT_DATE")
                usage_row = cur.fetchone()
            session_cap = int(cfg.get("llm_calls_per_session", 5))
            day_cap = int(cfg.get("llm_calls_per_day", 500))
            session_calls_used = int((budget_row or {}).get("llm_calls_used", 0))
            daily_calls_used = int((usage_row or {}).get("calls", 0))
            session_cap_hit = session_calls_used >= session_cap
            daily_cap_hit = daily_calls_used >= day_cap
            if session_cap_hit or daily_cap_hit:
                llm_allowed = False
                if session_cap_hit and daily_cap_hit:
                    llm_block_reason = "session_and_daily_cap"
                elif session_cap_hit:
                    llm_block_reason = "session_cap"
                else:
                    llm_block_reason = "daily_cap"
            else:
                check_rate_limit(conn, f"llm:{ip_h}", int(cfg.get("llm_calls_per_ip_hour", 20)), 3600)
                with conn.cursor() as cur:
                    cur.execute("UPDATE sessions SET llm_calls_used = llm_calls_used + 1 WHERE id = %s", (session_id,))
                    cur.execute(
                        """
                        INSERT INTO llm_usage (day, calls) VALUES (CURRENT_DATE, 1)
                        ON CONFLICT (day) DO UPDATE SET calls = llm_usage.calls + 1
                        WHERE llm_usage.calls < %s
                        RETURNING calls
                        """
                        , (day_cap,)
                    )
                    if cur.fetchone() is None:
                        cur.execute("UPDATE sessions SET llm_calls_used = greatest(0, llm_calls_used - 1) WHERE id = %s", (session_id,))
                        llm_allowed = False
                        llm_block_reason = "daily_cap_race"
        message_cfg["allow_llm_message_parse"] = llm_allowed
        if llm_block_reason:
            message_cfg["llm_block_reason"] = llm_block_reason
        response_mode = "Agent" if llm_allowed else ("Rules fallback" if needs_message_llm else "Rules")
        if needs_message_llm and not llm_allowed:
            logger.warning(
                "stage=llm_not_started request_id=%s session_ref=%s reason=%s session_calls=%s session_cap=%s daily_calls=%s daily_cap=%s",
                request_id, session_ref,
                llm_block_reason or llm_config_status,
                session_calls_used if should_parse_with_llm else "unknown",
                session_cap if should_parse_with_llm else "unknown",
                daily_calls_used if should_parse_with_llm else "unknown",
                day_cap if should_parse_with_llm else "unknown",
            )
        snap, _, _ = build_snapshot_and_engine(conn, sdict, q_now, cfg, llm_allowed=llm_allowed)
        ctx = ToolContext(session_id=session_id, queue_id=queue_id, t_now=q_now, trace_id=request_id)
        parsed, reply = handle_message(body.text, snap, ctx, message_cfg)
        logger.info(
            "stage=student_message_completed request_id=%s session_ref=%s intent=%s mode=%s llm_status=%s llm_calls=%s reply_chars=%s",
            request_id, session_ref, parsed.intent,
            "Agent" if parsed.used_llm else ("Rules fallback" if parsed.llm_status not in {None, "not_needed"} else "Rules"),
            parsed.llm_status or "not_needed", parsed.llm_calls, len(reply),
        )

        if parsed.llm_calls:
            with conn.cursor() as cur:
                cur.execute(
                    """
                    UPDATE llm_usage
                    SET input_tokens = input_tokens + %s, output_tokens = output_tokens + %s
                    WHERE day = CURRENT_DATE
                    """,
                    (parsed.input_tokens, parsed.output_tokens),
                )

        if parsed.intent == "return_plan":
            old_plan = dict(sdict.get("plan") or {})
            avail_dt = resolve_local_time(parsed.available_from_local, q_now)
            buf_map = cfg.get("buffer_minutes", {"minimal": 2, "normal": 5, "extra": 10})
            buf_mins = int(buf_map.get(parsed.buffer_preference or "normal", 5))
            new_plan = {
                "available_from": avail_dt.isoformat() if avail_dt else old_plan.get("available_from"),
                "travel_minutes": parsed.travel_minutes if parsed.travel_minutes is not None else old_plan.get("travel_minutes", 10),
                "buffer_minutes": buf_mins,
                "location_label": parsed.location_label or old_plan.get("location_label"),
                "negotiation_status": "none",
            }
            with conn.cursor() as cur:
                cur.execute(
                    """
                    UPDATE sessions
                    SET plan = %s::jsonb, plan_version = plan_version + 1
                    WHERE id = %s
                    """,
                    (json.dumps(new_plan), session_id),
                )
            eval_res = evaluate_session(conn, session_id, q_now, "message", allow_llm=True, config=cfg)
            return {
                "intent": "plan_update",
                "reply": reply,
                "parsed": {
                    "available_from": new_plan["available_from"],
                    "travel_minutes": new_plan["travel_minutes"],
                    "buffer_minutes": new_plan["buffer_minutes"],
                    "location_label": new_plan["location_label"],
                },
                "plan": new_plan,
                "evaluation": eval_res,
                "mode": "Agent" if parsed.used_llm else ("Rules fallback" if parsed.llm_calls or response_mode == "Rules fallback" else "Rules"),
                "debug": {"request_id": request_id, "llm_status": parsed.llm_status or "not_needed", "llm_calls": parsed.llm_calls},
            }

        if parsed.intent == "withdraw" and sdict.get("status") == "active":
            with conn.cursor() as cur:
                cur.execute(
                    "UPDATE sessions SET status = 'withdrawn', closed_at = %s WHERE id = %s RETURNING queue_number",
                    (q_now, session_id),
                )
                withdrawn_row = cur.fetchone()
                cur.execute("DELETE FROM push_subscriptions WHERE session_id = %s", (session_id,))
            qnum = int(withdrawn_row["queue_number"]) if withdrawn_row else 0
            record_event(conn, queue_id, "withdraw_request", qnum, 2, q_now, session_id=session_id)
            reply = render_template("withdraw_reminder", queue_number=qnum)
            dispatch_notification(
                conn,
                session_id=session_id,
                notif_type="withdraw_reminder",
                text=reply,
                reason="Student withdrew session (QR-09).",
                mode="Rules",
                dedupe_key="withdraw_reminder",
                queue_time=q_now,
            )
            sdict["status"] = "withdrawn"

        return {
            "intent": parsed.intent,
            "reply": reply,
            "plan": sdict.get("plan"),
            "session_status": sdict.get("status"),
            "mode": "Agent" if parsed.used_llm else ("Rules fallback" if parsed.llm_calls or response_mode == "Rules fallback" else "Rules"),
            "debug": {"request_id": request_id, "llm_status": parsed.llm_status or "not_needed", "llm_calls": parsed.llm_calls},
        }


@app.post("/api/sessions/{session_id}/plan/negotiation")
def post_plan_negotiation(
    session_id: str,
    body: NegotiationBody,
    authorization: str | None = Header(default=None, alias="Authorization"),
) -> dict[str, Any]:
    cfg = load_config()
    with get_connection() as conn:
        claims = require_student(conn, authorization, session_id=session_id)
        queue_id = str(claims["queue_id"])
        q_now = get_queue_clock(conn, queue_id)

        with conn.cursor() as cur:
            cur.execute("SELECT * FROM sessions WHERE id = %s", (session_id,))
            srow = cur.fetchone()
        if srow is None:
            raise ApiError(404, "session_not_found", "Session not found.")
        sdict = dict(srow)
        snap, eng_out, _ = build_snapshot_and_engine(conn, sdict, q_now, cfg, llm_allowed=False)
        plan = dict(sdict.get("plan") or {})

        if body.decision == "accept":
            if eng_out.l_depart is not None:
                plan["available_from"] = eng_out.l_depart.isoformat()
            plan["negotiation_status"] = "accepted"
            with conn.cursor() as cur:
                cur.execute(
                    "UPDATE sessions SET plan = %s::jsonb, plan_version = plan_version + 1 WHERE id = %s",
                    (json.dumps(plan), session_id),
                )
            notif_text = f"Return plan adjusted. Leave by {_iso(eng_out.l_depart)}."
        else:
            plan["negotiation_status"] = "declined"
            with conn.cursor() as cur:
                cur.execute(
                    "UPDATE sessions SET plan = %s::jsonb WHERE id = %s",
                    (json.dumps(plan), session_id),
                )
            notif_text = render_template(
                "conflict_advisory",
                queue_number=int(sdict["queue_number"]),
                d_safe=eng_out.d_safe,
            )
            dispatch_notification(
                conn,
                session_id=session_id,
                notif_type="conflict_advisory",
                text=notif_text,
                reason="Student declined earlier departure.",
                mode="Agent",
                dedupe_key=f"conflict_declined:{sdict['plan_version']}",
                queue_time=q_now,
            )

    return {"status": plan["negotiation_status"], "plan": plan, "message": notif_text}


@app.post("/api/sessions/{session_id}/report")
def post_student_report(
    session_id: str,
    body: ReportBody,
    authorization: str | None = Header(default=None, alias="Authorization"),
) -> dict[str, Any]:
    cfg = load_config()
    with get_connection() as conn:
        claims = require_student(conn, authorization, session_id=session_id)
        queue_id = str(claims["queue_id"])
        q_now = get_queue_clock(conn, queue_id)

        with conn.cursor() as cur:
            cur.execute("SELECT last_issued_number FROM queues WHERE id = %s", (queue_id,))
            qrow = cur.fetchone()
            last_issued = int(qrow["last_issued_number"]) if qrow else 0

        _, resolved = get_resolved_state(conn, queue_id, q_now, cfg)
        ok, valid_num, reason = validate_student_report(
            body.number,
            resolved.called_number,
            last_issued,
            plausible_jump=int(cfg.get("plausible_jump", 15)),
        )
        record_event(
            conn,
            queue_id=queue_id,
            event_type="student_report",
            queue_number=valid_num if ok else None,
            source_level=2,
            occurred_at=q_now,
            accepted=ok,
            session_id=session_id,
            payload={"raw": body.number, "reason": reason} if not ok else {},
        )
        if not ok:
            raise ApiError(
                422,
                "number_rejected",
                "Reported number failed validation.",
                details={"reason": reason},
            )
        evaluate_session(conn, session_id, q_now, "student_report", allow_llm=False, config=cfg)
    return {"accepted": True, "number": valid_num}


@app.post("/api/sessions/{session_id}/withdraw")
def post_withdraw(
    session_id: str,
    authorization: str | None = Header(default=None, alias="Authorization"),
) -> dict[str, Any]:
    with get_connection() as conn:
        claims = require_student(conn, authorization, session_id=session_id)
        queue_id = str(claims["queue_id"])
        q_now = get_queue_clock(conn, queue_id)
        with conn.cursor() as cur:
            cur.execute(
                """
                UPDATE sessions
                SET status = 'withdrawn', closed_at = %s
                WHERE id = %s
                RETURNING queue_number
                """,
                (q_now, session_id),
            )
            row = cur.fetchone()
            cur.execute("DELETE FROM push_subscriptions WHERE session_id = %s", (session_id,))
        qnum = int(row["queue_number"]) if row else 0
        record_event(conn, queue_id, "withdraw_request", qnum, 2, q_now, session_id=session_id)
        msg = render_template("withdraw_reminder", queue_number=qnum)
        dispatch_notification(
            conn,
            session_id=session_id,
            notif_type="withdraw_reminder",
            text=msg,
            reason="Student withdrew session (QR-09).",
            mode="Rules",
            dedupe_key="withdraw_reminder",
            queue_time=q_now,
        )
    return {"status": "withdrawn", "message": msg}


@app.post("/api/sessions/{session_id}/end")
def post_end_session(
    session_id: str,
    authorization: str | None = Header(default=None, alias="Authorization"),
) -> dict[str, Any]:
    with get_connection() as conn:
        require_student(conn, authorization, session_id=session_id)
        with conn.cursor() as cur:
            cur.execute("UPDATE sessions SET status = 'ended', closed_at = now() WHERE id = %s", (session_id,))
            cur.execute("DELETE FROM push_subscriptions WHERE session_id = %s", (session_id,))
    return {"status": "ended"}


@app.get("/api/sessions/{session_id}/notifications")
def get_notifications(
    session_id: str,
    authorization: str | None = Header(default=None, alias="Authorization"),
) -> dict[str, Any]:
    with get_connection() as conn:
        require_student(conn, authorization, session_id=session_id)
        with conn.cursor() as cur:
            cur.execute(
                """
                SELECT id, type, text, reason, mode, push_status, queue_time, created_at
                FROM notifications
                WHERE session_id = %s
                ORDER BY created_at DESC
                LIMIT 50
                """,
                (session_id,),
            )
            rows = list(cur.fetchall())
    return {
        "notifications": [
            {
                "id": str(r["id"]),
                "type": r["type"],
                "text": r["text"],
                "reason": r["reason"],
                "mode": r["mode"],
                "push_status": r["push_status"],
                "queue_time": _iso(r["queue_time"]),
            }
            for r in rows
        ]
    }


@app.get("/api/sessions/{session_id}/trace")
def get_trace(
    session_id: str,
    authorization: str | None = Header(default=None, alias="Authorization"),
) -> dict[str, Any]:
    with get_connection() as conn:
        require_student(conn, authorization, session_id=session_id)
        with conn.cursor() as cur:
            cur.execute(
                """
                SELECT id, queue_time, trigger, mode, action, label, escalation_reason, reason, inputs, llm_calls, latency_ms, repeat_count
                FROM decisions
                WHERE session_id = %s
                ORDER BY id DESC
                LIMIT 50
                """,
                (session_id,),
            )
            rows = list(cur.fetchall())
    return {
        "trace": [
            {
                "id": r["id"],
                "queue_time": _iso(r["queue_time"]),
                "trigger": r["trigger"],
                "mode": r["mode"],
                "action": r["action"],
                "label": r["label"],
                "escalation_reason": r["escalation_reason"],
                "reason": r["reason"],
                "inputs": r["inputs"],
                "llm_calls": r["llm_calls"],
                "latency_ms": r["latency_ms"],
                "repeat_count": r["repeat_count"],
            }
            for r in rows
        ]
    }


@app.get("/api/push/public-key")
def get_push_public_key() -> dict[str, Any]:
    return {"public_key": os.getenv("VAPID_PUBLIC_KEY", "")}


@app.post("/api/push/subscribe")
def push_subscribe(
    body: PushSubscribeBody,
    authorization: str | None = Header(default=None, alias="Authorization"),
) -> dict[str, Any]:
    with get_connection() as conn:
        claims = require_student(conn, authorization)
        session_id = str(claims["session_id"])
        with conn.cursor() as cur:
            cur.execute(
                """
                INSERT INTO push_subscriptions (session_id, endpoint, p256dh, auth)
                VALUES (%s, %s, %s, %s)
                ON CONFLICT (endpoint) DO UPDATE
                SET session_id = EXCLUDED.session_id, p256dh = EXCLUDED.p256dh, auth = EXCLUDED.auth, failure_count = 0
                """,
                (session_id, body.endpoint, body.p256dh, body.auth),
            )
    return {"status": "subscribed"}


@app.delete("/api/push/subscribe")
def push_unsubscribe(
    body: PushDeleteBody | None = None,
    authorization: str | None = Header(default=None, alias="Authorization"),
) -> dict[str, Any]:
    with get_connection() as conn:
        claims = require_student(conn, authorization)
        session_id = str(claims["session_id"])
        with conn.cursor() as cur:
            if body and body.endpoint:
                cur.execute("DELETE FROM push_subscriptions WHERE session_id = %s AND endpoint = %s", (session_id, body.endpoint))
            else:
                cur.execute("DELETE FROM push_subscriptions WHERE session_id = %s", (session_id,))
    return {"status": "unsubscribed"}


@app.post("/api/push/test")
def push_test(authorization: str | None = Header(default=None, alias="Authorization")) -> dict[str, Any]:
    with get_connection() as conn:
        claims = require_student(conn, authorization)
        session_id = str(claims["session_id"])
        check_rate_limit(conn, f"push_test:{session_id}", 3, 60)
        q_now = get_queue_clock(conn, str(claims["queue_id"]))
        with conn.cursor() as cur:
            cur.execute("SELECT queue_number FROM sessions WHERE id = %s", (session_id,))
            row = cur.fetchone()
        qnum = int(row["queue_number"]) if row else 0
        text = render_template("test", queue_number=qnum)
        nid = dispatch_notification(
            conn,
            session_id=session_id,
            notif_type="test",
            text=text,
            reason="Student requested test push.",
            mode="Rules",
            dedupe_key=f"test:{int(time.time())}",
            queue_time=q_now,
        )
    return {"notification_id": nid}


@app.post("/api/staff/action")
def staff_action(
    body: StaffActionBody,
    authorization: str | None = Header(default=None, alias="Authorization"),
) -> dict[str, Any]:
    cfg = load_config()
    with get_connection() as conn:
        claims = require_staff(conn, authorization)
        queue_id = str(claims["queue_id"])
        if is_demo_mode():
            advance_demo_queue(conn, queue_id, cfg)
        q_now = get_queue_clock(conn, queue_id)
        try:
            res = apply_staff_action(
                conn,
                queue_id=queue_id,
                action=body.action,
                number=body.number,
                client_action_id=body.client_action_id,
                queue_now=q_now,
                config=cfg,
            )
        except ConflictActionError as exc:
            raise ApiError(409, exc.code, exc.message) from exc

        # Fast inline Layer 1 evaluation for the nearest active sessions (others evaluate on poll/SSE)
        cap = min(3, int(cfg.get("event_eval_cap", 20)))
        with conn.cursor() as cur:
            cur.execute(
                "SELECT id FROM sessions WHERE queue_id = %s AND status = 'active' ORDER BY queue_number ASC LIMIT %s",
                (queue_id, cap),
            )
            sids = [str(r["id"]) for r in cur.fetchall()]
        for sid in sids:
            evaluate_session(conn, sid, q_now, f"staff_{body.action}", allow_llm=False, config=cfg)

    return res


@app.get("/api/staff/summary")
def staff_summary(authorization: str | None = Header(default=None, alias="Authorization")) -> dict[str, Any]:
    cfg = load_config()
    with get_connection() as conn:
        claims = require_staff(conn, authorization)
        queue_id = str(claims["queue_id"])
        q_now = get_queue_clock(conn, queue_id)
        qstate, resolved = get_resolved_state(conn, queue_id, q_now, cfg)
        with conn.cursor() as cur:
            cur.execute("SELECT count(*) AS cnt FROM sessions WHERE queue_id = %s AND status = 'active'", (queue_id,))
            active_cnt = int(cur.fetchone()["cnt"])
    return {
        "called_number": resolved.called_number,
        "active_numbers": list(qstate["in_service"] or []),
        "source": {"level": resolved.source_level, "label": resolved.source_label},
        "active_sessions": active_cnt,
    }


@app.get("/api/demo/scenarios")
def demo_scenarios() -> dict[str, Any]:
    return {"scenarios": Scenario.list_scenarios()}


@app.get("/api/demo/session")
def demo_session(
    request: Request,
    x_demo_session: str | None = Header(default=None, alias="X-Demo-Session"),
) -> dict[str, Any]:
    cfg = load_config()
    ip_h = hash_ip(request.client.host if request.client else None)
    with get_connection() as conn:
        if not x_demo_session:
            check_rate_limit(conn, f"demo_create:{ip_h}", 20, 3600)
        return get_or_create_demo_queue(conn, x_demo_session, cfg)


@app.post("/api/demo/view-as")
def demo_view_as(
    body: DemoViewAsBody,
    x_demo_session: str = Header(..., alias="X-Demo-Session"),
) -> dict[str, Any]:
    cfg = load_config()
    with get_connection() as conn:
        return view_as_demo_role(conn, x_demo_session, body.role, cfg)


@app.post("/api/demo/control")
def demo_control(
    body: DemoControlBody,
    x_demo_session: str = Header(..., alias="X-Demo-Session"),
) -> dict[str, Any]:
    cfg = load_config()
    with get_connection() as conn:
        return control_demo_queue(conn, x_demo_session, body.action, body.speed, body.scenario_id, cfg)


@app.post("/api/demo/advance")
def demo_advance(x_demo_session: str = Header(..., alias="X-Demo-Session")) -> dict[str, Any]:
    cfg = load_config()
    with get_connection() as conn:
        return advance_demo_queue(conn, x_demo_session, cfg)


@app.post("/api/watch/tick")
def watch_tick(x_tick_token: str | None = Header(default=None, alias="X-Tick-Token")) -> dict[str, Any]:
    verify_tick_token(x_tick_token)
    cfg = load_config()
    with get_connection() as conn:
        return run_tick(conn, cfg)


@app.post("/api/watch/keepalive")
def watch_keepalive(x_tick_token: str | None = Header(default=None, alias="X-Tick-Token")) -> dict[str, Any]:
    verify_tick_token(x_tick_token)
    with get_connection() as conn:
        return run_keepalive(conn)
