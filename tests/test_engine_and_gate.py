from datetime import datetime, timedelta
from zoneinfo import ZoneInfo

from agent.gate import Decision, NeedLlm, WatchSnapshot, decide
from db.config import load_config
from engine.calculator import EngineInput, compute

KL = ZoneInfo("Asia/Kuala_Lumpur")


def _base_snapshot(**overrides) -> WatchSnapshot:
    now = datetime(2026, 12, 8, 15, 10, tzinfo=KL)
    defaults = dict(
        t_now=now,
        session_status="active",
        in_service=False,
        called=False,
        possible_missed=False,
        missed_confirmed=False,
        called_number=27,
        source_level=1,
        data_age_seconds=30.0,
        stale=False,
        reports_conflict=False,
        m=15,
        lambda_per_min=1.0,
        confidence="medium",
        eta_low=now + timedelta(minutes=12),
        eta_point=now + timedelta(minutes=15),
        eta_high=now + timedelta(minutes=20),
        d_safe=now + timedelta(minutes=19),
        l_depart=now + timedelta(minutes=4),
        conflict=False,
        needed_shift_minutes=0,
        plan_version=1,
        negotiation_status="none",
        llm_allowed=True,
        watch_mode="agent",
    )
    defaults.update(overrides)
    return WatchSnapshot(**defaults)


def test_engine_compute_eta_and_safe_deadline():
    now = datetime(2026, 12, 8, 15, 0, tzinfo=KL)
    inp = EngineInput(
        n=42,
        c=27,
        skipped_or_withdrawn_between=[30, 35],
        t_now=now,
        call_times=[],
        A=3,
        T=3.0,
        k_f=4,
        travel_minutes=10,
        buffer_minutes=5,
        available_from=now + timedelta(minutes=30),
    )
    out = compute(inp)
    assert out.m == 13
    assert out.eta is not None
    assert out.eta.low < out.eta.point < out.eta.high
    assert out.d_safe is not None
    assert out.l_depart is not None
    assert out.conflict is not None
    assert out.conflict.flag is True
    assert out.conflict.needed_shift_minutes > 0


def test_engine_already_called_returns_null_eta():
    now = datetime(2026, 12, 8, 15, 0, tzinfo=KL)
    out = compute(EngineInput(n=42, c=42, skipped_or_withdrawn_between=[], t_now=now, call_times=[]))
    assert out.m == 0
    assert out.eta is None
    assert "number_already_called" in out.notes


def test_gate_rules_precedence_and_hybrid_escalations():
    cfg = load_config()

    # Row 1: not active
    d1 = decide(_base_snapshot(session_status="withdrawn"), cfg)
    assert isinstance(d1, Decision) and d1.action == "silent" and d1.reason_code == "not_active"

    # Row 2: missed_confirmed
    d2 = decide(_base_snapshot(missed_confirmed=True), cfg)
    assert isinstance(d2, Decision) and d2.action == "urgent" and d2.template_type == "missed_confirmed"

    # Row 3: possible_missed (unless in_service)
    d3 = decide(_base_snapshot(possible_missed=True, in_service=False), cfg)
    assert isinstance(d3, Decision) and d3.action == "urgent" and d3.template_type == "possible_missed"
    d3_srv = decide(_base_snapshot(possible_missed=True, in_service=True), cfg)
    assert not (isinstance(d3_srv, Decision) and d3_srv.template_type == "possible_missed")

    # Row 4: called
    d4 = decide(_base_snapshot(called=True), cfg)
    assert isinstance(d4, Decision) and d4.action == "urgent" and d4.template_type == "called"

    # Row 5: stale
    d5 = decide(_base_snapshot(stale=True), cfg)
    assert isinstance(d5, Decision) and d5.action == "ask_refresh"

    # Row 6: conflict negotiation -> NeedLlm when <= 15 min, else conflict_advisory
    d6_llm = decide(_base_snapshot(conflict=True, needed_shift_minutes=10), cfg)
    assert isinstance(d6_llm, NeedLlm) and d6_llm.escalation_reason == "conflict_negotiation"
    d6_big = decide(_base_snapshot(conflict=True, needed_shift_minutes=25), cfg)
    assert isinstance(d6_big, Decision) and d6_big.action == "conflict_advisory"

    # Row 8: leave_by within 5 min lead
    d8 = decide(_base_snapshot(l_depart=_base_snapshot().t_now + timedelta(minutes=3)), cfg)
    assert isinstance(d8, Decision) and d8.action == "leave_by"

    # Row 11: 3-5 min ETA shift band stays silent
    snap = _base_snapshot(l_depart=_base_snapshot().t_now + timedelta(minutes=25))
    d11 = decide(
        _base_snapshot(
            l_depart=snap.t_now + timedelta(minutes=25),
            last_notified_eta_point=snap.eta_point - timedelta(minutes=4),
        ),
        cfg,
    )
    assert isinstance(d11, Decision) and d11.action == "silent" and d11.reason_code == "eta_shift_in_band"
