import json
import re
from datetime import datetime, timezone
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parent.parent
OPENAPI_PATH = ROOT / "docs" / "contract" / "openapi.json"
SAMPLES_PATH = ROOT / "docs" / "contract" / "samples.json"
API_INDEX_PATH = ROOT / "api" / "index.py"


def test_openapi_matches_all_backend_routes():
    spec = json.loads(OPENAPI_PATH.read_text(encoding="utf-8"))
    assert spec["openapi"].startswith("3.")
    spec_paths = spec["paths"]

    src = API_INDEX_PATH.read_text(encoding="utf-8")
    route_matches = re.findall(r'@app\.(get|post|delete|put|patch)\("([^"]+)"\)', src)
    assert len(route_matches) >= 25

    for method, path in route_matches:
        assert path in spec_paths, f"Route {method.upper()} {path} missing from OpenAPI contract"
        assert method in spec_paths[path], f"Method {method.upper()} missing for {path} in OpenAPI contract"


def test_sample_json_shapes_and_kl_offsets():
    samples = json.loads(SAMPLES_PATH.read_text(encoding="utf-8"))

    claim_res = samples["auth_claim"]["response"]
    assert claim_res["expires_at"].endswith("+08:00")
    assert claim_res["queue_number"] == 42

    sv = samples["session_view"]
    assert set(["session", "queue", "eta", "eta_unavailable_reason", "plan"]).issubset(sv.keys())
    assert sv["queue"]["queue_time"].endswith("+08:00")
    assert sv["queue"]["is_synthetic"] is True

    err = samples["error_envelope"]["error"]
    assert set(["code", "message", "details", "retry_after_seconds"]).issubset(err.keys())


def test_fastapi_live_contract_and_role_matrix(monkeypatch):
    fastapi = pytest.importorskip("fastapi")
    from fastapi.testclient import TestClient
    import api.index as api_mod

    samples = json.loads(SAMPLES_PATH.read_text(encoding="utf-8"))
    spec = json.loads(OPENAPI_PATH.read_text(encoding="utf-8"))
    assert fastapi.__version__

    # Verify FastAPI's generated OpenAPI paths match docs/contract/openapi.json
    generated_paths = api_mod.app.openapi()["paths"]
    for path, methods in spec["paths"].items():
        assert path in generated_paths, f"{path} missing from FastAPI OpenAPI"
        for method in methods:
            assert method in generated_paths[path], f"{method.upper()} {path} missing from FastAPI OpenAPI"

    # Verify public endpoints & error envelope with TestClient
    client = TestClient(api_mod.app)
    r_health = client.get("/api/health")
    assert r_health.status_code == 200
    assert r_health.json() == {"status": "ok"}
    assert "X-Request-Id" in r_health.headers

    r_cfg = client.get("/api/config/public")
    assert r_cfg.status_code == 200
    assert set(["demo_mode", "timezone", "staleness_limit_minutes", "staff_code_hint"]).issubset(r_cfg.json().keys())

    # Role / token guard checks (M2-18)
    r_tick = client.post("/api/watch/tick")
    assert r_tick.status_code == 401
    assert set(samples["error_envelope"]["error"].keys()).issubset(r_tick.json()["error"].keys())

    # Mock student token accessing staff endpoint must return 403
    class _DummyConn:
        def __enter__(self): return self
        def __exit__(self, *args): return False

    monkeypatch.setattr(api_mod, "get_connection", lambda: _DummyConn())
    monkeypatch.setattr(
        "api.deps.resolve_token",
        lambda conn, tok: {
            "role": "student",
            "queue_id": "22222222-2222-2222-2222-222222222222",
            "session_id": "11111111-1111-1111-1111-111111111111",
            "expires_at": datetime(2099, 1, 1, tzinfo=timezone.utc),
        },
    )
    r_forbidden = client.post(
        "/api/staff/action",
        json={"action": "call_next"},
        headers={"Authorization": "Bearer qp_dummy"},
    )
    assert r_forbidden.status_code == 403
    assert r_forbidden.json()["error"]["code"] == "forbidden"
