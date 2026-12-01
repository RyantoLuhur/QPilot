import json
import re
from pathlib import Path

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
